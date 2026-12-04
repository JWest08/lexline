// src/state/preferences.js — Interaction & State
//
// Persistence for Prefs and (optional, opt-in) calibration model.
// Node-importable: guards `typeof localStorage` before any use, and every
// localStorage access is wrapped in try/catch so it never throws
// (private browsing, blocked storage, quota errors, plain Node, etc).
//
// NOTE on calibration consent: saveCalibration() itself just writes to
// storage unconditionally. It is the caller's (app.js's) job to only invoke
// saveCalibration() when prefs.rememberCalibration is true. This keeps this
// module simple and free of cross-cutting concerns.

const PREFS_KEY = "lexline.prefs";
const CALIBRATION_KEY = "lexline.calibration";

export const DEFAULT_PREFS = {
  fontFamily: "OpenDyslexic, Verdana, Arial, sans-serif",
  fontSizePx: 20,
  lineSpacing: 1.8,
  letterSpacingEm: 0.05,
  textWidthCh: 60,
  theme: "cream", // "light" | "dark" | "cream"
  highlightOpacity: 1,
  windowLines: 0, // context lines shown around active line
  dimOpacity: 0.35,
  activeLineDyslexicFont: false, // render the active line in a dyslexia-friendly font

  autoScrollWpm: 200,
  mode: "manual", // "manual" | "auto-scroll" | "auto-webcam"
  webcamEnabled: false,
  rememberCalibration: false,

  ttsRate: 1.0, // read-aloud speed multiplier (0.5–1.5)
  ttsVoice: "", // read-aloud voice name ("" = device default)
};

function hasLocalStorage() {
  try {
    return typeof localStorage !== "undefined" && localStorage !== null;
  } catch {
    return false;
  }
}

/**
 * Loads prefs from localStorage, merged over DEFAULT_PREFS. Never throws.
 * @returns {object} prefs
 */
export function loadPrefs() {
  if (!hasLocalStorage()) return { ...DEFAULT_PREFS };
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return { ...DEFAULT_PREFS };
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return { ...DEFAULT_PREFS };
    return { ...DEFAULT_PREFS, ...parsed };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

/**
 * Best-effort save of prefs to localStorage. Wrapped in try/catch.
 * @param {object} prefs
 */
export function savePrefs(prefs) {
  if (!hasLocalStorage()) return;
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // ignore (quota exceeded, private mode, blocked storage, etc.)
  }
}

/**
 * Loads a stored calibration model, if any.
 * @returns {{weights:*, residualStd:number}|null}
 */
export function loadCalibration() {
  if (!hasLocalStorage()) return null;
  try {
    const raw = localStorage.getItem(CALIBRATION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    return parsed;
  } catch {
    return null;
  }
}

/**
 * Best-effort save of a calibration model. Writes unconditionally;
 * callers must only call this when the user opted in
 * (prefs.rememberCalibration === true).
 * @param {{weights:*, residualStd:number}} model
 */
export function saveCalibration(model) {
  if (!hasLocalStorage()) return;
  try {
    localStorage.setItem(CALIBRATION_KEY, JSON.stringify(model));
  } catch {
    // ignore
  }
}

/**
 * Removes any stored calibration model. Never throws.
 */
export function clearCalibration() {
  if (!hasLocalStorage()) return;
  try {
    localStorage.removeItem(CALIBRATION_KEY);
  } catch {
    // ignore
  }
}

// Trivial self-check (not a substitute for QA's tests):
// console.assert(loadPrefs().theme === DEFAULT_PREFS.theme); // no storage in Node -> defaults
// savePrefs({ ...DEFAULT_PREFS, theme: "dark" }); // no-op in Node, doesn't throw
