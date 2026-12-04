// src/app.js — Integration (lead orchestrator owns this file; wiring only).
//
// Connects the independently-built subsystems per docs/INTERFACES.md:
//
//   camera ─► faceMesh ─► calibrator ─► estimator ─► readingController ─► reader
//   store ◄── everything (single source of truth)   controls / keyboard ─┘
//
// Invariants honored here (see docs/ARCHITECTURE.md):
//   * Tracking never touches the DOM — it only produces ReadingPositionEstimate
//     objects; THIS file hands them to the ReadingController, which decides.
//   * Manual input is always authoritative (routed through controller.manual*).
//   * The camera NEVER starts without an explicit, in-session opt-in. A
//     persisted webcamEnabled pref is intentionally ignored at startup so the
//     camera can never silently activate on page load (privacy-first).

import { createStore } from "./state/store.js";
import { loadPrefs, savePrefs, loadCalibration, saveCalibration, clearCalibration, DEFAULT_PREFS } from "./state/preferences.js";
import { SAMPLE_DOC } from "./documents/sample.js";
import { createReader } from "./reader/reader.js";
import { createControls } from "./ui/controls.js";
import { installKeyboard } from "./ui/keyboard.js";
import { createStatusIndicator } from "./ui/statusIndicator.js";
import { LineEstimator } from "./tracking/estimator.js";
import { createReadingController } from "./tracking/readingController.js";
import { createSimReader } from "./tracking/simReader.js";
import { createCamera } from "./webcam/camera.js";
import { createFaceMesh } from "./webcam/faceMesh.js";
import { runCalibration, Calibrator } from "./webcam/calibration.js";
import { createDebugHud } from "./ui/debugHud.js";
import { createTTS } from "./voice/tts.js";

const DETECT_INTERVAL_MS = 80; // ~12.5 Hz — per docs/PERFORMANCE.md, never raw-RAF the webcam.

// ---- roots ---------------------------------------------------------------
const readerRoot = document.getElementById("reader-root");
const controlsRoot = document.getElementById("controls-root");
const statusRoot = document.getElementById("status-root");
const videoEl = document.getElementById("cam");
const calibOverlay = document.getElementById("calib-overlay");
const messageEl = document.getElementById("app-message");

// Calm, accessible feedback for webcam/calibration (errors were previously set
// on store.camera.error but never shown to the user — red-team finding).
function setMessage(text) { if (messageEl) messageEl.textContent = text || ""; }

// ---- preferences (privacy-safe coercion at startup) ----------------------
const startupPrefs = loadPrefs();
startupPrefs.webcamEnabled = false;               // never auto-start the camera
if (startupPrefs.mode === "auto-webcam") startupPrefs.mode = "manual";

// ---- store ---------------------------------------------------------------
const store = createStore({
  document: SAMPLE_DOC,
  activeLine: 0,
  lineCount: 0,
  mode: startupPrefs.mode,
  prefs: startupPrefs,
  tracking: { state: "off", confidence: 0, source: null },
  camera: { available: false, error: null },
  calibration: { ready: false, residualStd: null },
});

const prefs = () => ({ ...DEFAULT_PREFS, ...store.getState().prefs });

// ---- tracking core (pure) ------------------------------------------------
let estimator = new LineEstimator([0]);

// Build estimator options tuned to THIS deployment's frame rate and the reader's
// pace. The two levers that matter (validated with the sim harness):
//   * transition prior: the per-frame advance probability must match the actual
//     detect rate and reading pace (framesPerLine), or the prior over-advances at
//     12.5 Hz and chases noise/drift.
//   * sigma: observation noise ~ the calibration residual, clamped around the
//     line spacing so a single noisy frame can't dominate.
// driftAlpha stays at the module default (small) — see estimator.js.
function estimatorOpts(residualStd) {
  const centers = reader.getLineMap().map((l) => l.center);
  const spacing = centers.length > 1 ? Math.abs(centers[1] - centers[0]) : 30;
  const wpm = Number(prefs().autoScrollWpm) || 200;
  const WORDS_PER_LINE = 9;
  const framesPerLine = Math.max(3, (WORDS_PER_LINE / wpm) * 60000 / DETECT_INTERVAL_MS);
  const fwd1 = 1 / framesPerLine;
  const transition = { stay: 1 - (fwd1 + fwd1 * 0.15 + fwd1 * 0.4), fwd1, fwd2: fwd1 * 0.15, back: fwd1 * 0.4 };
  const sigma = Math.min(Math.max(Number(residualStd) || spacing * 1.3, spacing * 1.0), spacing * 2.0);
  return { transition, sigma };
}

