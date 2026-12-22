/* ==========================================================================
   오사카 2027 — weather.js
   히어로 "오사카 현재" 실시간 날씨 글래스 카드
   · 데이터: Open-Meteo (무료 · API 키 없음 · CORS 허용)
   · 15분 자동 갱신 · 수동 새로고침 1분 쿨다운(과도한 요청 방지)
   · localStorage 캐시(osaka2027_weather_cache) → 재방문 즉시 표시
     오프라인/네트워크 오류 시 "마지막 저장 날씨" 표시 (콘솔 에러 스팸 없음)
   · 3일 미니 예보(오늘·내일·모레) 펼침 + 새로고침 버튼
   ========================================================================== */
(function () {
  'use strict';

  var API_URL = 'https://api.open-meteo.com/v1/forecast?latitude=34.6937&longitude=135.5023&current=temperature_2m,relative_humidity_2m,apparent_temperature,precipitation,weather_code,wind_speed_10m&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=Asia%2FTokyo&forecast_days=3';
  var CACHE_KEY = 'osaka2027_weather_cache';
  var AUTO_REFRESH_MS = 15 * 60 * 1000;
  var MANUAL_COOLDOWN_MS = 60 * 1000;
  var SVG_NS = 'http://www.w3.org/2000/svg';
  var ICON_KINDS = ['clear', 'partly', 'cloud', 'fog', 'drizzle', 'rain', 'shower', 'snow', 'thunder'];
  var DAY_KO = ['일', '월', '화', '수', '목', '금', '토'];

  var card = document.getElementById('hero-weather');
  if (!card) return;

  var toggleBtn = document.getElementById('hw-toggle');
  var detailsEl = document.getElementById('hw-details');
  var daysEl = document.getElementById('hw-days');
  var emptyEl = document.getElementById('hw-empty');
  var iconEl = document.getElementById('hw-icon');
  var tempEl = document.getElementById('hw-temp');
  var descEl = document.getElementById('hw-desc');
  var feelsEl = document.getElementById('hw-feels');
  var hiEl = document.getElementById('hw-hi');
  var loEl = document.getElementById('hw-lo');
  var popEl = document.getElementById('hw-pop');
  var humEl = document.getElementById('hw-hum');
  var updatedEl = document.getElementById('hw-updated');
  var noteEl = document.getElementById('hw-note');
  var refreshBtn = document.getElementById('hw-refresh');

  /* ---------------------------------------------------------------------
     WMO weather_code → 한국어 상태 + 아이콘 종류
     --------------------------------------------------------------------- */
  function codeInfo(code) {
    var c = Number(code);
    if (c === 0) return { kind: 'clear', label: '맑음' };
    if (c === 1) return { kind: 'partly', label: '대체로 맑음' };
    if (c === 2) return { kind: 'partly', label: '구름 조금' };
    if (c === 3) return { kind: 'cloud', label: '흐림' };
    if (c === 45 || c === 48) return { kind: 'fog', label: '안개' };
    if (c === 51 || c === 53 || c === 55) return { kind: 'drizzle', label: '이슬비' };
    if (c === 56 || c === 57) return { kind: 'drizzle', label: '어는 이슬비' };
    if (c === 61) return { kind: 'rain', label: '약한 비' };
    if (c === 63) return { kind: 'rain', label: '비' };
    if (c === 65) return { kind: 'rain', label: '강한 비' };
    if (c === 66 || c === 67) return { kind: 'rain', label: '어는 비' };
    if (c === 71) return { kind: 'snow', label: '약한 눈' };
    if (c === 73) return { kind: 'snow', label: '눈' };
    if (c === 75) return { kind: 'snow', label: '강한 눈' };
    if (c === 77) return { kind: 'snow', label: '눈알갱이' };
    if (c === 80) return { kind: 'shower', label: '약한 소나기' };
    if (c === 81) return { kind: 'shower', label: '소나기' };
    if (c === 82) return { kind: 'shower', label: '강한 소나기' };
    if (c === 85 || c === 86) return { kind: 'snow', label: '소나기 눈' };
    if (c === 95) return { kind: 'thunder', label: '뇌우' };
    if (c === 96 || c === 99) return { kind: 'thunder', label: '뇌우 · 우박' };
    return { kind: 'cloud', label: '흐림' };
  }

  /* 일일 예보 API에는 weather_code가 없으므로 강수확률로 아이콘을 고른다 */
  function popKind(pop) {
    var p = Number(pop);
    if (!isFinite(p)) return 'partly';
    if (p >= 60) return 'rain';
    if (p >= 30) return 'shower';
    if (p >= 10) return 'partly';
    return 'clear';
  }

  /* ---------------------------------------------------------------------
     Small DOM helpers (사용자 입력 없음 — 값은 전부 textContent)
     --------------------------------------------------------------------- */
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined && text !== null) n.textContent = text;
    return n;
  }
  function clearNode(node) { while (node.firstChild) node.removeChild(node.firstChild); }
  function setText(node, txt) { if (node) node.textContent = txt; }

  function iconSvg(kind) {
    var k = ICON_KINDS.indexOf(kind) >= 0 ? kind : 'cloud';
    var svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    var use = document.createElementNS(SVG_NS, 'use');
    use.setAttribute('href', '#wx-' + k);
    svg.appendChild(use);
    return svg;
  }
  function setIcon(container, kind) {
    if (!container) return;
    clearNode(container);
    container.appendChild(iconSvg(kind));
  }

  /* ---------------------------------------------------------------------
     숫자 · 시간 · 날짜 포맷
     --------------------------------------------------------------------- */
  function num(v) {
    if (v === null || v === undefined || v === '') return null;
    var n = Number(v);
    return isFinite(n) ? n : null;
  }
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function ft(v) {
    var n = num(v);
    if (n === null) return '--';
    var r = Math.round(n * 10) / 10;
    return r === Math.round(r) ? String(Math.round(r)) : r.toFixed(1);
  }
  function ftc(v) { var s = ft(v); return s === '--' ? '--' : s + '℃'; }
  function fpct(v) { var n = num(v); return n === null ? '--%' : Math.round(n) + '%'; }

  /* Open-Meteo current.time 예: "2026-12-22T10:45" (Asia/Tokyo) */
  function stampFromApi(s) {
    var m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}:\d{2})/.exec(String(s || ''));
    if (!m) return '';
    return m[2] + '.' + m[3] + ' ' + m[4];
  }
  function parseYmd(s) {
    var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s || ''));
    if (!m) return null;
    return { y: +m[1], m: +m[2], d: +m[3] };
  }
  function todayKeyTokyo() {
    try {
      return new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit'
      }).format(new Date());
    } catch (e) {
      var d = new Date();
      return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
    }
  }
  function ymdUtc(p) { return Date.UTC(p.y, p.m - 1, p.d); }
  function dayLabel(dateStr, idx) {
    var p = parseYmd(dateStr);
    if (!p) return { rel: idx === 0 ? '오늘' : '', dateTxt: '' };
    var today = parseYmd(todayKeyTokyo());
    var diff = today ? Math.round((ymdUtc(p) - ymdUtc(today)) / 86400000) : idx;
    var rel = diff === 0 ? '오늘' : diff === 1 ? '내일' : diff === 2 ? '모레' : diff === -1 ? '어제' : '';
    var wk = DAY_KO[new Date(p.y, p.m - 1, p.d).getDay()];
    return { rel: rel, dateTxt: pad2(p.m) + '.' + pad2(p.d) + ' (' + wk + ')' };
  }

  /* ---------------------------------------------------------------------
     API 응답 정규화 — 필요한 값만 추려 캐시에도 이 형태로 저장
     --------------------------------------------------------------------- */
  function normalize(raw) {
    if (!raw || typeof raw !== 'object') return null;
    var c = raw.current, d = raw.daily;
    if (!c || typeof c !== 'object' || !d || typeof d !== 'object') return null;
    var temp = num(c.temperature_2m);
    if (temp === null) return null;
    var times = Array.isArray(d.time) ? d.time : [];
    var maxs = Array.isArray(d.temperature_2m_max) ? d.temperature_2m_max : [];
    var mins = Array.isArray(d.temperature_2m_min) ? d.temperature_2m_min : [];
    var pops = Array.isArray(d.precipitation_probability_max) ? d.precipitation_probability_max : [];
    var days = [];
    for (var i = 0; i < Math.min(3, times.length); i++) {
      days.push({
        date: String(times[i] || ''),
        tmax: num(maxs[i]),
        tmin: num(mins[i]),
        pop: num(pops[i])
      });
    }
    return {
      current: {
        time: String(c.time || ''),
        temp: temp,
        feels: num(c.apparent_temperature),
        humidity: num(c.relative_humidity_2m),
        precip: num(c.precipitation),
        code: num(c.weather_code),
        wind: num(c.wind_speed_10m)
      },
      days: days
    };
  }

  function readCache() {
    try {
      var c = JSON.parse(localStorage.getItem(CACHE_KEY) || 'null');
      if (!c || typeof c !== 'object' || !c.data || !c.data.current) return null;
      var at = Number(c.savedAt);
      if (!isFinite(at) || at <= 0) return null;
      var data = c.data;
      if (typeof data.current.temp !== 'number' || !isFinite(data.current.temp)) return null;
      if (!Array.isArray(data.days)) data.days = [];
      return { savedAt: at, data: data };
    } catch (e) { return null; }
  }
  function writeCache(data) {
    try {
      localStorage.setItem(CACHE_KEY, JSON.stringify({ v: 1, savedAt: Date.now(), data: data }));
    } catch (e) { /* 저장 공간 부족 등은 조용히 무시 */ }
  }

  /* ---------------------------------------------------------------------
     렌더
     --------------------------------------------------------------------- */
  var state = {
    data: null,
    savedAt: 0,
    lastSuccess: 0,
    lastAttempt: 0,
    fetching: false,
    expanded: false,
    note: '',
    timer: null,
    flashTimer: null
  };

  function setNote(msg) {
    state.note = msg || '';
    if (noteEl) {
      noteEl.textContent = state.note;
      noteEl.hidden = !state.note;
    }
  }
  function flashNote(msg) {
    if (!noteEl) return;
    noteEl.textContent = msg;
    noteEl.hidden = false;
    if (state.flashTimer) clearTimeout(state.flashTimer);
    state.flashTimer = setTimeout(function () {
      if (noteEl) {
        noteEl.textContent = state.note;
        noteEl.hidden = !state.note;
      }
    }, 3500);
  }

  function renderDays(days, todayKind) {
    if (!daysEl) return;
    clearNode(daysEl);
    days.forEach(function (d, i) {
      var lab = dayLabel(d.date, i);
      var li = el('li', 'hw-day');

      var name = el('span', 'hw-day-name');
      name.appendChild(el('b', '', lab.rel || lab.dateTxt));
      if (lab.rel && lab.dateTxt) name.appendChild(el('small', '', lab.dateTxt));

      var ico = el('span', 'hw-day-ico');
      ico.setAttribute('aria-hidden', 'true');
      var kind = (i === 0 && todayKind) ? todayKind : popKind(d.pop);
      ico.appendChild(iconSvg(kind));

      var temps = el('span', 'hw-day-temp');
      temps.appendChild(el('b', '', ft(d.tmax) + '°'));
      temps.appendChild(el('span', '', '/ ' + ft(d.tmin) + '°'));

      var pop = el('span', 'hw-day-pop');
      pop.appendChild(iconSvg('drop'));
      pop.appendChild(document.createTextNode(fpct(d.pop)));

      li.appendChild(name);
      li.appendChild(ico);
      li.appendChild(temps);
      li.appendChild(pop);
      daysEl.appendChild(li);
    });
    if (emptyEl) emptyEl.hidden = days.length > 0;
  }

  function render(data, opts) {
    opts = opts || {};
    var st = opts.state || 'ready';
    var cur = data.current || {};
    var days = Array.isArray(data.days) ? data.days : [];
    var info = codeInfo(cur.code);
    var today = days[0] || {};

    card.dataset.state = st;
    card.dataset.kind = info.kind;

    setIcon(iconEl, info.kind);

    if (tempEl) {
      clearNode(tempEl);
      tempEl.appendChild(document.createTextNode(ft(cur.temp)));
      var unit = document.createElement('small');
      unit.textContent = '℃';
      tempEl.appendChild(unit);
    }
    setText(descEl, info.label);
    setText(feelsEl, '체감 ' + ftc(cur.feels));
    setText(hiEl, ftc(today.tmax));
    setText(loEl, ftc(today.tmin));
    setText(popEl, fpct(today.pop));
    setText(humEl, fpct(cur.humidity));

    var stamp = stampFromApi(cur.time);
    if (st === 'cache') setText(updatedEl, stamp ? '마지막 저장 · ' + stamp : '마지막 저장 날씨');
    else if (st === 'offline') setText(updatedEl, stamp ? '오프라인 · ' + stamp : '오프라인 · 저장 날씨');
    else if (st === 'error') setText(updatedEl, '불러오기 실패');
    else setText(updatedEl, stamp ? stamp + ' 갱신' : '방금 갱신');

    renderDays(days, info.kind);
    setNote(opts.note || '');
  }

  function renderNoData(msg) {
    card.dataset.state = 'error';
    card.dataset.kind = 'cloud';
    setIcon(iconEl, 'cloud');
    if (tempEl) {
      clearNode(tempEl);
      tempEl.appendChild(document.createTextNode('--'));
      var unit = document.createElement('small');
      unit.textContent = '℃';
      tempEl.appendChild(unit);
    }
    setText(descEl, '날씨 정보 없음');
    setText(feelsEl, '체감 --℃');
    setText(hiEl, '--℃');
    setText(loEl, '--℃');
    setText(popEl, '--%');
    setText(humEl, '--%');
    setText(updatedEl, '불러오기 실패');
    if (daysEl) clearNode(daysEl);
    if (emptyEl) emptyEl.hidden = false;
    setNote(msg || '');
  }

  function setLoading(on) {
    card.classList.toggle('is-loading', !!on);
    if (refreshBtn) {
      refreshBtn.disabled = !!on;
      refreshBtn.setAttribute('aria-busy', on ? 'true' : 'false');
    }
  }

  /* ---------------------------------------------------------------------
     네트워크 — 실패는 조용히 캐시/안내로 폴백 (에러 콘솔 스팸 없음)
     --------------------------------------------------------------------- */
  function loadWeather(manual) {
    if (state.fetching) return;
    var now = Date.now();

    if (manual && state.lastAttempt && now - state.lastAttempt < MANUAL_COOLDOWN_MS) {
      flashNote('방금 새로고침했어요. 잠시 후 다시 시도해 주세요.');
      return;
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      if (state.data) {
        render(state.data, { state: 'offline', note: '오프라인 상태예요 · 마지막 저장 날씨를 보여줘요.' });
      } else {
        renderNoData('오프라인 상태예요. 연결되면 날씨를 불러올게요.');
      }
      return;
    }

    state.fetching = true;
    state.lastAttempt = now;
    setLoading(true);

    /* 응답이 영영 오지 않을 때를 대비해 12초 뒤 중단 → 캐시/안내로 폴백 */
    var ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
    var timer = ctrl ? setTimeout(function () { try { ctrl.abort(); } catch (e) {} }, 12000) : null;
    function clearTimer() { if (timer) { clearTimeout(timer); timer = null; } }

    function done() {
      state.fetching = false;
      setLoading(false);
    }

    fetch(API_URL, ctrl ? { cache: 'no-store', signal: ctrl.signal } : { cache: 'no-store' })
      .then(function (res) {
        if (!res || !res.ok) throw new Error('http');
        return res.json();
      })
      .then(function (raw) {
        var data = normalize(raw);
        if (!data) throw new Error('data');
        clearTimer();
        state.data = data;
        state.savedAt = Date.now();
        state.lastSuccess = Date.now();
        writeCache(data);
        render(data, { state: 'ready' });
        done();
      })
      .catch(function () {
        clearTimer();
        if (state.data) {
          render(state.data, { state: 'cache', note: '지금은 최신 날씨를 불러오지 못해 마지막 저장 날씨를 보여줘요.' });
        } else {
          renderNoData('날씨 정보를 불러오지 못했어요. 새로고침을 눌러 다시 시도해 주세요.');
        }
        done();
      });
  }

  /* ---------------------------------------------------------------------
     이벤트 · 초기화
     --------------------------------------------------------------------- */
  if (toggleBtn && detailsEl) {
    toggleBtn.addEventListener('click', function () {
      state.expanded = !state.expanded;
      card.classList.toggle('open', state.expanded);
      detailsEl.hidden = !state.expanded;
      toggleBtn.setAttribute('aria-expanded', state.expanded ? 'true' : 'false');
    });
  }
  if (refreshBtn) {
    refreshBtn.addEventListener('click', function () { loadWeather(true); });
  }
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible' && Date.now() - state.lastSuccess >= AUTO_REFRESH_MS) {
      loadWeather(false);
    }
  });
  window.addEventListener('online', function () {
    var st = card.dataset.state;
    if (st === 'error' || st === 'offline' || Date.now() - state.lastSuccess >= AUTO_REFRESH_MS) loadWeather(false);
  });
  window.addEventListener('offline', function () {
    if (state.data) render(state.data, { state: 'offline', note: '오프라인 상태예요 · 마지막 저장 날씨를 보여줘요.' });
  });

  function init() {
    var cached = readCache();
    var offline = typeof navigator !== 'undefined' && navigator.onLine === false;
    if (cached) {
      var age = Date.now() - cached.savedAt;
      var fresh = age >= 0 && age < AUTO_REFRESH_MS;
      state.data = cached.data;
      state.savedAt = cached.savedAt;
      state.lastSuccess = cached.savedAt;
      if (offline) {
        render(cached.data, { state: 'offline', note: '오프라인 상태예요 · 마지막 저장 날씨를 보여줘요.' });
      } else if (fresh) {
        render(cached.data, { state: 'ready' });
      } else {
        render(cached.data, { state: 'cache', note: '마지막 저장 날씨를 먼저 보여드려요. 최신 날씨를 불러오는 중이에요.' });
      }
    }
    if (!offline && (!cached || Date.now() - state.lastSuccess >= AUTO_REFRESH_MS)) loadWeather(false);
    if (offline && !cached) renderNoData('오프라인 상태예요. 연결되면 날씨를 불러올게요.');

    /* 15분마다 자동 갱신 — 매분 확인, 마지막 성공 후 15분이 지났을 때만 요청 */
    state.timer = setInterval(function () {
      if (document.visibilityState === 'hidden') return;
      if (Date.now() - state.lastSuccess >= AUTO_REFRESH_MS) loadWeather(false);
    }, 60 * 1000);
  }

  init();

  /* 테스트/디버그용 읽기 전용 핸들 (동작에는 쓰지 않음) */
  window.OsakaWeather = {
    API_URL: API_URL,
    CACHE_KEY: CACHE_KEY,
    codeInfo: codeInfo,
    normalize: normalize,
    refresh: function () { loadWeather(true); }
  };
})();
