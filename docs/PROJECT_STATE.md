# PROJECT_STATE.md — source of truth

> Every agent reads this before substantial work and updates it after work that changes the project.

_Last updated: 2026-11-19 (desktop app: all features usable in the packaged `.app`)._

## 0. Timeline (what was done, when)

- **2026-09 (mid-Sept)** — Initial multi-agent build: reader + visual LineMap, tracking pipeline (HMM estimator, reading controller, calibration, faceMesh), `src/` standalone app, state store, 65-test suite.
- **2026-09-17** — Post-QA / red-team fixes (clock-domain, coordinate mismatch, Space-activation, dark-mode buttons); webcam-first product pivot. Tests 61→green.
- **2026-09-20** — Tracking accuracy work: frame-rate/pace-matched transition prior, drift-lag fix (`driftAlpha` 0.02→0.006). Tests 65/65.
- **(autumn 2026)** — On-any-page overlay (`/overlay/inject.js`): Grammarly-style injectable engine — reading window, settings panel, TTS + voice selection, WPM auto-measure, interactive tutorial. Research-backed eye test (`/overlay/calibrate.html`).
- **2026-11-17** — Desktop app (`/desktop/`, Electron): transparent click-through overlay mode + reader mode (PDF/web/text); OCR bridge (`⌘⇧O`, Tesseract); bug-softening pass; direct Electron binary install fix.
- **2026-11-19** — Region-only OCR → then reverted to full-screen scan; OCR caching (`hashBytes`); first-run tutorial + double-click `.app` packaging; "Read my Chrome tab" (AppleScript) + Grammarly-style floating widget; Google Docs export-URL fix; hands-free auto-find / line-lock (`⌘⇧F`); **all features made usable in the packaged `.app`** (bundled shared engine + eye test, Personalize reachable app-wide, overlay band honors the profile). Suite 76/76.

## 1. What this is

**Lexline** — a local-first reading aid for dyslexic readers. On-screen text with a single-line **reading window**: the active line is visually dominant, surrounding lines stay visually calm.

**PRODUCT DIRECTION CHANGE (2026-09-17, by product owner):** the **webcam-driven reading window is now the MAIN feature**, not an optional add-on. Decisions:
- **Webcam default-on, calibrate-first**: the app should open into a short calibration/onboarding and let gaze drive the window by default when a camera is available.
- The camera is still **opt-in per session** (one clear prompt at start) and **local-only** — privacy is unchanged.
- **Manual control remains the graceful fallback** (keyboard/click always override), because laptop webcam gaze is coarse and *will* be wrong sometimes. Making webcam primary raises, not removes, the reliability bar.

Guiding principle (revised): **the reading window is the product; the webcam is how it primarily moves.** Success = "does gaze-driven line tracking actually help the reader keep their place and lower cognitive load, and stay usable when tracking degrades" — not "can we detect eyes" for its own sake. Priority order for disputes is unchanged: accessibility > reliability > privacy > core reading > simplicity > performance.

## 2. Technology stack (decided)

- Vanilla JavaScript, ES modules, **no build step, no framework, no bundler**.
- Runs as static files. Dev/run: `python3 -m http.server 8123` (see `.claude/launch.json`). Open **http://localhost:8123** (localhost is a secure context, required for webcam).
- One runtime dependency, loaded lazily from CDN **only when webcam mode is turned on**: MediaPipe Tasks-Vision `FaceLandmarker`. Core reader has **zero** network dependencies.
- Persistence: `localStorage` for preferences and (optional, opt-in) calibration only. No cloud, no accounts, no telemetry.
- Rationale in `TECHNICAL_DECISIONS.md`.

## 3. Architecture (summary — full in ARCHITECTURE.md)

```
documents/text ──► reader (render) ──► layout (visual LineMap) ─┐
                                                                 ▼
webcam ─► faceMesh ─► calibration ─► estimator ─► ReadingController ─► reader.setActiveLine
                        (ReadingPositionEstimate)      ▲
state store (single source) ◄──────────── UI controls / keyboard ┘
```

**Mandatory separation:** tracking never touches the DOM. The estimator emits a structured `ReadingPositionEstimate {lineIndex, confidence, timestamp, source}`; the `ReadingController` decides whether it moves the window. See interfaces in §6.

## 4. Implementation status

