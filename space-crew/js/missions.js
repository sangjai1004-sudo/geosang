/* 미션 미니게임 5종 — DOM 기반, 모바일 터치 최적화 */
(function (global) {
  'use strict';

  const el = (tag, cls, html) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (html != null) e.innerHTML = html;
    return e;
  };

  const TITLES = {
    wires: '전선 연결하기', keypad: '보안 숫자 입력', lever: '쓰레기 배출 레버',
    stars: '별자리 맞추기', gauge: '엔진 출력 맞추기'
  };

  const COLORS = [
    { key: 'r', c: '#ff5d73' }, { key: 'b', c: '#5b9cff' },
    { key: 'y', c: '#ffd84d' }, { key: 'g', c: '#6ff0c6' }
  ];

  let cleanup = null;

  function open(kind, opts) {
    const body = document.getElementById('mission-body');
    const title = document.getElementById('mission-title');
    const foot = document.getElementById('mission-foot');
    const ov = document.getElementById('ov-mission');
    title.textContent = TITLES[kind] || '미션';
    body.innerHTML = '';
    foot.textContent = '';
    ov.classList.remove('hidden');
    if (cleanup) { try { cleanup(); } catch (e) {} cleanup = null; }
    const success = () => {
      Sfx.task();
      foot.textContent = '✅ 미션 완료!';
      setTimeout(() => {
        close();
        if (opts && opts.onDone) opts.onDone();
      }, 620);
    };
    const fail = (msg) => { Sfx.error(); if (msg) foot.textContent = msg; };
    const done = (fn) => { cleanup = fn || null; };
    MUSIC_STOP: {}
    switch (kind) {
      case 'wires': done(buildWires(body, foot, success, fail)); break;
      case 'keypad': done(buildKeypad(body, foot, success, fail)); break;
      case 'lever': done(buildLever(body, foot, success, fail)); break;
      case 'stars': done(buildStars(body, foot, success, fail)); break;
      case 'gauge': done(buildGauge(body, foot, success, fail)); break;
      default: buildWires(body, foot, success, fail);
    }
    return { close };
  }

  function close() {
    document.getElementById('ov-mission').classList.add('hidden');
    if (cleanup) { try { cleanup(); } catch (e) {} cleanup = null; }
  }

  /* 1. 전선 연결 */
  function buildWires(body, foot, success, fail) {
    const wrap = el('div', 'mg');
    wrap.appendChild(el('div', 'mg-title', '같은 색 전선끼리 이어 주세요'));
    const row = el('div', 'wires');
    const leftCol = el('div', 'wire-col'), rightCol = el('div', 'wire-col');
    const shuffled = COLORS.slice().sort(() => Math.random() - 0.5);
    const state = { picked: null, done: 0 };
    const svgNS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(svgNS, 'svg');
    svg.setAttribute('viewBox', '0 0 280 220');
    svg.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;opacity:.9';
    COLORS.forEach((c) => {
      const n = el('div', 'node');
      n.style.background = c.c;
      n.dataset.color = c.key;
      n.onclick = () => {
        state.picked = n;
        document.querySelectorAll('.node.on').forEach((x) => x.classList.remove('on'));
        n.classList.add('on');
        Sfx.tap();
      };
      leftCol.appendChild(n);
    });
    shuffled.forEach((c) => {
      const n = el('div', 'node');
      n.style.background = c.c;
      n.dataset.color = c.key;
      n.onclick = () => {
        if (!state.picked) { fail('왼쪽 전선을 먼저 골라 주세요'); return; }
        if (state.picked.dataset.color === c.key) {
          state.picked.classList.add('done'); n.classList.add('done');
          state.picked.classList.remove('on');
          svg.appendChild(line(state.picked, n));
          state.picked = null; state.done++;
          Sfx.pop();
          if (state.done === COLORS.length) success();
        } else {
          fail('색이 달라요! 다시 해 보세요');
          n.classList.add('shake');
          setTimeout(() => n.classList.remove('shake'), 320);
        }
      };
      rightCol.appendChild(n);
    });
    row.appendChild(leftCol); row.appendChild(rightCol);
    const stage = el('div');
    stage.style.cssText = 'position:relative;width:100%;max-width:300px';
    stage.appendChild(row); stage.appendChild(svg);
    wrap.appendChild(stage);
    body.appendChild(wrap);
    function line(a, b) {
      const l = document.createElementNS(svgNS, 'path');
      const ra = a.getBoundingClientRect(), rb = b.getBoundingClientRect(), rs = stage.getBoundingClientRect();
      const x1 = ra.right - rs.left, y1 = ra.top + ra.height / 2 - rs.top;
      const x2 = rb.left - rs.left, y2 = rb.top + rb.height / 2 - rs.top;
      l.setAttribute('d', `M${x1},${y1} C${x1 + 24},${y1} ${x2 - 24},${y2} ${x2},${y2}`);
      l.setAttribute('stroke', a.style.background);
      l.setAttribute('stroke-width', '6');
      l.setAttribute('fill', 'none');
      l.setAttribute('stroke-linecap', 'round');
      return l;
    }
    return null;
  }

  /* 2. 보안 숫자 패드 */
  function buildKeypad(body, foot, success, fail) {
    const code = String(Math.floor(1000 + Math.random() * 9000));
    let input = '';
    const wrap = el('div', 'mg');
    wrap.appendChild(el('div', 'mg-title', '아래 숫자를 순서대로 눌러 주세요'));
    const target = el('div', 'pad-display', code.split('').join(' '));
    target.style.color = '#ffd84d';
    const disp = el('div', 'pad-display', '');
    disp.textContent = '_ _ _ _';
    const pad = el('div', 'keypad');
    const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '←', '0', '✓'];
    keys.forEach((k) => {
      const b = el('button', 'key', k);
      b.onclick = () => {
        if (k === '←') { input = input.slice(0, -1); Sfx.tap(); }
        else if (k === '✓') { check(); return; }
        else if (input.length < 4) { input += k; Sfx.tap(); }
        disp.textContent = (input + '____').slice(0, 4).split('').join(' ');
        if (input.length === 4) setTimeout(check, 160);
      };
      pad.appendChild(b);
    });
    function check() {
      if (input === code) { success(); }
      else {
        fail('숫자가 달라요. 다시 입력!');
        input = '';
        disp.textContent = '_ _ _ _';
        disp.style.color = '#ff8ba7';
        setTimeout(() => { disp.style.color = '#8ff0d0'; }, 400);
      }
    }
    disp.style.color = '#8ff0d0';
    wrap.appendChild(target); wrap.appendChild(disp); wrap.appendChild(pad);
    body.appendChild(wrap);
    return null;
  }

  /* 3. 레버 */
  function buildLever(body, foot, success, fail) {
    const wrap = el('div', 'mg');
    wrap.appendChild(el('div', 'mg-title', '손잡이를 오른쪽 끝까지 밀어 주세요'));
    const lever = el('div', 'lever');
    const fill = el('div', 'fill');
    const knob = el('div', 'knob', '🫸');
    lever.appendChild(fill); lever.appendChild(knob);
    wrap.appendChild(lever);
    body.appendChild(wrap);
    let dragging = false, x = 4;
    const maxX = () => lever.clientWidth - 48;
    function setX(px) {
      x = Math.max(4, Math.min(maxX(), px));
      knob.style.left = x + 'px';
      fill.style.width = ((x - 4) / Math.max(1, maxX() - 4)) * 100 + '%';
      if (x >= maxX() - 2) {
        knob.textContent = '✅';
        success();
      }
    }
    function pointer(e) {
      const t = e.touches ? e.touches[0] : e;
      const rect = lever.getBoundingClientRect();
      setX(t.clientX - rect.left - 22);
    }
    knob.addEventListener('pointerdown', (e) => { dragging = true; knob.setPointerCapture(e.pointerId); Sfx.tap(); });
    knob.addEventListener('pointermove', ifDrag);
    knob.addEventListener('pointerup', () => { dragging = false; if (x < maxX() - 2) { setX(4); fail('끝까지 밀어야 해요'); } });
    lever.addEventListener('pointerdown', (e) => { if (e.target === lever || e.target === fill) { dragging = true; pointer(e); } });
    lever.addEventListener('pointermove', ifDrag);
    lever.addEventListener('pointerup', () => { dragging = false; });
    function ifDrag(e) { if (dragging) pointer(e); }
    return () => { dragging = false; };
  }

  /* 4. 별자리 */
  function buildStars(body, foot, success, fail) {
    const wrap = el('div', 'mg');
    wrap.appendChild(el('div', 'mg-title', '1번부터 5번까지 순서대로 눌러 주세요'));
    const grid = el('div', 'stars-grid');
    const order = [1, 2, 3, 4, 5].sort(() => Math.random() - 0.5);
    let next = 1;
    order.forEach((n) => {
      const s = el('div', 'star', '⭐<span style="display:block;font-size:11px;color:#ffe9a8">' + n + '</span>');
      s.onclick = () => {
        if (s.classList.contains('done')) return;
        if (n === next) {
          s.classList.add('done'); s.textContent = '✨';
          Sfx.pop(); next++;
          if (next > 5) success();
        } else {
          fail('순서가 아니에요!');
          next = 1;
          grid.querySelectorAll('.star').forEach((x, i) => { x.classList.remove('done'); x.textContent = '⭐'; x.appendChild(el('span', '', String(order[i]))); });
          grid.querySelectorAll('.star span').forEach((sp, i) => { sp.style.cssText = 'display:block;font-size:11px;color:#ffe9a8'; sp.textContent = order[i]; });
        }
      };
      grid.appendChild(s);
    });
    wrap.appendChild(grid);
    body.appendChild(wrap);
    return null;
  }

  /* 5. 엔진 게이지 */
  function buildGauge(body, foot, success, fail) {
    const wrap = el('div', 'mg');
    wrap.appendChild(el('div', 'mg-title', '초록 구간에서 멈춰 주세요 (2번 성공)'));
    const bar = el('div', 'gauge-bar');
    const zone = el('div', 'gauge-zone');
    const needle = el('div', 'gauge-needle');
    const zStart = 55 + Math.random() * 20, zWidth = 18;
    zone.style.left = zStart + '%';
    zone.style.width = zWidth + '%';
    bar.appendChild(zone); bar.appendChild(needle);
    const dots = el('div', 'progress-dots', '<i></i><i></i>');
    const msg = el('div', 'mg-msg', '');
    const btn = el('button', 'btn primary', '멈추기!');
    let pos = 0, dir = 1, speed = 1.35, hits = 0, running = true;
    let raf = 0, last = performance.now();
    function loop(t) {
      if (!running) return;
      const dt = Math.min(60, t - last); last = t;
      pos += dir * speed * dt * 0.09;
      if (pos > 100) { pos = 100; dir = -1; }
      if (pos < 0) { pos = 0; dir = 1; }
      needle.style.left = pos + '%';
      raf = requestAnimationFrame(loop);
    }
    raf = requestAnimationFrame(loop);
    function stop() {
      if (!running) return;
      if (pos >= zStart && pos <= zStart + zWidth) {
        hits++;
        Sfx.pop();
        const d = dots.querySelectorAll('i');
        if (d[hits - 1]) d[hits - 1].classList.add('on');
        if (hits >= 2) { running = false; cancelAnimationFrame(raf); success(); return; }
        msg.textContent = '좋아요! 한 번 더!';
        speed += 0.45;
      } else {
        msg.textContent = '아쉬워요, 다시!';
        Sfx.error();
        hits = 0;
        dots.querySelectorAll('i').forEach((x) => x.classList.remove('on'));
      }
    }
    btn.onclick = stop;
    bar.onclick = stop;
    wrap.appendChild(bar); wrap.appendChild(dots); wrap.appendChild(msg); wrap.appendChild(btn);
    body.appendChild(wrap);
    return () => { running = false; cancelAnimationFrame(raf); };
  }

  global.Missions = { open, close };
})(window);
