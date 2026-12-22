/* ==========================================================================
   오사카 2027 — app.js
   · 탭 내비게이션 · 일정 필터 · 라이트박스 · 환율 계산기 · 체크리스트
   · 가족 게시판 · Q&A · 동기화 설정 UI
   · 관리자 모드(PIN 해시 잠금) — 가이드북 전체 편집 + 게시판 고정/삭제
   (모든 사용자 입력·관리자 편집 값은 textContent / DOM 조립으로만 렌더링 — innerHTML 미사용)
   ========================================================================== */
(function () {
  'use strict';

  var Store = window.OsakaStore;
  var Sync = window.OsakaSync;
  var DEFAULT_GUIDE = window.DEFAULT_GUIDE_DATA;

  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function clear(node) { while (node.firstChild) node.removeChild(node.firstChild); }
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function clone(v) { return JSON.parse(JSON.stringify(v)); }
  function isObj(v) { return !!v && typeof v === 'object' && !Array.isArray(v); }
  var reduceMotion = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);

  function canon(v) {
    if (v === null || typeof v !== 'object') return JSON.stringify(v);
    if (Array.isArray(v)) return '[' + v.map(canon).join(',') + ']';
    var keys = Object.keys(v).sort();
    return '{' + keys.map(function (k) { return JSON.stringify(k) + ':' + canon(v[k]); }).join(',') + '}';
  }

  function h(tag, opts, kids) {
    var node = document.createElement(tag);
    if (opts) {
      Object.keys(opts).forEach(function (k) {
        var v = opts[k];
        if (v === undefined || v === null || v === false) return;
        if (k === 'class') node.className = v;
        else if (k === 'text') node.textContent = v;
        else if (k === 'on') { Object.keys(v).forEach(function (ev) { node.addEventListener(ev, v[ev]); }); }
        else if (k === 'dataset') { Object.keys(v).forEach(function (d) { node.dataset[d] = v[d]; }); }
        else if (k === 'style') { Object.keys(v).forEach(function (s) { node.style[s] = v[s]; }); }
        else if (v === true) node.setAttribute(k, '');
        else node.setAttribute(k, String(v));
      });
    }
    if (kids !== undefined && kids !== null) {
      (Array.isArray(kids) ? kids : [kids]).forEach(function (c) {
        if (c === undefined || c === null || c === false) return;
        node.appendChild((typeof c === 'string' || typeof c === 'number') ? document.createTextNode(String(c)) : c);
      });
    }
    return node;
  }

  /* **굵게** 마크업을 텍스트 노드 + <b> 로만 안전하게 렌더링 */
  function appendRich(el, text) {
    var parts = String(text == null ? '' : text).split('**');
    parts.forEach(function (part, idx) {
      if (!part) return;
      if (idx % 2 === 1) el.appendChild(h('b', { text: part }));
      else el.appendChild(document.createTextNode(part));
    });
  }
  function richEl(tag, cls, text) {
    var el = h(tag, { class: cls ? cls + ' rich' : 'rich' });
    appendRich(el, text);
    return el;
  }
  function safeUrl(u) {
    var s = String(u == null ? '' : u).trim();
    return /^https?:\/\/[^\s]+$/i.test(s) ? s : '';
  }

  /* ======================================================================
     Toast
     ====================================================================== */
  var toastEl = $('#toast');
  var toastTimer = null;
  function toast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.add('show');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toastEl.classList.remove('show'); }, 2300);
  }

  Store.on('save-error', function () {
    toast('저장 공간이 부족해 이 기기에 저장하지 못했어요.');
  });

  /* ======================================================================
     Theme (auto → light → dark)
     ====================================================================== */
  var themeBtn = $('#theme-btn');
  var themeIcon = $('#theme-icon');
  var THEMES = ['auto', 'light', 'dark'];
  var THEME_LABEL = { auto: '자동', light: '라이트', dark: '다크' };
  var THEME_ICON = { auto: '◐', light: '☀', dark: '☾' };
  function applyTheme(t) {
    if (THEMES.indexOf(t) < 0) t = 'auto';
    document.documentElement.setAttribute('data-theme', t);
    Store.setTheme(t);
    themeIcon.textContent = THEME_ICON[t];
    themeBtn.setAttribute('aria-label', '화면 테마: ' + THEME_LABEL[t] + ' (누르면 바뀜)');
    themeBtn.title = '테마: ' + THEME_LABEL[t];
  }
  themeBtn.addEventListener('click', function () {
    var cur = document.documentElement.getAttribute('data-theme') || 'auto';
    var next = THEMES[(THEMES.indexOf(cur) + 1) % THEMES.length];
    applyTheme(next);
    toast('테마: ' + THEME_LABEL[next]);
  });
  applyTheme(Store.getTheme());

  /* ======================================================================
     SHA-256 (관리자 PIN 해시 — 평문 미저장)
     ====================================================================== */
  var SHA256_K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
  ]);

  function sha256HexSync(str) {
    var bytes;
    if (window.TextEncoder) {
      bytes = new TextEncoder().encode(str);
    } else {
      var utf8 = unescape(encodeURIComponent(str));
      bytes = new Uint8Array(utf8.length);
      for (var u = 0; u < utf8.length; u++) bytes[u] = utf8.charCodeAt(u);
    }
    var l = bytes.length;
    var totalLen = ((l + 9 + 63) >> 6) << 6;
    var padded = new Uint8Array(totalLen);
    padded.set(bytes);
    padded[l] = 0x80;
    var dv = new DataView(padded.buffer);
    var bitLen = l * 8;
    dv.setUint32(totalLen - 8, Math.floor(bitLen / 4294967296), false);
    dv.setUint32(totalLen - 4, bitLen >>> 0, false);
    var H = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
    var w = new Uint32Array(64);
    for (var off = 0; off < totalLen; off += 64) {
      for (var t = 0; t < 16; t++) w[t] = dv.getUint32(off + t * 4, false);
      for (t = 16; t < 64; t++) {
        var x = w[t - 15], y = w[t - 2];
        var s0 = ((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3);
        var s1 = ((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10);
        w[t] = (w[t - 16] + s0 + w[t - 7] + s1) >>> 0;
      }
      var a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], hh = H[7];
      for (t = 0; t < 64; t++) {
        var S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
        var ch = (e & f) ^ (~e & g);
        var tmp1 = (hh + S1 + ch + SHA256_K[t] + w[t]) >>> 0;
        var S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
        var maj = (a & b) ^ (a & c) ^ (b & c);
        var tmp2 = (S0 + maj) >>> 0;
        hh = g; g = f; f = e; e = (d + tmp1) >>> 0;
        d = c; c = b; b = a; a = (tmp1 + tmp2) >>> 0;
      }
      H[0] = (H[0] + a) >>> 0; H[1] = (H[1] + b) >>> 0; H[2] = (H[2] + c) >>> 0; H[3] = (H[3] + d) >>> 0;
      H[4] = (H[4] + e) >>> 0; H[5] = (H[5] + f) >>> 0; H[6] = (H[6] + g) >>> 0; H[7] = (H[7] + hh) >>> 0;
    }
    var hex = '';
    for (var i = 0; i < 8; i++) hex += ('00000000' + H[i].toString(16)).slice(-8);
    return hex;
  }

  function sha256Hex(text) {
    return new Promise(function (resolve) {
      try {
        if (window.crypto && window.crypto.subtle && window.TextEncoder) {
          window.crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)).then(function (buf) {
            var arr = new Uint8Array(buf), hex = '';
            for (var i = 0; i < arr.length; i++) hex += ('00' + arr[i].toString(16)).slice(-2);
            resolve(hex);
          }, function () { resolve(sha256HexSync(text)); });
          return;
        }
      } catch (e) {}
      resolve(sha256HexSync(text));
    });
  }

  /* ======================================================================
     관리자 모드 (프런트엔드 편의 잠금 — PIN은 해시로만 비교)
     ====================================================================== */
  var ADMIN_SESSION_KEY = 'osaka2027_admin_unlocked';
  var PIN_HASH_KEY = 'osaka2027_admin_pin_hash';
  var DEFAULT_PIN_HASH = '75992a5ac67ff644d3063976c2effd10bdd93fcc109798e3d5c1acf2e530d01a';
  var adminOn = false;
  var adminEdit = null;

  function currentPinHash() {
    try { return localStorage.getItem(PIN_HASH_KEY) || ''; } catch (e) { return ''; }
  }
  function isAdminUnlocked() {
    try { return sessionStorage.getItem(ADMIN_SESSION_KEY) === '1'; } catch (e) { return false; }
  }
  function setAdminUnlocked(v) {
    try {
      if (v) sessionStorage.setItem(ADMIN_SESSION_KEY, '1');
      else sessionStorage.removeItem(ADMIN_SESSION_KEY);
    } catch (e) {}
    adminOn = !!v;
    applyAdminUI();
  }

  /* ======================================================================
     Guide content store (localStorage 'osaka_guide_content_v1' + sync state)
     ====================================================================== */
  var GUIDE_KEY = 'osaka_guide_content_v1';
  var guide = null;
  var guideUpdatedAt = 0;

  function fillDefaults(def, val) {
    if (Array.isArray(def)) return Array.isArray(val) ? clone(val) : clone(def);
    if (isObj(def)) {
      if (!isObj(val)) return clone(def);
      var out = {};
      Object.keys(def).forEach(function (k) { out[k] = (k in val) ? fillDefaults(def[k], val[k]) : clone(def[k]); });
      Object.keys(val).forEach(function (k) { if (!(k in out)) out[k] = clone(val[k]); });
      return out;
    }
    return (val === undefined || val === null) ? def : val;
  }
  function normalizeGuide(data) { return fillDefaults(DEFAULT_GUIDE, data); }

  function readLocalGuideEnv() {
    try {
      var raw = localStorage.getItem(GUIDE_KEY);
      if (!raw) return null;
      var o = JSON.parse(raw);
      if (o && isObj(o.data)) return { data: o.data, updatedAt: Number(o.updatedAt) || 0 };
    } catch (e) {}
    return null;
  }
  function writeLocalGuide(data, updatedAt) {
    try { localStorage.setItem(GUIDE_KEY, JSON.stringify({ v: 1, updatedAt: updatedAt, data: data })); } catch (e) {}
  }
  function clearLocalGuide() {
    try { localStorage.removeItem(GUIDE_KEY); } catch (e) {}
  }

  function loadGuide() {
    var env = readLocalGuideEnv();
    if (env) { guide = normalizeGuide(env.data); guideUpdatedAt = env.updatedAt; return; }
    var st = Store.getState();
    var item = st.guide && st.guide.main;
    if (item && isObj(item.data)) {
      guide = normalizeGuide(item.data);
      guideUpdatedAt = Number(item.updatedAt) || 0;
      writeLocalGuide(guide, guideUpdatedAt);
      return;
    }
    guide = clone(DEFAULT_GUIDE);
    guideUpdatedAt = 0;
  }

  function commitGuide(next, msg) {
    guide = normalizeGuide(next);
    guideUpdatedAt = Date.now();
    writeLocalGuide(guide, guideUpdatedAt);
    adminEdit = null;
    Store.mutate(function (d) {
      d.guide = d.guide || {};
      d.guide.main = { id: 'main', data: clone(guide), updatedAt: guideUpdatedAt };
    });
    if (msg) toast(msg);
  }

  function updateGuide(mutator, msg) {
    var next = clone(guide);
    var res = mutator(next);
    if (res === false) return false;
    commitGuide(next, msg);
    return true;
  }

  function reconcileGuideFromState() {
    var st = Store.getState();
    var item = st.guide && st.guide.main;
    var env = readLocalGuideEnv();
    if (item && isObj(item.data)) {
      var incoming = normalizeGuide(item.data);
      if (!env || canon(normalizeGuide(env.data)) !== canon(incoming)) {
        guide = incoming;
        guideUpdatedAt = Number(item.updatedAt) || 0;
        writeLocalGuide(guide, guideUpdatedAt);
      }
    } else if (env) {
      var tomb = (st.tombstones && st.tombstones['guide:main']) ? st.tombstones['guide:main'] : 0;
      if (tomb > (env.updatedAt || 0)) {
        clearLocalGuide();
        guide = clone(DEFAULT_GUIDE);
        guideUpdatedAt = 0;
      }
    }
  }

  function resetGuide() {
    var ts = Date.now();
    Store.mutate(function (d) {
      if (d.guide) delete d.guide.main;
      d.tombstones['guide:main'] = ts;
    });
    clearLocalGuide();
    guide = clone(DEFAULT_GUIDE);
    guideUpdatedAt = 0;
    adminEdit = null;
    renderGuide();
    updateDday();
    toast('가이드북을 기본값으로 되돌렸어요.');
  }

  function findDay(g, id) {
    var days = g.days || [];
    for (var i = 0; i < days.length; i++) if (days[i].id === id) return days[i];
    return null;
  }
  function swapIn(arr, i, j) {
    if (!Array.isArray(arr) || j < 0 || j >= arr.length) return false;
    var t = arr[i]; arr[i] = arr[j]; arr[j] = t;
    return true;
  }
  function adminEditingFocused() {
    if (!adminEdit) return false;
    var a = document.activeElement;
    return !!(a && a.closest && a.closest('.admin-form'));
  }

  /* ======================================================================
     Tabs / views
     ====================================================================== */
  var VIEWS = ['schedule', 'budget', 'map', 'board', 'qna'];
  var currentView = 'schedule';

  function setView(name, opts) {
    opts = opts || {};
    if (VIEWS.indexOf(name) < 0) name = 'schedule';
    currentView = name;
    $$('.view').forEach(function (sec) { sec.classList.toggle('active', sec.getAttribute('data-view') === name); });
    $$('[data-tab]').forEach(function (btn) {
      var on = btn.getAttribute('data-tab') === name;
      btn.classList.toggle('on', on);
      if (btn.closest('.tabbar') || btn.closest('.desktop-tabs')) {
        if (on) btn.setAttribute('aria-current', 'page'); else btn.removeAttribute('aria-current');
      }
    });
    document.body.setAttribute('data-view', name);
    if (opts.updateHash !== false) {
      try { history.replaceState(null, '', '#' + name); } catch (e) {}
    }
    if (opts.scroll !== false) window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
  }

  document.addEventListener('click', function (ev) {
    var t = ev.target;
    if (!t || !t.closest) return;
    var tabBtn = t.closest('[data-tab]');
    if (tabBtn) {
      setView(tabBtn.getAttribute('data-tab'));
      return;
    }
    var photoBtn = t.closest('[data-photo]');
    if (photoBtn) {
      openLightbox(parseInt(photoBtn.getAttribute('data-photo'), 10) || 0);
    }
  });

  window.addEventListener('hashchange', function () {
    var name = location.hash ? location.hash.slice(1) : '';
    if (VIEWS.indexOf(name) >= 0 && name !== currentView) setView(name, { updateHash: false });
  });

  /* ======================================================================
     Appbar height variable (admin bar 포함)
     ====================================================================== */
  function updateAppbarVar() {
    var el = $('#appbar');
    if (!el) return;
    var hpx = Math.ceil(el.getBoundingClientRect().height);
    document.documentElement.style.setProperty('--appbar-h', hpx + 'px');
  }
  window.addEventListener('resize', updateAppbarVar);

  /* ======================================================================
     D-Day countdown (guide.hero 기준)
     ====================================================================== */
  var KST_OFFSET = 9 * 3600 * 1000;
  var ddayValue = $('#dday-value'), ddayLabel = $('#dday-label'), ddaySub = $('#dday-sub'), ddayClock = $('#dday-clock');

  function kstDayNum(ts) {
    var d = new Date(ts + KST_OFFSET);
    return Math.floor(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) / 86400000);
  }
  function dateStrToDayNum(s) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || ''));
    if (!m) return null;
    return Math.floor(Date.UTC(+m[1], +m[2] - 1, +m[3]) / 86400000);
  }
  function parseKstTs(dateStr, timeStr, endOfDay) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateStr || ''));
    if (!m) return 0;
    var t = /^(\d{1,2}):(\d{2})/.exec(String(timeStr || ''));
    var hh = t ? +t[1] : (endOfDay ? 23 : 0);
    var mm = t ? +t[2] : (endOfDay ? 59 : 0);
    var ss = endOfDay ? 59 : 0;
    return Date.UTC(+m[1], +m[2] - 1, +m[3], hh - 9, mm, ss);
  }

  function updateDday() {
    if (!guide) return;
    var hd = guide.hero || {};
    var departTs = parseKstTs(hd.departDate, hd.departTime, false);
    var startTs = parseKstTs(hd.departDate, '', false);
    var endTs = parseKstTs(hd.endDate || hd.departDate, '', true);
    var departDay = dateStrToDayNum(hd.departDate);
    var now = Date.now();
    if (!departTs || departDay === null) {
      ddayValue.textContent = '—';
      ddayLabel.textContent = '출발일';
      ddaySub.textContent = '관리자 모드에서 D-Day 날짜를 확인해 주세요';
      ddayClock.textContent = '';
      return;
    }
    if (now < startTs) {
      var days = departDay - kstDayNum(now);
      ddayValue.textContent = days > 0 ? ('D-' + days) : 'D-DAY';
      ddayLabel.textContent = '출발까지';
      ddaySub.textContent = hd.departLabel || '';
      var diff = Math.max(0, departTs - now);
      var d = Math.floor(diff / 86400000);
      var hh = Math.floor((diff % 86400000) / 3600000);
      var mm = Math.floor((diff % 3600000) / 60000);
      var ss = Math.floor((diff % 60000) / 1000);
      ddayClock.textContent = (d > 0 ? d + '일 ' : '') + pad2(hh) + ':' + pad2(mm) + ':' + pad2(ss) + ' 남음';
    } else if (now <= endTs) {
      var dayIdx = kstDayNum(now) - departDay + 1;
      ddayValue.textContent = 'DAY ' + dayIdx;
      ddayLabel.textContent = '여행 중';
      ddaySub.textContent = '오사카에서 즐거운 시간 보내세요!';
      ddayClock.textContent = hd.dates || '';
    } else {
      ddayValue.textContent = '완료';
      ddayLabel.textContent = '여행 종료';
      ddaySub.textContent = hd.dates || '';
      ddayClock.textContent = '';
    }
  }
  setInterval(updateDday, 1000);

  /* ======================================================================
     Schedule day chips (guide 렌더 후 동적으로 다시 조회)
     ====================================================================== */
  var dayChips = $$('#day-chips .chip-btn');
  var activeDay = 'all';
  function applyDayFilter(day, scroll) {
    activeDay = day;
    var daySections = $$('#view-schedule .day-sec[data-day]');
    dayChips.forEach(function (b) {
      var on = b.getAttribute('data-day') === day;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    var target = null;
    daySections.forEach(function (sec) {
      var show = day === 'all' || sec.getAttribute('data-day') === day;
      sec.hidden = !show;
      if (show && day !== 'all' && !target) target = sec;
    });
    if (scroll && day !== 'all' && target) {
      var appbarH = $('#appbar').getBoundingClientRect().height;
      var chipsH = $('.day-chips-wrap').getBoundingClientRect().height;
      var y = window.scrollY + target.getBoundingClientRect().top - appbarH - chipsH - 6;
      window.scrollTo({ top: Math.max(0, y), behavior: reduceMotion ? 'auto' : 'smooth' });
    }
  }
  dayChips.forEach(function (btn) {
    btn.addEventListener('click', function () {
      applyDayFilter(btn.getAttribute('data-day'), true);
    });
  });

  /* ======================================================================
     Photo lightbox (8장)
     ====================================================================== */
  var PHOTOS = [
    { src: './images/hero_dotonbori.jpg', alt: '밤의 도톤보리 운하와 네온 간판', short: '도톤보리', caption: '도톤보리 운하 · 네온 간판' },
    { src: './images/tsutenkaku.jpg', alt: '신세카이 거리에서 본 쓰텐카쿠 전망대', short: '쓰텐카쿠', caption: '쓰텐카쿠 전망대 · 숙소에서 도보 15분' },
    { src: './images/kiyomizu.jpg', alt: '교토 청수사 삼층탑', short: '청수사', caption: '청수사 · 교토 프라이빗 투어' },
    { src: './images/fushimi.jpg', alt: '후시미이나리 신사의 붉은 도리이 터널', short: '후시미이나리', caption: '후시미이나리 신사 · 교토 프라이빗 투어' },
    { src: './images/arashiyama.jpg', alt: '아라시야마 대나무숲 길', short: '아라시야마', caption: '아라시야마 대나무숲 · 교토 프라이빗 투어' },
    { src: './images/tenjinbashisuji.jpg', alt: '덴진바스지 상점가 아케이드', short: '덴진바스지', caption: '덴진바스지 상점가 · 새 숙소 도보 1분' },
    { src: './images/usj.jpg', alt: '유니버셜 스튜디오 재팬 입구의 지구본', short: '유니버셜', caption: '청소년팀 6명 · 유니버셜 스튜디오' },
    { src: './images/nakanoshima.jpg', alt: '나카노시마 공원과 강, 오사카 도심', short: '나카노시마', caption: '부모팀 4명 · 나카노시마 공원' }
  ];
  var lb = $('#lightbox'), lbImg = $('#lb-img'), lbCap = $('#lb-caption'), lbCount = $('#lb-counter');
  var lbIndex = 0, lbOpen = false, lbReturnFocus = null;

  function renderLightbox() {
    var p = PHOTOS[lbIndex];
    lbImg.src = p.src;
    lbImg.alt = p.alt;
    lbCap.textContent = p.caption;
    lbCount.textContent = (lbIndex + 1) + ' / ' + PHOTOS.length;
    [PHOTOS[(lbIndex + 1) % PHOTOS.length], PHOTOS[(lbIndex - 1 + PHOTOS.length) % PHOTOS.length]].forEach(function (q) {
      var im = new Image();
      im.src = q.src;
    });
  }
  function openLightbox(i) {
    lbIndex = ((i % PHOTOS.length) + PHOTOS.length) % PHOTOS.length;
    lbReturnFocus = document.activeElement;
    renderLightbox();
    lb.hidden = false;
    lbOpen = true;
    document.documentElement.classList.add('no-scroll');
    $('#lb-close').focus();
  }
  function closeLightbox() {
    if (!lbOpen) return;
    lbOpen = false;
    lb.hidden = true;
    document.documentElement.classList.remove('no-scroll');
    if (lbReturnFocus && typeof lbReturnFocus.focus === 'function') lbReturnFocus.focus();
    lbReturnFocus = null;
  }
  function stepLightbox(dir) {
    lbIndex = (lbIndex + dir + PHOTOS.length) % PHOTOS.length;
    renderLightbox();
  }
  $('#lb-close').addEventListener('click', closeLightbox);
  $('#lb-prev').addEventListener('click', function () { stepLightbox(-1); });
  $('#lb-next').addEventListener('click', function () { stepLightbox(1); });
  $('.lb-backdrop').addEventListener('click', closeLightbox);

  var lbTouchX = 0, lbTouchY = 0;
  $('.lb-stage').addEventListener('touchstart', function (e) {
    if (!e.touches || !e.touches.length) return;
    lbTouchX = e.touches[0].clientX;
    lbTouchY = e.touches[0].clientY;
  }, { passive: true });
  $('.lb-stage').addEventListener('touchend', function (e) {
    if (!lbOpen || !e.changedTouches || !e.changedTouches.length) return;
    var dx = e.changedTouches[0].clientX - lbTouchX;
    var dy = e.changedTouches[0].clientY - lbTouchY;
    if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.2) stepLightbox(dx < 0 ? 1 : -1);
  }, { passive: true });

  /* ======================================================================
     Budget: JPY <-> KRW converter
     ====================================================================== */
  var rateInput = $('#rate-input'), jpyInput = $('#jpy-input'), krwInput = $('#krw-input'), convResult = $('#conv-result');
  var DEFAULT_RATE = 940;
  var rate = Store.getRate();
  var convLock = false;
  var lastEdited = 'jpy';

  function fmtNum(n) { return Number(n).toLocaleString('ko-KR'); }
  function parseNum(str) {
    var cleaned = String(str == null ? '' : str).replace(/[^0-9.]/g, '');
    if (cleaned === '' || cleaned === '.') return NaN;
    var v = Number(cleaned);
    return isFinite(v) ? v : NaN;
  }
  function updateConvResult() {
    var jpy = parseNum(jpyInput.value);
    var krw = parseNum(krwInput.value);
    if (isNaN(jpy) && isNaN(krw)) {
      convResult.textContent = '금액을 입력하면 바로 환산돼요.';
      return;
    }
    var j = isNaN(jpy) ? (krw * 100 / rate) : jpy;
    var k = isNaN(krw) ? (j * rate / 100) : krw;
    convResult.textContent = '¥' + fmtNum(Math.round(j)) + ' ≈ ' + fmtNum(Math.round(k)) + '원  (100엔 = ' + fmtNum(rate) + '원)';
  }
  function fromJpy() {
    if (convLock) return;
    convLock = true;
    lastEdited = 'jpy';
    var v = parseNum(jpyInput.value);
    krwInput.value = isNaN(v) ? '' : String(Math.round(v * rate / 100));
    convLock = false;
    updateConvResult();
  }
  function fromKrw() {
    if (convLock) return;
    convLock = true;
    lastEdited = 'krw';
    var v = parseNum(krwInput.value);
    jpyInput.value = isNaN(v) ? '' : String(Math.floor(v * 100 / rate));
    convLock = false;
    updateConvResult();
  }
  function setRate(r, persist) {
    if (!isFinite(r) || r <= 0) return;
    rate = Math.round(r * 100) / 100;
    if (persist !== false) Store.setRate(rate);
    if (document.activeElement !== rateInput) rateInput.value = String(rate);
    fromJpy();
  }
  rateInput.value = String(rate);
  jpyInput.addEventListener('input', fromJpy);
  krwInput.addEventListener('input', fromKrw);
  rateInput.addEventListener('input', function () {
    var v = parseNum(rateInput.value);
    if (!isNaN(v) && v > 0) {
      rate = v;
      Store.setRate(rate);
      fromJpy();
    }
  });
  rateInput.addEventListener('blur', function () {
    var v = parseNum(rateInput.value);
    if (isNaN(v) || v <= 0) { rateInput.value = String(rate); fromJpy(); }
    else rateInput.value = String(rate);
  });
  $('#rate-reset').addEventListener('click', function () {
    setRate(DEFAULT_RATE, true);
    rateInput.value = String(rate);
    toast('기본 환율(100엔 = ' + fmtNum(DEFAULT_RATE) + '원)로 되돌렸어요.');
  });
  $('#conv-swap').addEventListener('click', function () {
    jpyInput.value = '';
    krwInput.value = '';
    if (lastEdited === 'jpy') { lastEdited = 'krw'; updateConvResult(); krwInput.focus(); }
    else { lastEdited = 'jpy'; updateConvResult(); jpyInput.focus(); }
  });
  $$('.chips [data-jpy]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      jpyInput.value = btn.getAttribute('data-jpy');
      fromJpy();
    });
  });
  fromJpy();

  /* ======================================================================
     Profile (작성자 이름 · 팀)
     ====================================================================== */
  var meNameInputs = $$('.me-name');
  var meTeamSelects = $$('.me-team');
  function syncProfileInputs(p) {
    meNameInputs.forEach(function (inp) { if (document.activeElement !== inp) inp.value = p.name; });
    meTeamSelects.forEach(function (sel) { if (document.activeElement !== sel) sel.value = p.team; });
  }
  meNameInputs.forEach(function (inp) {
    inp.addEventListener('input', function () {
      var p = Store.getProfile();
      Store.setProfile({ name: inp.value, team: p.team });
    });
  });
  meTeamSelects.forEach(function (sel) {
    sel.addEventListener('change', function () {
      var p = Store.getProfile();
      Store.setProfile({ name: p.name, team: sel.value });
    });
  });
  Store.on('profile', syncProfileInputs);

  function getAuthor() {
    var p = Store.getProfile();
    var name = p.name.trim();
    return { name: name || '가족', team: p.team, hasName: !!name };
  }
  function teamClass(team) {
    if (team === '서울팀') return 't-seoul';
    if (team === '부산팀') return 't-busan';
    return 't-paju';
  }
  function fmtTime(iso) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    return (d.getMonth() + 1) + '.' + d.getDate() + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }

  /* ======================================================================
     Admin UI helpers (편집 버튼 · 폼)
     ====================================================================== */
  function adminBtn(label, onClick, opts) {
    opts = opts || {};
    var b = h('button', {
      type: 'button',
      class: 'admin-btn' + (opts.solid ? ' solid' : '') + (opts.danger ? ' danger' : '') + (opts.sm ? ' sm' : ''),
      text: label,
      'aria-label': opts.aria || label,
      title: opts.aria || label,
      on: { click: onClick }
    });
    if (opts.disabled) b.disabled = true;
    return b;
  }
  function adminCtrls(btns) { return h('div', { class: 'admin-ctrls' }, btns); }
  function afField(labelText, input, wide) {
    return h('label', { class: 'af' + (wide ? ' wide' : '') }, [document.createTextNode(labelText), input]);
  }
  function mkInput(value, attrs) {
    var i = h('input', Object.assign({ class: 'field', type: 'text', autocomplete: 'off' }, attrs || {}));
    i.value = value == null ? '' : String(value);
    return i;
  }
  function mkTextarea(value, attrs) {
    var t = h('textarea', Object.assign({ class: 'field' }, attrs || {}));
    t.value = value == null ? '' : String(value);
    return t;
  }
  function mkSelect(value, options, attrs) {
    var s = h('select', Object.assign({ class: 'field' }, attrs || {}));
    options.forEach(function (o) {
      var op = h('option', { value: o.value, text: o.label });
      if (o.value === value) op.selected = true;
      s.appendChild(op);
    });
    return s;
  }
  function adminForm(title, fields, onSave, onCancel, saveLabel, opts) {
    opts = opts || {};
    var errEl = h('p', { class: 'form-error', hidden: true });
    var form = h('form', { class: 'admin-form', novalidate: true }, [
      h('p', { class: 'admin-form-title', text: title })
    ].concat(fields).concat([
      errEl,
      h('div', { class: 'admin-actions' }, [
        h('button', { type: 'button', class: 'btn btn-sm btn-ghost', text: '취소', on: { click: onCancel } }),
        h('button', { type: 'submit', class: 'btn btn-sm ' + (opts.btnClass || 'btn-coral'), text: saveLabel || '저장' })
      ])
    ]));
    form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      var err = onSave();
      if (err) { errEl.textContent = err; errEl.hidden = false; }
      else errEl.hidden = true;
    });
    return form;
  }
  function toggleAdminEdit(key) {
    adminEdit = (adminEdit === key) ? null : key;
    renderGuide();
    focusAdminForm();
  }
  function focusAdminForm() {
    var active = document.querySelector('.view.active');
    var el = active && active.querySelector('.admin-form .field');
    if (el) { try { el.focus(); } catch (e) {} }
  }
  function cancelAdminEdit() {
    adminEdit = null;
    renderGuide();
  }

  /* ======================================================================
     Guide render: hero · summary · admin toolbar
     ====================================================================== */
  var heroBadge = $('#hero-badge'), heroTitle = $('#hero-title'), heroDates = $('#hero-dates'), heroRoute = $('#hero-route');

  function renderHero() {
    var hd = guide.hero || {};
    heroBadge.textContent = hd.badge || '';
    heroBadge.hidden = !hd.badge;
    clear(heroTitle);
    heroTitle.appendChild(document.createTextNode(hd.title || ''));
    if (hd.titleAccent) {
      heroTitle.appendChild(h('br'));
      heroTitle.appendChild(h('span', { text: hd.titleAccent }));
    }
    heroDates.textContent = hd.dates || '';
    heroRoute.textContent = hd.route || '';
    heroRoute.hidden = !hd.route;
  }

  function renderSummary() {
    var statsEl = $('#summary-stats'), factsEl = $('#summary-facts');
    clear(statsEl); clear(factsEl);
    (guide.stats || []).forEach(function (s) {
      var key = (s.key === 'c' || s.key === 'a' || s.key === 't') ? s.key : 't';
      statsEl.appendChild(h('div', { class: 'stat ' + key }, [
        h('b', { text: s.label || '' }),
        h('span', { text: s.sub || '' })
      ]));
    });
    (guide.facts || []).forEach(function (f) {
      factsEl.appendChild(h('div', {}, [h('dt', { text: f.k || '' }), h('dd', { text: f.v || '' })]));
    });
    factsEl.hidden = !(guide.facts && guide.facts.length);
  }

  function renderAdminToolbar() {
    var el = $('#admin-toolbar');
    clear(el);
    if (!adminOn) return;
    el.appendChild(h('div', { class: 'admin-toolbar' }, [
      h('b', { text: '🔐 관리자 도구 · 변경하면 자동 저장돼요' }),
      adminBtn(adminEdit === 'hero' ? '✏️ 기본 정보 편집 중' : '✏️ 기본 정보 편집', function () { toggleAdminEdit('hero'); }, { solid: adminEdit === 'hero' }),
      adminBtn(adminEdit === 'summary' ? '✏️ 요약 카드 편집 중' : '✏️ 요약 카드 편집', function () { toggleAdminEdit('summary'); }, { solid: adminEdit === 'summary' })
    ]));
    if (adminEdit === 'hero') el.appendChild(buildHeroForm());
    if (adminEdit === 'summary') el.appendChild(buildSummaryForm());
  }

  function buildHeroForm() {
    var hd = guide.hero || {};
    var badge = mkInput(hd.badge, { maxlength: '60', 'aria-label': '배지 문구' });
    var title = mkInput(hd.title, { maxlength: '40', 'aria-label': '제목' });
    var titleAccent = mkInput(hd.titleAccent, { maxlength: '40', 'aria-label': '제목 강조 줄' });
    var dates = mkInput(hd.dates, { maxlength: '80', 'aria-label': '여행 날짜 문구' });
    var route = mkInput(hd.route, { maxlength: '120', 'aria-label': '코스 문구' });
    var departDate = mkInput(hd.departDate, { type: 'date', 'aria-label': 'D-Day 기준 날짜' });
    var departTime = mkInput(hd.departTime, { type: 'time', 'aria-label': '출발 시각' });
    var endDate = mkInput(hd.endDate, { type: 'date', 'aria-label': '여행 마지막 날' });
    var departLabel = mkInput(hd.departLabel, { maxlength: '80', 'aria-label': 'D-Day 아래 문구' });
    var fields = [
      h('div', { class: 'row' }, [afField('배지 문구', badge), afField('제목 (첫째 줄)', title), afField('제목 강조 줄', titleAccent)]),
      afField('여행 날짜 문구', dates, true),
      afField('코스 / 부제 문구', route, true),
      h('div', { class: 'row' }, [afField('D-Day 기준 날짜', departDate), afField('출발 시각', departTime), afField('여행 마지막 날', endDate)]),
      afField('D-Day 아래 문구', departLabel, true)
    ];
    return adminForm('기본 정보 편집', fields, function () {
      if (!title.value.trim()) return '제목을 입력해 주세요.';
      if (!/^\d{4}-\d{2}-\d{2}$/.test(departDate.value)) return 'D-Day 기준 날짜를 골라 주세요.';
      var next = clone(guide);
      next.hero.badge = badge.value.trim();
      next.hero.title = title.value.trim();
      next.hero.titleAccent = titleAccent.value.trim();
      next.hero.dates = dates.value.trim();
      next.hero.route = route.value.trim();
      next.hero.departDate = departDate.value;
      next.hero.departTime = departTime.value || '';
      next.hero.endDate = endDate.value || departDate.value;
      next.hero.departLabel = departLabel.value.trim();
      commitGuide(next, '기본 정보를 저장했어요.');
      updateDday();
      return '';
    }, cancelAdminEdit);
  }

  function buildSummaryForm() {
    var stats = (guide.stats || []).slice();
    var facts = (guide.facts || []).slice();
    var statInputs = [], factInputs = [];
    var fields = [];
    for (var i = 0; i < 3; i++) {
      (function (idx) {
        var stObj = stats[idx] || { key: ['t', 'c', 'a'][idx], label: '', sub: '' };
        var l = mkInput(stObj.label, { maxlength: '30', 'aria-label': '요약 ' + (idx + 1) + ' 제목' });
        var s = mkInput(stObj.sub, { maxlength: '60', 'aria-label': '요약 ' + (idx + 1) + ' 설명' });
        statInputs.push({ key: stObj.key || ['t', 'c', 'a'][idx], l: l, s: s });
        fields.push(h('div', { class: 'row' }, [afField('요약 타일 ' + (idx + 1) + ' 제목', l), afField('요약 타일 ' + (idx + 1) + ' 설명', s)]));
      })(i);
    }
    for (var j = 0; j < 3; j++) {
      (function (idx) {
        var fObj = facts[idx] || { k: '', v: '' };
        var k = mkInput(fObj.k, { maxlength: '20', 'aria-label': '안내 ' + (idx + 1) + ' 항목' });
        var v = mkInput(fObj.v, { maxlength: '120', 'aria-label': '안내 ' + (idx + 1) + ' 내용' });
        factInputs.push({ k: k, v: v });
        fields.push(h('div', { class: 'row' }, [afField('안내 행 ' + (idx + 1) + ' 항목', k), afField('안내 행 ' + (idx + 1) + ' 내용', v)]));
      })(j);
    }
    return adminForm('요약 카드 편집', fields, function () {
      var next = clone(guide);
      next.stats = statInputs.map(function (x) { return { key: x.key, label: x.l.value.trim(), sub: x.s.value.trim() }; });
      next.facts = factInputs.filter(function (x) { return x.k.value.trim() || x.v.value.trim(); }).map(function (x) { return { k: x.k.value.trim(), v: x.v.value.trim() }; });
      commitGuide(next, '요약 카드를 저장했어요.');
      return '';
    }, cancelAdminEdit);
  }

  /* ======================================================================
     Guide render: overview + days
     ====================================================================== */
  function buildPhotoFigure(photoIdx, shortCap) {
    var p = PHOTOS[photoIdx] || PHOTOS[0];
    var label = shortCap ? (p.short || p.caption) : (p.caption || '');
    var btn = h('button', {
      type: 'button', class: 'photo-btn', 'data-photo': String(photoIdx),
      'aria-label': '사진 크게 보기: ' + (p.short || p.caption || '')
    }, [
      h('img', { src: p.src, alt: p.alt || '', loading: 'lazy' }),
      h('figcaption', { text: label })
    ]);
    if (!shortCap) btn.appendChild(h('span', { class: 'zoom-hint', 'aria-hidden': 'true', text: '⤢' }));
    return h('figure', { class: 'photo-frame' }, [btn]);
  }
  function renderMedia(mediaList, container) {
    (mediaList || []).forEach(function (m) {
      if (!m || !Array.isArray(m.photos) || !m.photos.length) return;
      var layout = (m.layout === 'trio' || m.layout === 'duo') ? m.layout : 'single';
      if (layout === 'single') {
        m.photos.forEach(function (pi) { container.appendChild(buildPhotoFigure(pi, false)); });
      } else {
        var wrap = h('div', { class: layout });
        m.photos.forEach(function (pi) { wrap.appendChild(buildPhotoFigure(pi, layout === 'trio')); });
        container.appendChild(wrap);
      }
    });
  }

  var NOTE_TONES = [
    { value: 'y', label: '노랑 (팁·안내)' },
    { value: 'g', label: '초록 (추천·팁)' },
    { value: 'r', label: '빨강 (주의)' },
    { value: 'none', label: '메모 숨김' }
  ];
  function noteOrEditor(note, editKey, formBuilder, addLabel) {
    if (adminOn && adminEdit === editKey) return formBuilder();
    if (note && note.text && note.tone !== 'none') {
      var el = h('div', { class: 'note ' + (note.tone === 'g' ? 'g' : note.tone === 'r' ? 'r' : 'y') });
      appendRich(el, note.text);
      if (adminOn) {
        el.appendChild(h('div', { class: 'admin-ctrls', style: { marginTop: '8px' } }, [
          adminBtn('✏️ 메모 수정', function () { toggleAdminEdit(editKey); }, { sm: true })
        ]));
      }
      return el;
    }
    if (adminOn) {
      return h('div', {}, [adminBtn(addLabel || '＋ 메모 추가', function () { toggleAdminEdit(editKey); })]);
    }
    return null;
  }
  function buildNoteForm(note, scope, dayId) {
    var toneSel = mkSelect((note && note.tone) || 'y', NOTE_TONES, { 'aria-label': '메모 색상' });
    var textInp = mkTextarea((note && note.text) || '', { rows: '3', maxlength: '600', placeholder: '**굵게** 로 강조할 수 있어요', 'aria-label': '메모 내용' });
    var fields = [
      h('div', { class: 'row' }, [afField('색상', toneSel)]),
      afField('메모 내용', textInp, true)
    ];
    return adminForm(scope === 'overview' ? '안내 메모 편집' : '날짜 메모 편집', fields, function () {
      var text = textInp.value.trim();
      var tone = toneSel.value;
      var next = clone(guide);
      var val = (tone === 'none' || !text) ? null : { tone: tone, text: text };
      if (scope === 'overview') next.overview.note = val;
      else {
        var d = findDay(next, dayId);
        if (!d) return '날짜를 찾을 수 없어요.';
        d.note = val;
      }
      commitGuide(next, '메모를 저장했어요.');
      return '';
    }, cancelAdminEdit);
  }

  function buildFlightForm(target, fl) {
    var isNew = target === 'new';
    var whenInp = mkInput(fl.when || '', { maxlength: '20', placeholder: '예: 1.16(토)', 'aria-label': '날짜' });
    var textInp = mkTextarea(fl.text || '', { rows: '2', maxlength: '300', 'aria-label': '항공편 안내' });
    var fields = [
      h('div', { class: 'row' }, [afField('날짜', whenInp)]),
      afField('항공편 안내', textInp, true)
    ];
    return adminForm(isNew ? '항공편 추가' : '항공편 수정', fields, function () {
      var txt = textInp.value.trim();
      if (!txt) return '항공편 안내를 입력해 주세요.';
      var ok = updateGuide(function (g) {
        var val = { when: whenInp.value.trim(), text: txt };
        if (isNew) g.overview.flights.push(val);
        else {
          if (!g.overview.flights[target]) return false;
          g.overview.flights[target] = val;
        }
      }, isNew ? '항공편을 추가했어요.' : '항공편을 저장했어요.');
      return ok ? '' : '저장하지 못했어요.';
    }, cancelAdminEdit, isNew ? '추가' : '저장');
  }

  function buildHotelForm(mode, index, ht) {
    var isNew = mode === 'add';
    var period = mkInput(ht.period || '', { maxlength: '30', placeholder: '예: 1.16 – 1.18', 'aria-label': '숙박 기간' });
    var name = mkInput(ht.name || '', { maxlength: '60', 'aria-label': '숙소 이름' });
    var rooms = mkInput(ht.rooms || '', { maxlength: '120', 'aria-label': '객실 정보' });
    var desc = mkTextarea(ht.desc || '', { rows: '2', maxlength: '300', 'aria-label': '숙소 설명' });
    var url = mkInput(ht.mapUrl || '', { type: 'url', inputmode: 'url', placeholder: 'https://maps.app.goo.gl/…', 'aria-label': '지도 링크' });
    var fields = [
      h('div', { class: 'row' }, [afField('기간', period), afField('숙소 이름', name)]),
      afField('객실 정보', rooms, true),
      afField('설명', desc, true),
      afField('지도 링크 (https://…)', url, true)
    ];
    return adminForm(isNew ? '숙소 추가' : '숙소 수정', fields, function () {
      if (!name.value.trim()) return '숙소 이름을 입력해 주세요.';
      var u = url.value.trim();
      if (u && !safeUrl(u)) return '지도 링크는 https:// 로 시작하는 주소여야 해요.';
      var ok = updateGuide(function (g) {
        var val = { period: period.value.trim(), name: name.value.trim(), rooms: rooms.value.trim(), desc: desc.value.trim(), mapUrl: u };
        if (isNew) g.overview.hotels.push(val);
        else {
          if (!g.overview.hotels[index]) return false;
          g.overview.hotels[index] = val;
        }
      }, isNew ? '숙소를 추가했어요.' : '숙소를 저장했어요.');
      return ok ? '' : '저장하지 못했어요.';
    }, cancelAdminEdit, isNew ? '추가' : '저장');
  }

  function buildOverviewSection(ov) {
    var sec = h('section', { class: 'day-sec', id: 'overview', 'data-day': 'overview' });
    sec.appendChild(h('span', { class: 'day-tag pill', text: ov.tag || 'OVERVIEW' }));
    var titleRow = h('div', { class: 'day-title-row' }, [h('h2', { text: ov.title || '' })]);
    if (adminOn) {
      titleRow.appendChild(adminCtrls([
        adminBtn(adminEdit === 'ov-meta' ? '✏️ 편집 중' : '✏️ 요약 문구', function () { toggleAdminEdit('ov-meta'); })
      ]));
    }
    sec.appendChild(titleRow);
    sec.appendChild(h('p', { class: 'lede', text: ov.lede || '' }));
    if (adminOn && adminEdit === 'ov-meta') sec.appendChild(buildOverviewMetaForm(ov));

    /* 항공 */
    var fCard = h('div', { class: 'card' });
    fCard.appendChild(h('h3', { text: '✈️ 항공' }));
    var flights = ov.flights || [];
    flights.forEach(function (fl, i) {
      if (adminOn && adminEdit === 'flight:' + i) {
        fCard.appendChild(buildFlightForm(i, fl));
        return;
      }
      var row = h('div', { class: 'flight-row' }, [
        h('span', { class: 'when', text: fl.when || '' }),
        richEl('span', '', fl.text || '')
      ]);
      if (adminOn) {
        row.appendChild(adminCtrls([
          adminBtn('✏️', function () { toggleAdminEdit('flight:' + i); }, { aria: '항공편 수정', sm: true }),
          adminBtn('↑', function () { updateGuide(function (g) { swapIn(g.overview.flights, i, i - 1); }, '순서를 바꿨어요.'); }, { aria: '항공편 위로 이동', disabled: i === 0, sm: true }),
          adminBtn('↓', function () { updateGuide(function (g) { swapIn(g.overview.flights, i, i + 1); }, '순서를 바꿨어요.'); }, { aria: '항공편 아래로 이동', disabled: i === flights.length - 1, sm: true }),
          adminBtn('🗑', function () { updateGuide(function (g) { g.overview.flights.splice(i, 1); }, '항공편을 삭제했어요.'); }, { aria: '항공편 삭제', danger: true, sm: true })
        ]));
      }
      fCard.appendChild(row);
    });
    if (adminOn) {
      if (adminEdit === 'flight-add') fCard.appendChild(buildFlightForm('new', { when: '', text: '' }));
      else fCard.appendChild(h('div', { class: 'admin-ctrls', style: { marginTop: '8px' } }, [
        adminBtn('＋ 항공편 추가', function () { toggleAdminEdit('flight-add'); })
      ]));
    }
    sec.appendChild(fCard);

    /* 숙소 */
    var hotels = ov.hotels || [];
    var grid = h('div', { class: 'grid2' });
    hotels.forEach(function (ht, i) {
      var card = h('div', { class: 'card' });
      if (adminOn && adminEdit === 'hotel:' + i) {
        card.appendChild(buildHotelForm('edit', i, ht));
      } else {
        card.appendChild(h('h3', { text: '🏨 ' + (ht.period ? ht.period + ' ' : '') + (ht.name || '') }));
        if (ht.rooms) card.appendChild(richEl('p', '', ht.rooms));
        if (ht.desc) card.appendChild(richEl('p', 'muted', ht.desc));
        var url = safeUrl(ht.mapUrl);
        if (url) card.appendChild(h('a', { class: 'mapbtn', href: url, target: '_blank', rel: 'noopener noreferrer', text: '지도에서 보기' }));
        if (adminOn) {
          card.appendChild(adminCtrls([
            adminBtn('✏️ 수정', function () { toggleAdminEdit('hotel:' + i); }, { aria: '숙소 수정', sm: true }),
            adminBtn('↑', function () { updateGuide(function (g) { swapIn(g.overview.hotels, i, i - 1); }, '순서를 바꿨어요.'); }, { aria: '숙소 위로 이동', disabled: i === 0, sm: true }),
            adminBtn('↓', function () { updateGuide(function (g) { swapIn(g.overview.hotels, i, i + 1); }, '순서를 바꿨어요.'); }, { aria: '숙소 아래로 이동', disabled: i === hotels.length - 1, sm: true }),
            adminBtn('🗑', function () { updateGuide(function (g) { g.overview.hotels.splice(i, 1); }, '숙소를 삭제했어요.'); }, { aria: '숙소 삭제', danger: true, sm: true })
          ]));
        }
      }
      grid.appendChild(card);
    });
    if (adminOn && adminEdit === 'hotel-add') grid.appendChild(h('div', { class: 'card' }, [buildHotelForm('add', -1, { period: '', name: '', rooms: '', desc: '', mapUrl: '' })]));
    sec.appendChild(grid);
    if (adminOn && adminEdit !== 'hotel-add') {
      sec.appendChild(h('div', { class: 'admin-ctrls', style: { marginTop: '-4px', marginBottom: '12px' } }, [
        adminBtn('＋ 숙소 추가', function () { toggleAdminEdit('hotel-add'); })
      ]));
    }

    /* 메모 */
    var noteNode = noteOrEditor(ov.note, 'ov-note', function () { return buildNoteForm(ov.note, 'overview', null); }, '＋ 안내 메모 추가');
    if (noteNode) sec.appendChild(noteNode);
    return sec;
  }

  function buildOverviewMetaForm(ov) {
    var title = mkInput(ov.title || '', { maxlength: '40', 'aria-label': '요약 제목' });
    var lede = mkTextarea(ov.lede || '', { rows: '2', maxlength: '300', 'aria-label': '요약 설명' });
    return adminForm('항공·숙소 요약 문구', [
      afField('제목', title, true),
      afField('설명', lede, true)
    ], function () {
      if (!title.value.trim()) return '제목을 입력해 주세요.';
      updateGuide(function (g) {
        g.overview.title = title.value.trim();
        g.overview.lede = lede.value.trim();
      }, '요약 문구를 저장했어요.');
      return '';
    }, cancelAdminEdit);
  }

  function buildDayMetaForm(day) {
    var title = mkInput(day.title || '', { maxlength: '40', 'aria-label': '날짜 제목' });
    var subtitle = mkInput(day.subtitle || '', { maxlength: '60', 'aria-label': '날짜 부제' });
    var lede = mkTextarea(day.lede || '', { rows: '2', maxlength: '300', 'aria-label': '날짜 소개' });
    return adminForm('날짜 정보 편집', [
      h('div', { class: 'row' }, [afField('제목', title), afField('부제', subtitle)]),
      afField('소개 문구', lede, true)
    ], function () {
      if (!title.value.trim()) return '제목을 입력해 주세요.';
      updateGuide(function (g) {
        var d = findDay(g, day.id); if (!d) return false;
        d.title = title.value.trim();
        d.subtitle = subtitle.value.trim();
        d.lede = lede.value.trim();
      }, '날짜 정보를 저장했어요.');
      return '';
    }, cancelAdminEdit);
  }

  function buildTlHeadForm(day, ti, tl) {
    var inp = mkInput(tl.heading || '', { maxlength: '40', 'aria-label': '타임라인 제목' });
    return adminForm('팀/구역 제목', [afField('제목', inp, true)], function () {
      updateGuide(function (g) {
        var d = findDay(g, day.id); if (!d || !d.timelines[ti]) return false;
        d.timelines[ti].heading = inp.value.trim();
      }, '제목을 저장했어요.');
      return '';
    }, cancelAdminEdit);
  }

  function buildTlItemForm(day, ti, mode, item) {
    var isAdd = mode === 'add';
    var timeInp = mkInput(item.time || '', { maxlength: '24', placeholder: '예: 09:00–', 'aria-label': '시간' });
    var titleInp = mkInput(item.title || '', { maxlength: '120', placeholder: '예: 교토 투어', 'aria-label': '제목' });
    var descInp = mkTextarea(item.desc || '', { rows: '2', maxlength: '500', placeholder: '설명 (선택)', 'aria-label': '설명' });
    var fields = [
      h('div', { class: 'row' }, [afField('시간', timeInp), afField('제목', titleInp)]),
      afField('설명', descInp, true)
    ];
    var idx = isAdd ? -1 : parseInt(mode.split(':')[1], 10);
    return adminForm(isAdd ? '일정 항목 추가' : '일정 항목 수정', fields, function () {
      var t = titleInp.value.trim();
      if (!t) { titleInp.focus(); return '제목을 입력해 주세요.'; }
      var val = { time: timeInp.value.trim(), title: t, desc: descInp.value.trim() };
      var ok = updateGuide(function (g) {
        var d = findDay(g, day.id); if (!d) return false;
        var tl = d.timelines[ti]; if (!tl) return false;
        if (isAdd) tl.items.push(val);
        else {
          if (!tl.items[idx]) return false;
          tl.items[idx] = val;
        }
      }, isAdd ? '일정 항목을 추가했어요.' : '일정 항목을 수정했어요.');
      return ok ? '' : '저장하지 못했어요.';
    }, cancelAdminEdit, isAdd ? '추가' : '저장');
  }

  function moveTlItem(dayId, ti, ii, dir) {
    updateGuide(function (g) {
      var d = findDay(g, dayId); if (!d || !d.timelines[ti]) return false;
      return swapIn(d.timelines[ti].items, ii, ii + dir);
    }, '순서를 바꿨어요.');
  }
  function deleteTlItem(dayId, ti, ii) {
    updateGuide(function (g) {
      var d = findDay(g, dayId); if (!d || !d.timelines[ti]) return false;
      d.timelines[ti].items.splice(ii, 1);
    }, '항목을 삭제했어요.');
  }

  function buildTlItem(day, ti, ii, item, count) {
    var key = 'item:' + day.id + ':' + ti + ':' + ii;
    if (adminOn && adminEdit === key) {
      return h('li', { class: 'editing' }, [buildTlItemForm(day, ti, 'edit:' + ii, item)]);
    }
    var li = h('li', {}, [
      h('time', { text: item.time || '' }),
      h('div', { class: 'what' }, [
        richEl('b', '', item.title || ''),
        item.desc ? richEl('span', '', item.desc) : null
      ])
    ]);
    if (adminOn) {
      li.appendChild(adminCtrls([
        adminBtn('✏️', function () { toggleAdminEdit(key); }, { aria: '항목 수정', sm: true }),
        adminBtn('↑', function () { moveTlItem(day.id, ti, ii, -1); }, { aria: '항목 위로 이동', disabled: ii === 0, sm: true }),
        adminBtn('↓', function () { moveTlItem(day.id, ti, ii, 1); }, { aria: '항목 아래로 이동', disabled: ii === count - 1, sm: true }),
        adminBtn('🗑', function () { deleteTlItem(day.id, ti, ii); }, { aria: '항목 삭제', danger: true, sm: true })
      ]));
    }
    return li;
  }

  function buildTimelineCard(day, ti, tl) {
    var card = h('div', { class: 'card' });
    var multi = (day.timelines || []).length > 1;
    if (multi || tl.heading) {
      var hrow = h('div', { class: 'day-title-row' }, [h('h3', { text: tl.heading || '팀 일정' })]);
      if (adminOn) {
        hrow.appendChild(adminCtrls([
          adminBtn('✏️ 제목', function () { toggleAdminEdit('tl-head:' + day.id + ':' + ti); }, { aria: '타임라인 제목 수정', sm: true })
        ]));
      }
      card.appendChild(hrow);
      if (adminOn && adminEdit === 'tl-head:' + day.id + ':' + ti) {
        card.appendChild(buildTlHeadForm(day, ti, tl));
      }
    }
    var ul = h('ul', { class: 'tl' });
    var items = tl.items || [];
    items.forEach(function (item, ii) { ul.appendChild(buildTlItem(day, ti, ii, item, items.length)); });
    card.appendChild(ul);
    if (adminOn) {
      if (adminEdit === 'item-add:' + day.id + ':' + ti) {
        card.appendChild(buildTlItemForm(day, ti, 'add', { time: '', title: '', desc: '' }));
      } else {
        card.appendChild(h('div', { class: 'admin-ctrls', style: { marginTop: '8px' } }, [
          adminBtn('＋ 항목 추가', function () { toggleAdminEdit('item-add:' + day.id + ':' + ti); })
        ]));
      }
    }
    return card;
  }

  function buildDaySection(day) {
    var sec = h('section', { class: 'day-sec', id: day.id, 'data-day': day.id });
    sec.appendChild(h('span', { class: 'day-tag pill', text: day.tag || '' }));
    var titleRow = h('div', { class: 'day-title-row' }, [
      h('h2', {}, [document.createTextNode((day.title || '') + ' '), h('span', { class: 'dow', text: day.subtitle || '' })])
    ]);
    if (adminOn) {
      titleRow.appendChild(adminCtrls([
        adminBtn(adminEdit === 'day-meta:' + day.id ? '✏️ 편집 중' : '✏️ 날짜 정보', function () { toggleAdminEdit('day-meta:' + day.id); })
      ]));
    }
    sec.appendChild(titleRow);
    if (day.lede) sec.appendChild(h('p', { class: 'lede', text: day.lede }));
    if (adminOn && adminEdit === 'day-meta:' + day.id) sec.appendChild(buildDayMetaForm(day));

    renderMedia(day.mediaTop, sec);

    var timelines = day.timelines || [];
    var multi = timelines.length > 1;
    var tlWrap = multi ? h('div', { class: 'grid2' }) : null;
    timelines.forEach(function (tl, ti) {
      var card = buildTimelineCard(day, ti, tl);
      if (multi) tlWrap.appendChild(card); else sec.appendChild(card);
    });
    if (multi) sec.appendChild(tlWrap);

    renderMedia(day.mediaBottom, sec);

    var links = (day.mapLinks || []).filter(function (l) { return safeUrl(l.url); });
    if (links.length) {
      var row = h('div', { class: 'map-links-row' });
      links.forEach(function (l) {
        row.appendChild(h('a', { class: 'mapbtn', href: safeUrl(l.url), target: '_blank', rel: 'noopener noreferrer', text: l.label || '📍 지도' }));
      });
      sec.appendChild(row);
    }

    var noteKey = 'day-note:' + day.id;
    var noteNode = noteOrEditor(day.note, noteKey, function () { return buildNoteForm(day.note, 'day', day.id); }, '＋ 메모 추가');
    if (noteNode) sec.appendChild(noteNode);

    return sec;
  }

  function renderGuideDays() {
    var root = $('#guide-days');
    clear(root);
    root.appendChild(buildOverviewSection(guide.overview || {}));
    (guide.days || []).forEach(function (day) { root.appendChild(buildDaySection(day)); });
  }

  /* ======================================================================
     Guide render: budget
     ====================================================================== */
  var SPEND_COLORS = ['#0e7490', '#cf4526', '#b45309', '#7c3aed', '#0369a1', '#047857', '#be185d', '#0f766e'];
  function fmtKRW(n) { n = Number(n) || 0; return n.toLocaleString('ko-KR'); }
  function budgetTotals(b) {
    var items = b.items || [];
    var total = items.reduce(function (sum, it) { return sum + (Number(it.amount) || 0); }, 0);
    var hc = Math.max(1, Math.floor(Number(b.headcount) || 10));
    return { total: total, headcount: hc, perPerson: Math.round(total / hc) };
  }
  function parseAmount(str) {
    var n = Number(String(str == null ? '' : str).replace(/[^0-9]/g, ''));
    return isFinite(n) ? n : 0;
  }

  function buildBudgetMetaForm(b) {
    var title = mkInput(b.title || '', { maxlength: '40', 'aria-label': '경비 제목' });
    var hc = mkInput(b.headcount || 10, { inputmode: 'numeric', maxlength: '3', 'aria-label': '인원 수' });
    var lede = mkTextarea(b.lede || '', { rows: '2', maxlength: '400', 'aria-label': '경비 설명' });
    return adminForm('경비 제목·설명', [
      h('div', { class: 'row' }, [afField('제목', title), afField('인원 수 (1인당 계산)', hc)]),
      afField('설명', lede, true)
    ], function () {
      if (!title.value.trim()) return '제목을 입력해 주세요.';
      var hcn = parseAmount(hc.value);
      if (hcn < 1) return '인원 수를 1 이상으로 입력해 주세요.';
      updateGuide(function (g) {
        g.budget.title = title.value.trim();
        g.budget.lede = lede.value.trim();
        g.budget.headcount = hcn;
      }, '경비 정보를 저장했어요.');
      return '';
    }, cancelAdminEdit);
  }

  function buildBudgetItemForm(mode, it) {
    var isAdd = mode === 'add';
    var name = mkInput(it.name || '', { maxlength: '30', placeholder: '예: 쇼핑', 'aria-label': '경비 항목 이름' });
    var detail = mkTextarea(it.detail || '', { rows: '2', maxlength: '300', 'aria-label': '경비 항목 내역' });
    var amount = mkInput(it.amount == null ? '' : it.amount, { inputmode: 'numeric', placeholder: '예: 500000', 'aria-label': '금액 (원)' });
    var fields = [
      h('div', { class: 'row' }, [afField('항목 이름', name), afField('금액 (원)', amount)]),
      afField('내역', detail, true)
    ];
    var idx = isAdd ? -1 : parseInt(mode.split(':')[1], 10);
    return adminForm(isAdd ? '경비 항목 추가' : '경비 항목 수정', fields, function () {
      if (!name.value.trim()) { name.focus(); return '항목 이름을 입력해 주세요.'; }
      var amt = parseAmount(amount.value);
      var val = { name: name.value.trim(), detail: detail.value.trim(), amount: amt };
      var ok = updateGuide(function (g) {
        if (isAdd) g.budget.items.push(val);
        else {
          if (!g.budget.items[idx]) return false;
          g.budget.items[idx] = val;
        }
      }, isAdd ? '경비 항목을 추가했어요.' : '경비 항목을 저장했어요.');
      return ok ? '' : '저장하지 못했어요.';
    }, cancelAdminEdit, isAdd ? '추가' : '저장');
  }

  function buildSplitForm(i, sp) {
    var team = mkInput(sp.team || '', { maxlength: '20', 'aria-label': '팀 이름' });
    var amount = mkInput(sp.amount || '', { maxlength: '30', placeholder: '예: 450만 원', 'aria-label': '분담 금액 문구' });
    var note = mkInput(sp.note || '', { maxlength: '60', 'aria-label': '분담 설명' });
    return adminForm('팀별 분담 수정', [
      h('div', { class: 'row' }, [afField('팀', team), afField('금액 문구', amount)]),
      afField('설명', note, true)
    ], function () {
      if (!team.value.trim()) return '팀 이름을 입력해 주세요.';
      updateGuide(function (g) {
        if (!g.budget.splits[i]) return false;
        g.budget.splits[i].team = team.value.trim();
        g.budget.splits[i].amount = amount.value.trim();
        g.budget.splits[i].note = note.value.trim();
      }, '팀별 분담을 저장했어요.');
      return '';
    }, cancelAdminEdit);
  }

  function buildBudgetAdminCard(b, tot) {
    var card = h('div', { class: 'card' });
    card.appendChild(h('h3', { class: 'card-title', text: '🔐 경비 항목 · 팀별 분담 관리' }));
    card.appendChild(h('p', { class: 'muted small', text: '항목을 고치면 합계와 1인당 경비가 자동으로 다시 계산돼요.' }));
    var list = h('div', { class: 'admin-list' });
    (b.items || []).forEach(function (it, i) {
      if (adminEdit === 'bitem:' + i) {
        list.appendChild(buildBudgetItemForm('edit:' + i, it));
        return;
      }
      list.appendChild(h('div', { class: 'admin-list-row' }, [
        h('span', { class: 'alr-text' }, [
          document.createTextNode((it.name || '') + ' · ' + fmtKRW(it.amount) + '원'),
          h('span', { class: 'alr-sub', text: it.detail || '' })
        ]),
        adminCtrls([
          adminBtn('✏️', function () { toggleAdminEdit('bitem:' + i); }, { aria: '경비 항목 수정', sm: true }),
          adminBtn('↑', function () { updateGuide(function (g) { swapIn(g.budget.items, i, i - 1); }, '순서를 바꿨어요.'); }, { aria: '위로 이동', disabled: i === 0, sm: true }),
          adminBtn('↓', function () { updateGuide(function (g) { swapIn(g.budget.items, i, i + 1); }, '순서를 바꿨어요.'); }, { aria: '아래로 이동', disabled: i === (b.items || []).length - 1, sm: true }),
          adminBtn('🗑', function () { updateGuide(function (g) { g.budget.items.splice(i, 1); }, '경비 항목을 삭제했어요.'); }, { aria: '경비 항목 삭제', danger: true, sm: true })
        ])
      ]));
    });
    if (adminEdit === 'bitem-add') list.appendChild(buildBudgetItemForm('add', { name: '', detail: '', amount: '' }));
    card.appendChild(list);
    if (adminEdit !== 'bitem-add') {
      card.appendChild(h('div', { class: 'admin-ctrls' }, [
        adminBtn('＋ 경비 항목 추가', function () { toggleAdminEdit('bitem-add'); })
      ]));
    }

    card.appendChild(h('div', { class: 'admin-section-label', text: '팀별 분담' }));
    var slist = h('div', { class: 'admin-list' });
    (b.splits || []).forEach(function (sp, i) {
      if (adminEdit === 'split:' + i) {
        slist.appendChild(buildSplitForm(i, sp));
        return;
      }
      slist.appendChild(h('div', { class: 'admin-list-row' }, [
        h('span', { class: 'alr-text' }, [
          document.createTextNode((sp.team || '') + ' ' + (sp.amount || '')),
          h('span', { class: 'alr-sub', text: sp.note || '' })
        ]),
        adminCtrls([adminBtn('✏️', function () { toggleAdminEdit('split:' + i); }, { aria: '팀 분담 수정', sm: true })])
      ]));
    });
    card.appendChild(slist);
    return card;
  }

  function renderBudgetGuide() {
    var el = $('#budget-guide');
    clear(el);
    var b = guide.budget || {};
    el.appendChild(h('span', { class: 'day-tag pill tag-amber', text: b.tag || 'BUDGET' }));
    var titleRow = h('div', { class: 'day-title-row' }, [h('h2', { text: b.title || '' })]);
    if (adminOn) {
      titleRow.appendChild(adminCtrls([
        adminBtn(adminEdit === 'budget-meta' ? '✏️ 편집 중' : '✏️ 제목·설명', function () { toggleAdminEdit('budget-meta'); })
      ]));
    }
    el.appendChild(titleRow);
    if (b.lede) el.appendChild(h('p', { class: 'lede', text: b.lede }));
    if (adminOn && adminEdit === 'budget-meta') el.appendChild(buildBudgetMetaForm(b));

    var items = b.items || [];
    var tot = budgetTotals(b);

    /* 지출 비중 시각화 */
    var spendCard = h('div', { class: 'card spend-card' });
    spendCard.appendChild(h('h3', { text: '📊 지출 비중 한눈에' }));
    var bar = h('div', { class: 'spend-bar', role: 'img', 'aria-label': '경비 항목별 비중 막대' });
    var legend = h('div', { class: 'spend-legend' });
    items.forEach(function (it, i) {
      var amt = Number(it.amount) || 0;
      var ratio = tot.total > 0 ? (amt / tot.total) : 0;
      var pct = Math.round(ratio * 100);
      var color = SPEND_COLORS[i % SPEND_COLORS.length];
      bar.appendChild(h('span', {
        class: 'spend-seg',
        style: { width: (tot.total > 0 ? Math.max(ratio * 100, 1.5) : 0) + '%', background: color }
      }));
      legend.appendChild(h('div', { class: 'spend-item' }, [
        h('span', { class: 'spend-dot', style: { background: color } }),
        h('b', { text: it.name || '항목' }),
        h('span', { class: 'spend-amt', text: fmtKRW(amt) + '원' }),
        h('span', { class: 'spend-pct', text: pct + '%' })
      ]));
    });
    spendCard.appendChild(bar);
    spendCard.appendChild(legend);
    el.appendChild(spendCard);

    /* 표 */
    var tableCard = h('div', { class: 'card table-card' });
    var table = h('table');
    table.appendChild(h('thead', {}, [h('tr', {}, [
      h('th', { scope: 'col', text: '항목' }),
      h('th', { scope: 'col', text: '내역' }),
      h('th', { scope: 'col', class: 'num', text: '금액' })
    ])]));
    var tbody = h('tbody');
    items.forEach(function (it) {
      tbody.appendChild(h('tr', {}, [
        h('td', { 'data-label': '항목', text: it.name || '' }),
        h('td', { 'data-label': '내역', text: it.detail || '' }),
        h('td', { 'data-label': '금액', class: 'num', text: fmtKRW(it.amount) + '원' })
      ]));
    });
    tbody.appendChild(h('tr', { class: 'total' }, [
      h('td', { 'data-label': '항목', text: '합계' }),
      h('td', { 'data-label': '내역', text: '항공권 제외' }),
      h('td', { 'data-label': '금액', class: 'num', text: fmtKRW(tot.total) + '원' })
    ]));
    table.appendChild(tbody);
    tableCard.appendChild(table);
    tableCard.appendChild(h('div', { class: 'budget-summary' }, [
      h('div', { class: 'budget-chip accent' }, [
        h('small', { text: '총 예상 경비 (자동 계산)' }),
        h('b', { text: fmtKRW(tot.total) + '원' })
      ]),
      h('div', { class: 'budget-chip' }, [
        h('small', { text: '1인당 (' + tot.headcount + '명 기준)' }),
        h('b', { text: fmtKRW(tot.perPerson) + '원' })
      ])
    ]));
    el.appendChild(tableCard);

    if (adminOn) el.appendChild(buildBudgetAdminCard(b, tot));

    el.appendChild(h('h3', { class: 'sub-h', text: '팀별 분담' }));
    var split = h('div', { class: 'split' });
    (b.splits || []).forEach(function (sp) {
      var key = (sp.key === 'c' || sp.key === 'a' || sp.key === 't') ? sp.key : 't';
      split.appendChild(h('div', { class: 'stat ' + key }, [
        h('b', { text: (sp.team || '') + ' ' + (sp.amount || '') }),
        h('span', { text: sp.note || '' })
      ]));
    });
    el.appendChild(split);

    if (b.foot) el.appendChild(h('p', { class: 'muted small', text: b.foot }));
  }

  /* ======================================================================
     Guide render: maps
     ====================================================================== */
  function buildSavedMapForm(sv) {
    var badge = mkInput(sv.badge || '', { maxlength: '20', 'aria-label': '배지 문구' });
    var title = mkInput(sv.title || '', { maxlength: '80', 'aria-label': '대표 지도 제목' });
    var desc = mkTextarea(sv.desc || '', { rows: '2', maxlength: '200', 'aria-label': '대표 지도 설명' });
    var label = mkInput(sv.label || '', { maxlength: '80', 'aria-label': '버튼 문구' });
    var url = mkInput(sv.url || '', { type: 'url', inputmode: 'url', 'aria-label': '지도 링크' });
    var fields = [
      h('div', { class: 'row' }, [afField('배지', badge), afField('제목', title)]),
      afField('설명', desc, true),
      afField('버튼 문구', label, true),
      afField('지도 링크 (https://…)', url, true)
    ];
    return adminForm('대표 지도 링크 편집', fields, function () {
      if (!title.value.trim()) return '제목을 입력해 주세요.';
      if (!safeUrl(url.value.trim())) return '지도 링크는 https:// 로 시작하는 주소여야 해요.';
      updateGuide(function (g) {
        g.maps.saved = {
          badge: badge.value.trim(), title: title.value.trim(), desc: desc.value.trim(),
          label: label.value.trim() || '지도 열기', url: url.value.trim()
        };
      }, '대표 지도 링크를 저장했어요.');
      return '';
    }, cancelAdminEdit);
  }

  function buildPlaceForm(mode, p) {
    var isAdd = mode === 'add';
    var icon = mkInput(p.icon || '📍', { maxlength: '4', 'aria-label': '아이콘' });
    var name = mkInput(p.name || '', { maxlength: '40', 'aria-label': '장소 이름' });
    var desc = mkInput(p.desc || '', { maxlength: '80', 'aria-label': '장소 설명' });
    var url = mkInput(p.url || '', { type: 'url', inputmode: 'url', placeholder: 'https://maps.app.goo.gl/…', 'aria-label': '장소 링크' });
    var fields = [
      h('div', { class: 'row' }, [afField('아이콘', icon), afField('장소 이름', name), afField('설명', desc)]),
      afField('지도 링크 (https://…)', url, true)
    ];
    var idx = isAdd ? -1 : parseInt(mode.split(':')[1], 10);
    return adminForm(isAdd ? '장소 링크 추가' : '장소 링크 수정', fields, function () {
      if (!name.value.trim()) { name.focus(); return '장소 이름을 입력해 주세요.'; }
      var u = url.value.trim();
      if (u && !safeUrl(u)) return '지도 링크는 https:// 로 시작하는 주소여야 해요.';
      var val = { icon: icon.value.trim() || '📍', name: name.value.trim(), desc: desc.value.trim(), url: u };
      var ok = updateGuide(function (g) {
        if (isAdd) g.maps.places.push(val);
        else {
          if (!g.maps.places[idx]) return false;
          g.maps.places[idx] = val;
        }
      }, isAdd ? '장소 링크를 추가했어요.' : '장소 링크를 저장했어요.');
      return ok ? '' : '저장하지 못했어요.';
    }, cancelAdminEdit, isAdd ? '추가' : '저장');
  }

  function buildPlaceItem(p, i, count) {
    var url = safeUrl(p.url);
    var inner = [
      h('span', { class: 'place-ico', 'aria-hidden': 'true', text: p.icon || '📍' }),
      h('span', { class: 'place-txt' }, [h('b', { text: p.name || '' }), h('small', { text: p.desc || '' })]),
      h('span', { class: 'place-go', 'aria-hidden': 'true', text: '›' })
    ];
    var link = url
      ? h('a', { class: 'place-btn', href: url, target: '_blank', rel: 'noopener noreferrer' }, inner)
      : h('div', { class: 'place-btn' }, inner);
    if (!adminOn) return link;
    return h('div', { class: 'place-admin-wrap' }, [
      link,
      adminCtrls([
        adminBtn('✏️ 수정', function () { toggleAdminEdit('place:' + i); }, { aria: (p.name || '장소') + ' 수정', sm: true }),
        adminBtn('↑', function () { updateGuide(function (g) { swapIn(g.maps.places, i, i - 1); }, '순서를 바꿨어요.'); }, { aria: '위로 이동', disabled: i === 0, sm: true }),
        adminBtn('↓', function () { updateGuide(function (g) { swapIn(g.maps.places, i, i + 1); }, '순서를 바꿨어요.'); }, { aria: '아래로 이동', disabled: i === count - 1, sm: true }),
        adminBtn('🗑 삭제', function () { updateGuide(function (g) { g.maps.places.splice(i, 1); }, '장소 링크를 삭제했어요.'); }, { danger: true, sm: true })
      ])
    ]);
  }

  function renderMapsGuide() {
    var el = $('#maps-guide');
    clear(el);
    var m = guide.maps || {};
    el.appendChild(h('span', { class: 'day-tag pill tag-coral', text: m.tag || 'MAPS & CHECKLIST' }));
    el.appendChild(h('h2', { text: m.title || '' }));
    if (m.lede) el.appendChild(h('p', { class: 'lede', text: m.lede }));

    var sv = m.saved || {};
    var savedCard = h('div', { class: 'card saved-card' });
    savedCard.appendChild(h('span', { class: 'saved-badge', text: sv.badge || '★ 저장 목록' }));
    savedCard.appendChild(h('h3', { text: sv.title || '' }));
    if (sv.desc) savedCard.appendChild(h('p', { class: 'muted', text: sv.desc }));
    var surl = safeUrl(sv.url);
    if (surl) savedCard.appendChild(h('a', { class: 'mapbtn big', href: surl, target: '_blank', rel: 'noopener noreferrer', text: sv.label || '지도 열기' }));
    if (adminOn) {
      savedCard.appendChild(h('div', { class: 'admin-ctrls', style: { marginTop: '10px', position: 'relative', zIndex: 1 } }, [
        adminBtn(adminEdit === 'maps-saved' ? '✏️ 편집 중' : '✏️ 대표 지도 편집', function () { toggleAdminEdit('maps-saved'); })
      ]));
    }
    el.appendChild(savedCard);
    if (adminOn && adminEdit === 'maps-saved') el.appendChild(buildSavedMapForm(sv));

    el.appendChild(h('h3', { class: 'sub-h', text: m.placesTitle || '숙소 · 명소' }));
    var grid = h('div', { class: 'place-grid' });
    var places = m.places || [];
    places.forEach(function (p, i) {
      if (adminOn && adminEdit === 'place:' + i) {
        grid.appendChild(buildPlaceForm('edit:' + i, p));
        return;
      }
      grid.appendChild(buildPlaceItem(p, i, places.length));
    });
    if (adminOn && adminEdit === 'place-add') grid.appendChild(buildPlaceForm('add', { icon: '📍', name: '', desc: '', url: '' }));
    el.appendChild(grid);
    if (adminOn && adminEdit !== 'place-add') {
      el.appendChild(h('div', { class: 'admin-ctrls', style: { marginTop: '10px' } }, [
        adminBtn('＋ 장소 링크 추가', function () { toggleAdminEdit('place-add'); })
      ]));
    }
  }

  function renderGuide() {
    if (!guide) return;
    renderHero();
    renderSummary();
    renderAdminToolbar();
    renderGuideDays();
    renderBudgetGuide();
    renderMapsGuide();
    applyDayFilter(activeDay, false);
  }

  /* ======================================================================
     Inline delete confirm helper (confirm()/alert() 미사용)
     ====================================================================== */
  var pendingDeleteKey = null;
  function buildDeleteControl(key, onConfirmed) {
    var wrap = h('span', { class: 'confirm-inline' });
    if (pendingDeleteKey === key) {
      wrap.appendChild(h('span', { class: 'confirm-text', text: '삭제할까요?' }));
      wrap.appendChild(h('button', {
        type: 'button', class: 'btn btn-sm btn-danger-solid', text: '삭제',
        on: { click: function () { pendingDeleteKey = null; onConfirmed(); } }
      }));
      wrap.appendChild(h('button', {
        type: 'button', class: 'btn btn-sm btn-ghost', text: '취소',
        on: { click: function () { pendingDeleteKey = null; renderBoard(); renderQna(); } }
      }));
    } else {
      wrap.appendChild(h('button', {
        type: 'button', class: 'act-btn danger', text: '삭제',
        on: { click: function () { pendingDeleteKey = key; renderBoard(); renderQna(); } }
      }));
    }
    return wrap;
  }

  /* ======================================================================
     Checklist (지도 탭)
     ====================================================================== */
  var chkListEl = $('#checklist'), chkSummary = $('#chk-summary'), chkBar = $('#chk-bar'), chkFill = $('#chk-bar-fill');
  var chkForm = $('#chk-add-form'), chkInput = $('#chk-input'), chkError = $('#chk-error');
  var pendingCheckDelete = null;

  function orderedCheckItems(st) {
    var out = [];
    Store.DEFAULT_CHECK_IDS.forEach(function (id) { if (st.checks[id]) out.push(st.checks[id]); });
    var custom = Object.keys(st.checks)
      .filter(function (id) { return Store.DEFAULT_CHECK_IDS.indexOf(id) < 0; })
      .map(function (id) { return st.checks[id]; });
    custom.sort(function (a, b) { return (a.createdAt || 0) - (b.createdAt || 0) || (a.id < b.id ? -1 : 1); });
    return out.concat(custom);
  }

  function deleteCheck(id) {
    var ok = Store.mutate(function (d) {
      if (!d.checks[id] || !d.checks[id].custom) return false;
      delete d.checks[id];
      d.tombstones['checks:' + id] = Date.now();
    });
    if (ok) toast('항목을 삭제했어요.');
  }

  function renderChecklist() {
    var st = Store.getState();
    var items = orderedCheckItems(st);
    clear(chkListEl);
    var done = 0;
    items.forEach(function (it) {
      if (it.done) done++;
      var cbId = 'chk-' + it.id;
      var cb = h('input', { type: 'checkbox', id: cbId });
      cb.checked = !!it.done;
      cb.addEventListener('change', function () {
        Store.mutate(function (d) {
          if (!d.checks[it.id]) return false;
          d.checks[it.id].done = cb.checked;
          d.checks[it.id].updatedAt = Date.now();
        });
        var st2 = Store.getState();
        var its = orderedCheckItems(st2);
        var dn = its.filter(function (x) { return x.done; }).length;
        toast(cb.checked ? ('완료! ' + dn + ' / ' + its.length) : ('체크 해제 · ' + dn + ' / ' + its.length + ' 완료'));
      });
      var li = h('li', { class: (it.custom ? 'custom ' : '') + (it.done ? 'done' : ''), dataset: { id: it.id } }, [
        h('label', { for: cbId }, [cb, h('span', { text: it.text })])
      ]);
      if (it.custom) {
        if (pendingCheckDelete === it.id) {
          li.appendChild(h('span', { class: 'confirm-inline' }, [
            h('button', { type: 'button', class: 'btn btn-sm btn-danger-solid', text: '삭제', 'aria-label': '항목 삭제 확인', on: { click: function () { pendingCheckDelete = null; deleteCheck(it.id); } } }),
            h('button', { type: 'button', class: 'btn btn-sm btn-ghost', text: '취소', on: { click: function () { pendingCheckDelete = null; renderChecklist(); } } })
          ]));
        } else {
          li.appendChild(h('button', {
            type: 'button', class: 'chk-del', text: '삭제', 'aria-label': it.text + ' 항목 삭제',
            on: { click: function () { pendingCheckDelete = it.id; renderChecklist(); } }
          }));
        }
      }
      chkListEl.appendChild(li);
    });
    var total = items.length;
    chkSummary.textContent = done + ' / ' + total + ' 완료';
    var pct = total ? Math.round((done / total) * 100) : 0;
    chkFill.style.width = pct + '%';
    chkBar.setAttribute('aria-valuenow', String(pct));
    chkBar.setAttribute('aria-valuetext', done + ' / ' + total + ' 완료');
  }

  chkForm.addEventListener('submit', function (ev) {
    ev.preventDefault();
    var text = chkInput.value.trim();
    chkError.hidden = true;
    if (!text) {
      chkError.textContent = '추가할 항목을 입력해 주세요.';
      chkError.hidden = false;
      chkInput.focus();
      return;
    }
    if (text.length > 80) {
      chkError.textContent = '항목은 80자 이내로 적어 주세요.';
      chkError.hidden = false;
      chkInput.focus();
      return;
    }
    var exists = orderedCheckItems(Store.getState()).some(function (it) { return (it.text || '').trim() === text; });
    if (exists) {
      chkError.textContent = '이미 있는 항목이에요.';
      chkError.hidden = false;
      chkInput.focus();
      return;
    }
    var now = Date.now();
    Store.mutate(function (d) {
      var id = Store.newId('chk');
      d.checks[id] = { id: id, text: text, done: false, custom: true, createdAt: now, updatedAt: now };
    });
    chkInput.value = '';
    toast('준비 항목을 추가했어요.');
    chkInput.focus();
  });

  /* ======================================================================
     Drafts + focus restoration for dynamic comment/answer forms
     ====================================================================== */
  var drafts = {};
  var forceFocusKey = null;
  function restoreFocus(container, key) {
    if (!key) return;
    var el = container.querySelector('[data-draft-key="' + key + '"]');
    if (!el) return;
    try {
      el.focus();
      if (typeof el.setSelectionRange === 'function') el.setSelectionRange(el.value.length, el.value.length);
    } catch (e) {}
  }
  function activeDraftKey() {
    var a = document.activeElement;
    return (a && a.dataset && a.dataset.draftKey) ? a.dataset.draftKey : null;
  }

  /* ======================================================================
     Family Board (게시판)
     ====================================================================== */
  var POST_CATS = ['자유글', '일정 제안', '맛집·쇼핑', '공지'];
  var activePostCat = '전체';
  var postSearch = '';
  var editingPostId = null;
  var openCommentPostId = null;
  var postForm = $('#post-form'), postCat = $('#post-cat'), postTitle = $('#post-title'), postBody = $('#post-body'), postError = $('#post-error');
  var postListEl = $('#post-list'), postSearchEl = $('#post-search'), postCountEl = $('#post-count');

  $$('#post-filters .chip-btn').forEach(function (btn) {
    btn.addEventListener('click', function () {
      activePostCat = btn.getAttribute('data-cat');
      $$('#post-filters .chip-btn').forEach(function (b) {
        var on = b === btn;
        b.classList.toggle('on', on);
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
      renderBoard();
    });
  });
  postSearchEl.addEventListener('input', function () {
    postSearch = postSearchEl.value;
    renderBoard();
  });

  postForm.addEventListener('submit', function (ev) {
    ev.preventDefault();
    var title = postTitle.value.trim();
    var body = postBody.value.trim();
    if (!title) {
      postError.textContent = '제목을 입력해 주세요.';
      postError.hidden = false;
      postTitle.focus();
      return;
    }
    if (!body) {
      postError.textContent = '내용을 입력해 주세요.';
      postError.hidden = false;
      postBody.focus();
      return;
    }
    postError.hidden = true;
    var author = getAuthor();
    var now = Date.now();
    var id = Store.newId('p');
    Store.mutate(function (d) {
      d.posts[id] = {
        id: id, author: author.name, team: author.team, category: postCat.value,
        title: title, body: body, createdAt: new Date(now).toISOString(), updatedAt: now, likes: {}
      };
    });
    postTitle.value = '';
    postBody.value = '';
    if (activePostCat !== '전체' && activePostCat !== postCat.value) {
      activePostCat = '전체';
      $$('#post-filters .chip-btn').forEach(function (b) {
        var on = b.getAttribute('data-cat') === '전체';
        b.classList.toggle('on', on);
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
    }
    renderBoard();
    toast(author.hasName ? (author.name + '님, 글이 올라갔어요!') : '글이 올라갔어요! (이름을 입력하면 작성자로 표시돼요)');
  });

  function updateBoardChipCounts(posts) {
    $$('#post-filters .chip-btn').forEach(function (btn) {
      var cat = btn.getAttribute('data-cat');
      var n = cat === '전체' ? posts.length : posts.filter(function (p) { return p.category === cat; }).length;
      var c = btn.querySelector('.chip-count');
      if (!c) { c = h('span', { class: 'chip-count' }); btn.appendChild(c); }
      c.textContent = String(n);
    });
  }

  function toggleLike(p) {
    var dev = Store.getDeviceId();
    var wasLiked = !!(p.likes && p.likes[dev]);
    Store.mutate(function (d) {
      var it = d.posts[p.id];
      if (!it) return false;
      if (!it.likes || typeof it.likes !== 'object') it.likes = {};
      if (it.likes[dev]) delete it.likes[dev]; else it.likes[dev] = true;
      it.updatedAt = Date.now();
    });
    toast(wasLiked ? '공감을 취소했어요.' : '공감했어요! 👍');
  }

  function togglePin(p) {
    Store.mutate(function (d) {
      var it = d.posts[p.id];
      if (!it) return false;
      it.pinned = !it.pinned;
      it.updatedAt = Date.now();
    });
    toast(p.pinned ? '상단 고정을 해제했어요.' : '게시판 상단에 고정했어요 📌');
  }

  function deletePostConfirmed(p) {
    Store.mutate(function (d) {
      if (!d.posts[p.id]) return false;
      var ts = Date.now();
      Object.keys(d.comments).forEach(function (cid) {
        if (d.comments[cid].pid === p.id) {
          delete d.comments[cid];
          d.tombstones['comments:' + cid] = ts;
        }
      });
      delete d.posts[p.id];
      d.tombstones['posts:' + p.id] = ts;
    });
    if (openCommentPostId === p.id) openCommentPostId = null;
    if (editingPostId === p.id) editingPostId = null;
    delete drafts['c:' + p.id];
    toast('글을 삭제했어요.');
  }

  function buildPostEditForm(p) {
    var catSel = h('select', { class: 'field', 'aria-label': '글 분류 수정' });
    POST_CATS.forEach(function (c) {
      var o = h('option', { value: c, text: c });
      if ((p.category || '자유글') === c) o.selected = true;
      catSel.appendChild(o);
    });
    var titleInp = h('input', { class: 'field', type: 'text', maxlength: '80', 'aria-label': '글 제목 수정', dataset: { editTitle: '1' } });
    titleInp.value = p.title || '';
    var bodyInp = h('textarea', { class: 'field', maxlength: '2000', 'aria-label': '글 내용 수정' });
    bodyInp.value = p.body || '';
    var errEl = h('p', { class: 'form-error', hidden: true });
    var form = h('form', { class: 'edit-form', novalidate: true }, [
      h('div', { class: 'edit-row' }, [catSel, titleInp]),
      bodyInp,
      errEl,
      h('div', { class: 'edit-actions' }, [
        h('button', { type: 'button', class: 'btn btn-sm btn-ghost', text: '취소', on: { click: function () { editingPostId = null; renderBoard(); } } }),
        h('button', { type: 'submit', class: 'btn btn-sm btn-teal', text: '저장' })
      ])
    ]);
    form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      var t = titleInp.value.trim();
      var b = bodyInp.value.trim();
      if (!t) { errEl.textContent = '제목을 입력해 주세요.'; errEl.hidden = false; titleInp.focus(); return; }
      if (!b) { errEl.textContent = '내용을 입력해 주세요.'; errEl.hidden = false; bodyInp.focus(); return; }
      editingPostId = null;
      Store.mutate(function (d) {
        var it = d.posts[p.id];
        if (!it) return false;
        it.category = catSel.value;
        it.title = t;
        it.body = b;
        it.editedAt = Date.now();
        it.updatedAt = Date.now();
      });
      toast('글을 수정했어요.');
    });
    return form;
  }

  function buildPostCard(p, comments) {
    var dev = Store.getDeviceId();
    var likeCount = p.likes ? Object.keys(p.likes).length : 0;
    var liked = !!(p.likes && p.likes[dev]);
    var card = h('article', { class: 'entry-card' + (p.pinned ? ' pinned' : ''), dataset: { postId: p.id } });

    var meta = h('div', { class: 'entry-meta' }, [
      p.pinned ? h('span', { class: 'badge-pill pinned-badge', text: '📌 고정' }) : null,
      h('span', { class: 'badge-pill c-cat', text: p.category || '자유글' }),
      h('span', { class: 'badge-pill ' + teamClass(p.team), text: p.team || '파주팀' }),
      h('span', { class: 'entry-author', text: p.author || '가족' }),
      h('span', { class: 'entry-time', text: fmtTime(p.createdAt) + (p.editedAt ? ' · 수정됨' : '') })
    ]);
    card.appendChild(h('div', { class: 'entry-head' }, [meta]));

    if (editingPostId === p.id) {
      card.appendChild(buildPostEditForm(p));
    } else {
      card.appendChild(h('h3', { class: 'entry-title', text: p.title || '' }));
      card.appendChild(h('p', { class: 'entry-body', text: p.body || '' }));
    }

    var likeBtn = h('button', {
      type: 'button', class: 'act-btn' + (liked ? ' on' : ''), 'aria-pressed': liked ? 'true' : 'false',
      'aria-label': '공감 ' + likeCount + '개', on: { click: function () { toggleLike(p); } }
    }, ['👍 ', h('span', { text: likeCount })]);
    var cBtn = h('button', {
      type: 'button', class: 'act-btn', 'aria-expanded': openCommentPostId === p.id ? 'true' : 'false',
      text: '💬 댓글 ' + comments.length,
      on: { click: function () { pendingDeleteKey = null; openCommentPostId = (openCommentPostId === p.id) ? null : p.id; renderBoard(); } }
    });
    var editBtn = h('button', {
      type: 'button', class: 'act-btn', text: '✏️ 수정', 'aria-label': '글 수정',
      on: { click: function () { pendingDeleteKey = null; editingPostId = p.id; openCommentPostId = null; renderBoard(); var el = postListEl.querySelector('[data-edit-title]'); if (el) el.focus(); } }
    });
    var actionNodes = [likeBtn, cBtn];
    if (adminOn) {
      actionNodes.push(h('button', {
        type: 'button', class: 'act-btn' + (p.pinned ? ' pin-on' : ''), 'aria-pressed': p.pinned ? 'true' : 'false',
        text: p.pinned ? '📌 고정 해제' : '📌 고정',
        on: { click: function () { togglePin(p); } }
      }));
    }
    actionNodes.push(editBtn, buildDeleteControl('post:' + p.id, function () { deletePostConfirmed(p); }));
    card.appendChild(h('div', { class: 'entry-actions' }, actionNodes));

    if (comments.length > 0 || openCommentPostId === p.id) {
      var sorted = comments.slice().sort(function (a, b) { return (a.createdAt || '').localeCompare(b.createdAt || ''); });
      var thread = h('div', { class: 'thread-list' });
      sorted.forEach(function (c) {
        var cMeta = h('div', { class: 'entry-meta' }, [
          h('span', { class: 'badge-pill ' + teamClass(c.team), text: c.team || '파주팀' }),
          h('span', { class: 'entry-author', text: c.author || '가족' }),
          h('span', { class: 'entry-time', text: fmtTime(c.createdAt) })
        ]);
        var del = buildDeleteControl('comment:' + c.id, function () {
          Store.mutate(function (d) {
            if (!d.comments[c.id]) return false;
            delete d.comments[c.id];
            d.tombstones['comments:' + c.id] = Date.now();
          });
          toast('댓글을 삭제했어요.');
        });
        thread.appendChild(h('div', { class: 'thread-item' }, [
          h('div', { class: 'entry-head' }, [cMeta, del]),
          h('p', { class: 'entry-body', text: c.body || '' })
        ]));
      });

      if (openCommentPostId === p.id) {
        var draftKey = 'c:' + p.id;
        var rInput = h('textarea', { class: 'field', rows: '1', placeholder: '댓글을 입력하세요', maxlength: '500', 'aria-label': '댓글 입력', dataset: { draftKey: draftKey } });
        rInput.value = drafts[draftKey] || '';
        rInput.addEventListener('input', function () { drafts[draftKey] = rInput.value; });
        var rForm = h('form', { class: 'reply-form' }, [
          rInput,
          h('button', { type: 'submit', class: 'btn btn-primary', text: '등록' })
        ]);
        rForm.addEventListener('submit', function (ev) {
          ev.preventDefault();
          var txt = rInput.value.trim();
          if (!txt) { rInput.focus(); toast('댓글 내용을 입력해 주세요.'); return; }
          var a = getAuthor();
          var now = Date.now();
          var cid = Store.newId('c');
          delete drafts[draftKey];
          forceFocusKey = draftKey;
          Store.mutate(function (d) {
            d.comments[cid] = { id: cid, pid: p.id, author: a.name, team: a.team, body: txt, createdAt: new Date(now).toISOString(), updatedAt: now };
          });
          toast('댓글을 달았어요!');
        });
        thread.appendChild(rForm);
      }
      card.appendChild(thread);
    }
    return card;
  }

  function renderBoard() {
    var st = Store.getState();
    var posts = Object.keys(st.posts).map(function (k) { return st.posts[k]; });
    posts.sort(function (a, b) {
      if (!!a.pinned !== !!b.pinned) return a.pinned ? -1 : 1;
      return (b.createdAt || '').localeCompare(a.createdAt || '') || (b.updatedAt || 0) - (a.updatedAt || 0);
    });
    updateBoardChipCounts(posts);

    var q = postSearch.trim().toLowerCase();
    var filtered = posts.filter(function (p) {
      if (activePostCat !== '전체' && p.category !== activePostCat) return false;
      if (q) {
        var hay = ((p.title || '') + ' ' + (p.body || '') + ' ' + (p.author || '') + ' ' + (p.team || '')).toLowerCase();
        if (hay.indexOf(q) < 0) return false;
      }
      return true;
    });

    var refocusKey = forceFocusKey || activeDraftKey();
    forceFocusKey = null;

    clear(postListEl);
    if (q || activePostCat !== '전체') {
      postCountEl.textContent = '조건에 맞는 글 ' + filtered.length + '건 / 전체 ' + posts.length + '건';
    } else {
      postCountEl.textContent = posts.length ? ('글 ' + posts.length + '건') : '';
    }

    if (filtered.length === 0) {
      var empty = h('div', { class: 'empty-box' });
      if (posts.length === 0) {
        empty.appendChild(h('b', { text: '아직 올라온 글이 없어요' }));
        empty.appendChild(h('span', { text: '1.17 자유 일정에 가고 싶은 곳이나 1.19 저녁 메뉴를 먼저 올려 보세요!' }));
      } else if (q) {
        empty.appendChild(h('b', { text: '‘' + postSearch.trim() + '’ 검색 결과가 없어요' }));
        empty.appendChild(h('span', { text: '다른 검색어를 입력하거나 검색어를 지워 보세요.' }));
      } else {
        empty.appendChild(h('b', { text: '‘' + activePostCat + '’ 글이 아직 없어요' }));
        empty.appendChild(h('span', { text: '다른 분류를 골라 보거나 첫 글을 올려 보세요.' }));
      }
      postListEl.appendChild(empty);
      restoreFocus(postListEl, refocusKey);
      return;
    }

    var commentsByPost = {};
    Object.keys(st.comments).forEach(function (k) {
      var c = st.comments[k];
      if (!commentsByPost[c.pid]) commentsByPost[c.pid] = [];
      commentsByPost[c.pid].push(c);
    });

    filtered.forEach(function (p) {
      postListEl.appendChild(buildPostCard(p, commentsByPost[p.id] || []));
    });
    restoreFocus(postListEl, refocusKey);
  }

  /* ======================================================================
     Family Q&A
     ====================================================================== */
  var Q_TAGS = ['숙소·이동', '교토 투어', '유니버셜', '경비·예약', '기타'];
  var activeQStatus = '전체';
  var qSearch = '';
  var editingQuestionId = null;
  var openAnswerQid = null;
  var qForm = $('#q-form'), qTag = $('#q-tag'), qBody = $('#q-body'), qError = $('#q-error');
  var qListEl = $('#q-list'), qSearchEl = $('#q-search'), qCountEl = $('#q-count');

  $$('#q-filters .chip-btn').forEach(function (btn) {
    btn.addEventListener('click', function () {
      activeQStatus = btn.getAttribute('data-status');
      $$('#q-filters .chip-btn').forEach(function (b) {
        var on = b === btn;
        b.classList.toggle('on', on);
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
      renderQna();
    });
  });
  qSearchEl.addEventListener('input', function () {
    qSearch = qSearchEl.value;
    renderQna();
  });

  qForm.addEventListener('submit', function (ev) {
    ev.preventDefault();
    var text = qBody.value.trim();
    if (!text) {
      qError.textContent = '질문 내용을 입력해 주세요.';
      qError.hidden = false;
      qBody.focus();
      return;
    }
    qError.hidden = true;
    var author = getAuthor();
    var now = Date.now();
    var id = Store.newId('q');
    var tagVal = qTag.value;
    Store.mutate(function (d) {
      d.questions[id] = {
        id: id, author: author.name, team: author.team, tag: tagVal,
        question: text, resolved: false, createdAt: new Date(now).toISOString(), updatedAt: now
      };
    });
    qBody.value = '';
    if (activeQStatus === '해결됨') {
      activeQStatus = '전체';
      $$('#q-filters .chip-btn').forEach(function (b) {
        var on = b.getAttribute('data-status') === '전체';
        b.classList.toggle('on', on);
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
    }
    renderQna();
    toast(author.hasName ? (author.name + '님, 질문을 올렸어요!') : '질문을 올렸어요! (이름을 입력하면 작성자로 표시돼요)');
  });

  function updateQnaChipCounts(questions) {
    $$('#q-filters .chip-btn').forEach(function (btn) {
      var stt = btn.getAttribute('data-status');
      var n = questions.length;
      if (stt === '답변 대기') n = questions.filter(function (q) { return !q.resolved; }).length;
      else if (stt === '해결됨') n = questions.filter(function (q) { return !!q.resolved; }).length;
      var c = btn.querySelector('.chip-count');
      if (!c) { c = h('span', { class: 'chip-count' }); btn.appendChild(c); }
      c.textContent = String(n);
    });
  }

  function buildQuestionEditForm(q) {
    var tagSel = h('select', { class: 'field', 'aria-label': '질문 주제 수정' });
    Q_TAGS.forEach(function (t) {
      var o = h('option', { value: t, text: t });
      if ((q.tag || '기타') === t) o.selected = true;
      tagSel.appendChild(o);
    });
    var qInp = h('textarea', { class: 'field', maxlength: '1000', 'aria-label': '질문 내용 수정', dataset: { editQ: '1' } });
    qInp.value = q.question || '';
    var errEl = h('p', { class: 'form-error', hidden: true });
    var form = h('form', { class: 'edit-form', novalidate: true }, [
      h('div', { class: 'edit-row' }, [tagSel]),
      qInp,
      errEl,
      h('div', { class: 'edit-actions' }, [
        h('button', { type: 'button', class: 'btn btn-sm btn-ghost', text: '취소', on: { click: function () { editingQuestionId = null; renderQna(); } } }),
        h('button', { type: 'submit', class: 'btn btn-sm btn-coral', text: '저장' })
      ])
    ]);
    form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      var txt = qInp.value.trim();
      if (!txt) { errEl.textContent = '질문 내용을 입력해 주세요.'; errEl.hidden = false; qInp.focus(); return; }
      editingQuestionId = null;
      Store.mutate(function (d) {
        var it = d.questions[q.id];
        if (!it) return false;
        it.tag = tagSel.value;
        it.question = txt;
        it.editedAt = Date.now();
        it.updatedAt = Date.now();
      });
      toast('질문을 수정했어요.');
    });
    return form;
  }

  function buildQuestionCard(q, answers) {
    var card = h('article', { class: 'entry-card', dataset: { qid: q.id } });
    var meta = h('div', { class: 'entry-meta' }, [
      h('span', { class: 'badge-pill ' + (q.resolved ? 's-done' : 's-wait'), text: q.resolved ? '해결됨' : '답변 대기' }),
      h('span', { class: 'badge-pill c-cat', text: q.tag || '기타' }),
      h('span', { class: 'badge-pill ' + teamClass(q.team), text: q.team || '파주팀' }),
      h('span', { class: 'entry-author', text: q.author || '가족' }),
      h('span', { class: 'entry-time', text: fmtTime(q.createdAt) + (q.editedAt ? ' · 수정됨' : '') })
    ]);
    card.appendChild(h('div', { class: 'entry-head' }, [meta]));

    if (editingQuestionId === q.id) {
      card.appendChild(buildQuestionEditForm(q));
    } else {
      card.appendChild(h('div', { class: 'q-lead' }, [
        h('span', { class: 'q-mark', text: 'Q' }),
        h('p', { class: 'q-text', text: q.question || '' })
      ]));
    }

    var ansBtn = h('button', {
      type: 'button', class: 'act-btn', 'aria-expanded': openAnswerQid === q.id ? 'true' : 'false',
      text: '💬 ' + (answers.length ? '답변 ' + answers.length : '답변 달기'),
      on: { click: function () { pendingDeleteKey = null; openAnswerQid = (openAnswerQid === q.id) ? null : q.id; renderQna(); } }
    });
    var resolveBtn = h('button', {
      type: 'button', class: 'act-btn' + (q.resolved ? '' : ' on'),
      text: q.resolved ? '↩ 다시 열기' : '✅ 해결됨 표시',
      'aria-label': q.resolved ? '질문 다시 열기' : '해결됨으로 표시',
      on: {
        click: function () {
          Store.mutate(function (d) {
            var it = d.questions[q.id];
            if (!it) return false;
            it.resolved = !it.resolved;
            it.updatedAt = Date.now();
          });
          toast(q.resolved ? '다시 답변 대기로 바꿨어요.' : '해결됨으로 표시했어요.');
        }
      }
    });
    var editBtn = h('button', {
      type: 'button', class: 'act-btn', text: '✏️ 수정', 'aria-label': '질문 수정',
      on: {
        click: function () {
          pendingDeleteKey = null; editingQuestionId = q.id; openAnswerQid = null; renderQna();
          var el = qListEl.querySelector('[data-edit-q]');
          if (el) el.focus();
        }
      }
    });
    var actions = h('div', { class: 'entry-actions' }, [
      ansBtn, resolveBtn, editBtn,
      buildDeleteControl('question:' + q.id, function () {
        Store.mutate(function (d) {
          if (!d.questions[q.id]) return false;
          var ts = Date.now();
          Object.keys(d.answers).forEach(function (aid) {
            if (d.answers[aid].qid === q.id) {
              delete d.answers[aid];
              d.tombstones['answers:' + aid] = ts;
            }
          });
          delete d.questions[q.id];
          d.tombstones['questions:' + q.id] = ts;
        });
        if (openAnswerQid === q.id) openAnswerQid = null;
        if (editingQuestionId === q.id) editingQuestionId = null;
        delete drafts['a:' + q.id];
        toast('질문을 삭제했어요.');
      })
    ]);
    card.appendChild(actions);

    if (answers.length > 0 || openAnswerQid === q.id) {
      var sorted = answers.slice().sort(function (a, b) { return (a.createdAt || '').localeCompare(b.createdAt || ''); });
      var thread = h('div', { class: 'thread-list' });
      sorted.forEach(function (a) {
        var aMeta = h('div', { class: 'entry-meta' }, [
          h('span', { class: 'a-mark', text: 'A' }),
          h('span', { class: 'badge-pill ' + teamClass(a.team), text: a.team || '파주팀' }),
          h('span', { class: 'entry-author', text: a.author || '가족' }),
          h('span', { class: 'entry-time', text: fmtTime(a.createdAt) })
        ]);
        var del = buildDeleteControl('answer:' + a.id, function () {
          Store.mutate(function (d) {
            if (!d.answers[a.id]) return false;
            delete d.answers[a.id];
            d.tombstones['answers:' + a.id] = Date.now();
          });
          toast('답변을 삭제했어요.');
        });
        thread.appendChild(h('div', { class: 'thread-item' }, [
          h('div', { class: 'entry-head' }, [aMeta, del]),
          h('p', { class: 'entry-body', text: a.body || '' })
        ]));
      });

      if (openAnswerQid === q.id) {
        var draftKey = 'a:' + q.id;
        var aInput = h('textarea', { class: 'field', rows: '1', placeholder: '답변을 입력하세요', maxlength: '1000', 'aria-label': '답변 입력', dataset: { draftKey: draftKey } });
        aInput.value = drafts[draftKey] || '';
        aInput.addEventListener('input', function () { drafts[draftKey] = aInput.value; });
        var aForm = h('form', { class: 'reply-form' }, [
          aInput,
          h('button', { type: 'submit', class: 'btn btn-teal', text: '등록' })
        ]);
        aForm.addEventListener('submit', function (ev) {
          ev.preventDefault();
          var txt = aInput.value.trim();
          if (!txt) { aInput.focus(); toast('답변 내용을 입력해 주세요.'); return; }
          var au = getAuthor();
          var now = Date.now();
          var aid = Store.newId('a');
          delete drafts[draftKey];
          forceFocusKey = draftKey;
          Store.mutate(function (d) {
            d.answers[aid] = { id: aid, qid: q.id, author: au.name, team: au.team, body: txt, createdAt: new Date(now).toISOString(), updatedAt: now };
          });
          toast('답변을 등록했어요!');
        });
        thread.appendChild(aForm);
      }
      card.appendChild(thread);
    }
    return card;
  }

  function renderQna() {
    var st = Store.getState();
    var questions = Object.keys(st.questions).map(function (k) { return st.questions[k]; });
    questions.sort(function (a, b) {
      if (!!a.resolved !== !!b.resolved) return a.resolved ? 1 : -1;
      return (b.createdAt || '').localeCompare(a.createdAt || '') || (b.updatedAt || 0) - (a.updatedAt || 0);
    });
    updateQnaChipCounts(questions);

    var answersByQ = {};
    Object.keys(st.answers).forEach(function (k) {
      var a = st.answers[k];
      if (!answersByQ[a.qid]) answersByQ[a.qid] = [];
      answersByQ[a.qid].push(a);
    });

    var q = qSearch.trim().toLowerCase();
    var filtered = questions.filter(function (item) {
      if (activeQStatus === '답변 대기' && item.resolved) return false;
      if (activeQStatus === '해결됨' && !item.resolved) return false;
      if (q) {
        var ansText = (answersByQ[item.id] || []).map(function (a) { return (a.body || '') + ' ' + (a.author || ''); }).join(' ');
        var hay = ((item.question || '') + ' ' + (item.tag || '') + ' ' + (item.author || '') + ' ' + (item.team || '') + ' ' + ansText).toLowerCase();
        if (hay.indexOf(q) < 0) return false;
      }
      return true;
    });

    var refocusKey = forceFocusKey || activeDraftKey();
    forceFocusKey = null;

    clear(qListEl);
    if (q || activeQStatus !== '전체') {
      qCountEl.textContent = '조건에 맞는 질문 ' + filtered.length + '건 / 전체 ' + questions.length + '건';
    } else {
      qCountEl.textContent = questions.length ? ('질문 ' + questions.length + '건') : '';
    }

    if (filtered.length === 0) {
      var empty = h('div', { class: 'empty-box' });
      if (questions.length === 0) {
        empty.appendChild(h('b', { text: '아직 올라온 질문이 없어요' }));
        empty.appendChild(h('span', { text: '짐 싸기, 온천 준비물, 유니버셜 일정 등 궁금한 점을 편하게 물어보세요!' }));
      } else if (q) {
        empty.appendChild(h('b', { text: '‘' + qSearch.trim() + '’ 검색 결과가 없어요' }));
        empty.appendChild(h('span', { text: '다른 검색어를 입력하거나 검색어를 지워 보세요.' }));
      } else {
        empty.appendChild(h('b', { text: '‘' + activeQStatus + '’ 질문이 없어요' }));
        empty.appendChild(h('span', { text: '다른 상태를 골라 보세요.' }));
      }
      qListEl.appendChild(empty);
      restoreFocus(qListEl, refocusKey);
      return;
    }

    filtered.forEach(function (item) {
      qListEl.appendChild(buildQuestionCard(item, answersByQ[item.id] || []));
    });
    restoreFocus(qListEl, refocusKey);
  }

  /* ======================================================================
     Badges & counts
     ====================================================================== */
  function updateBadges() {
    var st = Store.getState();
    var postCount = Object.keys(st.posts).length;
    var qs = Object.keys(st.questions).map(function (k) { return st.questions[k]; });
    var openQ = qs.filter(function (q) { return !q.resolved; }).length;

    $$('[data-badge="board"]').forEach(function (b) { b.textContent = String(postCount); b.hidden = postCount === 0; });
    $$('[data-badge="qna"]').forEach(function (b) { b.textContent = String(openQ); b.hidden = openQ === 0; });

    var qbPost = $('#qb-post-text'), qbQ = $('#qb-q-text');
    if (qbPost) qbPost.textContent = postCount ? ('글 ' + postCount + '건 공유 중') : '글·후기·제안 나누기';
    if (qbQ) qbQ.textContent = openQ ? ('답변 대기 ' + openQ + '건') : (qs.length ? ('질문 ' + qs.length + '건 · 모두 해결') : '궁금한 점 물어보기');
  }

  /* ======================================================================
     Store change → re-render
     ====================================================================== */
  Store.on('change', function () {
    reconcileGuideFromState();
    if (!adminEditingFocused()) renderGuide();
    renderChecklist();
    renderBoard();
    renderQna();
    updateBadges();
  });

  /* ======================================================================
     Sync settings modal
     ====================================================================== */
  var syncChip = $('#sync-chip'), syncChipText = $('#sync-chip-text');
  var syncModal = $('#sync-modal'), syncCard = $('#sync-status-card');
  var syncTitle = $('#sync-status-title'), syncDesc = $('#sync-status-desc'), syncLast = $('#sync-last');
  var syncUrl = $('#sync-url'), syncError = $('#sync-error');
  var syncConnectBtn = $('#sync-connect'), syncDisconnectBtn = $('#sync-disconnect'), syncNowBtn = $('#sync-now');
  var syncDefaultBtn = $('#sync-default');
  var modalOpen = false, modalReturnFocus = null;
  var sheetAdminBtn = $('#sheet-admin-btn');

  var STATUS_TEXT = {
    local: { chip: '로컬 저장', title: '로컬 저장 모드', desc: '지금은 이 기기의 브라우저에만 저장돼요. 가족끼리 실시간으로 나누려면 아래에 가족 공유 주소를 연결하세요.' },
    connecting: { chip: '연결 중…', title: '연결하는 중…', desc: '가족 공유 주소로 처음 데이터를 주고받고 있어요.' },
    syncing: { chip: '동기화 중…', title: '동기화 중…', desc: '가족과 데이터를 주고받고 있어요.' },
    connected: { chip: '가족 동기화', title: '가족 실시간 동기화 연결됨', desc: '가족이 올린 글·질문·댓글·체크리스트·가이드북 편집 내용이 약 5초마다 자동으로 서로에게 반영돼요.' },
    error: { chip: '연결 오류', title: '동기화 연결에 문제가 있어요', desc: '' }
  };

  function relTime(ts) {
    if (!ts) return '';
    var diff = Date.now() - ts;
    if (diff < 5000) return '방금 전';
    if (diff < 60000) return Math.floor(diff / 1000) + '초 전';
    if (diff < 3600000) return Math.floor(diff / 60000) + '분 전';
    var d = new Date(ts);
    return (d.getMonth() + 1) + '.' + d.getDate() + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }

  function onSyncStatus(st) {
    var t = STATUS_TEXT[st.state] || STATUS_TEXT.local;
    syncChip.setAttribute('data-state', st.state);
    syncChipText.textContent = t.chip;
    syncCard.setAttribute('data-state', st.state);
    syncTitle.textContent = t.title;
    syncDesc.textContent = st.state === 'error'
      ? ('문제: ' + (st.lastError || '알 수 없는 오류') + ' — 주소와 액세스 권한(‘모든 사용자’)을 확인한 뒤 ‘지금 동기화’를 눌러 보세요.')
      : t.desc;
    syncLast.textContent = st.lastSyncAt ? ('마지막 동기화: ' + relTime(st.lastSyncAt)) : '';
    var isCloud = !!Store.getSyncConfig().url;
    syncNowBtn.hidden = !isCloud;
    syncDisconnectBtn.hidden = !isCloud;
    if (syncDefaultBtn) syncDefaultBtn.hidden = isCloud || !Store.DEFAULT_SYNC_URL;
    if (document.activeElement !== syncUrl) syncUrl.value = Store.getSyncConfig().url;
    syncConnectBtn.textContent = isCloud ? '주소 변경' : '연결하기';
  }
  Sync.onStatus(onSyncStatus);

  setInterval(function () {
    if (!modalOpen) return;
    var s = Sync.getStatus();
    if (s.lastSyncAt) syncLast.textContent = '마지막 동기화: ' + relTime(s.lastSyncAt);
  }, 15000);

  function openSyncModal() {
    modalOpen = true;
    modalReturnFocus = document.activeElement;
    syncModal.hidden = false;
    document.documentElement.classList.add('no-scroll');
    syncError.hidden = true;
    syncUrl.value = Store.getSyncConfig().url;
    if (Store.DEFAULT_SYNC_URL) syncUrl.placeholder = Store.DEFAULT_SYNC_URL;
    onSyncStatus(Sync.getStatus());
    syncSheetAdminBtn.textContent = adminOn ? '🔓 관리자 모드 켜짐 · PIN 변경' : '🔐 관리자 모드 진입';
    setTimeout(function () { $('#sync-close').focus(); }, 30);
  }
  function closeSyncModal() {
    if (!modalOpen) return;
    modalOpen = false;
    syncModal.hidden = true;
    if (!pinOpen) document.documentElement.classList.remove('no-scroll');
    if (modalReturnFocus && typeof modalReturnFocus.focus === 'function') modalReturnFocus.focus();
    modalReturnFocus = null;
  }
  syncChip.addEventListener('click', openSyncModal);
  $('#footer-sync').addEventListener('click', openSyncModal);
  $('#sync-close').addEventListener('click', closeSyncModal);
  $$('[data-close-sync]').forEach(function (el) { el.addEventListener('click', closeSyncModal); });

  syncUrl.addEventListener('keydown', function (ev) {
    if (ev.key === 'Enter') { ev.preventDefault(); syncConnectBtn.click(); }
  });

  syncConnectBtn.addEventListener('click', function () {
    syncError.hidden = true;
    syncConnectBtn.disabled = true;
    var url = syncUrl.value.trim();
    Sync.connect(url).then(function () {
      toast('가족 동기화를 연결했어요!');
      onSyncStatus(Sync.getStatus());
    }).catch(function (err) {
      syncError.textContent = (err && err.message) ? err.message : '연결하지 못했어요.';
      syncError.hidden = false;
    }).then(function () {
      syncConnectBtn.disabled = false;
    });
  });

  syncDisconnectBtn.addEventListener('click', function () {
    Sync.disconnect();
    syncError.hidden = true;
    toast('동기화 연결을 해제했어요. 이제부터는 이 기기에만 저장돼요.');
  });

  if (syncDefaultBtn) syncDefaultBtn.addEventListener('click', function () {
    if (!Store.DEFAULT_SYNC_URL) return;
    syncUrl.value = Store.DEFAULT_SYNC_URL;
    syncConnectBtn.click();
  });

  syncNowBtn.addEventListener('click', function () {
    syncNowBtn.disabled = true;
    Sync.syncNow().then(function (ok) {
      syncNowBtn.disabled = false;
      toast(ok ? '가족과 동기화했어요.' : '동기화하지 못했어요. 연결 상태를 확인해 주세요.');
    });
  });

  /* ---------- Backup: export / import ---------- */
  $('#export-btn').addEventListener('click', function () {
    var payload = Store.buildBackup();
    var blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    var url = URL.createObjectURL(blob);
    var d = new Date();
    var name = 'osaka-2027-backup-' + d.getFullYear() + pad2(d.getMonth() + 1) + pad2(d.getDate()) + '-' + pad2(d.getHours()) + pad2(d.getMinutes()) + '.json';
    var a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1500);
    toast('백업 파일을 내려받았어요.');
  });

  var importFile = $('#import-file'), importConfirm = $('#import-confirm'), importSummary = $('#import-summary');
  var pendingImportState = null;
  $('#import-btn').addEventListener('click', function () {
    importFile.value = '';
    importFile.click();
  });
  importFile.addEventListener('change', function () {
    var file = importFile.files && importFile.files[0];
    if (!file) return;
    var reader = new FileReader();
    reader.onload = function () {
      try {
        var st = Store.parseBackup(String(reader.result));
        pendingImportState = st;
        var sm = Store.summarize(st);
        importSummary.textContent = '‘' + file.name + '’ — 글 ' + sm.posts + ' · 댓글 ' + sm.comments + ' · 질문 ' + sm.questions + ' · 답변 ' + sm.answers + ' · 체크 항목 ' + sm.checks + (sm.guide ? ' · 가이드북 편집본 포함' : '') + ' / 병합(내 데이터 유지 + 합치기) 또는 덮어쓰기(파일 내용으로 교체)를 고르세요.';
        importConfirm.hidden = false;
        syncError.hidden = true;
      } catch (e) {
        pendingImportState = null;
        importConfirm.hidden = true;
        syncError.textContent = e.message || '파일을 읽을 수 없어요.';
        syncError.hidden = false;
      }
    };
    reader.onerror = function () {
      syncError.textContent = '파일을 읽지 못했어요.';
      syncError.hidden = false;
    };
    reader.readAsText(file);
  });
  $('#import-merge').addEventListener('click', function () {
    if (!pendingImportState) return;
    var changed = Store.mergeIncoming(pendingImportState);
    Store.emit('local-change', Store.getState());
    pendingImportState = null;
    importConfirm.hidden = true;
    importFile.value = '';
    toast(changed ? '백업을 병합해서 불러왔어요.' : '이미 같은 내용이라 새로 합칠 게 없어요.');
  });
  $('#import-replace').addEventListener('click', function () {
    if (!pendingImportState) return;
    Store.replaceAll(pendingImportState);
    pendingImportState = null;
    importConfirm.hidden = true;
    importFile.value = '';
    toast('백업 내용으로 덮어썼어요.');
  });
  $('#import-cancel').addEventListener('click', function () {
    pendingImportState = null;
    importConfirm.hidden = true;
    importFile.value = '';
  });

  /* ======================================================================
     Admin PIN modal + admin bar wiring
     ====================================================================== */
  var pinModal = $('#pin-modal'), pinForm = $('#pin-form');
  var pinInput = $('#pin-input'), pinNew1 = $('#pin-new1'), pinNew2 = $('#pin-new2');
  var pinLoginFields = $('#pin-login-fields'), pinChangeFields = $('#pin-change-fields');
  var pinError = $('#pin-error'), pinSubmit = $('#pin-submit'), pinTitle = $('#pin-title'), pinDesc = $('#pin-desc');
  var pinMode = 'login', pinOpen = false, pinReturnFocus = null;

  function openPinModal(mode) {
    pinMode = mode === 'change' ? 'change' : 'login';
    pinOpen = true;
    pinReturnFocus = document.activeElement;
    pinError.hidden = true;
    pinInput.value = ''; pinNew1.value = ''; pinNew2.value = '';
    if (pinMode === 'login') {
      pinTitle.textContent = '🔐 관리자 모드';
      pinDesc.textContent = '관리자 PIN을 입력하면 가이드북을 직접 편집할 수 있어요.';
      pinLoginFields.hidden = false;
      pinChangeFields.hidden = true;
      pinSubmit.textContent = '확인';
    } else {
      pinTitle.textContent = '🔑 관리자 PIN 변경';
      pinDesc.textContent = '새 PIN을 두 번 입력해 주세요. (4자리 이상) PIN은 이 기기에만 저장돼요.';
      pinLoginFields.hidden = true;
      pinChangeFields.hidden = false;
      pinSubmit.textContent = 'PIN 변경';
    }
    pinModal.hidden = false;
    document.documentElement.classList.add('no-scroll');
    setTimeout(function () { (pinMode === 'login' ? pinInput : pinNew1).focus(); }, 30);
  }
  function closePinModal() {
    if (!pinOpen) return;
    pinOpen = false;
    pinModal.hidden = true;
    if (!modalOpen) document.documentElement.classList.remove('no-scroll');
    if (pinReturnFocus && typeof pinReturnFocus.focus === 'function') pinReturnFocus.focus();
    pinReturnFocus = null;
  }

  pinForm.addEventListener('submit', function (ev) {
    ev.preventDefault();
    pinError.hidden = true;
    if (pinMode === 'login') {
      var pin = pinInput.value;
      if (!pin) { pinError.textContent = 'PIN을 입력해 주세요.'; pinError.hidden = false; pinInput.focus(); return; }
      var target = currentPinHash() || DEFAULT_PIN_HASH;
      sha256Hex(pin).then(function (hx) {
        if (hx === target) {
          closePinModal();
          setAdminUnlocked(true);
          toast('관리자 편집 모드가 켜졌어요.');
        } else {
          pinError.textContent = 'PIN이 올바르지 않아요.';
          pinError.hidden = false;
          pinInput.value = '';
          pinInput.focus();
        }
      });
    } else {
      var a = pinNew1.value.trim();
      var b = pinNew2.value.trim();
      if (a.length < 4) { pinError.textContent = '새 PIN은 4자리 이상으로 정해 주세요.'; pinError.hidden = false; pinNew1.focus(); return; }
      if (a.length > 12) { pinError.textContent = '새 PIN은 12자리 이하로 정해 주세요.'; pinError.hidden = false; pinNew1.focus(); return; }
      if (a !== b) { pinError.textContent = '새 PIN이 서로 달라요. 다시 확인해 주세요.'; pinError.hidden = false; pinNew2.focus(); return; }
      sha256Hex(a).then(function (hx) {
        try { localStorage.setItem(PIN_HASH_KEY, hx); } catch (e) {}
        closePinModal();
        toast('관리자 PIN을 바꿨어요. (이 기기에 저장)');
      });
    }
  });
  $('#pin-close').addEventListener('click', closePinModal);
  $('#pin-cancel').addEventListener('click', closePinModal);
  $$('[data-close-pin]').forEach(function (el) { el.addEventListener('click', closePinModal); });

  function syncSheetAdminBtn() {
    if (!sheetAdminBtn) return;
    sheetAdminBtn.textContent = adminOn ? '🔓 관리자 모드 켜짐 · PIN 변경' : '🔐 관리자 모드 진입';
  }
  if (sheetAdminBtn) {
    sheetAdminBtn.addEventListener('click', function () {
      closeSyncModal();
      setTimeout(function () { openPinModal(adminOn ? 'change' : 'login'); }, 60);
    });
  }

  function applyAdminUI() {
    var bar = $('#admin-bar');
    if (bar) bar.hidden = !adminOn;
    var rc = $('#admin-reset-confirm');
    if (rc) rc.hidden = true;
    var entry = $('#admin-entry-btn');
    if (entry) {
      entry.classList.toggle('on', adminOn);
      entry.textContent = adminOn ? '🔓' : '🔐';
      entry.setAttribute('aria-label', adminOn ? '관리자 모드 켜짐 — PIN 변경' : '관리자 모드');
      entry.setAttribute('aria-pressed', adminOn ? 'true' : 'false');
    }
    syncSheetAdminBtn();
    adminEdit = null;
    updateAppbarVar();
    renderGuide();
    renderBoard();
    renderQna();
    updateDday();
  }

  $('#admin-entry-btn').addEventListener('click', function () {
    if (adminOn) openPinModal('change');
    else openPinModal('login');
  });
  $('#admin-pin-btn').addEventListener('click', function () { openPinModal('change'); });
  $('#admin-exit-btn').addEventListener('click', function () {
    setAdminUnlocked(false);
    toast('관리자 편집 모드를 나왔어요.');
  });
  $('#admin-reset-btn').addEventListener('click', function () {
    var box = $('#admin-reset-confirm');
    box.hidden = !box.hidden;
  });
  $('#admin-reset-no').addEventListener('click', function () { $('#admin-reset-confirm').hidden = true; });
  $('#admin-reset-yes').addEventListener('click', function () {
    $('#admin-reset-confirm').hidden = true;
    resetGuide();
  });

  /* ======================================================================
     Focus trap / keyboard (lightbox · sync modal · pin modal)
     ====================================================================== */
  function trapFocus(container, e) {
    var focusables = $$('a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])', container)
      .filter(function (el) { return !el.hidden && el.getClientRects().length > 0; });
    if (!focusables.length) return;
    var first = focusables[0], last = focusables[focusables.length - 1];
    if (e.shiftKey && (document.activeElement === first || document.activeElement === container)) {
      e.preventDefault(); last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault(); first.focus();
    }
  }
  document.addEventListener('keydown', function (e) {
    if (lbOpen) {
      if (e.key === 'Escape') { e.preventDefault(); closeLightbox(); }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); stepLightbox(-1); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); stepLightbox(1); }
      else if (e.key === 'Tab') trapFocus(lb, e);
    } else if (pinOpen) {
      if (e.key === 'Escape') { e.preventDefault(); closePinModal(); }
      else if (e.key === 'Tab') trapFocus(pinModal, e);
    } else if (modalOpen) {
      if (e.key === 'Escape') { e.preventDefault(); closeSyncModal(); }
      else if (e.key === 'Tab') trapFocus(syncModal, e);
    }
  });

  /* ======================================================================
     Init
     ====================================================================== */
  syncProfileInputs(Store.getProfile());
  loadGuide();
  adminOn = isAdminUnlocked();

  renderChecklist();
  applyAdminUI(); /* renderGuide + renderBoard + renderQna + updateAppbarVar */
  updateBadges();
  updateDday();

  var initialHash = location.hash ? location.hash.slice(1) : '';
  if (VIEWS.indexOf(initialHash) >= 0) setView(initialHash, { updateHash: false, scroll: false });
  else setView('schedule', { updateHash: false, scroll: false });

  window.addEventListener('load', function () {
    updateAppbarVar();
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(updateAppbarVar).catch(function () {});
  });

  // Service worker (PWA offline)
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', function () {
      navigator.serviceWorker.register('./sw.js').catch(function () { /* 오프라인 캐시는 부가 기능 */ });
    });
  }
})();
