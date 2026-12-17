/* 인게임 엔진 — 이동/충돌/시야/렌더링/버튼 */
(function (global) {
  'use strict';

  const MD = global.MapData;
  const TS = MD.TS;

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
      if (prev && prev.phase === 'play' && gs.phase === 'play' && prev.bodies.length < gs.bodies.length) {
        Sfx.kill();
        this.shake(12);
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
      this.me.moving = moving;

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

      this.updateHud();
      this.updateEffects(dt);
    },

    updateEffects(dt) {
      if (this.shakeAmt) this.shakeAmt = Math.max(0, this.shakeAmt - dt * 40);
      this.effects = this.effects.filter((e) => (e.t += dt) < e.life);
    },

    addEffect(type, x, y, extra) {
      this.effects.push(Object.assign({ type, x, y, t: 0, life: 0.9 }, extra || {}));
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
      this.updateHud();
      const gs = this.gs;
      if (!gs) return;
      const me = gs.players[this.meId];
      document.getElementById('task-progress').textContent = `${gs.tasksDone}/${gs.tasksTotal}`;
      const chip = document.getElementById('phase-chip');
      if (gs.sabotage) {
        chip.classList.remove('hidden');
        chip.textContent = '⚠️ 조명 꺼짐';
      } else chip.classList.add('hidden');
      const killers = document.getElementById('btn-kill');
      killers.classList.toggle('hidden', !(me && me.role === 'imp' && me.alive && gs.phase === 'play'));
    },

    updateHud() {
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
      bTask.classList.toggle('hidden', !play || !me);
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
      const t = this.nearTask();
      bTask.style.filter = t ? '' : '';
      const mission = document.getElementById('btn-mission');
      mission.classList.toggle('ready', !!t);
      mission.textContent = t ? '미션!' : '미션';
      if (!t) mission.textContent = '미션';
    },

    /* ---------------- 액션 ---------------- */
    tryMission() {
      const gs = this.gs;
      if (!gs || gs.phase !== 'play' || this.modal) return;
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
      const c = document.createElement('canvas');
      c.width = MD.WORLD.w; c.height = MD.WORLD.h;
      const x = c.getContext('2d');

      // 1) 바닥
      for (let ty = 0; ty < MD.ROWS; ty++) {
        for (let tx = 0; tx < MD.COLS; tx++) {
          if (MD.grid[ty * MD.COLS + tx] !== 1) continue;
          const zone = MD.zone[ty * MD.COLS + tx];
          const room = zone ? MD.roomOf(zone) : null;
          x.fillStyle = room ? room.floor : '#c6d1e9';
          x.fillRect(tx * TS, ty * TS, TS, TS);
          if ((tx + ty) % 2 === 0) {
            x.fillStyle = 'rgba(255,255,255,.14)';
            x.fillRect(tx * TS, ty * TS, TS, TS);
          }
          x.strokeStyle = 'rgba(60,80,130,.05)';
          x.lineWidth = 1;
          x.strokeRect(tx * TS + .5, ty * TS + .5, TS - 1, TS - 1);
        }
      }

      // 2) 벽 그림자(방 안쪽 음영)
      for (let ty = 0; ty < MD.ROWS; ty++) {
        for (let tx = 0; tx < MD.COLS; tx++) {
          if (MD.grid[ty * MD.COLS + tx] !== 1) continue;
          const px = tx * TS, py = ty * TS;
          const up = !MD.isFloor(px + 12, py - 2), dn = !MD.isFloor(px + 12, py + TS + 2);
          const lf = !MD.isFloor(px - 2, py + 12), rt = !MD.isFloor(px + TS + 2, py + 12);
          if (up) { const g = x.createLinearGradient(0, py, 0, py + 16); g.addColorStop(0, 'rgba(20,30,60,.30)'); g.addColorStop(1, 'rgba(20,30,60,0)'); x.fillStyle = g; x.fillRect(px, py, TS, 16); }
          if (dn) { const g = x.createLinearGradient(0, py + TS, 0, py + TS - 14); g.addColorStop(0, 'rgba(20,30,60,.26)'); g.addColorStop(1, 'rgba(20,30,60,0)'); x.fillStyle = g; x.fillRect(px, py + TS - 14, TS, 14); }
          if (lf) { const g = x.createLinearGradient(px, 0, px + 14, 0); g.addColorStop(0, 'rgba(20,30,60,.24)'); g.addColorStop(1, 'rgba(20,30,60,0)'); x.fillStyle = g; x.fillRect(px, py, 14, TS); }
          if (rt) { const g = x.createLinearGradient(px + TS, 0, px + TS - 14, 0); g.addColorStop(0, 'rgba(20,30,60,.24)'); g.addColorStop(1, 'rgba(20,30,60,0)'); x.fillStyle = g; x.fillRect(px + TS - 14, py, 14, TS); }
        }
      }

      // 3) 벽 (입체감 있는 우주 정거장 벽)
      MD.walls.forEach((w) => {
        const tx = w % MD.COLS, ty = Math.floor(w / MD.COLS);
        const px = tx * TS, py = ty * TS;
        x.fillStyle = '#212a49';
        x.fillRect(px, py, TS, TS);
        x.fillStyle = '#333f66';
        x.fillRect(px + 1, py + 1, TS - 2, TS - 4);
        const topOpen = !MD.wallAt(tx, ty - 1);
        if (topOpen) {
          x.fillStyle = '#55648f';
          x.fillRect(px + 1, py + 1, TS - 2, 5);
          x.fillStyle = 'rgba(180,205,255,.35)';
          x.fillRect(px + 1, py + 1, TS - 2, 1.5);
        }
        x.fillStyle = 'rgba(120,150,220,.10)';
        x.fillRect(px + 3, py + 8, TS - 6, 2);
      });

      // 4) 방 바닥 엠블럼
      MD.ROOMS.forEach((r) => {
        const cx = (r.x0 + r.x1 + 1) / 2 * TS, cy = (r.y0 + r.y1 + 1) / 2 * TS;
        x.save();
        x.globalAlpha = 0.16;
        x.fillStyle = '#000';
        x.font = '84px sans-serif';
        x.textAlign = 'center';
        x.textBaseline = 'middle';
        x.fillText(r.icon, cx, cy + 4);
        x.restore();
        // 방 이름 배지
        x.save();
        x.font = '800 12px -apple-system,"Apple SD Gothic Neo",sans-serif';
        x.textAlign = 'center';
        x.textBaseline = 'middle';
        const tw = x.measureText(r.name).width + 18;
        x.fillStyle = 'rgba(255,255,255,.62)';
        x.beginPath(); x.roundRect(cx - tw / 2, cy + 56, tw, 19, 10); x.fill();
        x.fillStyle = '#3b4566';
        x.fillText(r.name, cx, cy + 66);
        x.restore();
      });

      // 5) 소품
      const props = [
        [26, 22, 2, 2, 'table'], [33, 22, 2, 2, 'table'], [26, 25, 2, 2, 'table'], [33, 25, 2, 2, 'table'],
        [6, 4, 3, 1, 'console'], [10, 4, 3, 1, 'console'], [14, 4, 2, 1, 'console'],
        [45, 5, 2, 4, 'bed'], [50, 5, 2, 4, 'bed'],
        [5, 20, 4, 1, 'console'], [12, 20, 4, 1, 'console'],
        [44, 20, 4, 1, 'console'], [51, 20, 3, 1, 'console'], [46, 25, 6, 1, 'console'],
        [5, 34, 3, 3, 'engine'], [13, 34, 3, 3, 'engine'],
        [44, 34, 2, 2, 'panel'], [48, 34, 2, 2, 'panel'], [52, 34, 2, 2, 'panel'],
        [24, 34, 2, 2, 'crate'], [27, 34, 2, 2, 'crate'], [24, 37, 2, 2, 'crate'],
        [33, 34, 2, 2, 'crate'], [35, 37, 1, 1, 'crate']
      ];
      props.forEach(([tx, ty, tw, th, kind]) => {
        const px = tx * TS + 3, py = ty * TS + 3, pw = tw * TS - 6, ph = th * TS - 6;
        x.save();
        x.shadowColor = 'rgba(20,30,60,.28)';
        x.shadowBlur = 6;
        x.shadowOffsetY = 3;
        if (kind === 'table') {
          x.fillStyle = '#fff6fb';
          x.beginPath(); x.ellipse(px + pw / 2, py + ph / 2, pw / 2, ph / 2, 0, 0, 7); x.fill();
          x.fillStyle = '#ffd0e4';
          x.beginPath(); x.ellipse(px + pw / 2, py + ph / 2, pw / 2 - 7, ph / 2 - 7, 0, 0, 7); x.fill();
          x.fillStyle = '#fff';
          x.beginPath(); x.ellipse(px + pw / 2, py + ph / 2, 6, 4, 0, 0, 7); x.fill();
        } else if (kind === 'bed') {
          x.fillStyle = '#ffffff'; x.beginPath(); x.roundRect(px, py, pw, ph, 8); x.fill();
          x.fillStyle = '#9be9ff'; x.beginPath(); x.roundRect(px + 3, py + 3, pw - 6, ph * 0.34, 6); x.fill();
          x.fillStyle = '#dfe7ff'; x.beginPath(); x.roundRect(px + 3, py + ph * 0.5, pw - 6, ph * 0.42, 6); x.fill();
        } else if (kind === 'console') {
          x.fillStyle = '#525f8c'; x.beginPath(); x.roundRect(px, py, pw, ph + 6, 6); x.fill();
          x.fillStyle = '#8ef0d8'; x.beginPath(); x.roundRect(px + 4, py + 3, pw - 8, ph - 4, 4); x.fill();
          x.fillStyle = 'rgba(255,255,255,.5)'; x.fillRect(px + 6, py + 5, pw - 12, 2);
        } else if (kind === 'engine') {
          x.fillStyle = '#66709b'; x.beginPath(); x.roundRect(px, py, pw, ph, 10); x.fill();
          x.fillStyle = '#ffb45b'; x.beginPath(); x.arc(px + pw / 2, py + ph / 2, pw * 0.22, 0, 7); x.fill();
          x.strokeStyle = 'rgba(255,255,255,.5)'; x.lineWidth = 2;
          x.beginPath(); x.arc(px + pw / 2, py + ph / 2, pw * 0.32, 0, 7); x.stroke();
        } else if (kind === 'panel') {
          x.fillStyle = '#4a5578'; x.beginPath(); x.roundRect(px, py, pw, ph, 5); x.fill();
          x.fillStyle = '#ffe066'; x.fillRect(px + 4, py + 4, pw - 8, 5);
          x.fillStyle = '#7de3c0'; x.fillRect(px + 4, py + 12, pw - 8, 5);
        } else if (kind === 'crate') {
          x.fillStyle = '#c99a6b'; x.beginPath(); x.roundRect(px, py, pw, ph, 4); x.fill();
          x.strokeStyle = 'rgba(120,80,40,.5)'; x.lineWidth = 2;
          x.beginPath(); x.moveTo(px + 3, py + 3); x.lineTo(px + pw - 3, py + ph - 3);
          x.moveTo(px + pw - 3, py + 3); x.lineTo(px + 3, py + ph - 3); x.stroke();
        }
        x.restore();
      });
      return c;
    },

    /* ---------------- 그리기 ---------------- */
    draw(now) {
      const ctx = this.ctx;
      if (!ctx) return;
      const w = this.w, h = this.h;
      ctx.save();
      ctx.clearRect(0, 0, w, h);
      // 우주 배경
      const bg = ctx.createLinearGradient(0, 0, 0, h);
      bg.addColorStop(0, '#070b1c'); bg.addColorStop(1, '#0e1530');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, w, h);

      if (!this.gs) { ctx.restore(); return; }

      // 카메라
      let camX = this.cam.x - w / 2, camY = this.cam.y - h / 2;
      camX = Math.max(-40, Math.min(MD.WORLD.w - w + 40, camX));
      camY = Math.max(-40, Math.min(MD.WORLD.h - h + 40, camY));
      if (this.shakeAmt) {
        camX += (Math.random() - 0.5) * this.shakeAmt;
        camY += (Math.random() - 0.5) * this.shakeAmt;
      }

      // 별 반짝임 (패럴랙스)
      ctx.save();
      ctx.globalAlpha = 0.5;
      for (let i = 0; i < 40; i++) {
        const sx = ((i * 137.5 + camX * 0.15) % (w + 60) + w + 60) % (w + 60) - 30;
        const sy = ((i * 91.7 + camY * 0.15) % (h + 60) + h + 60) % (h + 60) - 30;
        const tw = 0.4 + 0.6 * Math.abs(Math.sin(now / 900 + i));
        ctx.fillStyle = `rgba(220,235,255,${tw * 0.55})`;
        ctx.fillRect(sx, sy, 1.8, 1.8);
      }
      ctx.restore();

      ctx.save();
      ctx.translate(-camX, -camY);

      // 맵
      ctx.drawImage(this.mapCanvas, 0, 0);

      const gs = this.gs;
      const me = gs.players[this.meId];

      // 비상 버튼 테이블
      this.drawTable(ctx, now);

      // 미션 표시
      MD.TASKS.forEach((t) => {
        if (gs.tasks[t.id]) return;
        const x = t.tx * TS + 12, y = t.ty * TS + 12;
        const pulse = 0.5 + 0.5 * Math.sin(now / 320);
        ctx.save();
        ctx.globalAlpha = 0.35 + 0.35 * pulse;
        ctx.strokeStyle = '#ffd84d'; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.arc(x, y, 18 + pulse * 5, 0, 7); ctx.stroke();
        ctx.globalAlpha = 1;
        ctx.font = '16px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText('📋', x, y);
        ctx.restore();
      });

      // 벤트 (임포스터만)
      if (me && me.role === 'imp') {
        MD.VENTS.forEach((v) => {
          const x = v.tx * TS + 12, y = v.ty * TS + 12;
          ctx.save();
          ctx.globalAlpha = 0.85;
          ctx.fillStyle = '#2f3a5c';
          ctx.beginPath(); ctx.roundRect(x - 13, y - 10, 26, 20, 5); ctx.fill();
          ctx.strokeStyle = '#7de3c0'; ctx.lineWidth = 2;
          for (let i = -1; i <= 1; i++) { ctx.beginPath(); ctx.moveTo(x - 9, y + i * 5); ctx.lineTo(x + 9, y + i * 5); ctx.stroke(); }
          ctx.restore();
        });
      }

      // 시체
      gs.bodies.forEach((b) => this.drawBody(ctx, b, now));

      // 플레이어 그리기 (y 정렬)
      const list = [];
      Object.values(gs.players).forEach((p) => {
        if (p.id === this.meId) {
          list.push({ p, x: this.me.x, y: this.me.y, dir: this.me.dir, moving: this.me.moving, anim: this.me.anim, isMe: true });
        } else {
          const r = this.remotes.get(p.id);
          if (!r) return;
          list.push({ p, x: r.x, y: r.y, dir: r.dir, moving: r.moving, anim: r.anim, isMe: false });
        }
      });
      list.sort((a, b) => a.y - b.y);
      list.forEach((it) => this.drawPlayer(ctx, it, now));

      // 이펙트
      this.effects.forEach((e) => {
        const k = e.t / e.life;
        ctx.save();
        ctx.globalAlpha = 1 - k;
        ctx.strokeStyle = e.color || '#6ff0c6'; ctx.lineWidth = 4 * (1 - k) + 1;
        ctx.beginPath(); ctx.arc(e.x, e.y, 10 + k * 44, 0, 7); ctx.stroke();
        ctx.restore();
      });

      ctx.restore();

      // 시야
      this.drawVision(ctx, camX, camY, me);

      // 화면 효과 (사보타주)
      if (gs.sabotage && me && me.role === 'crew') {
        ctx.save();
        ctx.fillStyle = 'rgba(6,8,20,.28)';
        ctx.fillRect(0, 0, w, h);
        ctx.restore();
      }
      ctx.restore();
    },

    drawTable(ctx, now) {
      const x = MD.EMERGENCY.x, y = MD.EMERGENCY.y;
      ctx.save();
      ctx.fillStyle = 'rgba(0,0,0,.25)';
      ctx.beginPath(); ctx.ellipse(x, y + 4, 46, 40, 0, 0, 7); ctx.fill();
      ctx.fillStyle = '#fff3fa';
      ctx.beginPath(); ctx.ellipse(x, y, 46, 40, 0, 0, 7); ctx.fill();
      ctx.fillStyle = '#ffd0e4';
      ctx.beginPath(); ctx.ellipse(x, y, 36, 31, 0, 0, 7); ctx.fill();
      const pulse = 0.5 + 0.5 * Math.sin(now / 400);
      ctx.fillStyle = `rgba(255,80,110,${0.8 + pulse * 0.2})`;
      ctx.beginPath(); ctx.arc(x, y, 15 + pulse * 2, 0, 7); ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.font = '800 11px -apple-system,sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('회의', x, y + 1);
      ctx.restore();
    },

    drawBody(ctx, b, now) {
      ctx.save();
      ctx.translate(b.x, b.y + 6);
      // 그림자
      ctx.fillStyle = 'rgba(0,0,0,.3)';
      ctx.beginPath(); ctx.ellipse(0, 2, 24, 10, 0, 0, 7); ctx.fill();
      ctx.rotate(Math.PI / 2);
      Crew3D.draw(ctx, this.colorOf(b.of), this.hatOf(b.of), 'idle', Math.PI * 0.5, 0, 6, 0.5);
      ctx.restore();
      // 표시
      const p = 0.5 + 0.5 * Math.sin(now / 250);
      ctx.save();
      ctx.globalAlpha = 0.6 + 0.4 * p;
      ctx.font = '900 18px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#ff6f8a';
      ctx.fillText('❗', b.x, b.y - 26);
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
      ctx.globalAlpha = dead ? 0.15 : 0.32;
      ctx.fillStyle = '#000';
      ctx.beginPath();
      ctx.ellipse(it.x, it.y + 1, 12, 5, 0, 0, 7);
      ctx.fill();
      ctx.restore();

      // 스프라이트 (위쪽이 dir)
      const yaw = it.dir - Math.PI / 2;
      const bob = it.moving ? Math.abs(Math.sin(it.anim)) * 2.4 : Math.sin(it.anim * 1.6) * 1.1;
      ctx.save();
      if (dead) ctx.globalAlpha = 0.45;
      if (p.id === this.meId && !it.moving) {
        // 내 캐릭터 표시 링
        ctx.save();
        ctx.globalAlpha = 0.5;
        ctx.strokeStyle = '#8ff0d0';
        ctx.lineWidth = 2;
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

      // 이름표
      if (!dead) {
        const label = p.name || '?';
        ctx.save();
        ctx.font = '800 10px -apple-system,"Apple SD Gothic Neo",sans-serif';
        const tw = ctx.measureText(label).width + 10;
        ctx.fillStyle = 'rgba(8,12,26,.72)';
        ctx.beginPath(); ctx.roundRect(it.x - tw / 2, it.y - 70, tw, 15, 8); ctx.fill();
        ctx.fillStyle = '#fff';
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(label, it.x, it.y - 62.5);
        ctx.restore();
      }
      // 임포스터에게만 보이는 표식
      if (isImp && me.role === 'imp' && p.role === 'imp' && p.id !== this.meId) {
        ctx.save();
        ctx.font = '900 12px sans-serif'; ctx.textAlign = 'center';
        ctx.fillStyle = '#ff6f8a';
        ctx.fillText('▼', it.x, it.y - 76);
        ctx.restore();
      }
    },

    drawVision(ctx, camX, camY, me) {
      const gs = this.gs;
      if (!me) return;
      if (!me.alive) return; // 유령은 모두 보임
      let radius = me.role === 'imp' ? 340 : 275;
      if (gs.sabotage && me.role === 'crew') radius = 140;
      const sx = this.me.x - camX, sy = this.me.y - camY;
      const rays = 120;

      // 안개 전용 캔버스 (부드러운 원형 시야 + 벽 차단)
      if (!this.fog || this.fog.width !== this.cv.width || this.fog.height !== this.cv.height) {
        this.fog = document.createElement('canvas');
        this.fog.width = this.cv.width;
        this.fog.height = this.cv.height;
      }
      const fx = this.fog.getContext('2d');
      fx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      fx.clearRect(0, 0, this.w, this.h);
      fx.fillStyle = 'rgba(5,8,20,0.93)';
      fx.fillRect(0, 0, this.w, this.h);

      // 시야 폴리곤
      fx.globalCompositeOperation = 'destination-out';
      fx.beginPath();
      fx.moveTo(sx + 6, sy);
      for (let i = 0; i <= rays; i++) {
        const a = (i / rays) * Math.PI * 2;
        const d = MD.ray(this.me.x, this.me.y, a, radius);
        fx.lineTo(sx + Math.cos(a) * d, sy + Math.sin(a) * d);
      }
      fx.closePath();
      const g = fx.createRadialGradient(sx, sy, radius * 0.25, sx, sy, radius);
      g.addColorStop(0, 'rgba(0,0,0,1)');
      g.addColorStop(0.62, 'rgba(0,0,0,1)');
      g.addColorStop(0.86, 'rgba(0,0,0,0.55)');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      fx.fillStyle = g;
      fx.fill();
      fx.globalCompositeOperation = 'source-over';

      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.drawImage(this.fog, 0, 0);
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
          ctx.translate(cx, cy);
          ctx.rotate(Math.sin(k * Math.PI * 2) * 0.35);
          Crew3D.draw(ctx, info.color || 'red', info.hat || 'none', 'idle', k * 5.5, 0, 44, 1.55);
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
      this.me = { x: MD.SPAWN.x, y: MD.SPAWN.y, dir: Math.PI / 2, moving: false, anim: 0 };
    }
  };

  global.Game = Game;
})(window);
