/**
 * ==========================================================================
 *  오사카 가족여행 2027 — 실시간 동기화 백엔드 (Google Apps Script)
 * ==========================================================================
 *  사용법은 같은 저장소의 SYNC_SETUP.md 를 참고하세요.
 *
 *  - 새 Apps Script 프로젝트에 이 파일 전체를 붙여넣고 저장
 *  - 배포 → 새 배포 → 유형: 웹 앱
 *      · 실행 계정: 나
 *      · 액세스 권한: 모든 사용자
 *  - 생성된 웹 앱 URL(…/exec)을 앱의 [동기화 · 설정]에 붙여넣고 연결하기
 *
 *  엔드포인트
 *    GET  ?action=get   → { ok:true, state }
 *    GET  ?action=ping  → { ok:true, pong:true }
 *    POST { action:'sync', state } → 서버 저장본과 병합 후 { ok:true, state:병합본 }
 *    POST { action:'adminResetGuide', adminKey } → 가이드북 편집본만 기본값으로 초기화
 *    POST { action:'set', state, adminKey } → 서버 저장본을 통째로 교체(선택)
 *
 *  [선택] 관리자 키
 *    앱의 관리자 모드(PIN)는 프런트엔드 편의 잠금입니다. 서버 쪽에서도 직접
 *    'set'/'adminResetGuide' 호출을 막고 싶다면 Apps Script 프로젝트 설정 →
 *    스크립트 속성에 OSAKA_ADMIN_KEY = (아무 긴 문자열) 을 추가하세요.
 *    키를 설정하면 두 action 은 body.adminKey 가 일치할 때만 실행됩니다.
 *    (일반 'sync' 병합은 가족 누구나 쓰는 기능이라 키 없이 동작합니다.)
 *
 *  저장 구조
 *    state 안의 posts / comments / questions / answers / checks / guide 컬렉션을
 *    updatedAt 기준 LWW + 삭제 tombstone 규칙으로 병합합니다.
 *    guide 컬렉션의 'main' 항목이 가이드북 편집본입니다.
 *
 *  저장 위치: Script Properties (JSON 문자열을 8,000자 단위로 잘라 저장)
 *  개인 계정 정보·비밀번호 없이, 이 스크립트를 배포한 사람의 계정 속성에만 저장됩니다.
 * ==========================================================================
 */

var STATE_META_KEY = 'OSAKA_STATE_META';
var STATE_CHUNK_PREFIX = 'OSAKA_STATE_';
var ADMIN_KEY_PROP = 'OSAKA_ADMIN_KEY';
var CHUNK_SIZE = 8000; // Properties 값 9KB 제한보다 여유 있게
var TOMBSTONE_TTL = 60 * 24 * 60 * 60 * 1000; // 60일
var COLLECTIONS = ['posts', 'comments', 'questions', 'answers', 'checks', 'guide'];
var DEFAULT_CHECKS = [
  { id: 'rapit', text: '공항 공유 픽업 예약 (1.16 간사이공항 → 시타딘스)' },
  { id: 'drop', text: '공항 공유 샌딩 예약 (1.20 07:00 캐빈 호텔 출발)' },
  { id: 'kyoto', text: '교토 프라이빗 투어 예약 확정' },
  { id: 'usj', text: '유니버셜 스튜디오 티켓 (청소년팀 6명)' },
  { id: 'hotel', text: '프리미어호텔 74,436엔 결제와 최종 금액 확인' }
];

/* ---------- HTTP ---------- */
function doGet(e) {
  try {
    var action = (e && e.parameter && e.parameter.action) || 'get';
    if (action === 'ping') return jsonOut({ ok: true, pong: true, ts: Date.now() });
    if (action !== 'get') return jsonOut({ ok: false, error: '알 수 없는 action: ' + action });
    return jsonOut({ ok: true, state: readState(), ts: Date.now() });
  } catch (err) {
    return jsonOut({ ok: false, error: String((err && err.message) || err) });
  }
}

function doPost(e) {
  try {
    var raw = (e && e.postData && e.postData.contents) || '';
    var body = {};
    try { body = JSON.parse(raw); } catch (err) { body = {}; }
    if ((!body || !body.action) && e && e.parameter && e.parameter.action) body = { action: e.parameter.action };
    var action = body.action || 'sync';
    if (action !== 'sync' && action !== 'set' && action !== 'adminResetGuide') {
      return jsonOut({ ok: false, error: '알 수 없는 action: ' + action });
    }
    var lock = LockService.getScriptLock();
    lock.waitLock(15000);
    try {
      var adminKey = getAdminKey();
      if ((action === 'set' || action === 'adminResetGuide') && adminKey && String(body.adminKey || '') !== adminKey) {
        return jsonOut({ ok: false, error: '관리자 키(adminKey)가 필요해요.' });
      }
      var stored = readState();
      if (action === 'adminResetGuide') {
        // 가이드북 편집본만 기본값으로 되돌리기 (tombstone로 다른 기기에도 전파)
        var base = normalizeState(stored || emptyState());
        delete base.guide.main;
        base.tombstones['guide:main'] = Date.now();
        base.updatedAt = Date.now();
        base.rev = numOr0(base.rev) + 1;
        writeState(base);
        return jsonOut({ ok: true, state: base, updatedAt: Date.now() });
      }
      var incoming = normalizeState(body.state);
      var merged = (action === 'set' || !stored) ? incoming : mergeStates(stored, incoming);
      writeState(merged);
      return jsonOut({ ok: true, state: merged, updatedAt: Date.now() });
    } finally {
      lock.releaseLock();
    }
  } catch (err) {
    return jsonOut({ ok: false, error: String((err && err.message) || err) });
  }
}

