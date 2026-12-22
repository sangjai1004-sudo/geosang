/* ==========================================================================
   오사카 2027 — weather.js  (v1.1.4)
   히어로 "오사카 현재" 실시간 날씨 글래스 카드
   · 다중 무료 소스 자동 폴백 (각 소스 6초 타임아웃, 순차 시도)
       1순위 Open-Meteo   https://api.open-meteo.com  (키 없음 · CORS 허용)
       2순위 wttr.in      https://wttr.in/Osaka?format=j1 (CORS *)
       3순위 MET Norway   https://api.met.no/weatherapi/locationforecast/2.0/compact (CORS *)
     → 모두 동일한 내부 스키마({ current, days, provider })로 정규화
   · 15분 자동 갱신 · 수동 새로고침 1분 쿨다운(과도한 요청 방지 · 실패 후 재시도는 쿨다운 없음)
   · localStorage 캐시(osaka2027_weather_cache) → 재방문 즉시 표시
     오프라인/전 소스 실패 시 "마지막 저장 날씨" 표시 (콘솔 에러 스팸 없음)
   · 캐시가 없고 모든 소스가 실패하면 안내 박스 안의 "다시 시도" 버튼으로 즉시 재시도
   · 3일 미니 예보(오늘·내일·모레) 펼침 + 새로고침 버튼 + 응답한 소스 출처 표기
   ========================================================================== */
