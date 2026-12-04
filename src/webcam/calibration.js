// calibration.js — vertical-focused calibration model mapping face features
// (see faceMesh.js extractFeatures) to screen Y in viewport pixels, plus a
// calm on-screen dot sequence used to collect samples.
// Browser-only (runCalibration touches the DOM/window); Calibrator itself
// has no DOM dependency and is trivially testable.
//
// Depends on /src/tracking/mathutil.js (owned by the Tracking agent) per the
// frozen INTERFACES.md contract: ridgeFit(X, y, lambda) -> weights,
// dot(w, x) -> number.
import { ridgeFit, dot } from "../tracking/mathutil.js";

export class Calibrator {
  constructor() {
    this.X = [];
    this.y = [];
    this.w = null;
    this.residualStd = null;
  }

  addSample(features, targetY) {
    this.X.push(features);
    this.y.push(targetY);
  }

  clear() {
    this.X = [];
    this.y = [];
    this.w = null;
    this.residualStd = null;
  }

  get count() {
    return this.X.length;
  }

  // fit(lambda?) -> residualStd
  fit(lambda = 1e-3) {
    if (this.X.length < 8) throw new Error("Not enough calibration samples");
    this.w = ridgeFit(this.X, this.y, lambda);
    let s = 0;
    for (let i = 0; i < this.X.length; i++) {
      const r = this.y[i] - dot(this.w, this.X[i]);
      s += r * r;
    }
    this.residualStd = Math.sqrt(s / this.X.length);
    return this.residualStd;
  }

  // predict(features) -> y|null
  predict(features) {
    if (!this.w || !features) return null;
    return dot(this.w, features);
  }

  toJSON() {
    return { weights: this.w, residualStd: this.residualStd };
  }

  static fromJSON(o) {
    const c = new Calibrator();
    if (o && Array.isArray(o.weights)) {
      c.w = o.weights.slice();
      c.residualStd = typeof o.residualStd === "number" ? o.residualStd : null;
    }
    return c;
  }
}

// Default 9-point grid, as fractions of the viewport (fx, fy). Matches the
// prototype in experiments/measurement/js/app.js.
const DEFAULT_POINTS = [
  [0.1, 0.08], [0.5, 0.08], [0.9, 0.08],
  [0.1, 0.5], [0.5, 0.5], [0.9, 0.5],
  [0.1, 0.92], [0.5, 0.92], [0.9, 0.92],
];

const SETTLE_MS = 700; // let the eyes land on the new dot position before sampling
const SAMPLE_INTERVAL_MS = 33; // ~30fps polling of faceMesh.detect
const SAMPLE_TARGET_FRAMES = 30; // ~1s of samples per point
const SAMPLE_TIMEOUT_MS = 1600; // don't hang forever if frames stop arriving
const MIN_SAMPLES_TO_FIT = 8; // Calibrator.fit()'s own minimum

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function ensureDot(overlayEl) {
  let dotEl = overlayEl.querySelector("[data-calib-dot]");
  if (!dotEl) {
    dotEl = document.createElement("div");
    dotEl.dataset.calibDot = "true";
    Object.assign(dotEl.style, {
      position: "fixed",
      width: "16px",
      height: "16px",
      marginLeft: "-8px",
      marginTop: "-8px",
      borderRadius: "50%",
      background: "#4a7dff",
      boxShadow: "0 0 0 4px rgba(74, 125, 255, 0.25)",
      transition: "left 0.4s ease, top 0.4s ease", // single calm move, no flashing
      pointerEvents: "none",
    });
    overlayEl.appendChild(dotEl);
  }
  return dotEl;
}

function safeDetect(faceMesh, videoEl) {
  try {
    return faceMesh.detect(videoEl, performance.now());
  } catch {
    // e.g. faceMesh not loaded yet, or a transient detect error — treat as "no face"
    return null;
  }
}

// runCalibration({ videoEl, faceMesh, overlayEl, points? }) -> Calibrator|null
// Shows a short, calm moving-dot sequence in overlayEl; for each dot, waits
// for the eyes to settle, then samples faceMesh.detect() for ~1s using the
// dot's viewport Y as the fit target. Returns a fitted Calibrator, or null if
// too few usable samples were collected (e.g. no face was ever detected).
export async function runCalibration({ videoEl, faceMesh, overlayEl, points = DEFAULT_POINTS }) {
  if (!videoEl || !faceMesh || !overlayEl) return null;

  const dotEl = ensureDot(overlayEl);
  const calibrator = new Calibrator();
  const previousDisplay = overlayEl.style.display;
  overlayEl.style.display = "block";

  try {
    for (const [fx, fy] of points) {
      const px = fx * window.innerWidth;
      const py = fy * window.innerHeight;
      dotEl.style.left = `${px}px`;
      dotEl.style.top = `${py}px`;

      await wait(SETTLE_MS);

      let collected = 0;
      const t0 = performance.now();
      while (collected < SAMPLE_TARGET_FRAMES && performance.now() - t0 < SAMPLE_TIMEOUT_MS) {
        const features = safeDetect(faceMesh, videoEl);
        if (features) {
          calibrator.addSample(features, py);
          collected++;
        }
        await wait(SAMPLE_INTERVAL_MS);
      }
    }
  } finally {
    overlayEl.style.display = previousDisplay || "none";
  }

  if (calibrator.count < MIN_SAMPLES_TO_FIT) return null;

  try {
    calibrator.fit();
  } catch {
    return null;
  }
  return calibrator;
}
