# PERFORMANCE.md — budgets and implementation guidance

> Owner: Performance & Privacy engineer. Consumed by: Integration (`app.js`, owns the RAF/detect loop per `INTERFACES.md` §"Integration"). This is guidance, not code — Integration implements it; nothing here changes any frozen interface signature.

Context: Lexline is a static, no-build, vanilla-ES-modules app. The only heavy runtime cost is the **optional webcam tracking loop** (camera frame → MediaPipe `FaceLandmarker.detect()` → calibration → `LineEstimator` → `ReadingController` → `reader.setActiveLine`). The reader/layout/state modules are cheap by comparison but can still misbehave (layout thrash on every keystroke/resize) if not careful.

## 1. Target budgets (ordinary laptop — mid-range, no discrete GPU, e.g. a 2020-era MacBook Air / mid-tier Windows ultrabook)

| Metric | Budget | Notes |
|---|---|---|
| Cold start (page load → reader visible, webcam off) | < 500 ms | No network round-trips in this path (ADR-1/ADR-3); should be near-instant off cache. |
| Webcam enable → first tracked line move | < 3 s | Dominated by `faceMesh.load()` (CDN fetch + WASM init) + camera permission prompt + calibration. Show `"initializing"` status per `TrackingState` so the wait is legible, not silent. |
| Idle CPU, webcam off | ~0% (event-driven only) | No polling loops should exist when `mode !== "auto-webcam"` and `webcamEnabled === false`. |
| Idle CPU, webcam on, reader static (tab visible, user not scrolling) | < 5% average on one core | This is the number to protect via sampling rate (§2) — it is the main perf risk in the app. |
| Idle CPU, webcam on, tab hidden | ~0% (detection loop suspended, see §2.4) | |
| Gaze → window movement latency (motion-to-highlight) | < 250 ms end-to-end (detect tick → onMove) | Includes the deliberate smoothing in `LineEstimator`; this is a perceived-responsiveness budget, not a raw-detect-speed one. Don't chase lower latency by raising sample rate — chase it by keeping the pipeline non-blocking (§2.3). |
| Single `FaceLandmarker.detect()` call | 15–40 ms typical on CPU/WASM backend | This sets the practical ceiling on sample rate — see §2. |
| Memory, webcam session (post model load) | < 150 MB above baseline | Mostly the MediaPipe model + WASM heap; no accumulation over a session (no frame buffering — see PRIVACY.md §1). |

Measure against these on the actual dev machine before tuning further; they are starting targets, not guarantees for every laptop. Degrade (§4) rather than trying to hit these unconditionally on low-end hardware.

## 2. The webcam detect loop: do not run at max FPS

The camera can deliver frames at 30–60 Hz and `requestAnimationFrame` runs at display refresh (typically 60 Hz), but **`FaceLandmarker.detect()` must not be called on every camera frame or every RAF tick.** Running detection at display refresh rate is the single biggest perf risk in this app — it competes with rendering, drains battery, and buys no accuracy (reading-line changes happen on the order of seconds, not 16 ms).

### 2.1 Recommended sampling rate

**Run detection at 10–15 Hz** (i.e., once every ~65–100 ms), not on every animation frame.

