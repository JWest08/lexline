// src/state/store.js — Interaction & State
//
// Minimal, deterministic, synchronous store. No external deps.
// Must import cleanly in plain Node (no window/localStorage at import time).
//
// State shape:
// {
//   document, activeLine, lineCount, mode, prefs,
//   tracking: { state, confidence, source },
//   camera: { available, error },
//   calibration: { ready, residualStd }
// }

/**
 * @param {object} initialState
 * @returns {object} store
 */
export function createStore(initialState) {
  let state = { ...initialState };
  const listeners = new Set();

  function getState() {
    return state;
  }

  function subscribe(listener) {
    listeners.add(listener);
    return function unsubscribe() {
      listeners.delete(listener);
    };
  }

  // Shallow-merge `patch` into top-level state, notify subscribers with (state, prevState).
  function set(patch) {
    const prevState = state;
    state = { ...state, ...patch };
    for (const listener of listeners) {
      listener(state, prevState);
    }
  }

  // Shallow-merge `patch` into a nested top-level key (e.g. "tracking"), notify subscribers.
  function setNested(key, patch) {
    const prevState = state;
    state = { ...state, [key]: { ...state[key], ...patch } };
    for (const listener of listeners) {
      listener(state, prevState);
    }
  }

  function setDocument(document) {
    set({ document });
  }

  function setActiveLine(index, source) {
    set({ activeLine: index });
  }

  function setLineCount(n) {
    set({ lineCount: n });
  }

  function setMode(mode) {
    set({ mode });
  }

  function setTracking(patch) {
    setNested("tracking", patch);
  }

  function setCamera(patch) {
    setNested("camera", patch);
  }

  function setCalibration(patch) {
    setNested("calibration", patch);
  }

  function setPrefs(partialPrefs) {
    setNested("prefs", partialPrefs);
  }

  return {
    getState,
    subscribe,
    setDocument,
    setActiveLine,
    setLineCount,
    setMode,
    setTracking,
    setCamera,
    setCalibration,
    setPrefs,
  };
}

// Trivial self-check (not a substitute for QA's tests):
// const s = createStore({ activeLine: 0, prefs: { theme: "light" } });
// let seen = null;
// s.subscribe((state, prev) => { seen = [state, prev]; });
// s.setPrefs({ theme: "dark" });
// console.assert(s.getState().prefs.theme === "dark");
// console.assert(seen[1].prefs.theme === "light");
