// tests/preferences.test.js — QA
// src/state/preferences.js must be Node-importable and never throw even with
// no localStorage (confirmed absent in this Node runtime -- see module header
// guard `hasLocalStorage()`). Also exercises the storage-present path with a
// minimal in-memory fake localStorage installed on globalThis.

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_PREFS,
  loadPrefs,
  savePrefs,
  loadCalibration,
  saveCalibration,
  clearCalibration,
} from "../src/state/preferences.js";

test("no localStorage in this environment (sanity check for the tests below)", () => {
  assert.equal(typeof localStorage, "undefined");
});

test("loadPrefs() returns DEFAULT_PREFS (a copy) when there is no storage, and never throws", () => {
  const prefs = loadPrefs();
  assert.deepEqual(prefs, DEFAULT_PREFS);
  assert.notEqual(prefs, DEFAULT_PREFS, "should be a fresh copy, not the same object reference");
});

test("savePrefs()/loadCalibration()/saveCalibration()/clearCalibration() are no-ops without storage and never throw", () => {
  assert.doesNotThrow(() => savePrefs({ ...DEFAULT_PREFS, theme: "dark" }));
  assert.doesNotThrow(() => saveCalibration({ weights: [1, 2, 3], residualStd: 1.1 }));
  assert.doesNotThrow(() => clearCalibration());
  assert.equal(loadCalibration(), null);
});

test("loadPrefs() never throws on garbage input (guarded by a fake localStorage returning malformed JSON)", async () => {
  installFakeLocalStorage({ "lexline.prefs": "{not valid json" });
  try {
    const prefs = loadPrefs();
    assert.deepEqual(prefs, DEFAULT_PREFS);
  } finally {
    removeFakeLocalStorage();
  }
});

test("loadPrefs() merges stored partial prefs over DEFAULT_PREFS", () => {
  installFakeLocalStorage({ "lexline.prefs": JSON.stringify({ theme: "dark", fontSizePx: 28 }) });
  try {
    const prefs = loadPrefs();
    assert.equal(prefs.theme, "dark");
    assert.equal(prefs.fontSizePx, 28);
    // Untouched defaults still present.
    assert.equal(prefs.mode, DEFAULT_PREFS.mode);
    assert.equal(prefs.autoScrollWpm, DEFAULT_PREFS.autoScrollWpm);
  } finally {
    removeFakeLocalStorage();
  }
});

test("loadPrefs() falls back to defaults when stored value is valid JSON but not an object", () => {
  installFakeLocalStorage({ "lexline.prefs": JSON.stringify("just a string") });
  try {
    assert.deepEqual(loadPrefs(), DEFAULT_PREFS);
  } finally {
    removeFakeLocalStorage();
  }
});

test("savePrefs()/loadPrefs() round-trip through a fake localStorage", () => {
  installFakeLocalStorage({});
  try {
    savePrefs({ ...DEFAULT_PREFS, theme: "cream", fontSizePx: 30 });
    const prefs = loadPrefs();
    assert.equal(prefs.theme, "cream");
    assert.equal(prefs.fontSizePx, 30);
  } finally {
    removeFakeLocalStorage();
  }
});

test("loadCalibration()/saveCalibration()/clearCalibration() round-trip through a fake localStorage", () => {
  installFakeLocalStorage({});
  try {
    assert.equal(loadCalibration(), null);
    saveCalibration({ weights: [1, 2, 3], residualStd: 2.5 });
    assert.deepEqual(loadCalibration(), { weights: [1, 2, 3], residualStd: 2.5 });
    clearCalibration();
    assert.equal(loadCalibration(), null);
  } finally {
    removeFakeLocalStorage();
  }
});

test("a localStorage that throws on access (blocked storage / quota) never propagates", () => {
  const throwing = {
    getItem() { throw new Error("blocked"); },
    setItem() { throw new Error("blocked"); },
    removeItem() { throw new Error("blocked"); },
  };
  globalThis.localStorage = throwing;
  try {
    assert.doesNotThrow(() => {
      assert.deepEqual(loadPrefs(), DEFAULT_PREFS);
      savePrefs(DEFAULT_PREFS);
      assert.equal(loadCalibration(), null);
      saveCalibration({ weights: [], residualStd: 0 });
      clearCalibration();
    });
  } finally {
    removeFakeLocalStorage();
  }
});

// --- helpers ---------------------------------------------------------------

function installFakeLocalStorage(initial) {
  const data = new Map(Object.entries(initial));
  globalThis.localStorage = {
    getItem: (k) => (data.has(k) ? data.get(k) : null),
    setItem: (k, v) => { data.set(k, String(v)); },
    removeItem: (k) => { data.delete(k); },
  };
}

function removeFakeLocalStorage() {
  delete globalThis.localStorage;
}
