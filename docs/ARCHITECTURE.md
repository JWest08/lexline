# ARCHITECTURE.md — Lexline

> Describes the architecture already frozen in `PROJECT_STATE.md` and `INTERFACES.md`. This doc does not introduce new contracts; if something here conflicts with `INTERFACES.md`, `INTERFACES.md` wins.

## 1. Guiding constraint

The reading window is the product; the eye tracker is an optional assist. Consequence for architecture: the reader must be **fully functional with `/src/tracking/*` and `/src/webcam/*` deleted**. Every dependency arrow between "core reading" and "tracking" points one way — tracking → controller → reader — never the reverse, and tracking code never imports or touches the DOM.

## 2. Component map

```
┌─────────────────────────────────────────────────────────────────────┐
│ index.html                                                          │
│  root elements: reader-root, controls-root, status-root,            │
│  hidden <video>, calibration overlay                                │
└───────────────────────────────┬─────────────────────────────────────┘
                                 │ owns + wires
                                 ▼
┌─────────────────────────────────────────────────────────────────────┐
│ app.js  (Integration — the only module allowed to know everyone)    │
└───┬────────┬───────────┬────────────┬────────────┬──────────────────┘
    │        │           │            │            │
    ▼        ▼           ▼            ▼            ▼
 state/   text/       reader/       ui/         tracking/  ◄─ webcam/
 store    document    reader        controls    estimator     camera
 prefs    sample      layout        keyboard    readingCtrl    faceMesh
                                    statusIndic                calibration
```

Column legend — who may use browser globals directly:

| Directory | Node-importable (pure) | Browser APIs allowed | Touches DOM |
|---|---|---|---|
| `src/state/` | yes | (localStorage only, guarded) | no |
| `src/text/` | yes | no | no |
| `src/tracking/` | yes | no | **no — hard rule** |
| `src/reader/` | no | yes | yes (inside `rootEl`) |
| `src/ui/` | no | yes | yes (inside `rootEl`) |
| `src/webcam/` | no | yes (camera, CDN fetch) | video/canvas only, no reader DOM |
| `src/app.js` | no | yes | owns `index.html`, wires others |

No module reaches into the global DOM by id. Every module receives the elements/objects it needs as constructor/factory arguments (`INTERFACES.md` golden rule). This is what makes `state/`, `text/`, and `tracking/` unit-testable in plain Node with zero DOM shims.

## 3. Data flow

```
                         ┌─────────────────────────┐
                         │        store.js         │◄──────────────┐
                         │ {document, activeLine,  │                │
                         │  lineCount, mode, prefs,│                │
                         │  tracking, camera,      │                │
                         │  calibration}           │                │
                         └───────────┬─────────────┘                │
              subscribe(state)       │      action calls            │
        ┌────────────────────────────┼─────────────────────────┐    │
        ▼                            ▼                          ▼    │
┌───────────────┐          ┌──────────────────┐        ┌───────────────┐
│ ui/controls.js │          │  reader.js        │        │ statusIndic.  │
│ ui/keyboard.js │─events──►│  applyPrefs()     │        │ (read-only)   │
└───────────────┘  onMove   │  render()         │        └───────────────┘
                    delta/  │  setActiveLine()  │
                    jump    └─────────┬─────────┘
                                      │ onReflow(LineMap)
                                      ▼
                            app.js recomputes tracking geometry
                                      │
                                      ▼
   webcam.js ─frames─► faceMesh.detect() ─features─► calibration.predict()
                                                          │ rawY (px)
                                                          ▼
                                          estimator.js: LineEstimator.update(rawY, t)
                                                          │ ReadingPositionEstimate
                                                          │ {lineIndex, confidence,
                                                          │  timestamp, source:"webcam"}
                                                          ▼
                                          readingController.ingestEstimate(estimate)
                                          (state machine + jump clamp + confidence hold)
                                                          │ onMove(lineIndex,{smooth})
                                                          ▼
                                          reader.setActiveLine(lineIndex, {smooth})
                                                          │
                                                          └─► store.setActiveLine(idx,"auto")
                                                              store.setTracking({state,confidence})
```

Two independent input paths converge on the same actuator (`reader.setActiveLine`), never on each other:

1. **Manual path** (always live): `ui/keyboard.js` / `ui/controls.js` → `readingController.manualMove/manualJump` → `onMove` → `reader.setActiveLine`. Manual is authoritative and wins immediately over any in-flight auto decision (`INTERFACES.md` behavior contract).
2. **Auto/webcam path** (only when `mode === "auto-webcam"` and camera available): `webcam/*` → `tracking/estimator.js` → `tracking/readingController.js` → same `onMove`.

`store.js` is the single source of truth for UI-visible state (`activeLine`, `tracking.state`, `camera`, `calibration`, `prefs`). Neither the estimator nor the controller renders anything; they call back into `app.js`-supplied callbacks (`onMove`, `onAnchor`, `onStatus`/`store.setTracking`).

## 4. The mandatory separation (tracking vs. control vs. DOM)

