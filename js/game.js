/* =========================================================
   GAME — estados, juicio, input, HUD
   ========================================================= */
(function (root) {
  'use strict';
  const NOC = root.NOC;
  const $ = (id) => document.getElementById(id);

  const STORE = 'nocturne.settings.v1';
  const DEFAULTS = {
    difficulty: 'normal',
    speed: 1,
    offset: 0,
    volume: 0.9,
    keys: ['KeyA', 'KeyS', 'KeyD', 'KeyF'],
    pad: [0, 1, 2, 3]
  };

  let S = Object.assign({}, DEFAULTS);

  function loadSettings() {
    try {
      const raw = localStorage.getItem(STORE);
      if (raw) Object.assign(S, JSON.parse(raw));
    } catch (e) {}
    if (!Array.isArray(S.keys) || S.keys.length !== 4) S.keys = DEFAULTS.keys.slice();
    if (!Array.isArray(S.pad) || S.pad.length !== 4) S.pad = DEFAULTS.pad.slice();
  }
  function saveSettings() {
    try { localStorage.setItem(STORE, JSON.stringify(S)); } catch (e) {}
  }

  const KEY_LABELS = {
    Space: '␣', ArrowLeft: '←', ArrowUp: '↑', ArrowRight: '→', ArrowDown: '↓',
    Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Slash: '/', Backslash: '\\',
    ShiftLeft: '⇧', ShiftRight: '⇧', ControlLeft: 'Ctrl', ControlRight: 'Ctrl',
    AltLeft: 'Alt', AltRight: 'Alt', Tab: 'Tab', Enter: '⏎', Backspace: '⌫'
  };
  function keyLabel(code) {
    if (!code) return '—';
    if (code.startsWith('Key')) return code.slice(3);
    if (code.startsWith('Digit')) return code.slice(5);
    if (code.startsWith('Numpad')) return 'N' + code.slice(6);
    return KEY_LABELS[code] || code.replace(/^(Left|Right)/, '');
  }

  const AUTOPLAY = /[?&]auto=1/.test(location.search);

  const BUILTIN_TRACK = {
    id: 'builtin_pulse124',
    name: 'Pulse 124',
    bpm: 124,
    duration: 32.17,
    builtin: true
  };

  const G = {
    state: 'select',
    engine: null,
    renderer: null,
    chartBase: null,
    notes: [],
    duration: 0,
    songId: 'builtin_pulse124',
    songName: '',
    mediaType: 'audio',
    videoUrl: null,
    tracks: [BUILTIN_TRACK],
    trackIdx: 0,
    score: 0,
    combo: 0,
    maxCombo: 0,
    mult: 1,
    life: 1,
    counts: { perfect: 0, great: 0, good: 0, miss: 0 },
    weight: 0,
    judged: 0,
    idleT: 0,
    last: 0,
    lead: 2.2,
    judgeAt: -9,
    countShown: null,
    pauseT: 0,
    endT: 0,
    padPrev: [false, false, false, false],
    listening: null,
    keyTimers: [0, 0, 0, 0]
  };

  /* ---------------- utilidades de UI ---------------- */

  function fmtScore(n) {
    const s = String(Math.max(0, Math.round(n)));
    let out = '';
    for (let i = 0; i < s.length; i++) {
      if (i && (s.length - i) % 3 === 0) out += ' ';
      out += s[i];
    }
    return out.padStart(7, '0');
  }

  function setState(next) {
    G.state = next;
    $('screenSelect').hidden = next !== 'select';
    $('screenLoading').hidden = next !== 'analyzing';
    $('screenPause').hidden = next !== 'paused';
    $('screenResults').hidden = next !== 'results';
    document.body.dataset.state = next;
    if (next === 'play') $('hud').dataset.on = '1';
    if (next === 'select') {
      $('hud').dataset.on = '0';
      renderTrackShelf();
    }
    if (G.engine) {
      G.engine.setBgm(next === 'select' || next === 'results');
    }
  }

  function toast(msg) {
    const el = $('toast');
    el.textContent = msg;
    el.classList.remove('on');
    void el.offsetWidth;
    el.classList.add('on');
  }

  /* ---------------- HUD ---------------- */

  function renderHUD(force) {
    $('score').textContent = fmtScore(G.score);
    $('comboNum').textContent = String(G.combo).padStart(3, '0');
    $('mult').textContent = 'x' + G.mult;
    $('lifeFill').style.transform = 'scaleX(' + Math.max(0, Math.min(1, G.life)) + ')';
    $('diffName').textContent = (NOC.Chart.DIFFICULTIES[S.difficulty] || NOC.Chart.DIFFICULTIES.normal).label;
    if (force) {
      $('mult').classList.remove('pop');
    }
  }

  function bumpMult() {
    const el = $('mult');
    el.classList.remove('pop');
    void el.offsetWidth;
    el.classList.add('pop');
  }

  function bumpCombo() {
    const el = $('comboNum');
    el.classList.remove('pop');
    void el.offsetWidth;
    el.classList.add('pop');
  }

  function showJudge(q) {
    const t = G.engine.time();
    if (t - G.judgeAt < 0.14) return;
    G.judgeAt = t;
    const el = $('judge');
    el.textContent = q === 'miss' ? 'fallo' : q;
    el.className = 'judge ' + q;
    void el.offsetWidth;
    el.classList.add('show');
  }

  function pulseKey(lane) {
    const el = document.querySelector('.keys kbd[data-lane="' + lane + '"]');
    if (!el) return;
    el.classList.add('on');
    clearTimeout(G.keyTimers[lane]);
    G.keyTimers[lane] = setTimeout(() => el.classList.remove('on'), 95);
  }

  function buildKeys() {
    const wrap = $('keys');
    wrap.innerHTML = '';
    for (let i = 0; i < 4; i++) {
      const k = document.createElement('kbd');
      k.dataset.lane = i;
      k.textContent = keyLabel(S.keys[i]);
      wrap.appendChild(k);
    }
  }

  function updateCountdown(t) {
    const el = $('count');
    const counting = t < 0;
    $('hud').classList.toggle('counting', counting);
    if (!counting) {
      el.hidden = true;
      G.countShown = null;
      return;
    }
    const n = Math.min(3, Math.ceil(-t / (G.lead / 3)));
    el.hidden = false;
    if (n !== G.countShown) {
      G.countShown = n;
      el.textContent = n;
      el.classList.remove('go');
      void el.offsetWidth;
      el.classList.add('go');
      G.engine.sfx('count', n);
    }
  }

  /* ---------------- flujo ---------------- */

  function buildNotes() {
    G.notes = NOC.Chart.makeDifficulty(G.chartBase, S.difficulty);
    G.renderer.setNotes(G.notes);
  }

  function resetRun() {
    G.score = 0;
    G.combo = 0;
    G.maxCombo = 0;
    G.mult = 1;
    G.life = 1;
    G.counts = { perfect: 0, great: 0, good: 0, miss: 0 };
    G.weight = 0;
    G.judged = 0;
    G.judgeAt = -9;
    G.countShown = null;
    for (const n of G.notes) { n.hit = false; n.judged = false; }
    G.renderer.reset();
    renderHUD(true);
    $('judge').className = 'judge';
    $('judge').textContent = '';
  }

  function startSong(audioBuffer, name, songId, rawArrayBuffer, isVideo) {
    G.engine.buffer = audioBuffer;
    G.duration = audioBuffer.duration;
    G.songName = name;
    G.mediaType = isVideo ? 'video' : 'audio';
    G.songId = songId || ('song_' + NOC.Chart.hashString(name + '|' + audioBuffer.length));
    $('songName').textContent = name;
    G.renderer.setVideoMode(G.mediaType === 'video' && S.videoBg !== false);
    setState('analyzing');
    $('loadingName').textContent = name;

    requestAnimationFrame(() => {
      setTimeout(async () => {
        try {
          const data = audioBuffer.getChannelData(0);
          const seed = NOC.Chart.hashString(name + '|' + data.length + '|' + Math.round(audioBuffer.duration * 100));
          G.chartBase = NOC.Chart.analyze(data, audioBuffer.sampleRate, { seed });
          G.renderer.setChart(G.chartBase);

          if (rawArrayBuffer && NOC.Library) {
            await NOC.Library.saveSong({
              id: G.songId,
              name: G.songName,
              type: G.mediaType,
              bpm: Math.round(G.chartBase.bpm),
              duration: G.duration,
              addedAt: Date.now()
            }, rawArrayBuffer);
            await refreshLibrary(G.songId);
          }

          buildNotes();
          beginPlay();
        } catch (err) {
          console.error(err);
          toast('No se pudo analizar el audio.');
          setState('select');
        }
      }, 60);
    });
  }

  function beginPlay() {
    if (!G.chartBase) return;
    resetRun();
    G.engine.setVolume(S.volume);
    G.engine.calibration = S.offset;
    const v = $('bgVideo');
    if (v && G.mediaType === 'video' && G.videoUrl) {
      try {
        v.style.display = S.videoBg === false ? 'none' : '';
        v.muted = true;
        v.src = G.videoUrl;
        v.load();
        v.currentTime = 0;
        v.pause();
        v.onerror = () => { console.error('video error', v.error); toast('Error al cargar el vídeo de fondo.'); };
        v.onloadeddata = () => { /* vídeo listo */ };
      } catch (e) {}
    } else if (v) {
      try { v.pause(); v.removeAttribute('src'); v.load(); v.style.display = 'none'; } catch (e) {}
    }
    G.engine.play(0, G.lead);
    setState('play');
  }

  function finish() {
    if (G.state === 'results') return;
    G.engine.stop();
    G.engine.sfx('clear');
    const v = $('bgVideo');
    if (v) { try { v.pause(); } catch (e) {} }
    G.endT = G.duration;
    const acc = G.judged ? G.weight / G.judged : 0;
    const pct = Math.round(acc * 1000) / 10;
    let rank = 'D';
    if (acc >= 0.96) rank = 'S';
    else if (acc >= 0.9) rank = 'A';
    else if (acc >= 0.8) rank = 'B';
    else if (acc >= 0.65) rank = 'C';

    let saved = { isNewBest: true, record: { score: G.score, rank, acc: pct, maxCombo: G.maxCombo } };
    if (NOC.Library) {
      saved = NOC.Library.saveRecord(G.songId, S.difficulty, {
        score: Math.round(G.score),
        rank,
        acc: pct,
        maxCombo: G.maxCombo
      });
    }

    $('rScore').textContent = fmtScore(G.score);
    $('rCombo').textContent = String(G.maxCombo);
    $('rAcc').textContent = pct.toFixed(1) + '%';
    $('rRank').textContent = rank;
    $('rRank').dataset.rank = rank;
    $('rPerfect').textContent = G.counts.perfect;
    $('rGreat').textContent = G.counts.great;
    $('rGood').textContent = G.counts.good;
    $('rMiss').textContent = G.counts.miss;
    $('rSong').textContent = G.songName;

    const diffLabel = (NOC.Chart.DIFFICULTIES[S.difficulty] || NOC.Chart.DIFFICULTIES.normal).label;
    if ($('rDiffName')) $('rDiffName').textContent = diffLabel.toUpperCase();
    if ($('rBestScore')) $('rBestScore').textContent = fmtScore(saved.record.score);
    if ($('rBestRank')) $('rBestRank').textContent = saved.record.rank;
    if ($('rBestLine')) $('rBestLine').classList.toggle('is-new', !!saved.isNewBest);
    if ($('rBadge')) $('rBadge').textContent = saved.isNewBest ? '¡NUEVO RÉCORD!' : 'RESULTADOS';

    setState('results');
  }

  function pauseGame() {
    if (G.state !== 'play') return;
    G.pauseT = Math.max(0, G.engine.time());
    G.engine.pause();
    const v = $('bgVideo');
    if (v) { try { v.pause(); } catch (e) {} }
    setState('paused');
  }

  function resumeGame() {
    if (G.state !== 'paused') return;
    const v = $('bgVideo');
    if (v && G.mediaType === 'video' && G.videoUrl) { try { v.play().catch(()=>{}); } catch (e) {} }
    G.engine.play(G.pauseT, 0.03);
    setState('play');
  }

  function restartGame() {
    if (!G.chartBase) return;
    G.engine.sfx('confirm');
    beginPlay();
  }

  function quitToMenu() {
    G.engine.stop();
    G.engine.sfx('back');
    const v = $('bgVideo');
    if (v) { try { v.pause(); v.removeAttribute('src'); v.load(); } catch (e) {} }
    G.chartBase = null;
    G.notes = [];
    G.renderer.setNotes([]);
    G.renderer.reset();
    setState('select');
  }

  /* ---------------- juicio ---------------- */

  function registerHit(n, q) {
    n.hit = true;
    n.judged = true;

    G.combo++;
    if (G.combo > G.maxCombo) G.maxCombo = G.combo;
    const prevMult = G.mult;
    G.mult = Math.min(8, 1 + Math.floor(G.combo / 10));

    const base = q === 'perfect' ? 1000 : q === 'great' ? 640 : 320;
    G.score += base * G.mult;
    G.weight += q === 'perfect' ? 1 : q === 'great' ? 0.7 : 0.35;
    G.judged++;
    G.counts[q]++;
    G.life = Math.min(1, G.life + (q === 'perfect' ? 0.004 : q === 'great' ? 0.002 : -0.008));

    G.renderer.hit(n.lane, q.toUpperCase());
    showJudge(q);
    pulseKey(n.lane);
    bumpCombo();
    if (G.mult !== prevMult) bumpMult();
    renderHUD();
  }

  function judgeLane(lane) {
    if (G.state !== 'play') return;
    const t = G.engine.time();
    let best = null, bd = 1e9;
    for (const n of G.notes) {
      if (n.hit || n.lane !== lane) continue;
      const d = Math.abs(n.t - t);
      if (d < bd) { bd = d; best = n; }
    }
    if (!best || bd > 0.135) return;
    registerHit(best, bd <= 0.045 ? 'perfect' : bd <= 0.09 ? 'great' : 'good');
  }

  function registerMiss(n) {
    const hadCombo = G.combo >= 5;
    n.hit = true;
    n.judged = true;
    G.combo = 0;
    G.mult = 1;
    G.judged++;
    G.counts.miss++;
    G.life = Math.max(0, G.life - 0.055);
    if (hadCombo) {
      // G.engine.sfx('miss');
    }
    showJudge('miss');
    renderHUD();
  }

  function updatePlay(t) {
    if (AUTOPLAY) {
      for (const n of G.notes) {
        if (!n.hit && t >= n.t) registerHit(n, 'perfect');
        else if (n.t - t > 1.6) break;
      }
    }
    for (const n of G.notes) {
      if (n.hit) continue;
      if (t - n.t > 0.135) registerMiss(n);
      else if (n.t - t > 1.6) break;
    }
    $('progressFill').style.transform = 'scaleX(' + Math.max(0, Math.min(1, t / Math.max(0.001, G.duration))) + ')';

    const lastNoteT = G.notes.length ? G.notes[G.notes.length - 1].t : 0;
    const allJudged = G.notes.length > 0 && G.judged >= G.notes.length;
    if (
      t >= G.duration + 0.45 ||
      (G.engine.ended && t >= G.duration - 0.1) ||
      (allJudged && t >= Math.min(G.duration, lastNoteT + 0.75))
    ) {
      finish();
    }
  }

  /* ---------------- input ---------------- */

  function onKeyDown(e) {
    if (G.calibrating) {
      e.preventDefault();
      recordCalTap();
      return;
    }
    if (G.listening) {
      e.preventDefault();
      if (e.code === 'Escape') {
        G.listening = null;
        renderBinds();
        return;
      }
      if (G.listening.kind === 'key') {
        const lane = G.listening.lane;
        const dup = S.keys.indexOf(e.code);
        if (dup >= 0 && dup !== lane) S.keys[dup] = S.keys[lane];
        S.keys[lane] = e.code;
        G.listening = null;
        saveSettings();
        buildKeys();
        renderBinds();
      }
      return;
    }

    if (e.code === 'Escape' || e.code === 'KeyP') {
      if (!$('settings').hidden) { $('settings').hidden = true; return; }
      if (G.state === 'play') { pauseGame(); return; }
      if (G.state === 'paused') { resumeGame(); return; }
    }

    if (G.state === 'select' && $('settings').hidden) {
      if (e.code === 'ArrowDown' || e.code === 'KeyS') {
        e.preventDefault();
        focusArcadeRow((G.menuIdx || 0) + 1);
        return;
      }
      if (e.code === 'ArrowUp' || e.code === 'KeyW') {
        e.preventDefault();
        focusArcadeRow((G.menuIdx || 0) - 1);
        return;
      }
      if (e.code === 'ArrowLeft' || e.code === 'KeyA') {
        if (stepArcadeRow(G.menuIdx || 0, -1)) { e.preventDefault(); return; }
      }
      if (e.code === 'ArrowRight' || e.code === 'KeyD') {
        if (stepArcadeRow(G.menuIdx || 0, 1)) { e.preventDefault(); return; }
      }
      if (e.code === 'Enter' || e.code === 'Space') {
        e.preventDefault();
        triggerArcadeRow(G.menuIdx || 0);
        return;
      }
      if (e.code === 'KeyC') {
        e.preventDefault();
        $('settings').hidden = false;
        return;
      }
    }

    if (e.repeat) return;
    const lane = S.keys.indexOf(e.code);
    if (lane >= 0) {
      e.preventDefault();
      pulseKey(lane);
      judgeLane(lane);
    }
  }

  function pollPads() {
    if (!navigator.getGamepads) return;
    const pads = navigator.getGamepads();
    for (const pad of pads) {
      if (!pad || !pad.connected) continue;

      if (G.listening && G.listening.kind === 'pad') {
        for (let b = 0; b < pad.buttons.length; b++) {
          const btn = pad.buttons[b];
          const pressed = !!(btn && (btn.pressed || btn.value > 0.5));
          if (pressed && !G.padRawPrev?.[b]) {
            const lane = G.listening.lane;
            const dup = S.pad.indexOf(b);
            if (dup >= 0 && dup !== lane) S.pad[dup] = S.pad[lane];
            S.pad[lane] = b;
            G.listening = null;
            saveSettings();
            renderBinds();
            break;
          }
        }
      }

      if (!G.padRawPrev) G.padRawPrev = [];
      const justPressed = (idx) => {
        const b = pad.buttons[idx];
        return !!(b && (b.pressed || b.value > 0.5) && !G.padRawPrev[idx]);
      };

      // navegación del menú arcade con D-pad (12-15) y botones A/B/Y/Start
      if (G.state === 'select' && $('settings').hidden && !G.calibrating) {
        if (justPressed(12)) focusArcadeRow((G.menuIdx || 0) - 1);
        if (justPressed(13)) focusArcadeRow((G.menuIdx || 0) + 1);
        if (justPressed(14)) stepArcadeRow(G.menuIdx || 0, -1);
        if (justPressed(15)) stepArcadeRow(G.menuIdx || 0, 1);
        if (justPressed(0)) triggerArcadeRow(G.menuIdx || 0);
        if (justPressed(3)) $('settings').hidden = false;
      } else if (!$('settings').hidden && !G.listening && !G.calibrating) {
        if (justPressed(1) || justPressed(9)) $('settings').hidden = true;
      } else if (G.state === 'play' && justPressed(9)) {
        pauseGame();
      } else if (G.state === 'paused') {
        if (justPressed(0) || justPressed(9)) resumeGame();
        if (justPressed(1)) quitToMenu();
      } else if (G.state === 'results') {
        if (justPressed(0)) $('btnAgain').click();
        if (justPressed(1)) quitToMenu();
      }

      for (let b = 0; b < pad.buttons.length; b++) {
        const btn = pad.buttons[b];
        const pressed = !!(btn && (btn.pressed || btn.value > 0.5));
        if (G.calibrating && pressed && !G.padRawPrev[b]) recordCalTap();
        G.padRawPrev[b] = pressed;
      }

      for (let lane = 0; lane < 4; lane++) {
        const btn = pad.buttons[S.pad[lane]];
        const pressed = !!(btn && (btn.pressed || btn.value > 0.5));
        if (pressed && !G.padPrev[lane]) {
          pulseKey(lane);
          judgeLane(lane);
        }
        G.padPrev[lane] = pressed;
      }
      return;
    }
    G.padPrev = [false, false, false, false];
  }

  /* ---------------- loop ---------------- */

  function demoNotes(t) {
    const beat = 60 / 124;
    const base = Math.floor(t / beat) * beat;
    const pat = [0, 2, 1, 3, 2, 0, 3, 1];
    const out = [];
    for (let k = 0; k < 12; k++) {
      out.push({ t: base + k * beat * 0.5, lane: pat[k % pat.length], hit: false });
    }
    return out;
  }

  function tick(ts) {
    requestAnimationFrame(tick);
    if (!G.last) G.last = ts;
    let dt = (ts - G.last) / 1000;
    G.last = ts;
    if (!isFinite(dt) || dt < 0) dt = 0;
    if (dt > 0.05) dt = 0.05;

    const r = G.renderer;

    if (G.state === 'play') {
      const t = G.engine.time();
      updatePlay(t);
      r.setNotes(G.notes);
      r.frame(t, dt);
      updateCountdown(t);

      // sincronizar video de fondo con el reloj de audio
      const v = $('bgVideo');
      if (v && G.mediaType === 'video' && G.videoUrl && S.videoBg !== false) {
        v.style.display = '';
        if (t >= 0) {
          if (v.paused) { try { v.currentTime = 0; v.play().catch(()=>{}); } catch (e) {} }
          const drift = v.currentTime - t;
          if (Math.abs(drift) > 0.35) {
            try { v.currentTime = Math.max(0, t); } catch (e) {}
          }
        } else {
          if (!v.paused) { try { v.pause(); } catch (e) {} }
          try { v.currentTime = 0; } catch (e) {}
        }
      }
    } else if (G.state === 'paused') {
      r.frame(G.pauseT, 0, { dim: 0.58 });
    } else if (G.state === 'results') {
      r.frame(G.endT, dt, { dim: 0.62 });
    } else {
      G.idleT += dt;
      r.notes = demoNotes(G.idleT);
      r.frame(G.idleT, dt, { dim: 0.5 });
    }

    pollPads();
  }

  /* ---------------- ajustes ---------------- */

  function renderBinds() {
    const wrap = $('binds');
    if (!wrap) return;
    wrap.innerHTML = '';
    const colors = ['#00e5ff', '#8b5cff', '#ff2d95', '#f2f6ff'];
    for (let i = 0; i < 4; i++) {
      const row = document.createElement('div');
      row.className = 'bind';

      const tag = document.createElement('span');
      tag.className = 'bind-tag';
      tag.style.setProperty('--c', colors[i]);
      tag.textContent = i + 1;

      const isKey = G.listening && G.listening.kind === 'key' && G.listening.lane === i;
      const btnKey = document.createElement('button');
      btnKey.type = 'button';
      btnKey.className = 'bind-key' + (isKey ? ' listening' : '');
      btnKey.dataset.lane = i;
      btnKey.textContent = isKey ? 'tecla…' : keyLabel(S.keys[i]);
      btnKey.addEventListener('click', () => {
        G.listening = { kind: 'key', lane: i };
        renderBinds();
      });

      const isPad = G.listening && G.listening.kind === 'pad' && G.listening.lane === i;
      const btnPad = document.createElement('button');
      btnPad.type = 'button';
      btnPad.className = 'bind-key' + (isPad ? ' listening' : '');
      btnPad.dataset.lane = i;
      btnPad.textContent = isPad ? 'botón…' : ('B' + S.pad[i]);
      btnPad.addEventListener('click', () => {
        G.listening = { kind: 'pad', lane: i };
        renderBinds();
      });

      row.appendChild(tag);
      row.appendChild(btnKey);
      row.appendChild(btnPad);
      wrap.appendChild(row);
    }
  }

  /* ---------------- calibración interactiva (8 taps a 120 BPM) ---------------- */

  function startCalibration() {
    if (G.calibrating) return;
    G.engine.ensure();
    const ctx = G.engine.ctx;
    if (ctx.state === 'suspended') ctx.resume();

    const interval = 0.5;
    const total = 10; // 2 de cuenta + 8 medidos
    const t0 = ctx.currentTime + 0.25;
    G.calBeats = [];

    for (let k = 0; k < total; k++) {
      const bt = t0 + k * interval;
      if (k >= 2) G.calBeats.push(bt);
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.value = k < 2 ? 660 : (k % 4 === 2 ? 1120 : 840);
      g.gain.setValueAtTime(0.0001, bt);
      g.gain.exponentialRampToValueAtTime(0.24, bt + 0.004);
      g.gain.exponentialRampToValueAtTime(0.0001, bt + 0.065);
      osc.connect(g);
      g.connect(G.engine.gain);
      osc.start(bt);
      osc.stop(bt + 0.07);
    }

    G.calTaps = [];
    G.calibrating = true;
    $('calStat').textContent = 'escucha 2… luego 8 taps';
    $('btnCal').disabled = true;

    clearTimeout(G.calTimer);
    G.calTimer = setTimeout(finishCalibration, (total * interval + 0.65) * 1000);
  }

  function recordCalTap() {
    if (!G.calibrating || !G.engine.ctx) return;
    const now = G.engine.ctx.currentTime;
    let bestD = 1e9;
    for (const bt of G.calBeats) {
      const d = now - bt;
      if (Math.abs(d) < Math.abs(bestD)) bestD = d;
    }
    if (Math.abs(bestD) <= 0.22) {
      G.calTaps.push(bestD * 1000);
      $('calStat').textContent = G.calTaps.length + ' / 8 taps';
    }
  }

  function finishCalibration() {
    G.calibrating = false;
    $('btnCal').disabled = false;
    if (!G.calTaps || G.calTaps.length < 3) {
      $('calStat').textContent = 'pocos taps';
      return;
    }
    const sorted = G.calTaps.slice().sort((a, b) => a - b);
    const mid = sorted[Math.floor(sorted.length / 2)];
    const rounded = Math.max(-200, Math.min(200, Math.round(mid / 5) * 5));
    S.offset = rounded;
    G.engine.calibration = S.offset;
    saveSettings();
    syncSettingsUI();
    $('calStat').textContent = (rounded > 0 ? '+' : '') + rounded + ' ms';
    toast('Offset calibrado: ' + (rounded > 0 ? '+' : '') + rounded + ' ms');
  }

  const DIFF_ORDER = ['easy', 'normal', 'hard', 'expert'];

  function fmtDur(sec) {
    const s = Math.max(0, Math.round(sec || 0));
    const m = Math.floor(s / 60);
    const r = String(s % 60).padStart(2, '0');
    return m + ':' + r;
  }

  async function refreshLibrary(selectId) {
    const saved = NOC.Library ? await NOC.Library.listSongs() : [];
    G.tracks = [BUILTIN_TRACK].concat(saved);
    if (selectId) {
      const idx = G.tracks.findIndex((t) => t.id === selectId);
      if (idx >= 0) G.trackIdx = idx;
    }
    if (G.trackIdx >= G.tracks.length) G.trackIdx = 0;
    renderTrackShelf();
  }

  function currentTrack() {
    return G.tracks[G.trackIdx] || BUILTIN_TRACK;
  }

  function renderTrackShelf() {
    const tr = currentTrack();
    if ($('trackTag')) {
      $('trackTag').textContent = tr.builtin ? 'STAGE 01' : ('TRACK ' + String(G.trackIdx + 1).padStart(2, '0'));
    }
    if ($('trackTitle')) {
      $('trackTitle').textContent = 'JUGAR «' + tr.name.toUpperCase() + '»';
    }
    if ($('trackMeta')) {
      $('trackMeta').textContent = (tr.bpm || 124) + ' BPM · ' + fmtDur(tr.duration) + (tr.builtin ? ' · SYNTH' : ' · GUARDADA');
    }

    // tira de chips de canciones guardadas
    const strip = $('savedStrip');
    if (strip) {
      strip.innerHTML = '';
      G.tracks.forEach((item, idx) => {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'song-chip' + (idx === G.trackIdx ? ' on' : '');
        const rec = NOC.Library ? NOC.Library.getRecord(item.id, S.difficulty) : null;

        const nameSpan = document.createElement('span');
        nameSpan.textContent = item.name;
        chip.appendChild(nameSpan);

        if (rec && rec.rank) {
          const rk = document.createElement('span');
          rk.className = 'chip-rank';
          rk.textContent = rec.rank;
          chip.appendChild(rk);
        }

        if (!item.builtin) {
          const del = document.createElement('span');
          del.className = 'chip-del';
          del.title = 'Eliminar de la biblioteca';
          del.textContent = '✕';
          del.addEventListener('click', async (e) => {
            e.stopPropagation();
            if (NOC.Library) await NOC.Library.deleteSong(item.id);
            G.engine.sfx('back');
            toast('Canción eliminada: ' + item.name);
            await refreshLibrary();
          });
          chip.appendChild(del);
        }

        chip.addEventListener('click', () => {
          if (G.trackIdx === idx) {
            launchSelectedTrack();
          } else {
            G.trackIdx = idx;
            G.engine.sfx('step', 1);
            renderTrackShelf();
          }
        });
        strip.appendChild(chip);
      });
    }

    // récord de la canción seleccionada en la dificultad actual
    const diffLabel = (NOC.Chart.DIFFICULTIES[S.difficulty] || NOC.Chart.DIFFICULTIES.normal).label;
    const rec = NOC.Library ? NOC.Library.getRecord(tr.id, S.difficulty) : null;
    if ($('recDiffLbl')) $('recDiffLbl').textContent = diffLabel.toUpperCase();
    if ($('recRank')) $('recRank').textContent = rec ? rec.rank : '—';
    if ($('recScore')) $('recScore').textContent = rec ? fmtScore(rec.score) : '000 000';
    if ($('recAcc')) $('recAcc').textContent = rec ? (Number(rec.acc).toFixed(1) + '%') : '—';
    if ($('recCombo')) $('recCombo').textContent = rec ? String(rec.maxCombo) : '—';
  }

  async function launchSelectedTrack() {
    const tr = currentTrack();
    G.engine.sfx('confirm');
    if (tr.builtin) {
      if (G.videoUrl) { try { URL.revokeObjectURL(G.videoUrl); } catch (e) {} G.videoUrl = null; }
      try {
        setState('analyzing');
        $('loadingName').textContent = 'generando «Pulse 124»…';
        G.engine.ensure();
        if (G.engine.ctx.state === 'suspended') await G.engine.ctx.resume();
        await new Promise((r) => setTimeout(r, 40));
        const buf = NOC.TestTrack.make(G.engine.ctx, 32);
        startSong(buf, 'Pulse 124', BUILTIN_TRACK.id, null, false);
      } catch (err) {
        console.error(err);
        toast('No se pudo crear la pista de prueba.');
        setState('select');
      }
      return;
    }

    try {
      setState('analyzing');
      $('loadingName').textContent = tr.name;
      const saved = NOC.Library ? await NOC.Library.getSongData(tr.id) : null;
      if (!saved || !saved.blob) {
        toast('No se encontró el audio guardado.');
        setState('select');
        return;
      }
      if (G.videoUrl) { try { URL.revokeObjectURL(G.videoUrl); } catch (e) {} G.videoUrl = null; }
      const isVideo = saved.type === 'video';
      if (isVideo) {
        try {
          const mime = guessVideoMime(saved.name || tr.name);
          const blob = saved.blob instanceof Blob ? saved.blob : new Blob([saved.blob], { type: mime });
          G.videoUrl = URL.createObjectURL(blob);
        } catch (e) { G.videoUrl = null; console.error('video url fail', e); }
      }
      const copy = saved.blob.slice(0);
      const decoded = await G.engine.decode(copy);
      startSong(decoded, tr.name, tr.id, null, isVideo);
    } catch (err) {
      console.error(err);
      toast('No se pudo cargar la canción guardada.');
      if (G.videoUrl) { try { URL.revokeObjectURL(G.videoUrl); } catch (e) {} G.videoUrl = null; }
      setState('select');
    }
  }

  function initBarMeters() {
    document.querySelectorAll('.bar-ticks').forEach((wrap) => {
      if (wrap.children.length) return;
      for (let i = 0; i < 16; i++) wrap.appendChild(document.createElement('i'));
    });
  }

  function updateBarMeter(meterId, ratio) {
    const m = $(meterId);
    if (!m) return;
    const ticks = m.querySelectorAll('.bar-ticks i');
    const lit = Math.round(Math.max(0, Math.min(1, ratio)) * ticks.length);
    ticks.forEach((el, idx) => el.classList.toggle('on', idx < lit));
  }

  function focusArcadeRow(idx, silent) {
    const rows = Array.from(document.querySelectorAll('#arcadeList .a-row'));
    if (!rows.length) return;
    const next = ((idx % rows.length) + rows.length) % rows.length;
    if (!silent && G.menuIdx !== next && G.engine) {
      // G.engine.sfx('move');
    }
    G.menuIdx = next;
    rows.forEach((r, i) => r.classList.toggle('is-focus', i === G.menuIdx));
  }

  function stepArcadeRow(idx, dir) {
    const row = document.querySelector('#arcadeList .a-row[data-row="' + idx + '"]');
    if (!row) return false;
    const ctrl = row.dataset.ctrl;
    if (!ctrl) return false;

    if (ctrl === 'track') {
      if (G.tracks.length > 1) {
        G.trackIdx = ((G.trackIdx + dir) % G.tracks.length + G.tracks.length) % G.tracks.length;
      }
    } else if (ctrl === 'diff') {
      const cur = Math.max(0, DIFF_ORDER.indexOf(S.difficulty));
      S.difficulty = DIFF_ORDER[(cur + dir + DIFF_ORDER.length) % DIFF_ORDER.length];
    } else if (ctrl === 'speed') {
      S.speed = Math.round(Math.max(0.6, Math.min(1.8, S.speed + dir * 0.05)) * 100) / 100;
      applySpeed();
    } else if (ctrl === 'offset') {
      S.offset = Math.max(-200, Math.min(200, S.offset + dir * 5));
      G.engine.calibration = S.offset;
    } else if (ctrl === 'volume') {
      S.volume = Math.max(0, Math.min(1, Math.round((S.volume + dir * 0.05) * 20) / 20));
      G.engine.setVolume(S.volume);
    }
    saveSettings();
    syncSettingsUI();
    return true;
  }

  function triggerArcadeRow(idx) {
    if (idx === 0) launchSelectedTrack();
    else if (idx === 1) { G.engine.sfx('confirm'); $('file').click(); }
    else if (idx === 6) { G.engine.sfx('confirm'); $('settings').hidden = false; }
    else stepArcadeRow(idx, 1);
  }

  function syncSettingsUI() {
    initBarMeters();
    document.querySelectorAll('[data-diff]').forEach((b) => {
      b.classList.toggle('on', b.dataset.diff === S.difficulty);
    });
    $('speed').value = S.speed;
    $('speedVal').textContent = Number(S.speed).toFixed(2).replace(/0$/, '') + '×';
    updateBarMeter('speedMeter', (S.speed - 0.6) / (1.8 - 0.6));

    $('offset').value = S.offset;
    $('offsetVal').textContent = (S.offset > 0 ? '+' : '') + S.offset + ' ms';
    updateBarMeter('offsetMeter', (S.offset + 200) / 400);

    $('volume').value = Math.round(S.volume * 100);
    $('volumeVal').textContent = Math.round(S.volume * 100) + '%';
    updateBarMeter('volumeMeter', S.volume);

    if ($('bindSummary')) {
      $('bindSummary').innerHTML = S.keys.map(keyLabel).join(' · ') + ' / VFG<em>⚙</em>';
    }
    buildKeys();
    renderBinds();
    renderTrackShelf();
    if ($('videoBg')) $('videoBg').checked = S.videoBg !== false;
  }

  function applySpeed() {
    G.renderer.setSpeed(1.75 / Math.max(0.3, S.speed));
  }

  function bindSettings() {
    document.querySelectorAll('[data-diff]').forEach((b) => {
      b.addEventListener('click', () => {
        S.difficulty = b.dataset.diff;
        saveSettings();
        syncSettingsUI();
        if (G.chartBase) {
          buildNotes();
          if (G.state === 'play' || G.state === 'paused') beginPlay();
        }
      });
    });

    $('speed').addEventListener('input', (e) => {
      S.speed = parseFloat(e.target.value);
      applySpeed();
      saveSettings();
      syncSettingsUI();
    });

    $('offset').addEventListener('input', (e) => {
      S.offset = parseInt(e.target.value, 10);
      G.engine.calibration = S.offset;
      saveSettings();
      syncSettingsUI();
    });

    $('volume').addEventListener('input', (e) => {
      S.volume = parseInt(e.target.value, 10) / 100;
      G.engine.setVolume(S.volume);
      saveSettings();
      syncSettingsUI();
    });

    document.querySelectorAll('#arcadeList .a-row').forEach((row) => {
      const idx = parseInt(row.dataset.row, 10);
      row.addEventListener('mouseenter', () => { if (!isNaN(idx)) focusArcadeRow(idx); });
      row.querySelectorAll('.arr').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          stepArcadeRow(idx, parseInt(btn.dataset.step, 10) || 1);
        });
      });
    });

    document.querySelectorAll('[data-open-tab]').forEach((tab) => {
      tab.addEventListener('click', () => {
        document.querySelectorAll('[data-open-tab]').forEach((t) => t.classList.toggle('on', t === tab));
        const kind = tab.dataset.openTab;
        if (kind === 'play') {
          $('settings').hidden = true;
          focusArcadeRow(0);
        } else if (kind === 'controls') {
          $('settings').hidden = false;
        } else if (kind === 'audio') {
          $('settings').hidden = false;
          startCalibration();
        }
      });
    });

    const toggle = () => {
      const p = $('settings');
      p.hidden = !p.hidden;
    };
    $('btnSettings').addEventListener('click', toggle);
    $('btnSettingsPause').addEventListener('click', toggle);
    $('btnCloseSettings').addEventListener('click', () => { $('settings').hidden = true; });
    if ($('videoBg')) {
      $('videoBg').checked = S.videoBg !== false;
      $('videoBg').addEventListener('change', (e) => {
        S.videoBg = e.target.checked;
        saveSettings();
        if (G.renderer) G.renderer.setVideoMode(G.mediaType === 'video' && S.videoBg);
        const v = $('bgVideo');
        if (v && G.mediaType === 'video') {
          if (S.videoBg) { v.style.display = ''; } else { v.style.display = 'none'; }
        }
      });
    }
  }

  /* ---------------- carga de archivos ---------------- */

  function guessVideoMime(name) {
    const n = (name || '').toLowerCase();
    if (/\.webm$/.test(n)) return 'video/webm';
    if (/\.mov$/.test(n)) return 'video/quicktime';
    if (/\.mkv$/.test(n)) return 'video/x-matroska';
    if (/\.ogv$/.test(n)) return 'video/ogg';
    return 'video/mp4';
  }

  function isVideoFile(file) {
    if (!file) return false;
    if (file.type && file.type.toLowerCase().indexOf('video/') === 0) return true;
    return /\.(mp4|webm|mov|mkv|avi|m4v|m4p|ogv|3gp)$/i.test(file.name);
  }

  async function handleFile(file) {
    if (!file) return;
    const video = isVideoFile(file);
    if (!/^audio\//.test(file.type) && !/^video\//.test(file.type) && !/\.(mp3|wav|ogg|m4a|flac|aac|mp4|webm|mov|mkv|avi|m4v)$/i.test(file.name)) {
      toast('Ese archivo no parece audio ni video.');
      return;
    }
    try {
      const cleanName = file.name.replace(/\.[^.]+$/, '');
      setState('analyzing');
      $('loadingName').textContent = file.name;
      const buf = await file.arrayBuffer();
      const rawCopy = buf.slice(0);
      const songId = NOC.Library ? NOC.Library.computeSongId(cleanName, rawCopy) : ('song_' + Date.now());

      // liberar URL previa
      if (G.videoUrl) { try { URL.revokeObjectURL(G.videoUrl); } catch (e) {} G.videoUrl = null; }
      if (video) {
        try {
          const mime = guessVideoMime(file.name);
          const blob = new Blob([rawCopy], { type: file.type || mime });
          G.videoUrl = URL.createObjectURL(blob);
        } catch (e) { G.videoUrl = null; console.error('video url fail', e); }
      }

      const decoded = await G.engine.decode(buf);
      startSong(decoded, cleanName, songId, rawCopy, video);
    } catch (err) {
      console.error(err);
      toast(video ? 'No se pudo decodificar el audio del video.' : 'No se pudo decodificar el audio.');
      if (G.videoUrl) { try { URL.revokeObjectURL(G.videoUrl); } catch (e) {} G.videoUrl = null; }
      setState('select');
    }
  }

  function bindFiles() {
    const input = $('file');
    input.addEventListener('change', () => {
      if (input.files && input.files[0]) handleFile(input.files[0]);
      input.value = '';
    });

    if ($('btnLaunchTrack')) {
      $('btnLaunchTrack').addEventListener('click', (e) => {
        e.stopPropagation();
        launchSelectedTrack();
      });
    }
    if ($('btnPlayPill')) {
      $('btnPlayPill').addEventListener('click', (e) => {
        e.stopPropagation();
        launchSelectedTrack();
      });
    }

    let dragDepth = 0;
    window.addEventListener('dragenter', (e) => {
      if (!e.dataTransfer || !Array.from(e.dataTransfer.types || []).includes('Files')) return;
      dragDepth++;
      document.body.classList.add('dragging');
    });
    window.addEventListener('dragleave', () => {
      dragDepth = Math.max(0, dragDepth - 1);
      if (!dragDepth) document.body.classList.remove('dragging');
    });
    window.addEventListener('dragover', (e) => { e.preventDefault(); });
    window.addEventListener('drop', (e) => {
      e.preventDefault();
      dragDepth = 0;
      document.body.classList.remove('dragging');
      const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (f) handleFile(f);
    });
  }

  function bindTransport() {
    $('btnResume').addEventListener('click', resumeGame);
    $('btnRestart').addEventListener('click', restartGame);
    $('btnQuit').addEventListener('click', quitToMenu);
    $('btnAgain').addEventListener('click', () => { if (G.chartBase) beginPlay(); });
    $('btnMenu').addEventListener('click', quitToMenu);

    document.addEventListener('visibilitychange', () => {
      if (document.hidden && G.state === 'play') pauseGame();
    });
    window.addEventListener('blur', () => {
      if (G.state === 'play') pauseGame();
    });
    window.addEventListener('resize', () => G.renderer.resize());
  }

  function boot() {
    loadSettings();
    if (S.videoBg === undefined) S.videoBg = true;
    G.engine = new NOC.AudioEngine();
    G.renderer = new NOC.Renderer($('stage'));
    G.renderer.setSpeed(1.75 / Math.max(0.3, S.speed));

    bindSettings();
    bindFiles();
    bindTransport();
    syncSettingsUI();
    applySpeed();
    if (AUTOPLAY) $('mode').textContent = 'auto';
    renderHUD(true);
    refreshLibrary();
    setState('select');

    const unlockOnce = () => {
      G.engine.unlock();
    };
    window.addEventListener('pointerdown', unlockOnce, { passive: true });
    window.addEventListener('keydown', unlockOnce, { passive: true });

    document.addEventListener('keydown', onKeyDown);
    requestAnimationFrame(tick);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }

  NOC.Game = G;
})(window);
