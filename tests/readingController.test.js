// tests/readingController.test.js — QA
// src/tracking/readingController.js is the policy layer: state machine over
// active/low_confidence/paused, jump clamping, and manual-always-wins.
// Tested here with a fake store (tests/helpers/fakeStore.js) and a captured
// onMove call log, per docs/ARCHITECTURE.md's testing strategy.

import { test } from "node:test";
import assert from "node:assert/strict";
import { createReadingController, DEFAULT_THRESHOLDS } from "../src/tracking/readingController.js";
import { createFakeStore } from "./helpers/fakeStore.js";

function makeController(overrides = {}) {
  const store = createFakeStore({ activeLine: 0, lineCount: 20, mode: "auto-webcam" });
  const moves = [];
  const anchors = [];
  const controller = createReadingController({
    store,
    onMove: (index, opts) => moves.push({ index, opts }),
    onAnchor: (index) => anchors.push(index),
    ...overrides,
  });
  controller.setEnabled(true);
  controller.setMode("auto-webcam");
  // Seed the controller's internal clock with a small, deterministic timestamp
  // before any test-specific interaction. Without this, a manualMove() as the
  // very FIRST call falls back to the constructor's `Date.now()` baseline
  // (wall-clock epoch ms, ~1.7e12) for its grace-period deadline, while every
  // other timestamp in this suite (and in the real app, via performance.now())
  // is a small number — see tests/knownIssues.test.js for the resulting
  // clock-domain bug this helper deliberately steers normal tests away from.
  controller.tick(0);
  return { store, moves, anchors, controller };
}

test("low-confidence estimate holds position (no move) and sets state low_confidence", () => {
  const { store, moves, controller } = makeController();
  controller.ingestEstimate({ lineIndex: 5, confidence: DEFAULT_THRESHOLDS.low - 0.01, timestamp: 100 });
  assert.equal(moves.length, 0, "should not move on a low-confidence estimate");
  assert.equal(store.getState().activeLine, 0);
  assert.equal(store.getState().tracking.state, "low_confidence");
});

test("sustained low confidence + tick() past pauseAfterMs escalates to paused", () => {
  const { store, controller } = makeController();
  controller.ingestEstimate({ lineIndex: 5, confidence: 0.1, timestamp: 0 });
  assert.equal(store.getState().tracking.state, "low_confidence");

  // Not yet past the timeout.
  controller.tick(DEFAULT_THRESHOLDS.pauseAfterMs - 100);
  assert.equal(store.getState().tracking.state, "low_confidence");

  // Past the timeout with no recovering estimate in between.
  controller.tick(DEFAULT_THRESHOLDS.pauseAfterMs + 100);
  assert.equal(store.getState().tracking.state, "paused");
});

test("tick() alone (no estimates ever arriving) still escalates low_confidence to paused", () => {
  const { store, controller } = makeController();
  controller.ingestEstimate({ lineIndex: 5, confidence: 0.05, timestamp: 0 });
  assert.equal(store.getState().tracking.state, "low_confidence");
  controller.tick(2000); // face-loss: no further estimates, only clock ticks
  assert.equal(store.getState().tracking.state, "paused");
});

test("manual move ALWAYS overrides and wins even mid-low-confidence / while paused", () => {
  const { store, moves, controller } = makeController();
  controller.ingestEstimate({ lineIndex: 5, confidence: 0.05, timestamp: 0 });
  controller.tick(5000); // escalate to paused
  assert.equal(store.getState().tracking.state, "paused");

  controller.manualMove(1);

  assert.equal(store.getState().activeLine, 1, "manual move must apply even while paused/low-confidence");
  assert.equal(moves.length, 1);
  assert.equal(moves[0].index, 1);
  assert.equal(store._history.setActiveLine.at(-1).source, "manual");
});

test("manual move wins over an estimate that arrives in the same instant (grace period ignores estimates after)", () => {
  const { store, controller } = makeController();
  controller.manualMove(3);
  assert.equal(store.getState().activeLine, 3);

  // An auto estimate arriving immediately after (within manualGraceMs) must be ignored.
  controller.ingestEstimate({ lineIndex: 9, confidence: 0.99, timestamp: 1 });
  assert.equal(store.getState().activeLine, 3, "estimate during manual grace period must be ignored");

  // After the grace period elapses, estimates are honored again.
  controller.ingestEstimate({
    lineIndex: 4,
    confidence: 0.99,
    timestamp: DEFAULT_THRESHOLDS.manualGraceMs + 10,
  });
  assert.equal(store.getState().activeLine, 4);
});

test("manualGrace ignores estimates arriving strictly before the grace window ends", () => {
  const { store, controller } = makeController();
  controller.manualMove(2); // grace until t = manualGraceMs (from clock baseline advanced to manual's timestamp)
  const justBefore = DEFAULT_THRESHOLDS.manualGraceMs - 1;
  controller.ingestEstimate({ lineIndex: 9, confidence: 0.99, timestamp: justBefore });
  assert.equal(store.getState().activeLine, 2, "estimate just before grace expiry must still be ignored");
});

