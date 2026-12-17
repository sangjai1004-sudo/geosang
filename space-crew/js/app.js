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
          Crew3D.draw(ctx, this.me.color, this.me.hat, 'idle', this.previewAngle, 0, -bob, 1.45);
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
      try {
        await this.connect();
        this.registerPresence();
        this.saveProfile();
        this.enterLobby();
        this.pushLobby(true);
        history.replaceState(null, '', '?room=' + code);
        Sfx.join();
      } catch (e) {
        this.showConnectError(e);
      }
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

    sendPos(x, y, dir, moving) {
      if (!this.net) return;
      this.net.publish('p/' + this.me.id, { id: this.me.id, x: Math.round(x), y: Math.round(y), dir: dir, moving: moving ? 1 : 0, ts: Date.now() }, { qos: 0 });
    },

    sendPresence(extra) {
      if (!this.net) return;
      const prev = this.presences.get(this.me.id);
      const p = Object.assign({
        id: this.me.id, name: this.me.name, color: this.me.color, hat: this.me.hat,
        // 입장 시각(ts)은 바뀌지 않게 유지 — 색 변경·하트비트가 순서를 바꾸면 안 된다
        ts: (prev && prev.ts) || Date.now(), lobby: 1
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
      const list = [...this.presences.values()]
        .filter((p) => !p.lobby || p.lobby !== 2)
        .sort((a, b) => ((a.ts || a.first) - (b.ts || b.first)) || String(a.id).localeCompare(String(b.id)))
        .map((p) => ({ id: p.id, name: p.name || '크루', color: p.color || 'red', hat: p.hat || 'none' }));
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
      wrap.innerHTML = '';
      const dense = list.length >= 7;   // 10인 로비: 카드를 작게 줄여 스크롤 없이 한눈에
      wrap.classList.toggle('dense', dense);
      const maxSlots = list.length < 4 ? 4 : Math.min(Rules.MAX_PLAYERS, list.length + (list.length % 2 === 0 ? 0 : 1));
      const cw = dense ? 44 : 76, ch = dense ? 55 : 96, k = cw / 76;
      list.forEach((p, i) => {
        const card = document.createElement('div');
        card.className = 'pcard';
        if (p.id === this.hostId) card.innerHTML = '<div class="crown">👑</div>';
        const cv = document.createElement('canvas');
        cv.width = cw * 2; cv.height = ch * 2;
        cv.style.width = cw + 'px'; cv.style.height = ch + 'px';
        const ctx = cv.getContext('2d');
        const dpr = 2;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        Crew3D.draw(ctx, p.color, p.hat, 'idle', 0, cw / 2, ch - 2, 0.8 * k);
        card.appendChild(cv);
        const nm = document.createElement('div');
        nm.className = 'pname';
        nm.textContent = p.name || '크루';
        const tag = document.createElement('div');
        tag.className = 'ptag';
        tag.textContent = p.id === this.me.id ? '나' : (p.id === this.hostId ? '방장' : '크루');
        const meta = document.createElement('div');
        meta.className = 'pmeta';
        meta.appendChild(nm); meta.appendChild(tag);
        card.appendChild(meta);
        wrap.appendChild(card);
      });
      for (let i = list.length; i < maxSlots; i++) {
        const e = document.createElement('div');
        e.className = 'pcard empty';
        e.textContent = '기다리는 중…';
        wrap.appendChild(e);
      }
      $('lobby-count').textContent = `${list.length} / ${Rules.MAX_PLAYERS}`;
      $('host-settings').classList.toggle('hidden', !this.isHost);
      $('btn-start').classList.toggle('hidden', !this.isHost);
      $('wait-msg').classList.toggle('hidden', this.isHost);
      $('lobby-hint').textContent = list.length < Rules.MIN_PLAYERS
        ? `${Rules.MIN_PLAYERS - list.length}명 더 오면 시작할 수 있어요 (3~${Rules.MAX_PLAYERS}명)`
        : (list.length >= Rules.MAX_PLAYERS ? '최대 10명이 모두 모였어요! 방장이 시작하세요' : `준비되면 방장이 시작하세요! (3~${Rules.MAX_PLAYERS}명)`);
      $('btn-start').disabled = list.length < Rules.MIN_PLAYERS;
      $('btn-start').textContent = list.length < Rules.MIN_PLAYERS ? `${list.length}/${Rules.MIN_PLAYERS} 모이는 중` : '게임 시작';
      // 설정 세그먼트 반영
      const segImp = $('seg-impostor');
      [...segImp.children].forEach((b) => b.classList.toggle('on', +b.dataset.v === +this.settings.impostors));
      [...$('seg-kill').children].forEach((b) => b.classList.toggle('on', +b.dataset.v === this.settings.killCd));
      [...$('seg-speed').children].forEach((b) => b.classList.toggle('on', +b.dataset.v === +this.settings.speed));
      // 임포스터 2명은 6명 이상일 때만 선택 가능(3~5명은 1명 고정)
      const canTwo = Rules.maxImpostors(list.length) >= 2;
      segImp.children[1].disabled = !canTwo;
      segImp.children[1].style.opacity = canTwo ? 1 : 0.45;
      segImp.children[1].classList.toggle('rec', canTwo && !this.impManual);
    },

    /* ---------------- 게임 시작 ---------------- */
    startGame() {
      if (!this.isHost) return;
      const players = this.roster().slice(0, Rules.MAX_PLAYERS);
      if (players.length < Rules.MIN_PLAYERS) { this.toast(`${Rules.MIN_PLAYERS}명 이상 모여야 시작할 수 있어요`); return; }
      const now = Date.now();
      const gs = Rules.newGame(players, Object.assign({}, this.settings, { round: (this.gs && this.gs.round ? this.gs.round + 1 : 1) }), now);
      gs.hostId = this.me.id;
      gs.phase = 'play';
      this.publishGame(gs, true);
      this.onGame(gs);
      Sfx.start();
    },

    publishGame(gs, force) {
      if (!this.net) return;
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
      const prev = this.gs;
      this.clockOffset = (gs.now || Date.now()) - Date.now();
      this.gs = gs;
      if (this.screen !== 'game') this.showScreen('game');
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
      const ov = $('ov-role');
      ov.classList.remove('hidden');
      const card = ov.querySelector('.role-card');
      card.classList.toggle('imp', me.role === 'imp');
      card.classList.toggle('crew', me.role !== 'imp');
      $('role-title').textContent = me.role === 'imp' ? '임포스터!' : '크루원';
      $('role-desc').textContent = me.role === 'imp'
        ? '크루를 몰래 처치하고 방해하세요. 들키지 마세요!'
        : '미션 5개를 모두 끝내거나 임포스터를 찾아내면 이겨요!';
      const cv = $('role-cv');
      const ctx = cv.getContext('2d');
      const dpr = Math.min(2, devicePixelRatio || 1);
      cv.width = 220 * dpr; cv.height = 270 * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, 220, 270);
      Crew3D.draw(ctx, me.color, me.hat, 'idle', 0, 110, 258, 1.7);
      Game.modal = true;
      $('btn-role-ok').onclick = () => {
        ov.classList.add('hidden');
        Game.modal = false;
        Sfx.tap();
      };
      setTimeout(() => { if (!ov.classList.contains('hidden')) { ov.classList.add('hidden'); Game.modal = false; } }, 4200);
    },

    /* ---------------- 게임 이벤트 ---------------- */
    sendEvent(ev) {
      if (!this.net) return;
      ev.by = this.me.id;
      ev.ts = Date.now();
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
          this.net.publish('g', { phase: 'lobby', ts: now }, { qos: 1, retain: true });
          this.gs = null;
          this.showScreen('lobby');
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
      const iWon = me && gs.result && ((gs.result.winner === 'crew') === (me.role === 'crew'));
      $('result-emoji').textContent = iWon ? '🎉' : '💫';
      $('result-title').textContent = gs.result && gs.result.winner === 'crew' ? '크루원 승리!' : '임포스터 승리!';
      const taskLine = `미션 ${gs.tasksDone}/${gs.tasksTotal} · `;
      $('result-desc').textContent = taskLine + (gs.result && gs.result.winner === 'crew'
        ? (gs.result.reason === 'tasks' ? '미션을 모두 끝냈어요!' : '임포스터를 모두 찾아냈어요!')
        : (gs.result && gs.result.reason === 'parity' ? '임포스터가 크루를 모두 이겼어요' : '크루가 모두 쓰러졌어요'));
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
        rr.textContent = (p.role === 'imp' ? '임포스터' : '크루원') + (p.alive ? '' : (Object.keys(gs.players).length >= 8 ? '·아웃' : ' · 아웃'));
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
          this.net.publish('g', { phase: 'lobby', ts: Date.now() }, { qos: 1, retain: true });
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