```
 tracking (pure math)          decision (policy)              effect (DOM)
┌─────────────────┐   estimate  ┌──────────────────┐  onMove  ┌───────────┐
│ LineEstimator    │────────────►│ ReadingController│─────────►│ reader.js │
│ .update(y,t)     │  {lineIdx,  │ .ingestEstimate  │ (idx,    │ .setActive│
│                  │   conf,     │ .manualMove      │  {smooth})│ Line()   │
│ no DOM, no fetch,│   ts,       │ .tick(now)       │          │           │
│ no store import  │   source}   │                  │          │ DOM only │
└─────────────────┘             │ owns state machine,│          └───────────┘
                                 │ jump clamp, grace  │
                                 │ period; writes to  │
                                 │ store.tracking      │
                                 └──────────────────┘
```

- `estimator.js` never imports `store.js`, never sees `Prefs`, never sees a `LineMap` reference — only the flat array of line-center y-coordinates it was configured with (`setLineCenters`). It is a pure function of `(rawY, timestamp) -> ReadingPositionEstimate`.
- `readingController.js` is the only place that knows about `TrackingState` transitions, `store`, and thresholds. It consumes `ReadingPositionEstimate` values and manual events uniformly; it does not know about MediaPipe, video, or pixels-on-screen beyond the `lineIndex` it is handed.
- `reader.js` is the only place that mutates the DOM for reading content. It never imports anything from `src/tracking/` or `src/webcam/`. It exposes `setActiveLine(index, {smooth})` as its only externally-driven mutation entrypoint (besides `render`/`applyPrefs`), so both manual and auto paths are indistinguishable to it.

This gives three independently testable layers: **pure math** (Node unit tests), **policy/state machine** (Node unit tests, store mocked), **rendering** (browser/manual only, no tracking logic to assert).

## 5. Tracking pipeline detail

```
webcam frame ──► camera.js            (getUserMedia → <video> element; no processing)
      │
      ▼
   faceMesh.js .detect(videoEl, ts)   (MediaPipe FaceLandmarker, lazy-loaded from CDN
      │                                on first webcam enable; returns a feature vector
      │                                or null if no face — never throws on "no face")
      ▼
   calibration.js Calibrator.predict(features)   (ridge-regression: feature vector → rawY
      │                                            in viewport px; fit once during
      │                                            runCalibration() dot sequence)
      ▼
   estimator.js LineEstimator.update(rawY, ts)   (HMM over line indices + online drift
      │                                            correction; see TECHNICAL_DECISIONS.md
      │                                            for why HMM+drift over raw gaze)
      ▼
   ReadingPositionEstimate {lineIndex, confidence, timestamp, source:"webcam"}
      │
      ▼
   readingController.ingestEstimate(estimate)    (clamp big jumps, hold on low
      │                                            confidence, promote to "paused" on
      │                                            sustained low confidence, state
      │                                            machine below)
      ▼
   onMove(lineIndex, {smooth}) ──► reader.setActiveLine
```

Feature vector, ridge weights, and MediaPipe landmark indices are internal to `webcam/` and `tracking/mathutil.js` — not part of the frozen cross-module contract, so they can be tuned without touching `INTERFACES.md`.

`app.js` owns the requestAnimationFrame loop that pulls frames and calls `faceMesh.detect` — `tracking/` and `webcam/` modules are both passive; nothing in them schedules its own loop, which keeps them synchronously testable (see §7).

## 6. State machine — `TrackingState`

```
        setEnabled(true)              face detected,
     ┌────────────► initializing ────► rawY within  ────► calibrating (if no
     │  off                            calib range?        stored calibration
     │                                      │ no calib      or user requests
     │                                      │ needed        recalibration)
     │                                      ▼                     │
     │                                   active ◄──────────────────┘ calibration
     │                              (confidence >= thr)              .fit() done
     │                                 │         ▲
     │                                 │ conf<thr │ conf>=thr again
     │                                 ▼         │
     │                            low_confidence ─┘
     │                                 │ sustained low (tick() timeout)
     │                                 ▼
     │                              paused
     │                                 │ manualMove/manualJump (any state)
     └─────────────────────────────────┘  or setEnabled(false)/mode change
                                          → back to "off" or "active" per
                                            manual-override grace period
```

| State | Meaning | Who can enter it | Reader behavior |
|---|---|---|---|
| `off` | webcam mode not selected | `setMode`/`setEnabled(false)` | manual only, no status pill shown as active |
| `initializing` | camera/model starting up | `setEnabled(true)` | manual works; window doesn't move from tracking yet |
| `calibrating` | dot-sequence collecting samples | no stored calibration, or user-initiated | manual works; overlay owns the screen |
| `active` | confidence at/above threshold | estimator confidence high | window follows estimates, smoothly, jump-clamped |
| `low_confidence` | confidence dipped | estimator confidence low | window **holds current line** — never guesses |
| `paused` | low confidence sustained past timeout (`tick(now)`) | controller's own timeout | window frozen; status pill says so; user must resume manually or confidence must recover |