// Rebuild the estimator with freshly-tuned options + current line centers.
// `estimator` is a `let` captured by the controller/reflow closures by name, so
// reassigning it here transparently updates them.
function rebuildEstimator(residualStd) {
  const centers = reader.getLineMap().map((l) => l.center);
  estimator = new LineEstimator(centers.length ? centers : [0], estimatorOpts(residualStd));
  estimator.reset(reader.getActiveLine());
}

const controller = createReadingController({
  store,
  onMove: (line, opts) => reader.setActiveLine(line, opts),
  onAnchor: (line) => estimator.reset(line),
});

// ---- reader --------------------------------------------------------------
const reader = createReader(readerRoot, {
  onReflow: (lineMap) => {
    const centers = lineMap.map((l) => l.center);
    estimator.setLineCenters(centers.length ? centers : [0]);
    store.setLineCount(lineMap.length);
  },
  onLineClick: (index) => { controller.setActiveFromManual(index); resyncReadAloud(); },
});

// ---- status + controls + keyboard ---------------------------------------
createStatusIndicator(statusRoot, { store });

// Live tracking internals, for the HUD (real webcam and simulated demo alike).
const debugInfo = { mode: "live", rawY: null, predictedLine: null, trueLine: null, framesOn: 0, framesTotal: 0 };
const debugParam = (() => { try { return new URLSearchParams(location.search).has("debug"); } catch { return false; } })();
const hud = createDebugHud(document.body, { store, getInfo: () => debugInfo });
if (debugParam) hud.show();

const tts = createTTS();

const controls = createControls(controlsRoot, {
  store,
  onPrefsChange: handlePrefsChange,
  onLoadDocument: loadDocument,
  onToggleWebcam: handleToggleWebcam,
  onCalibrate: () => { calibrate().catch(reportError); },
  onModeChange: setMode,
  onPreviewTracking: toggleSimulation,
  onToggleReadAloud: toggleReadAloud,
  tts,
});

installKeyboard(window, {
  onMoveLine: (delta) => { controller.manualMove(delta); resyncReadAloud(); },
  onJumpLine: (kind) => { controller.manualJump(kind); resyncReadAloud(); },
  onToggleWebcam: () => handleToggleWebcam(!prefs().webcamEnabled),
  onToggleMode: cycleMode,
});

// ---- webcam runtime state ------------------------------------------------
let camera = null;
let faceMesh = null;
let calibrator = null;
let detectTimer = null;
let calibrating = false;
let autoScrollTimer = null;
let simTimer = null;

// ---- "Preview tracking" demo (no camera) --------------------------------
// Drives a synthetic reader through the REAL estimator + controller + reader
// pipeline, so the window visibly tracks a simulated read. Uses the controller's
// own mode (set to auto-webcam) WITHOUT touching the app's persisted mode/prefs,
// then restores it — so the demo never commits the user to webcam mode.
function toggleSimulation() {
  if (simTimer) { stopSimulation(); return; }
  startSimulation();
}

