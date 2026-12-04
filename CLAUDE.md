# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Status

Working MVP. Vanilla ES-module browser app, no build step, no dependencies except MediaPipe (loaded lazily from CDN only when the webcam is enabled). Product direction: the **webcam-driven reading window is the primary feature** (default-on, calibrate-first), with manual control as the always-available graceful fallback. See [docs/PROJECT_STATE.md](docs/PROJECT_STATE.md) — it is the source of truth; read it before substantial work.

## Run & test

```bash
python3 -m http.server 8123     # or: npm start
```
Open http://localhost:8123 (localhost is required for webcam — it's a secure context; the LAN IP is not). Append `?debug=1` to show the tracking HUD.

```bash
npm test                        # node --test tests/*.test.js — 65 deterministic tests, no deps
```

> Note: the desktop Browser pane aggressively caches ES modules and may not pick up edits on reload. Verify webcam/UI changes in your own browser (or a fresh pane after a hard refresh); logic is covered by the Node tests regardless.

## Architecture

Static SPA. `index.html` provides the shell (root elements + hidden `<video>` + calibration overlay); [src/app.js](src/app.js) is the integration layer that wires everything. **Mandatory separation: tracking never touches the DOM** — it emits a `ReadingPositionEstimate {lineIndex, confidence, timestamp, source}`; the ReadingController decides whether the window moves. Frozen module contracts are in [docs/INTERFACES.md](docs/INTERFACES.md).

```
text/document ─► reader (render) ─► layout (visual LineMap, content coords) ─┐
                                                                              ▼
webcam ─► faceMesh ─► calibration ─► estimator ─► readingController ─► reader.setActiveLine
          (features)   (features→Y)  (ReadingPositionEstimate)  ▲
state store (single source of truth) ◄──── ui/controls + ui/keyboard ────────┘
```

Module ownership (do not cross without reading the owner's docs + INTERFACES.md):
- [src/reader/](src/reader/) — `reader.js` renders one `<p>` per paragraph; the active line is an absolutely-positioned highlight band, surrounding lines dimmed by scrim panels (no per-line wrappers, so text reflows). `layout.js` measures **visual** (wrapped) lines via Range rects → LineMap in scroll-stable content coordinates. `reader.css` holds all reader/controls/status styling.
- [src/ui/](src/ui/) — `controls.js` (settings panel + document input + "Preview tracking" demo button), `keyboard.js` (nav shortcuts; ignores text fields and doesn't hijack Space on focused buttons), `statusIndicator.js` (calm tracking pill), `debugHud.js` (live tracking internals, `?debug=1`).
- [src/tracking/](src/tracking/) — **pure, Node-importable, no DOM.** `estimator.js` = HMM over "which line" + online drift correction. `readingController.js` = the sole decision-maker (state machine off/initializing/calibrating/active/low_confidence/paused, jump-clamping, manual-always-wins). `simReader.js` = synthetic noisy-gaze generator for the demo + tests. `mathutil.js` = ridge regression.
- [src/webcam/](src/webcam/) — browser-only. `camera.js` (getUserMedia), `faceMesh.js` (MediaPipe FaceLandmarker → feature vector `[bias, vRatio, irisY, noseY, eyeCenterY]`), `calibration.js` (9-dot calibration → features→viewport-Y model).
- [src/state/](src/state/) — `store.js` (subscribe/notify), `preferences.js` (localStorage; DEFAULT_PREFS; opt-in calibration persistence).

## Tracking design (the crux)

Commodity webcam gaze error is ~1° ≈ 1–2 line heights (often 2–10×), so **exact-line pointing is physically impossible**; the value is coarse tracking + smoothing + never-guess-when-unsure, with manual override. Accuracy is won at the domain layer, not the sensor layer. Key learnings baked into the code (see conversation + tests/trackingPipeline.test.js):
- The estimator's transition prior **must be matched to the detect frame rate (~12.5 Hz) and reading pace** or it over-advances and chases noise. `app.js` `estimatorOpts()` computes it from `autoScrollWpm`.
- Drift correction uses the instantaneous gaze-vs-belief residual, which cannot tell slow calibration drift from the reader's real progress; `driftAlpha` must be **small (~0.006)** or it cancels reading progress and causes a self-reinforcing lag (regression-tested).
- Gaze predictions are full-window viewport Y; line centers are content coords — reconcile with `reader.clientYToContentY()` before feeding the estimator, or they diverge once the page scrolls.

## Coordinates & gotchas

Two coordinate spaces: **viewport** (calibration/gaze) and **content/scroll-stable** (LineMap). Always convert gaze→content before comparing to line centers. Recompute the LineMap on any reflow (resize/font/pref change) — geometry must never go stale.

## Archived

The original single-file accuracy experiment (the earlier `js/` prototype: `PASSAGE`, metronome ground-truth, `nearestLine` vs `HmmTracker` comparison) now lives in `experiments/measurement/`. It is not part of the app.
