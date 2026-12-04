// src/tracking/simReader.js — Tracking (pure, Node-importable, no DOM)
//
// A synthetic "reader" that produces realistic noisy gaze samples in the SAME
// content-Y coordinate space as the reader's LineMap centers. It exists so we
// can exercise the real estimator + readingController + reader pipeline without
// a webcam — to prove the mechanism moves the window correctly, to unit-test
// the whole chain deterministically, and to power an in-app "Preview tracking"
// demo. It deliberately models the ways webcam gaze is hard:
//   * per-sample Gaussian noise on the order of 1–1.5 line heights (the ~1°
//     reality from the design docs),
//   * a slow vertical drift (calibration decaying over time),
//   * occasional large single-frame spikes (a bad landmark frame),
//   * brief face-loss gaps (blink / look-away),
//   * occasional regressions (re-reading a previous line).
// A good tracker should follow the underlying reading progression while
// shrugging off the noise, spikes, and gaps.

// Small seedable RNG (mulberry32) so simulations are reproducible in tests.
function makeRng(seed) {
  let a = seed >>> 0;
  return function next() {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Box–Muller standard normal from a uniform RNG.
function gaussian(rng) {
  let u = 0, v = 0;
  while (u === 0) u = rng();
  while (v === 0) v = rng();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

/**
 * @param {number[]} lineCenters content-Y of each line center.
 * @param {object} [opts]
 * @param {number} [opts.wpm=200] reading speed (words/min).
 * @param {number} [opts.wordsPerLine=9] used with wpm to set per-line dwell.
 * @param {number} [opts.noiseFrac=1.2] Gaussian noise stddev as a fraction of line spacing.
 * @param {number} [opts.driftPerSec=0.15] drift as a fraction of spacing added per second.
 * @param {number} [opts.spikeProb=0.02] per-step chance of a large one-frame spike.
 * @param {number} [opts.faceLossProb=0.015] per-step chance a face-loss gap starts.
 * @param {number} [opts.faceLossMs=500] duration of a face-loss gap.
 * @param {number} [opts.regressionProb=0.01] per-step chance of briefly re-reading the previous line.
 * @param {number} [opts.seed=12345]
 */
export function createSimReader(lineCenters, opts = {}) {
  const centers = Array.isArray(lineCenters) && lineCenters.length ? lineCenters.slice() : [0];
  const spacing = centers.length > 1 ? Math.abs(centers[1] - centers[0]) : 30;
  const o = {
    wpm: 200, wordsPerLine: 9, noiseFrac: 1.2, driftPerSec: 0.15,
    spikeProb: 0.02, faceLossProb: 0.015, faceLossMs: 500, regressionProb: 0.01,
    seed: 12345, ...opts,
  };
  const rng = makeRng(o.seed);
  const dwellMs = Math.max(400, (o.wordsPerLine / Math.max(60, o.wpm)) * 60000);
  const noiseSd = o.noiseFrac * spacing;

  let startMs = null;
  let faceLostUntil = -Infinity;

  function trueLineAt(elapsedMs) {
    return Math.min(centers.length - 1, Math.floor(elapsedMs / dwellMs));
  }

  // step(nowMs) -> { contentY:number|null, trueLine:int, faceLost:boolean, done:boolean }
  // contentY is null when a face is (simulated) lost — mirrors faceMesh.detect
  // returning null, so the integration feeds a low-confidence signal.
  function step(nowMs) {
    if (startMs === null) startMs = nowMs;
    const elapsed = nowMs - startMs;
    const trueLine = trueLineAt(elapsed);
    const done = elapsed >= centers.length * dwellMs;

    if (nowMs < faceLostUntil) return { contentY: null, trueLine, faceLost: true, done };
    if (rng() < o.faceLossProb) {
      faceLostUntil = nowMs + o.faceLossMs;
      return { contentY: null, trueLine, faceLost: true, done };
    }

    let targetLine = trueLine;
    if (rng() < o.regressionProb && trueLine > 0) targetLine = trueLine - 1; // brief re-read

    const drift = o.driftPerSec * spacing * (elapsed / 1000);
    let y = centers[targetLine] + drift + gaussian(rng) * noiseSd;
    if (rng() < o.spikeProb) y += (rng() < 0.5 ? -1 : 1) * spacing * (3 + rng() * 4); // bad frame

    return { contentY: y, trueLine, faceLost: false, done };
  }

  function reset() { startMs = null; faceLostUntil = -Infinity; }

  return { step, reset, dwellMs, spacing };
}