function startSimulation() {
  stopReadAloud();
  const centers = reader.getLineMap().map((l) => l.center);
  if (centers.length < 2) { setMessage("Load a document first to preview tracking."); return; }

  // Realistic-but-not-worst-case conditions for the demo: ~1 line-height of
  // per-sample noise, mild calibration drift (the harsh default ~0.15/s is
  // likely 2-3x worse than a calibrated camera), plus occasional blinks/spikes.
  const sim = createSimReader(centers, {
    wpm: Number(prefs().autoScrollWpm) || 200,
    noiseFrac: 1.0, driftPerSec: 0.03,
  });
  estimator = new LineEstimator(centers, estimatorOpts());
  estimator.reset(0);
  setActiveLine(0, { smooth: false });

  controller.setEnabled(true);
  controller.setMode("auto-webcam");   // controller-local only; store.mode untouched
  store.setTracking({ state: "active", confidence: 0, source: "webcam" });
  debugInfo.mode = "sim";
  debugInfo.framesOn = 0; debugInfo.framesTotal = 0;
  hud.show();
  setMessage("Preview: simulating a reader (no camera). Watch the window follow along.");

  simTimer = setInterval(() => {
    const now = performance.now();
    controller.tick(now);
    const s = sim.step(now);
    debugInfo.trueLine = s.trueLine;
    if (s.contentY == null) {
      controller.ingestEstimate({ lineIndex: null, confidence: 0, timestamp: now, source: "webcam" });
      debugInfo.rawY = null;
    } else {
      const est = estimator.update(s.contentY, now);
      controller.ingestEstimate(est);
      debugInfo.rawY = s.contentY;
    }
    debugInfo.predictedLine = reader.getActiveLine();
    debugInfo.framesTotal += 1;
    if (reader.getActiveLine() === s.trueLine) debugInfo.framesOn += 1;
    if (s.done) {
      const pct = Math.round((100 * debugInfo.framesOn) / Math.max(1, debugInfo.framesTotal));
      stopSimulation();
      setMessage(`Preview done — the window stayed on the reader's line ${pct}% of the time.`);
    }
  }, DETECT_INTERVAL_MS);
}

function stopSimulation() {
  if (simTimer) { clearInterval(simTimer); simTimer = null; }
  // Restore the controller to the app's real mode; leave the window where it is.
  controller.setMode(store.getState().mode);
  controller.setEnabled(store.getState().mode === "auto-webcam");
  if (!prefs().webcamEnabled) store.setTracking({ state: "off", confidence: 0, source: null });
  if (!debugParam) hud.hide();
}

// ---- document loading ----------------------------------------------------
function loadDocument(doc) {
  stopAutoScroll();
  stopReadAloud();
  store.setDocument(doc);
  reader.render(doc, prefs());          // fires onReflow -> centers + lineCount
  setActiveLine(0, { smooth: false });
  if (store.getState().mode === "auto-scroll") startAutoScroll();
}

// ---- read aloud (text-to-speech) ----------------------------------------
// Speaks the document one VISUAL LINE at a time, moving the reading window to
// each line as it is spoken, so audio and highlight stay in lockstep. A token
// invalidates any late onend/onerror from a cancelled utterance, so stopping or
// re-anchoring never triggers a stray advance.
let reading = false;
let readIndex = 0;
let readToken = 0;

function toggleReadAloud(on) {
  if (on) startReadAloud();
  else stopReadAloud();
}

function startReadAloud() {
  if (reading) return;
  if (!tts.isSupported()) { setMessage("Read-aloud isn't supported in this browser."); controls.setReadingState(false); return; }
  const lm = reader.getLineMap();
  if (!lm.length) { setMessage("Load a document first to read it aloud."); controls.setReadingState(false); return; }
  stopAutoScroll();
  reading = true;
  readToken += 1;
  readIndex = reader.getActiveLine();
  controls.setReadingState(true);
  setMessage("Reading aloud…");
  speakCurrentLine(readToken);
}

function speakCurrentLine(token) {
  if (!reading || token !== readToken) return;
  const lm = reader.getLineMap();
  if (readIndex >= lm.length) { stopReadAloud(); setMessage("Finished reading."); return; }

  reader.setActiveLine(readIndex, { smooth: true });
  store.setActiveLine(reader.getActiveLine(), "tts");

  const text = (lm[readIndex] && lm[readIndex].text) || "";
  if (!text.trim()) { readIndex += 1; speakCurrentLine(token); return; }

  const p = prefs();
  tts.speak(text, {
    rate: Number(p.ttsRate) || 1,
    voiceName: p.ttsVoice || "",
    onend: () => {
      if (!reading || token !== readToken) return;
      readIndex += 1;
      speakCurrentLine(token);
    },
    onerror: () => {
      if (!reading || token !== readToken) return;
      readIndex += 1;
      speakCurrentLine(token);
    },
  });
}

function stopReadAloud() {
  if (!reading) return;
  reading = false;
  readToken += 1;            // invalidate any pending onend from the cancel
  tts.cancel();
  controls.setReadingState(false);
}

// User moved the line (keys/click) while reading → keep reading from the new
// line instead of fighting the manual move.
function resyncReadAloud() {
  if (!reading) return;
  readToken += 1;
  tts.cancel();
  readIndex = reader.getActiveLine();
  speakCurrentLine(readToken);
}

