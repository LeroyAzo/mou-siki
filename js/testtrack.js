/* =========================================================
   TEST TRACK — sintetizada en el navegador (sin fetch, sirve en file://)
   ========================================================= */
(function (root) {
  'use strict';
  const NOC = root.NOC = root.NOC || {};

  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function make(ctx, seconds) {
    const SR = ctx.sampleRate;
    const BPM = 124;
    const BEAT = 60 / BPM;
    const BARS = Math.max(4, Math.ceil((seconds || 32) / (4 * BEAT)));
    const N = Math.floor(BARS * 4 * BEAT * SR);
    const buf = ctx.createBuffer(1, N, SR);
    const d = buf.getChannelData(0);
    const rnd = mulberry32(20241207);

    function add(i, v) {
      if (i < 0 || i >= N) return;
      d[i] += v;
    }

    function kick(t0, gain) {
      const len = Math.floor(0.42 * SR);
      const s0 = Math.floor(t0 * SR);
      let phase = 0;
      for (let i = 0; i < len; i++) {
        const t = i / SR;
        const f = 46 + 130 * Math.exp(-t * 26);
        phase += 2 * Math.PI * f / SR;
        add(s0 + i, Math.sin(phase) * Math.exp(-t * 9.5) * 0.9 * gain);
      }
    }

    function snare(t0, gain) {
      const len = Math.floor(0.26 * SR);
      const s0 = Math.floor(t0 * SR);
      let hp = 0, prev = 0;
      for (let i = 0; i < len; i++) {
        const t = i / SR;
        const n = rnd() * 2 - 1;
        hp = 0.86 * (hp + n - prev);
        prev = n;
        const env = Math.exp(-t * 17);
        const body = Math.sin(2 * Math.PI * 190 * t) * Math.exp(-t * 26) * 0.35;
        add(s0 + i, (hp * 0.55 + body) * env * gain);
      }
    }

    function hat(t0, gain, open) {
      const len = Math.floor((open ? 0.16 : 0.045) * SR);
      const s0 = Math.floor(t0 * SR);
      let hp = 0, prev = 0;
      for (let i = 0; i < len; i++) {
        const t = i / SR;
        const n = rnd() * 2 - 1;
        hp = 0.93 * (hp + n - prev);
        prev = n;
        add(s0 + i, hp * Math.exp(-t * (open ? 26 : 70)) * 0.22 * gain);
      }
    }

    function bass(t0, freq, dur, gain) {
      const len = Math.floor(dur * SR);
      const s0 = Math.floor(t0 * SR);
      let phase = 0, lp = 0;
      for (let i = 0; i < len; i++) {
        const t = i / SR;
        phase += freq / SR;
        if (phase > 1) phase -= 1;
        const saw = phase * 2 - 1;
        lp += (saw - lp) * 0.12;
        const env = Math.min(1, t / 0.008) * Math.exp(-t * 2.2) * (1 - Math.exp(-(dur - t) * 90));
        add(s0 + i, lp * env * 0.34 * gain);
      }
    }

    function pad(t0, freqs, dur, gain) {
      const len = Math.floor(dur * SR);
      const s0 = Math.floor(t0 * SR);
      for (let i = 0; i < len; i++) {
        const t = i / SR;
        const env = Math.min(1, t / 0.35) * Math.min(1, (dur - t) / 0.5) * 0.9;
        let v = 0;
        for (let k = 0; k < freqs.length; k++) {
          v += Math.sin(2 * Math.PI * freqs[k] * t) + 0.3 * Math.sin(2 * Math.PI * freqs[k] * 2 * t);
        }
        add(s0 + i, v * env * 0.028 * gain);
      }
    }

    const A2 = 110, F2 = 87.307, C3 = 130.813, G2 = 97.999;
    const CH = {
      Am: { root: A2, pad: [A2, 261.63, 440] },
      F: { root: F2, pad: [F2, 220, 349.23] },
      C: { root: C3, pad: [C3, 329.63, 392] },
      G: { root: G2, pad: [G2, 246.94, 392] }
    };
    const PROG = ['Am', 'Am', 'F', 'F', 'C', 'C', 'G', 'G'];

    for (let bar = 0; bar < BARS; bar++) {
      const t0 = bar * 4 * BEAT;
      const ch = CH[PROG[bar % 8]];
      pad(t0, ch.pad, 4 * BEAT * 0.98, bar % 8 === 0 ? 1.15 : 1);

      for (let b = 0; b < 4; b++) {
        const tb = t0 + b * BEAT;
        if (b === 0 || b === 2) kick(tb, b === 0 ? 1 : 0.9);
        if (b === 1 || b === 3) snare(tb, 0.9);
        hat(tb, 0.8, false);
        hat(tb + BEAT / 2, b === 3 ? 0.95 : 0.6, b === 3);
      }

      if (bar % 4 === 2) kick(t0 + 2.75 * BEAT, 0.55);

      for (let e = 0; e < 8; e++) {
        const te = t0 + e * BEAT / 2;
        bass(te, ch.root * (e % 4 === 3 ? 2 : 1), BEAT * 0.42, e % 2 === 0 ? 1 : 0.72);
      }

      if (bar % 8 === 7) {
        for (let k = 0; k < 4; k++) snare(t0 + 3 * BEAT + k * BEAT / 4, 0.45 + k * 0.14);
      }
    }

    const fade = Math.floor(0.8 * SR);
    for (let i = 0; i < fade; i++) {
      d[N - fade + i] *= i / fade;
    }

    let peak = 0;
    for (let i = 0; i < N; i++) {
      const v = d[i] < 0 ? -d[i] : d[i];
      if (v > peak) peak = v;
    }
    if (peak > 0) {
      const norm = 0.89 / peak;
      for (let i = 0; i < N; i++) d[i] *= norm;
    }

    return buf;
  }

  NOC.TestTrack = { make };
})(window);
