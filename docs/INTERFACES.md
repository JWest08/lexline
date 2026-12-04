# INTERFACES.md — frozen module contracts

> Locked by the lead orchestrator so agents can build in parallel. **Do not change a signature without updating this file and PROJECT_STATE.md §6.** All code is vanilla ES modules, browser-native, **no build step**. Modules under `/src/tracking/` and `/src/state/` and `/src/text/` MUST be importable in plain Node (no browser globals at import time) so they are unit-testable. `/src/reader`, `/src/ui`, `/src/webcam` may use browser APIs.
>
> **Golden rule:** modules never reach into global DOM by id. They receive the elements/objects they need as arguments. `app.js` (integration) owns `index.html` and wires everyone together.

## Shared data types

```js
Document = { paragraphs: [ { text: string } ], meta: { title: string, source: string } }
LineMap  = [ { index:int, paragraphIndex:int, text:string, top:number, bottom:number, center:number } ] // px, content coords
ReadingPositionEstimate = { lineIndex: int|null, confidence: number/*0..1*/, timestamp: number/*ms*/, source: "webcam" }
TrackingState = "off" | "initializing" | "calibrating" | "active" | "low_confidence" | "paused"
Prefs = {
  fontFamily, fontSizePx, lineSpacing, letterSpacingEm, textWidthCh, theme, // theme: "light"|"dark"|"cream"
  highlightOpacity, windowLines/*context lines shown around active, default 0*/, dimOpacity,
  activeLineDyslexicFont:boolean /*render only the active line in a dyslexia-friendly font*/,
  autoScrollWpm, mode /*"manual"|"auto-scroll"|"auto-webcam"*/, webcamEnabled:boolean, rememberCalibration:boolean
}
```

## `/src/state/store.js`  — Interaction & State
```js
export function createStore(initialState) // returns store
store.getState()                          // -> full state (immutable snapshot ok)
store.subscribe(listener)                 // listener(state, prevState); returns unsubscribe()
// action methods (each shallow-merges + notifies):
store.setDocument(document)
store.setActiveLine(index, source /*"manual"|"webcam"|"auto"|"init"*/)
store.setLineCount(n)
store.setMode(mode)
store.setTracking({ state?, confidence?, source? })
store.setCamera({ available?, error? })
store.setCalibration({ ready?, residualStd? })
store.setPrefs(partialPrefs)              // merges into state.prefs
// State shape:
// { document, activeLine, lineCount, mode, prefs, tracking:{state,confidence,source}, camera:{available,error}, calibration:{ready,residualStd} }
```
## `/src/state/preferences.js`
```js
export const DEFAULT_PREFS
export function loadPrefs()          // from localStorage, merged over defaults; never throws
export function savePrefs(prefs)     // best-effort; wrapped in try/catch
export function loadCalibration()    // {weights, residualStd}|null  (only if user opted in)
export function saveCalibration(model)
export function clearCalibration()
```

## `/src/text/document.js` + `/src/documents/sample.js` — Text/Document
```js
export function parseText(str) -> Document
export function parseHtml(str) -> Document        // strips tags to paragraphs
export async function parseFile(File) -> Document  // .txt/.html by extension; rejects others clearly
// documents/sample.js:
export const SAMPLE_DOC // a friendly Document used on first load
```

## `/src/reader/reader.js` (+ internal `/src/reader/layout.js`) — Reading Interface
```js
export function createReader(rootEl, { onReflow /*(LineMap)=>void*/, onLineClick /*(index)=>void*/ }) -> reader
reader.render(document, prefs)     // builds DOM inside rootEl, one element per PARAGRAPH; visual lines derived by layout
reader.applyPrefs(prefs)           // live typography/theme/highlight update; triggers reflow+onReflow
reader.setActiveLine(index, { smooth=true }) // moves highlight + keeps active line vertically centered/calm
reader.getActiveLine() -> int
reader.getLineMap() -> LineMap
reader.getLineCount() -> int
reader.destroy()
// Visuals: active line dominant; others dimmed to prefs.dimOpacity; NO flashing/excess animation.
// Uses ResizeObserver + font-load + applyPrefs to recompute LineMap and call onReflow.
```
`/src/reader/layout.js`:
```js
export function computeLineMap(containerEl) -> LineMap  // measures rendered visual lines (uses Range/rect per wrapped line)
```

