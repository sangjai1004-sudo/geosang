/* 인게임 엔진 — 이동/충돌/시야/렌더링/버튼 */
(function (global) {
  'use strict';

  const MD = global.MapData;
  const TS = MD.TS;
  const rgba_md = (hex, a) => SpaceArt.rgba(hex, a);

  const Game = {
    cv: null, ctx: null, w: 0, h: 0, dpr: 1,
    gs: null, meId: null, active: false, modal: false,
    me: { x: MD.SPAWN.x, y: MD.SPAWN.y, dir: Math.PI / 2, moving: false, anim: 0 },
    remotes: new Map(),
    cam: { x: MD.SPAWN.x, y: MD.SPAWN.y },
    input: { keys: new Set(), joy: { active: false, dx: 0, dy: 0 } },
    mapCanvas: null,
    t0: performance.now(),
    lastPublish: 0,
    lastToast: 0,
    effects: [],
    eject: null,

    init(cv) {
      this.cv = cv;
      this.ctx = cv.getContext('2d');
      this.resize();
      this.mapCanvas = this.buildMap();
      this.mmCv = document.getElementById('mm-cv');
      this.bindInput();
      requestAnimationFrame(this.loop.bind(this));
    },

    resize() {
      this.dpr = Math.min(2, global.devicePixelRatio || 1);
      const r = this.cv.getBoundingClientRect();
      this.w = r.width || global.innerWidth;
      this.h = r.height || global.innerHeight;
      this.cv.width = Math.round(this.w * this.dpr);
      this.cv.height = Math.round(this.h * this.dpr);
      this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    },

    /* ---------------- 입력 ---------------- */
    bindInput() {
      const joy = document.getElementById('joystick');
      const stick = document.getElementById('stick');
      let joyId = null, cx = 0, cy = 0;
      const R = 46;
      const start = (e) => {
        const r = joy.getBoundingClientRect();
        cx = r.left + r.width / 2; cy = r.top + r.height / 2;
        joyId = e.pointerId; joy.setPointerCapture(joyId);
        move(e);
      };
      const move = (e) => {
        if (e.pointerId !== joyId) return;
        let dx = e.clientX - cx, dy = e.clientY - cy;
        const d = Math.hypot(dx, dy) || 1;
        const k = Math.min(1, d / R);
        const nx = (dx / d) * k, ny = (dy / d) * k;
        this.input.joy.dx = nx; this.input.joy.dy = ny; this.input.joy.active = true;
        stick.style.transform = `translate(${nx * R}px,${ny * R}px)`;
        e.preventDefault();
      };
      const end = (e) => {
        if (e.pointerId !== joyId) return;
        joyId = null; this.input.joy.active = false;
        this.input.joy.dx = 0; this.input.joy.dy = 0;
        stick.style.transform = 'translate(0,0)';
      };
      joy.addEventListener('pointerdown', start);
      joy.addEventListener('pointermove', move);
      joy.addEventListener('pointerup', end);
      joy.addEventListener('pointercancel', end);

      global.addEventListener('keydown', (e) => {
        this.input.keys.add(e.key.toLowerCase());
        if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(e.key.toLowerCase())) e.preventDefault();
        if (e.key.toLowerCase() === 'e') this.tryEmergency();
        if (e.key.toLowerCase() === 'r') this.tryReport();
        if (e.key.toLowerCase() === 'q') this.tryMission();
        if (e.key.toLowerCase() === 'f') this.tryKill();
      });
      global.addEventListener('keyup', (e) => this.input.keys.delete(e.key.toLowerCase()));
      global.addEventListener('resize', () => this.resize());
    },

    pressed(...keys) {
      const k = this.input.keys;
      return keys.some((x) => k.has(x));
    },

    /* ---------------- 상태 ---------------- */
    setState(state) {
      // 복사본을 보관해 위상 변화(회의/추방/종료)를 확실히 감지한다
      const gs = state ? JSON.parse(JSON.stringify(state)) : state;
      const prev = this.gs;
      this.gs = gs;
      const me = gs.players[this.meId];
      if (!prev || prev.phase !== gs.phase) {
        this.onPhaseChange(prev, gs);
      }
      if (prev && (prev.bodies || []).length < (gs.bodies || []).length) {
        // 마지막 처치로 판이 끝나는 경우(parity)에도 처치 순간 피드백은 보여 준다
        Sfx.kill();
        this.shake(18);
        this.flashScreen('255,61,94', 0.5, 0.34);
        const nb = gs.bodies[gs.bodies.length - 1];
        if (nb) this.addBurst(nb.x, nb.y, '#ff5470');
        // 내가 방금 처치한 경우에만 성공 피드백
        let lastKill = null;
        for (let i = (gs.log || []).length - 1; i >= 0; i--) { if (gs.log[i].e === 'kill') { lastKill = gs.log[i]; break; } }
        if (me && me.role === 'imp' && lastKill && lastKill.by === this.meId) {
          global.App.toast('처치 성공! 들키지 마세요 🔪');
        }
      }
      if (prev && !prev.sabotage && gs.sabotage) {
        Sfx.sab();
        global.App.toast(me && me.role === 'imp'
          ? '💡 조명 방해 성공! 크루들이 복구하러 움직여요'
          : '⚠ 조명이 꺼졌어요! 전기실 배전반으로 복구!');
      }
      if (me && !me.alive && (!prev || prev.players[this.meId] && prev.players[this.meId].alive)) {
        // 내가 죽음
      }
      this.syncHud();
    },

    onPhaseChange(prev, gs) {
      const App = global.App;
      if (gs.phase === 'play' && (!prev || prev.phase !== 'play')) {
        // 판 시작/재개: 내 위치를 살아 있는 스폰으로
        const me = gs.players[this.meId];
        if (me) {
          this.me.x = me.x; this.me.y = me.y;
          this.cam.x = me.x; this.cam.y = me.y;
        }
        this.remotes.clear();
        Sfx.start();
      }
      if (gs.phase === 'meeting' && (!prev || prev.phase !== 'meeting')) Sfx.alarm();
      if (gs.phase === 'eject') this.startEject(gs);
      if (gs.phase === 'end') {
        if (gs.result) {
          const meCrew = gs.players[this.meId] && gs.players[this.meId].role === 'crew';
          const win = (gs.result.winner === 'crew') === meCrew;
          if (win) Sfx.win(); else Sfx.lose();
        }
      }
    },

    shake(n) { this.shakeAmt = n; },

    /* ---------------- 좌표 ---------------- */
    spawnPositions() {
      const ids = Object.keys(this.gs.players).filter((id) => this.gs.players[id].alive);
      return ids;
    },

    /* ---------------- 업데이트 ---------------- */
    loop(now) {
      const dt = Math.min(0.05, (now - this.t0) / 1000);
      this.t0 = now;
      if (this.gs && this.active) this.update(dt, now);
      this.draw(now);
      requestAnimationFrame(this.loop.bind(this));
    },

    update(dt, now) {
      const gs = this.gs;
      if (!gs) return;
      const me = gs.players[this.meId];
      if (!me) return;
      const playable = gs.phase === 'play' && !this.modal;

      let dx = 0, dy = 0;
      if (playable) {
        if (this.input.joy.active) { dx += this.input.joy.dx; dy += this.input.joy.dy; }
        if (this.pressed('arrowleft', 'a')) dx -= 1;
        if (this.pressed('arrowright', 'd')) dx += 1;
        if (this.pressed('arrowup', 'w')) dy -= 1;
        if (this.pressed('arrowdown', 's')) dy += 1;
      }
      const len = Math.hypot(dx, dy);
      let moving = false;
      if (len > 0.12) {
        dx /= len; dy /= len;
        const sp = 132 * (gs.settings.speed || 1) * (me.alive ? 1 : 0.85);
        const ghost = !me.alive;
        const r = 10;
        const nx = this.me.x + dx * sp * dt;
        const ny = this.me.y + dy * sp * dt;
        if (ghost) { this.me.x = nx; this.me.y = ny; }
        else {
          if (MD.canStand(nx, this.me.y, r)) this.me.x = nx;
          if (MD.canStand(this.me.x, ny, r)) this.me.y = ny;
        }
        this.me.dir = Math.atan2(dy, dx);
        moving = true;
        this.me.anim += dt * 9;
        if (Math.sin(this.me.anim) > 0.94) Sfx.step();
      } else {
        this.me.anim += dt * 1.5;
      }
      if (this.me.moving !== moving) {
        this.me.moving = moving;
        if (!moving) this.updateHud();   // 멈추면 즉시 상호작용 표시 갱신
      }

      // 원격 보간
      this.remotes.forEach((p) => {
        const k = 1 - Math.exp(-dt * 14);
        p.x += (p.tx - p.x) * k;
        p.y += (p.ty - p.y) * k;
        let dd = p.tdir - p.dir;
        while (dd > Math.PI) dd -= Math.PI * 2;
        while (dd < -Math.PI) dd += Math.PI * 2;
        p.dir += dd * Math.min(1, dt * 12);
        p.anim += dt * (p.moving ? 9 : 1.5);
      });

      // 카메라
      const ck = 1 - Math.exp(-dt * 8);
      this.cam.x += (this.me.x - this.cam.x) * ck;
      this.cam.y += (this.me.y - this.cam.y) * ck;

      // 내 위치 브로드캐스트 (10Hz)
      const meP = this.me;
      if (gs.phase === 'play' && now - this.lastPublish > 100) {
        this.lastPublish = now;
        global.App.sendPos(meP.x, meP.y, +meP.dir.toFixed(2), meP.moving);
      }

      if (!this._hudAt || now - this._hudAt > 90) { this._hudAt = now; this.updateHud(); }
      this.updateEffects(dt);
    },

    updateEffects(dt) {
      if (this.shakeAmt) this.shakeAmt = Math.max(0, this.shakeAmt - dt * 40);
      this.effects = this.effects.filter((e) => (e.t += dt) < e.life);
      if (this.flash) { this.flash.t += dt; if (this.flash.t >= this.flash.life) this.flash = null; }
    },

    addEffect(type, x, y, extra) {
      this.effects.push(Object.assign({ type, x, y, t: 0, life: 0.9 }, extra || {}));
    },

    addBurst(x, y, color) {
      this.effects.push({ type: 'burst', x, y, t: 0, life: 0.8, color: color || '#ff5470' });
    },

    flashScreen(rgb, life, alpha) {
      this.flash = { rgb: rgb || '255,61,94', life: life || 0.45, a: alpha || 0.3, t: 0 };
    },

    /* ---------------- 위치 동기화 수신 ---------------- */
    onRemote(p) {
      if (!p || p.id === this.meId) return;
      let r = this.remotes.get(p.id);
      if (!r) {
        r = { id: p.id, x: p.x, y: p.y, tx: p.x, ty: p.y, dir: p.dir || 0, tdir: p.dir || 0, moving: false, anim: 0 };
        this.remotes.set(p.id, r);
      }
      r.tx = p.x; r.ty = p.y; r.tdir = p.dir || 0; r.moving = !!p.moving;
    },

    /* ---------------- 근접 판정 ---------------- */
    distTo(x, y) { return Math.hypot(this.me.x - x, this.me.y - y); },

    nearTask() {
      if (!this.gs || this.gs.phase !== 'play') return null;
      const done = this.gs.tasks || {};
      const me = this.gs.players[this.meId];
      for (const t of MD.TASKS) {
        if (done[t.id] || done[t.id] === this.meId) continue;
        if (this.distTo(t.tx * TS + 12, t.ty * TS + 12) < 46) return t;
      }
      return null;
    },

    nearBody() {
      if (!this.gs) return null;
      const me = this.gs.players[this.meId];
      if (!me || !me.alive) return null;
      for (const b of this.gs.bodies) if (this.distTo(b.x, b.y) < 62) return b;
      return null;
    },

    nearEmergency() {
      if (!this.gs || this.gs.phase !== 'play') return false;
      return this.distTo(MD.EMERGENCY.x, MD.EMERGENCY.y) < MD.EMERGENCY.r;
    },

    nearFix() {
      if (!this.gs || !this.gs.sabotage) return false;
      const me = this.gs.players[this.meId];
      if (!me || me.role !== 'crew' || !me.alive) return false;
      const t = MD.TASKS.find((x) => x.id === 't_wire');
      return this.distTo(t.tx * TS + 12, t.ty * TS + 12) < 60;
    },

    nearVent() {
      if (!this.gs) return null;
      const me = this.gs.players[this.meId];
      if (!me || me.role !== 'imp' || !me.alive) return null;
      for (const v of MD.VENTS) {
        const x = v.tx * TS + 12, y = v.ty * TS + 12;
        if (this.distTo(x, y) < 40) return v;
      }
      return null;
    },

    killTarget() {
      if (!this.gs) return null;
      const me = this.gs.players[this.meId];
      if (!me || me.role !== 'imp' || !me.alive) return null;
      let best = null, bd = 78;
      Object.values(this.gs.players).forEach((p) => {
        if (!p.alive || p.id === this.meId) return;
        const r = this.remotes.get(p.id);
        if (!r) return;
        const d = this.distTo(r.x, r.y);
        if (d < bd) { bd = d; best = p; }
      });
      return best;
    },

    /* ---------------- HUD ---------------- */
    syncHud() {
      const gs = this.gs;
      if (!gs) return;
      const me = gs.players[this.meId];
      this.updateHud(true);
      const chip = document.getElementById('phase-chip');
      const alarm = document.getElementById('alarm-banner');
      if (gs.sabotage) {
        chip.classList.remove('hidden');
        chip.textContent = '⚠ 조명 꺼짐';
        alarm.classList.remove('hidden');
        document.getElementById('alarm-text').textContent = '비상 · 조명 계통 손상';
      } else {
        chip.classList.add('hidden');
        alarm.classList.add('hidden');
      }
      const killers = document.getElementById('btn-kill');
      killers.classList.toggle('hidden', !(me && me.role === 'imp' && me.alive && gs.phase === 'play'));
    },

    zoneNow() {
      if (!this.gs) return null;
      const id = MD.zoneAt(this.me.x, this.me.y);
      return id ? MD.roomOf(id) : null;
    },

    // 가장 가까운 남은 미션
    nearestTask() {
      const gs = this.gs;
      if (!gs) return null;
      const done = gs.tasks || {};
      let best = null, bd = Infinity;
      MD.TASKS.forEach((t) => {
        if (done[t.id]) return;
        const d = Math.hypot(this.me.x - (t.tx * TS + 12), this.me.y - (t.ty * TS + 12));
        if (d < bd) { bd = d; best = t; }
      });
      return best ? { task: best, dist: bd } : null;
    },

    updateHud(force) {
      const gs = this.gs;
      if (!gs) return;
      const me = gs.players[this.meId];
      const play = gs.phase === 'play';
      const alive = me && me.alive;
      const bTask = document.getElementById('btn-mission');
      const bReport = document.getElementById('btn-report');
      const bEmerg = document.getElementById('btn-emergency');
      const bKill = document.getElementById('btn-kill');
      const bSab = document.getElementById('btn-sab');
      const bVent = document.getElementById('btn-vent');
      const bFix = document.getElementById('btn-fix');
      bTask.classList.toggle('hidden', !play || !me || me.role === 'imp');
      bReport.classList.toggle('hidden', !(play && alive && this.nearBody()));
      bEmerg.classList.toggle('hidden', !(play && alive && this.nearEmergency()));
      bKill.classList.toggle('hidden', !(play && me && me.role === 'imp' && alive));
      bSab.classList.toggle('hidden', !(play && me && me.role === 'imp' && alive));
      bVent.classList.toggle('hidden', !(play && this.nearVent()));
      bFix.classList.toggle('hidden', !(play && this.nearFix()));

      if (me && me.role === 'imp' && alive) {
        const now = Date.now() + (global.App.clockOffset || 0);
        const cd = Math.max(0, (gs.killReady[this.meId] || 0) - now);
        bKill.disabled = cd > 0;
        bKill.textContent = cd > 0 ? Math.ceil(cd / 1000) + '초' : '처치';
        const scd = Math.max(0, (gs.sabReady[this.meId] || 0) - now);
        bSab.disabled = scd > 0 || !!gs.sabotage;
        bSab.textContent = gs.sabotage ? '방해중' : (scd > 0 ? Math.ceil(scd / 1000) + '초' : '방해');
      }

      // 상호작용 가능 표시(발광·바운스)
      const t = play ? this.nearTask() : null;
      if (!!t !== !!this._taskReady) {
        this._taskReady = !!t;
        bTask.classList.toggle('ready', !!t);
        if (t) { bTask.classList.remove('bump'); void bTask.offsetWidth; bTask.classList.add('bump'); this.haptic(12); }
      }
      bTask.textContent = t ? '미션!' : '미션';

      // 구역 배지
      const room = this.zoneNow();
      const zid = room ? room.id : 'hall';
      if (this._zoneId !== zid || force) {
        this._zoneId = zid;
        const pal = SpaceArt.PAL[zid] || SpaceArt.PAL.hall;
        const badge = document.getElementById('zone-badge');
        document.getElementById('zone-icon').textContent = room ? room.icon : '🛰';
        document.getElementById('zone-name').textContent = room ? room.name : '연결 복도';
        badge.classList.remove('changed'); void badge.offsetWidth; badge.classList.add('changed');
        badge.style.borderColor = SpaceArt.rgba(pal.glow, 0.45);
        badge.style.boxShadow = `0 6px 18px rgba(0,0,0,.4), inset 0 0 18px ${SpaceArt.rgba(pal.glow, 0.14)}`;
      }

      // 미션 게이지
      if (this._tasksDone !== gs.tasksDone || force) {
        this._tasksDone = gs.tasksDone;
        document.getElementById('task-progress').textContent = `${gs.tasksDone}/${gs.tasksTotal}`;
        const pct = gs.tasksTotal ? (gs.tasksDone / gs.tasksTotal) * 100 : 0;
        document.getElementById('taskbar-fill').style.width = pct + '%';
        document.getElementById('tb-left').textContent = gs.tasksDone >= gs.tasksTotal ? '완료!' : `${gs.tasksTotal - gs.tasksDone}개 남음`;
      }

      // 길 안내 스트립
      const hint = document.getElementById('hint-strip');
      const arrow = document.getElementById('hint-arrow');
      const hintText = document.getElementById('hint-text');
      if (hint) {
        if (!play || !me) {
          hint.classList.add('hidden');
        } else if (me.role === 'imp') {
          hint.classList.remove('hidden');
          hint.classList.add('calm');
          arrow.style.transform = 'rotate(0deg)';
          arrow.textContent = '👁';
          const aliveCrew = Object.values(gs.players).filter((p) => p.alive && p.role === 'crew').length;
          hintText.textContent = `크루 ${aliveCrew}명 · 방해는 전기실에서 복구돼요`;
        } else {
          hint.classList.remove('hidden');
          hint.classList.toggle('calm', !t);
          const tsk = t ? { task: t, dist: 0 } : this.nearestTask();
          const focus = gs.sabotage ? MD.TASKS.find((x) => x.id === 't_wire') : (tsk && tsk.task);
          if (focus) {
            const fx = focus.tx * TS + 12, fy = focus.ty * TS + 12;
            const ang = Math.atan2(fy - this.me.y, fx - this.me.x);
            arrow.textContent = '➜';
            arrow.style.transform = `rotate(${(ang * 180 / Math.PI) + 90}deg)`;
            const room2 = MD.roomOf(focus.room);
            const dist = Math.round(Math.hypot(fx - this.me.x, fy - this.me.y) / TS);
            hintText.textContent = gs.sabotage
              ? `복구! 전기실 배전반 · ${dist}m`
              : `${focus.short} · ${room2 ? room2.name : ''} · ${dist}m`;
            hint.classList.toggle('urgent', !!gs.sabotage);
          } else {
            arrow.textContent = '✓';
            arrow.style.transform = 'rotate(0deg)';
            hintText.textContent = '모든 미션 완료! 임포스터를 찾으세요';
          }
        }
      }

      // 경보 남은 시간
      if (gs.sabotage) {
        const now2 = Date.now() + (global.App.clockOffset || 0);
        const left = Math.max(0, Math.ceil((gs.sabotage.endsAt - now2) / 1000));
        const el = document.getElementById('alarm-timer');
        if (el) el.textContent = left;
      }

      // 미니맵 (8Hz)
      const now3 = performance.now();
      if (!this._mmAt || now3 - this._mmAt > 120) {
        this._mmAt = now3;
        this.drawMinimap();
      }
    },

    haptic(ms) {
      try { if (navigator.vibrate) navigator.vibrate(ms); } catch (e) {}
    },

    drawMinimap() {
      const cv = this.mmCv;
      if (!cv || !this.gs) return;
      const dpr = Math.min(2, global.devicePixelRatio || 1);
      const w = 56, h = 42;
      if (cv.width !== w * dpr) { cv.width = w * dpr; cv.height = h * dpr; }
      const x = cv.getContext('2d');
      x.setTransform(dpr, 0, 0, dpr, 0, 0);
      const gs = this.gs;
      SpaceArt.drawMini(x, w, h, {
        tasks: MD.TASKS.map((t) => ({ tx: t.tx, ty: t.ty, done: !!gs.tasks[t.id] })),
        bodies: gs.bodies,
        me: { x: this.me.x, y: this.me.y, dir: this.me.dir }
      });
    },

    drawBigMap() {
      const cv = document.getElementById('mm-big');
      if (!cv || !this.gs) return;
      const dpr = Math.min(2, global.devicePixelRatio || 1);
      const w = 330, h = 242;
      cv.width = w * dpr; cv.height = h * dpr;
      cv.style.width = w + 'px'; cv.style.height = h + 'px';
      const x = cv.getContext('2d');
      x.setTransform(dpr, 0, 0, dpr, 0, 0);
      const gs = this.gs;
      SpaceArt.drawMini(x, w, h, {
        labels: true,
        tasks: MD.TASKS.map((t) => ({ tx: t.tx, ty: t.ty, done: !!gs.tasks[t.id] })),
        bodies: gs.bodies,
        me: { x: this.me.x, y: this.me.y, dir: this.me.dir }
      });
    },

    /* ---------------- 액션 ---------------- */
    tryMission() {
      const gs = this.gs;
      if (!gs || gs.phase !== 'play' || this.modal) return;
      const meP = gs.players[this.meId];
      if (meP && meP.role === 'imp') return;   // 임포스터에게는 미션이 없다
      const t = this.nearTask();
      if (!t) {
        const left = MD.TASKS.filter((x) => !gs.tasks[x.id]);
        global.App.toast(left.length ? `미션 위치로 가 보세요 (${left.length}개 남음)` : '모든 미션이 끝났어요!');
        return;
      }
      this.modal = true;
      Missions.open(t.kind, {
        onDone: () => {
          this.modal = false;
          global.App.sendEvent({ type: 'task', task: t.id });
          this.addEffect('ring', t.tx * TS + 12, t.ty * TS + 12, { life: 1.2, color: '#6ff0c6' });
          this.addBurst(t.tx * TS + 12, t.ty * TS + 12, '#6ff0c6');
          const tb = document.querySelector('.taskbar');
          if (tb) { tb.classList.remove('flash'); void tb.offsetWidth; tb.classList.add('flash'); }
          global.App.toast('미션 완료!');
        }
      });
      const closeBtn = document.getElementById('btn-mission-close');
      closeBtn.onclick = () => { this.modal = false; Missions.close(); };
    },

    tryReport() {
      const gs = this.gs;
      if (!gs || gs.phase !== 'play') return;
      const b = this.nearBody();
      if (!b) return;
      global.App.sendEvent({ type: 'report', body: b.id });
      Sfx.alarm();
    },

    tryEmergency() {
      const gs = this.gs;
      if (!gs || gs.phase !== 'play') return;
      if (!this.nearEmergency()) { global.App.toast('식당 회의실로 가야 해요'); return; }
      global.App.sendEvent({ type: 'emergency' });
      Sfx.alarm();
    },

    tryKill() {
      const gs = this.gs;
      if (!gs || gs.phase !== 'play') return;
      const me = gs.players[this.meId];
      if (!me || me.role !== 'imp') return;
      const t = this.killTarget();
      if (!t) { global.App.toast('가까이 있는 크루가 없어요'); return; }
      global.App.sendEvent({ type: 'kill', target: t.id });
    },

    tryFix() {
      if (!this.nearFix()) { global.App.toast('전기실 배전반으로 가야 해요'); return; }
      global.App.sendEvent({ type: 'fix' });
      this.addEffect('ring', MD.EMERGENCY.x, MD.EMERGENCY.y, { life: 0.1, color: '#ffd84d' });
      global.App.toast('조명 복구 중…');
    },

    trySabotage() {
      global.App.sendEvent({ type: 'sabotage' });
    },

    tryVent() {
      const v = this.nearVent();
      if (!v) return;
      const idx = MD.VENTS.findIndex((x) => x.id === v.id);
      const next = MD.VENTS[(idx + 1) % MD.VENTS.length];
      this.me.x = next.tx * TS + 12;
      this.me.y = next.ty * TS + 12;
      global.App.sendPos(this.me.x, this.me.y, this.me.dir, 0);
      Sfx.pop();
      global.App.toast('환풍구로 이동!');
    },

    /* ---------------- 맵 프리렌더 ---------------- */
    buildMap() {
      this.mapCanvas = SpaceArt.buildBase();
      return this.mapCanvas;
    },


    /* ---------------- 그리기 ---------------- */
    draw(now) {
      const ctx = this.ctx;
      if (!ctx) return;
      const w = this.w, h = this.h;
      ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = '#04060d';
      ctx.fillRect(0, 0, w, h);
      if (!this.gs) return;

      // 카메라
      let camX = this.cam.x - w / 2, camY = this.cam.y - h / 2;
      camX = Math.max(-40, Math.min(MD.WORLD.w - w + 40, camX));
      camY = Math.max(-40, Math.min(MD.WORLD.h - h + 40, camY));
      if (this.shakeAmt) {
        camX += (Math.random() - 0.5) * this.shakeAmt;
        camY += (Math.random() - 0.5) * this.shakeAmt;
      }
      const gs = this.gs;
      const me = gs.players[this.meId];
      const dim = (gs.sabotage && me && me.role === 'crew') ? 0.45 : 1;

      ctx.save();
      ctx.translate(-camX, -camY);
      ctx.drawImage(this.mapCanvas, 0, 0);
      SpaceArt.drawDynamic(ctx, now, { x: camX, y: camY, w, h }, dim);

      // 비상 회의 테이블
      this.drawTable(ctx, now);

      // 미션 표시(홀로그램 비컨)
      MD.TASKS.forEach((t) => {
        if (gs.tasks[t.id]) return;
        this.drawBeacon(ctx, t, now);
      });

      // 벤트 (임포스터만)
      if (me && me.role === 'imp') {
        MD.VENTS.forEach((v) => {
          const x = v.tx * TS + 12, y = v.ty * TS + 12;
          const p = 0.5 + 0.5 * Math.sin(now / 420 + x);
          ctx.save();
          ctx.fillStyle = 'rgba(24,34,52,.92)';
          SpaceArt.round(ctx, x - 13, y - 10, 26, 20, 5); ctx.fill();
          ctx.strokeStyle = `rgba(111,240,198,${0.55 + p * 0.35})`; ctx.lineWidth = 1.4;
          SpaceArt.round(ctx, x - 13, y - 10, 26, 20, 5); ctx.stroke();
          for (let i = -1; i <= 1; i++) {
            ctx.beginPath(); ctx.moveTo(x - 8, y + i * 5); ctx.lineTo(x + 8, y + i * 5); ctx.stroke();
          }
          ctx.restore();
        });
      }

      // 시체
      gs.bodies.forEach((b) => this.drawBody(ctx, b, now));

      // 플레이어 (y 정렬)
      const list = [];
      Object.values(gs.players).forEach((p) => {
        if (p.id === this.meId) {
          list.push({ p, x: this.me.x, y: this.me.y, dir: this.me.dir, moving: this.me.moving, anim: this.me.anim });
        } else {
          const r = this.remotes.get(p.id);
          if (!r) return;
          list.push({ p, x: r.x, y: r.y, dir: r.dir, moving: r.moving, anim: r.anim });
        }
      });
      list.sort((a, b) => a.y - b.y);
      list.forEach((it) => this.drawPlayer(ctx, it, now));

      // 이펙트
      this.effects.forEach((e) => {
        const k = e.t / e.life;
        ctx.save();
        if (e.type === 'burst') {
          ctx.globalAlpha = Math.max(0, 1 - k);
          ctx.fillStyle = e.color || '#ff5470';
          for (let i = 0; i < 12; i++) {
            const a = (i / 12) * Math.PI * 2 + 0.26;
            const r = 8 + k * (28 + (i % 3) * 9);
            ctx.beginPath();
            ctx.arc(e.x + Math.cos(a) * r, e.y + Math.sin(a) * r, 3.2 * (1 - k) + 0.5, 0, 7);
            ctx.fill();
          }
          ctx.restore();
          return;
        }
        ctx.globalAlpha = 1 - k;
        ctx.strokeStyle = e.color || '#6ff0c6'; ctx.lineWidth = 3.5 * (1 - k) + 1;
        ctx.beginPath(); ctx.arc(e.x, e.y, 10 + k * 46, 0, 7); ctx.stroke();
        ctx.restore();
      });

      ctx.restore();

      // 시야 / 조명
      this.drawVision(ctx, camX, camY, me);

      // 사보타주 분위기
      if (gs.sabotage) this.drawSabotageFx(ctx, w, h, me, now);

      // 처치·피격 순간 플래시
      if (this.flash) {
        const k = Math.min(1, this.flash.t / this.flash.life);
        ctx.save();
        ctx.fillStyle = `rgba(${this.flash.rgb},${(1 - k) * this.flash.a})`;
        ctx.fillRect(0, 0, w, h);
        ctx.restore();
      }

      // 아주 옅은 스캔라인 (화면 질감)
      ctx.save();
      ctx.globalAlpha = 0.05;
      ctx.fillStyle = '#9fd2ff';
      for (let y = 0; y < h; y += 3) ctx.fillRect(0, y, w, 1);
      ctx.restore();

      // 비네트
      const vg = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.42, w / 2, h / 2, Math.max(w, h) * 0.78);
      vg.addColorStop(0, 'rgba(0,0,0,0)');
      vg.addColorStop(1, 'rgba(0,0,0,.42)');
      ctx.fillStyle = vg;
      ctx.fillRect(0, 0, w, h);
    },

    drawBeacon(ctx, t, now) {
      const x = t.tx * TS + 12, y = t.ty * TS + 12;
      const pulse = 0.5 + 0.5 * Math.sin(now / 380 + x * 0.01);
      ctx.save();
      // 바닥 링
      ctx.strokeStyle = `rgba(255,216,77,${0.30 + pulse * 0.45})`;
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.ellipse(x, y + 6, 20 + pulse * 5, 12 + pulse * 3, 0, 0, 7); ctx.stroke();
      // 빛 기둥
      const g = ctx.createLinearGradient(0, y - 54, 0, y + 6);
      g.addColorStop(0, 'rgba(255,216,77,0)');
      g.addColorStop(0.65, `rgba(255,216,77,${0.05 + pulse * 0.035})`);
      g.addColorStop(1, `rgba(255,216,77,${0.12 + pulse * 0.06})`);
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(x - 12, y + 6); ctx.lineTo(x + 12, y + 6);
      ctx.lineTo(x + 5, y - 54); ctx.lineTo(x - 5, y - 54);
      ctx.closePath(); ctx.fill();
      // 홀로그램 마커
      const my = y - 34 - Math.sin(now / 420) * 3;
      ctx.translate(x, my);
      ctx.rotate(Math.PI / 4);
      ctx.fillStyle = 'rgba(255,216,77,.95)';
      ctx.fillRect(-8, -8, 16, 16);
      ctx.strokeStyle = 'rgba(255,255,255,.85)'; ctx.lineWidth = 1.4;
      ctx.strokeRect(-8, -8, 16, 16);
      ctx.rotate(-Math.PI / 4);
      ctx.fillStyle = '#3a2a00';
      ctx.font = '900 11px sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(t.id === 't_wire' ? '⚡' : t.id === 't_pad' ? '#' : t.id === 't_gauge' ? '◎' : t.id === 't_const' ? '★' : '▼', 0, 0.5);
      ctx.restore();
      // 이름 칩
      ctx.save();
      ctx.font = '800 9.5px -apple-system,"Apple SD Gothic Neo",sans-serif';
      const label = t.short;
      const tw = ctx.measureText(label).width + 12;
      SpaceArt.round(ctx, x - tw / 2, y + 16, tw, 15, 7);
      ctx.fillStyle = 'rgba(10,14,26,.82)';
      ctx.fill();
      ctx.strokeStyle = `rgba(255,216,77,${0.35 + pulse * 0.4})`;
      ctx.lineWidth = 1; ctx.stroke();
      ctx.fillStyle = '#ffe9a8';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(label, x, y + 24);
      ctx.restore();
    },

    drawTable(ctx, now) {
      const x = MD.EMERGENCY.x, y = MD.EMERGENCY.y;
      const pulse = 0.5 + 0.5 * Math.sin(now / 420);
      ctx.save();
      // 그림자
      ctx.fillStyle = 'rgba(0,0,0,.45)';
      ctx.beginPath(); ctx.ellipse(x, y + 7, 44, 30, 0, 0, 7); ctx.fill();
      // 원형 홀로 테이블
      const g = ctx.createRadialGradient(x - 10, y - 12, 4, x, y, 44);
      g.addColorStop(0, '#3b4a68');
      g.addColorStop(0.6, '#232d44');
      g.addColorStop(1, '#101724');
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.ellipse(x, y, 42, 29, 0, 0, 7); ctx.fill();
      ctx.strokeStyle = 'rgba(120,190,255,.45)';
      ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.ellipse(x, y, 42, 29, 0, 0, 7); ctx.stroke();
      // 홀로그램 링
      ctx.strokeStyle = rgba_md('#54c8ff', 0.35 + pulse * 0.3);
      ctx.setLineDash([6, 8]);
      ctx.lineDashOffset = -now / 40;
      ctx.beginPath(); ctx.ellipse(x, y, 32, 21, 0, 0, 7); ctx.stroke();
      ctx.setLineDash([]);
      // 비상 버튼
      ctx.fillStyle = '#ff3d5e';
      ctx.beginPath(); ctx.arc(x, y, 13 + pulse * 1.5, 0, 7); ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,.35)';
      ctx.beginPath(); ctx.ellipse(x - 3, y - 4, 5, 3.4, -0.5, 0, 7); ctx.fill();
      const gl = ctx.createRadialGradient(x, y, 2, x, y, 34);
      gl.addColorStop(0, `rgba(255,61,94,${0.35 + pulse * 0.2})`);
      gl.addColorStop(1, 'rgba(255,61,94,0)');
      ctx.fillStyle = gl;
      ctx.beginPath(); ctx.arc(x, y, 34, 0, 7); ctx.fill();
      // 라벨
      ctx.font = '900 8.5px -apple-system,sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillStyle = '#ffd9e2';
      ctx.fillText('긴급회의', x, y + 21);
      ctx.restore();
    },

    drawSabotageFx(ctx, w, h, me, now) {
      const pulse = 0.5 + 0.5 * Math.sin(now / 240);
      const g = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.25, w / 2, h / 2, Math.max(w, h) * 0.72);
      g.addColorStop(0, 'rgba(255,20,60,0)');
      g.addColorStop(1, `rgba(255,20,60,${0.10 + pulse * 0.16})`);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
      // 위/아래 경고등
      ctx.fillStyle = `rgba(255,60,90,${0.16 + pulse * 0.30})`;
      ctx.fillRect(0, 0, w, 3);
      ctx.fillRect(0, h - 3, w, 3);
    },

    drawBody(ctx, b, now) {
      ctx.save();
      ctx.translate(b.x, b.y + 6);
      ctx.fillStyle = 'rgba(0,0,0,.4)';
      ctx.beginPath(); ctx.ellipse(0, 2, 24, 10, 0, 0, 7); ctx.fill();
      ctx.rotate(Math.PI / 2);
      Crew3D.draw(ctx, this.colorOf(b.of), this.hatOf(b.of), 'idle', Math.PI * 0.5, 0, 6, 0.5);
      ctx.restore();
      const p = 0.5 + 0.5 * Math.sin(now / 250);
      ctx.save();
      // 붉은 표식
      const g = ctx.createRadialGradient(b.x, b.y, 2, b.x, b.y, 30);
      g.addColorStop(0, `rgba(255,60,90,${0.30 + p * 0.2})`);
      g.addColorStop(1, 'rgba(255,60,90,0)');
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(b.x, b.y, 30, 0, 7); ctx.fill();
      ctx.globalAlpha = 0.65 + 0.35 * p;
      ctx.font = '900 17px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#ff6f8a';
      ctx.fillText('❗', b.x, b.y - 28);
      ctx.restore();
    },

    colorOf(id) { const p = this.gs && this.gs.players[id]; return p ? p.color : 'red'; },
    hatOf(id) { const p = this.gs && this.gs.players[id]; return p ? p.hat : 'none'; },

    drawPlayer(ctx, it, now) {
      const p = it.p;
      const me = this.gs.players[this.meId];
      const isImp = me && me.role === 'imp';
      const dead = !p.alive;
      // 그림자
      ctx.save();
      ctx.globalAlpha = dead ? 0.14 : 0.34;
      ctx.fillStyle = '#000';
      ctx.beginPath();
      ctx.ellipse(it.x, it.y + 1, 12, 5, 0, 0, 7);
      ctx.fill();
      ctx.restore();

      const yaw = it.dir - Math.PI / 2;
      const bob = it.moving ? Math.abs(Math.sin(it.anim)) * 2.4 : Math.sin(it.anim * 1.6) * 1.1;
      ctx.save();
      if (dead) ctx.globalAlpha = 0.45;
      if (p.id === this.meId && !it.moving) {
        ctx.save();
        ctx.globalAlpha = 0.55;
        ctx.strokeStyle = '#7ff0d6';
        ctx.lineWidth = 2;
        ctx.setLineDash([5, 6]);
        ctx.lineDashOffset = -now / 60;
        ctx.beginPath(); ctx.arc(it.x, it.y - 12, 18, 0, 7); ctx.stroke();
        ctx.restore();
      }
      Crew3D.draw(ctx, p.color, p.hat, it.moving ? 'walk' : 'idle', yaw, it.x, it.y - bob, 0.5);
      if (dead) {
        ctx.globalAlpha = 0.8;
        ctx.font = '13px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('👻', it.x, it.y - 48);
      }
      ctx.restore();

      if (!dead) {
        const label = p.name || '?';
        ctx.save();
        ctx.font = '800 10px -apple-system,"Apple SD Gothic Neo",sans-serif';
        const tw = ctx.measureText(label).width + 12;
        SpaceArt.round(ctx, it.x - tw / 2, it.y - 70, tw, 15, 7);
        ctx.fillStyle = 'rgba(6,10,20,.78)';
        ctx.fill();
        ctx.strokeStyle = 'rgba(255,255,255,.14)';
        ctx.lineWidth = 1; ctx.stroke();
        ctx.fillStyle = '#fff';
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(label, it.x, it.y - 62.5);
        ctx.restore();
      }
      if (isImp && p.role === 'imp' && p.id !== this.meId) {
        ctx.save();
        ctx.font = '900 12px sans-serif'; ctx.textAlign = 'center';
        ctx.fillStyle = '#ff6f8a';
        ctx.fillText('▼', it.x, it.y - 78);
        ctx.restore();
      }
    },

    drawVision(ctx, camX, camY, me) {
      const gs = this.gs;
      if (!me || !me.alive) return;   // 유령은 모두 보임
      let radius = me.role === 'imp' ? 350 : 290;
      if (gs.sabotage && me.role === 'crew') radius = 150;
      const sx = this.me.x - camX, sy = this.me.y - camY;
      const dpr = this.dpr;
      const W = Math.round(this.w * dpr), H = Math.round(this.h * dpr);

      if (!this.fog || this.fog.width !== W || this.fog.height !== H) {
        this.fog = document.createElement('canvas');
        this.fog.width = W;
        this.fog.height = H;
      }
      const fx = this.fog.getContext('2d');
      fx.setTransform(dpr, 0, 0, dpr, 0, 0);
      fx.clearRect(0, 0, this.w, this.h);
      // 어둠
      const darkA = gs.sabotage && me.role === 'crew' ? 0.965 : 0.90;
      fx.fillStyle = `rgba(2,4,10,${darkA})`;
      fx.fillRect(0, 0, this.w, this.h);

      // 시야 폴리곤 (벽에 가려짐)
      const rays = 132;
      fx.globalCompositeOperation = 'destination-out';
      fx.beginPath();
      for (let i = 0; i <= rays; i++) {
        const a = (i / rays) * Math.PI * 2;
        const d = MD.ray(this.me.x, this.me.y, a, radius);
        const px = sx + Math.cos(a) * d, py = sy + Math.sin(a) * d;
        if (i === 0) fx.moveTo(px, py); else fx.lineTo(px, py);
      }
      fx.closePath();
      const g = fx.createRadialGradient(sx, sy, radius * 0.16, sx, sy, radius);
      g.addColorStop(0, 'rgba(0,0,0,1)');
      g.addColorStop(0.44, 'rgba(0,0,0,1)');
      g.addColorStop(0.66, 'rgba(0,0,0,0.92)');
      g.addColorStop(0.82, 'rgba(0,0,0,0.62)');
      g.addColorStop(0.93, 'rgba(0,0,0,0.22)');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      fx.fillStyle = g;
      fx.fill();
      fx.globalCompositeOperation = 'source-over';

      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.drawImage(this.fog, 0, 0);
      ctx.restore();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      // 따뜻한 빛 번짐
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      const lg = ctx.createRadialGradient(sx, sy, 0, sx, sy, radius * 0.62);
      lg.addColorStop(0, 'rgba(110,180,255,.055)');
      lg.addColorStop(0.6, 'rgba(90,150,255,.02)');
      lg.addColorStop(1, 'rgba(90,150,255,0)');
      ctx.fillStyle = lg;
      ctx.beginPath(); ctx.arc(sx, sy, radius * 0.62, 0, 7); ctx.fill();
      ctx.restore();
    },

    /* ---------------- 추방 연출 ---------------- */
    startEject(gs) {
      const info = gs.ejectInfo;
      const cv = document.getElementById('eject-cv');
      const title = document.getElementById('eject-title');
      const desc = document.getElementById('eject-desc');
      const ov = document.getElementById('ov-eject');
      ov.classList.remove('hidden');
      Sfx.eject();
      if (!info || !info.ejected) {
        title.textContent = '아무도 추방되지 않았어요';
        desc.textContent = info && info.tie ? '투표가 동점이었어요' : '모두 건너뛰기를 골랐어요';
      } else {
        title.textContent = info.name + ' 추방!';
        desc.textContent = info.role === 'imp' ? '임포스터가 맞았어요! 🎉' : '크루원이었어요… 😢';
      }
      const ctx = cv.getContext('2d');
      const start = performance.now();
      const dur = 4200;
      const draw = (t) => {
        const k = Math.min(1, (t - start) / dur);
        ctx.clearRect(0, 0, 320, 320);
        // 별
        for (let i = 0; i < 60; i++) {
          const x = (i * 73 % 320), y = ((i * 131 + k * 120) % 320);
          ctx.fillStyle = `rgba(200,220,255,${0.2 + 0.5 * Math.abs(Math.sin(i + k * 6))})`;
          ctx.fillRect(x, y, 1.6, 1.6);
        }
        if (info && info.ejected) {
          const cx = 40 + k * 250, cy = 235 - Math.sin(k * Math.PI) * 130;
          ctx.save();
          // 잔별 트레일
          ctx.globalAlpha = 0.5;
          for (let i = 0; i < 6; i++) {
            ctx.fillStyle = 'rgba(255,220,240,' + (0.35 - i * 0.05) + ')';
            ctx.beginPath();
            ctx.arc(cx - 14 - i * 10, cy + 26 + i * 4, 4 - i * 0.4, 0, 7);
            ctx.fill();
          }
          ctx.globalAlpha = 1;
          // 잔광
          const halo = ctx.createRadialGradient(cx, cy, 4, cx, cy, 70);
          halo.addColorStop(0, 'rgba(180,220,255,.22)');
          halo.addColorStop(1, 'rgba(180,220,255,0)');
          ctx.fillStyle = halo;
          ctx.beginPath(); ctx.arc(cx, cy, 70, 0, 7); ctx.fill();
          // 속도선
          ctx.strokeStyle = 'rgba(200,225,255,.35)';
          ctx.lineWidth = 1.4;
          for (let i = 0; i < 5; i++) {
            const ly2 = cy + (i - 2) * 13;
            ctx.beginPath(); ctx.moveTo(cx - 40 - i * 16, ly2); ctx.lineTo(cx - 8 - i * 6, ly2); ctx.stroke();
          }
          ctx.translate(cx, cy);
          ctx.rotate(Math.sin(k * Math.PI * 2) * 0.35);   // 우주에서 살짝 흔들리며
          Crew3D.draw(ctx, info.color || 'red', info.hat || 'none', 'idle', k * Math.PI * 2, 0, 26, 1.5, 2);
          ctx.restore();
        }
        if (k < 1) requestAnimationFrame(draw);
        else {
          setTimeout(() => {
            ov.classList.add('hidden');
            if (gs.phase === 'play' || gs.phase === 'end') global.App.onEjectDone();
          }, 300);
        }
      };
      requestAnimationFrame(draw);
    },

    reset() {
      this.gs = null;
      this.remotes.clear();
      this.effects = [];
      this._zoneId = null;
      this._tasksDone = null;
      this._taskReady = false;
      this.flash = null;
      const alarm = document.getElementById('alarm-banner');
      if (alarm) alarm.classList.add('hidden');
      this.me = { x: MD.SPAWN.x, y: MD.SPAWN.y, dir: Math.PI / 2, moving: false, anim: 0 };
    }
  };

  global.Game = Game;
})(window);
