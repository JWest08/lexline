// src/tracking/estimator.js — Tracking (pure, no DOM)
//
// Turns a noisy webcam-gaze Y (px, same coordinate space as the reader's LineMap
// centers) into a ReadingPositionEstimate, using a small HMM over "which line is
// the reader on" plus online vertical-drift correction. Ported and reshaped from
// experiments/measurement/js/tracker.js (HmmTracker) to the frozen contract in
// docs/INTERFACES.md. Tracking never touches the DOM: this module only produces
// estimates. src/tracking/readingController.js decides whether/how to act on them.

function gaussian(x, mu, sigma) {
  const z = (x - mu) / sigma;
  return Math.exp(-0.5 * z * z);
}

// Naive baseline: snap to the closest line center. No memory, no drift correction.
// Used directly by tests as a sanity check against LineEstimator's smoothed output.
export function nearestLine(centers, y) {
  let best = 0, bestD = Infinity;
  for (let i = 0; i < centers.length; i++) {
    const d = Math.abs(centers[i] - y);
    if (d < bestD) { bestD = d; best = i; }
  }
  return best;
}

export class LineEstimator {
  /**
   * @param {number[]} lineCenters - pixel Y of each visual line's center, top to bottom.
   * @param {object} [opts]
   * @param {number} [opts.sigma] - observation noise stdev, px. Default: 0.8 * line spacing.
   * @param {number} [opts.driftAlpha=0.006] - online drift-correction rate (0..1 per update).
   *   MUST be small: drift correction uses the instantaneous residual between gaze
   *   and the believed line, which cannot distinguish slow calibration drift from
   *   the reader's genuine forward progress. A too-large value (the original 0.02)
   *   interprets normal reading as "drift" and cancels it, causing a self-
   *   reinforcing lag even on noise-free input (found via the sim harness). ~0.006
   *   corrects only genuinely slow persistent bias.
   * @param {{stay?:number, fwd1?:number, fwd2?:number, back?:number}} [opts.transition] - reading-prior
   *   transition probabilities (stay on line / advance 1 / advance 2 / regress 1). Renormalized per row.
   * @param {number} [opts.confThreshold=0.45] - belief peak required before drift correction applies.
   */
  constructor(lineCenters, opts = {}) {
    this._opts = opts;
    this.driftAlpha = opts.driftAlpha ?? 0.006;
    this.confThreshold = opts.confThreshold ?? 0.45;
    this.drift = 0;
    this.setLineCenters(lineCenters || []);
  }

  // Rebuild centers + transition matrix, e.g. after a reflow changes the LineMap.
  // Belief is reset to uniform when the line count changes (indices no longer
  // correspond 1:1 to the old belief vector); otherwise the existing belief and
  // drift estimate are preserved across the resize.
  setLineCenters(centers) {
    const prevL = this.L ?? 0;
    this.centers = centers.slice();
    this.L = this.centers.length;
    const spacing = this.L > 1 ? Math.abs(this.centers[1] - this.centers[0]) : 30;
    this.sigma = this._opts.sigma ?? spacing * 0.8;
    this.T = this._buildTransition(this._opts.transition);
    if (this.L === 0) {
      this.belief = new Float64Array(0);
    } else if (this.L !== prevL || !this.belief || this.belief.length !== this.L) {
      this.belief = new Float64Array(this.L).fill(1 / this.L);
    }
  }

  // Reading is mostly sequential: stay on a line, sometimes advance, rarely skip
  // or regress. These probabilities encode that prior.
  _buildTransition({ stay = 0.75, fwd1 = 0.18, fwd2 = 0.02, back = 0.05 } = {}) {
    const L = this.L;
    const T = Array.from({ length: L }, () => new Float64Array(L));
    for (let i = 0; i < L; i++) {
      const put = (j, p) => { if (j >= 0 && j < L) T[i][j] += p; };
      put(i, stay);
      put(i + 1, fwd1);
      put(i + 2, fwd2);
      put(i - 1, back);
      // renormalize (mass that fell off the edges is redistributed)
      let s = 0;
      for (let j = 0; j < L; j++) s += T[i][j];
      if (s > 0) for (let j = 0; j < L; j++) T[i][j] /= s;
    }
    return T;
  }

  // Clear belief and drift. With no argument: uniform (fully unsure) — used e.g.
  // when tracking (re)starts. With anchorLine: concentrate belief there — used by
  // the ReadingController's onAnchor callback after a manual override, so the
  // estimator immediately agrees with where the user just navigated to.
  reset(anchorLine) {
    this.drift = 0;
    if (this.L === 0) {
      this.belief = new Float64Array(0);
      return;
    }
    if (anchorLine == null) {
      this.belief = new Float64Array(this.L).fill(1 / this.L);
      return;
    }
    const line = Math.max(0, Math.min(this.L - 1, anchorLine | 0));
    if (this.L === 1) {
      this.belief = Float64Array.from([1]);
      return;
    }
    const rest = 0.1 / (this.L - 1);
    this.belief = new Float64Array(this.L).fill(rest);
    this.belief[line] = 0.9;
  }

  /**
   * Advance one frame with a new noisy gaze Y (same coordinate space as lineCenters).
   * @param {number} rawY
   * @param {number} timestamp - ms
   * @returns {{lineIndex:(number|null), confidence:number, timestamp:number, source:"webcam"}}
   */
  update(rawY, timestamp) {
    if (this.L === 0) {
      return { lineIndex: null, confidence: 0, timestamp, source: "webcam" };
    }

    const yc = rawY - this.drift; // apply current drift correction

    // 1) predict: belief flows through the transition prior
    const pred = new Float64Array(this.L);
    for (let i = 0; i < this.L; i++) {
      const bi = this.belief[i];
      if (bi === 0) continue;
      const Ti = this.T[i];
      for (let j = 0; j < this.L; j++) pred[j] += bi * Ti[j];
    }

    // 2) update: weight by how well each line explains the observation
    let sum = 0;
    for (let j = 0; j < this.L; j++) {
      pred[j] *= gaussian(yc, this.centers[j], this.sigma) + 1e-9;
      sum += pred[j];
    }
    if (sum <= 0) {
      this.belief.fill(1 / this.L);
    } else {
      for (let j = 0; j < this.L; j++) pred[j] /= sum;
      this.belief = pred;
    }

    // argmax + confidence
    let line = 0, conf = 0;
    for (let j = 0; j < this.L; j++) if (this.belief[j] > conf) { conf = this.belief[j]; line = j; }

    // 3) implicit recalibration: when confident, nudge the drift estimate toward
    // the residual between the raw gaze and the believed line center.
    if (conf > this.confThreshold) {
      const residual = rawY - this.centers[line];
      this.drift += this.driftAlpha * (residual - this.drift);
    }

    return { lineIndex: line, confidence: conf, timestamp, source: "webcam" };
  }
}