- 10 Hz is enough to catch a line change within ~100 ms of it happening, well inside the 250 ms motion-to-highlight budget once smoothing is added.
- 15 Hz gives headroom if `LineEstimator`'s HMM benefits from slightly denser samples for drift correction; treat 10 Hz as the default and 15 Hz as the ceiling to try only if tracking feels laggy in manual testing.
- Do **not** go higher than 15 Hz as a default — it buys no benefit (reading is slow relative to detection) and directly costs CPU/battery, which is a real accessibility concern (this app should not be the reason a laptop's fan spins up during a reading session).

### 2.2 Throttling / frame-skipping strategy

Implement the loop as a **timer-gated RAF**, not a bare RAF loop calling `detect()` every tick:

```js
// Illustrative shape only — Integration decides the actual code.
const DETECT_INTERVAL_MS = 80; // ~12.5 Hz
let lastDetectTime = 0;

function frameTick(nowMs) {
  if (trackingActive && nowMs - lastDetectTime >= DETECT_INTERVAL_MS) {
    lastDetectTime = nowMs;
    scheduleDetect(nowMs); // see 2.3 — must not block this callback
  }
  rafHandle = requestAnimationFrame(frameTick);
}
```

- Gate on elapsed time, not frame count — frame count assumes a stable 60 Hz which isn't guaranteed (throttled background tabs, variable refresh displays, power-saving modes).
- `setInterval`/`setTimeout` at the target interval is an acceptable alternative to a gated RAF and is arguably simpler here, since the detect loop has no visual output of its own to synchronize to a paint (unlike the reader's own rendering, which should stay RAF-driven for smooth highlight movement). Either is fine; what matters is that the *rendering* path (reader highlight animation) is never coupled to the *detection* interval.

### 2.3 Keep detection off the render path

`reader.setActiveLine()` (DOM/visual work) and `faceMesh.detect()` (CPU-heavy inference) must not be forced into the same synchronous tick in a way that blocks paint:

- Call `detect()`, then feed its result through `estimator.update()` → `readingController.ingestEstimate()` → `onMove` (`reader.setActiveLine`) as a chain of fast, synchronous steps — this whole chain is fine to run together *because* it only runs at the throttled 10–15 Hz rate, not at 60 Hz. The important separation is temporal (throttled interval) not necessarily "different tick" — don't over-engineer this with Workers/`requestIdleCallback` unless real profiling shows `detect()` itself is dropping frames.
- If profiling on real hardware shows a single `detect()` call (15–40 ms, §1) is enough to cause visible jank (dropped reader-highlight animation frames) even at 10–15 Hz, the next lever is moving `detect()` calls to happen between RAF callbacks rather than inside one (e.g. via `setTimeout(fn, 0)` scheduling) so a slow inference doesn't extend a single frame's budget past ~16 ms. Do not reach for a Web Worker for this unless that still isn't enough — MediaPipe's WASM SIMD backend already parallelizes internally, and passing video frames to a worker adds its own copying/transfer cost.

### 2.4 Reduce cost when hidden or stably confident

- **Page Visibility API**: when `document.hidden` is true, stop the detect loop entirely (cancel the RAF/interval; do not just skip calling `detect()` while still ticking). Resume on `visibilitychange` → `!document.hidden`. Also stop the camera's video element from decoding frames if practical (pausing `<video>` playback) — no reason to decode camera frames for a tab the user isn't looking at, and it removes the accessibility/privacy-adjacent concern of a camera light staying meaningfully "active" for no purpose. Reflect this as `TrackingState: "paused"` in the status pill so it's not a silent behavior change.
- **Stable high confidence**: if `ReadingPositionEstimate.confidence` has been high and the resolved line hasn't changed for some seconds (e.g. 3–5 s of a reader dwelling on one line), it is reasonable to *back off* the detect interval further (e.g. from 12.5 Hz down to ~5 Hz) since nothing is changing. Snap back to the full rate immediately on any estimate whose confidence drops or whose line differs from the held one — err toward responsiveness on any sign of change, and only relax when confident nothing is happening. This is an optional refinement; the flat 10–15 Hz default in §2.1 is sufficient for v1 and should ship first.

## 3. Rendering: avoid layout thrash

`LineMap` (`src/reader/layout.js: computeLineMap`) is the expensive-to-compute artifact — it measures rendered visual lines via `Range`/`getBoundingClientRect` per wrapped line, which forces layout. Per `INTERFACES.md`, `reader.js` already recomputes it via `ResizeObserver` + font-load + `applyPrefs`. Guidance for Integration when wiring this:

- **Recompute `LineMap` only on real reflow triggers**: container resize, font-family/font-size/line-spacing/letter-spacing/text-width preference changes, font `FontFace` load completion, and initial document render. Do **not** recompute on every `store` notification, every webcam tick, or every `setActiveLine` call — `setActiveLine` moves the highlight/scroll position using the *existing* `LineMap`, it never triggers a re-measure.
- **Debounce the `ResizeObserver` callback.** A raw `ResizeObserver` firing on every intermediate pixel during a window-drag resize will call `computeLineMap` dozens of times in a second, each forcing layout. Debounce to roughly 100–150 ms after the last resize event fires before recomputing (a trailing debounce, not throttle — the user cares about the final size, not intermediate ones). Font-load and pref-change triggers don't need debouncing (they're discrete events, not a stream).
- **Batch reads before writes** inside `computeLineMap`: gather all the `getBoundingClientRect()`/`Range` measurements first, then apply any resulting DOM writes (highlight class changes, style updates) — interleaving read/write forces extra synchronous layout recalculation (classic layout thrash). If `reader.js` needs to update highlight styling in the same pass as measuring, do the measuring pass completely first.
- **Preference changes that don't affect layout** (e.g. `highlightOpacity`, `dimOpacity`, theme color) should update via a cheap CSS-variable/class change in `applyPrefs` **without** forcing a `LineMap` recompute — only geometry-affecting prefs (`fontFamily`, `fontSizePx`, `lineSpacing`, `letterSpacingEm`, `textWidthCh`) need a reflow. Integration should distinguish these when handling `onPrefsChange`, even though `applyPrefs` accepts the whole `Prefs` object at once (per `INTERFACES.md`) — the module can diff internally.
- **`setActiveLine`'s "smooth" scroll** (`{ smooth: true }`) should use CSS transform/`scrollIntoView({behavior:"smooth"})`-style animation, not per-frame JS-computed layout changes — let the browser's compositor handle the animation off the main thread where possible.

## 4. Graceful degradation ladder (under load)

When the system detects it's struggling (dropped frames, `detect()` calls taking meaningfully longer than the 15–40 ms budget, or overall main-thread jank observed via long-task-like symptoms), degrade in this order — each step is reversible if conditions improve:

1. **Drop detect sampling rate.** Step down from ~12.5 Hz toward 5 Hz (§2.4's "stable confidence" backoff, triggered here by load instead of by stability). Cheapest, least disruptive to the user — tracking still works, just updates less often.
2. **Pause auto-tracking, keep camera warm.** Move `TrackingState` to `"paused"` (already a defined state — reuse the same low-confidence-sustained pathway from ADR-5/`readingController.tick`), stop calling `detect()` on a timer, but leave the camera stream open so resuming is instant. Surface this calmly in the status pill per the "no alarming colors/flashing" rule.
3. **Drop to manual only.** Stop the camera entirely (`camera.stop()`), fully release the MediaPipe pipeline's per-frame work. The user keeps reading via keyboard/manual controls with zero tracking overhead. This is also exactly the existing designed fallback for "no camera" / "tracking unsure" per PROJECT_STATE.md's risk note — the same code path degradation-under-load should use, not a separate one.

Never skip straight to step 3 on a single slow frame — use a short trailing window (e.g. slowness sustained over ~1–2 s) before stepping down, and require a similar sustained recovery before stepping back up, to avoid flapping.

## 5. How to measure

Concrete, low-effort measurement points — no new tooling/dependencies needed (consistent with ADR-1's zero-dependency stance):

- **`performance.now()` timing points** — wrap these three spans during manual testing (temporary, removable instrumentation, not shipped permanently):
  - `t0 = performance.now()` at camera frame capture / just before `detect()` call → `t1` right after `detect()` returns → logs the actual per-call detect cost (compare against the 15–40 ms budget in §1).
  - `t0` at `detect()` result available → `t1` at `reader.setActiveLine` invoked → the "pipeline" latency (estimator + controller decision time; should be sub-millisecond — if not, something's wrong in `LineEstimator`/`readingController`, not a perf-tuning issue).
  - `t0` at webcam-enable click → `t1` at first successful `onMove` call → end-to-end "time to first tracked line," validates the < 3 s cold-start-of-tracking budget.
- **Chrome Task Manager** (`chrome://` menu → More Tools → Task Manager, or Shift+Esc): watch the tab's CPU % column with webcam on and the reader idle (validates the < 5% budget), then again while actively reading/scrolling. Also watch memory to confirm no growth over a multi-minute session (a leak would show as steadily climbing memory — there should be no frame buffering per PRIVACY.md, so memory should plateau after model load).
- **`chrome://tracing` or DevTools Performance panel**: record a 10–15 second session with webcam on, look for (a) long tasks over ~50 ms on the main thread coinciding with `detect()` calls, (b) `ResizeObserver`/layout recompute frequency during a window resize — confirm the debounce in §3 is actually collapsing rapid-fire events into one recompute, not just relying on it in theory.
- **What to record** when reporting a number: laptop model/CPU, browser + version, whether the reader had a short or long document loaded, webcam resolution actually negotiated (`getUserMedia` constraints request 640×480 per `camera.js` — confirm the browser honored it via `track.getSettings()`), and which of the budgets in §1 the number is being compared against. A number without those four things isn't reproducible or actionable for the next person tuning this.
