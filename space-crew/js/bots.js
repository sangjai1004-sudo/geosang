/* AI 크루 — 1~2인 방의 빈자리를 채우는 가상 플레이어.
   방장 클라이언트에서 실제 규칙 엔진(Rules)을 그대로 호출해 움직이고, 미션·처치·사보타주·복구·신고·투표를 한다.
   gs.players 안에서 사람과 똑같은 자격을 갖고, 위치는 방장이 p/<id> 채널로 내보낸다. */
(function (global) {
  'use strict';
  const MD = global.MapData;
  const TS = MD.TS;

  const NAMES = ['별빛', '혜성', '오로라', '루나', '노바', '픽셀'];
  const HATS = ['none', 'sprout', 'glasses', 'party', 'bow', 'crown'];
  const LINES = [
    '난 실험실 쪽에 있었어',
    '전기실에서 본 것 같은데…',
    '누가 방금 지나갔어',
    '미션 중이었어',
    '조명 꺼지니까 무서웠어',
    '같이 다닐래?'
  ];
  const ACCUSE = ['가 수상해', '가 방금 이상했어', '부터 설명해 봐'];
  const ALIBI = ['난 미션하고 있었어', '난 방금 그 자리에 없었어', '나 말고 다른 애가 이상해'];
  const LUNGE_RANGE = 280;     // 이 거리 안의 '사람' 크루를 쫓을 때는 살짝 빨라진다(쫓기는 긴장감)
  const LUNGE_MULT = 1.12;
  const FORCE_TASKS_AFTER = 5 * 60 * 1000;   // 5분이 지나도 안 끝나면 AI가 미션을 끝까지 밀어 준다
  const EMERGENCY_AFTER = 110 * 1000;

  function colorKeys() {
    return global.Crew3D ? global.Crew3D.COLORS.map((c) => c.key)
      : ['red', 'blue', 'cyan', 'green', 'pink', 'orange', 'purple', 'yellow', 'mint', 'black'];
  }

  // 사람 명단 뒤에 붙일 AI 크루 명단 (색은 겹치지 않게)
  function makeBots(existing, count) {
    const used = new Set((existing || []).map((p) => p.color));
    const pool = colorKeys().filter((k) => !used.has(k));
    const out = [];
    for (let i = 0; i < count; i++) {
      out.push({
        id: 'ai' + (i + 1),
        name: '[AI] ' + NAMES[i % NAMES.length],
        color: pool.shift() || colorKeys()[i % colorKeys().length],
        hat: HATS[i % HATS.length],
        bot: true
      });
    }
    return out;
  }

  /* ---------------- 길찾기 (타일 A*) ---------------- */
  const DIRS = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, 1.42], [1, -1, 1.42], [-1, 1, 1.42], [-1, -1, 1.42]];
  const key = (x, y) => y * MD.COLS + x;

  function findPath(sx, sy, gx, gy) {
    const s = { tx: Math.floor(sx / TS), ty: Math.floor(sy / TS) };
    const g = { tx: Math.floor(gx / TS), ty: Math.floor(gy / TS) };
    if (MD.tileBlocked(g.tx, g.ty)) return null;
    const startK = key(s.tx, s.ty), goalK = key(g.tx, g.ty);
    if (startK === goalK) return [{ x: gx, y: gy }];
    const open = [{ k: startK, x: s.tx, y: s.ty, f: 0 }];
    const gScore = new Map([[startK, 0]]);
    const came = new Map();
    let guard = 0;
    while (open.length && guard++ < 5000) {
      let bi = 0;
      for (let i = 1; i < open.length; i++) if (open[i].f < open[bi].f) bi = i;
      const cur = open.splice(bi, 1)[0];
      if (cur.k === goalK) {
        const pts = [];
        let k = goalK;
        while (k !== startK) {
          const tx = k % MD.COLS, ty = Math.floor(k / MD.COLS);
          pts.push({ x: tx * TS + TS / 2, y: ty * TS + TS / 2 });
          k = came.get(k);
          if (k === undefined) break;
        }
        pts.reverse();
        if (pts.length) pts[pts.length - 1] = { x: gx, y: gy };
        return pts;
      }
      for (let d = 0; d < DIRS.length; d++) {
        const nx = cur.x + DIRS[d][0], ny = cur.y + DIRS[d][1];
        if (MD.tileBlocked(nx, ny)) continue;
        if (DIRS[d][0] && DIRS[d][1] && (MD.tileBlocked(cur.x + DIRS[d][0], cur.y) || MD.tileBlocked(cur.x, cur.y + DIRS[d][1]))) continue;
        const nk = key(nx, ny);
        const ng = gScore.get(cur.k) + DIRS[d][2];
        if (gScore.has(nk) && gScore.get(nk) <= ng) continue;
        gScore.set(nk, ng);
        came.set(nk, cur.k);
        open.push({ k: nk, x: nx, y: ny, f: ng + Math.hypot(nx - g.tx, ny - g.ty) * 1.05 });
      }
    }
    return null;
  }

  const dist2 = (p, t) => Math.hypot(p.x - (t.tx * TS + 12), p.y - (t.ty * TS + 12));

  function stepMove(p, tx, ty, speed, dt, ghost) {
    const dx = tx - p.x, dy = ty - p.y;
    const d = Math.hypot(dx, dy);
    if (d < 1) return 0;
    const vx = (dx / d) * speed * dt, vy = (dy / d) * speed * dt;
    let moved = 0;
    if (ghost) { p.x += vx; p.y += vy; moved = Math.hypot(vx, vy); }
    else {
      const r = 10;
      if (MD.canStand(p.x + vx, p.y, r)) { p.x += vx; moved += Math.abs(vx); }
      if (MD.canStand(p.x, p.y + vy, r)) { p.y += vy; moved += Math.abs(vy); }
    }
    p.dir = Math.atan2(dy, dx);
    return moved;
  }

  const BotEngine = {
    ids: [],
    st: {},
    rng: Math.random,
    lastMeetingAt: 0,
    suspect: null,
    meetingKey: 0,

    register(ids) {
      this.ids = (ids || []).slice();
      this.st = {};
      this.lastMeetingAt = 0;
      this.suspect = null;
      this.meetingKey = 0;
      this.ids.forEach((id) => {
        this.st[id] = {
          goal: null, path: null, pi: 0, think: 0, taskId: null, workUntil: 0, taskCount: 0,
          voteAt: 0, chatAt: 0, lastPub: 0, sabAt: 0, reportAt: 0, stuckAt: 0, lx: 0, ly: 0
        };
      });
    },

    /* ---------------- 한 프레임 진행 ---------------- */
    update(gs, now, dt, api) {
      const res = { changed: false, events: [] };
      if (!gs || !gs.players || !this.ids.length) return res;
      if (gs.phase === 'meeting' && gs.meeting) {
        if (!this.lastMeetingAt) this.lastMeetingAt = gs.meeting.startedAt || now;
        // 회의마다 한 명을 의심 대상으로 공유 — AI끼리도 투표가 모여 회의가 의미를 갖는다
        if (this.meetingKey !== gs.meeting.startedAt) {
          this.meetingKey = gs.meeting.startedAt;
          const others = Object.values(gs.players).filter((q) => q.alive);
          this.suspect = others.length ? others[Math.floor(this.rng() * others.length)].id : null;
        }
      } else if (gs.phase === 'play' && this.lastMeetingAt) {
        this.lastMeetingAt = 0;
      }
      const speed = 132 * (gs.settings.speed || 1);
      this.ids.forEach((id) => {
        const p = gs.players[id];
        if (!p || p.ejected) return;
        let st = this.st[id];
        if (!st) st = this.st[id] = { goal: null, path: null, pi: 0, think: 0, taskId: null, workUntil: 0, taskCount: 0, voteAt: 0, chatAt: 0, lastPub: 0 };
        if (gs.phase === 'play') this.thinkPlay(gs, p, st, now, dt, speed, api, res);
        else if (gs.phase === 'meeting') this.thinkMeeting(gs, p, st, now, api, res);
        else { p.moving = false; st.voteAt = 0; st.chatAt = 0; }

        if (gs.phase === 'play' && now - (st.lastPub || 0) > 100) {
          st.lastPub = now;
          if (api.publishPos) api.publishPos(p.id, Math.round(p.x), Math.round(p.y), +(p.dir || 0).toFixed(2), !!p.moving);
        }
        if (api.onLocalPos) api.onLocalPos(p.id, Math.round(p.x), Math.round(p.y), p.dir || 0, !!p.moving);
      });
      return res;
    },

    thinkPlay(gs, p, st, now, dt, speed, api, res) {
      st.voteAt = 0; st.chatAt = 0;
      if (!p.alive) {
        // 유령 크루는 벽을 지나 미션을 조금씩 돕는다
        p.moving = false;
        if (p.role === 'crew' && now > (st.think || 0)) {
          st.think = now + 4000 + this.rng() * 4000;
          if (!this.capReached(gs, p, st, now)) this.doTask(gs, p, st, now, res);
        }
        return;
      }
      if (p.role === 'imp') this.thinkImp(gs, p, st, now, dt, speed, api, res);
      else this.thinkCrew(gs, p, st, now, dt, speed, api, res);
    },

    /* ---------------- 크루 ---------------- */
    thinkCrew(gs, p, st, now, dt, speed, api, res) {
      // 사보타주 → 전기실 배전반 복구
      if (gs.sabotage) {
        const t = MD.TASKS.find((x) => x.id === 't_wire');
        const tx = t.tx * TS + 12, ty = t.ty * TS + 12;
        if (Math.hypot(p.x - tx, p.y - ty) < 44) {
          if (!Rules.fixSabotage(gs, p.id, now)) { res.changed = true; res.events.push({ type: 'fix', by: p.name }); }
          st.goal = null; st.path = null;
        } else {
          this.moveTo(p, st, tx, ty, speed, dt);
        }
        this.checkBody(gs, p, st, now, res, api);
        return;
      }
      // 미션 작업 중
      if (st.workUntil) {
        if (now < st.workUntil) { p.moving = false; return; }
        st.workUntil = 0;
        if (st.taskId) {
          const r = Rules.completeTask(gs, p.id, st.taskId);
          if (!r || r === 'end') { res.changed = true; res.events.push({ type: 'task', by: p.name }); }
          st.taskCount = (st.taskCount || 0) + 1;
        }
        st.taskId = null; st.goal = null; st.path = null; st.think = now + 500;
        return;
      }
      if (this.checkBody(gs, p, st, now, res, api)) return;

      // 목표 지점 도착 판정
      if (st.goal) {
        const d = Math.hypot(p.x - st.goal.x, p.y - st.goal.y);
        if (d < 34) {
          if (st.goal.kind === 'task') {
            st.taskId = st.goal.id; st.workUntil = now + 2000 + this.rng() * 2800;
            p.moving = false; st.goal = null; st.path = null;
            return;
          }
          st.goal = null; st.path = null; st.think = now + 300;
        }
      }
      if (!st.goal || now > (st.think || 0)) {
        st.think = now + 500;
        this.pickCrewGoal(gs, p, st, now);
      }
      if (st.goal) this.moveTo(p, st, st.goal.x, st.goal.y, speed, dt);
      else p.moving = false;
      this.maybeEmergency(gs, p, st, now, res);
    },

    pickCrewGoal(gs, p, st, now) {
      const left = Rules.TASK_IDS.filter((id) => !gs.tasks[id]);
      if (left.length && !this.capReached(gs, p, st, now)) {
        const pool = MD.TASKS.filter((t) => left.indexOf(t.id) >= 0);
        // 대부분 가까운 미션으로, 가끔은 먼 방으로 배회(자연스러운 움직임)
        if (this.rng() < 0.18) { this.wander(p, st); return; }
        pool.sort((a, b) => dist2(p, a) - dist2(p, b));
        const t = pool[0];
        st.goal = { kind: 'task', id: t.id, x: t.tx * TS + 12, y: t.ty * TS + 12 };
        st.path = null;
        return;
      }
      this.wander(p, st);
    },

    wander(p, st) {
      const rooms = MD.ROOMS;
      const r = rooms[Math.floor(this.rng() * rooms.length)];
      const tx = r.x0 + Math.floor(this.rng() * (r.x1 - r.x0 + 1));
      const ty = r.y0 + Math.floor(this.rng() * (r.y1 - r.y0 + 1));
      st.goal = { kind: 'wander', x: tx * TS + 12, y: ty * TS + 12 };
      st.path = null;
    },

    capReached(gs, p, st, now) {
      if (now - (gs.startedAt || 0) > FORCE_TASKS_AFTER) return false;
      return (st.taskCount || 0) >= 2;
    },

    doTask(gs, p, st, now, res) {
      const left = Rules.TASK_IDS.filter((id) => !gs.tasks[id]);
      if (!left.length) return;
      const id = left[Math.floor(this.rng() * left.length)];
      const r = Rules.completeTask(gs, p.id, id);
      if (!r || r === 'end') { res.changed = true; res.events.push({ type: 'task', by: p.name }); st.taskCount = (st.taskCount || 0) + 1; }
    },

    /* ---------------- 임포스터 ---------------- */
    thinkImp(gs, p, st, now, dt, speed, api, res) {
      // 사보타주
      if (!gs.sabotage && now - (st.sabAt || 0) > 30000 && this.rng() < 0.3) {
        if (!Rules.startSabotage(gs, p.id, now)) { st.sabAt = now; res.changed = true; res.events.push({ type: 'sabotage', by: p.name }); }
      }
      // 가장 가까운 크루 추격 — 사람 크루가 조금 더 가까우면 사람을 노린다(1인 플레이에서도 쫓기는 긴장감)
      let best = null, bd = Infinity;
      Object.values(gs.players).forEach((q) => {
        if (!q.alive || q.role !== 'crew') return;
        const pos = api.posOf ? api.posOf(q.id) : q;
        if (!pos) return;
        const d = Math.hypot(pos.x - p.x, pos.y - p.y) * (q.bot ? 1 : 0.82);
        if (d < bd) { bd = d; best = { q, pos }; }
      });
      if (best) {
        const realD = Math.hypot(best.pos.x - p.x, best.pos.y - p.y);
        if (realD < 42 && now - (st.killAt || 0) > gs.settings.killCd * 1000 + 5000 && !Rules.canKill(gs, p.id, best.q.id, now)) {
          if (api.posOf) { const pos = api.posOf(best.q.id); if (pos) { best.q.x = pos.x; best.q.y = pos.y; } }
          const r = Rules.applyKill(gs, p.id, best.q.id, now);
          if (r === null || r === 'end') {
            res.changed = true; res.events.push({ type: 'kill', by: p.name, of: best.q.name });
            st.killAt = now;
            st.reportAt = now + 9000 + this.rng() * 12000;
            st.goal = null; st.path = null;
            return;
          }
        }
        if (realD < 340) { st.goal = { kind: 'chase', x: best.pos.x, y: best.pos.y }; }
        else { this.fakeTask(gs, p, st, now); }
        // 사람 크루를 바짝 쫓을 때는 순간적으로 발이 빨라진다 — 단, 처치가 가능한 상태일 때만
        // (처치 쿨다운 동안은 같은 속도라 크루가 도망쳐 숨 쉴 틈이 생긴다)
        const killReadyNow = Rules.canKill(gs, p.id, best.q.id, now) === null;
        var sp = (!best.q.bot && realD < LUNGE_RANGE && killReadyNow) ? speed * LUNGE_MULT : speed;
      } else this.fakeTask(gs, p, st, now);

      if (st.goal) this.moveTo(p, st, st.goal.x, st.goal.y, sp || speed, dt);

      // 시체를 스스로 신고해 회의를 연다(회의·투표 흐름이 멈추지 않게)
      if (st.reportAt && now > st.reportAt) {
        st.reportAt = 0;
        if (gs.bodies.length && !Rules.startMeeting(gs, p.id, 'report', now)) {
          res.changed = true; res.events.push({ type: 'report', by: p.name });
        }
      }
    },

    fakeTask(gs, p, st, now) {
      if (st.goal && st.goal.kind === 'fake' && now < (st.think || 0)) return;
      const left = MD.TASKS.filter((t) => !gs.tasks[t.id]);
      const t = (left.length ? left : MD.TASKS)[Math.floor(this.rng() * (left.length || MD.TASKS.length))];
      st.goal = { kind: 'fake', x: t.tx * TS + 12, y: t.ty * TS + 12 };
      st.path = null;
      st.think = now + 3500;
    },

    /* ---------------- 공통 ---------------- */
    checkBody(gs, p, st, now, res, api) {
      if (!p.alive || !gs.bodies.length) return false;
      let near = null, bd = 62;
      gs.bodies.forEach((b) => {
        const d = Math.hypot(b.x - p.x, b.y - p.y);
        if (d < bd) { bd = d; near = b; }
      });
      if (!near) return false;
      if (!Rules.startMeeting(gs, p.id, 'report', now)) {
        res.changed = true; res.events.push({ type: 'report', by: p.name });
      }
      return true;
    },

    maybeEmergency(gs, p, st, now, res) {
      const last = this.lastMeetingAt || gs.startedAt || 0;
      if (now - last < EMERGENCY_AFTER) return;
      if (this.rng() > 0.35) return;
      if (gs.bodies.length) return;
      if (!Rules.startMeeting(gs, p.id, 'emergency', now)) {
        this.lastMeetingAt = now;
        res.changed = true; res.events.push({ type: 'report', by: p.name, emergency: true });
      }
    },

    moveTo(p, st, tx, ty, speed, dt) {
      const ghost = !p.alive;
      const t = performance.now();
      const need = !st.path || !st.path.length || !st.pathFor
        || Math.hypot(st.pathFor.x - tx, st.pathFor.y - ty) > 56
        || t - (st.pathAt || 0) > 900;
      if (need) {
        st.path = findPath(p.x, p.y, tx, ty);
        st.pathFor = { x: tx, y: ty };
        st.pathAt = t;
        st.pi = 0;
      }
      const before = { x: p.x, y: p.y };
      if (!st.path || !st.path.length) {
        const m = stepMove(p, tx, ty, speed, dt, ghost);
        p.moving = m > 0.2;
        return m;
      }
      while (st.pi < st.path.length && Math.hypot(st.path[st.pi].x - p.x, st.path[st.pi].y - p.y) < 14) st.pi++;
      const wp = st.path[Math.min(st.pi, st.path.length - 1)];
      const m = stepMove(p, wp.x, wp.y, speed, dt, ghost);
      p.moving = m > 0.2;
      // 끼임 방지
      if (m < speed * dt * 0.25) {
        if (!st.stuckAt) st.stuckAt = performance.now();
        else if (performance.now() - st.stuckAt > 1400) {
          st.stuckAt = 0; st.path = null;
          stepMove(p, tx, ty, speed, dt, ghost);
        }
      } else st.stuckAt = 0;
      return m;
    },

    advance(p, st, speed, dt) {
      if (!st.goal) { p.moving = false; return 0; }
      return this.moveTo(p, st, st.goal.x, st.goal.y, speed, dt);
    },

    /* ---------------- 회의 ---------------- */
    thinkMeeting(gs, p, st, now, api, res) {
      const m = gs.meeting;
      if (!m || m.done) return;
      if (!p.alive) return;
      if (m.votes[p.id] !== undefined) return;
      if (!st.voteAt) {
        const window = Math.max(1200, (m.endsAt - now) - 2500);
        st.voteAt = now + 2200 + this.rng() * Math.min(5000, window);
        st.chatAt = now + 900 + this.rng() * 2600;
      }
      if (st.chatAt && now >= st.chatAt) {
        st.chatAt = 0;
        if (this.rng() < 0.7 && api.chat && (m.chat || []).length < 6) {
          api.chat(p, this.meetingLine(gs, p));
        }
      }
      if (now < st.voteAt) return;
      const alive = Object.values(gs.players).filter((q) => q.alive);
      let target = null;
      const sus = this.suspect && gs.players[this.suspect] && gs.players[this.suspect].alive ? this.suspect : null;
      if (p.role === 'imp') {
        if (sus && gs.players[sus].role === 'crew') target = sus;
        else {
          const crew = alive.filter((q) => q.role === 'crew');
          if (crew.length) target = crew[Math.floor(this.rng() * crew.length)].id;
        }
      } else {
        const others = alive.filter((q) => q.id !== p.id);
        if (sus && sus !== p.id && this.rng() < 0.8) target = sus;
        else if (others.length && this.rng() < 0.35) target = others[Math.floor(this.rng() * others.length)].id;
      }
      if (!Rules.castVote(gs, p.id, target, now)) {
        res.changed = true;
        res.events.push({ type: 'vote', by: p.name, target });
      }
    },

    meetingLine(gs, p) {
      const r = this.rng();
      const sus = this.suspect && gs.players[this.suspect] && gs.players[this.suspect].alive && this.suspect !== p.id
        ? gs.players[this.suspect] : null;
      if (p.role === 'crew') {
        if (sus && r < 0.55) return sus.name + ACCUSE[Math.floor(this.rng() * ACCUSE.length)];
        if (r < 0.75) return ALIBI[Math.floor(this.rng() * ALIBI.length)];
      } else {
        // 임포스터 AI: 의심을 남에게 돌린다
        if (sus && r < 0.6) return sus.name + ACCUSE[Math.floor(this.rng() * ACCUSE.length)];
        if (r < 0.8) return ALIBI[Math.floor(this.rng() * ALIBI.length)];
      }
      return LINES[Math.floor(this.rng() * LINES.length)];
    },

    /* ---------------- 유틸 ---------------- */
    preview(count, existing) { return makeBots(existing, count); }
  };

  BotEngine.makeBots = makeBots;
  BotEngine.findPath = findPath;   // 테스트·디버그용 길찾기

  global.BotEngine = BotEngine;
  if (typeof module !== 'undefined' && module.exports) module.exports = BotEngine;
})(typeof window !== 'undefined' ? window : globalThis);
