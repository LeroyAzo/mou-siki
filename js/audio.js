/* =========================================================
   AUDIO — transporte sample-accurate, SFX robóticos y
           música de fondo generativa "Robotic Lo-Fi"
   ========================================================= */
(function (root) {
  'use strict';
  const NOC = root.NOC = root.NOC || {};

  class AudioEngine {
    constructor() {
      this.ctx = null;
      this.buffer = null;
      this.master = null;
      this.gain = null;
      this.sfxGain = null;
      this.bgmGain = null;
      this.src = null;
      this.playing = false;
      this.ended = false;
      this.startAt = 0;
      this.offset = 0;
      this.calibration = 0;
      this.onEnd = null;
      this._stopFlag = false;

      // estado del loop BGM robótico lo-fi
      this.bgmWanted = false;
      this.bgmRunning = false;
      this._bgmTimer = 0;
      this._bgmStep = 0;
      this._bgmNextTime = 0;
      this._crackleNode = null;
      this._noiseBuf = null;
    }

    ensure() {
      if (this.ctx) return;
      const AC = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AC({ latencyHint: 'interactive' });

      this.master = this.ctx.createGain();
      this.master.gain.value = 0.9;
      this.master.connect(this.ctx.destination);

      this.gain = this.ctx.createGain();
      this.gain.gain.value = 1.0;
      this.gain.connect(this.master);

      this.sfxGain = this.ctx.createGain();
      this.sfxGain.gain.value = 0.55;
      this.sfxGain.connect(this.master);

      this.bgmGain = this.ctx.createGain();
      this.bgmGain.gain.value = 0.0001;
      this.bgmGain.connect(this.master);

      this._buildNoiseBuffer();
    }

    unlock() {
      this.ensure();
      if (this.ctx.state === 'suspended') {
        this.ctx.resume().then(() => {
          if (this.bgmWanted && !this.bgmRunning) this._startBgmLoop();
        }).catch(() => {});
      } else if (this.bgmWanted && !this.bgmRunning) {
        this._startBgmLoop();
      }
    }

    _buildNoiseBuffer() {
      const sr = this.ctx.sampleRate;
      const len = Math.floor(sr * 1.5);
      const buf = this.ctx.createBuffer(1, len, sr);
      const d = buf.getChannelData(0);
      let s = 1337;
      for (let i = 0; i < len; i++) {
        s = (s * 1664525 + 1013904223) >>> 0;
        d[i] = (s / 4294967296) * 2 - 1;
      }
      this._noiseBuf = buf;
    }

    async decode(arrayBuffer) {
      this.ensure();
      const buf = await this.ctx.decodeAudioData(arrayBuffer);
      this.buffer = buf;
      return buf;
    }

    play(from, lead) {
      this.ensure();
      if (!this.buffer) return;
      this.stop();
      if (this.ctx.state === 'suspended') this.ctx.resume();

      from = Math.max(0, from || 0);
      lead = Math.max(0.02, lead || 0);

      const when = this.ctx.currentTime + lead;
      const s = this.ctx.createBufferSource();
      s.buffer = this.buffer;
      s.connect(this.gain);

      this._stopFlag = false;
      this.ended = false;
      s.onended = () => {
        if (this._stopFlag) return;
        // IMPORTANTE: dejamos el reloj corriendo más allá del final del buffer
        // para que las últimas notas terminen su ventana y game.js dispare finish()
        this.ended = true;
        if (this.onEnd) this.onEnd();
      };

      s.start(when, from);
      this.src = s;
      this.startAt = when;
      this.offset = from;
      this.playing = true;
    }

    stop() {
      this._stopFlag = true;
      this.ended = false;
      if (this.src) {
        try { this.src.onended = null; this.src.stop(); } catch (e) {}
        try { this.src.disconnect(); } catch (e) {}
        this.src = null;
      }
      this.playing = false;
    }

    time() {
      if (!this.ctx) return 0;
      if (!this.playing) return this.offset;
      return this.ctx.currentTime - this.startAt + this.offset - this.calibration / 1000;
    }

    pause() {
      if (!this.playing) return;
      this.offset = Math.max(0, this.time());
      this.stop();
    }

    get duration() {
      return this.buffer ? this.buffer.duration : 0;
    }

    setVolume(v) {
      this.ensure();
      this.master.gain.value = Math.max(0, Math.min(1, v));
    }

    stopBgm() {
      this.bgmWanted = false;
      this.bgmRunning = false;
      if (this._bgmTimer) {
        clearTimeout(this._bgmTimer);
        this._bgmTimer = 0;
      }
      if (this._crackleNode) {
        try { this._crackleNode.stop(); this._crackleNode.disconnect(); } catch (e) {}
        this._crackleNode = null;
      }
    }

    /* =========================================================
       SFX ROBÓTICOS (UI + GAMEPLAY)
       ========================================================= */

    sfx(kind, arg) {
      this.unlock();
      if (!this.ctx || this.ctx.state !== 'running') return;
      const ctx = this.ctx;
      const now = ctx.currentTime;

      if (kind === 'move') {
        // bip servo corto al cambiar de fila
        const o = ctx.createOscillator();
        const g = ctx.createGain();
        o.type = 'square';
        o.frequency.setValueAtTime(520, now);
        o.frequency.exponentialRampToValueAtTime(780, now + 0.032);
        g.gain.setValueAtTime(0.0001, now);
        g.gain.exponentialRampToValueAtTime(0.11, now + 0.004);
        g.gain.exponentialRampToValueAtTime(0.0001, now + 0.042);
        o.connect(g); g.connect(this.sfxGain);
        o.start(now); o.stop(now + 0.045);
      } else if (kind === 'step') {
        // clic robótico al ajustar ◀ ▶
        const dir = (arg || 1) >= 0 ? 1 : -1;
        const o = ctx.createOscillator();
        const g = ctx.createGain();
        o.type = 'triangle';
        o.frequency.setValueAtTime(dir > 0 ? 640 : 540, now);
        o.frequency.setValueAtTime(dir > 0 ? 960 : 420, now + 0.018);
        g.gain.setValueAtTime(0.0001, now);
        g.gain.exponentialRampToValueAtTime(0.14, now + 0.003);
        g.gain.exponentialRampToValueAtTime(0.0001, now + 0.05);
        o.connect(g); g.connect(this.sfxGain);
        o.start(now); o.stop(now + 0.055);
      } else if (kind === 'confirm') {
        // acorde robótico de 2 notas
        const notes = [587.33, 880, 1174.66];
        notes.forEach((f, i) => {
          const t = now + i * 0.035;
          const o = ctx.createOscillator();
          const g = ctx.createGain();
          o.type = 'triangle';
          o.frequency.setValueAtTime(f, t);
          g.gain.setValueAtTime(0.0001, t);
          g.gain.exponentialRampToValueAtTime(0.16, t + 0.005);
          g.gain.exponentialRampToValueAtTime(0.0001, t + 0.13);
          o.connect(g); g.connect(this.sfxGain);
          o.start(t); o.stop(t + 0.14);
        });
      } else if (kind === 'back') {
        const o = ctx.createOscillator();
        const g = ctx.createGain();
        o.type = 'sawtooth';
        const flt = ctx.createBiquadFilter();
        flt.type = 'lowpass';
        flt.frequency.value = 1100;
        o.frequency.setValueAtTime(480, now);
        o.frequency.exponentialRampToValueAtTime(240, now + 0.09);
        g.gain.setValueAtTime(0.13, now);
        g.gain.exponentialRampToValueAtTime(0.0001, now + 0.10);
        o.connect(flt); flt.connect(g); g.connect(this.sfxGain);
        o.start(now); o.stop(now + 0.11);
      } else if (kind === 'count') {
        // tick de cuenta 3-2-1
        const hi = arg === 1;
        const o = ctx.createOscillator();
        const g = ctx.createGain();
        o.type = 'triangle';
        o.frequency.setValueAtTime(hi ? 1046.5 : 698.46, now);
        g.gain.setValueAtTime(0.0001, now);
        g.gain.exponentialRampToValueAtTime(0.20, now + 0.004);
        g.gain.exponentialRampToValueAtTime(0.0001, now + 0.09);
        o.connect(g); g.connect(this.sfxGain);
        o.start(now); o.stop(now + 0.095);
      } else if (kind === 'hit') {
        // percusión cristalina sutil al golpear nota
        const q = arg || 'perfect';
        const base = q === 'perfect' ? 1318.5 : q === 'great' ? 1046.5 : 783.99;
        const o = ctx.createOscillator();
        const g = ctx.createGain();
        o.type = 'sine';
        o.frequency.setValueAtTime(base, now);
        o.frequency.exponentialRampToValueAtTime(base * 1.45, now + 0.028);
        g.gain.setValueAtTime(0.0001, now);
        g.gain.exponentialRampToValueAtTime(q === 'perfect' ? 0.13 : 0.09, now + 0.003);
        g.gain.exponentialRampToValueAtTime(0.0001, now + 0.055);
        o.connect(g); g.connect(this.sfxGain);
        o.start(now); o.stop(now + 0.06);
      } else if (kind === 'miss') {
        // chirp grave corto cuando se rompe combo
        const o = ctx.createOscillator();
        const g = ctx.createGain();
        o.type = 'sawtooth';
        const flt = ctx.createBiquadFilter();
        flt.type = 'lowpass';
        flt.frequency.value = 650;
        o.frequency.setValueAtTime(190, now);
        o.frequency.exponentialRampToValueAtTime(92, now + 0.11);
        g.gain.setValueAtTime(0.14, now);
        g.gain.exponentialRampToValueAtTime(0.0001, now + 0.12);
        o.connect(flt); flt.connect(g); g.connect(this.sfxGain);
        o.start(now); o.stop(now + 0.13);
      } else if (kind === 'clear') {
        // fanfarria robótica lo-fi al terminar nivel
        const seq = [440, 523.25, 659.25, 783.99, 1046.5];
        seq.forEach((f, i) => {
          const t = now + i * 0.075;
          const o = ctx.createOscillator();
          const g = ctx.createGain();
          o.type = 'triangle';
          o.frequency.setValueAtTime(f, t);
          g.gain.setValueAtTime(0.0001, t);
          g.gain.exponentialRampToValueAtTime(0.18, t + 0.008);
          g.gain.exponentialRampToValueAtTime(0.0001, t + (i === seq.length - 1 ? 0.55 : 0.22));
          o.connect(g); g.connect(this.sfxGain);
          o.start(t); o.stop(t + 0.6);
        });
      }
    }

    /* =========================================================
       MÚSICA DE FONDO: "ROBOTIC LO-FI" (84 BPM)
       - Acordes Rhodes/tape con wow lento + filtro pasa-bajos cálido
       - Beat boom-bap suave con swing lo-fi
       - Arpegio de androide con portamento / bit-bleeps
       ========================================================= */

    setBgm(active) {
      this.bgmWanted = !!active;
      this.ensure();
      const ctx = this.ctx;
      const now = ctx.currentTime;

      if (active) {
        if (ctx.state === 'running' && !this.bgmRunning) {
          this._startBgmLoop();
        }
        this.bgmGain.gain.cancelScheduledValues(now);
        this.bgmGain.gain.setValueAtTime(Math.max(0.0001, this.bgmGain.gain.value), now);
        this.bgmGain.gain.exponentialRampToValueAtTime(0.34, now + 0.6);
      } else {
        this.stopBgm();
        this.bgmGain.gain.cancelScheduledValues(now);
        this.bgmGain.gain.setValueAtTime(Math.max(0.0001, this.bgmGain.gain.value), now);
        this.bgmGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.25);
      }
    }

    _startBgmLoop() {
      if (this.bgmRunning || !this.ctx) return;
      this.bgmRunning = true;
      this._bgmStep = 0;
      this._bgmNextTime = this.ctx.currentTime + 0.06;

      // textura de vinilo / cinta muy suave
      if (this._noiseBuf && !this._crackleNode) {
        const src = this.ctx.createBufferSource();
        src.buffer = this._noiseBuf;
        src.loop = true;
        const bp = this.ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.value = 1750;
        bp.Q.value = 2.4;
        const cg = this.ctx.createGain();
        cg.gain.value = 0.014;
        src.connect(bp); bp.connect(cg); cg.connect(this.bgmGain);
        src.start();
        this._crackleNode = src;
      }

      const schedule = () => {
        if (!this.bgmRunning) return;
        const ctx = this.ctx;
        const stepDur = (60 / 84) / 4; // semicorchea a 84 BPM (~0.1785 s)
        while (this._bgmNextTime < ctx.currentTime + 0.25) {
          if (this.bgmWanted) {
            this._scheduleBgmStep(this._bgmStep, this._bgmNextTime, stepDur);
          }
          const swing = (this._bgmStep % 2 === 0) ? stepDur * 1.08 : stepDur * 0.92;
          this._bgmNextTime += swing;
          this._bgmStep = (this._bgmStep + 1) % 64;
        }
        this._bgmTimer = setTimeout(schedule, 70);
      };
      schedule();
    }

    _scheduleBgmStep(step, t, stepDur) {
      const ctx = this.ctx;
      // 4 compases de 16 pasos: Am9 -> Fmaj7 -> Dm9 -> E7sus4/G
      const CHORDS = [
        { bass: 110.00, notes: [220.00, 261.63, 329.63, 392.00, 493.88], arp: [440.00, 523.25, 659.25, 783.99, 987.77] },
        { bass: 87.31,  notes: [174.61, 220.00, 261.63, 329.63, 392.00], arp: [349.23, 440.00, 523.25, 659.25, 783.99] },
        { bass: 73.42,  notes: [146.83, 174.61, 220.00, 261.63, 329.63], arp: [293.66, 349.23, 440.00, 523.25, 659.25] },
        { bass: 98.00,  notes: [196.00, 246.94, 293.66, 349.23, 440.00], arp: [392.00, 493.88, 587.33, 698.46, 880.00] }
      ];
      const bar = (step >> 4) % 4;
      const inBar = step % 16;
      const ch = CHORDS[bar];

      // 1. Acorde lo-fi con wow de cinta al inicio de cada compás (y refuerzo suave en paso 10)
      if (inBar === 0 || inBar === 10) {
        const dur = (inBar === 0 ? 10 : 6) * stepDur;
        const flt = ctx.createBiquadFilter();
        flt.type = 'lowpass';
        flt.frequency.setValueAtTime(920, t);
        flt.frequency.exponentialRampToValueAtTime(540, t + dur);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, t);
        g.gain.linearRampToValueAtTime(inBar === 0 ? 0.075 : 0.048, t + 0.06);
        g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
        flt.connect(g); g.connect(this.bgmGain);

        // LFO de "tape wow"
        const lfo = ctx.createOscillator();
        const lfoG = ctx.createGain();
        lfo.frequency.value = 1.9;
        lfoG.gain.value = 2.2;
        lfo.connect(lfoG);
        lfo.start(t); lfo.stop(t + dur + 0.02);

        ch.notes.forEach((freq, idx) => {
          const o = ctx.createOscillator();
          o.type = idx % 2 === 0 ? 'triangle' : 'sine';
          o.frequency.setValueAtTime(freq, t);
          lfoG.connect(o.frequency);
          o.connect(flt);
          o.start(t);
          o.stop(t + dur + 0.02);
        });
      }

      // 2. Bajo cálido
      if (inBar === 0 || inBar === 7 || inBar === 10) {
        const dur = (inBar === 0 ? 6 : 3) * stepDur;
        const o = ctx.createOscillator();
        const flt = ctx.createBiquadFilter();
        const g = ctx.createGain();
        o.type = 'triangle';
        const f = inBar === 7 ? ch.bass * 1.5 : ch.bass;
        o.frequency.setValueAtTime(f, t);
        flt.type = 'lowpass';
        flt.frequency.value = 340;
        g.gain.setValueAtTime(0.0001, t);
        g.gain.linearRampToValueAtTime(0.24, t + 0.015);
        g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
        o.connect(flt); flt.connect(g); g.connect(this.bgmGain);
        o.start(t); o.stop(t + dur + 0.02);
      }

      // 3. Bombo lo-fi suave (pasos 0, 7, 10)
      if (inBar === 0 || inBar === 7 || (inBar === 10 && bar % 2 === 1)) {
        const o = ctx.createOscillator();
        const g = ctx.createGain();
        o.type = 'sine';
        o.frequency.setValueAtTime(118, t);
        o.frequency.exponentialRampToValueAtTime(44, t + 0.11);
        g.gain.setValueAtTime(0.28, t);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
        o.connect(g); g.connect(this.bgmGain);
        o.start(t); o.stop(t + 0.23);
      }

      // 4. Caja / rimshot lo-fi filtrada (pasos 4 y 12)
      if ((inBar === 4 || inBar === 12) && this._noiseBuf) {
        const n = ctx.createBufferSource();
        n.buffer = this._noiseBuf;
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.value = 1150;
        bp.Q.value = 1.4;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.11, t);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.13);
        n.connect(bp); bp.connect(g); g.connect(this.bgmGain);
        n.start(t, (step * 0.07) % 1.1, 0.14);
      }

      // 5. Hi-hat polvoriento en pares
      if (inBar % 2 === 0 && this._noiseBuf) {
        const n = ctx.createBufferSource();
        n.buffer = this._noiseBuf;
        const hp = ctx.createBiquadFilter();
        hp.type = 'highpass';
        hp.frequency.value = 5400;
        const g = ctx.createGain();
        g.gain.setValueAtTime(inBar % 4 === 2 ? 0.045 : 0.025, t);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.045);
        n.connect(hp); hp.connect(g); g.connect(this.bgmGain);
        n.start(t, (step * 0.11) % 1.2, 0.05);
      }

      // 6. Bleeps robóticos con portamento (la firma "robotic lo-fi")
      const arpPattern = [0, -1, 2, 1, -1, 3, 2, -1, 4, -1, 3, 1, -1, 2, 0, -1];
      const noteIdx = arpPattern[inBar];
      if (noteIdx >= 0) {
        const f1 = ch.arp[noteIdx % ch.arp.length];
        const f0 = ch.arp[(noteIdx + 2) % ch.arp.length];
        const o = ctx.createOscillator();
        const flt = ctx.createBiquadFilter();
        const g = ctx.createGain();
        o.type = (inBar % 3 === 0) ? 'square' : 'triangle';
        // glide de servo robótico entre frecuencias
        o.frequency.setValueAtTime(f0, t);
        o.frequency.exponentialRampToValueAtTime(f1, t + 0.028);
        flt.type = 'lowpass';
        flt.frequency.value = 1850;
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(0.065, t + 0.006);
        g.gain.exponentialRampToValueAtTime(0.0001, t + stepDur * 0.92);
        o.connect(flt); flt.connect(g); g.connect(this.bgmGain);
        o.start(t); o.stop(t + stepDur);
      }
    }
  }

  NOC.AudioEngine = AudioEngine;
})(window);
