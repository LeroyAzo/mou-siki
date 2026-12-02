/* =========================================================
   RENDER — highway, notas, receptor y efectos
   ========================================================= */
(function (root) {
  'use strict';
  const NOC = root.NOC = root.NOC || {};

  const TAU = Math.PI * 2;
  const LANES = ['#00e5ff', '#8b5cff', '#ff2d95', '#f2f6ff'];
  const Z_FAR = 4.2;
  const sMin = 1 / (1 + Z_FAR);

  function hexA(hex, a) {
    const n = parseInt(hex.slice(1), 16);
    return 'rgba(' + ((n >> 16) & 255) + ',' + ((n >> 8) & 255) + ',' + (n & 255) + ',' + a + ')';
  }
  function mix(h1, h2, t) {
    const a = parseInt(h1.slice(1), 16), b = parseInt(h2.slice(1), 16);
    const r = Math.round(((a >> 16) & 255) * (1 - t) + ((b >> 16) & 255) * t);
    const g = Math.round(((a >> 8) & 255) * (1 - t) + ((b >> 8) & 255) * t);
    const bl = Math.round((a & 255) * (1 - t) + (b & 255) * t);
    return 'rgb(' + r + ',' + g + ',' + bl + ')';
  }
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const lerp = (a, b, t) => a + (b - a) * t;

  function rrect(p, x, y, w, h, r) {
    const rr = Math.min(r, w * 0.5, h * 0.5);
    p.moveTo(x + rr, y);
    p.arcTo(x + w, y, x + w, y + h, rr);
    p.arcTo(x + w, y + h, x, y + h, rr);
    p.arcTo(x, y + h, x, y, rr);
    p.arcTo(x, y, x + w, y, rr);
    p.closePath();
  }

  function noteSprite(color) {
    const S = 2, w = 260, h = 128;
    const c = document.createElement('canvas');
    c.width = w * S; c.height = h * S;
    const x = c.getContext('2d');
    x.scale(S, S);

    const mx = w / 2, my = h / 2;
    const bw = w * 0.78, bh = h * 0.34;
    const bx = mx - bw / 2, by = my - bh / 2;
    const rad = bh * 0.24;

    // halo elíptico exterior
    x.save();
    x.translate(mx, my);
    x.scale(1, 0.52);
    const halo = x.createRadialGradient(0, 0, 0, 0, 0, w * 0.48);
    halo.addColorStop(0, hexA(color, 0.52));
    halo.addColorStop(0.42, hexA(color, 0.18));
    halo.addColorStop(1, hexA(color, 0));
    x.fillStyle = halo;
    x.fillRect(-w * 0.5, -w * 0.5, w, w);
    x.restore();

    const body = new Path2D();
    rrect(body, bx, by, bw, bh, rad);

    // separación cromática lateral
    x.save(); x.translate(-2.4, 0); x.fillStyle = hexA('#00e5ff', 0.52); x.fill(body); x.restore();
    x.save(); x.translate(2.4, 0); x.fillStyle = hexA('#ff2d95', 0.52); x.fill(body); x.restore();

    // cuerpo de cristal con bisel vertical
    const g = x.createLinearGradient(mx, by, mx, by + bh);
    g.addColorStop(0, mix(color, '#ffffff', 0.68));
    g.addColorStop(0.32, mix(color, '#ffffff', 0.25));
    g.addColorStop(0.58, color);
    g.addColorStop(1, mix(color, '#04050c', 0.46));
    x.fillStyle = g;
    x.fill(body);

    // faceta interior + núcleo luminoso
    x.save();
    x.clip(body);

    // reflejo superior tipo cristal
    const top = x.createLinearGradient(mx, by, mx, by + bh * 0.55);
    top.addColorStop(0, hexA('#ffffff', 0.58));
    top.addColorStop(1, hexA('#ffffff', 0));
    x.fillStyle = top;
    x.fillRect(bx, by, bw, bh * 0.55);

    // barra central incandescente
    const cw = bw * 0.72, ch = bh * 0.20;
    const core = new Path2D();
    rrect(core, mx - cw / 2, my - ch / 2, cw, ch, ch * 0.28);
    x.fillStyle = hexA('#ffffff', 0.88);
    x.shadowColor = '#ffffff';
    x.shadowBlur = 6;
    x.fill(core);
    x.restore();

    // borde nítido con brillo especular arriba
    x.strokeStyle = hexA('#ffffff', 0.86);
    x.lineWidth = 1.6;
    x.stroke(body);

    return c;
  }

  class Renderer {
    constructor(canvas) {
      this.cv = canvas;
      this.ctx = canvas.getContext('2d', { alpha: true });
      this.videoMode = false;
      this.W = 1; this.H = 1; this.DPR = 1;
      this.cx = 0; this.yHit = 0; this.yTop = 0; this.halfW = 0;
      this.travel = 1.75;
      this.bpm = 124;
      this.notes = [];
      this.rings = [];
      this.stars = [];
      this.sparks = [];
      this.shards = [];
      this.flash = [0, 0, 0, 0];
      this.reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
      this.sprites = LANES.map(noteSprite);
      this.dust = [];
      this.bubbles = [];
      for (let i = 0; i < 64; i++) {
        this.dust.push({
          x: Math.random(), y: Math.random(),
          r: 0.5 + Math.random() * 1.8,
          sp: 0.004 + Math.random() * 0.018,
          a: 0.12 + Math.random() * 0.5,
          hue: Math.random() < 0.5 ? '#00e5ff' : '#ff2d95'
        });
      }
      for (let i = 0; i < 9; i++) {
        this.bubbles.push({
          x: 0.08 + Math.random() * 0.84,
          y: 0.3 + Math.random() * 0.8,
          r: 5 + Math.random() * 16,
          sp: 0.006 + Math.random() * 0.016,
          a: 0.05 + Math.random() * 0.07
        });
      }
      this.resize();
    }

    setChart(chart) {
      this.bpm = chart.bpm || 124;
      this.beat = chart.beat || 60 / this.bpm;
    }

    setVideoMode(on) {
      this.videoMode = !!on;
    }

    setVideoMode(on) {
      this.videoMode = !!on;
    }

    setNotes(notes) { this.notes = notes; }

    setSpeed(travel) { this.travel = travel; }

    reset() {
      this.rings.length = 0;
      this.stars.length = 0;
      this.sparks.length = 0;
      this.shards.length = 0;
      this.flash = [0, 0, 0, 0];
    }

    resize() {
      const cv = this.cv;
      this.DPR = Math.min(window.devicePixelRatio || 1, 2);
      this.W = window.innerWidth;
      this.H = window.innerHeight;
      cv.width = Math.round(this.W * this.DPR);
      cv.height = Math.round(this.H * this.DPR);
      cv.style.width = this.W + 'px';
      cv.style.height = this.H + 'px';
      this.ctx.setTransform(this.DPR, 0, 0, this.DPR, 0, 0);

      this.cx = this.W * 0.5;
      this.yHit = this.H * 0.80;
      this.yTop = this.H * 0.12;
      this.halfW = Math.min(this.W * 0.35, this.H * 0.56);

      const ctx = this.ctx;
      this.bgGrad = ctx.createLinearGradient(0, 0, 0, this.H);
      this.bgGrad.addColorStop(0, '#05060f');
      this.bgGrad.addColorStop(0.42, '#0a0d1f');
      this.bgGrad.addColorStop(0.74, '#12152e');
      this.bgGrad.addColorStop(1, '#080a16');

      this.horizonGrad = ctx.createRadialGradient(this.cx, this.yTop, 0, this.cx, this.yTop, Math.max(this.W, this.H) * 0.5);
      this.horizonGrad.addColorStop(0, 'rgba(0,229,255,.18)');
      this.horizonGrad.addColorStop(0.28, 'rgba(139,92,255,.10)');
      this.horizonGrad.addColorStop(0.62, 'rgba(255,45,149,.045)');
      this.horizonGrad.addColorStop(1, 'rgba(0,0,0,0)');

      this.vignette = ctx.createRadialGradient(this.cx, this.H * 0.52, Math.min(this.W, this.H) * 0.3, this.cx, this.H * 0.52, Math.max(this.W, this.H) * 0.82);
      this.vignette.addColorStop(0, 'rgba(4,5,12,0)');
      this.vignette.addColorStop(1, 'rgba(4,5,12,.72)');
    }

    proj(d) {
      const s = 1 / (1 + d * Z_FAR);
      const k = (1 - s) / (1 - sMin);
      return { s, y: this.yHit - (this.yHit - this.yTop) * k };
    }

    laneX(i, s) {
      return this.cx + ((i - 1.5) / 2) * this.halfW * s;
    }

    /* ---------- fondo ---------- */
    drawBackdrop(t, pulse, dt) {
      const ctx = this.ctx, W = this.W, H = this.H;
      if (this.videoMode) {
        // velo oscuro para que el vídeo se vea pero las notas sean legibles
        ctx.clearRect(0, 0, W, H);
        ctx.fillStyle = 'rgba(4,5,12,0.35)';
        ctx.fillRect(0, 0, W, H);
      } else {
        ctx.fillStyle = this.bgGrad;
        ctx.fillRect(0, 0, W, H);
      }

      const blobs = [
        { x: 0.22, y: 0.26, r: 0.62, c: '#00e5ff', a: 0.085, sp: 0.00006, ph: 0 },
        { x: 0.80, y: 0.62, r: 0.56, c: '#ff2d95', a: 0.075, sp: 0.00008, ph: 2.1 },
        { x: 0.52, y: 0.10, r: 0.70, c: '#8b5cff', a: 0.085, sp: 0.00005, ph: 4.2 }
      ];
      if (!this.videoMode) {
        for (const b of blobs) {
        const ox = Math.sin(t * b.sp + b.ph) * W * 0.045;
        const oy = Math.cos(t * b.sp * 1.3 + b.ph) * H * 0.03;
        const x = W * b.x + ox, y = H * b.y + oy, r = Math.max(W, H) * b.r;
        const g = ctx.createRadialGradient(x, y, 0, x, y, r);
        g.addColorStop(0, hexA(b.c, b.a));
        g.addColorStop(0.55, hexA(b.c, b.a * 0.28));
        g.addColorStop(1, hexA(b.c, 0));
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, W, H);
      }
      }

      // horizonte suavizado
      ctx.save();
      ctx.globalAlpha = this.videoMode ? 0.35 : (0.75 + pulse * 0.55);
      ctx.fillStyle = this.horizonGrad;
      ctx.fillRect(0, 0, W, H);
      ctx.restore();

      for (const p of this.dust) {
        if (!this.reduce) p.y -= p.sp * dt * 2.4;
        if (p.y < -0.02) { p.y = 1.02; p.x = Math.random(); }
        ctx.fillStyle = hexA(p.hue, p.a * 0.55);
        ctx.beginPath();
        ctx.arc(p.x * W, p.y * H, p.r, 0, TAU);
        ctx.fill();
      }

      for (const b of this.bubbles) {
        if (!this.reduce) b.y -= b.sp * dt * 1.6;
        if (b.y < -0.1) { b.y = 1.1; b.x = 0.08 + Math.random() * 0.84; }
        ctx.strokeStyle = 'rgba(242,246,255,' + b.a + ')';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(b.x * W, b.y * H, b.r, 0, TAU);
        ctx.stroke();
      }
    }

    /* ---------- pista ---------- */
    drawFloor(t, pulse) {
      const ctx = this.ctx, cx = this.cx, halfW = this.halfW;
      const xs = halfW * sMin;
      const ext = 1 + ((this.H - this.yHit) / (this.yHit - this.yTop)) * 0.62;
      const xb = halfW * ext;

      ctx.beginPath();
      ctx.moveTo(cx - xs, this.yTop);
      ctx.lineTo(cx + xs, this.yTop);
      ctx.lineTo(cx + xb, this.H);
      ctx.lineTo(cx - xb, this.H);
      ctx.closePath();

      if (this.videoMode) {
        const g = ctx.createLinearGradient(0, this.yTop, 0, this.H);
        g.addColorStop(0, 'rgba(18,22,48,0)');
        g.addColorStop(0.45, 'rgba(18,22,48,0.18)');
        g.addColorStop(1, 'rgba(4,5,12,0.42)');
        ctx.fillStyle = g;
        ctx.fill();
      } else {
        const g = ctx.createLinearGradient(0, this.yTop, 0, this.H);
        g.addColorStop(0, 'rgba(40,46,96,0)');
        g.addColorStop(0.26, 'rgba(44,50,104,.52)');
        g.addColorStop(0.62, 'rgba(30,35,80,.88)');
        g.addColorStop(1, 'rgba(18,21,50,.98)');
        ctx.fillStyle = g;
        ctx.fill();
      }

      ctx.save();
      ctx.clip();
      for (let i = 0; i < 4; i++) {
        const oL = (i - 2) / 2, oR = (i - 1) / 2;
        ctx.beginPath();
        ctx.moveTo(cx + oL * xs, this.yTop);
        ctx.lineTo(cx + oR * xs, this.yTop);
        ctx.lineTo(cx + oR * xb, this.H);
        ctx.lineTo(cx + oL * xb, this.H);
        ctx.closePath();
        const lg = ctx.createLinearGradient(0, this.yTop, 0, this.H);
        lg.addColorStop(0, hexA(LANES[i], 0));
        lg.addColorStop(0.26, hexA(LANES[i], 0.045));
        lg.addColorStop(0.72, hexA(LANES[i], 0.085 + this.flash[i] * 0.16));
        lg.addColorStop(0.93, hexA(LANES[i], 0.05));
        lg.addColorStop(1, hexA(LANES[i], 0.015));
        ctx.fillStyle = lg;
        ctx.fill();
      }

      const pool = ctx.createRadialGradient(cx, this.yHit, 0, cx, this.yHit, halfW * 1.05);
      pool.addColorStop(0, 'rgba(139,92,255,' + (0.16 + pulse * 0.10) + ')');
      pool.addColorStop(0.45, 'rgba(0,229,255,.055)');
      pool.addColorStop(1, 'rgba(0,229,255,0)');
      ctx.fillStyle = pool;
      ctx.fillRect(cx - halfW * 1.1, this.yHit - halfW * 0.5, halfW * 2.2, halfW * 1.6);

      const mist = ctx.createLinearGradient(0, this.yHit + 10, 0, this.H);
      mist.addColorStop(0, 'rgba(0,229,255,.09)');
      mist.addColorStop(0.4, 'rgba(139,92,255,.05)');
      mist.addColorStop(1, 'rgba(4,5,12,.35)');
      ctx.fillStyle = mist;
      ctx.fillRect(cx - xb, this.yHit + 10, xb * 2, this.H - this.yHit);
      ctx.restore();

      for (let i = 1; i < 4; i++) {
        const off = (i - 2) / 2;
        const lg = ctx.createLinearGradient(0, this.yTop, 0, this.H);
        lg.addColorStop(0, 'rgba(242,246,255,0)');
        lg.addColorStop(0.45, 'rgba(242,246,255,.14)');
        lg.addColorStop(0.72, 'rgba(242,246,255,.34)');
        lg.addColorStop(1, 'rgba(242,246,255,.10)');
        ctx.strokeStyle = lg;
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(cx + off * xs, this.yTop);
        ctx.lineTo(cx + off * xb, this.H);
        ctx.stroke();
      }

      for (const sign of [-1, 1]) {
        const col = sign < 0 ? '#00e5ff' : '#ff2d95';
        const eg = ctx.createLinearGradient(0, this.yTop, 0, this.H);
        eg.addColorStop(0, hexA(col, 0));
        eg.addColorStop(0.38, hexA(col, 0.18 + pulse * 0.10));
        eg.addColorStop(0.72, hexA(col, 0.75 + pulse * 0.25));
        eg.addColorStop(1, hexA(col, 0.40));
        ctx.save();
        ctx.shadowColor = col;
        ctx.shadowBlur = 14 + pulse * 12;
        ctx.strokeStyle = eg;
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.moveTo(cx + sign * xs, this.yTop);
        ctx.lineTo(cx + sign * xb, this.H);
        ctx.stroke();
        ctx.restore();

        const wg = ctx.createLinearGradient(0, this.yTop, 0, this.H);
        wg.addColorStop(0, 'rgba(255,255,255,0)');
        wg.addColorStop(0.72, 'rgba(255,255,255,.55)');
        wg.addColorStop(1, 'rgba(255,255,255,.15)');
        ctx.strokeStyle = wg;
        ctx.lineWidth = 0.8;
        ctx.beginPath();
        ctx.moveTo(cx + sign * xs, this.yTop);
        ctx.lineTo(cx + sign * xb, this.H);
        ctx.stroke();
      }

      const hz = ctx.createLinearGradient(cx - xs, 0, cx + xs, 0);
      hz.addColorStop(0, 'rgba(0,229,255,0)');
      hz.addColorStop(0.2, 'rgba(0,229,255,' + (0.55 + pulse * 0.3) + ')');
      hz.addColorStop(0.5, 'rgba(242,246,255,' + (0.75 + pulse * 0.25) + ')');
      hz.addColorStop(0.8, 'rgba(255,45,149,' + (0.55 + pulse * 0.3) + ')');
      hz.addColorStop(1, 'rgba(255,45,149,0)');
      ctx.fillStyle = hz;
      ctx.fillRect(cx - xs, this.yTop - 1, xs * 2, 2);

      const beat = this.beat || 60 / this.bpm;
      const b0 = Math.floor(t / beat);
      for (let b = b0 - 1; b < b0 + 10; b++) {
        const tt = b * beat;
        const d = (tt - t) / this.travel;
        if (d < 0 || d > 1) continue;
        const p = this.proj(d);
        const strong = b % 4 === 0;
        const a = (strong ? 0.18 : 0.075) * (1 - d) + 0.015;
        ctx.strokeStyle = 'rgba(242,246,255,' + a + ')';
        ctx.lineWidth = strong ? 1.4 : 1;
        ctx.beginPath();
        ctx.moveTo(cx - halfW * p.s, p.y);
        ctx.lineTo(cx + halfW * p.s, p.y);
        ctx.stroke();
      }
    }

    /* ---------- receptor ---------- */
    drawBar(pulse) {
      const ctx = this.ctx, cx = this.cx, halfW = this.halfW;
      const x0 = cx - halfW, x1 = cx + halfW, w = x1 - x0;
      const laneW = halfW / 2;
      const HH = 4, GAP = 2;
      const yHit = this.yHit;

      const hg = ctx.createRadialGradient(cx, yHit, 0, cx, yHit, w * 0.62);
      hg.addColorStop(0, 'rgba(0,229,255,' + (0.13 + pulse * 0.08) + ')');
      hg.addColorStop(0.45, 'rgba(139,92,255,' + (0.07 + pulse * 0.05) + ')');
      hg.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.save();
      ctx.translate(cx, yHit);
      ctx.scale(1, 0.26);
      ctx.translate(-cx, -yHit);
      ctx.fillStyle = hg;
      ctx.fillRect(cx - w, yHit - w, w * 2, w * 2);
      ctx.restore();

      for (let i = 0; i < 4; i++) {
        const lx = this.laneX(i, 1) - laneW / 2 + GAP;
        const lw = laneW - GAP * 2;
        const f = this.flash[i];

        const rg = ctx.createLinearGradient(0, yHit - HH, 0, yHit + HH);
        rg.addColorStop(0, mix(LANES[i], '#04050c', 0.35));
        rg.addColorStop(0.32, LANES[i]);
        rg.addColorStop(0.55, mix(LANES[i], '#ffffff', 0.55));
        rg.addColorStop(1, mix(LANES[i], '#04050c', 0.45));

        ctx.save();
        ctx.shadowColor = LANES[i];
        ctx.shadowBlur = 10 + f * 26 + pulse * 6;
        ctx.fillStyle = rg;
        ctx.fillRect(lx, yHit - HH, lw, HH * 2);
        ctx.restore();

        if (f > 0.01) {
          const gg = ctx.createLinearGradient(0, yHit - 40, 0, yHit + 40);
          gg.addColorStop(0, hexA(LANES[i], 0));
          gg.addColorStop(0.5, hexA(LANES[i], 0.55 * f));
          gg.addColorStop(1, hexA(LANES[i], 0));
          ctx.fillStyle = gg;
          ctx.fillRect(lx, yHit - 40, lw, 80);

          ctx.fillStyle = hexA('#ffffff', 0.85 * f);
          ctx.fillRect(lx, yHit - HH - 1, lw, HH * 2 + 2);
        }
      }

      ctx.fillStyle = 'rgba(255,255,255,' + (0.55 + pulse * 0.30) + ')';
      ctx.fillRect(x0, yHit - HH, w, 1);

      ctx.fillStyle = 'rgba(4,5,12,.9)';
      for (let i = 1; i < 4; i++) {
        const x = this.laneX(i, 1) - laneW / 2;
        ctx.fillRect(x - GAP / 2, yHit - HH - 2, GAP, HH * 2 + 4);
      }

      for (const x of [x0, x1]) {
        ctx.save();
        ctx.shadowColor = '#f2f6ff';
        ctx.shadowBlur = 10;
        ctx.fillStyle = 'rgba(242,246,255,.92)';
        ctx.beginPath();
        ctx.moveTo(x, yHit - 8);
        ctx.lineTo(x + 5, yHit);
        ctx.lineTo(x, yHit + 8);
        ctx.lineTo(x - 5, yHit);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }
    }

    /* ---------- notas ---------- */
    drawNotes(t) {
      const ctx = this.ctx;
      const laneW = this.halfW / 2;

      for (const n of this.notes) {
        if (n.hit) continue;
        const d = (n.t - t) / this.travel;
        if (d < -0.25 || d > 1.04) continue;

        const dd = clamp(d, 0, 1);
        const p = this.proj(dd);
        const x = this.laneX(n.lane, p.s);
        const nw = laneW * 1.12 * p.s;
        const nh = nw * (128 / 260);
        const a = d < 0 ? clamp(1 + d / 0.25, 0, 1) : 1;

        if (d > 0.02 && d < 0.9) {
          const ga = 0.15 * (1 - d);
          const gg = ctx.createLinearGradient(0, p.y, 0, this.yHit);
          gg.addColorStop(0, hexA(LANES[n.lane], ga));
          gg.addColorStop(1, hexA(LANES[n.lane], 0));
          ctx.fillStyle = gg;
          ctx.fillRect(x - nw * 0.30, p.y, nw * 0.60, this.yHit - p.y);
        }

        ctx.globalAlpha = a;
        ctx.save();
        ctx.shadowColor = LANES[n.lane];
        ctx.shadowBlur = 20 * p.s + 6;
        ctx.drawImage(this.sprites[n.lane], x - nw / 2, p.y - nh / 2, nw, nh);
        ctx.restore();

        if (d < 0.35) {
          const my = this.yHit + (this.yHit - p.y) * 0.55;
          ctx.save();
          ctx.globalAlpha = a * 0.16 * (1 - d / 0.35);
          ctx.translate(x, my);
          ctx.scale(1, -1);
          ctx.drawImage(this.sprites[n.lane], -nw / 2, -nh / 2, nw, nh);
          ctx.restore();
        }
        ctx.globalAlpha = 1;
      }
    }

    star4(x, y, size, color, alpha, rot) {
      const ctx = this.ctx;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(rot || 0);
      ctx.globalAlpha = alpha;
      ctx.fillStyle = color;
      for (let k = 0; k < 2; k++) {
        ctx.rotate(Math.PI / 2);
        ctx.beginPath();
        ctx.moveTo(0, -size);
        ctx.lineTo(size * 0.085, 0);
        ctx.lineTo(0, size);
        ctx.lineTo(-size * 0.085, 0);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
    }

    hit(lane, quality) {
      const x = this.laneX(lane, 1);
      const y = this.yHit;
      const col = LANES[lane];
      const big = quality === 'PERFECT';

      this.flash[lane] = 1;
      this.rings.push({ x, y, r: 14, life: 1, col, sp: big ? 470 : 360, w: 2.4 });
      if (big) this.rings.push({ x, y, r: 8, life: 1, col: '#f2f6ff', sp: 700, w: 1.3, delay: 0.05 });
      this.stars.push({ x, y, size: big ? 86 : 58, life: 1, col: big ? '#f2f6ff' : col, rot: (Math.random() - 0.5) * 0.5 });

      const count = big ? 12 : 7;
      for (let i = 0; i < count; i++) {
        const a = Math.random() * TAU;
        const sp = 110 + Math.random() * (big ? 460 : 300);
        this.sparks.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: 1, r: 1 + Math.random() * 2.2, col });
      }
      if (big) {
        for (let i = 0; i < 5; i++) {
          const a = -Math.PI / 2 + (Math.random() - 0.5) * 2.8;
          const sp = 280 + Math.random() * 260;
          this.shards.push({
            x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp,
            rot: Math.random() * TAU, vr: (Math.random() - 0.5) * 16,
            life: 1, s: 6 + Math.random() * 9, col
          });
        }
      }
    }

    drawEffects(dt) {
      const ctx = this.ctx;
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';

      for (let i = this.rings.length - 1; i >= 0; i--) {
        const r = this.rings[i];
        if (r.delay > 0) { r.delay -= dt; continue; }
        r.r += r.sp * dt;
        r.life -= dt * 1.55;
        if (r.life <= 0) { this.rings.splice(i, 1); continue; }
        const a = Math.max(0, r.life);
        ctx.globalAlpha = a * 0.85;
        ctx.strokeStyle = r.col;
        ctx.lineWidth = r.w * (0.4 + a * 0.8);
        ctx.beginPath(); ctx.arc(r.x, r.y, r.r, 0, TAU); ctx.stroke();

        ctx.globalAlpha = a * 0.30;
        ctx.strokeStyle = '#00e5ff';
        ctx.lineWidth = 1;
        ctx.beginPath(); ctx.arc(r.x - 3, r.y, r.r, 0, TAU); ctx.stroke();
        ctx.strokeStyle = '#ff2d95';
        ctx.beginPath(); ctx.arc(r.x + 3, r.y, r.r, 0, TAU); ctx.stroke();
      }

      for (let i = this.stars.length - 1; i >= 0; i--) {
        const s = this.stars[i];
        s.life -= dt * 2.1;
        if (s.life <= 0) { this.stars.splice(i, 1); continue; }
        const k = 1 - s.life;
        const size = s.size * (0.55 + k * 0.75);
        this.star4(s.x, s.y, size, s.col, s.life * 0.9, s.rot + k * 0.25);
        this.star4(s.x, s.y, size * 0.42, '#ffffff', s.life * 0.8, s.rot + k * 0.25);
      }

      for (let i = this.sparks.length - 1; i >= 0; i--) {
        const p = this.sparks[i];
        p.vy += 260 * dt;
        p.vx *= (1 - 1.8 * dt);
        p.vy *= (1 - 1.8 * dt);
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.life -= dt * 1.7;
        if (p.life <= 0) { this.sparks.splice(i, 1); continue; }
        ctx.globalAlpha = p.life;
        ctx.fillStyle = p.col;
        ctx.beginPath(); ctx.arc(p.x, p.y, p.r * p.life, 0, TAU); ctx.fill();
      }

      for (let i = this.shards.length - 1; i >= 0; i--) {
        const p = this.shards[i];
        p.vy += 320 * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.rot += p.vr * dt;
        p.life -= dt * 1.5;
        if (p.life <= 0) { this.shards.splice(i, 1); continue; }
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.globalAlpha = p.life * 0.9;
        ctx.fillStyle = p.col;
        ctx.beginPath();
        ctx.moveTo(0, -p.s);
        ctx.lineTo(p.s * 0.5, p.s * 0.62);
        ctx.lineTo(-p.s * 0.5, p.s * 0.62);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }

      ctx.restore();
      ctx.globalAlpha = 1;
    }

    frame(t, dt, opts) {
      opts = opts || {};
      const ctx = this.ctx;
      const beat = this.beat || 60 / this.bpm;
      const phase = t > 0 ? ((t % beat) / beat) : 0;
      const pulse = Math.pow(1 - phase, 4);

      for (let i = 0; i < 4; i++) this.flash[i] = Math.max(0, this.flash[i] - dt * 3.2);

      ctx.save();
      this.drawBackdrop(t, pulse, dt);
      this.drawFloor(t, pulse);
      this.drawBar(pulse);

      // flash de carril al presionar (iluminación vertical)
      for (let i = 0; i < 4; i++) {
        const f = this.flash[i];
        if (f > 0.01) {
          const x0 = this.laneX(i, 1) - this.halfW / 4 + 2;
          const w = this.halfW / 2 - 4;
          const g = ctx.createLinearGradient(0, this.yTop, 0, this.yHit);
          g.addColorStop(0, hexA(LANES[i], 0));
          g.addColorStop(0.55, hexA(LANES[i], 0.05 * f));
          g.addColorStop(1, hexA(LANES[i], 0.26 * f));
          ctx.fillStyle = g;
          ctx.fillRect(x0, this.yTop, w, this.yHit - this.yTop);
        }
      }

      this.drawNotes(t);
      this.drawEffects(dt);

      ctx.fillStyle = this.vignette;
      ctx.fillRect(0, 0, this.W, this.H);

      if (opts.dim) {
        ctx.fillStyle = 'rgba(4,5,12,' + opts.dim + ')';
        ctx.fillRect(0, 0, this.W, this.H);
      }
      ctx.restore();
    }
  }

  Renderer.LANES = LANES;
  NOC.Renderer = Renderer;
  NOC.LANES = LANES;
  NOC.hexA = hexA;

})(window);
