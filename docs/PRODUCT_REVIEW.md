# PRODUCT_REVIEW.md — Red-team / Product Critic pass

> Owner: Product Critic (Agent 10). Independent review — not a rubber stamp.
> Method: read PROJECT_STATE.md, PRODUCT_REQUIREMENTS.md, ACCESSIBILITY.md, UX_SPEC.md,
> ARCHITECTURE.md, PRIVACY.md, PERFORMANCE.md in full; read every file under `src/`
> (app.js, reader/*, ui/*, tracking/*, webcam/*, state/*, text/document.js,
> documents/sample.js); ran the live app at http://localhost:8123 in a real browser
> (manual navigation, click-to-jump, webcam-toggle-with-no-camera failure path, mobile
> viewport, disabled-button rendering) and inspected computed styles/DOM state directly.
> Ranking of findings follows the team's stated priority: **user safety/accessibility >
> reliability > privacy > core reading > simplicity > performance.**

---

## 1. The dyslexic reader — does this reduce cognitive burden?

**Verdict: Mostly yes, on the reading mechanic itself. One real legibility bug undercuts the story.**

### Strengths (verified in code + live render)
- The highlight technique is genuinely well engineered: `highlightBand` is `z-index: 0` and `paragraphsHost` is `z-index: 1` (`src/reader/reader.css` lines 46-49, 118-129) — the active line's **text always renders on top of the highlight color**, so no `highlightOpacity` value can ever make the active line's own text illegible. That's a real accessibility win baked into the architecture, not just a default that happens to look fine. Confirmed visually: default cream theme + amber band (`#e8a550` at opacity 1) under dark text (`#2c2620`) reads cleanly.
- Default `windowLines: 0` (`src/state/preferences.js`) gives a true single-line window — confirmed live: only one line is lit, everything else is dimmed by a single flat `far` scrim (the `near` scrim tier collapses to zero height when `windowLines` is 0, per `reader.js`'s own comment). This is the calmest, least distracting configuration and matches "the reading window is the product."
- Themes deliberately avoid pure black/white extremes (`reader.css` `.lx-theme-light/dark/cream`), satisfying ACCESSIBILITY.md §5's contrast guidance.
- Motion is capped at 150ms, transform/opacity-driven, and fully collapses under `prefers-reduced-motion` (`reader.css` lines 114-151) — no flashing, matches ACCESSIBILITY.md §4 exactly.
- `letterSpacingEm: 0.05`, `lineSpacing: 1.8`, `fontSizePx: 20` are all sane, moderate starting points — not aggressive, not timid.

### Problems
- **[Accessibility — critical, verified live]** Several controls-panel buttons render with **invisible or near-invisible label text** whenever the browser/OS is in dark mode. `index.html` sets `:root { color-scheme: light dark; }`, and `.lx-controls button` (`reader.css` lines 246-258) sets a light `background` but never an explicit `color`. When the OS prefers dark, the UA's dark-mode default button text color (white) is used against the light custom background. Verified via `getComputedStyle` in a live dark-mode browser session:
  - "Load pasted text" button: `color: rgb(255,255,255)` on `background: rgb(241,237,226)` — solid white on near-white, ~1:1 contrast, effectively invisible (screenshot confirms the label is unreadable).
  - Disabled "Calibrate webcam" button: `color: rgba(255,255,255,0.3)` on the same background — also invisible.
  - This is exactly the class of bug this product exists to prevent (a reader who already fights visual crowding/contrast now can't read "Load pasted text" at all). It's not a hypothetical — a large fraction of real users run their OS/browser in dark mode by default. **File: `src/reader/reader.css` (`.lx-controls button`), `index.html` (`color-scheme: light dark`).**
- Default `fontFamily: "OpenDyslexic, Verdana, Arial, sans-serif"` (`src/state/preferences.js`) will render as Verdana for the overwhelming majority of users, since OpenDyslexic is never bundled (PROJECT_STATE.md §7 already flags this as a known limitation, and the dropdown label is honest — "falls back to Verdana"). Not a bug, but worth naming: the one setting most associated with "dyslexia-friendly" in a user's mind is, by default, cosmetically a no-op for ~everyone.
- The self-view webcam thumbnail (`#cam`, 140px, mirrored, fixed bottom-right, `index.html`/`reader.css`) sits directly over reading content when webcam mode is on. It's small and opt-in, so not a major complaint, but nothing lets a reader keep tracking active while hiding the self-view specifically — the only control is the all-or-nothing webcam checkbox.

### Recommendations (priority order)
1. Fix the button-text-color bug (see §2 also — same root cause, one fix).
2. Consider scoping `color-scheme` to `light` only, or set `color-scheme` per active theme instead of a blanket `light dark` on `:root`, so no native form control silently inherits dark-mode UA defaults inside a page whose actual theme is being explicitly managed by `reader.js`/`applyThemeAndTypography`.

---

## 2. The first-time user — can they understand what to do with no instructions?

**Verdict: The onboarding *concept* is right; one bug and one density problem work against it.**

### Strengths
- The sample document (`src/documents/sample.js`) is genuinely well written as onboarding copy: it names the highlight ("One line stands out clearly..."), teaches the keys in plain language (j/k/space/Home/End/PageUp/PageDown, click-to-jump), pre-empts the webcam question, and explicitly reassures "nothing is saved or sent anywhere" before the reader has touched a single control. Confirmed live: on load, the reader sees exactly this, already highlighted, with zero setup required — matches PRODUCT_REQUIREMENTS.md §1 step 1-2 precisely.
- Controls render as real semantic `fieldset`/`label`/`input`/`select` elements (`src/ui/controls.js`), not click-only divs — satisfies ACCESSIBILITY.md §2's keyboard-operability requirement and is confirmed by the accessibility tree (`find`/`read_page` returned proper `button`/`checkbox` roles with names).
- Live-apply on every control (`input`/`change` listeners call `emitPrefsChange` synchronously, `src/ui/controls.js` lines 291-341) — a reader immediately sees the effect of any change, per ACCESSIBILITY.md §3's "instant visual feedback" requirement.

### Problems
- **[Same bug as §1]** A first-time user's very first action after reading the sample doc is likely to be "paste my own text" — and the button to do that, "Load pasted text," is invisible in dark mode. This isn't just an accessibility nit for this persona: it's a first-run blocker. A user who can't see the button may conclude the app is broken.
- **[Density]** The `<details open>` settings panel (`src/ui/controls.js`) shows *all* of: document loader (textarea + file input), 9 appearance sliders/selects, and the full reading-mode block (mode select, autoscroll speed, 2 checkboxes, calibrate button) simultaneously, with no grouping collapsed by default. Live screenshot confirms this is a genuinely long, dense panel visible on first load, one screen's worth of controls before the reader has even started reading. This satisfies "no menu-diving" (ACCESSIBILITY.md) but sits in tension with "low cognitive load" (same doc, §3) and with the population this app targets — visual crowding/overwhelm is a common co-occurring sensitivity with dyslexia. Nothing here is unusable, but it is a lot to take in at once for a supposedly low-friction first look.
- Two keyboard shortcuts (`w` = toggle webcam, `m` = cycle mode; `src/ui/keyboard.js`) exist but are **not mentioned anywhere** — not in the sample doc, not in the controls panel. Minor, since the documented navigation keys are the important ones, but it's dead/undiscoverable surface area.

### Recommendations
1. Fix the button-visibility bug (shared with §1 — this is the single highest-leverage fix for this persona).
2. Consider collapsing "Appearance" to fewer default-visible rows (e.g. font/size/theme/highlight up front, spacing/width/dim/window-lines behind a "More" toggle) rather than removing anything — the settings should still be one click away, just not all visible at once.

---

## 3. The privacy-conscious user — do they understand what the webcam does?

**Verdict: The engineering is trustworthy and verifiable. The in-UI disclosure the team's own privacy doc calls for is missing.**

### Strengths
- Camera never auto-starts, verified in code and by design intent, not just by accident: `app.js` lines 38-41 explicitly force `startupPrefs.webcamEnabled = false` and downgrade any persisted `mode: "auto-webcam"` back to `"manual"` at boot, with a comment stating this is intentional ("the camera can never silently activate on page load (privacy-first)"). This is exactly the right level of paranoia for this claim.
- `PRIVACY.md`'s data-flow claims check out against the code: video frames are only ever read inside `faceMesh.detect(videoEl, now)` per tick (`app.js` `detectTick`) and never stored; the calibration model persisted to `localStorage` is only the fitted regression weights (`Calibrator.toJSON()`, `src/webcam/calibration.js`), never raw landmarks; `rememberCalibration` defaults to `false` (`src/state/preferences.js`).
- The self-view video gives honest, visible proof the camera is live when enabled (not hidden/covert) — reduces "is this secretly recording me" anxiety rather than adding to it.
- MediaPipe is lazy-loaded only inside `enableWebcam()` (`app.js`) — confirmed live: the app's initial network activity is zero third-party requests; nothing fetches until the webcam checkbox is used.

### Problems
- **[Gap between doc and shipped UI]** `PRIVACY.md` §4 explicitly recommends a specific in-UI disclosure paragraph ("Webcam tracking runs entirely on your device. Video is never recorded or sent anywhere...") and says it "should appear before or at the webcam permission prompt, not buried in a separate privacy-policy page." The actual UI (`src/ui/controls.js` lines 144-151) has only a six-word checkbox label — "Enable webcam assist (opt-in, local only)" — and a separate "Remember calibration on this device" checkbox. There is no paragraph, tooltip, or expandable explanation anywhere in the shipped controls panel. A privacy-conscious user gets the *behavior* PRIVACY.md promises, but not the *disclosure* PRIVACY.md says they're owed at the moment it matters.
- The "Reset to defaults" button also clears calibration (because it resets `rememberCalibration` to `false`, which triggers `clearCalibration()` in `app.js`'s `handlePrefsChange`), but nothing in its label says so — a user trying to "just reset my font size" is also silently wiping their saved calibration. Low-stakes (it's not data loss the user would mourn), but it's an undisclosed side effect.

### Recommendations
1. Add the disclosure paragraph PRIVACY.md already specifies, inline in `src/ui/controls.js`, directly above or beside the webcam checkbox — the copy already exists and is approved; it just isn't wired into the UI.
2. Either split "Reset to defaults" from calibration-clearing, or say so in the button's label/adjacent text.

---

## 4. The user with poor webcam conditions — does the app stay useful when tracking fails?

**Verdict: The state machine is correctly implemented and genuinely robust. The one thing missing is telling the user *why* it failed.**

### Strengths (traced through the actual code path, not just the docs)
- `readingController.js`'s state machine matches ARCHITECTURE.md exactly: `ingestEstimate` only acts while `enabled && mode === "auto-webcam"` and outside the manual grace window (`now < manualGraceUntil` short-circuits everything — manual is absolutely authoritative, confirmed by reading the code, not just trusting the comment).
- Confidence gating is real: `conf >= T.high` (0.6) moves the window with jump-clamping (`maxJump: 1`, `maxJumpConfident: 3` only at `conf >= 0.85`); `conf < T.low` (0.35) starts a `low_confidence` timer; `tick()` promotes to `paused` after `pauseAfterMs` (1500ms) of sustained low confidence **even if no new estimates arrive** — this correctly handles the "webcam silently stops delivering frames" failure mode, not just "webcam delivers bad frames."
- `app.js`'s `detectTick` (lines 285-307) explicitly feeds `{ lineIndex: null, confidence: 0, ... }` when no face is found this frame, rather than reusing a stale estimate — this is the correct behavior and matches the documented requirement "never guesses from a stale reading."
- Manual override is real and immediate: `authoritativeMove` in `readingController.js` calls `onMove` synchronously and re-anchors the estimator's belief via `onAnchor` (`estimator.reset(next)`), so a manual correction doesn't fight a lingering HMM belief on the next tick.
- Live-tested the actual failure path: clicking the webcam checkbox with no camera available in the sandboxed browser produced **zero crashes, zero console errors, and the checkbox correctly stayed unchecked** — `camera.start()` rejected, `failWebcam()` ran, `disableWebcam()` cleanly reverted `mode` to `manual` and unchecked the pref. The manual reader kept working throughout.

### Problems
- **[Reliability — confirmed gap against a documented requirement]** PRODUCT_REQUIREMENTS.md §4 requires, for "Camera permission denied": *"clear, calm one-line status."* UX_SPEC.md §4 requires the same for "MediaPipe fails to load." In the actual code, `camera.error` / the message passed to `failWebcam()` **is computed and stored** (`store.setCamera({ available: false, error: message })`, `app.js` line 231) but is **never read by any UI module** — confirmed by grep across `src/ui/`: the only consumer of that message is `console.warn` inside `reportError`. `src/ui/statusIndicator.js`'s `STATE_TEXT` map has no entry that surfaces `camera.error`; it just shows the generic "Webcam off" whether the user never touched the toggle, or their permission was just denied, or the CDN was unreachable. Live-verified: after a rejected camera request, the status pill and checkbox looked identical to the "never tried" state — a real user has **no way to tell webcam mode failed vs. was never attempted**, and no idea what to fix (allow the permission? try a different browser? nothing to be done?). This is the most concrete, user-facing reliability gap found in the whole review.
- Minor: the calibration overlay/dot sequence has no visible "cancel" affordance if a user starts it and changes their mind mid-sequence (`runCalibration` in `src/webcam/calibration.js` runs to completion or times out per-point; there's no exposed abort). Not a correctness bug — manual keys still work throughout since the reader isn't blocked — but there's no obvious way to bail out except waiting it out (~15s for the full 9-point sequence) or navigating away.

### Recommendations (highest priority in this review, per the stated ranking — this is a reliability/failure-state gap)
1. Wire `store.getState().camera.error` into `statusIndicator.js` (or a line in `controls.js` near the webcam checkbox) so a denied/absent/unreachable camera produces a specific, calm, one-line explanation instead of the generic "Webcam off." The data already exists in the store; this is a rendering gap, not a logic gap.
2. Consider a visible "skip"/"cancel calibration" affordance during the dot sequence.

---

## 5. The ordinary-laptop user — does it feel lightweight/responsive?

**Verdict: Performance engineering is disciplined and matches the team's own budget doc closely.**

### Strengths
- Detect loop runs on a `setInterval` at `DETECT_INTERVAL_MS = 80` (~12.5 Hz, `app.js` line 29) — lands exactly inside PERFORMANCE.md §2.1's recommended 10-15 Hz band, and is a timer, not a bare RAF loop, matching §2.2's explicit guidance.
- `document.addEventListener("visibilitychange", ...)` (`app.js` lines 320-325) fully stops the detect timer when the tab is hidden and only resumes it if webcam was actually enabled — matches PERFORMANCE.md §2.4 exactly (stop entirely, don't just skip work).
- MediaPipe is fetched lazily, only inside `enableWebcam()` — core reader cold start has zero network round-trips, matching the <500ms budget's stated precondition.
- `reader.js`'s `scheduleReflow()` coalesces `ResizeObserver` bursts to one `computeLineMap()` per animation frame via a `pendingReflowFrame` guard — not literally the "100-150ms trailing debounce" PERFORMANCE.md §3 prescribes, but functionally achieves the same goal (collapsing a storm of resize events into one measurement pass); low-risk deviation, not a real perf issue.
- `applyThemeAndTypography` vs. `doReflow`: cosmetic-only prefs (theme, highlight/dim opacity) go through CSS custom properties without forcing `computeLineMap`, matching §3's guidance to separate geometry-affecting prefs from purely visual ones — confirmed by reading `applyPrefs`/`render` in `reader.js`, both call `applyThemeAndTypography` then unconditionally `doReflow()`... actually **note**: `applyPrefs()` (line 278-282) calls `doReflow()` on every single pref change, including pure color/opacity changes like `highlightOpacity`/`dimOpacity`/`theme`, which PERFORMANCE.md §3 explicitly says should skip the reflow/re-measure path. This means moving the "Dim strength" slider, for example, currently forces a full `computeLineMap()` re-measurement on every `input` event tick, not just a cheap CSS-variable update. Not a visible bug at this document's scale, but it's a real, identifiable deviation from the perf doc's own guidance, and would matter more on a long document or a low-end machine.

### Problems
- The `applyPrefs → doReflow` coupling above: `reader.js` does not currently distinguish "geometry-affecting" prefs (font family/size, line/letter spacing, text width) from "cosmetic-only" prefs (theme, highlight/dim opacity, window-lines-count is arguably geometry-adjacent too) the way PERFORMANCE.md §3 asks for. Every slider drag — including ones that shouldn't need it — re-measures the whole visible document via `Range.getClientRects()` per line.
- No implementation of the optional "back off sampling rate when stable" refinement (PERFORMANCE.md §2.4) — explicitly marked optional/v2 in that doc, so not a defect, just unshipped.

### Recommendations
1. Have `applyPrefs` (or `handlePrefsChange` in `app.js`) diff which keys actually changed and only call `doReflow()`/`computeLineMap()` for geometry-affecting keys, per PERFORMANCE.md §3's explicit guidance — cheap fix, directly actionable, already scoped by the team's own doc.

---

## 6. Complexity that can be removed for the MVP

- **Auto-scroll mode**: pulls its weight. It's ~25 lines in `app.js`, needs no camera, and gives real value (hands-free pacing) independent of the webcam's accuracy problems. Keep.
- **`windowLines` (context-line count)**: implemented via a genuine three-tier scrim system (far/near/highlight) in `reader.js`/`reader.css` — more visual-layer complexity than any other single feature in the reader. It is, however, directly mandated by ACCESSIBILITY.md §1's "no single visual treatment works for everyone" principle and §5's settings table, and the default (0) keeps the common case simple. Keep, but it's worth knowing this is the most complex piece of the reading surface for what is, for most users, an unused slider at its default.
- **`rememberCalibration` / persisted calibration model**: real candidate for cutting in MVP. It adds a second `localStorage` key, a second checkbox in an already-dense panel, and a conditional branch in `app.js`'s `handlePrefsChange`/`enableWebcam` — for a feature whose only benefit is skipping a ~15-second calibration dot sequence on a returning visit. Given the team's own privacy framing ("trust is itself an accessibility feature," PRIVACY.md §7/ACCESSIBILITY.md §7), always requiring a fresh, transient calibration is arguably a *better* privacy story with less code and one fewer decision for a first-time user to parse. Recommend cutting for MVP (post-MVP if demand shows up).
- **Mode-select / webcam-checkbox entanglement**: `setMode()` and `handleToggleWebcam()` in `app.js` each call into the other (`setMode("auto-webcam")` implies enabling the webcam if it isn't; `handleToggleWebcam(true)` implies setting mode to `"auto-webcam"`; `disableWebcam()` implies reverting mode to `"manual"`). It currently works correctly (verified by tracing all paths and live-testing the denied-camera path), but it is two controls doing overlapping jobs, wired together by mutual side effects rather than one being clearly derived from the other. This is worth simplifying — not because it's broken today, but because roughly a third of `app.js` (~115 of 325 lines) is now devoted to this wiring, which is a lot of surface area for a feature the product's own guiding principle calls a secondary assist. A bug introduced here later is exactly the kind of thing that could let a broken tracker strand the reading window — the risk isn't present today, but the complexity is exactly where such a regression would hide.

**Risk to "the reading window is the product, not the eye tracker":** no violation found today — every webcam failure path traced in this review correctly falls back to manual, and manual is authoritative in every code path that touches `readingController`. The risk is architectural weight, not behavior: the webcam/mode wiring in `app.js` is disproportionately large and interconnected relative to the ~14 lines devoted to the core manual reading path (`loadDocument`/`setActiveLine`), which is worth watching as the codebase grows — the next feature added to the webcam side should not be allowed to add another bidirectional coupling like the mode/checkbox one above.

---

## Top 5 things to change before this is good

1. **Fix invisible button text under dark-mode `color-scheme`** (`src/reader/reader.css` `.lx-controls button`, `index.html`'s `color-scheme: light dark`). Verified live: "Load pasted text" and "Calibrate webcam" render illegible/invisible labels for any user on a dark-mode OS/browser. This is an accessibility-breaking bug in an accessibility product — highest priority by the team's own ranking.
2. **Surface `camera.error` / webcam-failure reasons in the UI** (`src/ui/statusIndicator.js` or `src/ui/controls.js`). The message is already computed and stored (`app.js`'s `failWebcam`) but never rendered — a documented failure-state requirement (PRODUCT_REQUIREMENTS.md §4, UX_SPEC.md §4) is currently unmet.
3. **Ship the in-UI privacy disclosure PRIVACY.md already specifies** next to the webcam checkbox in `src/ui/controls.js` — the approved copy exists in PRIVACY.md §4 and simply isn't wired into the shipped controls panel.
4. **Stop forcing a full `computeLineMap()` reflow on cosmetic-only pref changes** (`src/reader/reader.js`'s `applyPrefs`) — diff geometry-affecting vs. cosmetic prefs per PERFORMANCE.md §3's own guidance.
5. **Simplify the mode-select/webcam-checkbox coupling in `app.js`** and/or cut `rememberCalibration` — reduce the amount of interconnected wiring around the (secondary, assistive) webcam feature, both for maintainability and to lighten the first-time settings panel.

## Overall blunt verdict

The core reading mechanic — the actual reason this product exists — is well built: the highlight-under-text rendering trick is smart and genuinely un-breakable by opacity settings, the manual-always-wins contract holds up under live testing of the failure path, and the tracking state machine is correctly implemented down to the "sustained silence, not just bad estimates, triggers pause" edge case. This is not a shaky prototype. But it is not yet "good" by the team's own bar: a real user in dark mode cannot read two of the panel's buttons, a user whose webcam fails gets no explanation despite the team having already written the error message and simply not displaying it, and the privacy disclosure the team itself insisted was decision-relevant "at the moment of granting camera access" doesn't exist in the shipped UI. All three are cheap, mechanical fixes — none require new architecture — which makes shipping without them harder to justify, not easier.
