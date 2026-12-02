# Mou-Siki

Arcade rhythm game: upload **any song**, it auto-charts itself with a real DSP
pipeline (STFT, spectral flux, beat tracking, structural segmentation) and
you play it on 4 lanes. Works entirely in the browser — no install, no server.

## Play

**Live:** https://leroyazo.github.io/mou-siki/

Or run locally:

```bash
git clone https://github.com/LeroyAzo/mou-siki.git
cd mou-siki
# just open index.html in any modern browser (Chrome/Edge/Firefox)
```

No build step. No dependencies. Pure HTML/CSS/JS + Web Audio + Canvas.

## Controls

| Action | Keyboard | Victrix VFG Pro |
|---|---|---|
| Lanes 1–4 | `A` `S` `D` `F` (rebindable) | Buttons 1–4 (rebindable) |
| Navigate menu | `↑` / `↓` | D-Pad up/down |
| Adjust values | `◀` / `▶` | D-Pad left/right |
| Confirm / play | `Enter` / `Space` | Button A |
| Controls & calibration | `C` | Button Y |
| Pause | `Esc` / `P` | Start |

## Features

- **Auto-charting DSP**: STFT (Hann 1024, hop 512) → multiband spectral flux
  (sub/low/mid/high) + 12-bin chroma → autocorrelation tempo + dynamic-programming
  beat tracking (Ellis) → structural segmentation → musical lane assignment with
  motif memory and ergonomic anti-jack constraints.
- **4 difficulties** (Fácil / Normal / Difícil / Extremo) generated deterministically
  from the file hash — same song always yields the same chart.
- **Judgment windows**: Perfect ±45 ms, Great ±90 ms, Good ±135 ms.
- **Combo ×1–×8**, score, life bar, accuracy, results screen with S/A/B/C/D rank.
- **Persistent library**: uploaded songs are stored in IndexedDB (audio + video)
  and survive reloads; per-song, per-difficulty best records.
- **Victrix VFG Pro support** via the Gamepad API, full rebinding for keyboard
  and controller, plus an interactive latency calibrator (8 taps at 120 BPM).
- **Video backgrounds**: upload an MP4/WebM and the clip plays behind the highway.
- **Robotic Lo-Fi** generative menu soundtrack + SFX.
- Responsive (desktop + mobile), `prefers-reduced-motion` respected.

## Browser support

Chrome / Edge / Firefox (recent). Web Audio + Canvas 2D + IndexedDB + Gamepad API.

## License

MIT
