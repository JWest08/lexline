// Two line estimators, given a noisy predicted gaze Y (viewport pixels) and the
// known pixel centers of each text line.
//
//  A) nearestLine  — naive: snap to the closest line center. No memory.
//  B) HmmTracker   — treat gaze as a noisy observation of a hidden "current line"
//                    state that evolves with a sequential reading prior, and
//                    continuously correct vertical drift. This is the layer that
//                    turns noisy webcam gaze into reliable line selection.

export function nearestLine(centers, y) {
  let best = 0, bestD = Infinity;
  for (let i = 0; i < centers.length; i++) {
    const d = Math.abs(centers[i] - y);
    if (d < bestD) { bestD = d; best = i; }
  }
  return best;
}

function gaussian(x, mu, sigma) {
  const z = (x - mu) / sigma;
  return Math.exp(-0.5 * z * z);
}

export class HmmTracker {
  // centers: pixel Y of each line center.
  // opts.sigma: observation noise (px). opts.driftAlpha: recalibration rate.
  constructor(centers, opts = {}) {
    this.centers = centers;
    this.L = centers.length;
    const spacing = this.L > 1 ? Math.abs(centers[1] - centers[0]) : 30;
    this.sigma = opts.sigma ?? spacing * 0.8;
    this.driftAlpha = opts.driftAlpha ?? 0.02;
    this.confThreshold = opts.confThreshold ?? 0.45;
    this.drift = 0; // running estimate of vertical calibration drift (px)
    this.belief = new Float64Array(this.L).fill(1 / this.L);
    this.T = this._buildTransition(opts);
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
      for (let j = 0; j < L; j++) T[i][j] /= s;
    }
    return T;
  }

  reset() {
    this.belief = new Float64Array(this.L).fill(1 / this.L);
    this.drift = 0;
  }

  // Advance one frame with a new noisy gaze Y. Returns {line, confidence, correctedY}.
  update(rawY) {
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
    if (sum <= 0) { this.belief.fill(1 / this.L); }
    else { for (let j = 0; j < this.L; j++) pred[j] /= sum; this.belief = pred; }

    // argmax + confidence
    let line = 0, conf = 0;
    for (let j = 0; j < this.L; j++) if (this.belief[j] > conf) { conf = this.belief[j]; line = j; }

    // 3) implicit recalibration: when confident, nudge the drift estimate toward
    // the residual between the raw gaze and the believed line center.
    if (conf > this.confThreshold) {
      const residual = rawY - this.centers[line];
      this.drift += this.driftAlpha * (residual - this.drift);
    }

    return { line, confidence: conf, correctedY: yc };
  }
}
