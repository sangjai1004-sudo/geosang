/* SpaceArt — SF 네온·메탈릭 우주 기지 렌더러
   맵 지오메트리(충돌/시야)는 MapData 그대로 쓰고, 그림만 이 모듈이 맡는다.
   · 정적 레이어(buildBase)는 한 번만 그려 캐시
   · 동적 레이어(drawDynamic)는 화면에 들어온 소품만 매 프레임 그린다 */
(function (global) {
  'use strict';

  const MD = global.MapData;
  const TS = MD.TS, COLS = MD.COLS, ROWS = MD.ROWS;
  const W = COLS * TS, H = ROWS * TS;

  /* ---------------- 구역 팔레트 ---------------- */
  const PAL = {
    cafe:       { a: '#241d24', b: '#171217', glow: '#ff9d4d', soft: '#ffd8ac', icon: '🍩', name: '식당 · 회의실' },
    cockpit:    { a: '#182134', b: '#0f1726', glow: '#54c8ff', soft: '#b6e8ff', icon: '🛸', name: '조종실' },
    medbay:     { a: '#152a2b', b: '#0c1c1d', glow: '#4ef0c0', soft: '#b6ffe8', icon: '💉', name: '의무실' },
    security:   { a: '#211c31', b: '#151128', glow: '#a98bff', soft: '#d8caff', icon: '📹', name: '보안실' },
    lab:        { a: '#261a2c', b: '#181020', glow: '#ff6fd8', soft: '#ffc6f2', icon: '🧪', name: '실험실' },
    engine:     { a: '#2a1d19', b: '#1b1310', glow: '#ff7a45', soft: '#ffc9ab', icon: '⚙️', name: '엔진실' },
    electrical: { a: '#282415', b: '#191710', glow: '#ffd84d', soft: '#fff3b5', icon: '⚡', name: '전기실' },
    storage:    { a: '#1c242e', b: '#121922', glow: '#8fb4d9', soft: '#d4e6f7', icon: '📦', name: '창고' },
    hall:       { a: '#1b2434', b: '#0e1522', glow: '#6392cf', soft: '#c8dbf5', icon: '', name: '복도' }
  };
  const pal = (id) => PAL[id] || PAL.hall;

  /* ---------------- 유틸 ---------------- */
  function rgba(hex, a) {
    const n = parseInt(hex.slice(1), 16);
    return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
  }
  function round(x, px, py, pw, ph, r) {
    const k = Math.min(r, pw / 2, ph / 2);
    x.beginPath();
    x.moveTo(px + k, py);
    x.arcTo(px + pw, py, px + pw, py + ph, k);
    x.arcTo(px + pw, py + ph, px, py + ph, k);
    x.arcTo(px, py + ph, px, py, k);
    x.arcTo(px, py, px + pw, py, k);
    x.closePath();
  }
  // 결정론적 난수(별·노이즈)
  let seed = 20261217;
  function rnd() { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; }

  const floorAt = (tx, ty) => tx >= 0 && ty >= 0 && tx < COLS && ty < ROWS && MD.grid[ty * COLS + tx] === 1;
  const roomAt = (tx, ty) => (tx >= 0 && ty >= 0 && tx < COLS && ty < ROWS) ? MD.zone[ty * COLS + tx] : null;

  // 타일 분류: 0 미정, 1 바깥 우주, 2 기지 안쪽 빈 공간(갑판), 3 바닥/벽
  let MASK = null;
  function buildMask() {
    const m = new Uint8Array(COLS * ROWS);
    for (let i = 0; i < m.length; i++) if (MD.grid[i] === 1 || MD.walls.has(i)) m[i] = 3;
    const q = [];
    for (let x = 0; x < COLS; x++) { q.push(x, 0); q.push(x, ROWS - 1); }
    for (let y = 0; y < ROWS; y++) { q.push(0, y); q.push(COLS - 1, y); }
    while (q.length) {
      const y = q.pop(), x = q.pop();
      const i = y * COLS + x;
      if (m[i] !== 0) continue;
      m[i] = 1;
      if (x > 0) q.push(x - 1, y);
      if (x < COLS - 1) q.push(x + 1, y);
      if (y > 0) q.push(x, y - 1);
      if (y < ROWS - 1) q.push(x, y + 1);
    }
    for (let i = 0; i < m.length; i++) if (m[i] === 0) m[i] = 2;
    MASK = m;
    return m;
  }
  const maskAt = (tx, ty) => (MASK && tx >= 0 && ty >= 0 && tx < COLS && ty < ROWS) ? MASK[ty * COLS + tx] : 1;

  /* ---------------- 1. 우주(보이드) ---------------- */
  function drawVoid(x, w, h) {
    const g = x.createLinearGradient(0, 0, w * 0.4, h);
    g.addColorStop(0, '#05070f');
    g.addColorStop(0.45, '#070b1a');
    g.addColorStop(1, '#04060e');
    x.fillStyle = g;
    x.fillRect(0, 0, w, h);

    // 성운
    const nebs = [
      { x: w * 0.16, y: h * 0.16, r: 420, c: '120,90,255', a: 0.20 },
      { x: w * 0.82, y: h * 0.30, r: 380, c: '70,150,255', a: 0.13 },
      { x: w * 0.66, y: h * 0.86, r: 460, c: '255,90,160', a: 0.10 }
    ];
    nebs.forEach((n) => {
      const rg = x.createRadialGradient(n.x, n.y, 0, n.x, n.y, n.r);
      rg.addColorStop(0, `rgba(${n.c},${n.a})`);
      rg.addColorStop(0.55, `rgba(${n.c},${n.a * 0.35})`);
      rg.addColorStop(1, `rgba(${n.c},0)`);
      x.fillStyle = rg;
      x.fillRect(n.x - n.r, n.y - n.r, n.r * 2, n.r * 2);
    });

    // 별 (여러 크기)
    for (let i = 0; i < 760; i++) {
      const sx = rnd() * w, sy = rnd() * h, r = 0.4 + rnd() * 1.5;
      const a = 0.20 + rnd() * 0.68;
      x.fillStyle = `rgba(214,232,255,${a})`;
      x.beginPath(); x.arc(sx, sy, r, 0, 7); x.fill();
      if (r > 1.3) {
        x.fillStyle = `rgba(180,220,255,${a * 0.18})`;
        x.beginPath(); x.arc(sx, sy, r * 3.4, 0, 7); x.fill();
      }
    }
    // 먼 은하 띠
    x.save();
    x.globalAlpha = 0.10;
    x.translate(w * 0.5, h * 0.55);
    x.rotate(-0.5);
    const band = x.createLinearGradient(0, -70, 0, 70);
    band.addColorStop(0, 'rgba(120,160,255,0)');
    band.addColorStop(0.5, 'rgba(190,210,255,.55)');
    band.addColorStop(1, 'rgba(120,160,255,0)');
    x.fillStyle = band;
    x.fillRect(-w, -70, w * 2, 140);
    x.restore();
  }

  /* ---------------- 2. 바닥 ---------------- */
  function drawRoomFloor(x, room) {
    const p = pal(room.id);
    const x0 = room.x0 * TS, y0 = room.y0 * TS;
    const w = (room.x1 - room.x0 + 1) * TS, h = (room.y1 - room.y0 + 1) * TS;

    // 바탕 그라데이션
    const g = x.createLinearGradient(x0, y0, x0 + w * 0.7, y0 + h);
    g.addColorStop(0, p.a);
    g.addColorStop(0.62, p.b);
    g.addColorStop(1, p.b);
    x.fillStyle = g;
    x.fillRect(x0, y0, w, h);

    // 패널 (2타일 = 48px)
    const step = TS * 2;
    x.save();
    x.beginPath(); x.rect(x0, y0, w, h); x.clip();
    for (let py = y0; py < y0 + h; py += step) {
      for (let px = x0; px < x0 + w; px += step) {
        // 패널마다 미세한 밝기 차
        const gx2 = Math.round((px - x0) / step), gy2 = Math.round((py - y0) / step);
        const alt = (gx2 + gy2) % 2;
        x.fillStyle = alt ? 'rgba(255,255,255,.022)' : 'rgba(0,0,0,.05)';
        x.fillRect(px, py, step, step);
        // 패널 모서리 나사
        x.fillStyle = 'rgba(190,215,255,.10)';
        x.beginPath(); x.arc(px + 4, py + 4, 1.2, 0, 7); x.fill();
        x.beginPath(); x.arc(px + step - 4, py + step - 4, 1.2, 0, 7); x.fill();
        // 위/왼쪽 하이라이트
        x.strokeStyle = 'rgba(255,255,255,.075)';
        x.lineWidth = 1;
        x.beginPath(); x.moveTo(px + 1, py + step - 1); x.lineTo(px + 1, py + 1); x.lineTo(px + step - 1, py + 1); x.stroke();
        // 아래/오른쪽 이음새
        x.strokeStyle = 'rgba(0,0,0,.50)';
        x.beginPath(); x.moveTo(px + 1, py + step - 1); x.lineTo(px + step - 1, py + step - 1); x.lineTo(px + step - 1, py + 1); x.stroke();
      }
    }
    // 브러시드 메탈 결
    x.globalAlpha = 0.05;
    x.strokeStyle = p.soft;
    x.lineWidth = 1;
    for (let i = 0; i < 26; i++) {
      const yy = y0 + rnd() * h;
      x.beginPath(); x.moveTo(x0, yy); x.lineTo(x0 + w, yy + (rnd() - 0.5) * 6); x.stroke();
    }
    x.globalAlpha = 1;

    // 회로 라인 (구역 색)
    x.save();
    x.beginPath(); x.rect(x0, y0, w, h); x.clip();
    x.strokeStyle = rgba(p.glow, 0.10);
    x.lineWidth = 1.4;
    for (let i = 0; i < Math.max(3, Math.floor(w * h / 26000)); i++) {
      let cx2 = x0 + 20 + rnd() * (w - 40), cy2 = y0 + 20 + rnd() * (h - 40);
      x.beginPath();
      x.moveTo(cx2, cy2);
      for (let k = 0; k < 3; k++) {
        if (rnd() < 0.5) cx2 += (rnd() - 0.5) * 90; else cy2 += (rnd() - 0.5) * 90;
        x.lineTo(cx2, cy2);
      }
      x.stroke();
      x.fillStyle = rgba(p.glow, 0.35);
      x.beginPath(); x.arc(cx2, cy2, 1.6, 0, 7); x.fill();
    }
    x.restore();

    // 구역 색 빛 번짐 (가장자리에서 안쪽으로)
    const spill = 54;
    const sides = [
      { g: [x0, y0, x0, y0 + spill], f: [x0, y0, w, spill] },
      { g: [x0, y0 + h, x0, y0 + h - spill], f: [x0, y0 + h - spill, w, spill] },
      { g: [x0, y0, x0 + spill, y0], f: [x0, y0, spill, h] },
      { g: [x0 + w, y0, x0 + w - spill, y0], f: [x0 + w - spill, y0, spill, h] }
    ];
    sides.forEach((sd) => {
      const lg = x.createLinearGradient(sd.g[0], sd.g[1], sd.g[2], sd.g[3]);
      lg.addColorStop(0, rgba(p.glow, 0.10));
      lg.addColorStop(1, rgba(p.glow, 0));
      x.fillStyle = lg;
      x.fillRect(sd.f[0], sd.f[1], sd.f[2], sd.f[3]);
    });
    x.restore();

    // 중앙 원형 엠블럼
    const cx = x0 + w / 2, cy = y0 + h / 2;
    x.save();
    x.globalAlpha = 0.5;
    x.strokeStyle = rgba(p.glow, 0.22);
    x.lineWidth = 2;
    x.setLineDash([10, 12]);
    x.beginPath(); x.arc(cx, cy, Math.min(w, h) * 0.40, 0, 7); x.stroke();
    x.setLineDash([]);
    x.globalAlpha = 1;
    x.font = `${Math.round(Math.min(w, h) * 0.52)}px sans-serif`;
    x.textAlign = 'center'; x.textBaseline = 'middle';
    x.globalAlpha = 0.07;
    x.fillText(p.icon, cx, cy + 6);
    x.restore();

    // 구역 명판 (홀로그램 판)
    drawNameplate(x, cx, y0 + h - 30, p);
  }

  function drawNameplate(x, cx, cy, p) {
    x.save();
    x.font = '800 11px -apple-system,"Apple SD Gothic Neo",sans-serif';
    const label = p.name;
    const tw = x.measureText(label).width + 26;
    round(x, cx - tw / 2, cy - 11, tw, 22, 8);
    x.fillStyle = 'rgba(6,10,20,.72)';
    x.fill();
    x.strokeStyle = rgba(p.glow, 0.55);
    x.lineWidth = 1;
    x.stroke();
    // 좌우 네온 점
    x.fillStyle = rgba(p.glow, 0.9);
    x.fillRect(cx - tw / 2 + 7, cy - 1.5, 3, 3);
    x.fillRect(cx + tw / 2 - 10, cy - 1.5, 3, 3);
    x.fillStyle = p.soft;
    x.textAlign = 'center'; x.textBaseline = 'middle';
    x.fillText(label, cx, cy + 0.5);
    x.restore();
  }

  function drawHallFloor(x, r) {
    const p = PAL.hall;
    const x0 = r.x0 * TS, y0 = r.y0 * TS;
    const w = (r.x1 - r.x0 + 1) * TS, h = (r.y1 - r.y0 + 1) * TS;
    const g = x.createLinearGradient(x0, y0, x0 + w, y0 + h);
    g.addColorStop(0, '#131b27');
    g.addColorStop(1, '#0b1119');
    x.fillStyle = g;
    x.fillRect(x0, y0, w, h);

    x.save();
    x.beginPath(); x.rect(x0, y0, w, h); x.clip();
    // 통행로 중앙 발광 스트립 (복도 방향에 맞춰)
    const horiz = w >= h;
    x.strokeStyle = rgba(p.glow, 0.20);
    x.lineWidth = 2;
    x.setLineDash([10, 18]);
    x.beginPath();
    if (horiz) { const my = y0 + h / 2; x.moveTo(x0, my); x.lineTo(x0 + w, my); }
    else { const mx = x0 + w / 2; x.moveTo(mx, y0); x.lineTo(mx, y0 + h); }
    x.stroke();
    x.setLineDash([]);
    x.globalAlpha = 0.5;
    x.strokeStyle = 'rgba(255,255,255,.05)';
    x.lineWidth = 1;
    for (let px = x0 + TS; px < x0 + w; px += TS) { x.beginPath(); x.moveTo(px, y0); x.lineTo(px, y0 + h); x.stroke(); }
    for (let py = y0 + TS; py < y0 + h; py += TS) { x.beginPath(); x.moveTo(x0, py); x.lineTo(x0 + w, py); x.stroke(); }
    x.restore();
  }

  /* ---------------- 2-1. 갑판 안쪽 빈 공간 / 기지 외곽 ---------------- */
  function drawPockets(x) {
    for (let ty = 0; ty < ROWS; ty++) {
      for (let tx = 0; tx < COLS; tx++) {
        if (maskAt(tx, ty) !== 2) continue;
        const px = tx * TS, py = ty * TS;
        x.fillStyle = '#141d2c';
        x.fillRect(px, py, TS, TS);
        x.fillStyle = 'rgba(255,255,255,.022)';
        x.fillRect(px + 1, py + 1, TS - 2, TS - 2);
        // 패널 이음새
        x.strokeStyle = 'rgba(0,0,0,.35)';
        x.lineWidth = 1;
        if (tx % 3 === 0) { x.beginPath(); x.moveTo(px + 0.5, py); x.lineTo(px + 0.5, py + TS); x.stroke(); }
        if (ty % 3 === 0) { x.beginPath(); x.moveTo(px, py + 0.5); x.lineTo(px + TS, py + 0.5); x.stroke(); }
        // 배관 (세로 컨듀잇)
        if (tx % 8 === 3) {
          x.fillStyle = 'rgba(60,80,110,.55)';
          x.fillRect(px + 9, py, 6, TS);
          x.fillStyle = 'rgba(120,190,255,.16)';
          x.fillRect(px + 11, py, 2, TS);
        }
        if (ty % 7 === 2) {
          x.fillStyle = 'rgba(60,80,110,.40)';
          x.fillRect(px, py + 10, TS, 5);
        }
        // 위험 표시
        if ((tx * 13 + ty * 7) % 29 === 0) {
          x.save();
          x.globalAlpha = 0.5;
          x.translate(px + 4, py + 8);
          x.rotate(0.6);
          for (let k = 0; k < 3; k++) {
            x.fillStyle = '#ffd84d';
            x.fillRect(k * 8, 0, 4, 14);
          }
          x.restore();
        }
        // 설비 그리블
        if ((tx * 7 + ty * 11) % 13 === 0) {
          x.fillStyle = 'rgba(90,120,165,.16)';
          round(x, px + 6, py + 7, 12, 8, 2); x.fill();
          x.fillStyle = 'rgba(255,196,77,.35)';
          x.fillRect(px + 8, py + 9, 8, 1.5);
        }
        // 안쪽 그림자
        const sh = (nx, ny, a) => {
          if (maskAt(nx, ny) === 3) {
            const g = x.createLinearGradient(px, py, px + (nx < tx ? 10 : nx > tx ? -10 : 0), py + (ny < ty ? 10 : ny > ty ? -10 : 0));
            g.addColorStop(0, `rgba(0,0,0,${a})`);
            g.addColorStop(1, 'rgba(0,0,0,0)');
            x.fillStyle = g;
            x.fillRect(px, py, TS, TS);
          }
        };
        sh(tx - 1, ty, 0.45); sh(tx + 1, ty, 0.45); sh(tx, ty - 1, 0.5); sh(tx, ty + 1, 0.35);
      }
    }
  }

  // 기지 외곽 림 라이트 (우주와 맞닿은 벽)
  function drawDeckRim(x) {
    MD.walls.forEach((wi) => {
      const tx = wi % COLS, ty = Math.floor(wi / COLS);
      const px = tx * TS, py = ty * TS;
      const edges = [
        [tx, ty - 1, 0, -1], [tx, ty + 1, 0, 1], [tx - 1, ty, -1, 0], [tx + 1, ty, 1, 0]
      ];
      edges.forEach(([nx, ny, dx, dy]) => {
        if (maskAt(nx, ny) !== 1) return;
        x.save();
        const gx = px + (dx < 0 ? -7 : dx > 0 ? TS : 0);
        const gy = py + (dy < 0 ? -7 : dy > 0 ? TS : 0);
        const g = dx ? x.createLinearGradient(gx, 0, gx + 7 * dx, 0) : x.createLinearGradient(0, gy, 0, gy + 7 * dy);
        g.addColorStop(0, 'rgba(110,170,240,.22)');
        g.addColorStop(1, 'rgba(110,170,240,0)');
        x.fillStyle = g;
        if (dx) x.fillRect(dx < 0 ? px - 7 : px + TS, py,
          7, TS);
        else x.fillRect(px, dy < 0 ? py - 7 : py + TS, TS, 7);
        x.restore();
        // 밝은 테두리
        x.fillStyle = 'rgba(150,200,255,.42)';
        if (dx) x.fillRect(dx < 0 ? px : px + TS - 1.4, py, 1.4, TS);
        else x.fillRect(px, dy < 0 ? py : py + TS - 1.4, TS, 1.4);
      });
    });
  }

  /* ---------------- 3. 벽 ---------------- */
  // 벽이 방 안쪽으로 드리우는 입체 그림자
  function drawWallFaces(x) {
    for (let ty = 0; ty < ROWS; ty++) {
      for (let tx = 0; tx < COLS; tx++) {
        if (!floorAt(tx, ty)) continue;
        const px = tx * TS, py = ty * TS;
        const above = !floorAt(tx, ty - 1);
        const left = !floorAt(tx - 1, ty);
        const right = !floorAt(tx + 1, ty);
        if (above) {
          const g = x.createLinearGradient(0, py, 0, py + 13);
          g.addColorStop(0, 'rgba(2,4,10,.62)');
          g.addColorStop(0.5, 'rgba(2,4,10,.24)');
          g.addColorStop(1, 'rgba(2,4,10,0)');
          x.fillStyle = g;
          x.fillRect(px, py, TS, 13);
          // 벽 하단 금속 띠
          x.fillStyle = 'rgba(58,72,104,.55)';
          x.fillRect(px, py, TS, 3);
          x.fillStyle = 'rgba(150,180,225,.35)';
          x.fillRect(px, py, TS, 1);
        }
        if (left) {
          const g = x.createLinearGradient(px, 0, px + 12, 0);
          g.addColorStop(0, 'rgba(2,4,10,.55)');
          g.addColorStop(1, 'rgba(2,4,10,0)');
          x.fillStyle = g; x.fillRect(px, py, 12, TS);
        }
        if (right) {
          const g = x.createLinearGradient(px + TS, 0, px + TS - 12, 0);
          g.addColorStop(0, 'rgba(2,4,10,.55)');
          g.addColorStop(1, 'rgba(2,4,10,0)');
          x.fillStyle = g; x.fillRect(px + TS - 12, py, 12, TS);
        }
      }
    }
  }

  // 벽 상판 (금속 베벨)
  function drawWallTops(x) {
    MD.walls.forEach((wi) => {
      const tx = wi % COLS, ty = Math.floor(wi / COLS);
      const px = tx * TS, py = ty * TS;
      // 바탕
      const g = x.createLinearGradient(px, py, px + TS, py + TS);
      g.addColorStop(0, '#2b3651');
      g.addColorStop(0.5, '#222b42');
      g.addColorStop(1, '#151b2c');
      x.fillStyle = g;
      x.fillRect(px, py, TS, TS);

      // 이음새 (2타일 주기)
      if ((tx % 2 === 0) && (ty % 2 === 0)) {
        x.strokeStyle = 'rgba(0,0,0,.45)';
        x.lineWidth = 1;
        x.beginPath(); x.moveTo(px, py + 0.5); x.lineTo(px + TS, py + 0.5); x.stroke();
        x.beginPath(); x.moveTo(px + 0.5, py); x.lineTo(px + 0.5, py + TS); x.stroke();
        // 리벳
        x.fillStyle = 'rgba(180,205,255,.22)';
        x.beginPath(); x.arc(px + 4, py + 4, 1.3, 0, 7); x.fill();
        x.beginPath(); x.arc(px + TS - 4, py + TS - 4, 1.3, 0, 7); x.fill();
      }

      // 베벨: 위/왼 밝게, 아래/오른 어둡게
      const up = !MD.wallAt(tx, ty - 1);
      const dn = !MD.wallAt(tx, ty + 1);
      const lf = !MD.wallAt(tx - 1, ty);
      const rt = !MD.wallAt(tx + 1, ty);
      if (up) {
        const tg = x.createLinearGradient(0, py, 0, py + 7);
        tg.addColorStop(0, 'rgba(146,176,226,.55)');
        tg.addColorStop(1, 'rgba(146,176,226,0)');
        x.fillStyle = tg; x.fillRect(px, py, TS, 7);
      }
      if (lf) {
        const lg = x.createLinearGradient(px, 0, px + 5, 0);
        lg.addColorStop(0, 'rgba(146,176,226,.28)');
        lg.addColorStop(1, 'rgba(146,176,226,0)');
        x.fillStyle = lg; x.fillRect(px, py, 5, TS);
      }
      if (dn) {
        const dg = x.createLinearGradient(0, py + TS, 0, py + TS - 8);
        dg.addColorStop(0, 'rgba(0,0,0,.65)');
        dg.addColorStop(1, 'rgba(0,0,0,0)');
        x.fillStyle = dg; x.fillRect(px, py + TS - 8, TS, 8);
        // 바깥으로 튀어나온 선
        x.fillStyle = 'rgba(8,10,18,.8)';
        x.fillRect(px, py + TS - 1.5, TS, 1.5);
      }
      if (rt) {
        const rg2 = x.createLinearGradient(px + TS, 0, px + TS - 6, 0);
        rg2.addColorStop(0, 'rgba(0,0,0,.5)');
        rg2.addColorStop(1, 'rgba(0,0,0,0)');
        x.fillStyle = rg2; x.fillRect(px + TS - 6, py, 6, TS);
      }
    });
  }

  // 방 둘레 네온 트림
  function drawTrims(x) {
    for (let ty = 0; ty < ROWS; ty++) {
      for (let tx = 0; tx < COLS; tx++) {
        if (!floorAt(tx, ty)) continue;
        const zid = roomAt(tx, ty);
        const p = pal(zid || 'hall');
        const px = tx * TS, py = ty * TS;
        if (!floorAt(tx, ty - 1)) {
          const g = x.createLinearGradient(0, py + 2, 0, py + 17);
          g.addColorStop(0, rgba(p.glow, 0.42));
          g.addColorStop(1, rgba(p.glow, 0));
          x.fillStyle = g; x.fillRect(px, py + 2, TS, 15);
          x.fillStyle = rgba(p.glow, 0.95);
          x.fillRect(px, py + 2, TS, 1.8);
        }
        if (!floorAt(tx, ty + 1)) {
          x.fillStyle = rgba(p.glow, 0.65);
          x.fillRect(px, py + TS - 2.2, TS, 1.8);
        }
        if (!floorAt(tx - 1, ty)) {
          x.fillStyle = rgba(p.glow, 0.65);
          x.fillRect(px + 1, py, 1.8, TS);
        }
        if (!floorAt(tx + 1, ty)) {
          x.fillStyle = rgba(p.glow, 0.65);
          x.fillRect(px + TS - 2.8, py, 1.8, TS);
        }
      }
    }
  }

  /* ---------------- 4. 창문 ---------------- */
  function drawWindows(x) {
    // 바깥 우주에 면한 벽에만 창문 (가로 3타일 / 세로 3타일, 7칸 간격)
    const mark = new Set();
    const scanH = (dirY) => {
      for (let ty = 0; ty < ROWS; ty++) {
        let run = [];
        for (let tx = 0; tx <= COLS; tx++) {
          const wallFace = tx < COLS && MD.wallAt(tx, ty) &&
            (dirY < 0 ? (floorAt(tx, ty + 1) && maskAt(tx, ty - 1) === 1)
                      : (floorAt(tx, ty - 1) && maskAt(tx, ty + 1) === 1));
          if (wallFace) run.push(tx);
          else {
            if (run.length >= 5) {
              for (let i = 1; i + 2 < run.length; i += 7) {
                const k = run[i];
                if (mark.has(k + ',' + ty)) continue;
                mark.add(k + ',' + ty);
                windowPane(x, k * TS + 2, ty * TS + 5, TS * 2 + TS - 4, TS - 10, true);
              }
            }
            run = [];
          }
        }
      }
    };
    const scanV = (dirX) => {
      for (let tx = 0; tx < COLS; tx++) {
        let run = [];
        for (let ty = 0; ty <= ROWS; ty++) {
          const wallFace = ty < ROWS && MD.wallAt(tx, ty) &&
            (dirX < 0 ? (floorAt(tx + 1, ty) && maskAt(tx - 1, ty) === 1)
                      : (floorAt(tx - 1, ty) && maskAt(tx + 1, ty) === 1));
          if (wallFace) run.push(ty);
          else {
            if (run.length >= 5) {
              for (let i = 1; i + 2 < run.length; i += 7) {
                const k = run[i];
                if (mark.has(tx + ',' + k)) continue;
                mark.add(tx + ',' + k);
                windowPane(x, tx * TS + 5, k * TS + 2, TS - 10, TS * 2 + TS - 4, false);
              }
            }
            run = [];
          }
        }
      }
    };
    scanH(-1); scanH(1); scanV(-1); scanV(1);
  }

  function windowPane(x, px, py, pw, ph, horiz) {
    x.save();
    round(x, px, py, pw, ph, 4);
    x.save();
    x.clip();
    // 유리 안쪽 우주
    const g = x.createLinearGradient(px, py, px + pw, py + ph);
    g.addColorStop(0, '#060b1c');
    g.addColorStop(0.5, '#0a1430');
    g.addColorStop(1, '#04070f');
    x.fillStyle = g;
    x.fillRect(px, py, pw, ph);
    // 별
    for (let i = 0; i < Math.max(6, Math.round(pw * ph / 90)); i++) {
      const sx = px + rnd() * pw, sy = py + rnd() * ph, r = 0.4 + rnd() * 1.1;
      x.fillStyle = `rgba(210,232,255,${0.3 + rnd() * 0.6})`;
      x.beginPath(); x.arc(sx, sy, r, 0, 7); x.fill();
    }
    // 유리 반사
    const gl = x.createLinearGradient(px, py, px + pw, py + ph);
    gl.addColorStop(0, 'rgba(160,210,255,.10)');
    gl.addColorStop(0.42, 'rgba(160,210,255,0)');
    gl.addColorStop(1, 'rgba(120,170,240,.06)');
    x.fillStyle = gl;
    x.fillRect(px, py, pw, ph);
    x.restore();
    // 금속 프레임
    x.strokeStyle = 'rgba(96,124,170,.55)';
    x.lineWidth = 1.4;
    x.stroke();
    x.strokeStyle = 'rgba(170,205,255,.22)';
    x.lineWidth = 0.8;
    round(x, px + 1.5, py + 1.5, pw - 3, ph - 3, 3);
    x.stroke();
    // 창틀 기둥
    x.strokeStyle = 'rgba(120,150,205,.55)';
    x.lineWidth = 1.2;
    if (horiz) {
      x.beginPath(); x.moveTo(px + pw / 2, py); x.lineTo(px + pw / 2, py + ph); x.stroke();
    } else {
      x.beginPath(); x.moveTo(px, py + ph / 2); x.lineTo(px + pw, py + ph / 2); x.stroke();
    }
    x.restore();
  }

  /* ---------------- 5. 정적 소품 ---------------- */
  // 금속판(그림자 + 베벨 + 리벳)
  function plate(x, px, py, pw, ph, c1, c2, r) {
    x.save();
    x.shadowColor = 'rgba(0,0,0,.55)';
    x.shadowBlur = 8;
    x.shadowOffsetY = 3;
    round(x, px, py, pw, ph, r == null ? 6 : r);
    const g = x.createLinearGradient(px, py, px + pw * 0.6, py + ph);
    g.addColorStop(0, c1);
    g.addColorStop(1, c2);
    x.fillStyle = g;
    x.fill();
    x.restore();

    round(x, px, py, pw, ph, r == null ? 6 : r);
    x.strokeStyle = 'rgba(255,255,255,.18)';
    x.lineWidth = 1;
    x.stroke();
    // 상단 하이라이트
    x.save();
    round(x, px, py, pw, ph, r == null ? 6 : r);
    x.clip();
    x.fillStyle = 'rgba(255,255,255,.10)';
    x.fillRect(px, py, pw, 2);
    x.fillStyle = 'rgba(0,0,0,.30)';
    x.fillRect(px, py + ph - 3, pw, 3);
    x.restore();
  }

  function screen(x, px, py, pw, ph, color) {
    round(x, px, py, pw, ph, 3);
    const g = x.createLinearGradient(px, py, px, py + ph);
    g.addColorStop(0, rgba(color, 0.85));
    g.addColorStop(1, rgba(color, 0.35));
    x.fillStyle = '#05121a';
    x.fill();
    x.fillStyle = g;
    x.fillRect(px + 1.5, py + 1.5, pw - 3, ph - 3);
    x.fillStyle = 'rgba(255,255,255,.35)';
    for (let i = 0; i < 3; i++) x.fillRect(px + 3, py + 3 + i * 3, (pw - 6) * (0.35 + rnd() * 0.6), 1);
    x.strokeStyle = 'rgba(255,255,255,.28)';
    x.lineWidth = 0.8;
    round(x, px, py, pw, ph, 3);
    x.stroke();
  }

  function crate(x, px, py, pw, ph) {
    plate(x, px, py, pw, ph, '#6b5a44', '#3d3326', 4);
    x.save();
    round(x, px, py, pw, ph, 4); x.clip();
    x.strokeStyle = 'rgba(20,16,10,.55)';
    x.lineWidth = 2;
    x.beginPath(); x.moveTo(px + 5, py + 3); x.lineTo(px + 5, py + ph - 3); x.stroke();
    x.beginPath(); x.moveTo(px + pw - 5, py + 3); x.lineTo(px + pw - 5, py + ph - 3); x.stroke();
    // 위험 표시 띠
    x.fillStyle = 'rgba(255,196,77,.85)';
    x.fillRect(px + 8, py + ph * 0.45, pw - 16, 3);
    x.restore();
  }

  function consoleUnit(x, px, py, pw, ph, color) {
    plate(x, px, py, pw, ph + 5, '#3c4a68', '#1b2334', 5);
    screen(x, px + 4, py + 4, pw - 8, ph - 6, color);
    // 조작 버튼
    x.fillStyle = rgba(color, 0.9);
    x.beginPath(); x.arc(px + pw * 0.25, py + ph - 1, 1.8, 0, 7); x.fill();
    x.fillStyle = 'rgba(255,120,140,.9)';
    x.beginPath(); x.arc(px + pw * 0.5, py + ph - 1, 1.8, 0, 7); x.fill();
  }

  function drawPropsStatic(x) {
    const S = (t) => t * TS;

    /* --- 조종실: 계기판 + 조종석 + 대형 뷰포트 --- */
    const cp = PAL.cockpit;
    // 전면 뷰포트 (위쪽 벽 안쪽)
    round(x, S(6), S(3) + 2, S(10), 16, 5);
    const vg = x.createLinearGradient(0, S(3), 0, S(3) + 18);
    vg.addColorStop(0, '#081428'); vg.addColorStop(1, '#0d2340');
    x.fillStyle = vg; x.fill();
    for (let i = 0; i < 40; i++) {
      x.fillStyle = `rgba(200,230,255,${0.25 + rnd() * 0.6})`;
      x.beginPath(); x.arc(S(6) + 3 + rnd() * (S(10) - 6), S(3) + 3 + rnd() * 12, 0.5 + rnd(), 0, 7); x.fill();
    }
    x.strokeStyle = rgba(cp.glow, 0.5); x.lineWidth = 1.4; round(x, S(6), S(3) + 2, S(10), 16, 5); x.stroke();
    // 계기판
    consoleUnit(x, S(6), S(4) + 18, S(3) - 8, 18, cp.glow);
    consoleUnit(x, S(10) + 4, S(4) + 18, S(3) - 8, 18, cp.glow);
    consoleUnit(x, S(14), S(4) + 18, S(2), 18, cp.glow);
    // 조종석 2개
    [[8, 8], [12, 8]].forEach(([tx, ty]) => {
      const px = S(tx) + 4, py = S(ty) + 4;
      plate(x, px, py - 14, 30, 16, '#3a4664', '#1a2130', 7);
      x.fillStyle = 'rgba(20,26,40,.95)';
      round(x, px + 3, py + 6, 24, 12, 5); x.fill();
      x.fillStyle = rgba(cp.glow, 0.35);
      round(x, px + 5, py + 8, 20, 4, 2); x.fill();
    });

    /* --- 식당: 카운터 + 원형 테이블 --- */
    const ca = PAL.cafe;
    plate(x, S(22) + 6, S(16) + 6, S(7), 20, '#4a3a46', '#241b23', 6);   // 카운터
    x.fillStyle = 'rgba(255,255,255,.12)';
    for (let i = 0; i < 5; i++) x.fillRect(S(22) + 12 + i * 10, S(16) + 10, 5, 12);
    [[26, 22], [33, 22], [26, 25], [33, 25]].forEach(([tx, ty]) => {
      const cx = S(tx) + 24, cy = S(ty) + 24;
      // 테이블 그림자
      x.save(); x.globalAlpha = 0.5;
      x.fillStyle = '#02040a';
      x.beginPath(); x.ellipse(cx, cy + 5, 30, 24, 0, 0, 7); x.fill();
      x.restore();
      const g = x.createRadialGradient(cx - 8, cy - 10, 2, cx, cy, 30);
      g.addColorStop(0, '#2f3b52');
      g.addColorStop(0.62, '#1b2334');
      g.addColorStop(1, '#0d1220');
      x.fillStyle = g;
      x.beginPath(); x.ellipse(cx, cy, 29, 24, 0, 0, 7); x.fill();
      x.strokeStyle = 'rgba(120,180,255,.55)';
      x.lineWidth = 1.4;
      x.beginPath(); x.ellipse(cx, cy, 29, 24, 0, 0, 7); x.stroke();
      // 홀로그램 접시
      x.strokeStyle = rgba(ca.glow, 0.5);
      x.lineWidth = 1;
      x.beginPath(); x.ellipse(cx, cy, 20, 16, 0, 0, 7); x.stroke();
      x.setLineDash([4, 5]);
      x.strokeStyle = rgba(ca.glow, 0.35);
      x.beginPath(); x.ellipse(cx, cy, 13, 10, 0, 0, 7); x.stroke();
      x.setLineDash([]);
      x.fillStyle = 'rgba(111,240,198,.55)';
      x.beginPath(); x.arc(cx + 6, cy - 4, 2, 0, 7); x.fill();
      x.fillStyle = 'rgba(255,216,77,.55)';
      x.beginPath(); x.arc(cx - 5, cy + 3, 1.8, 0, 7); x.fill();
    });

    // 의자 (테이블 둘레)
    [[26, 22], [33, 22], [26, 25], [33, 25]].forEach(([tx, ty]) => {
      const cx = S(tx) + 24, cy = S(ty) + 24;
      [[-36, 0], [36, 0], [0, -32], [0, 32]].forEach(([ox, oy]) => {
        x.save();
        x.fillStyle = 'rgba(0,0,0,.4)';
        x.beginPath(); x.ellipse(cx + ox, cy + oy + 3, 8, 5, 0, 0, 7); x.fill();
        const g2 = x.createRadialGradient(cx + ox - 2, cy + oy - 3, 1, cx + ox, cy + oy, 9);
        g2.addColorStop(0, '#3c4a63');
        g2.addColorStop(1, '#161d2b');
        x.fillStyle = g2;
        x.beginPath(); x.ellipse(cx + ox, cy + oy, 8, 6, 0, 0, 7); x.fill();
        x.strokeStyle = 'rgba(140,190,255,.25)'; x.lineWidth = 1;
        x.beginPath(); x.ellipse(cx + ox, cy + oy, 8, 6, 0, 0, 7); x.stroke();
        x.restore();
      });
    });
    // 음식 분배기
    const dispX = S(35) + 10, dispY = S(17) + 8;
    plate(x, dispX, dispY, 22, 26, '#33304a', '#151320', 6);
    x.fillStyle = rgba(ca.glow, 0.85);
    x.fillRect(dispX + 5, dispY + 5, 12, 8);
    x.fillStyle = 'rgba(255,255,255,.25)';
    x.fillRect(dispX + 6, dispY + 16, 10, 2);

    /* --- 의무실: 캡슐 + 모니터 --- */
    const mb = PAL.medbay;
    [[45, 5], [50, 5]].forEach(([tx, ty]) => {
      const px = S(tx) + 3, py = S(ty) + 3, pw = S(2) - 6, ph = S(4) - 6;
      plate(x, px, py, pw, ph, '#22484c', '#0d2124', 12);
      // 유리 캡슐 내부
      round(x, px + 5, py + 6, pw - 10, ph - 16, 10);
      const cg = x.createLinearGradient(0, py + 6, 0, py + ph - 10);
      cg.addColorStop(0, rgba(mb.glow, 0.55));
      cg.addColorStop(1, rgba(mb.glow, 0.12));
      x.fillStyle = cg; x.fill();
      x.fillStyle = 'rgba(255,255,255,.35)';
      round(x, px + 9, py + 10, (pw - 18) * 0.35, ph - 24, 4); x.fill();
      // 발광 테두리
      x.strokeStyle = rgba(mb.glow, 0.8); x.lineWidth = 1.2;
      round(x, px + 5, py + 6, pw - 10, ph - 16, 10); x.stroke();
    });
    consoleUnit(x, S(47), S(4) + 4, S(3), 16, mb.glow);

    /* --- 보안실: 모니터 벽 + 책상 --- */
    const sec = PAL.security;
    plate(x, S(5), S(19) + 6, S(4), 22, '#3b3355', '#1c1730', 6);
    plate(x, S(12), S(19) + 6, S(4), 22, '#3b3355', '#1c1730', 6);
    for (let i = 0; i < 3; i++) {
      screen(x, S(5) + 6 + i * 28, S(19) + 12, 22, 14, i === 1 ? '#ff9d4d' : sec.glow);
      screen(x, S(12) + 6 + i * 28, S(19) + 12, 22, 14, i === 2 ? '#4ef0c0' : sec.glow);
    }
    // 카메라
    [[6, 22], [16, 22]].forEach(([tx, ty]) => {
      const px = S(tx) + 8, py = S(ty) + 8;
      plate(x, px, py, 14, 10, '#4a4266', '#221c36', 3);
      x.fillStyle = 'rgba(255,90,120,.9)';
      x.beginPath(); x.arc(px + 11, py + 3, 1.6, 0, 7); x.fill();
    });

    /* --- 실험실: 배양 탱크 + 테이블 --- */
    const lb = PAL.lab;
    [[46, 23], [51, 23]].forEach(([tx, ty]) => {
      const px = S(tx) + 4, py = S(ty) + 4, pw = S(2) - 8, ph = S(3) - 8;
      plate(x, px, py, pw, ph, '#41234a', '#1e1024', 8);
      round(x, px + 4, py + 4, pw - 8, ph - 8, 6);
      const tg = x.createLinearGradient(0, py, 0, py + ph);
      tg.addColorStop(0, rgba(lb.glow, 0.18));
      tg.addColorStop(1, rgba(lb.glow, 0.62));
      x.fillStyle = tg; x.fill();
      x.strokeStyle = rgba(lb.glow, 0.85); x.lineWidth = 1.2;
      round(x, px + 4, py + 4, pw - 8, ph - 8, 6); x.stroke();
    });
    consoleUnit(x, S(44), S(20) + 4, S(3), 16, lb.glow);
    consoleUnit(x, S(52), S(20) + 4, S(2), 16, lb.glow);
    plate(x, S(46), S(26) + 2, S(6), 14, '#3d2447', '#1c1024', 5);

    /* --- 엔진실: 엔진 코어 + 배관 --- */
    const en = PAL.engine;
    [[5, 34], [13, 34]].forEach(([tx, ty]) => {
      const cx = S(tx) + S(3) / 2, cy = S(ty) + S(3) / 2;
      // 하우징
      x.save();
      x.shadowColor = 'rgba(0,0,0,.6)'; x.shadowBlur = 12; x.shadowOffsetY = 4;
      x.fillStyle = '#2a1c18';
      x.beginPath(); x.arc(cx, cy, S(3) / 2 - 4, 0, 7); x.fill();
      x.restore();
      const hg = x.createRadialGradient(cx - 10, cy - 12, 4, cx, cy, S(3) / 2 - 4);
      hg.addColorStop(0, '#5b4a45'); hg.addColorStop(1, '#241715');
      x.fillStyle = hg;
      x.beginPath(); x.arc(cx, cy, S(3) / 2 - 6, 0, 7); x.fill();
      // 코어
      x.fillStyle = en.glow;
      x.beginPath(); x.arc(cx, cy, 11, 0, 7); x.fill();
      // 팬 블레이드
      x.strokeStyle = 'rgba(20,12,10,.55)'; x.lineWidth = 3;
      for (let i = 0; i < 6; i++) {
        const a = i * Math.PI / 3;
        x.beginPath(); x.moveTo(cx, cy); x.lineTo(cx + Math.cos(a) * 22, cy + Math.sin(a) * 22); x.stroke();
      }
      x.strokeStyle = rgba(en.glow, 0.55); x.lineWidth = 1.4;
      x.beginPath(); x.arc(cx, cy, S(3) / 2 - 10, 0, 7); x.stroke();
    });
    // 배관
    x.strokeStyle = '#3a2a25'; x.lineWidth = 7; x.lineCap = 'round';
    x.beginPath(); x.moveTo(S(8) + 12, S(34)); x.lineTo(S(8) + 12, S(35) + 6); x.lineTo(S(13), S(35) + 6); x.stroke();
    x.strokeStyle = 'rgba(255,140,90,.30)'; x.lineWidth = 2;
    x.beginPath(); x.moveTo(S(8) + 12, S(34)); x.lineTo(S(8) + 12, S(35) + 6); x.lineTo(S(13), S(35) + 6); x.stroke();

    /* --- 전기실: 배전반 + 위험 표시 --- */
    const el = PAL.electrical;
    [[44, 34], [48, 34], [52, 34]].forEach(([tx, ty]) => {
      plate(x, S(tx), S(ty), S(2) - 2, S(2) - 2, '#4b4326', '#221d10', 4);
      x.save();
      round(x, S(tx), S(ty), S(2) - 2, S(2) - 2, 4); x.clip();
      for (let i = 0; i < 4; i++) {
        x.fillStyle = i % 2 ? 'rgba(255,214,77,.75)' : 'rgba(30,26,12,.9)';
        x.save();
        x.translate(S(tx) + i * 11, S(ty));
        x.rotate(0.5);
        x.fillRect(0, -6, 6, 60);
        x.restore();
      }
      x.restore();
      screen(x, S(tx) + 5, S(ty) + 22, S(2) - 12, 14, el.glow);
    });

    /* --- 창고: 상자 + 선반 --- */
    [[24, 34], [27, 34], [24, 37], [33, 34], [34, 37]].forEach(([tx, ty]) => crate(x, S(tx) + 3, S(ty) + 3, S(2) - 6, S(2) - 6));
    plate(x, S(23), S(33) + 3, S(13), 12, '#3a4558', '#1a2130', 4);
    x.fillStyle = 'rgba(255,255,255,.10)';
    x.fillRect(S(23) + 4, S(33) + 6, S(13) - 8, 2);
  }

  /* ---------------- 6. 동적 조명/소품 ---------------- */
  const LIGHTS = [];
  function pushLight(type, x, y, r, color, extra) {
    LIGHTS.push(Object.assign({ type, x, y, r, color, phase: rnd() * 6.28 }, extra || {}));
  }
  function buildLights() {
    const S = (t) => t * TS;
    // 구역별 천장 조명
    const lamps = [
      ['cafe', 30, 22, 108], ['cockpit', 10, 7, 120], ['medbay', 48, 7, 120],
      ['security', 10, 23, 110], ['lab', 48, 23, 110], ['engine', 10, 37, 120],
      ['electrical', 48, 37, 110], ['storage', 29, 36, 110]
    ];
    lamps.forEach(([id, tx, ty, r]) => pushLight('lamp', S(tx), S(ty), r, pal(id).glow));
    // 테이블 홀로그램
    [[26, 22], [33, 22], [26, 25], [33, 25]].forEach(([tx, ty]) => pushLight('holo', S(tx) + 24, S(ty) + 24, 30, PAL.cafe.glow));
    // 엔진 코어
    [[5, 34], [13, 34]].forEach(([tx, ty]) => pushLight('core', S(tx) + S(3) / 2, S(ty) + S(3) / 2, 46, PAL.engine.glow));
    // 배양 탱크
    [[46, 23], [51, 23]].forEach(([tx, ty]) => pushLight('tank', S(tx) + 24, S(ty) + 36, 40, PAL.lab.glow));
    // 의무 캡슐
    [[45, 5], [50, 5]].forEach(([tx, ty]) => pushLight('capsule', S(tx) + 24, S(ty) + 48, 34, PAL.medbay.glow));
    // 콘솔 화면 깜빡임
    [[6, 4], [10, 4], [14, 4]].forEach(([tx, ty]) => pushLight('screen', S(tx), S(4) + 22, 20, PAL.cockpit.glow));
    [[5, 19], [12, 19]].forEach(([tx, ty]) => pushLight('screen', S(tx), S(19) + 16, 22, PAL.security.glow));
    // 전기실 스파크
    [[44, 34], [48, 34], [52, 34]].forEach(([tx, ty]) => pushLight('spark', S(tx) + 20, S(ty) + 20, 26, PAL.electrical.glow));
    // 창고 김
    [[26, 39], [32, 35]].forEach(([tx, ty]) => pushLight('steam', S(tx), S(ty), 22, PAL.storage.glow));
    // 복도 유도등
    [[20, 12], [40, 12], [20, 30], [40, 30], [30, 30]].forEach(([tx, ty]) => pushLight('lamp', S(tx), S(ty), 70, PAL.hall.glow));
  }

  function drawDynamic(x, now, view, dim) {
    const d = dim == null ? 1 : dim;
    const t = now / 1000;
    const inView = (L, pad) => L.x > view.x - pad && L.x < view.x + view.w + pad && L.y > view.y - pad && L.y < view.y + view.h + pad;

    for (let i = 0; i < LIGHTS.length; i++) {
      const L = LIGHTS[i];
      if (!inView(L, 160)) continue;
      switch (L.type) {
        case 'lamp': {
          const pulse = 0.72 + 0.28 * Math.sin(t * 1.4 + L.phase);
          const g = x.createRadialGradient(L.x, L.y, 0, L.x, L.y, L.r);
          g.addColorStop(0, rgba(L.color, 0.16 * pulse * d));
          g.addColorStop(0.5, rgba(L.color, 0.05 * pulse * d));
          g.addColorStop(1, rgba(L.color, 0));
          x.save();
          x.globalCompositeOperation = 'lighter';
          x.fillStyle = g;
          x.beginPath(); x.arc(L.x, L.y, L.r, 0, 7); x.fill();
          x.restore();
          break;
        }
        case 'holo': {
          const spin = t * 0.55 + L.phase;
          x.save();
          x.globalAlpha = 0.55 * d;
          x.strokeStyle = rgba(L.color, 0.85);
          x.lineWidth = 1.6;
          x.setLineDash([6, 9]);
          x.lineDashOffset = -spin * 14;
          x.beginPath(); x.ellipse(L.x, L.y, 21, 16, 0, 0, 7); x.stroke();
          x.setLineDash([]);
          // 스캔 라인
          const sy = L.y + Math.sin(spin * 1.6) * 12;
          x.strokeStyle = rgba(L.color, 0.55);
          x.lineWidth = 1;
          x.beginPath(); x.moveTo(L.x - 18, sy); x.lineTo(L.x + 18, sy); x.stroke();
          // 떠 있는 아이콘
          x.globalAlpha = 0.75 * d;
          x.font = '13px sans-serif';
          x.textAlign = 'center';
          x.fillText('🍽', L.x, L.y - 6 + Math.sin(spin * 2) * 1.5);
          x.restore();
          break;
        }
        case 'core': {
          const pulse = 0.55 + 0.45 * Math.sin(t * 3 + L.phase);
          const g = x.createRadialGradient(L.x, L.y, 2, L.x, L.y, L.r);
          g.addColorStop(0, rgba(L.color, 0.55 * pulse * d));
          g.addColorStop(0.4, rgba(L.color, 0.20 * pulse * d));
          g.addColorStop(1, rgba(L.color, 0));
          x.save();
          x.globalCompositeOperation = 'lighter';
          x.fillStyle = g;
          x.beginPath(); x.arc(L.x, L.y, L.r, 0, 7); x.fill();
          x.restore();
          // 회전 링
          x.save();
          x.translate(L.x, L.y);
          x.rotate(t * 1.6 + L.phase);
          x.strokeStyle = rgba(L.color, Utils.clamp(0.55 * d, 0, 1));
          x.lineWidth = 2;
          x.setLineDash([10, 14]);
          x.beginPath(); x.arc(0, 0, 25, 0, 7); x.stroke();
          x.restore();
          break;
        }
        case 'tank': {
          const b = (t * 0.5 + L.phase) % 1;
          x.save();
          x.globalAlpha = 0.7 * d;
          x.fillStyle = rgba(L.color, 0.5);
          x.beginPath(); x.arc(L.x - 6, L.y - b * 26, 2 + b * 1.4, 0, 7); x.fill();
          x.beginPath(); x.arc(L.x + 5, L.y - ((b + 0.5) % 1) * 26, 1.6, 0, 7); x.fill();
          x.restore();
          break;
        }
        case 'capsule': {
          const pulse = 0.5 + 0.5 * Math.sin(t * 1.9 + L.phase);
          const g = x.createRadialGradient(L.x, L.y, 0, L.x, L.y, L.r);
          g.addColorStop(0, rgba(L.color, 0.22 * pulse * d));
          g.addColorStop(1, rgba(L.color, 0));
          x.save(); x.globalCompositeOperation = 'lighter';
          x.fillStyle = g;
          x.beginPath(); x.arc(L.x, L.y, L.r, 0, 7); x.fill();
          x.restore();
          break;
        }
        case 'screen': {
          const flick = 0.6 + 0.4 * Math.sin(t * 7 + L.phase) * Math.sin(t * 2.3 + L.phase);
          x.save();
          x.globalCompositeOperation = 'lighter';
          x.globalAlpha = Utils.clamp(0.35 * flick * d, 0, 1);
          x.fillStyle = rgba(L.color, 0.5);
          x.fillRect(L.x + 6, L.y - 6, 30, 14);
          x.restore();
          break;
        }
        case 'spark': {
          const cyc = (t * 1.1 + L.phase) % 3.2;
          if (cyc < 0.22) {
            x.save();
            x.globalCompositeOperation = 'lighter';
            x.strokeStyle = `rgba(255,250,200,${0.9 * (1 - cyc / 0.22)})`;
            x.lineWidth = 1.6;
            x.beginPath();
            let px = L.x + (Math.random() - 0.5) * 8, py = L.y;
            x.moveTo(px, py);
            for (let k = 0; k < 4; k++) {
              px += (Math.random() - 0.5) * 12;
              py += 4 + Math.random() * 5;
              x.lineTo(px, py);
            }
            x.stroke();
            const g = x.createRadialGradient(L.x, L.y, 0, L.x, L.y, L.r);
            g.addColorStop(0, `rgba(255,240,180,${0.35 * (1 - cyc / 0.22)})`);
            g.addColorStop(1, 'rgba(255,240,180,0)');
            x.fillStyle = g;
            x.beginPath(); x.arc(L.x, L.y, L.r, 0, 7); x.fill();
            x.restore();
          }
          break;
        }
        case 'steam': {
          const b = (t * 0.35 + L.phase) % 1;
          x.save();
          x.globalAlpha = (1 - b) * 0.22 * d;
          x.fillStyle = '#cfe1f5';
          x.beginPath(); x.arc(L.x + Math.sin(b * 6 + L.phase) * 5, L.y - b * 30, 4 + b * 9, 0, 7); x.fill();
          x.restore();
          break;
        }
        default: break;
      }
    }
  }

  const Utils = { clamp: (v, a, b) => Math.max(a, Math.min(b, v)) };

  /* ---------------- 7. 기본 캔버스 ---------------- */
  let BASE = null;
  function buildBase() {
    seed = 20261217;
    const cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    const x = cv.getContext('2d');
    drawVoid(x, W, H);
    buildMask();
    drawPockets(x);
    // 방 바닥
    MD.ROOMS.forEach((r) => drawRoomFloor(x, r));
    MD.CORRIDORS.forEach((r) => drawHallFloor(x, r));
    drawWallFaces(x);
    drawWallTops(x);
    drawDeckRim(x);
    drawWindows(x);
    drawTrims(x);
    drawPropsStatic(x);
    BASE = cv;
    buildLights();
    return cv;
  }

  /* ---------------- 8. 미니맵 ---------------- */
  function drawMini(x, w, h, o) {
    const s = Math.min(w / W, h / H);
    const ox = (w - W * s) / 2, oy = (h - H * s) / 2;
    x.clearRect(0, 0, w, h);
    // 배경
    round(x, 0, 0, w, h, 8);
    x.fillStyle = 'rgba(4,8,18,.92)';
    x.fill();
    x.save();
    x.translate(ox, oy);
    x.scale(s, s);
    // 방
    MD.ROOMS.forEach((r) => {
      const p = pal(r.id);
      const px = r.x0 * TS, py = r.y0 * TS;
      const pw = (r.x1 - r.x0 + 1) * TS, ph = (r.y1 - r.y0 + 1) * TS;
      round(x, px, py, pw, ph, 8);
      x.fillStyle = rgba(p.glow, 0.20);
      x.fill();
      x.strokeStyle = rgba(p.glow, 0.75);
      x.lineWidth = 2 / s * 0.9;
      x.stroke();
    });
    MD.CORRIDORS.forEach((r) => {
      x.fillStyle = 'rgba(120,150,200,.16)';
      x.fillRect(r.x0 * TS, r.y0 * TS, (r.x1 - r.x0 + 1) * TS, (r.y1 - r.y0 + 1) * TS);
    });
    // 방 이름 (방 안에 맞춰 크기 조절 · 넘치면 생략)
    if (o && o.labels) {
      x.textAlign = 'center';
      x.textBaseline = 'middle';
      MD.ROOMS.forEach((r) => {
        const p = pal(r.id);
        const px = r.x0 * TS, py = r.y0 * TS;
        const pw = (r.x1 - r.x0 + 1) * TS, ph = (r.y1 - r.y0 + 1) * TS;
        const label = p.name;
        const fs = Math.min(34, (pw * 0.90) / Math.max(2, label.length));
        if (fs * s < 6.5) return;
        x.save();
        x.beginPath(); x.rect(px + 2, py + 2, pw - 4, ph - 4); x.clip();
        x.font = `800 ${fs}px -apple-system,"Apple SD Gothic Neo",sans-serif`;
        // 글자 뒤 어두운 판
        const tw = x.measureText(label).width;
        const ly = py + ph * 0.66;
        x.fillStyle = 'rgba(4,8,16,.62)';
        x.fillRect(px + pw / 2 - tw / 2 - 7, ly - fs * 0.72, tw + 14, fs * 1.26);
        x.fillStyle = p.soft;
        x.globalAlpha = 0.98;
        x.fillText(label, px + pw / 2, ly);
        x.restore();
      });
    }
    // 나
    if (o && o.me) {
      x.save();
      x.translate(o.me.x, o.me.y);
      x.rotate((o.me.dir || 0) + Math.PI / 2);
      x.beginPath();
      x.moveTo(0, -52); x.lineTo(36, 36); x.lineTo(0, 18); x.lineTo(-36, 36); x.closePath();
      x.fillStyle = '#7ff0d6';
      x.shadowColor = 'rgba(127,240,214,.9)';
      x.shadowBlur = 16;
      x.fill();
      x.restore();
    }
    x.restore();
    // 테두리
    round(x, 0.5, 0.5, w - 1, h - 1, 8);
    x.strokeStyle = 'rgba(140,190,255,.35)';
    x.lineWidth = 1;
    x.stroke();
  }

  global.SpaceArt = { buildBase, drawDynamic, drawMini, PAL, pal, rgba, round, get BASE() { return BASE; } };
})(window);
