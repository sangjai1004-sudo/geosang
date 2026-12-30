/* ==========================================================================
   JP Talk — 앱 로직
   실시간 통역 · 내 말 번역 · 상황 회화 · 기록 · 설정 · Web Speech API
   ========================================================================== */
(function () {
  'use strict';

  var D = window.JPT_DATA;
  var T = window.JPT;

  /* ---------- 유틸 ---------- */
  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function normCompare(s) {
    return String(s == null ? '' : s).replace(/[\s\u3000・、。，．,.!?！？「」『』（）()]/g, '');
  }
  function kanaDiffers(ja, kana) {
    var k = String(kana || '');
    if (!k) return false;
    return normCompare(ja) !== normCompare(k);
  }
  function pad2(n) { return n < 10 ? '0' + n : '' + n; }
  function clampRate(r) {
    r = Number(r);
    if (!isFinite(r)) return 1;
    r = Math.round(r * 100) / 100;
    return Math.min(1.4, Math.max(0.8, r));
  }
  function formatRate(r) {
    var s = clampRate(r).toFixed(2).replace(/0$/, '');
    return s + 'x';
  }
  function formatClock(ts) {
    var d = new Date(ts);
    return pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }
  function dayKey(ts) { var d = new Date(ts); return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); }
  function dayLabel(ts) {
    var d = new Date(ts);
    var now = new Date();
    var todayKey = dayKey(now.getTime());
    var yestKey = dayKey(now.getTime() - 86400000);
    var k = dayKey(ts);
    if (k === todayKey) return '오늘 · ' + (d.getMonth() + 1) + '월 ' + d.getDate() + '일';
    if (k === yestKey) return '어제 · ' + (d.getMonth() + 1) + '월 ' + d.getDate() + '일';
    return d.getFullYear() + '년 ' + (d.getMonth() + 1) + '월 ' + d.getDate() + '일';
  }

  /* ---------- 저장소 ---------- */
  var LS_SET = 'jpt.settings.v2';
  var LS_HIS = 'jpt.history.v1';
  var DEFAULT_SETTINGS = { tts: 'ko', rate: 1.0, autoContinue: true, wakeLock: false };

  function safeGet(key) {
    try { return window.localStorage.getItem(key); } catch (e) { return null; }
  }
  function safeSet(key, value) {
    try { window.localStorage.setItem(key, value); return true; } catch (e) { return false; }
  }

  function loadSettings() {
    var out = { tts: DEFAULT_SETTINGS.tts, rate: DEFAULT_SETTINGS.rate, autoContinue: DEFAULT_SETTINGS.autoContinue, wakeLock: DEFAULT_SETTINGS.wakeLock };
    var raw = safeGet(LS_SET);
    if (!raw) return out;
    try {
      var p = JSON.parse(raw);
      if (p && typeof p === 'object') {
        if (p.tts === 'ko' || p.tts === 'ko_reply' || p.tts === 'mute') out.tts = p.tts;
        if (typeof p.rate === 'number' && isFinite(p.rate)) out.rate = clampRate(p.rate);
        if (typeof p.autoContinue === 'boolean') out.autoContinue = p.autoContinue;
        if (typeof p.wakeLock === 'boolean') out.wakeLock = p.wakeLock;
      }
    } catch (e) { /* 손상된 설정은 기본값으로 복구 */ }
    return out;
  }
  function saveSettings() { safeSet(LS_SET, JSON.stringify(state.settings)); }

  function loadHistory() {
    var raw = safeGet(LS_HIS);
    if (!raw) return [];
    try {
      var arr = JSON.parse(raw);
      if (!Array.isArray(arr)) return [];
      var cleaned = [];
      for (var i = 0; i < arr.length && cleaned.length < 100; i++) {
        var it = arr[i];
        if (!it || typeof it !== 'object') continue;
        if (typeof it.ja !== 'string' || !it.ja) continue;
        if (typeof it.ko !== 'string' && typeof it.ko !== 'number') continue;
        cleaned.push({
          id: typeof it.id === 'string' && it.id ? it.id : ('h' + (it.ts || Date.now()) + i),
          ts: typeof it.ts === 'number' && isFinite(it.ts) ? it.ts : Date.now(),
          dir: it.dir === 'ko-ja' ? 'ko-ja' : 'ja-ko',
          ja: String(it.ja).slice(0, 400),
          kana: typeof it.kana === 'string' ? it.kana.slice(0, 400) : '',
          pron: typeof it.pron === 'string' ? it.pron.slice(0, 500) : '',
          ko: String(it.ko).slice(0, 500),
          source: typeof it.source === 'string' ? it.source : '',
          reply: (it.reply && typeof it.reply === 'object' && typeof it.reply.ja === 'string')
            ? { ja: String(it.reply.ja), ko: String(it.reply.ko || ''), pron: String(it.reply.pron || '') }
            : null
        });
      }
      return cleaned;
    } catch (e) {
      // 손상된 JSON → 빈 기록으로 복구
      safeSet(LS_HIS, '[]');
      return [];
    }
  }
  function saveHistory() { safeSet(LS_HIS, JSON.stringify(state.history)); }

  /* ---------- 상태 ---------- */
  var state = {
    tab: 'live',
    settings: loadSettings(),
    history: loadHistory(),
    current: null,
    sayCurrent: null,
    liveReqSeq: 0,
    sayReqSeq: 0,
    category: 'basic',
    search: '',
    phraseView: []
  };

  /* ---------- DOM 참조 ---------- */
  var stageEl = $('#stage');
  var statusBadge = $('#status-badge');
  var statusText = $('#status-text');
  var micJa = $('#mic-ja');
  var micJaLabel = $('#mic-ja-label');
  var micJaIcon = $('#mic-ja-icon');
  var micHint = $('#mic-hint');
  var jaHearing = $('#ja-hearing');
  var micNotice = $('#mic-notice');
  var autoContinueBox = $('#auto-continue');
  var liveResultEl = $('#live-result');
  var liveRepliesEl = $('#live-replies');
  var repliesHead = $('#replies-head');
  var repliesEmpty = $('#replies-empty');
  var samplesJaEl = $('#samples-ja');
  var samplesKoEl = $('#samples-ko');
  var jaManualForm = $('#ja-manual-form');
  var jaManualInput = $('#ja-manual-input');

  var koStatusBadge = $('#ko-status-badge');
  var koStatusText = $('#ko-status-text');
  var micKo = $('#mic-ko');
  var micKoLabel = $('#mic-ko-label');
  var koHearing = $('#ko-hearing');
  var koForm = $('#ko-form');
  var koInput = $('#ko-input');
  var koSubmit = $('#ko-submit');
  var sayResultEl = $('#say-result');

  var phraseSearch = $('#phrase-search');
  var phraseSearchClear = $('#phrase-search-clear');
  var catChipsEl = $('#cat-chips');
  var phraseCountEl = $('#phrase-count');
  var phraseListEl = $('#phrase-list');

  var historyListEl = $('#history-list');
  var historyClearBtn = $('#history-clear');
  var tabHistoryDot = $('#tab-history-dot');

  var sheetEl = $('#sheet-settings');
  var settingsClose = $('#settings-close');
  var ttsSeg = $('#tts-seg');
  var rateRange = $('#rate-range');
  var rateValue = $('#rate-value');
  var setAutoContinue = $('#set-auto-continue');
  var setWakeLock = $('#set-wake-lock');
  var sheetEarphoneTest = $('#sheet-earphone-test');
  var btnEarphone = $('#btn-earphone');
  var btnSettings = $('#btn-settings');
  var modeBadge = $('#mode-badge');
  var modeBadgeText = $('#mode-badge-text');
  var ttsHintEl = $('#tts-mode-hint');

  var showEl = $('#modal-show');
  var showJa = $('#show-ja');
  var showKana = $('#show-kana');
  var showPron = $('#show-pron');
  var showKo = $('#show-ko');
  var showClose = $('#show-close');
  var showPlay = $('#show-play');
  var showPayload = null;

  var confirmEl = $('#modal-confirm');
  var confirmOk = $('#confirm-ok');
  var confirmCancel = $('#confirm-cancel');

  var toastEl = $('#toast');
  var toastTimer = null;
  function showToast(msg) {
    if (!toastEl) return;
    toastEl.textContent = msg;
    toastEl.classList.add('show');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toastEl.classList.remove('show'); toastTimer = null; }, 2400);
  }

  /* ---------- TTS ---------- */
  var synth = window.speechSynthesis || null;
  var voices = [];
  var speakSeq = 0;

  function refreshVoices() {
    if (!synth) return;
    try { voices = synth.getVoices() || []; } catch (e) { voices = []; }
  }
  if (synth) {
    refreshVoices();
    try { synth.onvoiceschanged = refreshVoices; } catch (e) {}
  }
  function ttsAvailable() {
    return !!(synth && typeof window.SpeechSynthesisUtterance === 'function' && typeof synth.speak === 'function');
  }
  function pickVoice(lang) {
    if (!voices || !voices.length) refreshVoices();
    if (!voices || !voices.length) return null;
    var want = String(lang || '').toLowerCase().replace('_', '-');
    var prefix = want.slice(0, 2);
    var exact = null, partial = null;
    for (var i = 0; i < voices.length; i++) {
      var v = voices[i];
      if (!v || !v.lang) continue;
      var vl = String(v.lang).toLowerCase().replace('_', '-');
      if (vl === want) { exact = v; break; }
      if (!partial && vl.indexOf(prefix) === 0) partial = v;
    }
    return exact || partial || null;
  }
  function cancelSpeech() {
    if (!ttsAvailable()) return;
    try { synth.cancel(); } catch (e) {}
  }
  function speakOne(text, lang, rate) {
    if (!ttsAvailable() || !text) return false;
    try {
      var u = new window.SpeechSynthesisUtterance(String(text));
      u.lang = lang;
      var v = pickVoice(lang);
      if (v) u.voice = v;
      u.rate = clampRate(rate != null ? rate : state.settings.rate);
      u.pitch = 1;
      u.volume = 1;
      u.onerror = function () {};
      synth.speak(u);
      return true;
    } catch (e) {
      return false;
    }
  }
  /** 앞의 음성을 취소하고 parts를 순서대로 읽는다 */
  function stopAndSpeak(parts) {
    if (!ttsAvailable()) return false;
    var my = ++speakSeq;
    cancelSpeech();
    if (!parts || !parts.length) return true;
    setTimeout(function () {
      if (my !== speakSeq) return;
      for (var i = 0; i < parts.length; i++) {
        if (!parts[i] || !parts[i].text) continue;
        speakOne(parts[i].text, parts[i].lang || 'ko-KR', parts[i].rate);
      }
    }, 45);
    return true;
  }
  function speakKo(text, rate) { return stopAndSpeak([{ text: text, lang: 'ko-KR', rate: rate }]); }
  function speakJa(text, rate) {
    if (!text) return false;
    // 일본어 TTS는 한국어 설정 속도와 무관하게 1.0 정도가 자연스럽다
    return stopAndSpeak([{ text: text, lang: 'ja-JP', rate: rate != null ? rate : 1.0 }]);
  }
  var ttsUnlocked = false;
  function unlockTtsOnce() {
    if (ttsUnlocked || !ttsAvailable()) return;
    ttsUnlocked = true;
    try {
      var u = new window.SpeechSynthesisUtterance(' ');
      u.lang = 'ko-KR';
      u.volume = 0;
      u.rate = 2;
      u.onerror = function () {};
      synth.speak(u);
    } catch (e) {}
  }
  document.addEventListener('pointerdown', unlockTtsOnce, { capture: true, once: true });
  document.addEventListener('keydown', function () { if (!ttsUnlocked) unlockTtsOnce(); }, { capture: true, once: true });

  function earphoneTest() {
    if (!ttsAvailable()) { showToast('이 브라우저에서는 음성 읽기를 지원하지 않아요'); return; }
    var ok = stopAndSpeak([
      { text: '이어폰 테스트입니다. 잘 들리시면 준비 완료예요.', lang: 'ko-KR', rate: state.settings.rate }
    ]);
    if (ok) showToast('이어폰으로 테스트 음성을 보냈어요');
  }

  /* ---------- Wake Lock ---------- */
  var wakeSentinel = null;
  function wakeSupported() {
    return !!(navigator.wakeLock && typeof navigator.wakeLock.request === 'function');
  }
  function releaseWakeLock() {
    var s = wakeSentinel;
    wakeSentinel = null;
    if (s) { try { s.release(); } catch (e) {} }
  }
  function updateWakeLock() {
    if (!state.settings.wakeLock || document.visibilityState !== 'visible' || !wakeSupported()) {
      if (!state.settings.wakeLock) releaseWakeLock();
      return;
    }
    if (wakeSentinel) return;
    try {
      var p = navigator.wakeLock.request('screen');
      if (p && typeof p.then === 'function') {
        p.then(function (sentinel) {
          if (!state.settings.wakeLock) { try { sentinel.release(); } catch (e) {} return; }
          wakeSentinel = sentinel;
          try {
            sentinel.addEventListener('release', function () { if (wakeSentinel === sentinel) wakeSentinel = null; });
          } catch (e) {}
        }).catch(function () {});
      }
    } catch (e) {}
  }
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible' && state.settings.wakeLock) {
      wakeSentinel = null;
      updateWakeLock();
    }
  });

  /* ---------- 상태 배지 ---------- */
  var statusState = 'idle';
  var idleTimer = null;

  function setStatus(name, text) {
    statusState = name;
    if (statusBadge) statusBadge.dataset.state = name;
    if (statusText) statusText.textContent = text;
    if (idleTimer) { clearTimeout(idleTimer); idleTimer = null; }
    if (name === 'done' && !jaWant) {
      idleTimer = setTimeout(function () {
        idleTimer = null;
        if (!jaWant && statusState !== 'translating' && statusState !== 'listening') setStatus('idle', '대기 중');
      }, 3600);
    }
  }
  function setKoStatus(name, text) {
    if (koStatusBadge) koStatusBadge.dataset.state = name;
    if (koStatusText) koStatusText.textContent = text;
  }

  /* ---------- 마이크 안내 배너 ---------- */
  function showMicNotice(kind) {
    if (!micNotice) return;
    var ico = '<svg viewBox="0 0 24 24" aria-hidden="true"><use href="#i-warn"/></svg>';
    var cls = 'notice';
    var html = '';
    if (kind === 'unsupported') {
      html = ico + '<div><b>이 브라우저에서는 마이크 실시간 인식을 지원하지 않아요.</b> iPhone은 <b>Safari</b>에서 열어 주세요. 아래 <b>예시 버튼</b>과 직접 입력으로 바로 체험할 수 있고, <b>상황 회화</b> 탭은 마이크 없이 쓸 수 있어요.</div>';
    } else if (kind === 'insecure') {
      html = ico + '<div><b>마이크는 HTTPS 또는 localhost에서만 쓸 수 있어요.</b> 배포 주소(<b>https://sangjai1004-sudo.github.io/geosang/jp-talk/</b>)로 열어 주세요. 예시 버튼과 상황 회화는 지금도 동작해요.</div>';
    } else if (kind === 'permission') {
      cls = 'notice error';
      html = ico + '<div><b>마이크 권한이 막혀 있어요.</b> iPhone <b>설정 → Safari → 마이크</b>를 허용하거나 주소창의 <b>aA 메뉴</b>에서 마이크를 허용한 뒤 다시 탭해 주세요. 예시 버튼과 상황 회화는 그대로 쓸 수 있어요.</div>';
    } else if (kind === 'capture') {
      cls = 'notice error';
      html = ico + '<div><b>마이크를 찾을 수 없어요.</b> 이어폰/마이크 연결을 확인한 뒤 다시 시도해 주세요.</div>';
    } else if (kind === 'network') {
      cls = 'notice error';
      html = ico + '<div><b>음성 인식 서버에 연결하지 못했어요.</b> 잠시 후 다시 탭하거나, 직접 입력·예시 버튼을 이용해 주세요. (자동 이어듣기는 계속 다시 시도합니다)</div>';
    } else if (kind === 'loop') {
      cls = 'notice error';
      html = ico + '<div><b>음성 인식이 짧게 반복 종료됐어요.</b> 자동 이어듣기를 끄거나 잠시 후 다시 탭해 주세요.</div>';
    } else if (kind === 'lang') {
      cls = 'notice error';
      html = ico + '<div><b>이 기기는 일본어 음성 인식을 지원하지 않아요.</b> 직접 입력과 상황 회화를 이용해 주세요.</div>';
    } else {
      cls = 'notice error';
      html = ico + '<div><b>음성 인식을 시작하지 못했어요.</b> 잠시 후 다시 시도하거나 직접 입력을 이용해 주세요.</div>';
    }
    micNotice.className = cls;
    micNotice.innerHTML = html;
    micNotice.dataset.kind = kind;
    micNotice.hidden = false;
  }
  function clearMicNotice(kind) {
    if (!micNotice || micNotice.hidden) return;
    if (!kind || micNotice.dataset.kind === kind) {
      micNotice.hidden = true;
      micNotice.dataset.kind = '';
    }
  }

  /* ---------- 청취 표시 ---------- */
  function showHearing(el, text) {
    if (!el) return;
    el.textContent = text;
    el.hidden = false;
  }
  function hideHearing(el) {
    if (!el) return;
    el.textContent = '';
    el.hidden = true;
  }
  /** 발화 조각들을 자연스럽게 이어 붙인다 (조각 사이 공백이 없으면 한 칸 넣음) */
  function joinTranscript(parts) {
    var out = '';
    for (var i = 0; i < parts.length; i++) {
      var t = String(parts[i] == null ? '' : parts[i]);
      if (!t) continue;
      if (out && !/\s$/.test(out) && !/^\s/.test(t)) out += ' ';
      out += t;
    }
    return out.replace(/\s+/g, ' ').trim();
  }

  /* ==========================================================================
     Web Speech API — 일본어 실시간 인식
     ========================================================================== */
  var SR = window.SpeechRecognition || window.webkitSpeechRecognition || null;
  var jaRecog = null;
  var jaWant = false;
  var jaListening = false;
  var jaRestartTimer = null;
  var jaRestartFails = 0;
  var jaSessionStart = 0;
  var jaLastStartAt = 0;
  var jaBlocked = '';

  var HINT_DEFAULT = '점원·직원·안내 직원의 일본어를 듣습니다. 준비되면 큰 마이크를 탭하세요.';

  function updateJaMicUI() {
    var active = jaWant;
    if (stageEl) stageEl.classList.toggle('listening', active);
    if (micJa) {
      micJa.setAttribute('aria-pressed', String(active));
      micJa.setAttribute('aria-label', active ? '일본어 듣기 정지' : '일본어 듣기 시작');
    }
    if (micJaLabel) micJaLabel.innerHTML = active
      ? '듣는 중<span class="mic-btn-sub">탭하면 정지</span>'
      : '탭해서 듣기';
    if (micJaIcon) micJaIcon.setAttribute('href', active ? '#i-mic-off' : '#i-mic');
  }

  var JA_SILENCE_MS = 1600;
  function clearJaSilence(r) {
    if (r && r._jptSilenceTimer) { clearTimeout(r._jptSilenceTimer); r._jptSilenceTimer = null; }
  }
  /** 일본어 interim 결과가 1.6초 동안 멈추면 자동으로 확정 통역하고 세션을 정리한다.
      (자동 이어듣기 ON이면 onend → scheduleJaRestart로 다음 듣기가 안전하게 재개된다) */
  function armJaSilence(r, ms) {
    if (!r) return;
    clearJaSilence(r);
    r._jptSilenceTimer = setTimeout(function () {
      r._jptSilenceTimer = null;
      if (r !== jaRecog || !jaWant) return;
      var pending = String(r._jptInterim || '').trim();
      if (!pending) return;
      r._jptInterim = '';
      hideHearing(jaHearing);
      processJapanese(pending);
      try { r.stop(); } catch (e) {}
    }, ms);
  }

  function createJaRecog() {
    if (!SR) return null;
    var r;
    try { r = new SR(); } catch (e) { return null; }
    r.lang = 'ja-JP';
    r.interimResults = true;
    r.continuous = true;
    r.maxAlternatives = 1;

    r.onstart = function () {
      jaSessionStart = Date.now();
      if (!jaWant) {
        try { r.stop(); } catch (e) {}
        return;
      }
      jaListening = true;
      jaBlocked = '';
      clearMicNotice('network');
      clearMicNotice('loop');
      updateJaMicUI();
      setStatus('listening', '일본어 듣는 중');
      if (micHint) micHint.textContent = '듣고 있어요. 상대방의 일본어에 가까이 대 주세요.';
    };

    r._jptInterim = '';
    r._jptSilenceTimer = null;
    r.onresult = function (ev) {
      if (!ev || !ev.results) return;
      jaRestartFails = 0;
      var gotFinal = false;
      var start = typeof ev.resultIndex === 'number' ? ev.resultIndex : 0;
      for (var i = start; i < ev.results.length; i++) {
        var res = ev.results[i];
        if (!res || !res[0]) continue;
        if (res.isFinal) {
          var fin = (res[0].transcript || '').trim();
          if (fin) {
            gotFinal = true;
            clearJaSilence(r);
            hideHearing(jaHearing);
            processJapanese(fin);
          }
        }
      }
      // 아직 최종 확정되지 않은 중간 결과는 따로 모아 둔다.
      // (iOS Safari는 interim만 흘리고 isFinal 없이 onend로 끝나는 경우가 흔하다)
      var interimParts = [];
      for (var k = 0; k < ev.results.length; k++) {
        var rr = ev.results[k];
        if (!rr || !rr[0] || rr.isFinal) continue;
        var tt = rr[0].transcript || '';
        if (tt) interimParts.push(tt);
      }
      r._jptInterim = joinTranscript(interimParts);
      if (r._jptInterim) {
        showHearing(jaHearing, r._jptInterim);
        if (!gotFinal) armJaSilence(r, JA_SILENCE_MS);
      } else {
        clearJaSilence(r);
      }
    };
    r.onaudiostart = function () {
      if (!jaWant) return;
      if (micHint) micHint.textContent = '상대방의 목소리를 듣고 있어요…';
    };
    r.onspeechstart = function () {
      if (!jaWant) return;
      if (micHint) micHint.textContent = '일본어가 들려요. 계속 듣고 있어요…';
    };   

    r.onerror = function (ev) {
      clearJaSilence(r);
      var code = ev && ev.error ? ev.error : 'unknown';
      if (code === 'not-allowed' || code === 'service-not-allowed') {
        jaWant = false;
        jaBlocked = 'permission';
        hideHearing(jaHearing);
        showMicNotice('permission');
        setStatus('error', '마이크 권한 필요');
        if (micHint) micHint.textContent = '마이크 권한을 허용한 뒤 다시 탭해 주세요.';
        updateJaMicUI();
        showToast('마이크 권한을 허용해 주세요');
      } else if (code === 'audio-capture') {
        jaWant = false;
        jaBlocked = 'capture';
        hideHearing(jaHearing);
        showMicNotice('capture');
        setStatus('error', '마이크 없음');
        updateJaMicUI();
      } else if (code === 'language-not-supported') {
        jaWant = false;
        jaBlocked = 'lang';
        showMicNotice('lang');
        setStatus('error', '일본어 인식 미지원');
        updateJaMicUI();
      } else if (code === 'network') {
        showMicNotice('network');
        setStatus('error', '음성 인식 연결 오류');
        // onend에서 자동 이어듣기로 재시도
      } else if (code === 'aborted' || code === 'no-speech') {
        // 정상 종료 흐름 — onend에서 처리
      } else {
        showMicNotice('error');
        setStatus('error', '음성 인식 오류');
      }
    };

    r.onend = function () {
      jaListening = false;
      clearJaSilence(r);
      hideHearing(jaHearing);
      // iOS Safari 보강: isFinal 없이 interim만 쌓인 채 세션이 끝나면 마지막 중간 결과를 번역한다
      if (jaRecog === r && r._jptInterim) {
        var pending = r._jptInterim;
        r._jptInterim = '';
        if (pending) processJapanese(pending);
      }
      // 오래 유지된 세션이면 실패 카운터 초기화, 짧게 끝났으면 실패 카운터 증가 (무한 재시작 루프 방지)
      var sessionDur = jaSessionStart ? Date.now() - jaSessionStart : 0;
      if (sessionDur > 4000) jaRestartFails = 0;
      else if (sessionDur > 0) jaRestartFails++;
      if (jaWant && state.settings.autoContinue && state.tab === 'live' && !jaBlocked && document.visibilityState === 'visible') {
        scheduleJaRestart();
      } else {
        if (jaWant) jaWant = false;
        if (jaRestartTimer) { clearTimeout(jaRestartTimer); jaRestartTimer = null; }
        if (!jaBlocked) {
          if (statusState !== 'translating') setStatus('idle', '대기 중');
          if (micHint) micHint.textContent = HINT_DEFAULT;
        }
        updateJaMicUI();
      }
    };
    return r;
  }

  function scheduleJaRestart() {
    if (jaRestartTimer) return;
    if (jaRestartFails >= 6) {
      jaWant = false;
      jaRestartFails = 0;
      showMicNotice('loop');
      setStatus('error', '인식 반복 종료');
      updateJaMicUI();
      return;
    }
    // 빠른 무한 재시작 루프 방지: 짧은 세션이 반복될수록 간격을 늘린다
    var delay = 280 + Math.min(jaRestartFails, 3) * 150;
    jaRestartTimer = setTimeout(function () {
      jaRestartTimer = null;
      if (!jaWant || state.tab !== 'live' || !state.settings.autoContinue || jaBlocked || document.visibilityState !== 'visible') return;
      if (!jaRecog) return;
      try {
        jaRecog.start();
        jaLastStartAt = Date.now();
      } catch (e) {
        if (e && e.name === 'InvalidStateError') {
          // 이미 실행 중 — 무시 (다음 onend에서 다시 판단)
          return;
        }
        jaRestartFails++;
        scheduleJaRestart();
      }
    }, delay);
  }

  function startJa() {
    if (!SR) {
      showMicNotice('unsupported');
      showToast('이 브라우저에서는 마이크 음성 인식을 쓸 수 없어요. Safari에서 열어 주세요');
      return;
    }
    if (jaWant) return;
    jaWant = true;
    jaBlocked = '';
    jaRestartFails = 0;
    ['permission', 'capture', 'loop', 'network', 'error', 'lang'].forEach(clearMicNotice);
    if (!jaRecog) jaRecog = createJaRecog();
    if (!jaRecog) {
      jaWant = false;
      showMicNotice('unsupported');
      updateJaMicUI();
      return;
    }
    try {
      jaRecog.start();
      jaLastStartAt = Date.now();
    } catch (e) {
      if (e && e.name === 'InvalidStateError') {
        // 이미 실행 중이면 그대로 진행
      } else {
        jaWant = false;
        showMicNotice('error');
        setStatus('error', '시작 실패');
        updateJaMicUI();
        return;
      }
    }
    updateJaMicUI();
    setStatus('listening', '마이크 준비 중…');
    if (micHint) micHint.textContent = '마이크를 준비하고 있어요…';
  }

  function stopJa(silent) {
    jaWant = false;
    jaBlocked = '';
    if (jaRestartTimer) { clearTimeout(jaRestartTimer); jaRestartTimer = null; }
    var pending = '';
    if (jaRecog) {
      clearJaSilence(jaRecog);
      if (silent) {
        // 탭 전환·한국어 인식으로 넘어갈 때는 쌓인 중간 결과를 버린다
        jaRecog._jptInterim = '';
      } else if (jaRecog._jptInterim) {
        pending = jaRecog._jptInterim;
        jaRecog._jptInterim = '';
      }
      try { jaRecog.stop(); } catch (e) {}
    }
    hideHearing(jaHearing);
    updateJaMicUI();
    if (micHint) micHint.textContent = HINT_DEFAULT;
    if (!silent && statusState !== 'translating') setStatus('idle', '대기 중');
    if (pending) processJapanese(pending);
  }

  function toggleJaMic() {
    if (jaWant) {
      stopJa(false);
    } else {
      startJa();
    }
  }

  /* ==========================================================================
     한국어 → 일본어 인식
     - iOS Safari는 isFinal 없이 interim만 흘리고 onend로 끝나는 경우가 흔하고,
       같은 SpeechRecognition 인스턴스를 재사용하면 2회차부터 먹통이 된다.
       → 매번 새 인스턴스(createKoRecog)를 만들고, 누적 문장을 onend/정지 시점에 번역한다.
     ========================================================================== */
  var koRecog = null;
  var koWant = false;
  var koListening = false;
  var koStartTimer = null;
  var koStartSeq = 0;
  var KO_HINT_DEFAULT = '한국어로 한 문장 말하면 자동으로 일본어로 바꿔 드려요.';
  var KO_HINT_LISTEN = '듣고 있어요. 하고 싶은 말을 말해 주세요.';
  var KO_HINT_NONE = '잘 못 들었어요. 마이크 가까이 말해 주시거나 아래에 입력해 주세요.';
  var koHintEl = $('#mic-ko-hint');
  var KO_SILENCE_MS = 1400;
  var KO_SPEECHEND_MS = 500;

  function clearKoSilence(r) {
    if (r && r._jptSilenceTimer) { clearTimeout(r._jptSilenceTimer); r._jptSilenceTimer = null; }
  }
  /** 한국어 interim 결과가 잠깐 멈추면(기본 1.4초, onspeechend 후에는 0.5초) 자동으로 확정·번역한다. */
  function armKoSilence(r, ms) {
    if (!r) return;
    clearKoSilence(r);
    r._jptSilenceTimer = setTimeout(function () {
      r._jptSilenceTimer = null;
      if (r !== koRecog || r._jptSent || r._jptDiscard || !koWant) return;
      var latest = String(r._jptLatest || '').trim();
      if (!latest) return;
      koFinishSession(r, latest, 'silence');
    }, ms);
  }

  function setKoHint(text) {
    if (koHintEl) koHintEl.textContent = text;
  }

  function updateKoMicUI() {
    var active = koWant;
    var stage = micKo ? micKo.closest('.stage') : null;
    if (stage) stage.classList.toggle('listening', active);
    if (micKo) {
      micKo.setAttribute('aria-pressed', String(active));
      micKo.setAttribute('aria-label', active ? '한국어 말하기 정지' : '한국어 말하기 시작');
    }
    if (micKoLabel) micKoLabel.innerHTML = active
      ? '듣는 중<span class="mic-btn-sub">탭하면 번역</span>'
      : '탭해서 말하기';
  }

  /** 현재 한국어 인식 세션을 한 번만 번역 처리한다 (중복 번역 방지 플래그 포함) */
  function koFinishSession(r, text, reason) {
    if (!r || r !== koRecog || r._jptSent) return false;
    var t = String(text == null ? '' : text).replace(/\s+/g, ' ').trim();
    if (!t) return false;
    r._jptSent = true;
    r._jptReason = reason || '';
    clearKoSilence(r);
    koWant = false;
    koListening = false;
    if (koStartTimer) { clearTimeout(koStartTimer); koStartTimer = null; }
    hideHearing(koHearing);
    updateKoMicUI();
    if (koInput) koInput.value = t;
    setKoStatus('done', '번역 중');
    setKoHint('듣고 있어요: “' + t + '” · 일본어로 바꾸고 있어요…');
    try { r.stop(); } catch (e) {}
    translateKorean(t);
    return true;
  }

  function createKoRecog() {
    if (!SR) return null;
    var r;
    try { r = new SR(); } catch (e) { return null; }
    r.lang = 'ko-KR';
    r.interimResults = true;
    r.continuous = false;
    r.maxAlternatives = 1;
    r._jptLatest = '';
    r._jptSent = false;
    r._jptGotResult = false;
    r._jptError = '';
    r._jptDiscard = false;
    r._jptSpeech = false;
    r._jptStarted = false;
    r._jptSilenceTimer = null;

    r.onstart = function () {
      if (r !== koRecog) return;
      r._jptStarted = true;
      if (!koWant) {
        r._jptDiscard = true;
        try { r.abort ? r.abort() : r.stop(); } catch (e) {}
        return;
      }
      koListening = true;
      updateKoMicUI();
      setKoStatus('listening', '한국어 듣는 중');
      setKoHint(KO_HINT_LISTEN);
    };
    r.onaudiostart = function () {
      if (r !== koRecog || !koWant) return;
      koListening = true;
      updateKoMicUI();
      setKoStatus('listening', '한국어 듣는 중');
      setKoHint('마이크로 소리를 듣고 있어요… 말씀하세요.');
    };
    r.onspeechstart = function () {
      if (r !== koRecog || !koWant) return;
      r._jptSpeech = true;
      setKoHint('말씀 잘 듣고 있어요. 계속 말해 주세요.');
    };
    r.onspeechend = function () {
      if (r !== koRecog || r._jptSent || !koWant) return;
      setKoHint('말씀이 끝난 것 같아요. 곧 번역할게요…');
      // 말이 끝났다는 신호가 오면 더 짧게(0.5초) 기다렸다 바로 확정한다
      if (String(r._jptLatest || '').trim()) armKoSilence(r, KO_SPEECHEND_MS);
    };
    r.onnomatch = function () {
      if (r !== koRecog) return;
      r._jptNoMatch = true;
    };
    r.onresult = function (ev) {
      if (r !== koRecog || !ev || !ev.results) return;
      r._jptGotResult = true;
      var finals = [];
      var interims = [];
      var hasFinal = false;
      // 결과 배열 전체(0부터)를 합쳐 지금까지 들린 문장을 만든다.
      // iOS Safari는 resultIndex를 쓰지 않거나 중간 결과만 갱신하므로 전체 재구성이 안전하다.
      for (var i = 0; i < ev.results.length; i++) {
        var res = ev.results[i];
        if (!res || !res[0]) continue;
        var t = res[0].transcript || '';
        if (!t) continue;
        if (res.isFinal) { finals.push(t); hasFinal = true; }
        else interims.push(t);
      }
      var combined = joinTranscript([joinTranscript(finals), joinTranscript(interims)]);
      if (combined) {
        r._jptLatest = combined;
        if (!r._jptSent) {
          showHearing(koHearing, combined);
          // 듣는 중에도 입력창을 실시간으로 갱신 → "내 말 잘 들었구나" 바로 느끼게
          if (koInput) koInput.value = combined;
        }
      }
      if (hasFinal && combined && !r._jptSent) {
        clearKoSilence(r);
        koFinishSession(r, combined, 'final');
        return;
      }
      // iOS/인앱 브라우저: isFinal도 onend도 없이 interim만 들어오다 멈춘다
      // → 1.4초 동안 새 결과가 없으면 자동으로 지금까지의 문장을 확정·번역한다
      if (combined && !r._jptSent) armKoSilence(r, KO_SILENCE_MS);
    };
    r.onerror = function (ev) {
      if (r !== koRecog) return;
      clearKoSilence(r);
      var code = ev && ev.error ? ev.error : 'unknown';
      r._jptError = code;
      if (code === 'aborted' || code === 'no-speech') {
        // 정지 흐름 / 무음 종료 — 실제 마무리(누적 문장 번역 또는 안내)는 onend에서 한다
        return;
      }
      koWant = false;
      koListening = false;
      hideHearing(koHearing);
      updateKoMicUI();
      if (code === 'not-allowed' || code === 'service-not-allowed') {
        setKoStatus('error', '마이크 권한 필요');
        setKoHint('마이크 권한이 필요해요. 설정 → Safari → 마이크를 허용해 주세요.');
        showToast('마이크 권한이 막혀 있어요. 설정 → Safari → 마이크를 허용해 주세요');
      } else if (code === 'audio-capture') {
        setKoStatus('error', '마이크 없음');
        setKoHint('마이크를 찾을 수 없어요. 이어폰·마이크 연결을 확인해 주세요.');
        showToast('마이크를 찾을 수 없어요. 연결을 확인해 주세요');
      } else if (code === 'language-not-supported') {
        setKoStatus('error', '한국어 인식 미지원');
        setKoHint('이 기기는 한국어 음성 인식을 지원하지 않아요. 아래에 직접 입력해 주세요.');
      } else if (code === 'network') {
        setKoStatus('error', '음성 인식 연결 오류');
        setKoHint('음성 인식 서버에 연결하지 못했어요. 잠시 후 다시 시도해 주세요.');
        showToast('음성 인식 서버에 연결하지 못했어요. 잠시 후 다시 시도해 주세요');
      } else {
        setKoStatus('error', '음성 인식 오류');
        setKoHint('음성 인식에 문제가 생겼어요. 다시 탭하거나 아래에 입력해 주세요.');
      }
    };
    r.onend = function () {
      if (r !== koRecog) return;
      koListening = false;
      clearKoSilence(r);
      hideHearing(koHearing);
      if (r._jptSent || r._jptDiscard) {
        koWant = false;
        updateKoMicUI();
        return;
      }
      // iOS Safari 버그 보강: isFinal 없이 interim만 쌓인 채 onend로 끝나면 누적 문장을 자동 번역
      var latest = String(r._jptLatest || '').trim();
      if (latest) {
        koFinishSession(r, latest, 'end');
        return;
      }
      var wasWant = koWant;
      koWant = false;
      updateKoMicUI();
      if (!wasWant) return;
      var code = r._jptError || '';
      if (code === 'not-allowed' || code === 'service-not-allowed' || code === 'audio-capture' || code === 'language-not-supported' || code === 'network') {
        return; // onerror에서 이미 안내함
      }
      // 아무 문장도 못 들음 (no-speech·무음 종료·nomatch) → 친절 안내
      setKoStatus('idle', '대기 중');
      setKoHint(KO_HINT_NONE);
      showToast(KO_HINT_NONE);
    };
    return r;
  }

  function startKo() {
    if (!SR) { showToast('이 브라우저에서는 마이크 음성 인식을 쓸 수 없어요. Safari에서 열어 주세요'); return; }
    if (koWant) return;
    if (koStartTimer) { clearTimeout(koStartTimer); koStartTimer = null; }
    // 1) 일본어 실시간 인식기·TTS가 마이크/오디오 세션을 잡고 있으면 먼저 정리 (iOS에서 마이크가 꼬이는 것 방지)
    if (jaWant || jaListening || jaRestartTimer) stopJa(true);
    cancelSpeech();
    koWant = true;
    koListening = false;
    updateKoMicUI();
    setKoStatus('listening', '마이크 준비 중…');
    setKoHint('마이크를 준비하고 있어요…');
    var mySeq = ++koStartSeq;
    // 2) 이전 인스턴스는 버리고 매번 새 인스턴스로 시작 (iOS Safari 인스턴스 재사용 버그 회피)
    if (koRecog) clearKoSilence(koRecog);
    koRecog = null;
    koStartTimer = setTimeout(function () {
      koStartTimer = null;
      if (mySeq !== koStartSeq || !koWant) return;
      var r = createKoRecog();
      if (!r) {
        koWant = false;
        updateKoMicUI();
        setKoStatus('error', '시작 실패');
        showToast('음성 인식을 시작하지 못했어요');
        return;
      }
      koRecog = r;
      try {
        r.start();
      } catch (e) {
        if (!(e && e.name === 'InvalidStateError')) {
          koWant = false;
          koListening = false;
          koRecog = null;
          updateKoMicUI();
          setKoStatus('error', '시작 실패');
          showToast('음성 인식을 시작하지 못했어요');
          return;
        }
      }
    }, 120);
  }
  function stopKo(silent) {
    koWant = false;
    koStartSeq++;
    if (koStartTimer) { clearTimeout(koStartTimer); koStartTimer = null; }
    var r = koRecog;
    if (r) {
      clearKoSilence(r);
      if (silent) {
        // 탭 전환 등: 쌓인 문장은 버리고 조용히 정지
        r._jptDiscard = true;
        r._jptLatest = '';
        try { r.abort ? r.abort() : r.stop(); } catch (e) {}
      } else if (!r._jptSent && String(r._jptLatest || '').trim()) {
        // 말하는 도중 정지 버튼 → 지금까지 들린 중간 결과를 자동 번역
        koFinishSession(r, r._jptLatest, 'manual-stop');
        return;
      } else {
        r._jptDiscard = true;
        try { r.stop(); } catch (e) {}
      }
    }
    koListening = false;
    hideHearing(koHearing);
    updateKoMicUI();
    if (!silent) {
      setKoStatus('idle', '대기 중');
      setKoHint(KO_HINT_DEFAULT);
    }
  }
  function toggleKoMic() {
    if (koWant) stopKo(false);
    else startKo();
  }

  /** 입력창의 한국어 문장을 즉시 번역한다. 듣는 중이면 인식 세션을 먼저 깔끔히 끝낸다. */
  function submitKorean() {
    var v = koInput ? koInput.value : '';
    if (koWant || koListening) {
      var r = koRecog;
      if ((!v || !String(v).trim()) && r && r._jptLatest) v = r._jptLatest;
      stopKo(true);
    }
    translateKorean(v);
  }

  /* ==========================================================================
     실시간 통역 처리
     ========================================================================== */
  var lastProc = { text: '', ts: 0 };

  function srcChipHtml(source, engine) {
    if (source === 'builtin') return '<span class="src-chip" data-src="builtin"><svg viewBox="0 0 24 24" aria-hidden="true"><use href="#i-check"/></svg>내장 매칭 · 즉시</span>';
    if (source === 'online') {
      var ename = engine === 'google' ? 'Google' : (engine === 'mymemory' ? 'MyMemory' : '온라인');
      return '<span class="src-chip" data-src="online" data-engine="' + esc(engine || '') + '"><svg viewBox="0 0 24 24" aria-hidden="true"><use href="#i-spark"/></svg>실시간 번역 · ' + ename + '</span>';
    }
    return '<span class="src-chip" data-src="offline"><svg viewBox="0 0 24 24" aria-hidden="true"><use href="#i-warn"/></svg>오프라인 · 번역 실패</span>';
  }

  function renderLivePending(text) {
    if (!liveResultEl) return;
    liveResultEl.innerHTML =
      '<article class="card result-card pending">' +
        '<div class="result-head"><span class="src-chip" data-src="online"><svg viewBox="0 0 24 24" aria-hidden="true"><use href="#i-spark"/></svg>번역 중…</span></div>' +
        '<p class="result-ja">' + esc(text) + '</p>' +
        '<div class="result-ko-wrap"><span class="ko-label">한국어</span><p class="result-ko pending-text">번역하고 있어요…</p></div>' +
      '</article>';
  }

  function renderRepliesLoading() {
    if (!liveRepliesEl) return;
    if (repliesHead) repliesHead.hidden = false;
    if (repliesEmpty) repliesEmpty.hidden = true;
    liveRepliesEl.innerHTML =
      '<div class="reply-card" aria-hidden="true">' +
        '<div class="skeleton-line" style="width:58%;height:24px;margin-bottom:8px"></div>' +
        '<div class="skeleton-line" style="width:38%;margin-bottom:12px"></div>' +
        '<div class="skeleton-line" style="width:100%;height:42px;border-radius:12px"></div>' +
      '</div>';
  }

  function renderLiveResult(res) {
    if (!liveResultEl) return;
    var html = '<article class="card result-card' + (res.error ? ' err' : '') + '">';
    html += '<div class="result-head">' + srcChipHtml(res.source, res.engine) + '<span class="result-time">' + formatClock(res.ts || Date.now()) + '</span></div>';
    html += '<p class="result-ja">' + esc(res.ja) + '</p>';
    if (res.kana && kanaDiffers(res.ja, res.kana)) html += '<p class="result-kana">' + esc(res.kana) + '</p>';
    if (res.pron) html += '<p class="result-pron-line"><span>발음</span>' + esc(res.pron) + '</p>';
    if (res.error) {
      html += '<div class="result-ko-wrap"><span class="ko-label">한국어</span><p class="result-ko fail-text">온라인 번역에 연결하지 못했어요. 이 문장은 내장 사전에 없어요. <b>상황 회화</b> 탭의 표현을 쓰거나 잠시 후 <b>다시 시도</b>해 주세요.</p></div>';
      html += '<div class="result-actions">' +
        '<button type="button" class="btn soft sm" data-act="retry"><svg viewBox="0 0 24 24" aria-hidden="true"><use href="#i-refresh"/></svg><span>다시 시도</span></button>' +
        '</div>';
    } else {
      html += '<div class="result-ko-wrap"><span class="ko-label">한국어</span><p class="result-ko">' + esc(res.ko) + '</p></div>';
      if (res.approx) {
        html += '<p class="result-note"><svg viewBox="0 0 24 24" aria-hidden="true"><use href="#i-info"/></svg><span>발음 표시는 일부 한자에서 정확하지 않을 수 있어요. 일본어 원문을 함께 확인하세요.</span></p>';
      }
      html += '<div class="result-actions">' +
        '<button type="button" class="btn soft sm" data-act="replay-ko"><svg viewBox="0 0 24 24" aria-hidden="true"><use href="#i-volume"/></svg><span>한국어 다시 듣기</span></button>' +
        '<button type="button" class="btn soft sm" data-act="replay-ja"><svg viewBox="0 0 24 24" aria-hidden="true"><use href="#i-volume"/></svg><span>일본어 원문 듣기</span></button>' +
        '</div>';
    }
    html += '</article>';
    liveResultEl.innerHTML = html;
  }

  function renderReplies(replies) {
    if (!liveRepliesEl) return;
    if (!replies || !replies.length) {
      if (repliesHead) repliesHead.hidden = true;
      if (repliesEmpty) repliesEmpty.hidden = false;
      liveRepliesEl.innerHTML = '';
      return;
    }
    if (repliesHead) repliesHead.hidden = false;
    if (repliesEmpty) repliesEmpty.hidden = true;
    var html = '';
    for (var i = 0; i < replies.length; i++) {
      var r = replies[i];
      var rk = kanaDiffers(r.ja, r.kana) ? '<span class="reply-kana">' + esc(r.kana) + '</span>' : '';
      html += '<article class="reply-card">' +
        '<div class="reply-pron">' + esc(r.pron || '') + '</div>' +
        '<div class="reply-ko">' + esc(r.ko) + '</div>' +
        '<div class="reply-ja">' + esc(r.ja) + rk + '</div>' +
        '<div class="reply-actions">' +
          '<button type="button" class="btn soft sm" data-act="reply-play" data-idx="' + i + '"><svg viewBox="0 0 24 24" aria-hidden="true"><use href="#i-volume"/></svg><span>소리 듣기</span></button>' +
          '<button type="button" class="btn primary-ghost sm" data-act="reply-show" data-idx="' + i + '"><svg viewBox="0 0 24 24" aria-hidden="true"><use href="#i-eye"/></svg><span>상대방 보여주기</span></button>' +
        '</div>' +
      '</article>';
    }
    liveRepliesEl.innerHTML = html;
  }

  function speakResult(res) {
    if (!res || res.error || !res.ko) return;
    var mode = state.settings.tts;
    if (mode === 'mute') return;
    var parts = [{ text: res.ko, lang: 'ko-KR' }];
    if (mode === 'ko_reply' && res.replies && res.replies.length) {
      var r = res.replies[0];
      parts.push({ text: '추천 답변. ' + r.ko + '. ' + (r.pron || ''), lang: 'ko-KR' });
    }
    stopAndSpeak(parts);
  }

  function finishLive(res, seq) {
    if (seq !== state.liveReqSeq) return;
    state.current = res;
    renderLiveResult(res);
    if (res.replies && res.replies.length) renderReplies(res.replies);
    if (!res.error) {
      addHistory({
        ja: res.ja, kana: res.kana || '', pron: res.pron || '', ko: res.ko,
        source: res.source, replies: res.replies
      }, 'ja-ko');
    }
    speakResult(res);
    if (jaWant) {
      if (statusState === 'translating') setStatus('listening', '일본어 듣는 중');
    } else {
      setStatus('done', res.error ? '번역 실패' : '번역 완료');
    }
  }

  function processJapanese(rawText, opts) {
    opts = opts || {};
    var text = String(rawText == null ? '' : rawText).replace(/\s+/g, ' ').trim();
    if (!text) {
      if (!opts.silent) showToast('들을 일본어가 비어 있어요');
      return;
    }
    if (text.length > 300) text = text.slice(0, 300);
    var now = Date.now();
    if (!opts.force && lastProc.text === text && now - lastProc.ts < 2000) return;
    lastProc = { text: text, ts: now };

    var seq = ++state.liveReqSeq;
    setStatus('translating', '번역 중');
    var intent = T.matchIntent(text);
    if (intent) {
      var res = {
        ja: text,
        kana: intent.kana,
        pron: T.kanaToHangul(intent.kana),
        ko: intent.ko,
        source: 'builtin',
        replies: intent.replies,
        ts: Date.now(),
        error: false
      };
      finishLive(res, seq);
      return;
    }
    renderLivePending(text);
    renderRepliesLoading();
    T.translateJaToKo(text).then(function (tr) {
      if (seq !== state.liveReqSeq) return;
      var ko = tr.text;
      var reading = T.readJapanese(text);
      var res = {
        ja: text,
        kana: reading.kana,
        pron: reading.pron,
        approx: reading.approx,
        ko: ko,
        source: 'online',
        engine: tr.engine,
        replies: D.fallbackReplies,
        ts: Date.now(),
        error: false
      };
      finishLive(res, seq);
    }).catch(function (err) {
      if (seq !== state.liveReqSeq) return;
      var res = {
        ja: text,
        kana: '',
        pron: '',
        ko: null,
        source: 'offline',
        replies: D.fallbackReplies,
        ts: Date.now(),
        error: true,
        errCode: (err && err.code) || 'ERR'
      };
      finishLive(res, seq);
    });
  }

  /* ==========================================================================
     내 말 번역 처리
     ========================================================================== */
  function renderSayEmpty() {
    if (!sayResultEl) return;
    sayResultEl.innerHTML =
      '<div class="card say-empty">' +
        '<span class="side-empty-ico" aria-hidden="true"><svg viewBox="0 0 24 24"><use href="#i-swap"/></svg></span>' +
        '<b>일본어 문장이 여기에 나와요</b>' +
        '<p>한국어로 말하거나 입력하면 일본어 원문·읽기·<b>한국어 발음</b>을 함께 보여 드려요.</p>' +
      '</div>';
  }

  function renderSayPending(text) {
    if (!sayResultEl) return;
    sayResultEl.innerHTML =
      '<article class="card say-result-card">' +
        '<div class="result-head"><span class="src-chip" data-src="online"><svg viewBox="0 0 24 24" aria-hidden="true"><use href="#i-spark"/></svg>번역 중…</span></div>' +
        '<p class="say-ja" style="color:var(--ink-2);font-size:1.1rem">“' + esc(text) + '”</p>' +
        '<div class="skeleton-line" style="width:70%;height:22px;margin-top:12px"></div>' +
        '<div class="skeleton-line" style="width:90%;height:40px;margin-top:12px;border-radius:14px"></div>' +
      '</article>';
  }

  function renderSayError(text, err, candidate) {
    if (!sayResultEl) return;
    var code = err && err.code;
    var msg = code === 'TIMEOUT'
      ? '번역 서버 응답이 늦어 시간이 초과됐어요. 잠시 후 다시 시도해 주세요.'
      : code === 'QUOTA'
        ? '무료 번역 사용량이 잠시 초과됐어요. 잠시 후 다시 시도해 주세요.'
        : '번역 서버에 연결하지 못했어요. 잠시 후 다시 시도하거나 상황 회화 탭을 이용해 주세요.';
    var html = '<article class="card say-result-card err">' +
        '<div class="result-head"><span class="src-chip" data-src="offline"><svg viewBox="0 0 24 24" aria-hidden="true"><use href="#i-warn"/></svg>번역 실패</span></div>' +
        '<p class="say-ja" style="font-size:1.05rem;font-weight:700;color:var(--ink-2)">“' + esc(text) + '”</p>' +
        '<p class="result-note" style="margin-top:12px"><svg viewBox="0 0 24 24" aria-hidden="true"><use href="#i-warn"/></svg><span>' + esc(msg) + '</span></p>';
    // 오프라인일 때만: 내장 사전의 부분 일치 후보를 참고용으로 보여 준다 (전체 문장 번역이 아님을 명시)
    if (candidate && candidate.entry) {
      var ce = candidate.entry;
      var cpron = ce.pron || T.kanaToHangul(ce.kana || '');
      html += '<div class="say-partial" style="margin-top:14px;padding-top:12px;border-top:1px dashed rgba(255,255,255,.18)">' +
          '<p class="result-note"><svg viewBox="0 0 24 24" aria-hidden="true"><use href="#i-info"/></svg><span>오프라인이라 전체 문장 대신 <b>내장 사전에서 비슷한 문장</b>을 참고용으로 보여 드려요. 말한 문장과 뜻이 다를 수 있어요.</span></p>' +
          '<p class="say-ja" style="margin-top:10px">' + esc(ce.ja) + '</p>' +
          (ce.kana && kanaDiffers(ce.ja, ce.kana) ? '<p class="say-kana">' + esc(ce.kana) + '</p>' : '') +
          '<div class="pron-box"><span class="pron-label">한국어 발음 · 참고</span><p class="say-pron">' + esc(cpron || '—') + '</p></div>' +
          '<p class="say-meaning">비슷한 내장 표현: <b>' + esc(candidate.key || '') + '</b></p>' +
        '</div>';
    }
    html += '<div class="result-actions">' +
          '<button type="button" class="btn soft sm" data-sact="say-retry"><svg viewBox="0 0 24 24" aria-hidden="true"><use href="#i-refresh"/></svg><span>다시 시도</span></button>' +
        '</div>' +
      '</article>';
    sayResultEl.innerHTML = html;
  }

  function renderSayResult(res) {
    if (!sayResultEl) return;
    var html = '<article class="card say-result-card">';
    html += '<div class="result-head">' + srcChipHtml(res.source, res.engine) + '<span class="result-time">' + formatClock(res.ts || Date.now()) + '</span></div>';
    html += '<p class="say-ja">' + esc(res.ja) + '</p>';
    if (res.kana && kanaDiffers(res.ja, res.kana)) html += '<p class="say-kana">' + esc(res.kana) + '</p>';
    html += '<div class="pron-box"><span class="pron-label">한국어 발음</span><p class="say-pron">' + esc(res.pron || '—') + '</p></div>';
    html += '<p class="say-meaning">내가 한 말: <b>' + esc(res.ko) + '</b></p>';
    if (res.approx) {
      html += '<p class="result-note"><svg viewBox="0 0 24 24" aria-hidden="true"><use href="#i-info"/></svg><span>일부 한자는 발음 변환이 정확하지 않을 수 있어요. 일본어 원문을 함께 확인하세요.</span></p>';
    }
    html += '<div class="result-actions">' +
      '<button type="button" class="btn primary sm" data-sact="say-play"><svg viewBox="0 0 24 24" aria-hidden="true"><use href="#i-volume"/></svg><span>일본어로 듣기</span></button>' +
      '<button type="button" class="btn soft sm" data-sact="say-show"><svg viewBox="0 0 24 24" aria-hidden="true"><use href="#i-eye"/></svg><span>전체화면으로 보여주기</span></button>' +
      '<button type="button" class="btn soft sm" data-sact="say-copy"><svg viewBox="0 0 24 24" aria-hidden="true"><use href="#i-copy"/></svg><span>복사</span></button>' +
      '</div>';
    html += '</article>';
    sayResultEl.innerHTML = html;
  }

  function finishSay(seq, res) {
    if (seq !== state.sayReqSeq) return;
    state.sayCurrent = res;
    renderSayResult(res);
    setKoStatus('done', '변환 완료');
    setKoHint(KO_HINT_DEFAULT);
    addHistory({
      ja: res.ja, kana: res.kana || '', pron: res.pron || '', ko: res.ko,
      source: res.source, replies: []
    }, 'ko-ja');
  }

  function translateKorean(rawText, opts) {
    opts = opts || {};
    var text = String(rawText == null ? '' : rawText).replace(/\s+/g, ' ').trim();
    if (!text) {
      showToast('한국어 문장을 입력하거나 말해 주세요');
      return;
    }
    if (text.length > 300) text = text.slice(0, 300);
    var seq = ++state.sayReqSeq;
    setKoStatus('translating', '번역 중');
    var m = T.matchKoToJa(text);
    if (m) {
      var res = {
        ja: m.ja, kana: m.kana, pron: T.kanaToHangul(m.kana),
        ko: text, source: 'builtin', approx: false, ts: Date.now()
      };
      finishSay(seq, res);
      return;
    }
    renderSayPending(text);
    T.translateKoToJa(text).then(function (tr) {
      if (seq !== state.sayReqSeq) return;
      var ja = tr.text;
      var reading = T.readJapanese(ja);
      var res = {
        ja: ja, kana: reading.kana, pron: reading.pron,
        ko: text, source: 'online', engine: tr.engine, approx: reading.approx,
        unmapped: reading.unmapped, ts: Date.now()
      };
      finishSay(seq, res);
    }).catch(function (err) {
      if (seq !== state.sayReqSeq) return;
      var cand = null;
      try { cand = T.matchKoToJaPartial ? T.matchKoToJaPartial(text) : null; } catch (e) { cand = null; }
      renderSayError(text, err, cand);
      setKoStatus('error', '번역 실패');
      setKoHint('번역하지 못했어요. 잠시 후 다시 시도하거나 아래에 입력해 주세요.');
    });
  }

  /* ==========================================================================
     기록
     ========================================================================== */
  function addHistory(result, dir) {
    if (!result || !result.ja || !result.ko) return;
    var last = state.history[0];
    var now = Date.now();
    if (last && last.ja === result.ja && last.ko === result.ko && last.dir === dir && Math.abs(now - last.ts) < 3000) return;
    var firstReply = (result.replies && result.replies[0]) ? result.replies[0] : null;
    var entry = {
      id: 'h' + now + Math.random().toString(36).slice(2, 6),
      ts: now,
      dir: dir || 'ja-ko',
      ja: String(result.ja).slice(0, 400),
      kana: String(result.kana || '').slice(0, 400),
      pron: String(result.pron || '').slice(0, 500),
      ko: String(result.ko).slice(0, 500),
      source: String(result.source || ''),
      reply: firstReply ? { ja: String(firstReply.ja), ko: String(firstReply.ko), pron: String(firstReply.pron || '') } : null
    };
    state.history.unshift(entry);
    if (state.history.length > 100) state.history.length = 100;
    saveHistory();
    renderHistory();
    updateHistoryBadge();
  }

  function updateHistoryBadge() {
    if (!tabHistoryDot) return;
    var show = state.history.length > 0 && state.tab !== 'history';
    tabHistoryDot.hidden = !show;
  }

  function renderHistory() {
    if (!historyListEl) return;
    if (historyClearBtn) historyClearBtn.disabled = state.history.length === 0;
    if (!state.history.length) {
      historyListEl.innerHTML =
        '<div class="card history-empty">' +
          '<span class="side-empty-ico" aria-hidden="true"><svg viewBox="0 0 24 24"><use href="#i-history"/></svg></span>' +
          '<b>아직 기록이 없어요</b>' +
          '<p>실시간 통역이나 내 말 번역을 사용하면 최근 100건까지 여기에 저장돼요.</p>' +
        '</div>';
      return;
    }
    var html = '';
    var lastKey = '';
    for (var i = 0; i < state.history.length; i++) {
      var it = state.history[i];
      var k = dayKey(it.ts);
      if (k !== lastKey) {
        html += '<div class="history-day">' + esc(dayLabel(it.ts)) + '</div>';
        lastKey = k;
      }
      var replyLine = '';
      if (it.reply) {
        replyLine = '<p class="history-reply-line">추천 답변: <b>' + esc(it.reply.pron || '') + '</b> · ' + esc(it.reply.ko || '') + ' <span style="color:var(--muted)">(' + esc(it.reply.ja || '') + ')</span></p>';
      }
      html += '<article class="history-card" data-hid="' + esc(it.id) + '">' +
        '<div class="history-top">' +
          '<span class="history-time">' + formatClock(it.ts) + '</span>' +
          '<span class="dir-chip' + (it.dir === 'ko-ja' ? ' koja' : '') + '">' + (it.dir === 'ko-ja' ? '한→일' : '일→한') + '</span>' +
        '</div>' +
        '<p class="history-ja">' + esc(it.ja) + '</p>' +
        (it.pron ? '<p class="history-pron">[' + esc(it.pron) + ']</p>' : '') +
        '<p class="history-ko">' + esc(it.ko) + '</p>' +
        replyLine +
        '<div class="history-actions">' +
          '<button type="button" class="btn soft sm" data-hact="ja"><svg viewBox="0 0 24 24" aria-hidden="true"><use href="#i-volume"/></svg><span>일본어</span></button>' +
          '<button type="button" class="btn soft sm" data-hact="ko"><svg viewBox="0 0 24 24" aria-hidden="true"><use href="#i-volume"/></svg><span>한국어</span></button>' +
          (it.reply ? '<button type="button" class="btn soft sm" data-hact="reply"><svg viewBox="0 0 24 24" aria-hidden="true"><use href="#i-spark"/></svg><span>추천답변</span></button>' : '') +
          '<button type="button" class="btn soft sm" data-hact="show"><svg viewBox="0 0 24 24" aria-hidden="true"><use href="#i-eye"/></svg><span>크게 보기</span></button>' +
        '</div>' +
      '</article>';
    }
    historyListEl.innerHTML = html;
  }

  function findHistory(id) {
    for (var i = 0; i < state.history.length; i++) if (state.history[i].id === id) return state.history[i];
    return null;
  }

  function clearHistory() {
    state.history = [];
    safeSet(LS_HIS, '[]');
    renderHistory();
    updateHistoryBadge();
    closeConfirm();
    showToast('대화 기록을 모두 지웠어요');
  }

  /* ==========================================================================
     상황 회화
     ========================================================================== */
  function allPhrases() {
    var out = [];
    for (var c = 0; c < D.phraseCategories.length; c++) {
      var cat = D.phraseCategories[c];
      for (var i = 0; i < cat.items.length; i++) {
        out.push({ item: cat.items[i], catId: cat.id, catLabel: cat.label });
      }
    }
    return out;
  }

  function renderCatChips() {
    if (!catChipsEl) return;
    var html = '<button type="button" class="cat-chip" role="tab" data-cat="all">전체</button>';
    for (var c = 0; c < D.phraseCategories.length; c++) {
      var cat = D.phraseCategories[c];
      html += '<button type="button" class="cat-chip" role="tab" data-cat="' + cat.id + '">' + esc(cat.label) + '</button>';
    }
    catChipsEl.innerHTML = html;
    syncCatChips();
  }
  function syncCatChips() {
    if (!catChipsEl) return;
    var activeId = state.search.trim() ? '__search__' : state.category;
    $$('.cat-chip', catChipsEl).forEach(function (b) {
      var on = b.getAttribute('data-cat') === activeId;
      b.classList.toggle('on', on);
      b.setAttribute('aria-selected', String(on));
    });
  }

  function renderPhrases() {
    if (!phraseListEl) return;
    var q = state.search.trim().toLowerCase();
    var flat = allPhrases();
    var view = [];
    if (q) {
      for (var i = 0; i < flat.length; i++) {
        var it = flat[i].item;
        var hay = [it.ja, it.kana, it.pron, it.ko, flat[i].catLabel].join(' ').toLowerCase();
        if (hay.indexOf(q) >= 0) view.push(flat[i]);
      }
    } else if (state.category === 'all') {
      view = flat;
    } else {
      for (var j = 0; j < flat.length; j++) if (flat[j].catId === state.category) view.push(flat[j]);
    }
    state.phraseView = view;
    if (phraseCountEl) {
      if (q) phraseCountEl.textContent = '“' + state.search.trim() + '” 검색 결과 ' + view.length + '개 (전체 카테고리)';
      else {
        var label = '전체';
        for (var c = 0; c < D.phraseCategories.length; c++) if (D.phraseCategories[c].id === state.category) label = D.phraseCategories[c].label;
        phraseCountEl.textContent = label + ' · ' + view.length + '개 표현';
      }
    }
    if (!view.length) {
      phraseListEl.innerHTML = '<div class="card phrase-empty"><b>검색 결과가 없어요</b>다른 낱말로 검색하거나 카테고리를 골라 보세요.</div>';
      return;
    }
    var html = '';
    for (var k = 0; k < view.length; k++) {
      var p = view[k].item;
      var pk = kanaDiffers(p.ja, p.kana) ? '<span class="phrase-kana">' + esc(p.kana) + '</span>' : '';
      html += '<article class="phrase-card">' +
        '<div class="phrase-top"><div class="phrase-main">' +
          '<div class="phrase-pron">' + esc(p.pron || '') + '</div>' +
          '<div class="phrase-ko">' + esc(p.ko) + '</div>' +
          '<div class="phrase-ja">' + esc(p.ja) + pk + '</div>' +
        '</div></div>' +
        '<div class="phrase-actions">' +
          '<button type="button" class="btn soft sm" data-pact="play" data-pidx="' + k + '"><svg viewBox="0 0 24 24" aria-hidden="true"><use href="#i-volume"/></svg><span>일본어 듣기</span></button>' +
          '<button type="button" class="btn primary-ghost sm" data-pact="show" data-pidx="' + k + '"><svg viewBox="0 0 24 24" aria-hidden="true"><use href="#i-eye"/></svg><span>상대방 보여주기</span></button>' +
        '</div>' +
      '</article>';
    }
    phraseListEl.innerHTML = html;
    syncCatChips();
  }

  /* ==========================================================================
     상대방 보여주기 · 모달
     ========================================================================== */
  function updateScrollLock() {
    var any = (sheetEl && !sheetEl.hidden) || (showEl && !showEl.hidden) || (confirmEl && !confirmEl.hidden);
    document.body.classList.toggle('no-scroll', !!any);
  }

  function openShow(payload) {
    if (!showEl || !payload) return;
    showPayload = payload;
    var ja = String(payload.ja || '');
    showJa.textContent = ja;
    showJa.className = 'show-ja' + (ja.length > 34 ? ' xlong' : ja.length > 17 ? ' long' : '');
    if (payload.pron) { showPron.textContent = payload.pron; showPron.hidden = false; } else { showPron.textContent = ''; showPron.hidden = true; }
    if (payload.kana && payload.kana !== ja) { showKana.textContent = payload.kana; showKana.hidden = false; } else { showKana.textContent = ''; showKana.hidden = true; }
    showKo.textContent = payload.ko || '';
    showKana.className = 'show-kana';
    showEl.hidden = false;
    updateScrollLock();
    try { showClose.focus({ preventScroll: true }); } catch (e) { try { showClose.focus(); } catch (e2) {} }
  }
  function closeShow() {
    if (!showEl || showEl.hidden) return;
    showEl.hidden = true;
    showPayload = null;
    updateScrollLock();
  }

  function openSheet() {
    if (!sheetEl) return;
    syncSettingsUI();
    sheetEl.hidden = false;
    updateScrollLock();
    try { settingsClose.focus({ preventScroll: true }); } catch (e) { try { settingsClose.focus(); } catch (e2) {} }
  }
  function closeSheet() {
    if (!sheetEl || sheetEl.hidden) return;
    sheetEl.hidden = true;
    updateScrollLock();
  }

  function openConfirm() {
    if (!confirmEl) return;
    confirmEl.hidden = false;
    updateScrollLock();
    try { confirmCancel.focus({ preventScroll: true }); } catch (e) { try { confirmCancel.focus(); } catch (e2) {} }
  }
  function closeConfirm() {
    if (!confirmEl || confirmEl.hidden) return;
    confirmEl.hidden = true;
    updateScrollLock();
  }

  /* ==========================================================================
     설정 UI
     ========================================================================== */
  function ttsHintText(tts) {
    if (tts === 'ko') return '통역 결과(한국어)만 이어폰으로 읽어 줍니다.';
    if (tts === 'ko_reply') return '통역 결과에 이어 첫 번째 추천 답변의 뜻과 한국어 발음을 읽어 줍니다.';
    return '소리 없이 화면으로만 봅니다. (이어폰 테스트는 무음이어도 동작)';
  }

  function syncSettingsUI() {
    var s = state.settings;
    $$('.seg-btn[data-tts]', ttsSeg).forEach(function (b) {
      b.setAttribute('aria-checked', String(b.getAttribute('data-tts') === s.tts));
    });
    if (ttsHintEl) ttsHintEl.textContent = ttsHintText(s.tts);
    if (rateRange) rateRange.value = String(s.rate);
    if (rateValue) rateValue.textContent = formatRate(s.rate);
    if (setAutoContinue) setAutoContinue.checked = !!s.autoContinue;
    if (autoContinueBox) autoContinueBox.checked = !!s.autoContinue;
    if (setWakeLock) setWakeLock.checked = !!s.wakeLock;
    if (modeBadge) modeBadge.dataset.tts = s.tts;
    if (modeBadgeText) modeBadgeText.textContent = s.tts === 'ko' ? '번역만' : s.tts === 'ko_reply' ? '번역+답변' : '무음';
  }

  function setTtsMode(mode) {
    if (mode !== 'ko' && mode !== 'ko_reply' && mode !== 'mute') return;
    state.settings.tts = mode;
    saveSettings();
    syncSettingsUI();
    showToast(mode === 'ko' ? '이어폰: 번역만 읽어요' : mode === 'ko_reply' ? '이어폰: 번역 + 추천답변을 읽어요' : '이어폰: 무음 모드예요');
  }

  function applyAutoContinue(val) {
    state.settings.autoContinue = !!val;
    saveSettings();
    syncSettingsUI();
    showToast(state.settings.autoContinue ? '자동 이어듣기를 켰어요' : '자동 이어듣기를 껐어요');
  }

  function applyWakeLock(val) {
    if (val && !wakeSupported()) {
      state.settings.wakeLock = false;
      saveSettings();
      syncSettingsUI();
      showToast('이 브라우저에서는 화면 켜짐 유지를 지원하지 않아요 (Safari 지원)');
      return;
    }
    state.settings.wakeLock = !!val;
    saveSettings();
    syncSettingsUI();
    updateWakeLock();
    showToast(val ? '화면 켜짐 유지를 켰어요' : '화면 켜짐 유지를 껐어요');
  }

  /* ==========================================================================
     샘플 버튼
     ========================================================================== */
  function renderSamplesJa() {
    if (!samplesJaEl) return;
    samplesJaEl.innerHTML = D.samplesJa.map(function (s) {
      return '<button type="button" class="sample-chip" data-sample-ja="' + esc(s) + '">' + esc(s) + '</button>';
    }).join('');
  }
  function renderSamplesKo() {
    if (!samplesKoEl) return;
    samplesKoEl.innerHTML = D.samplesKo.map(function (s) {
      return '<button type="button" class="sample-chip ko" data-sample-ko="' + esc(s) + '">' + esc(s) + '</button>';
    }).join('');
  }

  /* ==========================================================================
     탭 전환
     ========================================================================== */
  var TABS = ['live', 'say', 'phrases', 'history'];
  function setTab(name, opts) {
    opts = opts || {};
    if (TABS.indexOf(name) < 0) name = 'live';
    if (state.tab === name && !opts.force) return;
    if (name !== 'live') {
      if (jaWant || jaListening || jaRestartTimer) stopJa(true);
    }
    if (name !== 'say') {
      if (koWant || koListening) stopKo(true);
    }
    state.tab = name;
    $$('.panel').forEach(function (p) {
      var on = p.getAttribute('data-panel') === name;
      p.hidden = !on;
      p.classList.toggle('active', on);
    });
    $$('.tab-item').forEach(function (b) {
      var on = b.getAttribute('data-tab') === name;
      b.classList.toggle('on', on);
      if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    });
    try { history.replaceState(null, '', '#' + name); } catch (e) {}
    updateHistoryBadge();
    if (!opts.noScroll) window.scrollTo(0, 0);
    if (name === 'history') renderHistory();
    if (name === 'phrases') renderPhrases();
  }

  /* ==========================================================================
     이벤트 연결 (모두 1회만)
     ========================================================================== */
  function bindEvents() {
    // 탭
    $$('.tab-item').forEach(function (b) {
      b.addEventListener('click', function () { setTab(b.getAttribute('data-tab')); });
    });

    // 실시간 마이크
    if (micJa) micJa.addEventListener('click', toggleJaMic);
    if (autoContinueBox) autoContinueBox.addEventListener('change', function () { applyAutoContinue(autoContinueBox.checked); });

    // 직접 입력 (일본어)
    if (jaManualForm) jaManualForm.addEventListener('submit', function (ev) {
      ev.preventDefault();
      var v = jaManualInput ? jaManualInput.value : '';
      if (!v.trim()) { showToast('일본어를 입력해 주세요'); return; }
      jaManualInput.value = '';
      processJapanese(v);
    });

    // 실시간 결과 버튼
    if (liveResultEl) liveResultEl.addEventListener('click', function (ev) {
      var btn = ev.target && ev.target.closest ? ev.target.closest('[data-act]') : null;
      if (!btn || !state.current) return;
      var act = btn.getAttribute('data-act');
      var cur = state.current;
      if (act === 'replay-ko') {
        if (cur.ko) { cancelSpeech(); speakKo(cur.ko); }
      } else if (act === 'replay-ja') {
        cancelSpeech(); speakJa(cur.ja);
      } else if (act === 'retry') {
        processJapanese(cur.ja, { force: true });
      }
    });

    // 추천 답변 버튼
    if (liveRepliesEl) liveRepliesEl.addEventListener('click', function (ev) {
      var btn = ev.target && ev.target.closest ? ev.target.closest('[data-act]') : null;
      if (!btn || !state.current || !state.current.replies) return;
      var idx = parseInt(btn.getAttribute('data-idx'), 10);
      var r = state.current.replies[idx];
      if (!r) return;
      var act = btn.getAttribute('data-act');
      if (act === 'reply-play') {
        cancelSpeech();
        speakJa(r.ja);
      } else if (act === 'reply-show') {
        openShow({ ja: r.ja, kana: r.kana, pron: r.pron, ko: r.ko, tag: '이렇게 말해 주세요 (상대에게 보여주기)' });
      }
    });

    // 예시 (일본어)
    if (samplesJaEl) samplesJaEl.addEventListener('click', function (ev) {
      var btn = ev.target && ev.target.closest ? ev.target.closest('[data-sample-ja]') : null;
      if (!btn) return;
      processJapanese(btn.getAttribute('data-sample-ja'));
    });

    // 예시 (한국어)
    if (samplesKoEl) samplesKoEl.addEventListener('click', function (ev) {
      var btn = ev.target && ev.target.closest ? ev.target.closest('[data-sample-ko]') : null;
      if (!btn) return;
      var s = btn.getAttribute('data-sample-ko');
      if (koWant || koListening) stopKo(true);
      if (koInput) koInput.value = s;
      translateKorean(s);
    });

    // 한국어 마이크 · 폼
    if (micKo) micKo.addEventListener('click', toggleKoMic);
    if (koForm) koForm.addEventListener('submit', function (ev) {
      ev.preventDefault();
      // 듣는 중에 '일본어로 바꾸기'를 바로 눌러도 인식 세션을 깔끔히 끝내고 즉시 번역
      submitKorean();
    });
    if (koInput) koInput.addEventListener('keydown', function (ev) {
      if (ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing) {
        ev.preventDefault();
        submitKorean();
      }
    });

    // 내 말 번역 결과 버튼
    if (sayResultEl) sayResultEl.addEventListener('click', function (ev) {
      var btn = ev.target && ev.target.closest ? ev.target.closest('[data-sact]') : null;
      if (!btn) return;
      var act = btn.getAttribute('data-sact');
      if (act === 'say-retry') {
        translateKorean(koInput ? koInput.value : '');
        return;
      }
      var cur = state.sayCurrent;
      if (!cur) return;
      if (act === 'say-play') { cancelSpeech(); speakJa(cur.ja); }
      else if (act === 'say-show') { openShow({ ja: cur.ja, kana: cur.kana, pron: cur.pron, ko: cur.ko, tag: '이렇게 말해 주세요 (상대에게 보여주기)' }); }
      else if (act === 'say-copy') {
        copyText(cur.ja + '\n' + (cur.pron || ''));
      }
    });

    // 상황 회화 검색 · 카테고리
    if (phraseSearch) phraseSearch.addEventListener('input', function () {
      state.search = phraseSearch.value || '';
      if (phraseSearchClear) phraseSearchClear.hidden = !state.search;
      renderPhrases();
      syncCatChips();
    });
    if (phraseSearchClear) phraseSearchClear.addEventListener('click', function () {
      phraseSearch.value = '';
      state.search = '';
      phraseSearchClear.hidden = true;
      renderPhrases();
      syncCatChips();
      try { phraseSearch.focus(); } catch (e) {}
    });
    if (catChipsEl) catChipsEl.addEventListener('click', function (ev) {
      var btn = ev.target && ev.target.closest ? ev.target.closest('[data-cat]') : null;
      if (!btn) return;
      if (state.search.trim()) {
        state.search = '';
        if (phraseSearch) phraseSearch.value = '';
        if (phraseSearchClear) phraseSearchClear.hidden = true;
      }
      state.category = btn.getAttribute('data-cat');
      renderPhrases();
      syncCatChips();
    });
    if (phraseListEl) phraseListEl.addEventListener('click', function (ev) {
      var btn = ev.target && ev.target.closest ? ev.target.closest('[data-pact]') : null;
      if (!btn) return;
      var idx = parseInt(btn.getAttribute('data-pidx'), 10);
      var entry = state.phraseView[idx];
      if (!entry) return;
      var p = entry.item;
      var act = btn.getAttribute('data-pact');
      if (act === 'play') { cancelSpeech(); speakJa(p.ja); }
      else if (act === 'show') { openShow({ ja: p.ja, kana: p.kana, pron: p.pron, ko: p.ko, tag: '이렇게 말해 주세요 (상대에게 보여주기)' }); }
    });

    // 기록
    if (historyListEl) historyListEl.addEventListener('click', function (ev) {
      var btn = ev.target && ev.target.closest ? ev.target.closest('[data-hact]') : null;
      if (!btn) return;
      var card = btn.closest('[data-hid]');
      if (!card) return;
      var it = findHistory(card.getAttribute('data-hid'));
      if (!it) return;
      var act = btn.getAttribute('data-hact');
      if (act === 'ja') { cancelSpeech(); speakJa(it.ja); }
      else if (act === 'ko') { cancelSpeech(); speakKo(it.ko); }
      else if (act === 'reply' && it.reply) { cancelSpeech(); speakJa(it.reply.ja); }
      else if (act === 'show') { openShow({ ja: it.ja, kana: it.kana, pron: it.pron, ko: it.ko, tag: '상대방에게 보여주세요' }); }
    });
    if (historyClearBtn) historyClearBtn.addEventListener('click', function () {
      if (!state.history.length) { showToast('지울 기록이 없어요'); return; }
      openConfirm();
    });

    // 확인 모달
    if (confirmCancel) confirmCancel.addEventListener('click', closeConfirm);
    if (confirmOk) confirmOk.addEventListener('click', clearHistory);
    $$('[data-confirm-cancel]', confirmEl).forEach(function (el) { el.addEventListener('click', closeConfirm); });

    // 설정 시트
    if (btnSettings) btnSettings.addEventListener('click', openSheet);
    if (settingsClose) settingsClose.addEventListener('click', closeSheet);
    $$('[data-close-sheet]', sheetEl).forEach(function (el) { el.addEventListener('click', closeSheet); });
    if (ttsSeg) ttsSeg.addEventListener('click', function (ev) {
      var btn = ev.target && ev.target.closest ? ev.target.closest('.seg-btn[data-tts]') : null;
      if (!btn) return;
      setTtsMode(btn.getAttribute('data-tts'));
    });
    if (rateRange) {
      rateRange.addEventListener('input', function () {
        state.settings.rate = clampRate(rateRange.value);
        if (rateValue) rateValue.textContent = formatRate(state.settings.rate);
        saveSettings();
      });
      rateRange.addEventListener('change', function () {
        state.settings.rate = clampRate(rateRange.value);
        saveSettings();
        syncSettingsUI();
        cancelSpeech();
        stopAndSpeak([{ text: '이 속도로 읽어 드려요.', lang: 'ko-KR', rate: state.settings.rate }]);
      });
    }
    if (setAutoContinue) setAutoContinue.addEventListener('change', function () { applyAutoContinue(setAutoContinue.checked); });
    if (setWakeLock) setWakeLock.addEventListener('change', function () { applyWakeLock(setWakeLock.checked); });
    if (sheetEarphoneTest) sheetEarphoneTest.addEventListener('click', earphoneTest);
    if (btnEarphone) btnEarphone.addEventListener('click', earphoneTest);

    // 상대방 보여주기 모달
    if (showClose) showClose.addEventListener('click', closeShow);
    if (showEl) showEl.addEventListener('click', function (ev) { if (ev.target === showEl) closeShow(); });
    if (showPlay) showPlay.addEventListener('click', function () {
      if (showPayload && showPayload.ja) { cancelSpeech(); speakJa(showPayload.ja); }
    });

    // ESC: 열린 모달을 위에서부터 닫기
    document.addEventListener('keydown', function (ev) {
      if (ev.key !== 'Escape' && ev.key !== 'Esc') return;
      if (confirmEl && !confirmEl.hidden) { closeConfirm(); ev.preventDefault(); return; }
      if (showEl && !showEl.hidden) { closeShow(); ev.preventDefault(); return; }
      if (sheetEl && !sheetEl.hidden) { closeSheet(); ev.preventDefault(); }
    });
  }

  /* ---------- 복사 ---------- */
  function copyText(text) {
    function fallback() {
      try {
        var ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', 'readonly');
        ta.style.position = 'fixed';
        ta.style.top = '-1000px';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        var ok = false;
        try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
        document.body.removeChild(ta);
        showToast(ok ? '복사했어요' : '복사가 안 됐어요. 길게 눌러 복사해 주세요');
      } catch (e) { showToast('복사가 안 됐어요'); }
    }
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(function () { showToast('복사했어요'); }).catch(fallback);
      } else fallback();
    } catch (e) { fallback(); }
  }

  /* ==========================================================================
     초기화
     ========================================================================== */
  function init() {
    // 샘플 · 카테고리 · 초기 렌더
    renderSamplesJa();
    renderSamplesKo();
    renderCatChips();
    renderPhrases();
    renderHistory();
    renderSayEmpty();
    renderReplies(null);
    syncSettingsUI();
    updateHistoryBadge();

    // 마이크 지원 안내
    if (!SR) {
      showMicNotice(typeof window.isSecureContext === 'boolean' && !window.isSecureContext ? 'insecure' : 'unsupported');
    } else if (typeof window.isSecureContext === 'boolean' && !window.isSecureContext) {
      showMicNotice('insecure');
    }

    bindEvents();
    updateWakeLock();

    // 해시로 시작 탭 결정
    var h = '';
    try { h = (location.hash || '').replace(/^#/, ''); } catch (e) { h = ''; }
    if (TABS.indexOf(h) >= 0 && h !== state.tab) setTab(h, { noScroll: true });

    // 디버그/테스트용 읽기 전용 핸들
    try {
      window.__JPT_APP__ = {
        getState: function () {
          return {
            tab: state.tab,
            settings: { tts: state.settings.tts, rate: state.settings.rate, autoContinue: state.settings.autoContinue, wakeLock: state.settings.wakeLock },
            historyCount: state.history.length,
            status: statusState,
            jaWant: jaWant,
            jaListening: jaListening,
            koWant: koWant
          };
        }
      };
    } catch (e) {}
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
