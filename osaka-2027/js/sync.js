/* ==========================================================================
   오사카 2027 — sync.js
   Google Apps Script 웹 앱(또는 호환 JSON 엔드포인트)과 실시간 가족 동기화
   - GET  {url}?action=get          → { ok:true, state }
   - POST {url}  { action:'sync', state } → { ok:true, state }
   - 5초 폴링 + 로컬 변경 시 디바운스 푸시 + 수동 새로고침
   ========================================================================== */
(function (global) {
  'use strict';

  var Store = global.OsakaStore;
  var POLL_MS = 5000;
  var PUSH_DEBOUNCE_MS = 600;

  var status = { mode: 'local', state: 'local', lastSyncAt: 0, lastError: '' };
  var listeners = [];
  var pollTimer = null;
  var pushTimer = null;
  var dirty = false;
  var pending = 0;
  var queue = Promise.resolve();

  function snapshot() {
    return { mode: status.mode, state: status.state, lastSyncAt: status.lastSyncAt, lastError: status.lastError };
  }
  function emit() {
    var snap = snapshot();
    for (var i = 0; i < listeners.length; i++) {
      try { listeners[i](snap); } catch (e) { if (global.console) global.console.error(e); }
    }
  }
  function setStatus(patch) {
    Object.keys(patch).forEach(function (k) { status[k] = patch[k]; });
    emit();
  }
  function onStatus(fn) {
    listeners.push(fn);
    try { fn(snapshot()); } catch (e) {}
  }
  function getStatus() { return snapshot(); }

  function getUrl() {
    try { return (Store.getSyncConfig().url || '').trim(); } catch (e) { return ''; }
  }

  function normalizeUrl(raw) {
    var u = String(raw || '').trim();
    if (!u) throw new Error('주소를 입력해 주세요.');
    if (!/^https?:\/\//i.test(u)) throw new Error('주소는 https:// 로 시작해야 해요.');
    if (!/^https?:\/\/[^\s/]+/i.test(u)) throw new Error('올바른 주소 형식이 아니에요.');
    var parsed;
    try { parsed = new URL(u); } catch (e) { throw new Error('올바른 주소 형식이 아니에요.'); }
    var host = parsed.hostname.toLowerCase();
    var path = parsed.pathname.toLowerCase();
    // 구글 웹 앱 호출 뒤에 돌려받는 리다이렉트 결과 주소(script.googleusercontent.com/macros/echo?...)
    if (host.indexOf('googleusercontent.com') >= 0 || path.indexOf('/macros/echo') >= 0) {
      throw new Error('리다이렉트 결과 주소입니다. 끝이 /exec 로 끝나는 웹 앱 주소를 넣어 주세요.');
    }
    if (host === 'script.google.com' && !/\/exec\/?$/i.test(path)) {
      throw new Error('웹 앱 주소가 아니에요. 끝이 /exec 로 끝나는 웹 앱 주소를 넣어 주세요.');
    }
    return u;
  }

  // 서버에 아직 올릴 내용이 있는지 (기본 체크리스트 시드만 있는 빈 상태는 올리지 않음)
  function hasLocalContent() {
    try {
      var s = Store.getState();
      if (!s) return false;
      if (Number(s.rev) > 0) return true;
      var cols = ['posts', 'comments', 'questions', 'answers', 'checks', 'guide'];
      for (var i = 0; i < cols.length; i++) {
        var col = s[cols[i]] || {};
        var keys = Object.keys(col);
        for (var j = 0; j < keys.length; j++) {
          var it = col[keys[j]];
          if (it && Number(it.updatedAt) > 0) return true;
        }
      }
      var tombstones = s.tombstones || {};
      if (Object.keys(tombstones).length > 0) return true;
      return false;
    } catch (e) {
      return true;
    }
  }

  function friendlyError(err) {
    if (!err) return '알 수 없는 오류';
    if (err.name === 'AbortError') return '응답이 늦어 시간 초과했어요.';
    if (err instanceof TypeError) return '네트워크에 연결할 수 없어요.';
    return err.message || String(err);
  }

  function request(method, url, body, timeoutMs) {
    var ctrl = new AbortController();
    var timer = setTimeout(function () { ctrl.abort(); }, timeoutMs || 12000);
    var opts = { method: method, signal: ctrl.signal, cache: 'no-store', redirect: 'follow' };
    if (body !== null && body !== undefined) {
      opts.headers = { 'Content-Type': 'text/plain;charset=utf-8' };
      opts.body = JSON.stringify(body);
    }
    return fetch(url, opts).then(function (res) {
      clearTimeout(timer);
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return res.text();
    }, function (err) {
      clearTimeout(timer);
      throw new Error(friendlyError(err));
    }).then(function (text) {
      var data;
      try { data = JSON.parse(text); } catch (e) {
        throw new Error('응답을 해석할 수 없어요. 주소와 ‘모든 사용자’ 액세스 설정을 확인해 주세요.');
      }
      if (!data || data.ok !== true) {
        throw new Error((data && data.error) ? String(data.error) : '서버가 오류를 보냈어요.');
      }
      return data;
    });
  }

  function enqueue(task) {
    pending++;
    queue = queue.then(function () { return task(); }).catch(function () {}).then(function () { pending--; });
    return queue;
  }

  /* ---------- pull / push ---------- */
  function pullOnce() {
    var url = getUrl();
    if (!url) return Promise.resolve(false);
    var sep = url.indexOf('?') >= 0 ? '&' : '?';
    return request('GET', url + sep + 'action=get&ts=' + Date.now(), null, 12000).then(function (data) {
      var changed = data.state ? Store.mergeIncoming(data.state) : false;
      setStatus({ state: 'connected', lastSyncAt: Date.now(), lastError: '' });
      return changed;
    }).catch(function (err) {
      setStatus({ state: 'error', lastError: err.message || String(err) });
      throw err;
    });
  }

  function pushOnce() {
    var url = getUrl();
    if (!url) return Promise.resolve();
    dirty = false;
    return request('POST', url, { action: 'sync', state: Store.getState() }, 20000).then(function (data) {
      if (data.state) Store.mergeIncoming(data.state);
      setStatus({ state: 'connected', lastSyncAt: Date.now(), lastError: '' });
    }).catch(function (err) {
      dirty = true;
      setStatus({ state: 'error', lastError: err.message || String(err) });
      throw err;
    });
  }

  function flushPush() {
    if (!getUrl() || !dirty) return;
    if (pending > 0) {
      // 큐가 빌 때까지 잠시 후 재시도
      if (!pushTimer) pushTimer = setTimeout(function () { pushTimer = null; flushPush(); }, 250);
      return;
    }
    enqueue(function () {
      if (!getUrl() || !dirty) return;
      setStatus({ state: 'syncing' });
      return pushOnce().catch(function () {});
    }).then(function () {
      if (dirty && getUrl() && !pushTimer) {
        pushTimer = setTimeout(function () { pushTimer = null; flushPush(); }, 1500);
      }
    });
  }

  function schedulePush() {
    if (!getUrl()) return;
    dirty = true;
    if (pushTimer) clearTimeout(pushTimer);
    pushTimer = setTimeout(function () { pushTimer = null; flushPush(); }, PUSH_DEBOUNCE_MS);
  }

  /* ---------- polling ---------- */
  function tick() {
    if (!getUrl() || (global.document && global.document.hidden)) return;
    if (pending > 0) return;
    if (dirty && !pushTimer) { flushPush(); return; }
    enqueue(function () {
      if (!getUrl() || (global.document && global.document.hidden)) return;
      if (dirty) return pushOnce().catch(function () {});
      return pullOnce().catch(function () {});
    });
  }

  function startPolling() {
    if (pollTimer) return;
    pollTimer = setInterval(tick, POLL_MS);
  }
  function stopPolling() {
    if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
    if (pushTimer) { clearTimeout(pushTimer); pushTimer = null; }
  }

  /* ---------- public API ---------- */
  function connect(rawUrl) {
    var url;
    try { url = normalizeUrl(rawUrl); } catch (e) { return Promise.reject(e); }
    Store.setSyncConfig({ url: url });
    dirty = false;
    setStatus({ mode: 'cloud', state: 'connecting', lastError: '' });
    startPolling();
    return enqueue(function () {
      setStatus({ state: 'connecting' });
      return pullOnce().then(function () {
        if (!hasLocalContent()) {
          // 서버가 비어 있고 올릴 내용도 없으면 불필요하게 덮어쓰지 않고 연결만 맺는다
          setStatus({ state: 'connected', lastSyncAt: Date.now(), lastError: '' });
          return;
        }
        setStatus({ state: 'syncing' });
        return pushOnce();
      });
    }).then(function () {
      if (status.state === 'error') throw new Error(status.lastError || '연결하지 못했어요.');
      setStatus({ state: 'connected', lastSyncAt: Date.now(), lastError: '' });
      return true;
    });
  }

  function disconnect() {
    Store.setSyncConfig({ url: '' });
    stopPolling();
    dirty = false;
    setStatus({ mode: 'local', state: 'local', lastSyncAt: 0, lastError: '' });
  }

  function syncNow() {
    if (!getUrl()) return Promise.resolve(false);
    setStatus({ state: 'syncing', lastError: '' });
    return enqueue(function () {
      return pullOnce().catch(function () { return false; }).then(function () {
        if (status.state === 'error') return;
        if (!hasLocalContent()) return;
        return pushOnce().catch(function () {});
      });
    }).then(function () {
      return status.state === 'connected';
    });
  }

  function pullNow() {
    if (!getUrl()) return Promise.resolve(false);
    return enqueue(function () {
      return pullOnce().then(function () { return true; }, function () { return false; });
    });
  }
  function pushNow() {
    if (!getUrl()) return Promise.resolve(false);
    return enqueue(function () {
      return pushOnce().then(function () { return true; }, function () { return false; });
    });
  }

  /* ---------- boot ---------- */
  var initial = getUrl();
  if (initial) {
    setStatus({ mode: 'cloud', state: 'connecting' });
    startPolling();
    enqueue(function () {
      return pullOnce().catch(function () {}).then(function () {
        if (!getUrl()) return;
        if (status.state === 'error') return; // 연결 실패 → 다음 폴링에서 다시 시도
        if (!hasLocalContent()) return;       // 서버 state:null 을 빈 상태로 덮어쓰지 않음
        setStatus({ state: 'syncing' });
        return pushOnce().catch(function () {});
      });
    });
  }

  Store.on('local-change', function () {
    if (getUrl()) schedulePush();
  });

  if (global.document) {
    global.document.addEventListener('visibilitychange', function () {
      if (!global.document.hidden && getUrl()) tick();
    });
  }
  global.addEventListener('online', function () {
    if (getUrl()) tick();
  });

  global.OsakaSync = {
    POLL_MS: POLL_MS,
    DEFAULT_SYNC_URL: Store.DEFAULT_SYNC_URL,
    onStatus: onStatus,
    getStatus: getStatus,
    isConfigured: function () { return !!getUrl(); },
    connect: connect,
    disconnect: disconnect,
    syncNow: syncNow,
    pullNow: pullNow,
    pushNow: pushNow,
    tick: tick
  };
})(window);