## `/src/ui/controls.js`, `/src/ui/keyboard.js`, `/src/ui/statusIndicator.js` — Reading Interface
```js
// controls.js
export function createControls(rootEl, {
  store, onPrefsChange /*(partialPrefs)=>void*/, onLoadDocument /*(Document)=>void*/,
  onToggleWebcam /*(bool)=>void*/, onCalibrate /*()=>void*/, onModeChange /*(mode)=>void*/
}) -> { refresh() }
// Renders: text input (paste + file), and every Prefs control listed above. All keyboard-focusable, labeled.

// keyboard.js
export function installKeyboard(target /*window*/, {
  onMoveLine /*(delta:int)=>void*/, onJumpLine /*("home"|"end"|"pageup"|"pagedown")=>void*/,
  onToggleWebcam, onToggleMode
}) -> uninstall()
// ↑/k = -1, ↓/j/Space = +1, PageUp/PageDown, Home/End. Manual keys must reach controller.manualMove.

// statusIndicator.js
export function createStatusIndicator(rootEl, { store }) -> { destroy() }
// Subtle pill reflecting tracking.state + confidence. No alarming colors/flashing.
```

## `/src/tracking/*` — Tracking (PURE, Node-importable, no DOM)
```js
// mathutil.js
export function ridgeFit(X, y, lambda) -> weights ; export function dot(w,x)->number
// estimator.js
export class LineEstimator {
  constructor(lineCenters:number[], opts?) // opts: {sigma, driftAlpha, transition:{stay,fwd1,fwd2,back}, confThreshold}
  setLineCenters(centers)                  // on reflow
  reset(anchorLine?)                       // clear belief; optionally concentrate on a line (manual override)
  update(rawY:number, timestamp:number) -> ReadingPositionEstimate
}
export function nearestLine(centers, y) -> int   // naive baseline, used in tests
// readingController.js
export function createReadingController({
  store, onMove /*(lineIndex,{smooth})=>void*/, onAnchor /*(lineIndex)=>void*/, thresholds?
}) -> {
  ingestEstimate(estimate)      // applies state machine + jump clamping; may call onMove; updates store.tracking
  manualMove(delta)             // user override: authoritative; calls onMove + onAnchor; pauses auto grace period
  manualJump(kind)              // home/end/pageup/pagedown -> resolves to line, same override semantics
  setActiveFromManual(index)
  setEnabled(bool) ; setMode(mode) ; tick(nowMs) // tick drives low_confidence->paused timeouts
}
// Behavior contract: never move > thresholds.maxJump lines from a single estimate unless confidence very high;
// confidence < low => hold current line, set state "low_confidence"; sustained => "paused";
// manual input ALWAYS overrides immediately and wins.
```

## `/src/webcam/*` — Webcam/Gaze (browser only)
```js
// camera.js
export function createCamera() -> { start(videoEl):Promise<void>, stop():void, available:boolean, error:string|null }
// faceMesh.js
export function createFaceMesh() -> {
  load():Promise<void>,                    // lazy-loads MediaPipe from CDN
  detect(videoEl, timestamp):number[]|null // returns FEATURE VECTOR (see gaze features) or null if no face
}
// calibration.js
export class Calibrator { addSample(features, targetY); fit(lambda?)->residualStd; predict(features)->y; toJSON(); static fromJSON(o) }
export async function runCalibration({ videoEl, faceMesh, overlayEl, points? }) -> Calibrator|null
// Shows a short dot sequence in overlayEl (caller sets targetY = dot's viewport Y), collects features, fits.
```

## `/src/app.js` + `/index.html` — Integration (orchestrator owns)
Wires: camera→faceMesh→estimator (uses reader.getLineMap centers)→readingController(onMove=reader.setActiveLine, onAnchor=estimator.reset). Owns RAF detect loop, throttling, webcam toggle, calibration launch, store subscriptions. `index.html` provides root elements passed into modules (reader-root, controls-root, status-root, hidden `<video>`, calib overlay).
