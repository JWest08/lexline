// Feature extraction from MediaPipe FaceLandmarker output, and a vertical-focused
// calibration model mapping eye features -> screen Y (in viewport pixels).
import { ridgeFit, dot } from "./mathutil.js";

// MediaPipe FaceMesh (refined) landmark indices.
const R_IRIS = [468, 469, 470, 471, 472];
const L_IRIS = [473, 474, 475, 476, 477];
const R_LID_TOP = 159, R_LID_BOT = 145;
const L_LID_TOP = 386, L_LID_BOT = 374;
const EYE_CORNERS = [33, 133, 362, 263];
const NOSE_TIP = 1;

function avgY(lm, idxs) {
  let s = 0;
  for (const i of idxs) s += lm[i].y;
  return s / idxs.length;
}

// Returns a feature vector (with leading bias term) or null if landmarks missing.
// Features are all normalized [0..1] in the webcam frame, so they are resolution
// independent; calibration absorbs any mirroring/orientation.
export function extractFeatures(lm) {
  if (!lm || lm.length < 478) return null;
  const rIrisY = avgY(lm, R_IRIS);
  const lIrisY = avgY(lm, L_IRIS);
  const irisY = (rIrisY + lIrisY) / 2;

  const rDen = lm[R_LID_BOT].y - lm[R_LID_TOP].y || 1e-4;
  const lDen = lm[L_LID_BOT].y - lm[L_LID_TOP].y || 1e-4;
  const rVratio = (rIrisY - lm[R_LID_TOP].y) / rDen; // 0 = looking up, 1 = down
  const lVratio = (lIrisY - lm[L_LID_TOP].y) / lDen;
  const vRatio = (rVratio + lVratio) / 2;

  const noseY = lm[NOSE_TIP].y;            // head vertical position / pitch proxy
  const eyeCenterY = avgY(lm, EYE_CORNERS); // head vertical position

  // [bias, vRatio, irisY, noseY, eyeCenterY]
  return [1, vRatio, irisY, noseY, eyeCenterY];
}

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
  clear() { this.X = []; this.y = []; this.w = null; this.residualStd = null; }
  get count() { return this.X.length; }

  fit(lambda = 1e-3) {
    if (this.X.length < 8) throw new Error("Not enough calibration samples");
    this.w = ridgeFit(this.X, this.y, lambda);
    // residual std -> informs the observation noise sigma of the tracker
    let s = 0;
    for (let i = 0; i < this.X.length; i++) {
      const r = this.y[i] - dot(this.w, this.X[i]);
      s += r * r;
    }
    this.residualStd = Math.sqrt(s / this.X.length);
    return this.residualStd;
  }

  predict(features) {
    if (!this.w) return null;
    return dot(this.w, features);
  }
}