(function () {
  'use strict';

  var API_URL = 'https://api.open-meteo.com/v1/forecast?latitude=34.6937&longitude=135.5023&current=temperature_2m,relative_humidity_2m,apparent_temperature,precipitation,weather_code,wind_speed_10m&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=Asia%2FTokyo&forecast_days=3';
  var WTTR_URL = 'https://wttr.in/Osaka?format=j1';
  var METNO_URL = 'https://api.met.no/weatherapi/locationforecast/2.0/compact?lat=34.6937&lon=135.5023';
  var SOURCE_TIMEOUT_MS = 6000;
  var CACHE_KEY = 'osaka2027_weather_cache';
  var AUTO_REFRESH_MS = 15 * 60 * 1000;
  var MANUAL_COOLDOWN_MS = 60 * 1000;
  var TOKYO_TZ = 'Asia/Tokyo';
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
  var noteTextEl = document.getElementById('hw-note-text');
  var retryBtn = document.getElementById('hw-retry');
  var sourceEl = document.getElementById('hw-source');
  var refreshBtn = document.getElementById('hw-refresh');

  var DEFAULT_PROVIDER = { id: 'open-meteo', name: 'Open-Meteo', url: 'https://open-meteo.com/' };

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

  /* 일일 예보에 아이콘 종류가 없으면 강수확률로 아이콘을 고른다 */
  function popKind(pop) {
    var p = Number(pop);
    if (!isFinite(p) || pop === null || pop === undefined || pop === '') return 'partly';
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
  function tokyoDateKey(date) {
    try {
      return new Intl.DateTimeFormat('en-CA', {
        timeZone: TOKYO_TZ, year: 'numeric', month: '2-digit', day: '2-digit'
      }).format(date);
    } catch (e) {
      var t = new Date(date.getTime() + 9 * 3600 * 1000);
      return t.getUTCFullYear() + '-' + pad2(t.getUTCMonth() + 1) + '-' + pad2(t.getUTCDate());
    }
  }
  function tokyoStamp(date) {
    try {
      var parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: TOKYO_TZ, year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', hour12: false
      }).formatToParts(date);
      var o = {};
      for (var i = 0; i < parts.length; i++) o[parts[i].type] = parts[i].value;
      var hh = o.hour === '24' ? '00' : o.hour;
      return o.year + '-' + o.month + '-' + o.day + 'T' + hh + ':' + o.minute;
    } catch (e) {
      var t = new Date(date.getTime() + 9 * 3600 * 1000);
      return t.getUTCFullYear() + '-' + pad2(t.getUTCMonth() + 1) + '-' + pad2(t.getUTCDate()) +
        'T' + pad2(t.getUTCHours()) + ':' + pad2(t.getUTCMinutes());
    }
  }
  function tokyoNowStamp() { return tokyoStamp(new Date()); }
  function todayKeyTokyo() { return tokyoDateKey(new Date()); }
  function tokyoHour(ms) {
    var d = new Date(ms + 9 * 3600 * 1000);
    return d.getUTCHours();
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
     1순위 — Open-Meteo 응답 정규화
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

  /* ---------------------------------------------------------------------
     2순위 — wttr.in (WorldWeatherOnline 코드) → 내부 WMO 코드로 변환
     --------------------------------------------------------------------- */
  var WWO_TO_WMO = {
    113: 0, 116: 2, 119: 3, 122: 3, 143: 45, 149: 3, 248: 45, 260: 48,
    176: 80, 179: 71, 182: 56, 185: 56,
    200: 95, 227: 75, 230: 75,
    263: 51, 266: 53, 281: 56, 284: 57,
    293: 61, 296: 61, 299: 63, 302: 63, 305: 65, 308: 65,
    311: 66, 314: 67, 317: 66, 320: 67,
    323: 71, 326: 71, 329: 73, 332: 73, 335: 75, 338: 75, 350: 77,
    353: 80, 356: 81, 359: 82, 362: 85, 365: 86, 368: 85, 371: 86, 374: 77, 377: 77,
    386: 95, 389: 95, 392: 95, 395: 95
  };
  function wmoFromWwo(code) {
    var c = num(code);
    if (c === null) return null;
    return WWO_TO_WMO[c] !== undefined ? WWO_TO_WMO[c] : 3;
  }

  function normalizeWttr(raw) {
    if (!raw || typeof raw !== 'object') return null;
    var cc = Array.isArray(raw.current_condition) ? raw.current_condition[0] : null;
    if (!cc || typeof cc !== 'object') return null;
    var temp = num(cc.temp_C);
    if (temp === null) return null;
    var w = Array.isArray(raw.weather) ? raw.weather : [];
    var days = [];
    for (var i = 0; i < Math.min(3, w.length); i++) {
      var d = w[i] || {};
      var hourly = Array.isArray(d.hourly) ? d.hourly : [];
      var pop = null;
      var mid = null;
      for (var j = 0; j < hourly.length; j++) {
        var h = hourly[j] || {};
        var cr = num(h.chanceofrain);
        if (cr !== null && (pop === null || cr > pop)) pop = cr;
        if (String(h.time) === '1200') mid = h;
      }
      if (!mid) mid = hourly[Math.floor(hourly.length / 2)] || null;
      days.push({
        date: String(d.date || ''),
        tmax: num(d.maxtempC),
        tmin: num(d.mintempC),
        pop: pop,
        kind: mid ? codeInfo(wmoFromWwo(mid.weatherCode)).kind : null
      });
    }
    return {
      current: {
        time: tokyoNowStamp(),
        temp: temp,
        feels: num(cc.FeelsLikeC),
        humidity: num(cc.humidity),
        precip: num(cc.precipMM),
        code: wmoFromWwo(cc.weatherCode),
        wind: num(cc.windspeedKmph)
      },
      days: days
    };
  }

  /* ---------------------------------------------------------------------
     3순위 — MET Norway (symbol_code) → 내부 WMO 코드로 변환
     --------------------------------------------------------------------- */
  var MET_SYMBOL_TO_WMO = {
    clearsky: 0, fair: 1, partlycloudy: 2, cloudy: 3, fog: 45,
    lightrainshowers: 80, rainshowers: 81, heavyrainshowers: 82,
    lightrainshowersandthunder: 95, rainshowersandthunder: 95, heavyrainshowersandthunder: 95,
    lightsleetandthunder: 95, sleetandthunder: 95, heavysleetandthunder: 95,
    lightsnowandthunder: 95, snowandthunder: 95, heavysnowandthunder: 95,
    lightrainandthunder: 95, rainandthunder: 95, heavyrainandthunder: 95,
    lightsleet: 66, sleet: 67, heavysleet: 67,
    lightsnow: 71, snow: 73, heavysnow: 75,
    lightrain: 61, rain: 63, heavyrain: 65,
    lightsnowshowers: 85, snowshowers: 85, heavysnowshowers: 86,
    lightsleetshowers: 85, sleetshowers: 86, heavysleetshowers: 86
  };
  function wmoFromMetSymbol(sym) {
    var s = String(sym || '').toLowerCase().replace(/_(day|night|polartwilight)$/, '');
    if (!s) return null;
    return MET_SYMBOL_TO_WMO[s] !== undefined ? MET_SYMBOL_TO_WMO[s] : 3;
  }
  function metSymbolOf(entry) {
    var d = entry && entry.data ? entry.data : {};
    var groups = [d.next_1_hours, d.next_6_hours, d.next_12_hours];
    for (var i = 0; i < groups.length; i++) {
      var g = groups[i];
      if (g && g.summary && g.summary.symbol_code) return g.summary.symbol_code;
    }
    return '';
  }

  function normalizeMetNo(raw) {
    if (!raw || typeof raw !== 'object' || !raw.properties) return null;
    var ts = raw.properties.timeseries;
    if (!Array.isArray(ts) || !ts.length) return null;
    var nowMs = Date.now();
    var rows = [];
    var best = null, bestDiff = Infinity;
    for (var i = 0; i < ts.length; i++) {
      var t = ts[i];
      if (!t || !t.time || !t.data || !t.data.instant || !t.data.instant.details) continue;
      var ms = Date.parse(t.time);
      if (!isFinite(ms)) continue;
      var det = t.data.instant.details;
      if (num(det.air_temperature) === null) continue;
      var row = { t: t, ms: ms, det: det };
      rows.push(row);
      var diff = Math.abs(ms - nowMs);
      if (diff < bestDiff) { bestDiff = diff; best = row; }
    }
    if (!best) return null;

    /* 오늘·내일·모레(Asia/Tokyo) 3일 — 시간대별 기온에서 최고/최저, 낮 시간 심볼로 아이콘 */
    var today = parseYmd(todayKeyTokyo());
    if (!today) return null;
    var want = {};
    var order = [];
    for (var k = 0; k < 3; k++) {
      var dt = new Date(ymdUtc(today) + k * 86400000);
      var key = dt.getUTCFullYear() + '-' + pad2(dt.getUTCMonth() + 1) + '-' + pad2(dt.getUTCDate());
      want[key] = { date: key, tmax: null, tmin: null, pop: null, kind: null, noonDiff: Infinity, noonSym: '' };
      order.push(key);
    }
    for (var r = 0; r < rows.length; r++) {
      var rk = tokyoDateKey(new Date(rows[r].ms));
      var bucket = want[rk];
      if (!bucket) continue;
      var temp = num(rows[r].det.air_temperature);
      if (bucket.tmax === null || temp > bucket.tmax) bucket.tmax = temp;
      if (bucket.tmin === null || temp < bucket.tmin) bucket.tmin = temp;
      var sym = metSymbolOf(rows[r].t);
      if (sym) {
        var hd = Math.abs(tokyoHour(rows[r].ms) - 12);
        if (hd < bucket.noonDiff) { bucket.noonDiff = hd; bucket.noonSym = sym; }
      }
    }
    var days = [];
    for (var o = 0; o < order.length; o++) {
      var b = want[order[o]];
      if (!b || b.tmax === null) continue;
      days.push({
        date: b.date,
        tmax: b.tmax,
        tmin: b.tmin,
        pop: b.pop,
        kind: b.noonSym ? codeInfo(wmoFromMetSymbol(b.noonSym)).kind : null
      });
    }
    if (!days.length) return null;

    var next1 = best.t.data.next_1_hours;
    var precip = next1 && next1.details ? num(next1.details.precipitation_amount) : null;
    var windMs = num(best.det.wind_speed);
    return {
      current: {
        time: tokyoStamp(new Date(best.ms)),
        temp: num(best.det.air_temperature),
        feels: null,
        humidity: num(best.det.relative_humidity),
        precip: precip,
        code: wmoFromMetSymbol(metSymbolOf(best.t)),
        wind: windMs === null ? null : Math.round(windMs * 3.6 * 10) / 10
      },
      days: days
    };
  }

  /* ---------------------------------------------------------------------
     소스 목록 (우선순위 순) — 각 6초 타임아웃, 실패하면 다음 소스로 폴백
     --------------------------------------------------------------------- */
  var SOURCES = [
    { id: 'open-meteo', name: 'Open-Meteo', url: 'https://open-meteo.com/', link: API_URL, normalize: normalize },
    { id: 'wttr', name: 'wttr.in', url: 'https://wttr.in/', link: WTTR_URL, normalize: normalizeWttr },
    { id: 'metno', name: 'MET Norway', url: 'https://www.met.no/', link: METNO_URL, normalize: normalizeMetNo }
  ];

  function fetchJsonWithTimeout(url, timeoutMs) {
    return new Promise(function (resolve, reject) {
      var settled = false;
      var ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
      var timer = setTimeout(function () {
        if (settled) return;
        settled = true;
        if (ctrl) { try { ctrl.abort(); } catch (e) {} }
        reject(new Error('timeout'));
      }, timeoutMs);
      function ok(v) { if (settled) return; settled = true; clearTimeout(timer); resolve(v); }
      function fail(e) { if (settled) return; settled = true; clearTimeout(timer); reject(e || new Error('fetch')); }
      var init = { cache: 'no-store' };
      if (ctrl) init.signal = ctrl.signal;
      try {
        fetch(url, init).then(function (res) {
          if (!res || !res.ok) { fail(new Error('http ' + (res ? res.status : '?'))); return; }
          return res.json().then(ok, fail);
        }, fail);
      } catch (e) { fail(e); }
    });
  }

  function fetchWithFallback() {
    var trace = [];
    state.trace = trace;
    var idx = 0;
    function next() {
      if (idx >= SOURCES.length) return Promise.reject(new Error('all-failed'));
      var src = SOURCES[idx++];
      var started = Date.now();
      return fetchJsonWithTimeout(src.link, SOURCE_TIMEOUT_MS).then(function (raw) {
        var data = src.normalize(raw);
        if (!data) throw new Error('data');
        data.provider = src.id;
        data.providerName = src.name;
        data.providerUrl = src.url;
        trace.push({ source: src.id, ok: true, ms: Date.now() - started });
        return data;
      }).catch(function (err) {
        trace.push({ source: src.id, ok: false, ms: Date.now() - started, error: String((err && err.message) || err) });
        return next();
      });
    }
    return next();
  }

  function providerOf(data) {
    if (data && data.provider && data.providerName) {
      return { id: data.provider, name: data.providerName, url: data.providerUrl || DEFAULT_PROVIDER.url };
    }
    return DEFAULT_PROVIDER;
  }

  /* ---------------------------------------------------------------------
     캐시
     --------------------------------------------------------------------- */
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
      localStorage.setItem(CACHE_KEY, JSON.stringify({ v: 2, savedAt: Date.now(), data: data }));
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
    lastOkAttempt: 0,
    fetching: false,
    expanded: false,
    note: '',
    noteRetry: false,
    trace: [],
    timer: null,
    flashTimer: null
  };

  function setNote(msg, opts) {
    opts = opts || {};
    state.note = msg || '';
    state.noteRetry = !!(state.note && opts.retry);
    if (noteEl) noteEl.hidden = !state.note;
    setText(noteTextEl || noteEl, state.note);
    if (retryBtn) retryBtn.hidden = !state.noteRetry;
  }
  function flashNote(msg) {
    if (!noteEl) return;
    noteEl.hidden = false;
    setText(noteTextEl || noteEl, msg);
    if (retryBtn) retryBtn.hidden = true;
    if (state.flashTimer) clearTimeout(state.flashTimer);
    state.flashTimer = setTimeout(function () {
      if (noteEl) {
        noteEl.hidden = !state.note;
        setText(noteTextEl || noteEl, state.note);
      }
      if (retryBtn) retryBtn.hidden = !state.noteRetry;
    }, 3500);
  }

  function setSource(provider) {
    if (!sourceEl) return;
    var p = provider || DEFAULT_PROVIDER;
    sourceEl.textContent = p.name + ' 제공';
    sourceEl.href = p.url;
    sourceEl.title = '날씨 데이터 출처: ' + p.name;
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
      var kind = (i === 0 && todayKind) ? todayKind : (d.kind || popKind(d.pop));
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
    var provider = providerOf(data);

    card.dataset.state = st;
    card.dataset.kind = info.kind;
    card.dataset.provider = provider.id;

    setIcon(iconEl, info.kind);
    setSource(provider);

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
    card.dataset.provider = '';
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
    setNote(msg || '', { retry: true });
  }

  function setLoading(on) {
    card.classList.toggle('is-loading', !!on);
    if (refreshBtn) {
      refreshBtn.disabled = !!on;
      refreshBtn.setAttribute('aria-busy', on ? 'true' : 'false');
    }
    if (retryBtn) {
      retryBtn.disabled = !!on;
      retryBtn.setAttribute('aria-busy', on ? 'true' : 'false');
    }
  }

  /* ---------------------------------------------------------------------
     네트워크 — 1순위 실패 시 2·3순위 자동 폴백, 전부 실패는 조용히 캐시/안내로
     --------------------------------------------------------------------- */
  function loadWeather(manual, force) {
    if (state.fetching) return;
    var now = Date.now();

    if (manual && !force && state.lastOkAttempt && now - state.lastOkAttempt < MANUAL_COOLDOWN_MS) {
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

    function done() {
      state.fetching = false;
      setLoading(false);
    }

    fetchWithFallback().then(function (data) {
      state.data = data;
      state.savedAt = Date.now();
      state.lastSuccess = Date.now();
      state.lastOkAttempt = now;
      writeCache(data);
      render(data, { state: 'ready' });
      done();
    }, function () {
      if (state.data) {
        render(state.data, { state: 'cache', note: '지금은 최신 날씨를 불러오지 못해 마지막 저장 날씨를 보여줘요.' });
      } else {
        renderNoData('날씨 정보를 불러오지 못했어요. 잠시 후 다시 시도해 주세요.');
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
  if (retryBtn) {
    retryBtn.addEventListener('click', function () { loadWeather(true, true); });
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
    WTTR_URL: WTTR_URL,
    METNO_URL: METNO_URL,
    SOURCES: SOURCES,
    SOURCE_TIMEOUT_MS: SOURCE_TIMEOUT_MS,
    CACHE_KEY: CACHE_KEY,
    codeInfo: codeInfo,
    normalize: normalize,
    normalizeWttr: normalizeWttr,
    normalizeMetNo: normalizeMetNo,
    lastTrace: function () { return state.trace; },
    refresh: function () { loadWeather(true); },
    retry: function () { loadWeather(true, true); }
  };
})();
