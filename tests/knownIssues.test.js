// tests/knownIssues.test.js — QA
//
// Regression tests for real product bugs found during adversarial testing.
// QA_REPORT.md #1 (the clock-domain blocker) has since been FIXED in
// src/tracking/readingController.js (lastNow now seeds at 0, a single
// performance.now() clock domain). This test now asserts the CORRECT,
// post-fix behavior and guards against regressing it.

import { test } from "node:test";
import assert from "node:assert/strict";
import { createReadingController } from "../src/tracking/readingController.js";

function makeStore() {
  let state = { activeLine: 0, lineCount: 20, mode: "auto-webcam", tracking: { state: "active", confidence: 0, source: null } };
  return {
    getState: () => state,
    setActiveLine(index) { state = { ...state, activeLine: index }; },
    setTracking(patch) { state = { ...state, tracking: { ...state.tracking, ...patch } }; },
  };
}

// QA_REPORT.md finding #1 (blocker): createReadingController's internal clock
// (`lastNow`) is initialized from `Date.now()` (wall-clock epoch ms, ~1.7e12)
// but every timestamp the real app ever passes in afterwards comes from
// `performance.now()` (elapsed ms since navigation, starts near 0) via
// app.js's detectTick. `authoritativeMove()` (used by manualMove/manualJump/
// setActiveFromManual) computes its grace-period deadline by calling
// `touchClock()` with NO argument, which returns whatever `lastNow` currently
// is without updating it. If a manual move happens before the controller's
// clock has ever been touched by a real (small) timestamp -- which happens
// whenever the user navigates manually (arrow keys, click-to-jump, page/home/
// end) before ever turning on webcam mode, since tick()/ingestEstimate() only
// ever run once the webcam detect loop starts -- `manualGraceUntil` is set to
// an astronomical epoch-scale number. Every subsequent webcam estimate's
// small `now` will then satisfy `now < manualGraceUntil` FOREVER, so
// `ingestEstimate` silently no-ops for the rest of the session: auto-webcam
// tracking never moves the window again, with no error surfaced anywhere.
test("[FIXED - QA_REPORT.md #1] a manual move before the clock is ticked no longer wedges auto-webcam tracking", () => {
  const store = makeStore();
  const moves = [];
  const controller = createReadingController({ store, onMove: (i) => moves.push(i), onAnchor: () => {} });
  controller.setEnabled(true);
  controller.setMode("auto-webcam");

  // Manual move as the very first interaction -- e.g. the user pressed an
  // arrow key while still in manual mode, before ever enabling the webcam.
  controller.manualMove(1);
  assert.equal(store.getState().activeLine, 1);

  // Webcam mode now starts up normally: performance.now()-scale timestamps,
  // well past manualGraceMs (default 1200ms).
  let t = 0;
  for (let i = 0; i < 50; i++) {
    t += 80; // ~4 seconds of confident, on-target estimates
    controller.tick(t);
    controller.ingestEstimate({ lineIndex: 5, confidence: 0.99, timestamp: t });
  }

  // FIXED: with a single clock domain, the grace period expires normally and
  // high-confidence estimates move the window toward the target line.
  assert.equal(
    store.getState().activeLine,
    5,
    "auto-webcam tracking recovers after the grace period and reaches the target line"
  );
  assert.ok(moves.length > 1, "webcam estimates fired onMove after the manual move");
});
