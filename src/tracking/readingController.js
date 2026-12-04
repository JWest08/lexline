// src/tracking/readingController.js — Tracking + State
//
// The ReadingController is the ONLY thing allowed to decide whether the reading
// window moves. It never touches the DOM itself: it consumes
// ReadingPositionEstimate objects (from a LineEstimator) and manual navigation
// events (keyboard/UI), and calls the injected onMove/onAnchor callbacks plus
// store methods. Manual input is always authoritative and wins immediately;
// webcam estimates are advisory — confidence-gated, jump-clamped, and eventually
// paused when unreliable, so a single noisy frame can never yank the window.

export const DEFAULT_THRESHOLDS = {
  high: 0.6,            // confidence needed to move the window / count toward recovery
  veryHigh: 0.85,        // confidence needed to allow the larger "confident" jump
  low: 0.35,             // confidence below which we hold position and flag low_confidence
  maxJump: 1,            // max lines a single estimate may move at >= high confidence
  maxJumpConfident: 3,   // max lines a single estimate may move at >= veryHigh confidence
  pauseAfterMs: 1500,    // sustained low confidence (via tick) before state becomes "paused"
  recoverFrames: 3,      // consecutive >= high estimates needed to leave low_confidence/paused
  manualGraceMs: 1200,   // after any manual move, ignore estimates for this long
  pageSize: 10,          // lines moved by manualJump("pageup"/"pagedown")
};

function clamp(n, lo, hi) {
  if (hi < lo) return lo;
  return Math.max(lo, Math.min(hi, n));
}

/**
 * @param {object} deps
 * @param {object} deps.store   - src/state/store.js instance (getState/setActiveLine/setTracking)
 * @param {(lineIndex:number, opts:{smooth:boolean})=>void} deps.onMove
 * @param {(lineIndex:number)=>void} [deps.onAnchor] - re-anchors the estimator's belief (e.g. estimator.reset)
 * @param {object} [deps.thresholds] - overrides merged over DEFAULT_THRESHOLDS
 */
export function createReadingController({ store, onMove, onAnchor, thresholds = {} }) {
  const T = { ...DEFAULT_THRESHOLDS, ...thresholds };

  let enabled = false;
  let mode = (typeof store?.getState === "function" && store.getState()?.mode) || "manual";

  let internalState = "active"; // "active" | "low_confidence" | "paused"
  let consecutiveHigh = 0;
  let lowSince = null;          // timestamp belief first dropped below `low`; cleared on any high sample
  let manualGraceUntil = -Infinity;
  // Clock baseline. MUST start at 0, not Date.now(): every timestamp the app
  // ever feeds in (estimate.timestamp, tick(now)) comes from performance.now()
  // (elapsed-ms, near 0 at load). Seeding with the wall-clock epoch (~1.7e12)
  // put manual grace deadlines in a different domain than incoming estimates,
  // which permanently wedged auto-webcam after any pre-webcam manual move
  // (QA_REPORT.md #1). Starting at 0 keeps a single, consistent clock domain.
  let lastNow = 0;              // kept current by estimate timestamps and tick()

  function touchClock(t) {
    if (typeof t === "number" && Number.isFinite(t)) lastNow = t;
    return lastNow;
  }

  function currentLine() {
    return store.getState().activeLine ?? 0;
  }

  function maxLineIndex() {
    return Math.max(0, (store.getState().lineCount ?? 0) - 1);
  }

  // Manual navigation is authoritative: move immediately, re-anchor the
  // estimator's belief so it doesn't fight the user, tell the store, and start
  // a grace period during which webcam estimates are ignored.
  function authoritativeMove(rawIndex) {
    const next = clamp(Math.round(rawIndex), 0, maxLineIndex());
    onMove(next, { smooth: true });
    if (typeof onAnchor === "function") onAnchor(next);
    store.setActiveLine(next, "manual");
    consecutiveHigh = 0;
    lowSince = null;
    manualGraceUntil = touchClock() + T.manualGraceMs;
    return next;
  }

  function ingestEstimate(estimate) {
    if (!estimate) return;
    const now = touchClock(estimate.timestamp);

    if (!enabled || mode !== "auto-webcam") return;
    if (now < manualGraceUntil) return; // manual override still in effect; ignore estimates entirely

    const conf = estimate.confidence ?? 0;

    if (conf >= T.high) {
      consecutiveHigh += 1;
      lowSince = null;

      if (internalState !== "active" && consecutiveHigh >= T.recoverFrames) {
        internalState = "active";
      }

      if (internalState === "active" && estimate.lineIndex != null) {
        const cur = currentLine();
        const allowed = conf >= T.veryHigh ? T.maxJumpConfident : T.maxJump;
        const delta = clamp(estimate.lineIndex - cur, -allowed, allowed);
        const next = clamp(cur + delta, 0, maxLineIndex());
        if (next !== cur) {
          onMove(next, { smooth: true });
          store.setActiveLine(next, "webcam");
        }
      }
    } else if (conf < T.low) {
      consecutiveHigh = 0;
      if (lowSince == null) lowSince = now;
      if (internalState !== "paused") internalState = "low_confidence";
      // Sustained-low -> "paused" escalation is driven by tick(), not here, so
      // it fires even if estimates briefly stop arriving.
    } else {
      // Mid-band: hold position. Not high enough to move or count toward
      // recovery, not low enough to (re)start the low_confidence timer.
      consecutiveHigh = 0;
    }

    store.setTracking({ state: internalState, confidence: conf, source: "webcam" });
  }

  function manualMove(delta) {
    return authoritativeMove(currentLine() + delta);
  }

  function manualJump(kind) {
    const cur = currentLine();
    const page = Math.max(1, T.pageSize);
    let target = cur;
    switch (kind) {
      case "home": target = 0; break;
      case "end": target = maxLineIndex(); break;
      case "pageup": target = cur - page; break;
      case "pagedown": target = cur + page; break;
      default: target = cur;
    }
    return authoritativeMove(target);
  }

  function setActiveFromManual(index) {
    return authoritativeMove(index);
  }

  function setEnabled(v) {
    enabled = !!v;
  }

  function setMode(m) {
    mode = m;
  }

  // Drives timeouts that must fire even without a fresh estimate (e.g. the
  // webcam stops delivering frames entirely). Call this from the integration's
  // RAF/interval loop with a monotonically increasing clock.
  function tick(nowMs) {
    const now = touchClock(nowMs);
    if (internalState === "low_confidence" && lowSince != null && now - lowSince >= T.pauseAfterMs) {
      internalState = "paused";
      store.setTracking({ state: internalState });
    }
  }

  return {
    ingestEstimate,
    manualMove,
    manualJump,
    setActiveFromManual,
    setEnabled,
    setMode,
    tick,
  };
}
