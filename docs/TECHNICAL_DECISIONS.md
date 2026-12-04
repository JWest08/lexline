# TECHNICAL_DECISIONS.md — ADRs for Lexline

> Format: Context → Options considered → Decision → Rationale → Consequences. These decisions are already reflected in `PROJECT_STATE.md` / `INTERFACES.md`; this file records *why*, for future agents who might otherwise "fix" something that was deliberate.

---

## ADR-1: No framework, no bundler, no build step

**Context.** Choosing the base tech stack for a small, long-lived, single-purpose reading tool that must run entirely client-side.

**Options considered**
1. React/Vue/Svelte + bundler (Vite/webpack).
2. Vanilla JS with a lightweight build step (esbuild, just for bundling/minifying).
3. Vanilla ES modules, no build step, served as static files.

**Decision.** Option 3.

**Rationale.**
- The UI surface is small and stable (one reading pane, a controls panel, a status pill) — a component framework buys little here and costs a toolchain.
- "No build step" means `git clone` + `python3 -m http.server` is the entire setup story; no `npm install`, no version drift, no bundler config to keep working for years.
- ES modules natively give the module boundary the project needs (`import`/`export`) without a bundler — browsers have supported this natively since 2018.
- A framework's reactivity model would blur the "tracking never touches DOM" boundary (ADR-4) — plain functions with explicit callbacks make that boundary a matter of *what you import*, checkable by inspection.

**Consequences.**
- No JSX/templating sugar; DOM construction in `reader.js`/`ui/*` is manual (`document.createElement` etc.) — verbose but dependency-free.
- No TypeScript compiler either; type shapes (`Document`, `LineMap`, `ReadingPositionEstimate`, `Prefs`) are documented in `INTERFACES.md` as the enforcement mechanism instead of a type checker.
- Adding any future dependency needs its own ADR — the bar is deliberately high.

---

## ADR-2: MediaPipe Tasks-Vision `FaceLandmarker` for face/eye tracking

**Context.** Need approximate gaze/reading-line signal from a webcam, without a server.

**Options considered**
1. **MediaPipe Tasks-Vision `FaceLandmarker`** (Google, WASM+TFLite, runs fully in-browser).
2. Custom lightweight CV (e.g., Haar cascades / hand-rolled eye detection via `<canvas>` + pixel math).
3. WebGazer.js (browser gaze-estimation library, regression on webcam + mouse clicks).
4. Server-side inference (send frames to a backend model).

**Decision.** Option 1, lazy-loaded from CDN only when webcam mode is enabled.

