/* 게임 규칙 엔진 — 순수 로직(렌더링/네트워kr 없음). 방장이 권한을 갖고, 테스트에서도 그대로 사용. */
(function (global) {
  'use strict';

  const TASK_IDS = ['t_const', 't_pad', 't_wire', 't_gauge', 't_lever'];

  const MIN_PLAYERS = 1;     // 사람 1명(또는 2명)이면 AI 크루가 빈자리를 채워 바로 시작할 수 있다
  const MAX_PLAYERS = 10;
  const BOT_FILL_TO = 4;     // 사람이 3명 미만일 때 이 인원까지 AI 크루를 투입

  // 사람이 1~2명일 때 채울 AI 수 (3명 이상이면 사람끼리만 플레이)
  function botFill(humanCount) {
    return humanCount >= 3 ? 0 : Math.max(0, BOT_FILL_TO - humanCount);
  }

  // 임포스터 최대 인원: 3~5명은 1명 고정, 6명 이상은 2명까지
  function maxImpostors(playerCount) {
    if (playerCount < 6) return 1;
    return Math.max(1, Math.min(2, Math.floor((playerCount - 1) / 2)));
  }

  function defaultSettings(playerCount) {
    return {
      impostors: maxImpostors(playerCount) >= 2 ? 2 : 1,
      killCd: 25,
      speed: 1,
      meetingTime: 30,
      tasks: TASK_IDS.length
    };
  }

  // 균등 난수 [0,1) — 브라우저에서는 crypto.getRandomValues(암호학적 균등 난수)를 쓰고, 없으면 Math.random.
  // (역할 추첨이 특정 난수 흐름에 치우치지 않게 항상 이 난수만 사용한다.)
  function makeRng() {
    const c = global.crypto || (typeof crypto !== 'undefined' ? crypto : null);
    if (c && typeof c.getRandomValues === 'function') {
      const buf = new Uint32Array(1);
      return function () {
        c.getRandomValues(buf);
        return buf[0] / 4294967296;   // 2^32 로 나눠 [0,1) 균등
      };
    }
    return function () { return Math.random(); };
  }
  let _defaultRng = null;
  function defaultRng() {
    if (!_defaultRng) _defaultRng = makeRng();
    return _defaultRng();
  }

  function shuffle(arr, rng) {
    const r = rng || defaultRng;
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(r() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  function resolveSettings(playerCount, want) {
    const s = Object.assign(defaultSettings(playerCount), want || {});
    s.impostors = Math.max(1, Math.min(Math.round(s.impostors) || 1, maxImpostors(playerCount)));
    s.killCd = Math.max(10, Math.min(60, s.killCd || 25));
    return s;
  }

  // 역할 추첨 — 참가자 전원(사람·게스트·AI 구분 없이) 같은 후보 풀에서 균등 추첨(Fisher-Yates).
  // opts.avoid = 직전 판 임포스터 id 목록. 그 사람들을 뺀 후보가 임포스터 수 이상이면 이번 판은 한 번 쉬게 한다
  // (특정 한 명이 연속으로 임포스터가 되는 반복 편향 방지 — 모든 참가자에게 똑같이 적용).
  function assignRoles(ids, impostorCount, rng, opts) {
    const r = rng || defaultRng;
    const imp = {};
    ids.forEach((id) => { imp[id] = 'crew'; });
    const n = Math.max(0, Math.min(Math.round(impostorCount) || 0, ids.length - 1));
    if (n <= 0) return imp;
    const avoid = new Set(((opts && opts.avoid) || []).filter((id) => ids.indexOf(id) >= 0));
    const pool = ids.filter((id) => !avoid.has(id));
    const base = pool.length >= n ? pool : ids.slice();
    shuffle(base, r).slice(0, n).forEach((id) => { imp[id] = 'imp'; });
    return imp;
  }

  // 새 판 시작
  function newGame(players, settings, now, rng, avoidImps) {
    const roster = players.slice(0, MAX_PLAYERS);
    const ids = roster.map((p) => p.id);
    const st = resolveSettings(ids.length, settings);
    if (ids.length < 2) st.impostors = 0;
    const roles = assignRoles(ids, st.impostors, rng, { avoid: avoidImps || [] });
    const impIds = ids.filter((id) => roles[id] === 'imp');
    const spawn = global.MapData ? global.MapData.SPAWN : { x: 720, y: 552 };
    const gs = {
      v: 1,
      phase: 'play',
      round: (settings && settings.round) ? settings.round : 1,
      hostId: null,
      startedAt: now,
      now,
      players: {},
      settings: st,
      impIds,
      killReady: {},
      sabReady: {},
      tasksDone: 0,
      tasksTotal: TASK_IDS.length,
      tasks: {},
      sabotage: null,
      bodies: [],
      meeting: null,
      ejectInfo: null,
      result: null,
      log: []
    };
    roster.forEach((p, i) => {
      const ring = Math.max(40, Math.min(62, 26 + roster.length * 3.2));
      const ang = (i / Math.max(1, roster.length)) * Math.PI * 2;
      gs.players[p.id] = {
        id: p.id,
        name: p.name,
        color: p.color,
        hat: p.hat,
        bot: !!p.bot,
        role: roles[p.id],
        alive: true,
        x: spawn.x + Math.cos(ang) * ring,
        y: spawn.y + Math.sin(ang) * ring,
        dir: ang
      };
      gs.killReady[p.id] = now + st.killCd * 1000;
      gs.sabReady[p.id] = now + 20000;
    });
    return gs;
  }

  const alivePlayers = (gs) => Object.values(gs.players).filter((p) => p.alive);
  const aliveImps = (gs) => alivePlayers(gs).filter((p) => p.role === 'imp');
  const aliveCrew = (gs) => alivePlayers(gs).filter((p) => p.role === 'crew');

  function canKill(gs, killerId, targetId, now) {
    if (!gs || gs.phase !== 'play') return 'phase';
    const k = gs.players[killerId], t = gs.players[targetId];
    if (!k || !t) return 'missing';
    if (k.role !== 'imp') return 'role';
    if (!k.alive) return 'dead';
    if (!t.alive) return 'target_dead';
    if ((gs.killReady[killerId] || 0) > now) return 'cooldown';
    return null;
  }

  function applyKill(gs, killerId, targetId, now) {
    const err = canKill(gs, killerId, targetId, now);
    if (err) return err;
    const t = gs.players[targetId];
    t.alive = false;
    t.diedAt = now;
    gs.bodies.push({ id: 'b' + now + '_' + targetId, of: targetId, x: t.x, y: t.y, t: now });
    gs.killReady[killerId] = now + gs.settings.killCd * 1000;
    gs.log.push({ t: now, e: 'kill', by: killerId, of: targetId });
    return checkWin(gs, now);
  }

  function canSabotage(gs, pid, now) {
    if (!gs || gs.phase !== 'play') return 'phase';
    const p = gs.players[pid];
    if (!p || p.role !== 'imp' || !p.alive) return 'role';
    if (gs.sabotage) return 'active';
    if ((gs.sabReady[pid] || 0) > now) return 'cooldown';
    return null;
  }

  function startSabotage(gs, pid, now, type) {
    const err = canSabotage(gs, pid, now);
    if (err) return err;
    gs.sabotage = { type: type || 'lights', by: pid, startedAt: now, endsAt: now + 22000 };
    gs.sabReady[pid] = now + 45000;
    gs.log.push({ t: now, e: 'sabotage', by: pid });
    return null;
  }

  function fixSabotage(gs, pid, now) {
    if (!gs.sabotage) return 'none';
    const p = gs.players[pid];
    if (!p || p.role !== 'crew' || !p.alive) return 'role';
    gs.sabotage = null;
    gs.log.push({ t: now, e: 'fix', by: pid });
    return null;
  }

  function tick(gs, now) {
    if (gs.sabotage && now >= gs.sabotage.endsAt) {
      gs.sabotage = null;
      gs.log.push({ t: now, e: 'sab_end' });
    }
    if (gs.phase === 'meeting' && gs.meeting && now >= gs.meeting.endsAt && !gs.meeting.done) {
      finishMeeting(gs, now);
    }
    if (gs.phase === 'eject' && gs.ejectInfo && now >= gs.ejectInfo.until) {
      gs.phase = 'play';
      gs.meeting = null;
      gs.ejectInfo = null;
      checkWin(gs, now);
    }
    return null;
  }

  function completeTask(gs, pid, taskId) {
    if (!gs || gs.phase !== 'play') return 'phase';
    const p = gs.players[pid];
    if (!p) return 'missing';
    if (gs.tasks[taskId]) return 'done';
    if (!TASK_IDS.includes(taskId)) return 'bad_task';
    // 유령도 미션 수행 가능(크루만)
    if (p.role !== 'crew') return 'role';
    gs.tasks[taskId] = pid;
    gs.tasksDone = Object.keys(gs.tasks).length;
    return checkWin(gs, gs.now);
  }

  function startMeeting(gs, callerId, reason, now) {
    if (!gs || (gs.phase !== 'play')) return 'phase';
    const caller = gs.players[callerId];
    if (!caller || !caller.alive) return 'dead';
    gs.phase = 'meeting';
    gs.meeting = {
      caller: callerId,
      reason: reason || 'emergency',
      startedAt: now,
      endsAt: now + (gs.settings.meetingTime || 30) * 1000,
      votes: {},
      chat: [],
      done: false
    };
    // 시체 정리
    gs.bodies = [];
    gs.sabotage = null;
    // 회의 중에는 모두 식당으로
    const sp = global.MapData ? global.MapData.SPAWN : { x: 720, y: 552 };
    Object.values(gs.players).forEach((p, i, arr) => {
      const ring = Math.max(40, Math.min(62, 26 + arr.length * 3.2));
      const ang = (i / Math.max(1, arr.length)) * Math.PI * 2;
      p.x = sp.x + Math.cos(ang) * ring;
      p.y = sp.y + Math.sin(ang) * ring;
    });
    gs.log.push({ t: now, e: 'meeting', by: callerId, reason: gs.meeting.reason });
    return null;
  }

  function castVote(gs, voterId, targetId, now) {
    if (!gs.meeting || gs.meeting.done) return 'no_meeting';
    const v = gs.players[voterId];
    if (!v) return 'missing';
    if (!v.alive) return 'dead';
    if (gs.meeting.votes[voterId] !== undefined) return 'already';
    if (targetId && (!gs.players[targetId] || !gs.players[targetId].alive)) return 'bad_target';
    gs.meeting.votes[voterId] = targetId || null;
    const alive = alivePlayers(gs).length;
    if (Object.keys(gs.meeting.votes).length >= alive) {
      // 전원 투표 완료 → 바로 마감
      gs.meeting.endsAt = Math.min(gs.meeting.endsAt, now + 800);
    }
    return null;
  }

  function tally(gs) {
    const counts = {};
    let skip = 0;
    Object.entries(gs.meeting.votes).forEach(([, t]) => {
      if (!t) skip++;
      else counts[t] = (counts[t] || 0) + 1;
    });
    let best = null, bestN = 0, tie = false;
    Object.entries(counts).forEach(([id, n]) => {
      if (n > bestN) { best = id; bestN = n; tie = false; }
      else if (n === bestN) tie = true;
    });
    if (bestN === 0 || tie || bestN <= skip) return { ejected: null, counts, skip, tie: bestN > 0 && tie };
    return { ejected: best, counts, skip, tie: false };
  }

  function finishMeeting(gs, now) {
    if (!gs.meeting || gs.meeting.done) return null;
    gs.meeting.done = true;
    const res = tally(gs);
    gs.ejectInfo = {
      ejected: res.ejected,
      role: res.ejected ? gs.players[res.ejected].role : null,
      counts: res.counts,
      skip: res.skip,
      tie: res.tie,
      until: now + 4200
    };
    if (res.ejected) {
      const p = gs.players[res.ejected];
      p.alive = false;
      p.ejected = true;
      gs.ejectInfo.name = p.name;
      gs.ejectInfo.color = p.color;
      gs.ejectInfo.hat = p.hat;
    }
    gs.phase = 'eject';
    gs.log.push({ t: now, e: 'eject', of: res.ejected });
    gs.meeting.chat = gs.meeting.chat || [];
    return res;
  }

  function checkWin(gs, now) {
    if (gs.phase === 'end') return 'already_end';
    const crewAlive = aliveCrew(gs).length;
    const impAlive = aliveImps(gs).length;
    let result = null;
    if (gs.tasksDone >= gs.tasksTotal) result = { winner: 'crew', reason: 'tasks' };
    else if (impAlive === 0) result = { winner: 'crew', reason: 'ejected' };
    else if (crewAlive === 0) result = { winner: 'imp', reason: 'wipe' };
    else if (impAlive >= crewAlive) result = { winner: 'imp', reason: 'parity' };
    if (result) {
      gs.phase = 'end';
      gs.result = Object.assign(result, { at: now });
      gs.meeting = null;
      gs.ejectInfo = null;
      gs.log.push({ t: now, e: 'end', winner: result.winner, reason: result.reason });
      return 'end';
    }
    return null;
  }

  const api = {
    TASK_IDS, MIN_PLAYERS, MAX_PLAYERS, BOT_FILL_TO, maxImpostors, botFill,
    defaultSettings, resolveSettings, assignRoles, shuffle, makeRng,
    newGame, canKill, applyKill, canSabotage, startSabotage, fixSabotage,
    completeTask, startMeeting, castVote, tally, finishMeeting, checkWin, tick,
    alivePlayers, aliveImps, aliveCrew
  };
  global.Rules = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
