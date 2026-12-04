// tests/estimator.test.js — QA
// src/tracking/estimator.js LineEstimator: pure HMM over line indices.
// Covers: confidence bounds, monotonic-ish tracking of a rising rawY sweep,
// setLineCenters/reset(anchor) behavior, and the nearestLine baseline.

import { test } from "node:test";
import assert from "node:assert/strict";
import { LineEstimator, nearestLine } from "../src/tracking/estimator.js";

const CENTERS = [30, 60, 90, 120, 150, 180, 210, 240, 270, 300]; // 10 lines, 30px spacing

test("nearestLine: naive baseline correctness", () => {
  assert.equal(nearestLine(CENTERS, 30), 0);
  assert.equal(nearestLine(CENTERS, 300), 9);
  assert.equal(nearestLine(CENTERS, 0), 0); // clamps to closest, doesn't extrapolate
  assert.equal(nearestLine(CENTERS, 1000), 9);
  assert.equal(nearestLine(CENTERS, 74), 1); // |74-60|=14 < |74-90|=16 -> line1
  assert.equal(nearestLine(CENTERS, 76), 2); // |76-60|=16 > |76-90|=14 -> line2
  assert.equal(nearestLine([], 50), 0); // degenerate: no centers, returns default index
});

test("confidence is always within [0,1] across a full update sequence", () => {
  const est = new LineEstimator(CENTERS);
  let t = 0;
  for (let i = 0; i < 60; i++) {
    t += 80;
    const rawY = 30 + i * 5 + Math.sin(i) * 3; // deterministic wobble, no RNG
    const { confidence } = est.update(rawY, t);
    assert.ok(confidence >= 0 && confidence <= 1, `confidence ${confidence} out of range at i=${i}`);
  }
});

test("a rising rawY sweep advances lineIndex monotonically-ish (no backward jumps beyond noise)", () => {
  const est = new LineEstimator(CENTERS);
  let t = 0;
  let prevLine = 0;
  let sawBacktrack = 0;
  const lines = [];
  for (let i = 0; i < 50; i++) {
    t += 80;
    const rawY = 30 + i * 6; // steady rise from line0 through line9
    const { lineIndex } = est.update(rawY, t);
    lines.push(lineIndex);
    if (lineIndex < prevLine) sawBacktrack += 1;
    prevLine = lineIndex;
  }
  // Should reach the last line by the end of a monotonic rising sweep.
  assert.equal(lines[lines.length - 1], CENTERS.length - 1);
  // First index should start at (or very near) the first line.
  assert.ok(lines[0] <= 1);
  // "Monotonically-ish": allow the HMM's occasional single-step regress-prior
  // wobble, but it must not regularly backtrack.
  assert.ok(sawBacktrack <= 2, `expected few/no backtracks, saw ${sawBacktrack}`);
  // Never skips backward or forward by more than the transition prior allows
  // (fwd2=2 max per the default transition matrix).
  for (let i = 1; i < lines.length; i++) {
    assert.ok(Math.abs(lines[i] - lines[i - 1]) <= 2, `single-step jump too large at i=${i}: ${lines[i - 1]} -> ${lines[i]}`);
  }
});

test("update() on an empty estimator (no line centers) returns null lineIndex, 0 confidence, never throws", () => {
  const est = new LineEstimator([]);
  const result = est.update(123, 1000);
  assert.deepEqual(result, { lineIndex: null, confidence: 0, timestamp: 1000, source: "webcam" });
});

test("setLineCenters: changing line count resets belief to uniform; same count preserves shape", () => {
  const est = new LineEstimator(CENTERS);
  est.update(90, 80); // bias belief toward line 2
  const beliefBefore = Array.from(est.belief);

  // Same length -> belief array preserved as-is (not reset).
  est.setLineCenters(CENTERS.map((c) => c + 5));
  assert.deepEqual(Array.from(est.belief), beliefBefore);

  // Different length -> belief reset to uniform.
  const fewer = CENTERS.slice(0, 4);
  est.setLineCenters(fewer);
  assert.equal(est.belief.length, 4);
  for (const b of est.belief) assert.ok(Math.abs(b - 1 / 4) < 1e-9);
});

test("reset(): with no argument, belief goes uniform and drift clears", () => {
  const est = new LineEstimator(CENTERS);
  // Use a rawY consistently OFFSET from a line center (not exactly on it) so
  // the drift-correction residual (rawY - center) is nonzero; a single update
  // from a uniform prior may not yet cross confThreshold, so feed a short run.
  let t = 0;
  for (let i = 0; i < 5; i++) {
    t += 80;
    est.update(305, t); // 5px below line 9's true center (300)
  }
  assert.notEqual(est.drift, 0, "drift should have moved off zero after a confident run of updates");

  est.reset();
  assert.equal(est.drift, 0);
  for (const b of est.belief) assert.ok(Math.abs(b - 1 / CENTERS.length) < 1e-9);
});

test("reset(anchorLine): concentrates belief on the given line, clamped to valid range", () => {
  const est = new LineEstimator(CENTERS);
  est.reset(3);
  let maxIdx = 0, maxVal = -1;
  est.belief.forEach((v, i) => { if (v > maxVal) { maxVal = v; maxIdx = i; } });
  assert.equal(maxIdx, 3);
  assert.ok(maxVal > 0.8, "anchor line should hold the vast majority of belief mass");

  // Out-of-range anchors clamp instead of throwing or producing bad indices.
  est.reset(-5);
  assert.equal([...est.belief].indexOf(Math.max(...est.belief)), 0);
  est.reset(999);
  assert.equal([...est.belief].indexOf(Math.max(...est.belief)), CENTERS.length - 1);
});

test("reset(anchorLine) on a single-line estimator concentrates all belief on that line", () => {
  const est = new LineEstimator([42]);
  est.reset(0);
  assert.deepEqual(Array.from(est.belief), [1]);
});

test("a confident, stable gaze nudges internal drift correction toward the observed residual", () => {
  // Feed a rawY consistently offset from line 0's center; after several
  // confident updates the drift estimate should move toward that offset.
  const est = new LineEstimator(CENTERS, { driftAlpha: 0.5 });
  est.reset(0); // anchor belief so early updates are confident
  let t = 0;
  for (let i = 0; i < 10; i++) {
    t += 80;
    est.update(30 + 10, t); // gaze reads 10px below line 0's true center, repeatedly
  }
  assert.ok(est.drift > 5, `expected drift to move toward the ~10px residual, got ${est.drift}`);
});