**Rationale.**
- Fully in-browser, no server round-trip, no video ever leaves the device — required by the local-first/privacy stance (ADR-3).
- Gives dense, stable facial landmarks (eyes, iris, head pose) as a byproduct of one well-maintained model, versus building and tuning custom CV for a use case (line-level vertical position, not full gaze-point accuracy) that doesn't need bespoke precision.
- WebGazer's click-driven regression model is tuned for cursor-accuracy gaze prediction during general browsing; Lexline instead calibrates against its *own* known dot sequence and only needs coarse vertical position — MediaPipe's raw landmarks are a better fit as *features* feeding Lexline's own ridge regression (`calibration.js`) than adopting WebGazer's whole pipeline.
- ~a few MB download is acceptable because it is opt-in and lazy: the core reader (ADR-1's zero-network promise) is unaffected unless the user turns webcam mode on.

**Consequences.**
- First webcam enable has a network dependency and load latency (`faceMesh.load()` is async — hence `TrackingState: "initializing"`).
- Model updates/deprecations from Google are an external dependency to monitor, isolated to `src/webcam/faceMesh.js` so a future swap only touches that one file's internals, not `INTERFACES.md`'s `detect()` contract (`videoEl, timestamp -> feature vector | null`).
- No webcam capability on browsers/devices without camera or WASM support — degrades to manual mode (ADR-6 makes this degradation the load-bearing design, not an edge case).

---

## ADR-3: Local-first — no cloud, no accounts, no telemetry

**Context.** Handling of webcam frames, calibration data, and reading preferences.

**Options considered**
1. Cloud sync of preferences/calibration for cross-device continuity + analytics for tuning the tracker.
2. Fully local: `localStorage` only, nothing leaves the device, ever.

**Decision.** Option 2.

**Rationale.**
- Webcam video of a person's face is sensitive; the only way to make "never leaves the device" a *guarantee* rather than a policy is to never build the upload path at all.
- Dyslexic users are a population where trust and low-friction adoption matter more than cross-device sync convenience; requiring an account is itself a barrier to the tool's stated goal (lower cognitive load, not add signup friction).
- No telemetry means no infrastructure to build/maintain/secure, and no data-retention policy to write — the absence of a feature is the compliance story.

**Consequences.**
- No cross-device preference sync — a real feature gap accepted deliberately; could be revisited later as an explicit opt-in export/import (already partially possible: `preferences.js` reads/writes plain JSON-able objects, so a manual "export settings as file" feature is a natural, still-local extension).
- No usage analytics to guide product decisions — accuracy/UX validation must come from the replay-fixture tests and manual QA (see `ARCHITECTURE.md` §9), not aggregate telemetry.
- Calibration model (`Calibrator.toJSON()`) is stored in `localStorage` only if the user opts in (`rememberCalibration`); default behavior re-calibrates each session, which is the more private default at a small convenience cost.

---

## ADR-4: HMM + drift correction over raw/instantaneous gaze position

**Context.** `faceMesh` + `calibration.predict()` produce a noisy, per-frame estimate of vertical gaze position (`rawY`, in px). Need to turn that into a `lineIndex` decision.

**Options considered**
1. **Nearest-line on raw `rawY`** each frame (`nearestLine(centers, y)` — included in `tracking/estimator.js` only as a test baseline).
2. Simple exponential smoothing of `rawY`, then nearest-line.
3. **Hidden Markov Model over line indices, with online drift correction** (`LineEstimator`).

**Decision.** Option 3.

**Rationale.**
- Raw webcam gaze is coarse (~1° of visual angle ≈ 1–2 line heights per PROJECT_STATE.md's own risk note) and jitters frame to frame; nearest-line-on-raw-Y would visibly flicker the highlight between adjacent lines, which is worse for a dyslexic reader than no tracking at all (defeats "lower cognitive load").
- An HMM with a transition model (`stay/fwd1/fwd2/back` probabilities) encodes the *prior* that reading moves forward roughly one line at a time, which is domain knowledge raw-position smoothing can't express — it lets one noisy frame be outvoted by the sequence instead of directly relabeling the active line.
- Online drift correction (`driftAlpha`) is necessary because head pose slowly shifts during a real reading session (posture, chair movement) independent of eye movement — a fixed calibration will drift out of alignment over minutes; correcting drift online avoids forcing the user to recalibrate mid-session.
- Exponential smoothing alone (Option 2) reduces jitter but has no forward-motion prior and no drift model — it would lag during genuine line changes while still drifting during a static gaze, the worst of both.

**Consequences.**
- More parameters to reason about (`sigma`, `driftAlpha`, transition probabilities, `confThreshold`) — each is a tuning knob, documented as constructor `opts` rather than hardcoded, so QA/tuning doesn't require code changes.
- Requires the replay-fixture testing approach (`ARCHITECTURE.md` §9) since correctness is a property of a *sequence* of estimates, not any single frame — a single-frame unit test can't validate an HMM's behavior.
- `nearestLine` is kept in the module as the trivial baseline specifically so tests can assert the HMM outperforms it on the same fixture — a regression check, not dead code.

---

## ADR-5: Confidence-hold over aggressive guessing

**Context.** When the estimator's confidence is low (ambiguous face pose, partial occlusion, poor lighting), what should the reading window do?

**Options considered**
1. Always move to the estimator's best guess, regardless of confidence.
2. **Hold the current line on low confidence; pause auto-tracking entirely on sustained low confidence** (`low_confidence` → `paused` states).
3. Fall back to `nearestLine` (cruder but "always on") when confidence is low.

**Decision.** Option 2.

**Rationale.**
- Moving the reading window on a low-confidence guess is actively harmful: the user loses their actual place chasing a wrong highlight, which is precisely the failure mode the product exists to prevent (PROJECT_STATE.md: "auto mode is an assist, never authoritative").
- Holding position is a safe default — worst case, tracking is temporarily inert and the reader is exactly where manual-only mode would leave them.
- Escalating hold → `paused` after a sustained period (via `readingController.tick(nowMs)`) additionally surfaces the degraded state to the user (status pill) rather than silently doing nothing forever, so the user knows to re-anchor manually or fix lighting/position.
- This is also why **manual input always wins immediately, at every state** — it is the guaranteed fallback whenever the automatic layer isn't trustworthy, and it must never be fought by a pending auto `onMove`.

**Consequences.**
- On genuinely difficult tracking conditions (poor lighting, glasses glare, side profile), the user experiences "nothing happens" rather than a wrong-but-confident-looking movement — this is intentional but means the UX has to communicate "paused"/"low confidence" clearly (via `statusIndicator.js`, "no alarming colors/flashing" per `INTERFACES.md` — calm, not alarming, but present).
- Requires the controller to track a jump-clamp (`thresholds.maxJump`) independent of the confidence gate, since even a high-confidence estimate that jumps implausibly far (e.g., a momentary face-detection glitch) should be treated with suspicion — two separate guardrails, not one.

---

## ADR-6: `localStorage` for preferences + opt-in calibration persistence

**Context.** Need to persist reading preferences (font, theme, spacing, mode) across sessions, and optionally a fitted calibration model.

**Options considered**
1. No persistence — reset to defaults every load.
2. IndexedDB.
3. **`localStorage`, `preferences.js` wrapping load/save in try/catch, `loadPrefs()` merged over `DEFAULT_PREFS`.**

**Decision.** Option 3.

**Rationale.**
- Preferences and a small serialized ridge-regression model (`Calibrator.toJSON()` — a handful of floats) are tiny and synchronous-enough; `localStorage`'s simple synchronous API is proportionate, unlike IndexedDB's async/versioned-schema machinery for what is effectively one small JSON blob.
- `loadPrefs()` "never throws" and merges over `DEFAULT_PREFS` specifically so that (a) private-browsing/storage-disabled users still get a working app with defaults, and (b) adding a new preference field later doesn't break existing stored prefs — old stored JSON simply doesn't have the new key, and the merge fills it in.
- Calibration persistence is opt-in (`rememberCalibration` in `Prefs`) rather than automatic, consistent with ADR-3's preference for the more private default.

**Consequences.**
- No structured querying or size guarantees beyond `localStorage`'s ~5-10MB browser limit — a non-issue at this data size, but a future feature (e.g., storing full documents) would need to reconsider this choice, not extend it silently.
- Any read of storage must be defensive (`clearCalibration()`/try-catch on parse) since the stored JSON is user/browser-editable and not schema-validated at rest.

---

## ADR-7: Pure, Node-importable modules for `state/`, `text/`, `tracking/`

**Context.** Deciding which modules must be importable in plain Node (no browser globals at import time) versus which may assume a browser environment.

**Options considered**
1. Everything assumes `window`/DOM (simplest to write, since it's a browser app).
2. Split: browser-only where DOM/media APIs are unavoidable (`reader/`, `ui/`, `webcam/`), pure/Node-importable everywhere the logic is really just data transformation (`state/`, `text/`, `tracking/`).

**Decision.** Option 2, enforced by `INTERFACES.md`'s explicit header requirement.

**Rationale.**
- The riskiest, hardest-to-verify-by-eye logic in the project is the tracking math (HMM, drift correction, state machine) — exactly the code that most needs fast, deterministic, CI-friendly unit tests. Requiring it to be Node-importable is what makes that testing possible without a browser/DOM shim or a live camera.
- The same argument applies to `state/store.js` (an event/subscription system with no inherent DOM dependency) and `text/document.js` (string parsing) — neither needs a browser to be correct, so neither should require one to test.
- Enforcing this as an architectural rule (not just a convention) — "MUST be importable in plain Node... so they are unit-testable" — prevents an accidental `document.querySelector` creeping into, say, `estimator.js` during a later change, which would silently break the replay-fixture test strategy in `ARCHITECTURE.md` §9.
- Conversely, *not* forcing `reader.js`/`ui/*`/`webcam/*` into the same mold avoids fighting the DOM/media APIs they genuinely need (ResizeObserver, `getUserMedia`, layout measurement) with awkward abstraction layers whose only purpose would be testability they don't need as urgently — those modules are instead verified by manual/in-browser checks.

**Consequences.**
- A strict dependency-direction rule falls out for free: pure modules can never import browser-only modules (there'd be nothing to import at Node parse time), so the DOM-free boundary in `ARCHITECTURE.md` §4 is partly self-enforcing by the runtime, not just by discipline.
- Contributors adding to `tracking/` or `state/` must remember to inject any environment-provided value (e.g., a clock, `localStorage`) as a parameter or through a guarded/optional call, rather than reading a global — `preferences.js`'s try/catch around `localStorage` access is this pattern applied concretely.
