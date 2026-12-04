// tests/trackingPipeline.test.js — end-to-end tracking behavior.
//
// Guards the accuracy work done on 2026-09-20: the frame-rate/pace-matched
// transition prior and the drift-correction fix (driftAlpha lowered from 0.02
// to 0.006). These run the SAME modules the app wires together — simReader ->
// LineEstimator -> readingController — so a regression here means real tracking
// got worse, not just a unit changed.

import { test } from "node:test";
import assert from "node:assert/strict";
import { createSimReader } from "../src/tracking/simReader.js";
import { LineEstimator } from "../src/tracking/estimator.js";
import { createReadingController } from "../src/tracking/readingController.js";

const DT = 80; // detect interval used by the app (~12.5 Hz)

function centersOf(n, spacing = 40, top = 40) {
  return Array.from({ length: n }, (_, i) => top + i * spacing);
}

// Mirror app.js estimatorOpts(): a prior matched to frame rate + reading pace.
function estimatorOpts(centers, wpm = 220) {
  const spacing = centers.length > 1 ? Math.abs(centers[1] - centers[0]) : 30;
  const framesPerLine = Math.max(3, (9 / wpm) * 60000 / DT);
  const fwd1 = 1 / framesPerLine;
  return {
    transition: { stay: 1 - (fwd1 + fwd1 * 0.15 + fwd1 * 0.4), fwd1, fwd2: fwd1 * 0.15, back: fwd1 * 0.4 },
    sigma: spacing * 1.3,
  };
}

function fakeStore(lineCount) {
  let s = { activeLine: 0, lineCount, mode: "auto-webcam", tracking: { state: "active", confidence: 0 } };
  return {
    getState: () => s,
    setActiveLine: (i) => { s = { ...s, activeLine: i }; },
    setTracking: (p) => { s = { ...s, tracking: { ...s.tracking, ...p } }; },
  };
}

test("simReader is deterministic for a given seed", () => {
  const c = centersOf(20);
  const a = createSimReader(c, { seed: 42 });
  const b = createSimReader(c, { seed: 42 });
  let t = 0;
  for (let i = 0; i < 100; i++) {
    t += DT;
    assert.deepEqual(a.step(t), b.step(t));
  }
});

test("REGRESSION (drift-lag bug): perfect gaze tracks the line near-exactly", () => {
  // The 0.02 drift-correction default made this fail badly (estimate lagged
  // further and further behind even on noise-free input). With the fix it must
  // stay locked on.
  const c = centersOf(20);
  const sim = createSimReader(c, { seed: 1, wpm: 220, noiseFrac: 0, driftPerSec: 0, spikeProb: 0, faceLossProb: 0, regressionProb: 0 });
  const est = new LineEstimator(c, estimatorOpts(c));
  est.reset(0);
  let t = 0, within1 = 0, tot = 0;
  for (let i = 0; i < 400; i++) {
    t += DT;
    const s = sim.step(t);
    const e = est.update(s.contentY, t);
    tot++;
    if (Math.abs(e.lineIndex - s.trueLine) <= 1) within1++;
    if (s.done) break;
  }
  const pct = within1 / tot;
  assert.ok(pct >= 0.95, `perfect-gaze within-1 accuracy should be ~100%, got ${(pct * 100).toFixed(0)}%`);
});

test("realistic noisy gaze: end-to-end stays close and never jumps wildly", () => {
  // Full pipeline (estimator + controller) on realistic noise + mild drift.
  // We assert two things that matter to a reader: it broadly keeps up
  // (within-1 most of the time) and it never makes a big disorienting jump.
  const c = centersOf(25);
  let maxJump = 0, within1 = 0, tot = 0;
  const seeds = 8;
  for (let sd = 1; sd <= seeds; sd++) {
    const sim = createSimReader(c, { seed: sd * 13 + 1, wpm: 220, driftPerSec: 0.03 });
    let prev = 0;
    const est = new LineEstimator(c, estimatorOpts(c));
    est.reset(0);
    const store = fakeStore(c.length);
    const ctl = createReadingController({
      store,
      onMove: (i) => { const j = Math.abs(i - prev); if (j > maxJump) maxJump = j; prev = i; },
      onAnchor: (l) => est.reset(l),
    });
    ctl.setEnabled(true);
    ctl.setMode("auto-webcam");
    let t = 0;
    for (let i = 0; i < 800; i++) {
      t += DT;
      ctl.tick(t);
      const s = sim.step(t);
      if (s.contentY == null) ctl.ingestEstimate({ lineIndex: null, confidence: 0, timestamp: t, source: "webcam" });
      else ctl.ingestEstimate(est.update(s.contentY, t));
      tot++;
      if (Math.abs(store.getState().activeLine - s.trueLine) <= 1) within1++;
      if (s.done) break;
    }
  }
  const pct = within1 / tot;
  assert.ok(pct >= 0.65, `realistic within-1 accuracy should be >=65%, got ${(pct * 100).toFixed(0)}%`);
  assert.ok(maxJump <= 3, `controller must clamp jumps; max single move was ${maxJump} lines`);
});

test("face loss holds position instead of guessing (no move on null estimates)", () => {
  const c = centersOf(15);
  let moved = false;
  const est = new LineEstimator(c, estimatorOpts(c));
  est.reset(5);
  const store = fakeStore(c.length);
  store.setActiveLine(5);
  const ctl = createReadingController({ store, onMove: () => { moved = true; }, onAnchor: (l) => est.reset(l) });
  ctl.setEnabled(true);
  ctl.setMode("auto-webcam");
  let t = 0;
  for (let i = 0; i < 40; i++) {
    t += DT;
    ctl.tick(t);
    ctl.ingestEstimate({ lineIndex: null, confidence: 0, timestamp: t, source: "webcam" });
  }
  assert.equal(moved, false, "no movement should occur while the face is lost");
  assert.equal(store.getState().activeLine, 5, "position held");
  assert.ok(["low_confidence", "paused"].includes(store.getState().tracking.state), "state reflects the hold");
});
