/* =========================================================
   CHART — motor DSP de auto-charting (Fase A1)
   ---------------------------------------------------------
   Pipeline:
   1. STFT (Hann 1024, hop 512) + compresión logarítmica
   2. Spectral flux multibanda (sub/low, mid, high) + chroma (12 pitch classes)
   3. Tempo global por autocorrelación ponderada + refinado parabólico
   4. Beat tracking por programación dinámica (Ellis 2007)
   5. Segmentación estructural por novedad sobre matriz de auto-similitud
   6. Detección de onsets adaptativa con interpolación sub-frame
   7. Mapeo musical a 4 carriles (banda dominante + centroide + contorno de pitch
      + memoria de motivos por compás)
   8. Generador por dificultad con restricciones ergonómicas (anti-jack,
      alternancia, acordes en acentos, densidad adaptada a la energía de sección)
   ========================================================= */
(function (root) {
  'use strict';
  const NOC = root.NOC = root.NOC || {};

  const WIN = 1024;
  const HOP = 512;
  const MIN_BPM = 72;
  const MAX_BPM = 188;

  /* ---------- utilidades deterministas ---------- */

  function hashString(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

  /* ---------- FFT radix-2 in-place ---------- */

  const HANN = new Float32Array(WIN);
  const BITREV = new Uint16Array(WIN);
  const COS = new Float32Array(WIN / 2);
  const SIN = new Float32Array(WIN / 2);
  (function initTables() {
    const bits = Math.round(Math.log2(WIN));
    for (let i = 0; i < WIN; i++) {
      HANN[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (WIN - 1)));
      let x = i, r = 0;
      for (let b = 0; b < bits; b++) { r = (r << 1) | (x & 1); x >>= 1; }
      BITREV[i] = r;
    }
    for (let i = 0; i < WIN / 2; i++) {
      const a = (-2 * Math.PI * i) / WIN;
      COS[i] = Math.cos(a);
      SIN[i] = Math.sin(a);
    }
  })();

  function fft(re, im) {
    for (let i = 0; i < WIN; i++) {
      const j = BITREV[i];
      if (j > i) {
        let t = re[i]; re[i] = re[j]; re[j] = t;
        t = im[i]; im[i] = im[j]; im[j] = t;
      }
    }
    for (let size = 2; size <= WIN; size <<= 1) {
      const half = size >> 1;
      const step = WIN / size;
      for (let i = 0; i < WIN; i += size) {
        let k = 0;
        for (let j = i; j < i + half; j++) {
          const l = j + half;
          const wr = COS[k], wi = SIN[k];
          const tr = wr * re[l] - wi * im[l];
          const ti = wr * im[l] + wi * re[l];
          re[l] = re[j] - tr;
          im[l] = im[j] - ti;
          re[j] += tr;
          im[j] += ti;
          k += step;
        }
      }
    }
  }

  /* ---------- 1 & 2. STFT + flujo multibanda + chroma ---------- */

  function extractFeatures(data, sampleRate) {
    const frames = Math.max(2, Math.floor((data.length - WIN) / HOP));
    const fps = sampleRate / HOP;
    const bins = WIN >> 1;
    const binHz = sampleRate / WIN;

    const bLowEnd = Math.max(2, Math.min(bins - 1, Math.round(250 / binHz)));
    const bMidEnd = Math.max(bLowEnd + 2, Math.min(bins - 1, Math.round(2400 / binHz)));
    const bHighEnd = Math.min(bins, Math.round(11000 / binHz));

    // precomputar pitch class por bin para chroma (65 Hz - 2100 Hz)
    const binPC = new Int8Array(bins);
    for (let k = 0; k < bins; k++) {
      const f = k * binHz;
      if (f < 65 || f > 2100) { binPC[k] = -1; continue; }
      const midi = 69 + 12 * Math.log2(f / 440);
      binPC[k] = ((Math.round(midi) % 12) + 12) % 12;
    }

    const prevMag = new Float32Array(bins);
    const re = new Float32Array(WIN);
    const im = new Float32Array(WIN);

    const flux = new Float32Array(frames);
    const fluxLow = new Float32Array(frames);
    const fluxMid = new Float32Array(frames);
    const fluxHigh = new Float32Array(frames);
    const energy = new Float32Array(frames);
    const centroid = new Float32Array(frames);
    const pitchClass = new Uint8Array(frames);
    const chroma = new Float32Array(frames * 12);

    const GAMMA = 18;

    for (let f = 0; f < frames; f++) {
      const off = f * HOP;
      for (let i = 0; i < WIN; i++) {
        re[i] = (data[off + i] || 0) * HANN[i];
        im[i] = 0;
      }
      fft(re, im);

      let fL = 0, fM = 0, fH = 0;
      let eTot = 0, cNum = 0;
      const cOff = f * 12;

      for (let k = 1; k < bHighEnd; k++) {
        const mag = Math.hypot(re[k], im[k]);
        const lmag = Math.log1p(GAMMA * mag);
        const diff = lmag - prevMag[k];
        prevMag[k] = lmag;

        const pos = diff > 0 ? diff : 0;
        if (k < bLowEnd) fL += pos;
        else if (k < bMidEnd) fM += pos;
        else fH += pos;

        eTot += lmag;
        cNum += k * lmag;

        const pc = binPC[k];
        if (pc >= 0) chroma[cOff + pc] += lmag;
      }

      fluxLow[f] = fL / bLowEnd;
      fluxMid[f] = fM / (bMidEnd - bLowEnd);
      fluxHigh[f] = fH / Math.max(1, bHighEnd - bMidEnd);
      // bajos y medios pesan más para el pulso rítmico
      flux[f] = fluxLow[f] * 1.35 + fluxMid[f] * 1.15 + fluxHigh[f] * 0.65;
      energy[f] = eTot / bHighEnd;
      centroid[f] = eTot > 1e-6 ? (cNum / eTot) / bMidEnd : 0.5;

      // normalizar chroma del frame y hallar pitch dominante
      let cMax = 0, bestPC = 0, cNorm = 0;
      for (let p = 0; p < 12; p++) {
        const v = chroma[cOff + p];
        cNorm += v * v;
        if (v > cMax) { cMax = v; bestPC = p; }
      }
      cNorm = Math.sqrt(cNorm) || 1;
      for (let p = 0; p < 12; p++) chroma[cOff + p] /= cNorm;
      pitchClass[f] = bestPC;
    }

    // suavizado ligero (3 puntos) sobre el flujo combinado
    const sm = new Float32Array(frames);
    for (let f = 1; f < frames - 1; f++) {
      sm[f] = (flux[f - 1] + flux[f] * 2 + flux[f + 1]) * 0.25;
    }

    return {
      frames, fps,
      flux: sm, fluxLow, fluxMid, fluxHigh,
      energy, centroid, pitchClass, chroma
    };
  }

  /* ---------- 3. Tempo global ---------- */

  function estimateTempo(flux, fps) {
    const minLag = Math.max(2, Math.floor((fps * 60) / MAX_BPM));
    const maxLag = Math.min(flux.length - 2, Math.ceil((fps * 60) / MIN_BPM));
    const scores = new Float32Array(maxLag + 1);

    // restar media local para limpiar el piso de autocorrelación
    const clean = new Float32Array(flux.length);
    const w = Math.max(4, Math.round(fps * 0.35));
    let acc = 0;
    for (let i = 0; i < flux.length; i++) {
      acc += flux[i];
      if (i >= w) acc -= flux[i - w];
      const m = acc / Math.min(i + 1, w);
      clean[i] = Math.max(0, flux[i] - m);
    }

    for (let lag = minLag; lag <= maxLag; lag++) {
      let s = 0;
      for (let i = 0; i + lag < clean.length; i++) s += clean[i] * clean[i + lag];
      scores[lag] = s / Math.max(1, clean.length - lag);
    }

    // combinar armónicos (lag, 2*lag, lag/2) con prior perceptual centrado en 124 BPM
    let bestLag = minLag, bestVal = -1;
    const comb = new Float32Array(maxLag + 1);
    for (let lag = minLag; lag <= maxLag; lag++) {
      let v = scores[lag];
      if (lag * 2 <= maxLag) v += 0.48 * scores[lag * 2];
      if ((lag >> 1) >= minLag) v += 0.32 * scores[lag >> 1];
      const bpm = (60 * fps) / lag;
      const prior = Math.exp(-0.5 * Math.pow(Math.log2(bpm / 124) / 0.48, 2));
      comb[lag] = v * (0.65 + 0.35 * prior);
      if (comb[lag] > bestVal) { bestVal = comb[lag]; bestLag = lag; }
    }

    let lag = bestLag;
    let bpm = (60 * fps) / lag;
    while (bpm < 88) { lag *= 0.5; bpm = (60 * fps) / lag; }
    while (bpm > 176) { lag *= 2; bpm = (60 * fps) / lag; }

    // refinado parabólico sobre la curva de autocorrelación cruda
    const iLag = Math.round(lag);
    let refined = lag;
    if (iLag > minLag && iLag < maxLag) {
      const a = scores[iLag - 1], b = scores[iLag], c = scores[iLag + 1];
      const den = a - 2 * b + c;
      if (Math.abs(den) > 1e-9) {
        const d = clamp(0.5 * (a - c) / den, -0.5, 0.5);
        refined = iLag + d;
      }
    }
    bpm = (60 * fps) / refined;
    return { bpm, beatFrames: refined };
  }

  /* ---------- 4. Beat tracking por programación dinámica (Ellis) ---------- */

  function trackBeats(flux, fps, beatFrames) {
    const N = flux.length;
    const T = Math.max(4, Math.round(beatFrames));
    const minP = Math.max(2, Math.floor(T * 0.65));
    const maxP = Math.ceil(T * 1.45);
    const ALPHA = 180;

    // normalizar flujo
    let maxF = 1e-6;
    for (let i = 0; i < N; i++) if (flux[i] > maxF) maxF = flux[i];

    const cost = new Float32Array(N);
    const back = new Int32Array(N);
    back.fill(-1);

    for (let i = 0; i < N; i++) {
      const local = flux[i] / maxF;
      let bestPrev = -1;
      let bestScore = local;

      const jStart = Math.max(0, i - maxP);
      const jEnd = i - minP;
      for (let j = jStart; j <= jEnd; j++) {
        const interval = i - j;
        const ratio = Math.log(interval / beatFrames);
        const penalty = ALPHA * ratio * ratio * 0.01;
        const cand = cost[j] + local - penalty;
        if (cand > bestScore) {
          bestScore = cand;
          bestPrev = j;
        }
      }
      cost[i] = bestScore;
      back[i] = bestPrev;
    }

    // arrancar el backtrack desde el mejor pico cerca del final
    let end = N - 1;
    let bestEnd = -1e9;
    for (let i = Math.max(0, N - maxP * 2); i < N; i++) {
      if (cost[i] > bestEnd) { bestEnd = cost[i]; end = i; }
    }

    const beats = [];
    for (let cur = end; cur >= 0; cur = back[cur]) {
      beats.push(cur / fps);
      if (back[cur] === cur) break;
    }
    beats.reverse();

    // estimar fase global robusta (mediana de residuos módulo beat)
    const period = beatFrames / fps;
    let sinSum = 0, cosSum = 0;
    for (let i = 0; i < beats.length; i++) {
      const ang = (2 * Math.PI * (beats[i] % period)) / period;
      sinSum += Math.sin(ang);
      cosSum += Math.cos(ang);
    }
    let phase = (Math.atan2(sinSum, cosSum) / (2 * Math.PI)) * period;
    if (phase < 0) phase += period;

    return { beats, phase };
  }

  /* ---------- 5. Segmentación estructural ---------- */

  function segmentStructure(feat, beat, duration) {
    const { energy, chroma, fps, frames } = feat;
    const barDur = beat * 4;
    const numBars = Math.max(1, Math.ceil(duration / barDur));
    const barEnergy = new Float32Array(numBars);
    const barChroma = new Float32Array(numBars * 12);

    for (let b = 0; b < numBars; b++) {
      const f0 = Math.max(0, Math.floor((b * barDur) * fps));
      const f1 = Math.min(frames, Math.floor(((b + 1) * barDur) * fps));
      const span = Math.max(1, f1 - f0);
      let e = 0;
      for (let f = f0; f < f1; f++) {
        e += energy[f];
        for (let p = 0; p < 12; p++) barChroma[b * 12 + p] += chroma[f * 12 + p];
      }
      barEnergy[b] = e / span;
      let norm = 0;
      for (let p = 0; p < 12; p++) norm += barChroma[b * 12 + p] * barChroma[b * 12 + p];
      norm = Math.sqrt(norm) || 1;
      for (let p = 0; p < 12; p++) barChroma[b * 12 + p] /= norm;
    }

    // clasificar cada compás en nivel de intensidad (0 = intro/break, 1 = verso, 2 = estribillo/pico)
    const sorted = Array.from(barEnergy).sort((a, b) => a - b);
    const p30 = sorted[Math.floor(sorted.length * 0.28)] || 0;
    const p70 = sorted[Math.floor(sorted.length * 0.68)] || 0;

    const sections = new Uint8Array(numBars);
    for (let b = 0; b < numBars; b++) {
      const e = barEnergy[b];
      sections[b] = e >= p70 ? 2 : e <= p30 ? 0 : 1;
    }
    return { barDur, barEnergy, sections };
  }

  /* ---------- 6. Detección de onsets adaptativa ---------- */

  function detectOnsets(feat) {
    const { flux, fluxLow, fluxMid, fluxHigh, centroid, pitchClass, fps, frames } = feat;
    const w = Math.max(4, Math.round(fps * 0.28));
    const raw = [];

    for (let i = 2; i < frames - 2; i++) {
      const v = flux[i];
      if (v <= 0 || v < flux[i - 1] || v < flux[i + 1]) continue;

      let sum = 0, sumSq = 0, n = 0;
      for (let j = Math.max(0, i - w); j <= Math.min(frames - 1, i + w); j++) {
        const x = flux[j];
        sum += x;
        sumSq += x * x;
        n++;
      }
      const mean = sum / n;
      const std = Math.sqrt(Math.max(0, sumSq / n - mean * mean));
      const thresh = mean + std * 0.72;

      if (v > thresh && v > 0.0045) {
        // interpolación parabólica del instante exacto del pico
        const a = flux[i - 1], b = flux[i], c = flux[i + 1];
        const den = a - 2 * b + c;
        const delta = Math.abs(den) > 1e-9 ? clamp(0.5 * (a - c) / den, -0.5, 0.5) : 0;
        const t = (i + delta) / fps;

        const l = fluxLow[i] * 1.35;
        const m = fluxMid[i] * 1.15;
        const h = fluxHigh[i] * 0.9;
        const band = l >= m && l >= h ? 0 : m >= h ? 1 : 2;

        raw.push({
          t,
          strength: v,
          salience: (v - mean) / (std + 1e-5),
          band,
          centroid: centroid[i],
          pc: pitchClass[i]
        });
      }
    }

    // de-duplicar onsets a menos de 55 ms conservando el más fuerte
    const out = [];
    for (let i = 0; i < raw.length; i++) {
      const o = raw[i];
      const prev = out[out.length - 1];
      if (prev && o.t - prev.t < 0.055) {
        if (o.strength > prev.strength) out[out.length - 1] = o;
        continue;
      }
      out.push(o);
    }
    return out;
  }

  /* ---------- 7. Asignación musical de carriles + memoria de motivos ---------- */

  const MOTIFS = [
    [0, 1, 2, 3],
    [0, 2, 1, 3],
    [3, 2, 1, 0],
    [0, 1, 3, 2],
    [1, 2, 3, 1],
    [2, 1, 0, 2]
  ];

  function assignMusicalLanes(onsets, beat, phase, seed) {
    const rnd = mulberry32(seed);
    const barDur = beat * 4;
    const motifMemory = new Map();
    const out = [];
    let prevLane = -1;
    let prevT = -9;
    let prevPC = -1;

    for (let i = 0; i < onsets.length; i++) {
      const o = onsets[i];
      const relBeat = (o.t - phase) / beat;
      const step16 = Math.round(relBeat * 4);
      const barIdx = Math.max(0, Math.floor((o.t - phase) / barDur));
      const inBarStep = ((step16 % 16) + 16) % 16;

      // firma rítmica/tonal para repetir motivos entre compases hermanos
      const phraseSlot = ((barIdx % 4) * 16) + inBarStep;
      const memKey = phraseSlot + ':' + o.band;

      let lane;
      if (motifMemory.has(memKey) && rnd() < 0.72) {
        lane = motifMemory.get(memKey);
      } else {
        const motif = MOTIFS[(barIdx + Math.floor(rnd() * 2)) % MOTIFS.length];
        if (o.band === 0) {
          // bombos y graves anclan en carriles 0 o 1
          lane = (inBarStep % 8 === 0) ? 0 : (rnd() < 0.68 ? 0 : 1);
        } else if (o.band === 2) {
          // hats y agudos tiran hacia 2 o 3
          lane = o.centroid > 0.72 ? 3 : (rnd() < 0.65 ? 3 : 2);
        } else {
          // rango medio: sigue contorno de pitch class + motivo
          if (prevPC >= 0 && prevLane >= 0) {
            const diff = ((o.pc - prevPC + 18) % 12) - 6;
            if (diff > 1) lane = Math.min(3, prevLane + 1);
            else if (diff < -1) lane = Math.max(0, prevLane - 1);
            else lane = motif[(inBarStep >> 1) % motif.length];
          } else {
            lane = motif[(inBarStep >> 1) % motif.length];
          }
        }
        motifMemory.set(memKey, lane);
      }

      // anti-jack: prohibir repetir el mismo carril en intervalos cortos
      const gap = o.t - prevT;
      if (lane === prevLane && gap < 0.19) {
        const dir = lane <= 1 ? 1 : -1;
        lane = clamp(lane + dir, 0, 3);
      }

      out.push({
        t: o.t,
        lane,
        strength: o.strength,
        salience: o.salience,
        band: o.band,
        step16,
        barIdx
      });

      prevLane = lane;
      prevT = o.t;
      prevPC = o.pc;
    }
    return out;
  }

  /* ---------- 8. API principal y dificultades ---------- */

  function analyze(data, sampleRate, opts) {
    opts = opts || {};
    const seed = (opts.seed >>> 0) || 1;
    const duration = data.length / sampleRate;

    const feat = extractFeatures(data, sampleRate);
    const { bpm, beatFrames } = estimateTempo(feat.flux, feat.fps);
    const beat = 60 / bpm;
    const { beats, phase } = trackBeats(feat.flux, feat.fps, beatFrames);
    const structure = segmentStructure(feat, beat, duration);
    const onsets = detectOnsets(feat);
    const notes = assignMusicalLanes(onsets, beat, phase, seed);

    return {
      bpm,
      beat,
      phase,
      beats,
      sections: structure.sections,
      barDur: structure.barDur,
      notes,
      seed,
      duration
    };
  }

  const DIFFICULTIES = {
    easy:   { label: 'Fácil',   grid: 1, minGap: 0.34, minJack: 0.42, keepRatio: 0.48, chords: 0 },
    normal: { label: 'Normal',  grid: 2, minGap: 0.20, minJack: 0.28, keepRatio: 0.76, chords: 0 },
    hard:   { label: 'Difícil', grid: 4, minGap: 0.125, minJack: 0.19, keepRatio: 0.92, chords: 0.07 },
    expert: { label: 'Extremo', grid: 4, minGap: 0.088, minJack: 0.145, keepRatio: 1.00, chords: 0.16 }
  };

  function makeDifficulty(chart, level) {
    const cfg = DIFFICULTIES[level] || DIFFICULTIES.normal;
    const beat = chart.beat;
    const phase = chart.phase;
    const sections = chart.sections || [];
    const rnd = mulberry32(((chart.seed || 1) ^ (chart.notes.length * 2654435761)) >>> 0);

    // umbral de saliencia según dificultad
    const sals = chart.notes.map((n) => n.salience || n.strength || 0).sort((a, b) => a - b);
    const cutIdx = Math.floor(sals.length * Math.max(0, 1 - cfg.keepRatio));
    const baseCut = sals[cutIdx] || 0;

    const out = [];
    let lastT = -9;
    const lastByLane = [-9, -9, -9, -9];

    for (let i = 0; i < chart.notes.length; i++) {
      const n = chart.notes[i];
      const rel = (n.t - phase) / beat;
      const step = Math.round(rel * 4);
      const sec = sections[n.barIdx] !== undefined ? sections[n.barIdx] : 1;

      // filtro métrico: negras en Fácil, corcheas en Normal, semicorcheas en Difícil/Extremo
      if (cfg.grid === 1 && (step % 4) !== 0) continue;
      if (cfg.grid === 2 && (step % 2) !== 0) continue;

      // adaptar densidad a la energía de la sección (intros más limpias, estribillos completos)
      const secFactor = sec === 0 ? 1.15 : sec === 2 ? 0.78 : 1.0;
      const sal = n.salience || n.strength || 0;
      if (cfg.keepRatio < 1 && sal < baseCut * secFactor && (step % 4) !== 0) continue;

      const minGap = sec === 0 ? cfg.minGap * 1.15 : cfg.minGap;
      if (n.t - lastT < minGap) continue;

      // restricción ergonómica anti-jack por carril
      let lane = n.lane;
      if (n.t - lastByLane[lane] < cfg.minJack) {
        let bestL = (lane + 1) % 4, bestAge = -1;
        for (let l = 0; l < 4; l++) {
          if (l === lane) continue;
          const age = n.t - lastByLane[l];
          if (age > bestAge) { bestAge = age; bestL = l; }
        }
        if (bestAge < cfg.minGap) continue;
        lane = bestL;
      }

      out.push({ t: n.t, lane, hit: false, judged: false });
      lastT = n.t;
      lastByLane[lane] = n.t;

      // acordes de 2 notas solo en acentos fuertes y secciones intensas
      if (cfg.chords > 0 && sec >= 1 && (step % 4) === 0 && sal >= baseCut * 1.1 && rnd() < cfg.chords * (sec === 2 ? 1.25 : 0.8)) {
        const partner = lane === 0 ? 3 : lane === 3 ? 0 : (lane === 1 ? 3 : 0);
        if (n.t - lastByLane[partner] >= cfg.minJack) {
          out.push({ t: n.t, lane: partner, hit: false, judged: false });
          lastByLane[partner] = n.t;
        }
      }
    }

    out.sort((a, b) => a.t - b.t || a.lane - b.lane);
    return out;
  }

  NOC.Chart = { analyze, makeDifficulty, hashString, DIFFICULTIES };

})(typeof window !== 'undefined' ? window : globalThis);
