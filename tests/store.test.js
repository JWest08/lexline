// tests/store.test.js — QA
// src/state/store.js: minimal synchronous store. Covers subscribe/notify with
// (state, prevState), each action method's merge semantics, and unsubscribe.

import { test } from "node:test";
import assert from "node:assert/strict";
import { createStore } from "../src/state/store.js";

function baseState() {
  return {
    document: null,
    activeLine: 0,
    lineCount: 0,
    mode: "manual",
    prefs: { theme: "light", fontSizePx: 20 },
    tracking: { state: "off", confidence: 0, source: null },
    camera: { available: false, error: null },
    calibration: { ready: false, residualStd: null },
  };
}

test("getState returns the current state; unrelated keys untouched by an action", () => {
  const store = createStore(baseState());
  store.setActiveLine(4, "manual");
  const s = store.getState();
  assert.equal(s.activeLine, 4);
  assert.equal(s.mode, "manual");
  assert.deepEqual(s.prefs, { theme: "light", fontSizePx: 20 });
});

test("subscribe: listener is called with (state, prevState) on every action", () => {
  const store = createStore(baseState());
  const calls = [];
  store.subscribe((state, prevState) => calls.push({ state, prevState }));

  store.setActiveLine(2, "manual");

  assert.equal(calls.length, 1);
  assert.equal(calls[0].state.activeLine, 2);
  assert.equal(calls[0].prevState.activeLine, 0);
  // prevState must be the actual prior state object (or an equivalent snapshot),
  // not mutated to match the new state.
  assert.notEqual(calls[0].state, calls[0].prevState);
});

test("unsubscribe stops further notifications", () => {
  const store = createStore(baseState());
  let count = 0;
  const unsubscribe = store.subscribe(() => { count += 1; });

  store.setActiveLine(1, "manual");
  assert.equal(count, 1);

  unsubscribe();
  store.setActiveLine(2, "manual");
  assert.equal(count, 1, "listener should not fire after unsubscribe");
});

test("multiple subscribers all receive notifications independently", () => {
  const store = createStore(baseState());
  let a = 0, b = 0;
  const unsubA = store.subscribe(() => { a += 1; });
  store.subscribe(() => { b += 1; });

  store.setMode("auto-scroll");
  assert.equal(a, 1);
  assert.equal(b, 1);

  unsubA();
  store.setMode("manual");
  assert.equal(a, 1, "unsubscribed listener frozen");
  assert.equal(b, 2, "remaining listener keeps receiving");
});

test("setDocument / setLineCount / setMode shallow-merge top-level keys", () => {
  const store = createStore(baseState());
  const doc = { paragraphs: [{ text: "hi" }], meta: { title: "t", source: "text" } };
  store.setDocument(doc);
  assert.equal(store.getState().document, doc);

  store.setLineCount(42);
  assert.equal(store.getState().lineCount, 42);

  store.setMode("auto-webcam");
  assert.equal(store.getState().mode, "auto-webcam");
});

test("setTracking / setCamera / setCalibration merge into their nested object, preserving sibling keys", () => {
  const store = createStore(baseState());

  store.setTracking({ state: "active" });
  assert.deepEqual(store.getState().tracking, { state: "active", confidence: 0, source: null });

  store.setTracking({ confidence: 0.8, source: "webcam" });
  assert.deepEqual(store.getState().tracking, { state: "active", confidence: 0.8, source: "webcam" });

  store.setCamera({ available: true });
  assert.deepEqual(store.getState().camera, { available: true, error: null });

  store.setCalibration({ ready: true, residualStd: 3.2 });
  assert.deepEqual(store.getState().calibration, { ready: true, residualStd: 3.2 });
});

test("setPrefs merges into prefs without clobbering unrelated prefs keys", () => {
  const store = createStore(baseState());
  store.setPrefs({ theme: "dark" });
  assert.deepEqual(store.getState().prefs, { theme: "dark", fontSizePx: 20 });

  store.setPrefs({ fontSizePx: 24 });
  assert.deepEqual(store.getState().prefs, { theme: "dark", fontSizePx: 24 });
});

test("nested setters do not mutate the previous state object (immutable snapshots)", () => {
  const store = createStore(baseState());
  const prev = store.getState();
  store.setTracking({ state: "paused" });
  assert.equal(prev.tracking.state, "off", "old snapshot must remain unchanged");
  assert.equal(store.getState().tracking.state, "paused");
});