function setActiveLine(index, opts) {
  reader.setActiveLine(index, opts || {});
  store.setActiveLine(reader.getActiveLine(), "init");
}

// ---- preferences ---------------------------------------------------------
function handlePrefsChange(partial) {
  store.setPrefs(partial);
  reader.applyPrefs(prefs());           // live typography/theme; recomputes LineMap
  savePrefs(store.getState().prefs);

  if (Object.prototype.hasOwnProperty.call(partial, "rememberCalibration")) {
    if (!partial.rememberCalibration) clearCalibration();
    else if (calibrator && calibrator.w) saveCalibration(calibrator.toJSON());
  }
  if (Object.prototype.hasOwnProperty.call(partial, "mode")) setMode(partial.mode);
  if (Object.prototype.hasOwnProperty.call(partial, "webcamEnabled")) {
    handleToggleWebcam(partial.webcamEnabled);
  }
}

// ---- mode ----------------------------------------------------------------
function setMode(mode) {
  store.setMode(mode);
  store.setPrefs({ mode });
  savePrefs(store.getState().prefs);
  controller.setMode(mode);

  if (mode === "auto-scroll") startAutoScroll(); else stopAutoScroll();

  if (mode === "auto-webcam" && !prefs().webcamEnabled) {
    handleToggleWebcam(true);           // asking for webcam mode implies enabling the webcam
  }
  if (mode !== "auto-webcam") controller.setEnabled(mode === "auto-webcam");
}

function cycleMode() {
  const order = ["manual", "auto-scroll", "auto-webcam"];
  const cur = store.getState().mode;
  setMode(order[(order.indexOf(cur) + 1) % order.length]);
}

// ---- auto-scroll (no webcam) --------------------------------------------
function startAutoScroll() {
  stopAutoScroll();
  stopReadAloud();
  const step = () => {
    if (store.getState().mode !== "auto-scroll") return;
    const lm = reader.getLineMap();
    const i = reader.getActiveLine();
    if (i >= lm.length - 1) { stopAutoScroll(); return; }
    const next = i + 1;
    reader.setActiveLine(next, { smooth: true });
    store.setActiveLine(next, "auto");
    autoScrollTimer = setTimeout(step, lineDurationMs(lm[next]));
  };
  const lm = reader.getLineMap();
  autoScrollTimer = setTimeout(step, lineDurationMs(lm[reader.getActiveLine()]));
}

function lineDurationMs(lineEntry) {
  const words = ((lineEntry && lineEntry.text) || "").trim().split(/\s+/).filter(Boolean).length || 6;
  const wpm = Number(prefs().autoScrollWpm) || 200;
  return Math.max(600, (words / wpm) * 60000);
}

function stopAutoScroll() {
  if (autoScrollTimer) { clearTimeout(autoScrollTimer); autoScrollTimer = null; }
}

// ---- webcam lifecycle ----------------------------------------------------
async function handleToggleWebcam(enabled) {
  store.setPrefs({ webcamEnabled: !!enabled });
  savePrefs(store.getState().prefs);
  if (enabled) await enableWebcam().catch(reportError);
  else disableWebcam();
}

async function enableWebcam() {
  stopReadAloud();
  setMessage("Starting camera…");
  store.setTracking({ state: "initializing", confidence: 0, source: "webcam" });
  videoEl.classList.add("show");
  camera = createCamera();
  faceMesh = createFaceMesh();

  try {
    await camera.start(videoEl);
  } catch {
    failWebcam(camera.error || "Camera unavailable.");
    return;
  }
  store.setCamera({ available: true, error: null });

  try {
    await faceMesh.load();
  } catch {
    failWebcam("Could not load the face model (offline?). Reading still works manually.");
    return;
  }

  // Reuse remembered calibration only if the user opted in.
  if (prefs().rememberCalibration) {
    const saved = loadCalibration();
    if (saved && Array.isArray(saved.weights)) {
      calibrator = Calibrator.fromJSON(saved);
      store.setCalibration({ ready: true, residualStd: saved.residualStd ?? null });
    }
  }

  controller.setEnabled(true);
  controller.setMode("auto-webcam");
  store.setMode("auto-webcam");
  store.setPrefs({ mode: "auto-webcam" });

  startDetectLoop();

  if (!calibrator || !calibrator.w) await calibrate();  // first-time: guide calibration
  else store.setTracking({ state: "active", confidence: 0, source: "webcam" });
}

