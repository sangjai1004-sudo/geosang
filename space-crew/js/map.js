/* 우주 기지 맵 — 타일 그리드 기반 (충돌·시야·렌더링 공용) */
(function (global) {
  'use strict';

  const TS = 24;
  const COLS = 60;
  const ROWS = 44;

  // 방(내부) 타일 사각형. x0..x1, y0..y1 포함.
  const ROOMS = [
    { id: 'cafe', name: '식당 · 회의실', x0: 22, x1: 37, y0: 16, y1: 27, floor: '#f8d3e2', floor2: '#f2c2d6', icon: '🍩' },
    { id: 'cockpit', name: '조종실', x0: 4, x1: 17, y0: 3, y1: 11, floor: '#cfe2ff', floor2: '#c0d8fb', icon: '🛸' },
    { id: 'medbay', name: '의무실', x0: 42, x1: 55, y0: 3, y1: 11, floor: '#cdf3e0', floor2: '#beebd7', icon: '💉' },
    { id: 'security', name: '보안실', x0: 4, x1: 17, y0: 19, y1: 27, floor: '#ffe8c4', floor2: '#fadfb4', icon: '📹' },
    { id: 'lab', name: '실험실', x0: 42, x1: 55, y0: 19, y1: 27, floor: '#e4d9ff', floor2: '#d9ccfb', icon: '🧪' },
    { id: 'engine', name: '엔진실', x0: 4, x1: 17, y0: 33, y1: 41, floor: '#ffe0cf', floor2: '#fbd3bd', icon: '⚙️' },
    { id: 'electrical', name: '전기실', x0: 42, x1: 55, y0: 33, y1: 41, floor: '#fff5b8', floor2: '#f9ec9e', icon: '⚡' },
    { id: 'storage', name: '창고', x0: 23, x1: 36, y0: 33, y1: 40, floor: '#d8ecff', floor2: '#c9e2fb', icon: '📦' }
  ];

  const CORRIDORS = [
    { x0: 19, x1: 21, y0: 7, y1: 38 },   // 왼쪽 복도 기둥
    { x0: 39, x1: 41, y0: 7, y1: 38 },   // 오른쪽 복도 기둥
    { x0: 19, x1: 41, y0: 7, y1: 9 },    // 위쪽 회랑
    { x0: 14, x1: 21, y0: 6, y1: 8 },    // 조종실 연결
    { x0: 38, x1: 45, y0: 6, y1: 8 },    // 의무실 연결
    { x0: 18, x1: 25, y0: 20, y1: 22 },  // 식당 왼쪽
    { x0: 34, x1: 42, y0: 20, y1: 22 },  // 식당 오른쪽
    { x0: 28, x1: 31, y0: 26, y1: 35 },  // 식당 ↔ 창고
    { x0: 14, x1: 21, y0: 21, y1: 23 },  // 보안실 연결
    { x0: 38, x1: 45, y0: 21, y1: 23 },  // 실험실 연결
    { x0: 14, x1: 21, y0: 35, y1: 37 },  // 엔진실 연결
    { x0: 38, x1: 45, y0: 35, y1: 37 }   // 전기실 연결
  ];

  const TASKS = [
    { id: 't_const', room: 'cockpit', name: '별자리 맞추기', short: '별자리', kind: 'stars', tx: 7, ty: 6 },
    { id: 't_pad', room: 'medbay', name: '보안 숫자 입력', short: '숫자', kind: 'keypad', tx: 52, ty: 6 },
    { id: 't_wire', room: 'electrical', name: '전선 연결하기', short: '전선', kind: 'wires', tx: 52, ty: 38 },
    { id: 't_gauge', room: 'engine', name: '엔진 출력 맞추기', short: '엔진', kind: 'gauge', tx: 7, ty: 38 },
    { id: 't_lever', room: 'storage', name: '쓰레기 배출 레버', short: '레버', kind: 'lever', tx: 34, ty: 37 }
  ];

  const VENTS = [
    { id: 'v1', tx: 25, ty: 17 },
    { id: 'v2', tx: 6, ty: 24 },
    { id: 'v3', tx: 50, ty: 36 },
    { id: 'v4', tx: 30, ty: 39 }
  ];

  const SPAWN = { x: 30 * TS + TS / 2, y: 23 * TS + TS / 2 };
  const TABLE = { tx: 30, ty: 19.2 };
  const EMERGENCY = { x: 30 * TS + TS / 2, y: 19.2 * TS + TS / 2, r: 70 };

  // 타일 격자 생성: 0=우주(void), 1=바닥
  const grid = new Uint8Array(COLS * ROWS);
  const zone = new Array(COLS * ROWS).fill(null);

  function fillRect(r, roomId) {
    for (let y = r.y0; y <= r.y1; y++) {
      for (let x = r.x0; x <= r.x1; x++) {
        if (x < 0 || y < 0 || x >= COLS || y >= ROWS) continue;
        grid[y * COLS + x] = 1;
        if (roomId) zone[y * COLS + x] = roomId;
      }
    }
  }
  ROOMS.forEach((r) => fillRect(r, r.id));
  CORRIDORS.forEach((r) => fillRect(r, null));

  // 벽: 바닥이 아닌데 바닥과 8방향으로 맞닿은 타일
  const walls = new Set();
  const wallAt = (x, y) => walls.has(y * COLS + x);
  for (let y = 0; y < ROWS; y++) {
    for (let x = 0; x < COLS; x++) {
      if (grid[y * COLS + x]) continue;
      let near = false;
      for (let dy = -1; dy <= 1 && !near; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx, ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= COLS || ny >= ROWS) continue;
          if (grid[ny * COLS + nx]) { near = true; break; }
        }
      }
      if (near) walls.add(y * COLS + x);
    }
  }

  function isFloor(x, y) {
    const tx = Math.floor(x / TS), ty = Math.floor(y / TS);
    if (tx < 0 || ty < 0 || tx >= COLS || ty >= ROWS) return false;
    return grid[ty * COLS + tx] === 1;
  }

  function tileBlocked(tx, ty) {
    if (tx < 0 || ty < 0 || tx >= COLS || ty >= ROWS) return true;
    return grid[ty * COLS + tx] !== 1;
  }

  // 원형 충돌: 반지름 r 을 가진 캐릭터가 (x,y)에 설 수 있는지
  function canStand(x, y, r) {
    const x0 = Math.floor((x - r) / TS), x1 = Math.floor((x + r) / TS);
    const y0 = Math.floor((y - r) / TS), y1 = Math.floor((y + r) / TS);
    for (let ty = y0; ty <= y1; ty++) {
      for (let tx = x0; tx <= x1; tx++) {
        if (tileBlocked(tx, ty)) return false;
      }
    }
    return true;
  }

  // 시야 광선: (x,y)에서 angle 방향으로 벽까지 거리
  function ray(x, y, angle, maxDist) {
    const step = 3;
    const cos = Math.cos(angle), sin = Math.sin(angle);
    let d = 0;
    while (d < maxDist) {
      d += step;
      if (!isFloor(x + cos * d, y + sin * d)) return Math.max(0, d - step * 0.5);
    }
    return maxDist;
  }

  function zoneAt(x, y) {
    const tx = Math.floor(x / TS), ty = Math.floor(y / TS);
    if (tx < 0 || ty < 0 || tx >= COLS || ty >= ROWS) return null;
    return zone[ty * COLS + tx];
  }

  function roomOf(id) { return ROOMS.find((r) => r.id === id); }

  const WORLD = { w: COLS * TS, h: ROWS * TS };

  global.MapData = {
    TS, COLS, ROWS, WORLD, ROOMS, CORRIDORS, TASKS, VENTS, SPAWN, TABLE, EMERGENCY,
    grid, walls, zone, isFloor, tileBlocked, canStand, ray, zoneAt, roomOf, wallAt
  };
})(window);
