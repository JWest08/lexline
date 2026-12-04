// tests/replay.test.js — QA
//
// The replay fixture (tests/fixtures/replay-session.json) is how tracking is
// tested without a live webcam, per docs/ARCHITECTURE.md §9's testing
// strategy. It records a sequence of {rawY, timestamp} frames simulating a
// clean read across a 10-line document, a single noisy spike frame, and a
// face-loss gap (frames where no face is detected, matching the synthetic
// {lineIndex:null, confidence:0} signal src/app.js's detectTick() feeds the
// controller when faceMesh.detect() returns null). This is fed through the
// REAL LineEstimator + createReadingController (no camera, no DOM, no mocks
// besides a fake store) and asserts the window advances smoothly, the spike
// never causes a large jump, and a sustained face-loss gap pauses tracking
// which then recovers once a clean signal resumes.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { LineEstimator } from "../src/tracking/estimator.js";
import { createReadingController, DEFAULT_THRESHOLDS } from "../src/tracking/readingController.js";
import { createFakeStore } from "./helpers/fakeStore.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const fixture = JSON.parse(
  readFileSync(path.join(__dirname, "fixtures", "replay-session.json"), "utf8")
);

test("replay fixture: fixture shape sanity check", () => {
  assert.ok(Array.isArray(fixture.lineCenters) && fixture.lineCenters.length > 1);
  assert.ok(Array.isArray(fixture.frames) && fixture.frames.length > 20);
  assert.ok(fixture.frames.some((f) => f.type === "gaze"));
  assert.ok(fixture.frames.some((f) => f.type === "lost"));
});

test("replay fixture: clean read advances smoothly, spike doesn't jump, gap pauses then recovers", () => {
  const estimator = new LineEstimator(fixture.lineCenters);
  const store = createFakeStore({ activeLine: 0, lineCount: fixture.lineCenters.length, mode: "auto-webcam" });
  const moves = [];
  const controller = createReadingController({
    store,
    onMove: (index) => moves.push(index),
    onAnchor: () => {},
  });
  controller.setEnabled(true);
  controller.setMode("auto-webcam");

  const confidences = [];
  let prevActive = store.getState().activeLine;
  let maxStepDelta = 0;
  let sawPaused = false;
  let recoveredAfterPause = false;

  for (const frame of fixture.frames) {
    controller.tick(frame.timestamp);

    if (frame.type === "gaze") {
      const estimate = estimator.update(frame.rawY, frame.timestamp);
      confidences.push(estimate.confidence);
      controller.ingestEstimate(estimate);
    } else if (frame.type === "lost") {
      // Mirrors app.js's detectTick(): no usable face this frame -> explicit
      // low-confidence signal, never a guess from a stale reading.
      controller.ingestEstimate({ lineIndex: null, confidence: 0, timestamp: frame.timestamp, source: "webcam" });
    } else {
      throw new Error(`unknown fixture frame type: ${frame.type}`);
    }

    const active = store.getState().activeLine;
    const stepDelta = Math.abs(active - prevActive);
    maxStepDelta = Math.max(maxStepDelta, stepDelta);
    prevActive = active;

    if (store.getState().tracking.state === "paused") sawPaused = true;
    if (sawPaused && store.getState().tracking.state === "active") recoveredAfterPause = true;
  }

  // Confidence is always a valid probability.
  for (const c of confidences) assert.ok(c >= 0 && c <= 1);

  // The window only ever advances/holds by small steps -- no single frame
  // (including the noisy spike) ever yanks it by more than the controller's
  // most permissive jump allowance, and in this scenario (confidence never
  // reaches veryHigh) the observed cap should be exactly the normal maxJump.
  assert.ok(
    maxStepDelta <= DEFAULT_THRESHOLDS.maxJumpConfident,
    `a single frame moved the window by ${maxStepDelta} lines, more than maxJumpConfident allows`
  );
  assert.ok(
    maxStepDelta <= DEFAULT_THRESHOLDS.maxJump,
    `expected the noisy spike to be absorbed within the normal maxJump (${DEFAULT_THRESHOLDS.maxJump}) since confidence never reached veryHigh in this fixture, but saw a step of ${maxStepDelta}`
  );

  // The face-loss gap (well past pauseAfterMs) must actually pause tracking...
  assert.ok(sawPaused, "sustained face-loss gap should escalate tracking to paused");
  // ...and a clean signal resuming afterwards must bring it back to active.
  assert.ok(recoveredAfterPause, "tracking should recover to active once a clean signal resumes after the pause");

  // The window ends up having made forward progress overall (clean sweep
  // dominates the trace), and never left the valid line range.
  const finalActive = store.getState().activeLine;
  assert.ok(finalActive > 0, "should have advanced off line 0 over the course of the replay");
  assert.ok(finalActive <= fixture.lineCenters.length - 1);
  assert.ok(finalActive < fixture.lineCenters.length);
});

test("replay fixture: the noisy spike frame specifically does not cause a large jump", () => {
  const estimator = new LineEstimator(fixture.lineCenters);
  const store = createFakeStore({ activeLine: 0, lineCount: fixture.lineCenters.length, mode: "auto-webcam" });
  const controller = createReadingController({ store, onMove: () => {}, onAnchor: () => {} });
  controller.setEnabled(true);
  controller.setMode("auto-webcam");

  const spikeFrame = fixture.frames.find((f) => f.type === "gaze" && f.note && f.note.includes("noisy spike"));
  assert.ok(spikeFrame, "fixture must contain a labeled noisy-spike frame");

  let activeBeforeSpike = null;
  let activeAfterSpike = null;

  for (const frame of fixture.frames) {
    if (frame === spikeFrame) activeBeforeSpike = store.getState().activeLine;

    controller.tick(frame.timestamp);
    if (frame.type === "gaze") {
      controller.ingestEstimate(estimator.update(frame.rawY, frame.timestamp));
    } else {
      controller.ingestEstimate({ lineIndex: null, confidence: 0, timestamp: frame.timestamp, source: "webcam" });
    }

    if (frame === spikeFrame) activeAfterSpike = store.getState().activeLine;
    if (activeAfterSpike !== null) break; // we only care about the spike's immediate effect
  }

  assert.ok(activeBeforeSpike !== null && activeAfterSpike !== null);
  assert.ok(
    Math.abs(activeAfterSpike - activeBeforeSpike) <= DEFAULT_THRESHOLDS.maxJump,
    `noisy spike moved the window from line ${activeBeforeSpike} to ${activeAfterSpike}, more than maxJump allows`
  );
});