test("jump clamping: a single normal-confidence estimate never moves more than maxJump lines", () => {
  const { store, moves, controller } = makeController();
  // Confidence is high but below veryHigh -> only maxJump (default 1) allowed.
  controller.ingestEstimate({ lineIndex: 15, confidence: DEFAULT_THRESHOLDS.high + 0.01, timestamp: 0 });
  assert.equal(store.getState().activeLine, DEFAULT_THRESHOLDS.maxJump);
  assert.equal(moves.length, 1);
  assert.equal(moves[0].index, DEFAULT_THRESHOLDS.maxJump);
});

test("jump clamping: very-high confidence allows the larger maxJumpConfident jump, but no more", () => {
  const { store, controller } = makeController();
  controller.ingestEstimate({ lineIndex: 15, confidence: DEFAULT_THRESHOLDS.veryHigh + 0.01, timestamp: 0 });
  assert.equal(store.getState().activeLine, DEFAULT_THRESHOLDS.maxJumpConfident);
});

test("jump clamping never exceeds maxJumpConfident even for an extreme estimate far past line bounds", () => {
  const { store, controller } = makeController();
  controller.ingestEstimate({ lineIndex: 999, confidence: 1, timestamp: 0 });
  assert.equal(store.getState().activeLine, DEFAULT_THRESHOLDS.maxJumpConfident);
});

test("recovery needs recoverFrames consecutive high-confidence estimates before leaving low_confidence", () => {
  const { store, moves, controller } = makeController();
  controller.ingestEstimate({ lineIndex: 5, confidence: 0.1, timestamp: 0 });
  assert.equal(store.getState().tracking.state, "low_confidence");

  const highConf = DEFAULT_THRESHOLDS.high + 0.01;
  for (let i = 1; i < DEFAULT_THRESHOLDS.recoverFrames; i++) {
    controller.ingestEstimate({ lineIndex: 1, confidence: highConf, timestamp: i * 10 });
    assert.equal(
      store.getState().tracking.state,
      "low_confidence",
      `should still be low_confidence before ${DEFAULT_THRESHOLDS.recoverFrames} consecutive high frames (frame ${i})`
    );
  }
  // No movement should have happened yet either -- state hasn't recovered to "active".
  assert.equal(moves.length, 0, "must not move while still recovering (state not yet active)");

  // The Nth consecutive high-confidence frame completes recovery.
  controller.ingestEstimate({
    lineIndex: 1,
    confidence: highConf,
    timestamp: DEFAULT_THRESHOLDS.recoverFrames * 10,
  });
  assert.equal(store.getState().tracking.state, "active");
});

test("recovery counter resets if a high-confidence streak is broken by a low-confidence frame", () => {
  const { store, controller } = makeController();
  controller.ingestEstimate({ lineIndex: 5, confidence: 0.1, timestamp: 0 });
  const highConf = DEFAULT_THRESHOLDS.high + 0.01;
  controller.ingestEstimate({ lineIndex: 1, confidence: highConf, timestamp: 10 });
  controller.ingestEstimate({ lineIndex: 1, confidence: 0.1, timestamp: 20 }); // breaks the streak
  controller.ingestEstimate({ lineIndex: 1, confidence: highConf, timestamp: 30 });
  controller.ingestEstimate({ lineIndex: 1, confidence: highConf, timestamp: 40 });
  // Only 2 consecutive highs since the break; recoverFrames default is 3.
  assert.equal(store.getState().tracking.state, "low_confidence");
});

test("estimates are ignored entirely while disabled or not in auto-webcam mode", () => {
  const { store, moves, controller } = makeController();
  controller.setEnabled(false);
  controller.ingestEstimate({ lineIndex: 5, confidence: 1, timestamp: 0 });
  assert.equal(moves.length, 0);
  assert.equal(store.getState().activeLine, 0);

  controller.setEnabled(true);
  controller.setMode("manual");
  controller.ingestEstimate({ lineIndex: 5, confidence: 1, timestamp: 1 });
  assert.equal(moves.length, 0);
});

test("manualJump resolves home/end/pageup/pagedown and clamps to valid line range", () => {
  const { store, controller } = makeController(); // lineCount 20 -> max index 19
  controller.manualJump("end");
  assert.equal(store.getState().activeLine, 19);
  controller.manualJump("home");
  assert.equal(store.getState().activeLine, 0);
  controller.manualJump("pagedown");
  assert.equal(store.getState().activeLine, DEFAULT_THRESHOLDS.pageSize);
  controller.manualJump("pageup");
  assert.equal(store.getState().activeLine, 0);
  // pageup past 0 clamps at 0, doesn't go negative.
  controller.manualJump("pageup");
  assert.equal(store.getState().activeLine, 0);
});

test("manualMove calls onAnchor to re-anchor the estimator's belief", () => {
  const { anchors, controller } = makeController();
  controller.manualMove(4);
  assert.deepEqual(anchors, [4]);
});

test("a null/undefined estimate is a safe no-op", () => {
  const { store, moves, controller } = makeController();
  assert.doesNotThrow(() => controller.ingestEstimate(null));
  assert.doesNotThrow(() => controller.ingestEstimate(undefined));
  assert.equal(moves.length, 0);
  assert.equal(store.getState().activeLine, 0);
});
