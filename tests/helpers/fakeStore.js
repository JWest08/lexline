// tests/helpers/fakeStore.js — QA
//
// Minimal fake implementing the slice of src/state/store.js's contract that
// src/tracking/readingController.js depends on (getState/setActiveLine/setTracking),
// plus enough of the rest (setMode) for convenience in tests. Deliberately NOT the
// real store, so these tests exercise readingController.js in isolation per
// docs/ARCHITECTURE.md's testing strategy (policy layer tested with store mocked).

export function createFakeStore(initial = {}) {
  let state = {
    activeLine: 0,
    lineCount: 10,
    mode: "auto-webcam",
    tracking: { state: "active", confidence: 0, source: null },
    ...initial,
  };
  const history = { setActiveLine: [], setTracking: [] };

  return {
    getState: () => state,
    setActiveLine(index, source) {
      history.setActiveLine.push({ index, source });
      state = { ...state, activeLine: index };
    },
    setTracking(patch) {
      history.setTracking.push(patch);
      state = { ...state, tracking: { ...state.tracking, ...patch } };
    },
    setMode(mode) {
      state = { ...state, mode };
    },
    _history: history,
  };
}