function jsonOut(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function getAdminKey() {
  return PropertiesService.getScriptProperties().getProperty(ADMIN_KEY_PROP) || '';
}

/* ---------- 저장 (청크) ---------- */
function readState() {
  var props = PropertiesService.getScriptProperties();
  var metaRaw = props.getProperty(STATE_META_KEY);
  if (!metaRaw) return null;
  var meta;
  try { meta = JSON.parse(metaRaw); } catch (e) { return null; }
  var chunks = [];
  for (var i = 0; i < meta.chunks; i++) {
    var part = props.getProperty(STATE_CHUNK_PREFIX + i);
    if (part === null) return null;
    chunks.push(part);
  }
  try { return JSON.parse(chunks.join('')); } catch (e2) { return null; }
}

function writeState(state) {
  var props = PropertiesService.getScriptProperties();
  var json = JSON.stringify(state);
  var chunks = [];
  for (var i = 0; i < json.length; i += CHUNK_SIZE) chunks.push(json.slice(i, i + CHUNK_SIZE));
  if (!chunks.length) chunks.push('{}');

  var oldCount = 0;
  var metaRaw = props.getProperty(STATE_META_KEY);
  if (metaRaw) { try { oldCount = JSON.parse(metaRaw).chunks || 0; } catch (e) {} }

  for (var j = 0; j < chunks.length; j++) props.setProperty(STATE_CHUNK_PREFIX + j, chunks[j]);
  props.setProperty(STATE_META_KEY, JSON.stringify({ chunks: chunks.length, length: json.length, updatedAt: Date.now() }));
  for (var k = chunks.length; k < oldCount; k++) props.deleteProperty(STATE_CHUNK_PREFIX + k);
}

/* ---------- 상태 정규화 · 병합 (앱의 js/store.js 와 동일 규칙) ---------- */
function isObj(o) { return !!o && typeof o === 'object' && !Array.isArray(o); }
function numOr0(v) { return (typeof v === 'number' && isFinite(v)) ? v : 0; }

function canon(v) {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return '[' + v.map(canon).join(',') + ']';
  var keys = Object.keys(v).sort();
  return '{' + keys.map(function (k) { return JSON.stringify(k) + ':' + canon(v[k]); }).join(',') + '}';
}

function emptyState() {
  return { v: 2, rev: 0, updatedAt: 0, posts: {}, comments: {}, questions: {}, answers: {}, checks: {}, guide: {}, tombstones: {} };
}

function seedDefaults(s) {
  for (var i = 0; i < DEFAULT_CHECKS.length; i++) {
    var d = DEFAULT_CHECKS[i];
    if (!s.checks[d.id]) {
      s.checks[d.id] = { id: d.id, text: d.text, done: false, custom: false, createdAt: 0, updatedAt: 0 };
    } else {
      s.checks[d.id].custom = false;
      if (!s.checks[d.id].text) s.checks[d.id].text = d.text;
    }
  }
  return s;
}

function normalizeState(input) {
  var out = emptyState();
  if (isObj(input)) {
    out.rev = numOr0(input.rev);
    out.updatedAt = numOr0(input.updatedAt);
    COLLECTIONS.forEach(function (col) {
      var src = isObj(input[col]) ? input[col] : {};
      Object.keys(src).forEach(function (id) {
        var it = src[id];
        if (!isObj(it)) return;
        var copy = JSON.parse(JSON.stringify(it));
        if (typeof copy.updatedAt !== 'number') copy.updatedAt = numOr0(copy.createdAt);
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

function newer(a, b) {
  if (!a) return b || null;
  if (!b) return a;
  var ta = numOr0(a.updatedAt), tb = numOr0(b.updatedAt);
  if (ta !== tb) return ta > tb ? a : b;
  return canon(a) >= canon(b) ? a : b;
}

function mergeStates(aIn, bIn) {
  var a = normalizeState(aIn);
  var b = normalizeState(bIn);
  var out = emptyState();
  out.updatedAt = Math.max(numOr0(a.updatedAt), numOr0(b.updatedAt));
  out.rev = Math.max(numOr0(a.rev), numOr0(b.rev));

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
      if (t > 0 && t >= numOr0(win.updatedAt)) return; // 삭제가 더 최신
      out[col][id] = win;
    });
  });

  var cutoff = Date.now() - TOMBSTONE_TTL;
  Object.keys(allTomb).forEach(function (k) {
    var parts = k.split(':');
    var col = parts[0];
    var id = parts.slice(1).join(':');
    if (out[col] && out[col][id]) return;
    if (allTomb[k] > cutoff) out.tombstones[k] = allTomb[k];
  });

  return seedDefaults(out);
}

/* ---------- 간단 점검용 (편집기에서 실행) ---------- */
function testPing() {
  var res = doGet({ parameter: { action: 'ping' } });
  Logger.log(res.getContent());
}
