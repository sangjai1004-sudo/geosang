/* ==========================================================================
   오사카 2027 — store.js
   로컬 저장(localStorage) + LWW(updatedAt 기준) 병합 + 삭제 tombstone
   ========================================================================== */
(function (global) {
  'use strict';

  var STORAGE_KEY = 'osaka2027_state_v2';
  var PROFILE_KEY = 'osaka2027_profile';
  var DEVICE_KEY = 'osaka2027_device_id';
  var SYNC_KEY = 'osaka2027_sync_cfg';
  var RATE_KEY = 'osaka2027_jpy_rate';
  var THEME_KEY = 'osaka2027_theme';

  // 가족 실시간 동기화 기본 주소 (Google Apps Script 웹 앱 /exec)
  // 처음 접속하거나 localStorage가 비어 있으면 이 주소로 자동 연결됩니다.
  var DEFAULT_SYNC_URL = 'https://script.google.com/macros/s/AKfycbwruj5arIMbXvxybHeHx21aX16ORz07VJhWwLR9QQA6Sbglr4c8VhxlTGGoXtT5gq7cYw/exec';

  var COLLECTIONS = ['posts', 'comments', 'questions', 'answers', 'checks', 'guide'];
  var TEAMS = ['파주팀', '서울팀', '부산팀'];

  var DEFAULT_CHECKS = [
    { id: 'rapit', text: '공항 공유 픽업 예약 (1.16 간사이공항 → 시타딘스)' },
    { id: 'drop', text: '공항 공유 샌딩 예약 (1.20 07:00 캐빈 호텔 출발)' },
    { id: 'kyoto', text: '교토 프라이빗 투어 예약 확정' },
    { id: 'usj', text: '유니버셜 스튜디오 티켓 (청소년팀 6명)' },
    { id: 'hotel', text: '프리미어호텔 74,436엔 결제와 최종 금액 확인' }
  ];
  var DEFAULT_CHECK_IDS = DEFAULT_CHECKS.map(function (d) { return d.id; });
  var TOMBSTONE_TTL = 60 * 24 * 60 * 60 * 1000; // 60일

  /* ---------- small helpers ---------- */
  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function isObj(o) { return !!o && typeof o === 'object' && !Array.isArray(o); }
  function num(v, fallback) { return typeof v === 'number' && isFinite(v) ? v : (fallback || 0); }
  function trimStr(v, max) {
    var s = (v === null || v === undefined) ? '' : String(v);
    if (max && s.length > max) s = s.slice(0, max);
    return s;
  }
  function canon(v) {
    if (v === null || typeof v !== 'object') return JSON.stringify(v);
    if (Array.isArray(v)) return '[' + v.map(canon).join(',') + ']';
    var keys = Object.keys(v).sort();
    return '{' + keys.map(function (k) { return JSON.stringify(k) + ':' + canon(v[k]); }).join(',') + '}';
  }
  function newId(prefix) {
    return (prefix || 'x') + '_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 7);
  }

  /* ---------- state shape ---------- */
  function emptyState() {
    return { v: 2, rev: 0, updatedAt: 0, posts: {}, comments: {}, questions: {}, answers: {}, checks: {}, guide: {}, tombstones: {} };
  }

  function seedDefaults(s) {
    for (var i = 0; i < DEFAULT_CHECKS.length; i++) {
      var d = DEFAULT_CHECKS[i];
      if (!s.checks[d.id]) {
        s.checks[d.id] = { id: d.id, text: d.text, done: false, custom: false, createdAt: 0, updatedAt: 0 };
      } else {
        // 기본 항목 문구는 항상 원본 유지
        s.checks[d.id].custom = false;
        if (!s.checks[d.id].text) s.checks[d.id].text = d.text;
      }
    }
    return s;
  }

  function normalize(input) {
    var out = emptyState();
    if (isObj(input)) {
      out.rev = num(input.rev, 0);
      out.updatedAt = num(input.updatedAt, 0);
      COLLECTIONS.forEach(function (col) {
        var src = isObj(input[col]) ? input[col] : {};
        Object.keys(src).forEach(function (id) {
          var it = src[id];
          if (!isObj(it)) return;
          var copy = clone(it);
          if (typeof copy.updatedAt !== 'number') copy.updatedAt = num(copy.createdAt, 0);
          if (!copy.id) copy.id = id;
          out[col][id] = copy;
        });
      });
      if (isObj(input.tombstones)) {
        Object.keys(input.tombstones).forEach(function (k) {
          var t = Number(input.tombstones[k]);
          if (t > 0) out.tombstones[k] = t;
        });
      }
    }
    return seedDefaults(out);
  }

  /* ---------- merge (deterministic, commutative) ---------- */
  function newer(a, b) {
    if (!a) return b || null;
    if (!b) return a;
    var ta = num(a.updatedAt, 0), tb = num(b.updatedAt, 0);
    if (ta !== tb) return ta > tb ? a : b;
    // 동시 수정 시 결정적 tie-break
    return canon(a) >= canon(b) ? a : b;
  }

  function mergeStates(aIn, bIn) {
    var a = normalize(aIn);
    var b = normalize(bIn);
    var out = emptyState();
    out.updatedAt = Math.max(num(a.updatedAt, 0), num(b.updatedAt, 0));
    out.rev = Math.max(num(a.rev, 0), num(b.rev, 0));

    var allTomb = {};
    [a.tombstones, b.tombstones].forEach(function (tm) {
      Object.keys(tm).forEach(function (k) { allTomb[k] = Math.max(allTomb[k] || 0, tm[k]); });
    });

    COLLECTIONS.forEach(function (col) {
      out[col] = {};
      var keys = {};
      Object.keys(a[col]).forEach(function (k) { keys[k] = 1; });
      Object.keys(b[col]).forEach(function (k) { keys[k] = 1; });
      Object.keys(keys).forEach(function (id) {
        var t = allTomb[col + ':' + id] || 0;
        var win = newer(a[col][id], b[col][id]);
        if (!win) return;
        if (t > 0 && t >= num(win.updatedAt, 0)) {
          // 삭제가 더 최신 → tombstone 유지
          return;
        }
        out[col][id] = win;
      });
    });

    var cutoff = Date.now() - TOMBSTONE_TTL;
    Object.keys(allTomb).forEach(function (k) {
      var parts = k.split(':');
      var col = parts[0];
      var id = parts.slice(1).join(':');
      if (out[col] && out[col][id]) return; // 살아 있음 → tombstone 불필요
      if (allTomb[k] > cutoff) out.tombstones[k] = allTomb[k];
    });

    return seedDefaults(out);
  }

  function statesEqual(a, b) {
    var x = normalize(a), y = normalize(b);
    for (var i = 0; i < COLLECTIONS.length; i++) {
      var col = COLLECTIONS[i];
      var kx = Object.keys(x[col]), ky = Object.keys(y[col]);
      if (kx.length !== ky.length) return false;
      for (var j = 0; j < kx.length; j++) {
        var k = kx[j];
        if (!y[col][k]) return false;
        if (canon(x[col][k]) !== canon(y[col][k])) return false;
      }
    }
    var tx = Object.keys(x.tombstones), ty = Object.keys(y.tombstones);
    if (tx.length !== ty.length) return false;
    for (var t = 0; t < tx.length; t++) {
      if (y.tombstones[tx[t]] !== x.tombstones[tx[t]]) return false;
    }
    return true;
  }

  /* ---------- storage ---------- */
  var state = null;
  var storageOk = true;

  function load() {
    try {
      var raw = global.localStorage.getItem(STORAGE_KEY);
      if (raw) state = normalize(JSON.parse(raw));
    } catch (e) {
      storageOk = false;
    }
    if (!state) state = seedDefaults(emptyState());
    return state;
  }

  function persist() {
    try {
      global.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
      storageOk = true;
      return true;
    } catch (e) {
      storageOk = false;
      emit('save-error', e);
      return false;
    }
  }

  /* ---------- events ---------- */
  var listeners = {};
  function on(evt, fn) {
    if (!listeners[evt]) listeners[evt] = [];
    listeners[evt].push(fn);
  }
  function emit(evt, payload) {
    var arr = listeners[evt] || [];
    for (var i = 0; i < arr.length; i++) {
      try { arr[i](payload); } catch (e) { if (global.console) global.console.error(e); }
    }
  }

  /* ---------- public state API ---------- */
  function getState() { return state || load(); }

  function mutate(fn) {
    var draft = clone(getState());
    var result = fn(draft);
    if (result === false) return false;
    draft.updatedAt = Date.now();
    draft.rev = num(draft.rev, 0) + 1;
    state = normalize(draft);
    persist();
    emit('change', state);
    emit('local-change', state);
    return true;
  }

  function mergeIncoming(remote) {
    if (!isObj(remote)) return false;
    var current = getState();
    var merged = mergeStates(current, remote);
    if (statesEqual(current, merged)) return false;
    state = normalize(merged);
    persist();
    emit('change', state);
    return true;
  }

  function replaceAll(next) {
    state = normalize(clone(next));
    state.updatedAt = Date.now();
    state.rev = num(state.rev, 0) + 1;
    persist();
    emit('change', state);
    emit('local-change', state);
  }

  /* ---------- backup / restore ---------- */
  function buildBackup() {
    return {
      app: 'osaka-2027',
      version: 2,
      exportedAt: new Date().toISOString(),
      state: getState()
    };
  }

  function parseBackup(text) {
    var data;
    try { data = JSON.parse(String(text)); } catch (e) { throw new Error('JSON 파일을 읽을 수 없어요.'); }
    var st = (isObj(data) && isObj(data.state)) ? data.state : data;
    if (!isObj(st) || (!isObj(st.posts) && !isObj(st.questions) && !isObj(st.checks) && !isObj(st.answers) && !isObj(st.comments) && !isObj(st.guide))) {
      throw new Error('이 앱의 백업 파일이 아니에요.');
    }
    return normalize(st);
  }

  function summarize(st) {
    var s = normalize(st);
    return {
      posts: Object.keys(s.posts).length,
      comments: Object.keys(s.comments).length,
      questions: Object.keys(s.questions).length,
      answers: Object.keys(s.answers).length,
      checks: Object.keys(s.checks).length,
      guide: (s.guide && s.guide.main) ? 1 : 0
    };
  }

  /* ---------- profile / device / prefs ---------- */
  function getProfile() {
    try {
      var p = JSON.parse(global.localStorage.getItem(PROFILE_KEY) || 'null');
      if (isObj(p)) {
        return { name: trimStr(p.name, 20), team: TEAMS.indexOf(p.team) >= 0 ? p.team : '파주팀' };
      }
    } catch (e) {}
    return { name: '', team: '파주팀' };
  }
  function setProfile(p) {
    var out = {
      name: trimStr(p && p.name, 20).trim(),
      team: (p && TEAMS.indexOf(p.team) >= 0) ? p.team : '파주팀'
    };
    try { global.localStorage.setItem(PROFILE_KEY, JSON.stringify(out)); } catch (e) {}
    emit('profile', out);
    return out;
  }
  function getDeviceId() {
    try {
      var id = global.localStorage.getItem(DEVICE_KEY);
      if (!id) {
        id = 'd_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
        global.localStorage.setItem(DEVICE_KEY, id);
      }
      return id;
    } catch (e) {
      return 'd_anon';
    }
  }
  // v1.1.0에서 실수로 저장된 리다이렉트 결과 주소(script.googleusercontent.com/macros/echo?…)인지 판별
  function isRedirectResultUrl(u) {
    var s = String(u || '').toLowerCase();
    return s.indexOf('googleusercontent.com') >= 0 || s.indexOf('/macros/echo') >= 0;
  }
  function getSyncConfig() {
    try {
      var c = JSON.parse(global.localStorage.getItem(SYNC_KEY) || 'null');
      if (isObj(c)) {
        // 사용자가 직접 ‘연결 해제’를 누른 기기는 해제 상태를 유지 (기본 주소로 재연결하지 않음)
        if (c.disabled === true) return { url: '', disabled: true };
        if (typeof c.url === 'string') {
          var url = c.url.trim();
          // 리다이렉트 결과 주소가 저장돼 있으면 기본 /exec 주소로 자동 교정한다.
          // (SYNC_KEY만 고치고 글·체크리스트·가이드북 편집 내용 등 다른 키는 건드리지 않음)
          if (url && isRedirectResultUrl(url)) {
            var fixed = { url: DEFAULT_SYNC_URL };
            try { global.localStorage.setItem(SYNC_KEY, JSON.stringify(fixed)); } catch (e) {}
            return fixed;
          }
          return { url: url };
        }
      }
    } catch (e) {}
    // 저장된 설정이 없으면(처음 접속 포함) 가족 동기화 기본 주소로 자동 연결
    return { url: DEFAULT_SYNC_URL };
  }
  function setSyncConfig(c) {
    var url = trimStr(c && c.url, 500).trim();
    var out = url ? { url: url } : { url: '', disabled: true };
    try { global.localStorage.setItem(SYNC_KEY, JSON.stringify(out)); } catch (e) {}
    emit('sync-config', out);
    return out;
  }
  function getRate() {
    try {
      var r = Number(global.localStorage.getItem(RATE_KEY));
      if (isFinite(r) && r > 0) return r;
    } catch (e) {}
    return 940;
  }
  function setRate(r) {
    try { global.localStorage.setItem(RATE_KEY, String(r)); } catch (e) {}
  }
  function getTheme() {
    try {
      var t = global.localStorage.getItem(THEME_KEY);
      if (t === 'light' || t === 'dark' || t === 'auto') return t;
    } catch (e) {}
    return 'auto';
  }
  function setTheme(t) {
    try { global.localStorage.setItem(THEME_KEY, t); } catch (e) {}
  }

  /* ---------- boot ---------- */
  load();

  global.OsakaStore = {
    STORAGE_KEY: STORAGE_KEY,
    DEFAULT_SYNC_URL: DEFAULT_SYNC_URL,
    COLLECTIONS: COLLECTIONS,
    TEAMS: TEAMS,
    DEFAULT_CHECKS: DEFAULT_CHECKS,
    DEFAULT_CHECK_IDS: DEFAULT_CHECK_IDS,
    isStorageOk: function () { return storageOk; },
    getState: getState,
    mutate: mutate,
    mergeIncoming: mergeIncoming,
    replaceAll: replaceAll,
    mergeStates: mergeStates,
    statesEqual: statesEqual,
    normalize: normalize,
    buildBackup: buildBackup,
    parseBackup: parseBackup,
    summarize: summarize,
    newId: newId,
    getProfile: getProfile,
    setProfile: setProfile,
    getDeviceId: getDeviceId,
    getSyncConfig: getSyncConfig,
    setSyncConfig: setSyncConfig,
    getRate: getRate,
    setRate: setRate,
    getTheme: getTheme,
    setTheme: setTheme,
    on: on,
    emit: emit
  };
})(window);