| Area | Owner (agent role) | Status |
|---|---|---|
| Planning docs (PRODUCT_REQUIREMENTS, ACCESSIBILITY, UX_SPEC) | Product / Architect / Critic | ✅ done |
| State store + preferences | Interaction & State | ✅ done (2026-09-17: store.js/preferences.js implemented; directory was previously empty despite this row) |
| Document/text model + parsers | Text/Document | ✅ done |
| Reader render + LineMap + reflow | Reading Interface | ✅ done (2026-09-17: src/reader/{reader,layout}.js + reader.css implemented; directory was previously empty despite this row) |
| UI controls + keyboard | Reading Interface | ✅ done (2026-09-17: src/ui/{controls,keyboard,statusIndicator}.js implemented; directory was previously empty despite this row) |
| Estimator (HMM + smoothing) | Tracking | ✅ done (2026-09-17: `src/tracking/mathutil.js` + `src/tracking/estimator.js` implemented, ported from `experiments/measurement/js/{mathutil,tracker}.js`; directory was previously empty despite this row). `LineEstimator.update()` now returns the frozen `ReadingPositionEstimate` shape; `setLineCenters()`/`reset(anchorLine?)` added per INTERFACES.md. Verified with `node --check` + a Node smoke test (rising rawY → advancing lineIndex, confidence always in [0,1]). This also unblocks `/src/webcam/calibration.js`'s `ridgeFit`/`dot` import noted below. |
| ReadingController (confidence/override) | Tracking + State | ✅ done (2026-09-17: `src/tracking/readingController.js` implemented — state machine over active/low_confidence/paused, jump clamping, manual-always-wins with grace period. See default thresholds in the module's `DEFAULT_THRESHOLDS` export.) |
| Webcam + FaceMesh + calibration | Webcam/Gaze | ✅ done (2026-09-17: camera.js/faceMesh.js/calibration.js implemented, ported from experiments/measurement; directory was previously empty despite this row). Depends on `/src/tracking/mathutil.js` (ridgeFit/dot) — now implemented (see Estimator row above), so calibration.js's import should resolve; not re-verified end-to-end here. |
| Integration (app.js) | Integration | ✅ done |
| Deterministic tests | QA | ✅ done (2026-09-17: 61/61 passing — `tests/{mathutil,estimator,readingController,store,preferences,document,replay,knownIssues}.test.js` + `tests/fixtures/replay-session.json` + `tests/helpers/fakeStore.js`. Run with `node --test tests/*.test.js` — see QA_REPORT.md §1 for why literal `node --test tests/` needed `package.json`'s test script changed to a glob on this Node version (v24.16.0 has a directory-arg bug, confirmed unrelated to this repo).) |
| Adversarial QA pass | QA (subagent) | ✅ done (2026-09-17: see `docs/QA_REPORT.md`. 3 findings, none fixed by QA (out of owned-files scope): #1 Blocker — a manual move before webcam start permanently wedges auto-webcam tracking via a clock-domain bug in `readingController.js`'s manual-grace calculation; #2 Major (worse on long/scrolling docs) — gaze `rawY` (viewport coords) vs. estimator line centers (content coords) are never reconciled; #3 Major accessibility — the global Space-bar shortcut in `ui/keyboard.js` hijacks Space on any focused button/summary, live-verified in-browser. Also verified green: webcam-unavailable fallback, face-loss/low-confidence/paused replay, resize+reflow, rapid navigation, malformed documents, restart privacy behavior.) |
| Red-team review | Product Critic (subagent) | ✅ done (2026-09-17: see `docs/PRODUCT_REVIEW.md` — five-persona review with live-browser verification. One accessibility-breaking bug found: `.lx-controls button` text is invisible under dark-mode `color-scheme` (`src/reader/reader.css`, `index.html`). Also: `camera.error` is computed but never surfaced in the UI, and PRIVACY.md's own recommended in-UI disclosure was never wired into `src/ui/controls.js`. Full findings + Top 5 fixes in the review doc.) |
| Install/User docs | Integration | ✅ done |

## 5. File ownership map

```
/docs/*                         Product, Architect, QA, Critic, Integration
/src/text/                      Text/Document engineer
/src/documents/                 Text/Document engineer (sample content)
/src/reader/                    Reading Interface engineer
/src/ui/                        Reading Interface engineer
/src/state/                     Interaction & State engineer
/src/tracking/                  Tracking engineer (pure, no DOM)
/src/webcam/                    Webcam/Gaze engineer (browser only)
/src/app.js                     Integration engineer (wiring only)
/tests/                         QA engineer
/experiments/measurement/       (archived earlier accuracy experiment)
```

Do not modify another area's files without: read its docs → identify the interface → document the change here → make the smallest compatible change.

## 6. Interfaces (contracts — change only via §12 of the brief)

```js
// Document model — src/text/document.js
Document = { paragraphs: [ { text: string } ], meta: {title, source} }

// Visual line map — src/reader/layout.js (recomputed on every reflow)
LineMap = [ { index, paragraphIndex, text, top, bottom, center } ]  // px in content coords

// Tracking output — src/tracking/estimator.js
ReadingPositionEstimate = { lineIndex: int|null, confidence: 0..1, timestamp: ms, source: "webcam" }

// Controller decision — src/tracking/readingController.js
// consumes estimates + manual events, calls onMove(lineIndex, {smooth}) and onStatus(state)
TrackingState = "off" | "initializing" | "calibrating" | "active" | "low_confidence" | "paused"
```

## 7. Known issues / risks

- Webcam gaze is coarse (~1° ≈ 1–2 line heights); vertical drift accumulates. Mitigated by HMM + online drift correction + confidence hold. **Auto mode is an assist, never authoritative.**
- MediaPipe model (~a few MB) downloads on first webcam enable; core reader unaffected.
- Cannot exercise a real webcam in CI/preview; tracking logic is covered by a **replay fixture** instead of live camera.
- OpenDyslexic font is offered but only used if the user has it installed / we ship it later; safe system-font fallbacks always apply.

## 8. Outstanding / next

### Fixes APPLIED 2026-09-17 (lead orchestrator, post-QA/red-team) — all with tests green (61/61)
- ✅ **QA #1 (blocker)** `readingController.js`: clock-domain bug fixed — `lastNow` seeds at 0 (single performance.now() domain). Regression test in `tests/knownIssues.test.js`.
- ✅ **QA #2 (release-critical for webcam-first)** gaze vs. line coords reconciled — `reader.clientYToContentY()` added and applied in `app.js` detect loop before `estimator.update`.
- ✅ **QA #3 (a11y)** `keyboard.js`: Space no longer hijacked when a button/summary/link/[role] is focused. Verified in-browser.
- ✅ **Red-team (a11y)** `reader.css`: `.lx-controls button` now has explicit dark text — legible in dark mode. Verified.
- ✅ **Red-team (reliability)** webcam/calibration errors now surfaced via an accessible `#app-message` aria-live region (`index.html` + `app.js`).
- ✅ **Red-team (privacy)** in-UI privacy note added under the webcam toggle (`controls.js`).
- ✅ **Accuracy** calibration residual now sets the estimator's observation sigma (`app.js` `rebuildEstimator`).

### Tracking ACCURACY work applied 2026-09-20 (lead orchestrator) — tests 65/65
Built a **simulated-gaze harness** (`src/tracking/simReader.js`) + **debug HUD** (`src/ui/debugHud.js`, `?debug=1`) + a **"Preview tracking" demo** button, so the real estimator→controller→reader pipeline can be run and measured without a camera. Using it, found and fixed two real tracking defects:
- **Drift-correction self-reinforcing lag (major):** `driftAlpha` default 0.02 was large enough that the estimator read the reader's own forward progress as "drift" and cancelled it — the estimate lagged further behind even on *noise-free* gaze (24% within-1). Lowered default to **0.006** (`estimator.js`); perfect-gaze is now ~100% within-1, realistic mild-drift ~95%. Regression-guarded in `tests/trackingPipeline.test.js`.
- **Transition prior tuned for the wrong frame rate (major):** the default advance probability (`fwd1=0.18`) suited ~60 fps and over-advanced at the app's ~12.5 Hz, chasing noise/drift. `app.js` `estimatorOpts()` now derives the prior + sigma from the detect interval and reading pace (`autoScrollWpm`); applied in `rebuildEstimator()` (after calibration) and the demo.
- Reaffirmed the design ceiling: per-sample webcam noise (~1–2+ line heights) makes exact-line pointing impossible; success = coarse within-1 tracking + smoothing + confidence-hold + manual override. End-to-end stays within-1 most of the time and the controller clamps single moves to ≤1 line.

### Still needs a REAL webcam to validate (cannot be exercised in preview/CI)
- Coord-reconciliation, residual→sigma, and the accuracy fixes above are logically correct + unit-covered, but true gaze→line accuracy under real lighting/glasses/head-motion on a scrolling document must be tuned on the user's actual camera. The HUD (`?debug=1`) exists for exactly this. **Also: the desktop Browser pane caches ES modules and won't reliably show UI edits — validate in a real browser.**

### Next up (per product-owner direction, §1): webcam-first UX, accuracy before polish
1. **Onboarding rework**: open into a calibrate-first flow; make auto-webcam the default mode when a camera is present (keep the per-session opt-in prompt). Currently the app boots in manual mode and coerces webcamEnabled=false at startup — that startup coercion + default mode need revisiting for webcam-first while preserving the privacy prompt.
2. **Accuracy pass** (needs live camera): tune smoothing/drift-correction, consider denser/adaptive calibration, validate on long docs.
3. Consider whether `auto-scroll` mode still earns its place once webcam is primary (red-team flagged it as removable complexity).

- Optional (post-MVP, not started): PDF import (pdf.js), ship a bundled OpenDyslexic font, per-document position memory.

## 9. On-any-page overlay (`/overlay/`) — current product direction

Pivoted from a paste-text app to a **Grammarly-style injectable** that applies the reading window to whatever page the user is reading. Delivered as a bookmarklet/injectable (`overlay/inject.js`); a packaged Chrome/Edge extension is the planned next step. Self-contained, Shadow-DOM isolated, reuses the design/tracking ideas but operates on the host page's own DOM.

Built + verified in-browser on `overlay/sample-article.html` (content Lexline didn't render):
- Detects article content → blocks + visual lines; spotlights the active line (box-shadow dim) with manual keyboard/click nav; floating badge + settings panel.
- **Read-aloud (Web Speech API)** where the **voice drives the window** (per-word boundary events advance the reading window, karaoke-style); Play/Pause/Stop.
- **Built-in voice selection** (`speechSynthesis.getVoices`) + pitch.
- **WPM auto-measured** from manual reading pace (per-block words / dwell time, EMA) and used to set the read-aloud rate (`rate ≈ wpm/160`), with a manual override slider + "auto" toggle.
- **Interactive first-run tutorial** (ring + tooltip over each control; Skip/Next; replayable).

Not yet: webcam gaze in the overlay (keyboard/manual first, per product decision); extension packaging; https mixed-content (bookmarklet loads from http://localhost, so works on http/local pages now — the extension removes this limit). The overlay has no automated tests yet (the standalone app's 65 Node tests still pass).

## 10. Desktop app (`/desktop/`) — Electron, two modes

Per product owner: a standalone desktop app that works across content. Built as an Electron app with two complementary modes (`main.js` + `preload.js`; global hotkeys ⌘⇧L overlay, ⌘⇧R reader). **Renderers verified in the browser pane; the Electron shell itself is not runnable/testable in this environment — the user runs it on their Mac (`cd desktop && npm install && npm start`).**

- **Overlay mode** (`renderer/overlay.html` + `overlay.js`): a transparent, frameless, always-on-top, **click-through** window (`setIgnoreMouseEvents(forward)`) over every app. Reading mode on = dim the screen + a bright band that **follows the pointer**; off = hidden, screen untouched ("basically drops it"). **Content-agnostic but cannot read the text beneath it** — no auto line-advance or read-aloud over other apps without screen OCR / Accessibility APIs (the honest limitation; a later bridge). Verified visually in-browser (demo mode).
- **Reader mode** (`renderer/index.html` + `loader.js`): ingests a **PDF** (PDF.js text extraction → reflowed paragraphs; verified on `samples/sample.pdf`), **web page** (Electron main fetches, article extracted), or **text file**, then applies the shared `overlay/inject.js` engine → full reading window + read-aloud + WPM + profile. PDF spacing heuristic tightened to avoid intra-word spaces.

### OCR bridge (2026-11-17) — overlay reads the text under it
`desktop/renderer/ocr.js` + capture IPC in `main.js` + `⌘⇧O` hotkey. Flow: main hides the overlay for one frame → `desktopCapturer` screen grab → **crop to the region from the pointer line downward** (`cropTopPx()`, pure/tested) → Tesseract.js OCR of just that strip → `buildLinesFromWords()` (pure, unit-tested) → the band moves to each line and reads it aloud at WPM, following along; any pointer move or ⌘⇧L stops it (manual wins). **Verified the OCR+grouping end-to-end in-browser** (Tesseract read a canvas perfectly → correct 2 lines). The live screen-capture + macOS **Screen Recording permission** path can only be exercised in the running Electron app on the user's Mac (first ⌘⇧O triggers the permission prompt).

**Region-only OCR refinement (2026-11-19):** instead of OCR'ing the whole screen top-to-bottom, `⌘⇧O` now reads **from where the band is pointing, downward**. `cropTopPx(startY, scale)` computes the crop's top edge (device px) with a small lead-in above the band and a clamp (`minTopCss=26`) that always skips the OS menu bar; the crop Y is added back to word coords so line positions stay full-screen. Faster (fewer pixels for Tesseract), skips chrome, and the user guides where reading starts.

**OCR caching (2026-11-19):** `ocrScreenToLines` now hashes a 48×48 downscale of each captured frame (`hashBytes`, pure FNV-1a) and caches the last result keyed by `{sig, startY}`. Re-pressing `⌘⇧O` on an unchanged screen reuses the lines instantly (skips Tesseract); any pixel change under the band busts the cache and re-OCRs.

**First-run tutorial + `.app` (2026-11-19):**
- `renderer/tutorial.html` — a warm, dyslexia-friendly welcome screen with a **live in-window band demo** (follows the pointer over sample text) and the three shortcuts (`⌘⇧L` band on/off, `⌘⇧O` read aloud from pointer down, `⌘⇧R` reader). `main.js` shows it on first launch (flag at `userData/seen-tutorial`), otherwise opens the reader; reopen anytime with **`⌘⇧H`**. IPC: `tutorial-done` (writes flag + closes), `open-reader`. Preload exposes `tutorialDone` / `openReaderNow`.
- **Packaging:** `npm run package` (`@electron/packager`) builds `desktop/dist/Lexline-darwin-arm64/Lexline.app` — double-clickable, `CFBundleName=Lexline`, id `com.lexline.desktop`, lean `app.asar` (node_modules/tests/docs excluded; ~235M is Electron's own Chromium). Reuses the cached electron zip, no re-download. Ad-hoc signed (first open: right-click → Open, or it's Gatekeeper-flagged as unsigned).

Suite **72/72** (added `cropTopPx` ×2 + `hashBytes` cache-key test).

**"Read my Chrome tab" + floating side widget (2026-11-19):**
- **Auto-find the Chrome page:** Reader toolbar button *"↪ Read my Chrome tab"* → `chromeActiveUrl()` in `main.js` runs AppleScript (`osascript`, via `execFile`) to read the URL of Chrome's frontmost tab **without launching Chrome if it's closed**, returns it over IPC `chrome-active-url`; `loader.js#openChromeTab()` validates it's `http(s)` and pipes it through the existing `openUrl` fetch→extract→render path. First use triggers the macOS **Automation permission** prompt ("Lexline wants to control Google Chrome") — confirmed firing on this machine.
- **Grammarly-style widget** (`renderer/widget.html`): a small always-on-top, transparent, **draggable** vertical pill docked at the right edge, created on launch. Four actions mirror the hotkeys — toggle band (`toggle-reading`), read aloud (`ocr`), open reader (`open-reader`), help (`help`) — sent via IPC `widget-action`; the band button lights green when reading is on (`reading-state` push from `toggleReading`/`startOcrRead`). Toggle its visibility with **`⌘⇧W`**. `startOcrRead()` was extracted from the `⌘⇧O` handler so the widget and the hotkey share one path.
- Preload adds `chromeActiveUrl`, `widgetAction`, `onReadingState`. `.app` rebuilt with all of it; suite still **72/72**.

**Google Docs reading fix (2026-11-19):** "Read my Chrome tab" on a Google Doc previously fetched the doc URL and got Google's *"browser no longer supported"* shell (Docs is auth-gated + canvas-rendered). Now `urlutil.js#googleDocsExportUrl` rewrites a Docs link to its `export?format=txt` endpoint (works for public / link-shared docs); `looksLikeSignInOrShell` detects a private-doc sign-in/shell response and shows actionable guidance ("File → Download → .txt/PDF, then open here"). `fetch-url` now sends a real Chrome User-Agent so sites stop serving the stripped shell.

**Hands-free auto-find + full-screen scan (2026-11-19):** the band no longer needs the cursor. New **`⌘⇧F`** (and a widget button) = *line-lock* mode: OCR the screen, snap the band onto each real text line, and step down at reading pace (`lineDurationMs(text, wpm)`, pure/tested) — silent twin of `⌘⇧O` read-aloud. Both OCR modes now **scan the whole screen top-down** (`startY:0`, below the menu bar) instead of only from the pointer down — fixes "why is it not the full screen." Overlay refactored to one stepping engine with `ocrMode ∈ {null,"speak","auto"}`; pointer/scroll still interrupts (manual wins). Widget grew a 5th button (search-line icon); `main.js` `startAutoFind` + `⌘⇧F` + `widget-action "auto-find"`; preload `onAutoFind`. Suite **76/76**.

**All features usable in the packaged `.app` (2026-11-19):** fixed a latent packaging bug and surfaced the customization everywhere.
- **Bundled shared assets:** the reader engine (`overlay/inject.js`) and eye test (`overlay/calibrate.html`) lived *outside* `desktop/`, so they didn't ship in the `.app` (reader's reading window + eye test couldn't load from the double-click build). `scripts/sync-shared.js` now copies them into `desktop/renderer/shared/` on every `npm start` / `npm run package`; `loader.js` loads `./shared/inject.js`. `overlay/` stays the single source of truth (also used by the web bookmarklet).
- **Personalize reachable app-wide:** the eye test opens from the **widget gear**, the **Reader toolbar** (⚙ Personalize), and **`⌘⇧P`** (`openPersonalize` → `renderer/shared/calibrate.html`). On save it calls `window.lexDesktop.profileChanged()` → main broadcasts `profile-updated` → the reader re-applies the document profile + `recompute`, and the overlay re-applies its band style — **live, no restart**.
- **Overlay band honors the profile:** rebuilt the band as two `backdrop-filter`-capable dim panels (not a box-shadow) so the eye-test **focus style** works over any app — `dim` darkens the rest, `blur` frosts it, `underline` marks the line. Dim strength + highlight come from the same `lexline.overlay.prefs` the reader's settings slider writes, so one setting drives both. `applyOverlayProfile()` runs on band-on and on `profile-updated`.
- Widget now 6 buttons; window height bumped. Note: the webcam gaze pipeline (`src/`) remains the standalone web app — not wired into the desktop overlay (gaze-over-arbitrary-apps isn't coherent without on-screen line geometry).

**Personalization is now Step 1 of the tutorial (2026-11-19):** `tutorial.html` opens with **Step 1 · Make text yours** — a highlighted callout whose "Start the eye test →" button opens `openPersonalize`; the shortcuts became Step 2. The tutorial subscribes to `profile-updated` (now broadcast to the tutorial window too) and flips the step to a "✓ Profile saved" state when the eye test finishes. First-run flag (`userData/seen-tutorial`) cleared to re-show the walkthrough.

### Bug-softening pass (2026-11-17)
- Fixed `inject.js` double-binding window listeners on re-activate/content-reload (arrow keys advanced N× after N activations) — `setActive` now binds once; verified (triple-activate + one ArrowDown = one line). Simplified the reader's reload path accordingly.
- Full suite now **69/69** (added 4 OCR line-grouping tests); all renderers syntax-clean; no console errors in reader/overlay.

### Electron install note
First `npm install` can leave Electron's ~90MB binary truncated (256K `dist`, missing `Frameworks`) if the GitHub download hiccups → "Electron failed to install correctly". Fix: download the matching `electron-vX-darwin-<arch>.zip` from GitHub releases, unzip into `node_modules/electron/dist`, and write `node_modules/electron/path.txt` = `Electron.app/Contents/MacOS/Electron`.

Known/next: live-capture validation on-device; PDF extraction edge cases (columns, headers, per-char PDFs); `electron-builder` packaging into a `.app`; wiring the eye-test profile into the overlay's dim/blur focus modes; OCR caching per screen (re-OCR only on scroll/change).
