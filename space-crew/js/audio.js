/* 귀여운 효과음 — Web Audio API 로 직접 합성 */
(function (global) {
  'use strict';
  let ctx = null;
  let muted = false;

  function ac() {
    if (!ctx) {
      const C = global.AudioContext || global.webkitAudioContext;
      if (!C) return null;
      ctx = new C();
    }
    if (ctx.state === 'suspended') ctx.resume();
    return ctx;
  }

  function tone(freq, dur, type, gain, when, slideTo) {
    const c = ac();
    if (!c || muted) return;
    const t0 = c.currentTime + (when || 0);
    const o = c.createOscillator();
    const g = c.createGain();
    o.type = type || 'sine';
    o.frequency.setValueAtTime(freq, t0);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(Math.max(40, slideTo), t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(gain || 0.12, t0 + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g).connect(c.destination);
    o.start(t0);
    o.stop(t0 + dur + 0.03);
  }

  const S = {
    tap: () => tone(720, 0.07, 'triangle', 0.1),
    pop: () => { tone(880, 0.08, 'sine', 0.12); tone(1320, 0.09, 'sine', 0.06, 0.05); },
    join: () => { tone(520, 0.1, 'sine', 0.1); tone(780, 0.14, 'sine', 0.09, 0.09); tone(1040, 0.18, 'sine', 0.07, 0.2); },
    start: () => { [523, 659, 784, 1046].forEach((f, i) => tone(f, 0.16, 'triangle', 0.11, i * 0.1)); },
    task: () => { [784, 988, 1318].forEach((f, i) => tone(f, 0.15, 'sine', 0.1, i * 0.07)); },
    alarm: () => { for (let i = 0; i < 3; i++) { tone(880, 0.18, 'square', 0.06, i * 0.28); tone(660, 0.18, 'square', 0.05, i * 0.28 + 0.14); } },
    kill: () => { tone(220, 0.18, 'sawtooth', 0.1, 0, 90); tone(120, 0.3, 'sine', 0.09, 0.05, 60); },
    vote: () => tone(600, 0.09, 'square', 0.07),
    eject: () => { tone(400, 0.5, 'sine', 0.09, 0, 1200); tone(300, 0.7, 'triangle', 0.05, 0.1, 900); },
    win: () => { [523, 659, 784, 1046, 1318].forEach((f, i) => tone(f, 0.22, 'triangle', 0.1, i * 0.11)); },
    lose: () => { [440, 392, 330, 262].forEach((f, i) => tone(f, 0.26, 'sine', 0.1, i * 0.14)); },
    sab: () => { tone(180, 0.5, 'sawtooth', 0.07, 0, 60); tone(90, 0.6, 'sine', 0.06, 0.05, 40); },
    error: () => { tone(220, 0.12, 'square', 0.07); },
    step: () => tone(200 + Math.random() * 60, 0.04, 'sine', 0.03)
  };

  global.Sfx = Object.assign(S, {
    setMuted(v) { muted = !!v; },
    isMuted() { return muted; },
    toggle() { muted = !muted; return muted; },
    unlock() { ac(); }
  });
})(window);