function failWebcam(message) {
  store.setCamera({ available: false, error: message });
  setMessage(message);
  disableWebcam();
}

function disableWebcam() {
  stopDetectLoop();
  if (camera) camera.stop();
  videoEl.classList.remove("show");
  controller.setEnabled(false);
  store.setTracking({ state: "off", confidence: 0, source: null });
  // Fall back to manual so the user keeps full control.
  if (store.getState().mode === "auto-webcam") {
    store.setMode("manual");
    store.setPrefs({ mode: "manual" });
    controller.setMode("manual");
  }
  store.setPrefs({ webcamEnabled: false });
  savePrefs(store.getState().prefs);
}

async function calibrate() {
  if (!camera || !camera.available || !faceMesh) return;
  calibrating = true;
  store.setTracking({ state: "calibrating", confidence: 0, source: "webcam" });
  let c = null;
  try {
    c = await runCalibration({ videoEl, faceMesh, overlayEl: calibOverlay });
  } catch {
    c = null;
  }
  calibrating = false;

  if (c && c.w) {
    calibrator = c;
    store.setCalibration({ ready: true, residualStd: c.residualStd });
    if (prefs().rememberCalibration) saveCalibration(c.toJSON());
    // Match the estimator's observation noise to the measured calibration
    // error, so a noisy calibration is trusted less (more prior-driven) and a
    // tight one is trusted more. Rebuild with current centers, then re-anchor.
    rebuildEstimator(c.residualStd);
    setMessage("");
    store.setTracking({ state: "active", confidence: 0, source: "webcam" });
  } else {
    // Couldn't capture enough (no face / bad lighting) — hold in manual, no error tone.
    setMessage("Calibration didn't capture enough. Check your lighting and that your face is centered, then try Calibrate again.");
    store.setTracking({ state: "paused", confidence: 0, source: "webcam" });
  }
}

// ---- detection loop (throttled, visibility-aware) ------------------------
function startDetectLoop() {
  stopDetectLoop();
  detectTimer = setInterval(detectTick, DETECT_INTERVAL_MS);
}

function stopDetectLoop() {
  if (detectTimer) { clearInterval(detectTimer); detectTimer = null; }
}

function detectTick() {
  const now = (typeof performance !== "undefined" ? performance.now() : Date.now());
  controller.tick(now);

  if (calibrating) return;                          // calibration owns the camera then
  if (typeof document !== "undefined" && document.hidden) return; // back off when tab hidden
  if (!camera || !camera.available || !calibrator || !calibrator.w) return;

  let features = null;
  try { features = faceMesh.detect(videoEl, now); } catch { features = null; }

  if (features) {
    const rawY = calibrator.predict(features);          // full-window viewport Y
    if (rawY != null && Number.isFinite(rawY)) {
      const contentY = reader.clientYToContentY(rawY);  // reconcile with LineMap coords (QA #2)
      const est = estimator.update(contentY, now);
      controller.ingestEstimate(est);
      debugInfo.mode = "live";
      debugInfo.rawY = contentY;
      debugInfo.predictedLine = reader.getActiveLine();
      return;
    }
  }
  // No usable face this frame (blink / look-away / lost tracking): feed an
  // explicit low-confidence signal so the controller holds, then pauses —
  // it must never guess from a stale reading.
  controller.ingestEstimate({ lineIndex: null, confidence: 0, timestamp: now, source: "webcam" });
  debugInfo.mode = "live";
  debugInfo.rawY = null;
  debugInfo.predictedLine = reader.getActiveLine();
}

// ---- errors --------------------------------------------------------------
function reportError(err) {
  // Non-fatal: the manual reader keeps working regardless.
  console.warn("[Lexline]", err && err.message ? err.message : err);
}

// ---- boot ----------------------------------------------------------------
reader.render(store.getState().document, prefs());
setActiveLine(0, { smooth: false });
if (store.getState().mode === "auto-scroll") startAutoScroll();

// Pause the detect loop while the tab is hidden; resume when visible.
document.addEventListener("visibilitychange", () => {
  if (!camera || !camera.available) return;
  if (document.hidden) stopDetectLoop();
  else if (!detectTimer && prefs().webcamEnabled) startDetectLoop();
});
