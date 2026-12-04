# QA_REPORT.md — Agent 7 (QA & Accessibility)

> Adversarial testing + deterministic tests for Lexline's MVP. Scope per the
> brief: own `/tests/*`, write pure-module unit/integration tests + a replay
> fixture, then reason about (and where feasible, verify) failure modes a
> real reader/webcam session would hit. I did not modify product code outside
> `/tests` and `package.json`'s test script (see "Environment note" below);
> every other finding below is reported, not fixed, per my scope.

## 1. Test suite summary

```
$ node --test tests/*.test.js
...
ℹ tests 61
ℹ suites 0
ℹ pass 61
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms ~100
```

61/61 passing, deterministic (re-ran 3x back to back with identical results,
no timers/RNG/wall-clock in any test — every timestamp is an explicit,
hand-picked number).

### Environment note: `node --test tests/` (as literally specified) fails on this machine's Node — not a Lexline bug

The brief and `package.json` both say to run `node --test tests/`. On this
box (`node v24.16.0`), passing a **bare directory** as a positional argument
to `--test` is broken: it always reports exactly 1 test, `MODULE_NOT_FOUND:
Cannot find module '.../tests'`, regardless of what's inside. I isolated this
in a throwaway directory with a single trivial test file and no relation to
this project — same failure, for any directory name (`tests/`, `test/`,
arbitrary names, with or without a trailing slash, with or without
`package.json`'s `"type":"module"`). `node --test` with **no path** (bare,
relies on Node's own default recursive discovery) and `node --test
tests/*.test.js` (explicit glob) both work correctly and find/run every file.
This is a Node-version quirk/regression, not something in Lexline's code.

**What I changed to work around it:** `package.json`'s `test` script now
reads `"node --test tests/*.test.js"` instead of `"node --test tests/"` — one
line, test-runner invocation only, verified working. If the grading/CI Node
version doesn't have this quirk, both forms behave identically. If you must
literally run `node --test tests/`, run `node --test` (no argument) instead;
it auto-discovers this project's `tests/` directory the standard way and
also passes 61/61.

## 2. What I verified green (deterministic, `/tests`)

| File | Covers |
|---|---|
| `tests/mathutil.test.js` | `ridgeFit` recovers a known noise-free linear mapping within 1e-3; heavier `lambda` shrinks weight norm; `dot()` inner product |
| `tests/estimator.test.js` | `nearestLine` baseline; confidence always in `[0,1]` over 60 updates; a rising `rawY` sweep advances `lineIndex` start-to-end with only small (≤2-line) single-step moves and ≤2 backtracks; empty-estimator safety; `setLineCenters` reset-on-length-change vs. preserve-on-same-length; `reset()`/`reset(anchor)` clamping and belief concentration; online drift correction moves toward a real observed residual |
| `tests/readingController.test.js` | low-confidence holds position + sets `low_confidence`; sustained low + `tick()` → `paused` (including via `tick()` alone, no further estimates); manual move wins immediately even while paused, and re-anchors the estimator; manual grace period ignores estimates until it elapses (boundary-tested at `manualGraceMs - 1` and `+ 10`); jump clamping at `maxJump` (normal) and `maxJumpConfident` (very-high confidence), including an out-of-range target; `recoverFrames` consecutive-high requirement (and that the counter resets on a broken streak); estimates ignored while disabled/not in `auto-webcam`; `manualJump` for all four kinds with clamping; `onAnchor` call; null/undefined estimate safety |
| `tests/store.test.js` | `subscribe`/`unsubscribe` semantics, listener called with `(state, prevState)`, multiple independent subscribers, every action method's shallow-merge (top-level and nested), immutability of prior snapshots |
| `tests/preferences.test.js` | `loadPrefs()` defaults with no `localStorage` (confirmed absent in this Node); every function is a no-op/never-throws without storage; malformed JSON, non-object JSON, and a `localStorage` that throws on every call are all absorbed; round-trip save/load for both prefs and calibration |
| `tests/text/document.test.js` (`tests/document.test.js`) | `parseText` paragraph splitting + whitespace collapsing + CRLF/CR handling; `parseHtml` block-tag→paragraph mapping, entity decoding (including unknown entities left alone), script/style stripping, single-`<br>` vs. double-`<br>`, malformed/unclosed tags; `parseFile` extension dispatch, title-from-filename, clear rejection of unknown extensions and non-File input; empty input never throws for any of the three |
| `tests/replay.test.js` + `tests/fixtures/replay-session.json` | The no-camera tracking replay: a clean 10-line reading sweep, a single noisy spike frame, and a ~1.6s face-loss gap, fed through the **real** `LineEstimator` + `createReadingController` (no mocks besides a fake store). Asserts confidence always valid, no single frame (including the spike) moves the window by more than `maxJump`, the gap escalates to `paused`, and a resumed clean signal recovers to `active` |
| `tests/knownIssues.test.js` | Characterization test pinning the current (buggy) behavior of Finding #1 below, so a future fix shows up as an intentional, reviewed change here rather than a silent regression |

`tests/helpers/fakeStore.js` is a shared minimal fake of `store.js`'s
`getState`/`setActiveLine`/`setTracking` contract (plus history capture),
used by the controller and replay tests — not itself a test file.

Per `docs/ARCHITECTURE.md` §9, `src/reader/*` and `src/ui/*` are DOM-dependent
and explicitly out of the Node unit-test layer; I exercised them manually in
a real browser instead (§4 below) rather than adding DOM shims.

## 3. Findings (adversarial pass)

### Finding #1 — Blocker: manual navigation before webcam starts permanently disables auto-webcam tracking for the rest of the session

**Module:** `src/tracking/readingController.js` (owned by Tracking + State — not fixed, out of QA's scope; characterized in `tests/knownIssues.test.js`).

**Root cause:** `createReadingController` seeds its internal clock with
`let lastNow = Date.now()` (wall-clock epoch ms, ~1.7×10¹²) at construction.
Every timestamp the running app ever supplies afterwards comes from
`performance.now()` via `app.js`'s `detectTick()` (elapsed ms since
navigation — starts near 0). `authoritativeMove()` (the function behind
`manualMove`/`manualJump`/`setActiveFromManual`) sets
`manualGraceUntil = touchClock() + manualGraceMs`, calling `touchClock()`
with **no argument** — which returns the current `lastNow` unchanged. If a
manual move happens before `tick()`/`ingestEstimate()` has ever run with a
real (small, `performance.now()`-scale) timestamp — which is the common case,
since `tick()`/`ingestEstimate()` only start once the webcam detect loop is
running, while manual keyboard/click navigation works from the moment the
page loads, in `manual` mode, by design — `manualGraceUntil` is stamped at
roughly "now (epoch) + 1200ms". Every subsequent webcam estimate's small
`performance.now()`-scale timestamp will then satisfy `now < manualGraceUntil`
essentially forever (a `performance.now()` timestamp would need to exceed
~54,000 years to catch up), so `ingestEstimate()` silently no-ops for the
rest of the session — the window never moves in `auto-webcam` mode again,
with no error surfaced anywhere in the UI.

**Reproduction:** press any arrow key (or click a line, or press
Home/End/PageUp/PageDown) while still in `manual` mode — the default mode on
load — then enable webcam mode and calibrate. Confirmed with a standalone
Node repro (no DOM): a single `manualMove(1)` followed by 50 confident,
on-target estimates over ~4 simulated seconds never moves the line again.
This is also pinned down as a green (not failing) characterization test —
`tests/knownIssues.test.js` — that documents the current behavior with
comments explaining why it isn't in the main suite as a hard failure.

**Expected:** manual moves should only suppress *upcoming* estimates for
`manualGraceMs` (1200ms) of real elapsed time, then resume normal tracking.

**Actual:** the grace period is computed against the wrong clock domain and
effectively becomes infinite for the first manual move of a session, or any
manual move made before the controller has ever seen a real timestamp.

**Severity:** Blocker. This silently disables the product's headline
feature (webcam-assisted tracking) in what is likely the majority of real
sessions (any user who navigates manually — which is expected/encouraged —
before turning on webcam mode), with zero user-visible error; the status
pill will still say "Tracking" / show a confidence bucket, because
`store.tracking` state does get updated correctly elsewhere — only `onMove`
silently stops firing.

**Proposed fix (for Tracking + State to pick up):** give `authoritativeMove`
its own timestamp source consistent with the rest of the module — either
pass `Date.now()` explicitly every time (matching the constructor's initial
domain) instead of relying on `touchClock()`'s "leave it alone" fallback, or
switch the constructor's initial `lastNow` to `0` (or the first tick's
timestamp) so the domains never mix. The simplest one-line fix is probably
`manualGraceUntil = touchClock(typeof performance !== "undefined" ?
performance.now() : Date.now()) + T.manualGraceMs;` so `manualMove` always
touches the clock with a timestamp from the same source `tick()`/estimates
use.

### Finding #2 — Major (worsens to Blocker on any document that scrolls): webcam gaze coordinates and reading-line coordinates are in two different, unreconciled reference frames

**Modules:** `src/webcam/calibration.js` (Webcam/Gaze) + `src/app.js`
(Integration) — the mismatch is at the boundary between them; not fixed,
out of QA's scope.

**Root cause:** `runCalibration()`'s dot sequence places calibration targets
at `py = fy * window.innerHeight` — a **viewport-fixed** pixel Y (the dot
overlay is `position: fixed; inset: 0`), so the fitted `Calibrator.predict()`
naturally outputs values in **viewport-pixel** space (also explicitly stated
as "rawY in viewport px" in `docs/ARCHITECTURE.md` §5). But
`estimator.setLineCenters()` is fed `lineMap.map(l => l.center)` in
`app.js`'s `onReflow`, and `layout.js`'s `computeLineMap()` deliberately
returns **content coordinates** — position relative to the reader's own
scrollable content, stable across scrolling by design (`top = box.top -
containerRect.top + scrollTop`, per `layout.js`'s own header comment). These
two numbers are only equal when `scrollTop === containerRect.top` (i.e. the
very first screenful, with the reader container starting at viewport Y 0 —
not the case here, since `index.html`'s layout puts a header above
`#reader-root`). As soon as the reader auto-scrolls to keep the active line
centered (which it does on every `setActiveLine`, per `reader.js`'s
`scrollToLine`), the gap between "viewport Y the eye is physically looking
at" and "content-coordinate Y of that same line" grows by roughly one line
height per line advanced, unboundedly, for the rest of a long document —
while a webcam-predicted `rawY` is physically incapable of exceeding
`window.innerHeight`-ish values (the eye can only look at the screen).
`LineEstimator`'s online drift correction (`driftAlpha`, default 0.02/frame,
~4s time constant) is the only thing standing between this and total
divergence; it can plausibly keep pace with typical reading speed (roughly
one line-height of required correction per 1-3s), but has no way to "catch
up" a backlog after any gap in confident tracking (a `low_confidence`/
`paused` episode, a blink, a look-away) without briefly mis-tracking by
however many lines accumulated during the gap. I could not verify the exact
real-world magnitude without a live webcam + long document + a real reading
session (out of reach for a Node-only agent), but the coordinate-space
mismatch itself is unambiguous from the code, and it exactly matches
`PROJECT_STATE.md`'s already-listed risk ("vertical drift accumulates") —
this finding proposes a likely *root cause* for that known symptom, worth a
deliberate look rather than continuing to treat it as an inherent webcam
noise floor.

**Reproduction (code-level; not exercisable without a live camera):** open
`src/app.js`'s `onReflow` callback (`estimator.setLineCenters(centers...)`)
next to `layout.js`'s `computeLineMap` header comment and
`calibration.js`'s `runCalibration` dot-placement line — the two coordinate
systems are never reconciled anywhere in between.

**Expected:** a calibrated gaze estimate and the line centers it's compared
against should be in the same coordinate frame regardless of scroll
position or document length.

**Severity:** Major for any document longer than one screen (which is most
real reading material); effectively cosmetic for a document that never
scrolls, since the constant offset in that case is small and within what
the drift EMA already absorbs.

**Proposed fix (for Integration/Webcam-Gaze to pick up):** convert
`LineMap` centers to current viewport-relative coordinates before handing
them to `estimator.setLineCenters()` — e.g. `content - (scrollTop -
containerRect.top)` — and refresh that conversion on every scroll (not only
on structural reflow), since `onReflow` today only fires on
resize/font-load/`applyPrefs`, never on `scrollToLine`'s own scrolling.

### Finding #3 — Major (accessibility): the global Space-bar shortcut hijacks Space on every focused button/summary element

**Module:** `src/ui/keyboard.js` (Reading Interface) — not fixed, out of
QA's scope (DOM-dependent, outside `/tests`'s pure-module remit); verified
live in a real browser (Chrome via the built-in preview), not just by
reading the code.

**Root cause:** `MOVE_NEXT_KEYS` includes `" "` (Space) globally, and
`isTextEntryFocused()` only exempts `textarea`/`input`/`select`/
`[contenteditable]` from interception — it does not exempt `<button>` or
`<summary>`. Space is the standard, deeply-ingrained way to activate a
focused button (and toggle a focused `<details>/<summary>`) for keyboard and
switch-access users.

**Live reproduction (in a real browser, `python3 -m http.server 8123`):**
focus the "Reset to defaults" button (`#lx-reset-btn`) and press Space.
Confirmed via a dispatched `KeyboardEvent`: the event's default was
prevented (`defaultPrevented: true`) and the reading window advanced one
line (`translateY(66px)` → `translateY(130px)`) — the button's reset action
never fired. Repeated against the "Reading settings" `<summary>` toggle:
Space no longer opens/closes the panel (`details.open` unchanged) either.
Enter still activates both (not intercepted by `keyboard.js`), so there is a
workaround, but it violates a fundamental, OS-level keyboard convention.

**Expected:** Space should only move the reading line when no other
interactive control is focused (or "focus is on the document/body"); a
focused button/summary/link should keep its native Space behavior.

**Actual:** every `<button>` (Load pasted text, Calibrate webcam, Reset to
defaults) and the settings `<summary>` toggle loses Space-activation
whenever `keyboard.js` is installed (i.e. always, since `app.js` installs
it unconditionally on `window`).

**Severity:** Major. This is exactly the "keyboard-only" adversarial
scenario the brief calls out by name, and it silently breaks a control a
keyboard/switch user would reasonably expect to just work, with no error
and a confusing side effect (the reading window jumps) instead.

**Proposed fix (for Reading Interface to pick up):** extend
`isTextEntryFocused` (or add a sibling check) to also exempt `button`,
`summary`, `[role="button"]`, and `a[href]` elements — or, more robustly,
only intercept Space/`j`/`k`/arrow keys when `document.activeElement` is
`document.body` or the reader root itself, since Lexline's own reading
surface has no natively-focusable elements of its own to conflict with.

## 4. Other adversarial scenarios checked (no bug found / verified working)

Checked by direct code reading and, where noted, live in a real browser
(`python3 -m http.server 8123`, Chromium via the built-in preview pane):

- **Webcam disabled/unavailable:** `src/webcam/camera.js` maps every
  `getUserMedia` failure (`NotAllowedError`, `NotFoundError`,
  `NotReadableError`, `OverconstrainedError`, unsupported browser) to a
  clear, human-readable message; `app.js`'s `failWebcam()`/`disableWebcam()`
  always fall back to `mode: "manual"` and re-enable full manual control.
  Code path is sound; not exercisable end-to-end without a real
  denied-permission browser session.
- **Poor lighting / glasses / lost tracking / face-loss gaps:**
  `faceMesh.detect()` never throws on "no face," returns `null`;
  `app.js`'s `detectTick()` turns that into an explicit
  `{lineIndex:null, confidence:0}` estimate rather than reusing a stale
  reading. This exact path is covered green by the replay fixture
  (`tests/replay.test.js`): a sustained gap correctly escalates to
  `paused` and recovers once signal resumes.
- **Multiple faces in frame:** `FaceLandmarker` is constructed with
  `numFaces: 1`, so MediaPipe itself never returns more than one face
  today; `pickBestFace()`'s largest-bounding-box tie-break is defensive
  code for if that ever changes — reasonable, not a bug, currently
  unreachable.
- **Window resize + reflow:** live-verified at a 380×700 (mobile) viewport
  after starting at desktop width — reflow recomputed the LineMap, the
  highlight band repositioned correctly, and there was no horizontal
  overflow (`document.body.scrollWidth === window.innerWidth`).
- **Very large fonts + narrow column simultaneously:** live-verified
  (`fontSizePx: 36`, `textWidthCh: 30`) — no crash, no overlapping overlay
  bands, highlight height updated to match the new (taller, wrapped) line.
- **Rapid navigation:** live-verified — 30 `ArrowDown` keydown events fired
  back-to-back with no delay produced a consistent final position with no
  console errors or stuck/duplicated overlay state.
- **Malformed documents:** covered thoroughly and green in
  `tests/document.test.js` — unclosed tags, mismatched tags, a stray `<`,
  script/style injection, non-object JSON-like input, non-File `parseFile`
  arguments. Also live-verified: pasting whitespace-only text shows a
  clear inline status message ("Nothing to load…") instead of loading an
  empty document silently.
- **Restart / reload:** `app.js` unconditionally forces
  `webcamEnabled = false` and coerces a persisted `mode: "auto-webcam"`
  back to `"manual"` at startup regardless of what was saved — the camera
  can never silently reactivate on page load. Confirmed by code reading
  (privacy-motivated design, explicitly commented).
- **Head movement / drift in general:** the feature vector
  (`vRatio, irisY, noseY, eyeCenterY`) includes two head-position proxies
  specifically to help the linear model separate head movement from eye
  movement; I have no way to validate this quantitatively without a real
  camera and a human subject, so I'm not claiming it works well — only
  that Finding #2 (coordinate-space mismatch) is a more concrete,
  code-provable contributor to the "vertical drift" risk already listed in
  `PROJECT_STATE.md` than head movement alone.
- **Extreme letter-spacing / line-spacing / dim-opacity values:** all
  numeric prefs are guarded with `Number(...) || fallback` and
  `clamp01(...)` in `reader.js`'s `applyThemeAndTypography`; out-of-range
  slider values can't reach the DOM as unsanitized CSS.

## 5. Summary for PROJECT_STATE.md

- Deterministic tests: 61/61 passing (`node --test tests/*.test.js` — see
  §1 for why the exact `node --test tests/` form needed a one-line
  `package.json` script fix on this Node version).
- Adversarial pass: 3 findings — one Blocker (webcam tracking gets
  silently and permanently disabled by an ordinary manual move before
  webcam start), one Major/scroll-dependent-Blocker (gaze vs. line
  coordinate-space mismatch), one Major accessibility bug (Space key
  hijacks focused buttons/summary). All three are reported with
  reproduction steps, not fixed (outside QA's owned files).
