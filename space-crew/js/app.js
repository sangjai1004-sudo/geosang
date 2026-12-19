/* 앱 오케스트레이션 — 입장/로비/방장 권한/회의/결과 */
(function (global) {
  'use strict';

  const MD = global.MapData;
  const $ = (id) => document.getElementById(id);

  const SAVE_KEY = 'spacecrew.profile.v1';

  const App = {
    me: { id: null, name: '', color: 'red', hat: 'none' },
    room: '',
    hostId: '',
    isHost: false,
    net: null,
    presences: new Map(),
    gs: null,
    clockOffset: 0,
    settings: { impostors: 1, killCd: 25, speed: 1 },
    impManual: false,
    lastLob: 0,
    lastGsePublish: 0,
    screen: 'entry',
    startedAtShown: 0,
    previewAngle: 0,
    pendingRoom: null,
    autoJoined: false,
    ready: false,
    _cards: null,
    botIds: [],
    soloOffline: false,
    roleRng: null,
    lastImpIds: [],
    spectateWait: false,

    /* ---------------- 시작 ---------------- */
    init() {
      this.me.id = 'p' + Math.random().toString(36).slice(2, 8);
      const saved = this.loadProfile();
      if (saved) {
        this.me.name = saved.name || '';
        this.me.color = saved.color || 'red';
        this.me.hat = saved.hat || 'none';
      }
      const q = new URLSearchParams(location.search);
      this.pendingRoom = (q.get('room') || '').replace(/\D/g, '').slice(0, 4) || null;

      this.buildEntry();
      this.startStars();
      Game.init($('cv'));
      this.bindGameButtons();
      this.bindMeeting();
      this.bindResult();
      this.tickHostLoop();
      this.startBotLoop();

      if (this.pendingRoom) {
        $('invite-card').classList.remove('hidden');
        $('invite-code').textContent = this.pendingRoom;
        $('btn-create').textContent = '새 방 만들기';
        $('btn-join').textContent = '다른 방 코드로 들어가기';
        $('btn-join-go') && ($('btn-join-go').textContent = '입장');
      }
      if (this.pendingRoom && this.me.name) {
        // 원터치: 저장된 이름이 있으면 링크 열자마자 입장
        this.autoJoined = true;
        this.joinRoom(this.pendingRoom);
      }
      global.addEventListener('beforeunload', () => this.leave(true));
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible' && this.net && this.gs) this.sendPos(Game.me.x, Game.me.y, Game.me.dir, 0);
      });
    },

    loadProfile() {
      try { return JSON.parse(localStorage.getItem(SAVE_KEY) || 'null'); } catch (e) { return null; }
    },
    saveProfile() {
      try { localStorage.setItem(SAVE_KEY, JSON.stringify({ name: this.me.name, color: this.me.color, hat: this.me.hat })); } catch (e) {}
    },

    /* ---------------- 별 배경 ---------------- */
    startStars() {
      const cv = $('starfield');
      const ctx = cv.getContext('2d');
      let stars = [];
      const resize = () => {
        cv.width = innerWidth * Math.min(2, devicePixelRatio || 1);
        cv.height = innerHeight * Math.min(2, devicePixelRatio || 1);
        cv.style.width = innerWidth + 'px';
        cv.style.height = innerHeight + 'px';
        const dpr = Math.min(2, devicePixelRatio || 1);
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        stars = Array.from({ length: 90 }, () => ({
          x: Math.random() * innerWidth, y: Math.random() * innerHeight,
          r: Math.random() * 1.6 + 0.4, p: Math.random() * 6.28, s: 0.4 + Math.random()
        }));
      };
      resize();
      addEventListener('resize', resize);
      const draw = (t) => {
        ctx.clearRect(0, 0, innerWidth, innerHeight);
        stars.forEach((s) => {
          const a = 0.25 + 0.6 * (0.5 + 0.5 * Math.sin(t / 900 * s.s + s.p));
          ctx.fillStyle = `rgba(200,220,255,${a})`;
          ctx.beginPath(); ctx.arc(s.x, s.y, s.r, 0, 7); ctx.fill();
        });
        requestAnimationFrame(draw);
      };
      requestAnimationFrame(draw);
    },

    /* ---------------- 입장 화면 ---------------- */
    buildEntry() {
      const chips = $('name-chips');
      ['용성', '용준', '하영', '아빠', '엄마'].forEach((n) => {
        const b = document.createElement('button');
        b.className = 'chip' + (this.me.name === n ? ' on' : '');
        b.textContent = n;
        b.onclick = () => {
          this.me.name = n;
          $('name-input').value = n;
          Sfx.tap();
          [...chips.children].forEach((c) => c.classList.toggle('on', c.textContent === n));
        };
        chips.appendChild(b);
      });
      const inp = $('name-input');
      inp.value = this.me.name || '';
      inp.oninput = () => {
        this.me.name = inp.value.trim().slice(0, 8);
        [...chips.children].forEach((c) => c.classList.toggle('on', c.textContent === this.me.name));
      };

      const row = $('color-row');
      Crew3D.COLORS.forEach((c) => {
        const d = document.createElement('button');
        d.className = 'swatch' + (c.key === this.me.color ? ' on' : '');
        d.style.background = `linear-gradient(160deg,${c.light},${c.body} 45%,${c.dark})`;
        d.title = c.name;
        d.dataset.k = c.key;
        d.onclick = () => {
          this.me.color = c.key;
          $('color-name').textContent = c.name;
          [...row.children].forEach((x) => x.classList.toggle('on', x === d));
          Sfx.tap();
        };
        row.appendChild(d);
      });
      $('color-name').textContent = Crew3D.colorByKey(this.me.color).name;

      const hats = $('hat-row');
      Crew3D.HATS.forEach((h) => {
        const b = document.createElement('button');
        b.className = 'chip hat' + (h.key === this.me.hat ? ' on' : '');
        b.textContent = h.emoji;
        b.title = h.name;
        b.onclick = () => {
          this.me.hat = h.key;
          $('hat-name').textContent = h.name;
          [...hats.children].forEach((x) => x.classList.toggle('on', x === b));
          Sfx.tap();
          Crew3D.preload(this.me.color, this.me.hat);
        };
        hats.appendChild(b);
      });
      $('hat-name').textContent = Crew3D.hatByKey(this.me.hat).name;

      $('btn-create').onclick = () => {
        if (!this.requireName()) return;
        this.createRoom();
      };
      $('btn-join').onclick = () => {
        const p = $('join-panel');
        p.classList.toggle('hidden');
        if (!p.classList.contains('hidden')) $('code-input').focus();
        if (this.pendingRoom) $('code-input').value = this.pendingRoom;
      };
      $('btn-join-go').onclick = () => {
        if (!this.requireName()) return;
        const code = ($('code-input').value || '').replace(/\D/g, '');
        if (code.length !== 4) { this.toast('4자리 코드를 넣어 주세요'); return; }
        this.joinRoom(code);
      };
      $('code-input').oninput = (e) => {
        e.target.value = e.target.value.replace(/\D/g, '').slice(0, 4);
        if (e.target.value.length === 4) setTimeout(() => $('btn-join-go').click(), 120);
      };
      $('code-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('btn-join-go').click(); });
      $('name-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('btn-create').click(); });

      this.startPreview();
    },

    requireName() {
      if (!this.me.name) {
        this.toast('이름을 먼저 적어 주세요');
        $('name-input').focus();
        return false;
      }
      this.saveProfile();
      return true;
    },

    startPreview() {
      const cv = $('preview-cv');
      const ctx = cv.getContext('2d');
      const dpr = Math.min(2, devicePixelRatio || 1);
      cv.width = 200 * dpr; cv.height = 240 * dpr;
      cv.style.width = '200px'; cv.style.height = '240px';
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      let last = 0;
      const tick = (t) => {
        if (t - last > 90) {
          last = t;
          this.previewAngle = (this.previewAngle + 0.28) % (Math.PI * 2);
          ctx.clearRect(0, 0, 200, 240);
          ctx.save();
          ctx.translate(100, 222);
          const bob = Math.sin(t / 520) * 3;
          Crew3D.draw(ctx, this.me.color, this.me.hat, 'idle', this.previewAngle, 0, -bob, 1.55, 2);
          ctx.restore();
        }
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    },

    /* ---------------- 연결 & 방 ---------------- */
    async createRoom() {
      this.entryNotice('');
      const code = String(Math.floor(1000 + Math.random() * 9000));
      this.room = code;
      this.hostId = this.me.id;
      this.isHost = true;
      this.showConnect('방을 만드는 중…', '우주 기지와 통신을 맞추고 있어요');
      this.showSoloOption(true);
      try {
        await this.connect();
        if (this.soloOffline) { if (this.net) { try { this.net.end(); } catch (e) {} this.net = null; } return; }
        this.showSoloOption(false);
        this.registerPresence();
        this.saveProfile();
        this.enterLobby();
        this.pushLobby(true);
        history.replaceState(null, '', '?room=' + code);
        Sfx.join();
      } catch (e) {
        if (this.soloOffline) { this.enterLobby(); this.toast('AI 크루와 혼자 플레이해요'); return; }
        this.showConnectError(e);
      }
    },

    // 통신이 느리거나 막혀도 혼자서는 바로 시작할 수 있게
    showSoloOption(on) {
      const b = $('btn-solo');
      if (!b) return;
      b.classList.toggle('hidden', !on);
      b.onclick = () => {
        if (this.soloOffline) return;
        this.soloOffline = true;
        this.hideConnect();
        if (this.net) { try { this.net.end(); } catch (e) {} this.net = null; }
        this.registerPresence();
        this.enterLobby();
        this.pushLobby(true);
        this.toast('통신 없이 AI 크루와 바로 시작할 수 있어요');
        Sfx.join();
      };
    },

    async joinRoom(code) {
      this.entryNotice('');
      this.room = code;
      this.showConnect(`${code}번 방으로 들어가는 중…`, '잠시만 기다려 주세요');
      try {
        await this.connect();
        this.registerPresence();
        this.saveProfile();
        this.enterLobby();
        Sfx.join();
        setTimeout(() => {
          if (!this.isHost && !this.lastLob) {
            // 아무도 없으면 내가 방장
            this.claimHost();
          }
        }, 2600);
      } catch (e) {
        this.showConnectError(e);
      }
    },

    async connect() {
      if (this.net) { this.net.end(); this.net = null; }
      const net = new Net(this.room);
      net.onStatus((s, extra) => {
        if (s === 'connected') {
          this.hideConnect();
          if (this.room && this.screen !== 'entry') {
            this.sendPresence({ lobby: 1 });
            if (this.isHost) this.pushLobby(true);
            this.toast('연결이 복구됐어요');
          }
        }
        if (s === 'reconnecting' || s === 'offline') {
          this.toast('연결이 불안정해요… 다시 연결 중');
        }
      });
      net.on('pres/+', (d, topic) => this.onPresence(d, topic));
      net.on('lob', (d) => this.onLobby(d));
      net.on('g', (d) => { if (this.isHost) return; this.onGame(d); });   // 방장은 자기 상태를 직접 반영
      net.on('ev', (d) => this.onEvent(d));
      net.on('p/+', (d) => { if (d && d.id) Game.onRemote(d); });
      this.net = net;
      await net.connect();
      this.connected = true;
      return net;
    },

    registerPresence() {
      this.presences.set(this.me.id, {
        id: this.me.id, name: this.me.name, color: this.me.color, hat: this.me.hat,
        ts: Date.now(), first: performance.now(), last: performance.now()
      });
      this.sendPresence({ lobby: 1 });
    },

    sendPos(x, y, dir, moving, id) {
      if (!this.net) return;
      const pid = id || this.me.id;
      this.net.publish('p/' + pid, { id: pid, x: Math.round(x), y: Math.round(y), dir: dir, moving: moving ? 1 : 0, ts: Date.now() }, { qos: 0 });
    },

    /* ---------------- AI 크루 (1~2인 플레이) ---------------- */
    startBotLoop() {
      let last = performance.now();
      const tick = (t) => {
        const dt = Math.min(0.05, Math.max(0, (t - last) / 1000));
        last = t;
        const gs = this.gs;
        if (this.isHost && gs && this.botIds.length && (gs.phase === 'play' || gs.phase === 'meeting')) {
          const res = BotEngine.update(gs, Date.now(), dt, this.botApi());
          if (res.changed || this._botChat) {
            this._botChat = false;
            this.publishGame(gs, true);
            res.events.forEach((ev) => {
              if (ev.type === 'report') this.toast(ev.emergency ? `${ev.by}이(가) 긴급 회의를 소집했어요` : `${ev.by}이(가) 시체를 신고했어요!`);
              else if (ev.type === 'sabotage') this.toast(`${ev.by}이(가) 조명을 방해했어요!`);
            });
          }
        }
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    },

    botApi() {
      return {
        posOf: (id) => this.actorPos(id),
        publishPos: (id, x, y, d, mv) => this.sendPos(x, y, d, mv, id),
        onLocalPos: (id, x, y, d, mv) => Game.onRemote({ id, x, y, dir: d, moving: !!mv }),
        chat: (p, text) => this.botChat(p, text)
      };
    },

    actorPos(id) {
      if (id === this.me.id) return { x: Game.me.x, y: Game.me.y };
      const r = Game.remotes.get(id);
      if (r) return { x: r.x, y: r.y };
      const p = this.gs && this.gs.players[id];
      return p ? { x: p.x, y: p.y } : null;
    },

    botChat(p, text) {
      const gs = this.gs;
      if (!gs || !gs.meeting) return;
      gs.meeting.chat.push({ by: p.id, name: p.name, text: text, t: Date.now() });
      if (gs.meeting.chat.length > 40) gs.meeting.chat.shift();
      this._botChat = true;
      this.renderMeeting(gs);
    },

    sendPresence(extra) {
      if (!this.net) return;
      const prev = this.presences.get(this.me.id);
      const p = Object.assign({
        id: this.me.id, name: this.me.name, color: this.me.color, hat: this.me.hat,
        // 입장 시각(ts)은 바뀌지 않게 유지 — 색 변경·하트비트가 순서를 바꾸면 안 된다
        ts: (prev && prev.ts) || Date.now(), hb: Date.now(), lobby: 1, ready: this.ready ? 1 : 0
      }, extra || {});
      // 내 화면의 명단도 바로 갱신
      this.presences.set(this.me.id, Object.assign({
        first: prev ? prev.first : performance.now(), last: performance.now()
      }, p));
      this.net.publish('pres/' + this.me.id, p, { qos: 1, retain: true });
    },

    onPresence(d, topic) {
      // 나간 크루(빈 프레즌스)는 기다리지 않고 바로 명단에서 빼기
      if (!d || !d.id) {
        const id = String(topic || '').slice('pres/'.length);
        if (id && id !== this.me.id && this.presences.has(id)) {
          this.presences.delete(id);
          if (this.isHost) this.pushLobby(true);
          if (this.screen === 'lobby') this.renderLobby();
        }
        return;
      }
      if (d.id === this.me.id) return;
      // 예전에 앱을 그냥 닫아 브로커에 남은 유령 프레즌스(오래된 하트비트)는 무시한다
      if (typeof d.hb === 'number' && Date.now() - d.hb > 15000) return;
      const now = performance.now();
      const prev = this.presences.get(d.id);
      this.presences.set(d.id, Object.assign({}, d, {
        first: prev ? prev.first : now, last: now
      }));
      if (this.isHost) this.pushLobby();
      if (this.screen === 'lobby') this.renderLobby();
    },

    /* ---------------- 로비 ---------------- */
    enterLobby() {
      this.enterAt = Date.now();
      this.showScreen('lobby');
      $('room-code').textContent = this.room;
      $('invite-line').textContent = this.inviteUrl();
      this.renderLobby();
    },

    roster() {
      // 입장 시각(ts) 기준 — 기기 간에도 같은 순서가 나오도록 id를 2차 기준으로 쓴다
      const nowMs = Date.now();
      const list = [...this.presences.values()]
        .filter((p) => !p.lobby || p.lobby !== 2)
        .filter((p) => p.id === this.me.id || typeof p.hb !== 'number' || nowMs - p.hb <= 15000)
        .sort((a, b) => ((a.ts || a.first) - (b.ts || b.first)) || String(a.id).localeCompare(String(b.id)))
        .map((p) => ({ id: p.id, name: p.name || '크루', color: p.color || 'red', hat: p.hat || 'none', ready: !!p.ready, ts: p.ts || 0, hb: p.hb || 0 }));
      if (!this.isHost) return list;
      // 방장이 색을 최종 배정 — 먼저 들어온 크루가 고른 색을 지키고, 겹치면 빈 색으로 바꿔 준다
      const used = new Set();
      this.colorFix = this.colorFix || {};
      return list.map((p) => {
        let c = p.color;
        if (used.has(c)) {
          const fixed = this.colorFix[p.id];
          c = (fixed && !used.has(fixed)) ? fixed : (Crew3D.COLORS.map((x) => x.key).find((k) => !used.has(k)) || c);
          this.colorFix[p.id] = c;
        }
        used.add(c);
        return Object.assign({}, p, { color: c });
      });
    },

    // 6명 이상이면 2명 임포스터를 추천(방장이 직접 고르기 전까지 자동), 3~5명은 1명 고정
    autoImpostors() {
      const n = this.roster().length;
      if (n < 6) {
        this.impManual = false;
        if (+this.settings.impostors !== 1) this.settings.impostors = 1;
      } else if (!this.impManual && +this.settings.impostors !== 2) {
        this.settings.impostors = 2;
      }
      const cap = Rules.maxImpostors(n);
      this.settings.impostors = Math.max(1, Math.min(+this.settings.impostors || 1, cap));
    },

    pushLobby(force) {
      if (!this.isHost || !this.net) return;
      const now = performance.now();
      if (!force && now - this.lastLob < 400) return;
      this.lastLob = now;
      this.autoImpostors();
      const all = this.roster();
      const players = all.slice(0, Rules.MAX_PLAYERS);
      this.net.publish('lob', {
        hostId: this.me.id,
        settings: this.settings,
        players,
        full: all.length >= Rules.MAX_PLAYERS,
        impManual: !!this.impManual,
        colorFix: this.colorFix || {},
        ts: Date.now()
      }, { qos: 1, retain: true });
    },

    roomFull() {
      if (this.fullNoticed) return;
      this.fullNoticed = true;
      this.toast('방이 가득 찼어요 (최대 10명)');
      setTimeout(() => {
        this.fullNoticed = false;
        this.leave();
        this.entryNotice(`방이 가득 찼어요 (최대 ${Rules.MAX_PLAYERS}명). 새 방을 만들거나 다른 방 코드로 들어가 주세요`);
      }, 1800);
    },

    entryNotice(text) {
      const el = $('entry-notice');
      if (!el) return;
      el.textContent = text;
      el.classList.toggle('hidden', !text);
    },

    onLobby(d) {
      if (!d) return;
      if (!this.isHost && d.full && d.players && this.room && !d.players.some((p) => p.id === this.me.id)
          && this.screen === 'lobby' && Date.now() - (this.enterAt || 0) > 2500) {
        this.roomFull();
        return;
      }
      if (d.players) {
        d.players.forEach((p) => {
          if (p.id === this.me.id) return;
          const prev = this.presences.get(p.id);
          this.presences.set(p.id, Object.assign({}, p, {
            ts: p.ts || (prev && prev.ts),
            first: prev ? prev.first : performance.now(),
            last: prev ? prev.last : performance.now() - 4000
          }));
        });
        // 사라진 사람 정리
        const ids = new Set(d.players.map((p) => p.id));
        [...this.presences.keys()].forEach((id) => { if (!ids.has(id) && id !== this.me.id) this.presences.delete(id); });
      }
      if (d.hostId && d.hostId !== this.hostId) {
        this.hostId = d.hostId;
        this.isHost = d.hostId === this.me.id;
      }
      if (d.settings) this.settings = Object.assign(this.settings, d.settings);
      if (typeof d.impManual === 'boolean') this.impManual = d.impManual;
      // 방장이 배정한 내 색이 있으면 그대로 따른다
      const fixed = d.colorFix && d.colorFix[this.me.id];
      if (fixed && fixed !== this.me.color) {
        this.me.color = fixed;
        const mine = this.presences.get(this.me.id);
        if (mine) mine.color = fixed;
        this.saveProfile();
        this.syncEntryColor();
      }
      this.lastLob = performance.now();
      if (this.screen === 'lobby') this.renderLobby();
    },

    claimHost() {
      if (this.isHost) return;
      this.isHost = true;
      this.hostId = this.me.id;
      this.pushLobby(true);
      this.renderLobby();
      // 진행 중인 판에 AI 크루가 있으면 이어서 움직이게 한다
      if (this.gs) {
        const bots = Object.values(this.gs.players).filter((p) => p.bot).map((p) => p.id);
        if (bots.length) { this.botIds = bots; BotEngine.register(bots); }
      }
      this.toast('내가 방장이 되었어요 👑');
    },

    syncEntryColor() {
      const c = Crew3D.colorByKey(this.me.color);
      const nm = $('color-name');
      if (nm) nm.textContent = c.name;
      const row = $('color-row');
      if (row) [...row.children].forEach((x) => x.classList.toggle('on', x.dataset.k === this.me.color));
    },

    renderLobby() {
      const wrap = $('lobby-players');
      if (!wrap) return;
      const list = this.roster().slice(0, Rules.MAX_PLAYERS);
      const dense = list.length >= 7;
      wrap.classList.toggle('dense', dense);
      const maxSlots = list.length < 4 ? 4 : Math.min(Rules.MAX_PLAYERS, list.length + (list.length % 2));

      // 카드 DOM 은 사람마다 하나만 만들어 두고 값만 갱신한다.
      // (매번 새로 그리면 등장 애니메이션이 계속 처음부터 시작돼 목록이 비어 보였다)
      if (!this._cards) this._cards = new Map();
      const seen = new Set();
      list.forEach((p) => {
        seen.add(p.id);
        let card = this._cards.get(p.id);
        if (!card) {
          card = document.createElement('div');
          card.className = 'pcard just';
          card.innerHTML = '<div class="crown hidden">👑</div><canvas></canvas>'
            + '<div class="pmeta"><div class="pname"></div><div class="ptag"></div></div>'
            + '<div class="pready hidden">준비</div>';
          const cv = card.querySelector('canvas');
          cv.width = 92; cv.height = 116;
          this._cards.set(p.id, card);
          setTimeout(() => card && card.classList.remove('just'), 340);
        }
        // 아바타는 색·모자가 바뀔 때만 다시 그린다
        const sig = p.color + '|' + p.hat;
        if (card.dataset.sig !== sig) {
          card.dataset.sig = sig;
          const cv = card.querySelector('canvas');
          const c2 = cv.getContext('2d');
          c2.setTransform(2, 0, 0, 2, 0, 0);
          c2.clearRect(0, 0, 46, 58);
          Crew3D.draw(c2, p.color, p.hat, 'idle', 0, 23, 54, 0.44);
        }
        const nm = card.querySelector('.pname');
        if (nm.textContent !== (p.name || '크루')) nm.textContent = p.name || '크루';
        const tag = card.querySelector('.ptag');
        const tagText = p.id === this.me.id ? '나' : (p.id === this.hostId ? '방장' : '승무원');
        if (tag.textContent !== tagText) tag.textContent = tagText;
        card.querySelector('.crown').classList.toggle('hidden', p.id !== this.hostId);
        const ready = card.querySelector('.pready');
        const showReady = !!p.ready && p.id !== this.hostId;
        ready.classList.toggle('hidden', !showReady);
        card.classList.toggle('me', p.id === this.me.id);
        wrap.appendChild(card);   // 순서 맞추기(기존 노드는 이동만)
      });
      [...this._cards.keys()].forEach((id) => {
        if (!seen.has(id)) {
          const c = this._cards.get(id);
          if (c) c.remove();
          this._cards.delete(id);
        }
      });
      // AI 크루 자리 표시 (1~2인일 때 실제로 투입될 크루)
      wrap.querySelectorAll('.pcard.ai').forEach((e) => e.remove());
      const fillN = Rules.botFill(list.length);
      if (fillN) {
        BotEngine.makeBots(list, fillN).forEach((b) => {
          const e = document.createElement('div');
          e.className = 'pcard ai';
          e.innerHTML = '<canvas></canvas><div class="pmeta"><div class="pname"></div><div class="ptag">AI 크루 · 자동 투입</div></div>';
          e.querySelector('.pname').textContent = b.name;
          const cv = e.querySelector('canvas');
          cv.width = 92; cv.height = 116;
          const c2 = cv.getContext('2d');
          c2.setTransform(2, 0, 0, 2, 0, 0);
          c2.clearRect(0, 0, 46, 58);
          Crew3D.draw(c2, b.color, b.hat, 'idle', 0, 23, 54, 0.44);
          wrap.appendChild(e);
        });
      }
      // 빈 자리 표시
      const slots = fillN ? list.length + fillN : maxSlots;
      wrap.querySelectorAll('.pcard.empty').forEach((e) => e.remove());
      for (let i = list.length + fillN; i < slots; i++) {
        const e = document.createElement('div');
        e.className = 'pcard empty';
        e.textContent = '기다리는 중…';
        wrap.appendChild(e);
      }

      const fill = Rules.botFill(list.length);
      $('lobby-count').innerHTML = `${list.length} / ${Rules.MAX_PLAYERS}` + (fill ? `<i class="ai-badge">+AI ${fill}</i>` : '');
      $('host-settings').classList.toggle('hidden', !this.isHost);
      $('btn-start').classList.toggle('hidden', !this.isHost);
      $('wait-msg').classList.toggle('hidden', this.isHost);
      const readyBtn = $('btn-ready');
      if (readyBtn) {
        readyBtn.classList.toggle('on', !!this.ready);
        readyBtn.textContent = this.ready ? '준비 완료 ✓' : '준비!';
      }

      const others = list.filter((p) => p.id !== this.hostId);
      const allReady = others.length > 0 && others.every((p) => p.ready);
      $('lobby-hint').textContent = (this.spectateWait && !this.isHost)
        ? '게임이 진행 중이에요 · 이번 판이 끝나면 다음 판부터 함께해요'
        : (fill
          ? `혼자서도 바로 시작할 수 있어요 · 부족한 ${fill}명은 AI 크루가 채워 줘요`
          : (allReady ? `모두 준비 완료! 방장이 시작하세요 🚀`
            : (list.length >= Rules.MAX_PLAYERS ? '최대 10명이 모두 모였어요!' : `준비되면 방장이 시작하세요! (1~${Rules.MAX_PLAYERS}명)`)));
      $('btn-start').disabled = list.length < Rules.MIN_PLAYERS;
      $('btn-start').textContent = '게임 시작';
      // 설정 세그먼트 반영
      const segImp = $('seg-impostor');
      [...segImp.children].forEach((b) => b.classList.toggle('on', +b.dataset.v === +this.settings.impostors));
      [...$('seg-kill').children].forEach((b) => b.classList.toggle('on', +b.dataset.v === this.settings.killCd));
      [...$('seg-speed').children].forEach((b) => b.classList.toggle('on', +b.dataset.v === +this.settings.speed));
      const canTwo = Rules.maxImpostors(list.length) >= 2;
      segImp.children[1].disabled = !canTwo;
      segImp.children[1].style.opacity = canTwo ? 1 : 0.45;
      segImp.children[1].classList.toggle('rec', canTwo && !this.impManual);
    },

    /* ---------------- 게임 시작 ---------------- */
    // 직전 판 임포스터는 다음 판 추첨에서 한 번 쉬게 한다(연속 임포스터 반복 편향 방지).
    // 사람·게스트·AI 모두 똑같은 규칙을 적용하고, 한 판은 전원 같은 후보 풀에서 균등 추첨한다.
    startGame() {
      if (!this.isHost) return;
      const humans = this.roster().slice(0, Rules.MAX_PLAYERS);
      if (!humans.length) { this.toast('먼저 방에 들어와 주세요'); return; }
      const now = Date.now();
      this.ready = false;
      this.sendPresence({ lobby: 1, ready: 0 });
      // 사람이 1~2명이면 AI 크루로 4명을 채운다 (3명 이상이면 사람끼리만 플레이)
      const fill = Rules.botFill(humans.length);
      const bots = fill ? BotEngine.makeBots(humans, fill) : [];
      this.botIds = bots.map((b) => b.id);
      BotEngine.register(this.botIds);
      const players = humans.concat(bots);
      const avoid = (this.gs && this.gs.impIds) || this.lastImpIds || [];
      const gs = Rules.newGame(players, Object.assign({}, this.settings, { round: (this.gs && this.gs.round ? this.gs.round + 1 : 1) }), now, this.roleRng || Rules.makeRng(), avoid);
      gs.hostId = this.me.id;
      gs.phase = 'play';
      this.lastImpIds = (gs.impIds || []).slice();
      this.publishGame(gs, true);
      this.onGame(gs);
      if (bots.length) this.toast(`AI 크루 ${bots.length}명과 함께 시작!`);
      Sfx.start();
    },

    publishGame(gs, force) {
      if (!this.net) {
        // 혼자(오프라인) 플레이: 방장이 곧 서버이므로 로컬에 바로 반영
        if (this.isHost && this.gs === gs) this.onGame(JSON.parse(JSON.stringify(gs)));
        return;
      }
      const now = performance.now();
      if (!force && now - this.lastGsePublish < 60) { this.pendingPublish = gs; return; }
      this.lastGsePublish = now;
      gs.now = Date.now();
      this.pubSeq = (this.pubSeq || 0) + 1;
      gs.seq = this.pubSeq;
      this.net.publish('g', gs, { qos: 1, retain: true });
      // 방장도 게스트와 같은 경로로 상태를 반영해야 위상 변화(회의/추방/종료)를 감지한다
      if (this.isHost && this.gs === gs) {
        try { this.onGame(JSON.parse(JSON.stringify(gs))); } catch (e) { console.error(e); }
      }
      if (this.pendingPublish) { const p = this.pendingPublish; this.pendingPublish = null; setTimeout(() => this.publishGame(p, true), 70); }
    },

    onGame(gs) {
      if (!gs) return;
      if (!this.isHost && this.gs && gs.seq && this.gs.seq && gs.seq < this.gs.seq) return; // 순서 뒤바뀐 상태 무시
      if (gs.phase === 'lobby') {
        this.gs = null;
        this.showScreen('lobby');
        this.renderLobby();
        return;
      }
      // 진행 중인 판에 내가 없으면(게임 도중 합류한 게스트) 끼어들지 않고 대기실에서 다음 판을 기다린다
      if (!gs.players || !gs.players[this.me.id]) {
        this.spectateWait = true;
        this.gs = null;
        if (this.screen !== 'lobby') {
          this.showScreen('lobby');
          this.renderLobby();
        } else {
          const h = $('lobby-hint');
          if (h) h.textContent = '게임이 진행 중이에요 · 이번 판이 끝나면 다음 판부터 함께해요';
        }
        return;
      }
      this.spectateWait = false;
      const prev = this.gs;
      this.clockOffset = (gs.now || Date.now()) - Date.now();
      this.gs = gs;
      if (this.screen !== 'game') this.showScreen('game');
      const mmOv = document.getElementById('ov-map');
      if (mmOv && !mmOv.classList.contains('hidden')) mmOv.classList.add('hidden');
      Game.meId = this.me.id;
      Game.active = true;
      // 새 판이면 역할 안내
      if (!prev || prev.startedAt !== gs.startedAt) {
        Game.me.x = gs.players[this.me.id] ? gs.players[this.me.id].x : MD.SPAWN.x;
        Game.me.y = gs.players[this.me.id] ? gs.players[this.me.id].y : MD.SPAWN.y;
        this.showRole(gs);
      }
      const wasAlive = prev && prev.players[this.me.id] && prev.players[this.me.id].alive;
      const nowAlive = gs.players[this.me.id] && gs.players[this.me.id].alive;
      if (prev && wasAlive && !nowAlive && gs.phase === 'play') {
        this.toast('쓰러졌어요… 유령이 되어 미션을 도울 수 있어요');
      }
      if (prev && prev.sabotage && !gs.sabotage) this.toast('조명이 복구됐어요!');
      Game.setState(gs);
      this.syncOverlays(gs);
    },

    showRole(gs) {
      const me = gs.players[this.me.id];
      if (!me) return;
      const isImp = me.role === 'imp';
      const ov = $('ov-role');
      ov.classList.remove('hidden');
      ov.classList.toggle('imp', isImp);
      ov.classList.toggle('crew', !isImp);

      $('role-title').textContent = isImp ? '임포스터' : '크루원';
      $('role-desc').textContent = isImp
        ? '너는 기지에 숨어든 그림자다. 크루를 처리하고, 들키지 마라.'
        : '동력·산소·통신이 꺼졌다. 미션 5개를 복구해 기지를 되살려라.';
      $('role-eyebrow').textContent = isImp ? '신원 위조 완료 · 잠입 성공' : '승무원 신원 확인 완료';
      $('cs-stamp').textContent = isImp ? 'IMPOSTOR' : 'CREW';
      $('cs-clock').textContent = isImp ? 'T-00:00' : 'T-00:03';

      // 접속 로그 (타자 연출)
      const logEl = $('cs-log');
      logEl.innerHTML = '';
      const crewN = Object.values(gs.players).filter((p) => p.role === 'crew').length;
      const lines = isImp
        ? ['> 아르테미스-7 기지 접속… 성공', `> 위장 신분 유지 중 · 크루 ${crewN}명`, '> 임무 : 기지를 장악하라']
        : ['> 아르테미스-7 기지 접속… 성공', '> 동력 0% · 산소 12% · 통신 두절', '> 임무 : 5개 계통을 복구하라'];
      let li = 0;
      clearTimeout(this._logT);
      const typeLine = () => {
        if (li >= lines.length) return;
        const span = document.createElement('div');
        span.className = 'ln';
        span.textContent = lines[li++];
        logEl.appendChild(span);
        this._logT = setTimeout(typeLine, 440);
      };
      typeLine();

      // 초상화
      const cv = $('role-cv');
      const ctx = cv.getContext('2d');
      const dpr = Math.min(2, devicePixelRatio || 1);
      cv.width = 220 * dpr; cv.height = 270 * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, 220, 270);
      Crew3D.draw(ctx, me.color, me.hat, 'idle', 0, 110, 258, 1.7, 2);

      // 함께 잠입한 동료 임포스터
      const mate = $('cs-partner');
      if (isImp) {
        const partners = Object.values(gs.players).filter((p) => p.role === 'imp' && p.id !== me.id);
        if (partners.length) {
          mate.classList.remove('hidden');
          mate.innerHTML = '<span>함께 잠입한 동료</span><b>' + partners.map((p) => this.esc(p.name)).join(', ') + '</b>';
        } else mate.classList.add('hidden');
      } else mate.classList.add('hidden');

      // 임무 브리핑
      const ms = $('cs-missions');
      ms.innerHTML = '';
      if (isImp) {
        [['🔪', '크루 처치'], ['💡', '조명 방해'], ['🌬', '환풍구 이동']].forEach(([ic, t]) => {
          const d = document.createElement('div');
          d.className = 'cm-task';
          d.innerHTML = ic + ' <b>' + t + '</b>';
          ms.appendChild(d);
        });
      } else {
        MD.TASKS.forEach((t) => {
          const room = MD.roomOf(t.room);
          const d = document.createElement('div');
          d.className = 'cm-task';
          d.innerHTML = (room ? room.icon : '📋') + ' <b>' + t.short + '</b> · ' + (room ? room.name : '');
          ms.appendChild(d);
        });
      }

      // 기지 상태 (스토리용 수치)
      const st = $('cs-status');
      const rows = isImp
        ? [['위장', '유지', 100, '완료'], ['심박', '72', 58, 'bpm'], ['의심', '0', 4, '%']]
        : [['동력', '0%', 2, ''], ['산소', '12%', 12, ''], ['통신', '끊김', 3, '']];
      st.className = 'cs-status ' + (isImp ? 'imp' : 'crew');
      st.innerHTML = rows.map(([k, v, pct, unit]) =>
        '<div class="row"><b>' + k + '</b><span><i data-pct="' + pct + '"></i></span><em>' + v + '</em></div>').join('');
      setTimeout(() => { st.querySelectorAll('i').forEach((el) => { el.style.width = el.dataset.pct + '%'; }); }, 260);

      // 기지 구조 스캔 (컷신 중앙)
      const rcv = $('cs-map');
      if (rcv) {
        const rc = rcv.getContext('2d');
        const rdpr = Math.min(2, devicePixelRatio || 1);
        rcv.width = 186 * rdpr; rcv.height = 140 * rdpr;
        rc.setTransform(rdpr, 0, 0, rdpr, 0, 0);
        SpaceArt.drawMini(rc, 186, 140, {});
      }

      // 단계별 등장
      ms.classList.remove('on');
      $('btn-role-ok').classList.remove('on');
      clearTimeout(this._cs1); clearTimeout(this._cs2); clearTimeout(this._cs3);
      this._cs1 = setTimeout(() => ms.classList.add('on'), 850);
      this._cs2 = setTimeout(() => $('btn-role-ok').classList.add('on'), 1700);
      Game.modal = true;

      const close = () => {
        clearTimeout(this._cs1); clearTimeout(this._cs2); clearTimeout(this._cs3); clearTimeout(this._logT);
        ov.classList.add('hidden');
        Game.modal = false;
        Sfx.tap();
      };
      $('btn-role-ok').onclick = close;
      ov.onclick = (e) => {
        if (e.target === ov || e.target.classList.contains('cs-stage') || e.target.classList.contains('cs-grid')) close();
      };
      this._cs3 = setTimeout(close, 4200);
    },

    /* ---------------- 게임 이벤트 ---------------- */
    sendEvent(ev) {
      ev.by = this.me.id;
      ev.ts = Date.now();
      // 혼자(오프라인) 플레이: 방장이 서버 역할을 겸하므로 통신 없이도 내 조작이 반영돼야 한다
      if (!this.net) { if (this.isHost) this.handleEvent(ev); return; }
      if (this.isHost) this.handleEvent(ev);
      else this.net.publish('ev', ev, { qos: 1 });
    },

    onEvent(ev) {
      if (!ev) return;
      if (this.isHost && ev.by !== this.me.id) this.handleEvent(ev);
      if (ev.type === 'chat' && !this.isHost) this.pushChatLocal(ev);
      if (ev.type === 'vote' && !this.isHost) this.pushVoteLocal(ev);
    },

    handleEvent(ev) {
      const gs = this.gs;
      if (!gs) return;
      const now = gs.now = Date.now();
      const actor = gs.players[ev.by];
      if (!actor) return;
      let changed = false;
      switch (ev.type) {
        case 'task': {
          const r = Rules.completeTask(gs, ev.by, ev.task);
          if (!r || r === 'end') changed = true;
          break;
        }
        case 'kill': {
          const t = gs.players[ev.target];
          if (!t) break;
          const pos = this.posOf(ev.target);
          if (pos) { t.x = pos.x; t.y = pos.y; }
          const r = Rules.applyKill(gs, ev.by, ev.target, now);
          if (!r || r === 'end') changed = true;
          break;
        }
        case 'report': {
          if (gs.phase !== 'play') break;
          Rules.startMeeting(gs, ev.by, 'report', now);
          changed = true;
          break;
        }
        case 'emergency': {
          if (gs.phase !== 'play') break;
          Rules.startMeeting(gs, ev.by, 'emergency', now);
          changed = true;
          break;
        }
        case 'sabotage': {
          const r = Rules.startSabotage(gs, ev.by, now);
          if (!r) changed = true;
          break;
        }
        case 'fix': {
          const r = Rules.fixSabotage(gs, ev.by, now);
          if (!r) changed = true;
          break;
        }
        case 'vote': {
          const r = Rules.castVote(gs, ev.by, ev.target, now);
          if (!r) changed = true;
          break;
        }
        case 'chat': {
          if (!gs.meeting) break;
          gs.meeting.chat.push({ by: ev.by, name: actor.name, text: String(ev.text || '').slice(0, 60), t: now });
          if (gs.meeting.chat.length > 40) gs.meeting.chat.shift();
          changed = true;
          break;
        }
        case 'again': {
          this.startGame();
          return;
        }
        case 'tolobby': {
          if (this.net) this.net.publish('g', { phase: 'lobby', ts: now }, { qos: 1, retain: true });
          this.gs = null;
          this.showScreen('lobby');
          this.renderLobby();
          return;
        }
        default: break;
      }
      if (changed) this.afterChange(gs);
    },

    afterChange(gs) {
      if (gs.phase === 'end') {
        this.publishGame(gs, true);
        return;
      }
      this.publishGame(gs, true);
    },

    posOf(id) {
      if (id === this.me.id) return { x: Game.me.x, y: Game.me.y };
      const r = Game.remotes.get(id);
      return r ? { x: r.x, y: r.y } : null;
    },

    /* ---------------- 회의/결과 오버레이 ---------------- */
    syncOverlays(gs) {
      const ovM = $('ov-meeting');
      if (gs.phase === 'meeting') {
        if (ovM.classList.contains('hidden')) {
          this.openMeeting(gs);
        }
        this.renderMeeting(gs);
      } else if (!ovM.classList.contains('hidden') && gs.phase !== 'meeting') {
        ovM.classList.add('hidden');
      }
      const ovR = $('ov-result');
      if (gs.phase === 'end') {
        if (ovR.classList.contains('hidden')) this.openResult(gs);
      } else if (gs.phase !== 'end') {
        ovR.classList.add('hidden');
      }
      if (gs.phase !== 'eject') $('ov-eject').classList.add('hidden');
    },

    openMeeting(gs) {
      const ov = $('ov-meeting');
      ov.classList.remove('hidden');
      $('chat-box').innerHTML = '';
      Sfx.alarm();
      const reason = gs.meeting && gs.meeting.reason;
      const caller = gs.meeting && gs.players[gs.meeting.caller];
      $('m-reason').textContent = (reason === 'report' ? '시체 신고!' : '긴급 회의') + (caller ? ' · ' + caller.name : '');
      this.meetingRendered = 0;
    },

    renderMeeting(gs) {
      const m = gs.meeting;
      if (!m) return;
      const now = Date.now() + this.clockOffset;
      const left = Math.max(0, Math.ceil((m.endsAt - now) / 1000));
      $('m-timer').textContent = left;
      const total = gs.settings.meetingTime || 30;
      document.querySelector('.timer-ring').style.setProperty('--p', `${Math.max(0, Math.min(100, (left / total) * 100))}%`);
      // 플레이어 목록
      const wrap = $('m-players');
      const alive = Object.values(gs.players).filter((p) => p.alive);
      const list = Object.values(gs.players);
      const sig = list.map((p) => p.id + p.alive + (m.votes[p.id] || '')).join('|') + Object.keys(m.votes).join(',');
      if (this.meetingSig !== sig) {
        this.meetingSig = sig;
        wrap.innerHTML = '';
        wrap.classList.toggle('many', list.length >= 7);
        list.forEach((p) => {
          const div = document.createElement('div');
          div.className = 'mp' + (p.id === this.me.id ? ' me' : '');
          const cv = document.createElement('canvas');
          cv.width = 68; cv.height = 88;
          const c2 = cv.getContext('2d');
          c2.setTransform(2, 0, 0, 2, 0, 0);
          Crew3D.draw(c2, p.color, p.hat, 'idle', 0, 17, 42, 0.38);
          div.appendChild(cv);
          const box = document.createElement('div');
          box.className = 'mpn';
          const votes = Object.values(m.votes).filter((v) => v === p.id).length;
          box.innerHTML = `${p.name}<div class="mpv">${p.alive ? (votes ? votes + '표' : '대기') : '관전'}</div>`;
          div.appendChild(box);
          const b = document.createElement('button');
          const myVote = m.votes[this.me.id];
          const meAlive = gs.players[this.me.id] && gs.players[this.me.id].alive;
          b.textContent = myVote === p.id ? '✓' : '투표';
          b.disabled = !meAlive || myVote !== undefined || !p.alive;
          b.onclick = () => { this.sendEvent({ type: 'vote', target: p.id }); Sfx.vote(); this.localVote(p.id); };
          div.appendChild(b);
          wrap.appendChild(div);
        });
      }
      // 채팅
      const box = $('chat-box');
      const chatSig = (m.chat || []).length;
      if (this.chatSig !== chatSig) {
        this.chatSig = chatSig;
        box.innerHTML = '';
        if (!(m.chat || []).length) {
          const ph = document.createElement('div');
          ph.className = 'cm sys';
          ph.textContent = '회의가 시작됐어요. 서로 어디 있었는지 이야기해 보세요.';
          box.appendChild(ph);
        }
        (m.chat || []).forEach((c) => {
          const d = document.createElement('div');
          d.className = 'cm';
          d.innerHTML = `<b>${this.esc(c.name)}</b> ${this.esc(c.text)}`;
          box.appendChild(d);
        });
        box.scrollTop = box.scrollHeight;
      }
    },

    localVote(target) {
      if (!this.gs || !this.gs.meeting) return;
      this.gs.meeting.votes[this.me.id] = target;
      this.meetingSig = null;
      this.renderMeeting(this.gs);
    },

    pushChatLocal(ev) {
      if (!this.gs || !this.gs.meeting) return;
      this.gs.meeting.chat.push({ by: ev.by, name: ev.name || '크루', text: ev.text, t: Date.now() });
      this.renderMeeting(this.gs);
    },

    pushVoteLocal(ev) {
      if (!this.gs || !this.gs.meeting) return;
      this.gs.meeting.votes[ev.by] = ev.target;
      this.meetingSig = null;
      this.renderMeeting(this.gs);
    },

    bindMeeting() {
      const send = () => {
        const inp = $('chat-input');
        const text = inp.value.trim();
        if (!text) return;
        this.sendEvent({ type: 'chat', text, name: this.me.name });
        inp.value = '';
        if (!this.isHost) this.pushChatLocal({ by: this.me.id, name: this.me.name, text });
        Sfx.tap();
      };
      $('btn-chat-send').onclick = send;
      $('chat-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') send(); });
      document.querySelectorAll('.quick').forEach((b) => {
        b.onclick = () => {
          this.sendEvent({ type: 'chat', text: b.dataset.q, name: this.me.name });
          if (!this.isHost) this.pushChatLocal({ by: this.me.id, name: this.me.name, text: b.dataset.q });
          Sfx.tap();
        };
      });
      $('btn-skip').onclick = () => {
        this.sendEvent({ type: 'vote', target: null });
        Sfx.vote();
        this.localVote(null);
      };
    },

    openResult(gs) {
      const ov = $('ov-result');
      ov.classList.remove('hidden');
      const me = gs.players[this.me.id];
      const winnerCrew = gs.result && gs.result.winner === 'crew';
      const iWon = me && gs.result && (winnerCrew === (me.role === 'crew'));
      const reason = gs.result && gs.result.reason;
      const card = ov.querySelector('.result-card');
      card.classList.toggle('lose', !iWon);
      // 승리 시 색종이 한 줌
      card.querySelectorAll('.confetti-piece').forEach((e) => e.remove());
      if (iWon) {
        for (let i = 0; i < 26; i++) {
          const s = document.createElement('i');
          s.className = 'confetti-piece';
          s.style.left = (Math.random() * 100) + '%';
          s.style.background = ['#ff6fae', '#ffd84d', '#6ff0c6', '#54c8ff', '#a983ff'][i % 5];
          s.style.animationDelay = (Math.random() * 0.9) + 's';
          s.style.animationDuration = (1.5 + Math.random() * 1.4) + 's';
          s.style.setProperty('--rx', (Math.random() * 720 - 360) + 'deg');
          card.appendChild(s);
        }
      }
      $('result-badge').textContent = iWon ? '승리' : '패배';
      $('result-emoji').textContent = iWon ? '🎉' : '💫';
      $('result-title').textContent = winnerCrew ? '크루원 승리!' : '임포스터 승리!';
      $('result-story').textContent = winnerCrew
        ? (reason === 'tasks' ? '동력·산소·통신이 모두 살아났다. 기지가 다시 숨을 쉰다.'
          : '기지의 어둠이 걷혔다. 배신자는 우주로 사라졌다.')
        : (reason === 'parity' ? '크루의 수가 임포스터보다 적어졌다. 기지의 불빛이 하나둘 꺼진다.'
          : '마지막 크루가 쓰러졌다. 기지는 침묵한다.');
      const taskLine = `미션 ${gs.tasksDone}/${gs.tasksTotal} · `;
      $('result-desc').textContent = taskLine + (winnerCrew
        ? (reason === 'tasks' ? '미션을 모두 끝냈어요!' : '임포스터를 모두 찾아냈어요!')
        : (reason === 'parity' ? '임포스터가 크루를 모두 이겼어요' : '크루가 모두 쓰러졌어요'));
      const wrap = $('result-players');
      wrap.innerHTML = '';
      wrap.classList.toggle('many', Object.keys(gs.players).length >= 8);
      Object.values(gs.players).forEach((p) => {
        const d = document.createElement('div');
        d.className = 'rp' + (p.role === 'imp' ? ' imp' : '');
        const cv = document.createElement('canvas');
        cv.width = 112; cv.height = 140;
        const c2 = cv.getContext('2d');
        c2.setTransform(2, 0, 0, 2, 0, 0);
        Crew3D.draw(c2, p.color, p.hat, 'idle', 0, 28, 68, 0.62);
        d.appendChild(cv);
        const nm = document.createElement('div');
        nm.className = 'rn';
        nm.textContent = p.name;
        const rr = document.createElement('div');
        rr.className = 'rr';
        rr.textContent = (p.role === 'imp' ? '임포스터' : '크루원') + (p.alive ? '' : '·아웃');
        d.appendChild(nm); d.appendChild(rr);
        wrap.appendChild(d);
      });
      $('btn-again').classList.toggle('hidden', !this.isHost);
      $('btn-again').textContent = '다시 하기';
      $('btn-tolobby').textContent = this.isHost ? '대기실로' : '대기실로 (방장이 이동)';
    },

    bindResult() {
      $('btn-again').onclick = () => {
        $('ov-result').classList.add('hidden');
        if (this.isHost) this.startGame();
      };
      $('btn-tolobby').onclick = () => {
        $('ov-result').classList.add('hidden');
        if (this.isHost) {
          if (this.net) this.net.publish('g', { phase: 'lobby', ts: Date.now() }, { qos: 1, retain: true });
          this.gs = null;
          this.showScreen('lobby');
          this.renderLobby();
        } else {
          this.toast('방장이 대기실로 이동시키면 함께 이동해요');
        }
      };
    },

    onEjectDone() {
      if (!this.gs) return;
      this.syncOverlays(this.gs);
    },

    /* ---------------- 게임 버튼 ---------------- */
    bindGameButtons() {
      $('btn-mission').onclick = () => Game.tryMission();
      $('btn-report').onclick = () => Game.tryReport();
      $('btn-emergency').onclick = () => Game.tryEmergency();
      $('btn-kill').onclick = () => Game.tryKill();
      $('btn-sab').onclick = () => Game.trySabotage();
      $('btn-vent').onclick = () => Game.tryVent();
      $('btn-fix').onclick = () => Game.tryFix();
      const soundToggle = (b) => {
        b.onclick = () => {
          const m = Sfx.toggle();
          document.querySelectorAll('#btn-sound,#btn-sound2').forEach((x) => { x.textContent = m ? '🔇' : '🔊'; });
        };
      };
      soundToggle($('btn-sound'));
      soundToggle($('btn-sound2'));
      $('btn-leave').onclick = () => this.leave();
      $('btn-copy').onclick = async () => {
        const url = this.inviteUrl();
        try {
          await navigator.clipboard.writeText(url);
          this.toast('초대 링크를 복사했어요!');
        } catch (e) {
          const inp = document.createElement('input');
          inp.value = url; document.body.appendChild(inp); inp.select();
          document.execCommand('copy'); inp.remove();
          this.toast('초대 링크를 복사했어요!');
        }
      };
      $('btn-share').onclick = async () => {
        const url = this.inviteUrl();
        if (navigator.share) {
          try { await navigator.share({ title: '우주 기지 크루', text: `같이 하자! 방 코드 ${this.room}`, url }); } catch (e) {}
        } else {
          try { await navigator.clipboard.writeText(url); this.toast('초대 링크를 복사했어요!'); } catch (e) {}
        }
      };
      // 설정 세그먼트
      const bindSeg = (id, key, cast) => {
        const seg = $(id);
        [...seg.children].forEach((b) => {
          b.onclick = () => {
            if (!this.isHost) return;
            if (key === 'impostors') this.impManual = true;
            this.settings[key] = cast ? cast(b.dataset.v) : +b.dataset.v;
            [...seg.children].forEach((x) => x.classList.toggle('on', x === b));
            this.pushLobby(true);
            Sfx.tap();
          };
        });
      };
      bindSeg('seg-impostor', 'impostors');
      bindSeg('seg-kill', 'killCd');
      bindSeg('seg-speed', 'speed');
      $('btn-start').onclick = () => this.startGame();
      const readyBtn = $('btn-ready');
      if (readyBtn) {
        readyBtn.onclick = () => {
          this.ready = !this.ready;
          this.sendPresence({ lobby: 1, ready: this.ready ? 1 : 0 });
          this.renderLobby();
          Sfx.tap();
          if (navigator.vibrate) { try { navigator.vibrate(10); } catch (e) {} }
        };
      }
      $('btn-map').onclick = () => {
        $('ov-map').classList.remove('hidden');
        Game.drawBigMap();
        Sfx.tap();
      };
      $('btn-map-close').onclick = () => $('ov-map').classList.add('hidden');
      $('ov-map').onclick = (e) => { if (e.target.id === 'ov-map') $('ov-map').classList.add('hidden'); };
    },

    /* ---------------- 화면/유틸 ---------------- */
    showScreen(name) {
      this.screen = name;
      ['entry', 'lobby', 'game'].forEach((s) => {
        const el = $('scr-' + s);
        el.classList.toggle('hidden', s !== name);
      });
      if (name === 'game') setTimeout(() => Game.resize(), 30);
      if (name !== 'game') Game.active = false;
      if (name === 'game') Game.active = true;
      if (name !== 'game') {
        $('ov-meeting').classList.add('hidden');
      }
    },

    inviteUrl() {
      const base = location.origin + location.pathname.replace(/index\.html$/, '');
      return `${base}?room=${this.room}`;
    },

    showConnect(title, desc) {
      $('ov-connect').classList.remove('hidden');
      $('connect-title').textContent = title;
      $('connect-desc').textContent = desc;
      $('btn-connect-retry').classList.add('hidden');
    },
    hideConnect() { $('ov-connect').classList.add('hidden'); },
    showConnectError(e) {
      $('ov-connect').classList.remove('hidden');
      $('connect-title').textContent = '연결이 안 됐어요';
      $('connect-desc').textContent = '잠시 뒤 다시 시도해 주세요';
      const b = $('btn-connect-retry');
      b.classList.remove('hidden');
      b.onclick = () => {
        this.hideConnect();
        if (this.room) this.joinRoom(this.room);
      };
    },

    toast(msg) {
      const t = $('toast');
      if (!t) return;
      t.textContent = msg;
      t.classList.add('show');
      clearTimeout(this._toastT);
      this._toastT = setTimeout(() => t.classList.remove('show'), 1900);
    },

    esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); },

    leave(silent) {
      if (this.net) {
        const net = this.net;
        this.net = null;
        // 나갔다는 프레즌스를 먼저 보내고, 전송될 시간을 조금 준 뒤 연결을 끊는다
        net.publish('pres/' + this.me.id, null, { retain: true });
        setTimeout(() => { try { net.end(); } catch (e) {} }, 200);
      }
      this.presences.clear();
      this._cards = null;
      this.ready = false;
      this.gs = null;
      this.room = '';
      this.hostId = '';
      this.isHost = false;
      Game.reset();
      if (silent) return;
      this.showScreen('entry');
      history.replaceState(null, '', location.pathname);
      this.pendingRoom = null;
      $('btn-create').textContent = '방 만들기';
    },

    /* ---------------- 방장 루프 ---------------- */
    tickHostLoop() {
      setInterval(() => {
        const now = performance.now();
        // 내 프레즌스 하트비트 (3초)
        if (this.net && this.room && now - (this.lastHeart || 0) > 3000) {
          this.lastHeart = now;
          this.sendPresence({ lobby: 1 });
        }
        // 오래된 프레즌스 정리
        let pruned = false;
        [...this.presences.entries()].forEach(([id, p]) => {
          if (id === this.me.id) return;
          if (now - p.last > 13000) { this.presences.delete(id); pruned = true; }
        });
        if (pruned) {
          if (this.isHost) { this.pushLobby(true); }
          if (this.screen === 'lobby') this.renderLobby();
          if (this.isHost && this.gs && this.gs.phase === 'play') {
            // 떠난 사람은 게임에서 제거
            let changed = false;
            Object.keys(this.gs.players).forEach((id) => {
              if (id !== this.me.id && !this.presences.has(id)) { delete this.gs.players[id]; changed = true; }
            });
            if (changed) { Rules.checkWin(this.gs, Date.now()); this.publishGame(this.gs, true); }
          }
        }
        if (this.isHost) {
          this.pushLobby();
          if (this.gs) {
            const before = JSON.stringify({ p: this.gs.phase, s: !!this.gs.sabotage, m: this.gs.meeting && this.gs.meeting.done });
            Rules.tick(this.gs, Date.now());
            if (this.gs.phase === 'meeting') this.publishGame(this.gs, true);
            const after = JSON.stringify({ p: this.gs.phase, s: !!this.gs.sabotage, m: this.gs.meeting && this.gs.meeting.done });
            if (before !== after) this.publishGame(this.gs, true);
          }
        } else {
          // 방장이 사라졌으면 가장 먼저 들어온 크루가 방장을 이어받는다
          if (now - this.lastLob > 18000 && this.presences.size > 0 && this.hostId && !this.presences.has(this.hostId)) {
            const list = this.roster();
            if (list.length && list[0].id === this.me.id) {
              this.claimHost();
              if (this.gs) { this.publishGame(this.gs, true); this.toast('방장을 이어받았어요 👑'); }
            }
          }
        }
        // 회의 타이머 갱신
        if (this.gs && this.gs.phase === 'meeting') this.renderMeeting(this.gs);
        if (this.gs && this.gs.phase === 'play' && !this.isHost) {
          const left = Math.max(0, (this.gs.killReady[this.me.id] || 0) - (Date.now() + this.clockOffset));
        }
      }, 900);
    }
  };

  global.App = App;
  window.addEventListener('DOMContentLoaded', () => App.init());
})(window);
