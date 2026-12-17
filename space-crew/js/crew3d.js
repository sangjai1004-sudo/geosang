/* Crew3D — 귀여운 우주인 캐릭터를 실제 3D 메시 + 조명/스페큘러 셰이딩으로 렌더링해
   스프라이트로 캐시하는 미니 3D 렌더러. (라이브러리 없이 canvas 2D 로 구현) */
(function (global) {
  'use strict';

  const COLORS = [
    { key: 'red', name: '빨강', body: '#ff5d73', dark: '#d63a52', light: '#ff97a6' },
    { key: 'blue', name: '파랑', body: '#4d8bff', dark: '#2c63cc', light: '#8fb5ff' },
    { key: 'cyan', name: '하늘', body: '#3ed3e0', dark: '#1ea8b4', light: '#8ff0f8' },
    { key: 'green', name: '초록', body: '#54d97a', dark: '#2fa855', light: '#9cf0b3' },
    { key: 'pink', name: '분홍', body: '#ff8fc4', dark: '#e0639e', light: '#ffc0dd' },
    { key: 'orange', name: '주황', body: '#ffa14d', dark: '#e07a25', light: '#ffc68c' },
    { key: 'purple', name: '보라', body: '#a983ff', dark: '#7f5ce0', light: '#cdb6ff' },
    { key: 'yellow', name: '노랑', body: '#ffd93d', dark: '#e0b410', light: '#ffe97f' },
    { key: 'mint', name: '민트', body: '#7ff0c6', dark: '#45c79c', light: '#b6ffe0' },
    { key: 'black', name: '우주', body: '#4a4f66', dark: '#2b2f40', light: '#767d99' }
  ];

  const HATS = [
    { key: 'none', name: '기본', emoji: '🫧' },
    { key: 'crown', name: '왕관', emoji: '👑' },
    { key: 'bow', name: '리본', emoji: '🎀' },
    { key: 'sprout', name: '새싹', emoji: '🌱' },
    { key: 'glasses', name: '선글라스', emoji: '🕶️' },
    { key: 'party', name: '고깔', emoji: '🎉' },
    { key: 'halo', name: '후광', emoji: '😇' }
  ];

  const colorByKey = (k) => COLORS.find((c) => c.key === k) || COLORS[0];
  const hatByKey = (k) => HATS.find((h) => h.key === k) || HATS[0];

  // ---------- 벡터 ----------
  const v3 = (x, y, z) => ({ x, y, z });
  function norm(v) { const l = Math.hypot(v.x, v.y, v.z) || 1; return v3(v.x / l, v.y / l, v.z / l); }
  const L_KEY = norm(v3(-0.5, 0.78, 0.62));
  const L_FILL = norm(v3(0.75, -0.15, 0.35));
  const VIEW = v3(0, 0, 1);
  const HALF = norm(v3(L_KEY.x, L_KEY.y, L_KEY.z + 1));

  // ---------- 메시 빌더 ----------
  function meshBuilder() {
    const tris = [];
    function tri(a, b, c, n, mat) {
      tris.push({ a, b, c, n, mat });
    }
    return {
      tris,
      sphere(cx, cy, cz, rx, ry, rz, seg, rings, mat, yMin = -1, yMax = 1, frontOnly = false) {
        for (let i = 0; i < rings; i++) {
          const p0 = (i / rings), p1 = ((i + 1) / rings);
          const phi0 = Math.PI * p0, phi1 = Math.PI * p1;
          const y0 = Math.cos(phi0), y1 = Math.cos(phi1);
          if (y0 < yMin || y1 > yMax) continue;
          for (let j = 0; j < seg; j++) {
            const t0 = (j / seg) * Math.PI * 2, t1 = ((j + 1) / seg) * Math.PI * 2;
            const P = (phi, th) => v3(
              cx + rx * Math.sin(phi) * Math.cos(th),
              cy + ry * Math.cos(phi),
              cz + rz * Math.sin(phi) * Math.sin(th)
            );
            const N = (phi, th) => norm(v3(
              Math.sin(phi) * Math.cos(th) / rx,
              Math.cos(phi) / ry,
              Math.sin(phi) * Math.sin(th) / rz
            ));
            const zc = Math.sin((phi0 + phi1) / 2) * Math.sin((t0 + t1) / 2);
            if (frontOnly && zc < -0.05) continue;
            const a = P(phi0, t0), b = P(phi1, t0), c = P(phi1, t1), d = P(phi0, t1);
            const na = N(phi0, t0), nb = N(phi1, t0), nc = N(phi1, t1), nd = N(phi0, t1);
            tri(a, b, c, norm(v3(na.x + nb.x + nc.x, na.y + nb.y + nc.y, na.z + nb.z + nc.z)), mat);
            tri(a, c, d, norm(v3(na.x + nc.x + nd.x, na.y + nc.y + nd.y, na.z + nc.z + nd.z)), mat);
          }
        }
      },
      capsule(cx, cy, cz, r, h, seg, mat) {
        const y0 = cy - h / 2, y1 = cy + h / 2;
        // 원통
        for (let j = 0; j < seg; j++) {
          const t0 = (j / seg) * Math.PI * 2, t1 = ((j + 1) / seg) * Math.PI * 2;
          const a = v3(cx + r * Math.cos(t0), y0, cz + r * Math.sin(t0));
          const b = v3(cx + r * Math.cos(t1), y0, cz + r * Math.sin(t1));
          const c = v3(cx + r * Math.cos(t1), y1, cz + r * Math.sin(t1));
          const d = v3(cx + r * Math.cos(t0), y1, cz + r * Math.sin(t0));
          const tm = (t0 + t1) / 2;
          tri(a, b, c, norm(v3(Math.cos(tm), 0, Math.sin(tm))), mat);
          tri(a, c, d, norm(v3(Math.cos(tm), 0, Math.sin(tm))), mat);
        }
        // 위/아래 반구
        const rings = 4;
        for (let i = 0; i < rings; i++) {
          const p0 = (i / rings) * (Math.PI / 2), p1 = ((i + 1) / rings) * (Math.PI / 2);
          for (let j = 0; j < seg; j++) {
            const t0 = (j / seg) * Math.PI * 2, t1 = ((j + 1) / seg) * Math.PI * 2;
            // 위 반구
            const Ptop = (phi, th, yy) => v3(cx + r * Math.cos(phi) * Math.cos(th), yy + r * Math.sin(phi), cz + r * Math.cos(phi) * Math.sin(th));
            const Ntop = (phi, th) => norm(v3(Math.cos(phi) * Math.cos(th), Math.sin(phi), Math.cos(phi) * Math.sin(th)));
            let a = Ptop(p0, t0, y1), b = Ptop(p1, t0, y1), c = Ptop(p1, t1, y1), d = Ptop(p0, t1, y1);
            let na = Ntop(p0, t0), nb = Ntop(p1, t0), nc = Ntop(p1, t1), nd = Ntop(p0, t1);
            tri(a, b, c, norm(v3(na.x + nb.x + nc.x, na.y + nb.y + nc.y, na.z + nb.z + nc.z)), mat);
            tri(a, c, d, norm(v3(na.x + nc.x + nd.x, na.y + nc.y + nd.y, na.z + nc.z + nd.z)), mat);
            // 아래 반구
            let a2 = Ptop(p0, t0, y0), b2 = Ptop(p1, t0, y0), c2 = Ptop(p1, t1, y0), d2 = Ptop(p0, t1, y0);
            let na2 = Ntop(p0, t0), nb2 = Ntop(p1, t0), nc2 = Ntop(p1, t1), nd2 = Ntop(p0, t1);
            tri(a2, c2, b2, norm(v3(-na2.x - nb2.x - nc2.x, -na2.y - nb2.y - nc2.y, -na2.z - nb2.z - nc2.z)), mat);
            tri(a2, d2, c2, norm(v3(-na2.x - nc2.x - nd2.x, -na2.y - nc2.y - nd2.y, -na2.z - nc2.z - nd2.z)), mat);
          }
        }
      },
      box(cx, cy, cz, sx, sy, sz, mat) {
        const x0 = cx - sx / 2, x1 = cx + sx / 2, y0 = cy - sy / 2, y1 = cy + sy / 2, z0 = cz - sz / 2, z1 = cz + sz / 2;
        const F = [
          [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [0, 0, 1]],
          [[x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [0, 0, -1]],
          [[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [-1, 0, 0]],
          [[x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [1, 0, 0]],
          [[x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], [0, 1, 0]],
          [[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], [0, -1, 0]]
        ];
        F.forEach((f) => {
          const n = v3(f[4][0], f[4][1], f[4][2]);
          tri(v3(...f[0]), v3(...f[1]), v3(...f[2]), n, mat);
          tri(v3(...f[0]), v3(...f[2]), v3(...f[3]), n, mat);
        });
      },
      cone(cx, cy, cz, r, h, seg, mat) {
        const apex = v3(cx, cy + h, cz);
        for (let j = 0; j < seg; j++) {
          const t0 = (j / seg) * Math.PI * 2, t1 = ((j + 1) / seg) * Math.PI * 2;
          const a = v3(cx + r * Math.cos(t0), cy, cz + r * Math.sin(t0));
          const b = v3(cx + r * Math.cos(t1), cy, cz + r * Math.sin(t1));
          const tm = (t0 + t1) / 2;
          const n = norm(v3(Math.cos(tm) * h, r * 0.65, Math.sin(tm) * h));
          tri(a, b, apex, n, mat);
        }
      }
    };
  }

  function buildCharacter(colorKey, hatKey, pose) {
    const col = colorByKey(colorKey);
    const b = meshBuilder();
    const walk = pose === 'walk' ? 1 : 0;

    // 산소통 백팩 (뒤, 둥근 탱크)
    b.sphere(0, 27.5, -8.4, 6.4, 8.8, 3.8, 20, 9, 'pack');
    b.capsule(-3.2, 36, -8.4, 1.5, 2.4, 10, 'pack');
    b.capsule(3.2, 36, -8.4, 1.5, 2.4, 10, 'pack');
    // 다리
    b.capsule(-4.4, 8.0 + walk * 1.3, walk ? 2.4 : 0, 4.5, 6, 16, 'leg');
    b.capsule(4.4, 8.0 - walk * 1.3, walk ? -2.4 : 0, 4.5, 6, 16, 'leg');
    // 몸통
    b.capsule(0, 27.5, 0, 10.1, 17, 28, 'body');
    // 팔
    b.sphere(-10.2, 26, 1, 3.7, 6.2, 4.2, 14, 6, 'arm');
    b.sphere(10.2, 26, 1, 3.7, 6.2, 4.2, 14, 6, 'arm');

    // 모자
    switch (hatKey) {
      case 'crown':
        b.capsule(0, 45.8, 0, 8.2, 3, 14, 'gold');
        b.sphere(0, 49, 0, 8.4, 1.5, 8.4, 14, 4, 'gold', -1, 0.2);
        for (let i = 0; i < 5; i++) {
          const a = (i / 5) * Math.PI * 2;
          b.cone(Math.cos(a) * 6.2, 49.2, Math.sin(a) * 6.2, 2, 5, 8, 'gold');
        }
        break;
      case 'bow':
        b.sphere(-5.4, 47, 0.6, 6, 4.4, 3.2, 12, 5, 'bowA');
        b.sphere(5.4, 47, 0.6, 6, 4.4, 3.2, 12, 5, 'bowA');
        b.sphere(0, 47, 1.4, 2.8, 2.8, 2.5, 10, 5, 'bowB');
        break;
      case 'sprout':
        b.capsule(0, 46.5, 0, 1.4, 6, 8, 'stem');
        b.sphere(-5.4, 51.4, 0.4, 5.2, 2, 3, 10, 4, 'leaf');
        b.sphere(5.2, 53.2, 0.4, 5, 2, 3, 10, 4, 'leaf');
        break;
      case 'party':
        b.cone(0, 44.6, 0, 9.2, 12.5, 14, 'party');
        b.sphere(0, 57.4, 0, 2.4, 2.4, 2.4, 10, 4, 'partyDot');
        break;
      case 'halo':
        b.sphere(0, 52, 0, 8.2, 1.3, 8.2, 16, 4, 'halo', -1, 0.3);
        break;
      default:
        break;
    }

    const mats = {
      body: { base: col.body, spec: 0.16, shin: 42 },
      arm: { base: col.body, spec: 0.14, shin: 42 },
      leg: { base: col.body, spec: 0.1, shin: 26 },
      pack: { base: col.dark, spec: 0.3, shin: 45 },
      visor: { base: '#cfeaff', spec: 1.0, shin: 110, glass: true },
      gold: { base: '#ffcf3d', spec: 0.9, shin: 60 },
      bowA: { base: '#ff7ab8', spec: 0.45, shin: 45 },
      bowB: { base: '#ff4f9e', spec: 0.45, shin: 45 },
      stem: { base: '#4caf50', spec: 0.15, shin: 16 },
      leaf: { base: '#6fdc6f', spec: 0.3, shin: 26 },
      lens: { base: '#1e2130', spec: 1.3, shin: 90 },
      party: { base: '#7c5cff', spec: 0.55, shin: 50 },
      partyDot: { base: '#ffe066', spec: 0.7, shin: 55 },
      halo: { base: '#ffe98a', spec: 1.1, shin: 80 }
    };
    return { tris: b.tris, mats };
  }

  // ---------- 셰이딩 ----------
  function hexToRgb(h) {
    const n = parseInt(h.slice(1), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }

  function shadeMat(m, n) {
    const base = hexToRgb(m.base);
    const dKey = Math.max(0, n.x * L_KEY.x + n.y * L_KEY.y + n.z * L_KEY.z);
    const dFill = Math.max(0, n.x * L_FILL.x + n.y * L_FILL.y + n.z * L_FILL.z);
    const ambient = 0.52 + 0.12 * (n.y * 0.5 + 0.5);
    const diff = 0.5 * dKey + 0.16 * dFill;
    const hDot = Math.max(0, n.x * HALF.x + n.y * HALF.y + n.z * HALF.z);
    const spec = Math.pow(hDot, m.shin) * m.spec;
    const rim = Math.pow(1 - Math.max(0, n.z), 4) * 0.1;
    const col = [0, 0, 0];
    for (let i = 0; i < 3; i++) {
      let v = base[i] * (ambient + diff);
      if (m.glass) {
        // 유리 바이저: 위쪽은 하늘빛, 아래는 짙은 반사
        v = v * 0.75 + 190 * (n.y > 0 ? 0.28 : 0.06);
      }
      v += 255 * (spec * (m.glass ? 0.9 : 0.7));
      v += 255 * rim;
      col[i] = Math.max(0, Math.min(255, Math.round(v)));
    }
    return `rgb(${col[0]},${col[1]},${col[2]})`;
  }

  // ---------- 렌더 ----------
  const ANGLE_STEPS = 12;
  const SPRITE_W = 92;
  const SPRITE_H = 116;
  const CACHE = new Map();

  function projectPoint(p, yaw, pitch, focal, camZ) {
    // yaw 회전 (Y축)
    const cy = Math.cos(yaw), sy = Math.sin(yaw);
    let x = p.x * cy + p.z * sy;
    let z = -p.x * sy + p.z * cy;
    let y = p.y;
    // pitch (X축) - 위에서 살짝 내려다보는 각
    const cp = Math.cos(pitch), sp = Math.sin(pitch);
    const y2 = y * cp - z * sp;
    const z2 = y * sp + z * cp;
    y = y2; z = z2;
    const s = focal / (camZ - z);
    return { x: x * s, y: -y * s, z };
  }

  function renderRaw(colorKey, hatKey, pose, angleIndex, dpr) {
    const { tris, mats } = buildCharacter(colorKey, hatKey, pose);
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(SPRITE_W * dpr);
    canvas.height = Math.round(SPRITE_H * dpr);
    const ctx = canvas.getContext('2d');
    ctx.scale(dpr, dpr);

    const yaw = (angleIndex / ANGLE_STEPS) * Math.PI * 2;
    const pitch = 0.13;
    const focal = 470;
    const camZ = 300;
    const cx = SPRITE_W / 2;
    const footY = SPRITE_H - 8;
    const proj = (p) => projectPoint(p, yaw, pitch, focal, camZ);

    const view = tris.map((t) => {
      const a = proj(t.a), b = proj(t.b), c = proj(t.c);
      return { a, b, c, n: t.n, mat: t.mat, z: (a.z + b.z + c.z) / 3 };
    });
    view.sort((p, q) => p.z - q.z);

    for (let i = 0; i < view.length; i++) {
      const t = view[i];
      const m = mats[t.mat];
      if (!m) continue;
      ctx.beginPath();
      ctx.moveTo(cx + t.a.x, footY + t.a.y);
      ctx.lineTo(cx + t.b.x, footY + t.b.y);
      ctx.lineTo(cx + t.c.x, footY + t.c.y);
      ctx.closePath();
      const col = shadeMat(m, t.n);
      ctx.fillStyle = col;
      ctx.strokeStyle = col;
      ctx.lineWidth = 0.8;
      ctx.fill();
      ctx.stroke();
    }

    // ---- 2D 유리 바이저 (메시 위에 얹어 매끈한 유리 질감) ----
    const yawF = Math.cos(yaw);
    if (yawF > 0.16) {
      const vc = proj({ x: 0, y: 35.4, z: 10.4 });
      const vx = cx + vc.x, vy = footY + vc.y;
      const rx = 1.8 + 9.2 * Math.pow(Math.abs(yawF), 0.5);
      const ry = 6.6;
      const rot = yawF >= 0 ? -0.08 : 0.08;
      ctx.save();
      // 테두리(슈트에 파인 느낌)
      ctx.beginPath();
      ctx.ellipse(vx, vy + 0.8, rx + 1.5, ry + 1.1, rot, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(8,12,26,0.30)';
      ctx.fill();
      // 유리 몸체
      const g1 = ctx.createLinearGradient(vx - rx, vy - ry, vx + rx * 0.6, vy + ry);
      g1.addColorStop(0, '#f4fdff');
      g1.addColorStop(0.42, '#c9ecff');
      g1.addColorStop(1, '#8fd0f2');
      ctx.beginPath();
      ctx.ellipse(vx, vy, rx, ry, rot, 0, Math.PI * 2);
      ctx.fillStyle = g1;
      ctx.fill();
      // 안쪽 반사
      const g2 = ctx.createLinearGradient(vx, vy - ry, vx, vy + ry);
      g2.addColorStop(0, 'rgba(255,255,255,0.55)');
      g2.addColorStop(0.5, 'rgba(255,255,255,0.05)');
      g2.addColorStop(1, 'rgba(40,90,140,0.22)');
      ctx.fillStyle = g2;
      ctx.fill();
      // 하이라이트
      ctx.beginPath();
      ctx.ellipse(vx - rx * 0.34, vy - ry * 0.38, rx * 0.56, ry * 0.36, -0.45, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255,255,255,0.92)';
      ctx.fill();
      ctx.beginPath();
      ctx.ellipse(vx + rx * 0.42, vy + ry * 0.28, rx * 0.22, ry * 0.18, 0.3, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255,255,255,0.5)';
      ctx.fill();

      // 선글라스
      if (hatKey === 'glasses') {
        const lx = rx * 0.52, ly = ry * 0.52;
        ctx.fillStyle = 'rgba(24,26,38,0.92)';
        for (const sx of [-1, 1]) {
          ctx.beginPath();
          ctx.ellipse(vx + sx * rx * 0.46, vy + 0.4, lx, ly, rot, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.strokeStyle = 'rgba(24,26,38,0.92)';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(vx - rx * 0.2, vy);
        ctx.lineTo(vx + rx * 0.2, vy);
        ctx.stroke();
        // 렌즈 반사
        ctx.fillStyle = 'rgba(255,255,255,0.35)';
        ctx.beginPath();
        ctx.ellipse(vx - rx * 0.55, vy - ly * 0.4, lx * 0.35, ly * 0.22, -0.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.ellipse(vx + rx * 0.37, vy - ly * 0.4, lx * 0.35, ly * 0.22, -0.5, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
    return canvas;
  }

  function renderSprite(colorKey, hatKey, pose, angleIndex, dpr) {
    const raw = renderRaw(colorKey, hatKey, pose, angleIndex, dpr);
    const W = Math.round(SPRITE_W * dpr), H = Math.round(SPRITE_H * dpr);
    // 실루엣(외곽선) 캔버스
    const sil = document.createElement('canvas');
    sil.width = W; sil.height = H;
    const sc = sil.getContext('2d');
    sc.drawImage(raw, 0, 0);
    sc.globalCompositeOperation = 'source-in';
    sc.fillStyle = 'rgba(9,13,28,0.38)';
    sc.fillRect(0, 0, W, H);

    const out = document.createElement('canvas');
    out.width = W; out.height = H;
    const oc = out.getContext('2d');
    const s = 1.035;
    oc.save();
    oc.translate(W / 2, H - 8 * dpr);
    oc.scale(s, s);
    oc.drawImage(sil, -W / 2, -(H - 8 * dpr));
    oc.restore();
    oc.drawImage(raw, 0, 0);
    return out;
  }

  function sprite(colorKey, hatKey, pose, angleIndex, dpr) {
    const key = `${colorKey}|${hatKey}|${pose}|${angleIndex}|${dpr}`;
    let s = CACHE.get(key);
    if (!s) {
      s = renderSprite(colorKey, hatKey, pose, angleIndex, dpr);
      CACHE.set(key, s);
    }
    return s;
  }

  function angleIndexFor(angleRad) {
    let a = angleRad % (Math.PI * 2);
    if (a < 0) a += Math.PI * 2;
    return Math.round((a / (Math.PI * 2)) * ANGLE_STEPS) % ANGLE_STEPS;
  }

  // 캐릭터(발끝 중앙 기준) 그리기
  // hd: 스프라이트를 더 높은 해상도로 구워 크게 그릴 때 또렷하게 (기본 1)
  function draw(ctx, colorKey, hatKey, pose, angleRad, x, y, scale, hd) {
    const idx = angleIndexFor(angleRad);
    const dpr = Math.min(2, global.devicePixelRatio || 1) * (hd || 1);
    const s = sprite(colorKey, hatKey, pose, idx, dpr);
    const w = SPRITE_W * scale;
    const h = SPRITE_H * scale;
    ctx.drawImage(s, x - w / 2, y - h + 8 * scale, w, h);
  }

  // 미리 렌더(백그라운드 청크)
  function preload(colorKey, hatKey, poses, onDone) {
    const dpr = Math.min(2, global.devicePixelRatio || 1);
    const list = [];
    poses = poses || ['idle', 'walk'];
    for (let i = 0; i < ANGLE_STEPS; i++) poses.forEach((p) => list.push([p, i]));
    let k = 0;
    function step() {
      const t0 = performance.now();
      while (k < list.length && performance.now() - t0 < 12) {
        sprite(colorKey, hatKey, list[k][0], list[k][1], dpr);
        k++;
      }
      if (k < list.length) setTimeout(step, 0);
      else if (onDone) onDone();
    }
    step();
  }

  global.Crew3D = {
    COLORS, HATS, colorByKey, hatByKey,
    sprite, draw, preload, angleIndexFor,
    ANGLE_STEPS, SPRITE_W, SPRITE_H
  };
})(window);