Manual input (`manualMove`, `manualJump`) is legal from every state, is applied immediately, and starts a short "grace period" during which incoming auto estimates are ignored so the user's correction isn't immediately overwritten (`INTERFACES.md`: "manual input ALWAYS overrides immediately and wins").

## 7. Reflow handling

```
window resize / font load / applyPrefs(prefs) change
                │
                ▼
        reader's ResizeObserver / font-load listener fires
                │
                ▼
        layout.computeLineMap(containerEl) ─► new LineMap
                │
                ├──► reader fires onReflow(LineMap)      (to app.js)
                │
                ▼
        app.js: estimator.setLineCenters(LineMap.map(l => l.center))
                store.setLineCount(LineMap.length)
                (activeLine index may now point at reflowed content;
                 reader re-applies setActiveLine using the *index*,
                 which is stable across reflow — text doesn't reparagraph,
                 only visual line boundaries shift)
```

Reflow never touches `tracking/`'s internal belief state beyond updating line centers — `LineEstimator.setLineCenters` is called, not `reset()`, so an in-progress HMM belief over "which line" survives a font-size change gracefully (index-based belief, not pixel-based).

## 8. Reader with vs. without webcam

```
Without webcam (always available):              With webcam (opt-in, additive):
┌─────────────────────────────┐                  all of the left column, PLUS:
│ text/document.js  → Document │                 ┌─────────────────────────────┐
│ reader.js         → renders  │                 │ webcam/camera.js             │
│ ui/controls.js    → prefs UI │                 │ webcam/faceMesh.js (CDN load)│
│ ui/keyboard.js    → nav      │                 │ webcam/calibration.js        │
│ state/store+prefs → persists │                 │ tracking/estimator.js        │
│ mode = "manual" or           │                 │ tracking/readingController.js│
│        "auto-scroll" (timer, │                 │ mode = "auto-webcam"         │
│        no camera needed)     │                 │ ui/statusIndicator.js active │
└─────────────────────────────┘                  └─────────────────────────────┘
```

- Core reader has zero network dependencies and works fully offline with `mode: "manual"` (keyboard/click to move the line) or `mode: "auto-scroll"` (timer-driven, `autoScrollWpm`, still no camera).
- Turning on webcam mode is strictly additive: it lazy-loads MediaPipe from CDN, starts the camera, and begins feeding `ReadingPositionEstimate`s into a controller that was already there. If the camera fails or permission is denied, `store.setCamera({available:false, error})` fires and the app falls back to `mode: "manual"` — this fallback is a **product requirement**, not just an implementation detail: the reading window must never become unusable because tracking failed.
- Deleting `src/tracking/` and `src/webcam/` entirely (and the webcam toggle in `ui/controls.js`) leaves a fully working manual reader — this is the acceptance test for the mandatory separation in §4.

## 9. Testing strategy

| Layer | How | Where |
|---|---|---|
| `src/text/*` | pure unit tests (parseText/parseHtml on fixed strings) | Node, no DOM |
| `src/state/*` | pure unit tests (store actions/subscribe, preferences load/save with a fake localStorage) | Node, no DOM |
| `src/tracking/mathutil.js` | pure unit tests (`ridgeFit`, `dot` against known-solution linear systems) | Node |
| `src/tracking/estimator.js` | pure unit tests: feed synthetic `(rawY, timestamp)` sequences, assert resulting `ReadingPositionEstimate` sequence (line index converges, confidence behaves, drift correction bounds error) | Node |
| `src/tracking/readingController.js` | pure unit tests with a mock `store`/`onMove`/`onAnchor`: assert state machine transitions (`off→initializing→active→low_confidence→paused`), jump clamping, manual-override-wins semantics, `tick()` timeout | Node |
| webcam pipeline end-to-end (camera→faceMesh→calibration→estimator) | **replay fixture**: a recorded sequence of feature vectors + ground-truth line indices under `tests/fixtures/`, fed through `calibration.predict` → `estimator.update` without a live camera; asserts accuracy/latency bounds | Node — no real webcam ever needed, including in CI |
| `src/reader/*`, `src/ui/*` | manual/exploratory in-browser verification (rendering, visuals, ResizeObserver reflow); not unit-tested in Node since they require DOM | browser (`python3 -m http.server 8123`) |
| `src/webcam/camera.js`, `faceMesh.js` live capture | manual verification only (cannot be exercised in CI) | browser, real device |

The replay fixture is what makes tracking regressions catchable without a camera: because `estimator.js` and `readingController.js` are pure and Node-importable by contract (`INTERFACES.md` header), any recorded `(features, targetLineIndex)` trace can be replayed deterministically in CI on every change to tracking math, without touching MediaPipe or `getUserMedia`.

## 10. Why this shape (pointers)

Rationale for the technology and pattern choices summarized above (no framework, MediaPipe choice, HMM+drift vs. raw gaze, local-first, confidence-hold policy, localStorage, vanilla-module testability) is recorded as ADRs in `TECHNICAL_DECISIONS.md`. This document describes *what* the architecture is; that one explains *why*.
