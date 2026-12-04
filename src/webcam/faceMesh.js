// faceMesh.js — MediaPipe FaceLandmarker wiring + feature extraction.
// Browser-only. Ported from experiments/measurement/js/{gaze,app}.js.
//
// FEATURE VECTOR (order is a frozen contract — calibration.js and any
// persisted calibration weights depend on this exact order):
//   [ bias, vRatio, irisY, noseY, eyeCenterY ]
// All eye/head values are normalized [0..1] in the webcam frame (MediaPipe's
// native landmark space), so features are resolution-independent; per-user
// calibration (see calibration.js) absorbs camera mirroring/orientation/head
// geometry.

const TASKS_VISION_VERSION = "0.10.14";
const TASKS_VISION_MODULE_URL = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${TASKS_VISION_VERSION}`;
const WASM_BASE_URL = `${TASKS_VISION_MODULE_URL}/wasm`;
const MODEL_URL =
  "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task";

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

// Returns a feature vector (with leading bias term) or null if landmarks
// are missing/incomplete. Exported so calibration/tests can reuse it directly
// on a captured landmark array.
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

  const noseY = lm[NOSE_TIP].y; // head vertical position / pitch proxy
  const eyeCenterY = avgY(lm, EYE_CORNERS); // head vertical position

  // [bias, vRatio, irisY, noseY, eyeCenterY]
  return [1, vRatio, irisY, noseY, eyeCenterY];
}

// NOTE: numFaces stays 1 in createFromOptions below (per brief), so
// FaceLandmarker itself never returns more than one face today. This picks
// defensively among whatever detectForVideo returns, in case numFaces is
// ever raised: largest bounding-box area (closest to camera), tie-broken by
// distance from the frame center.
function pickBestFace(faceLandmarksList) {
  if (!faceLandmarksList || faceLandmarksList.length === 0) return null;
  if (faceLandmarksList.length === 1) return faceLandmarksList[0];

  let best = null;
  let bestScore = -Infinity;
  for (const lm of faceLandmarksList) {
    let minX = 1, maxX = 0, minY = 1, maxY = 0;
    for (const p of lm) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
    const area = (maxX - minX) * (maxY - minY);
    const cx = (minX + maxX) / 2 - 0.5;
    const cy = (minY + maxY) / 2 - 0.5;
    const centerPenalty = Math.sqrt(cx * cx + cy * cy);
    const score = area - centerPenalty * 0.1;
    if (score > bestScore) {
      bestScore = score;
      best = lm;
    }
  }
  return best;
}

// createFaceMesh() -> { load(), detect(videoEl, timestamp) }
export function createFaceMesh() {
  let landmarker = null;
  let loadingPromise = null;
  let lastTs = -1;

  async function load() {
    if (landmarker) return;
    if (loadingPromise) return loadingPromise;

    loadingPromise = (async () => {
      const { FaceLandmarker, FilesetResolver } = await import(
        /* webpackIgnore: true */ TASKS_VISION_MODULE_URL
      );
      const fileset = await FilesetResolver.forVisionTasks(WASM_BASE_URL);
      landmarker = await FaceLandmarker.createFromOptions(fileset, {
        baseOptions: {
          modelAssetPath: MODEL_URL,
          delegate: "GPU",
        },
        runningMode: "VIDEO",
        numFaces: 1,
      });
    })();

    try {
      await loadingPromise;
    } finally {
      loadingPromise = null;
    }
  }

  // detect(videoEl, timestamp) -> number[]|null
  // Guard: throws a clear error if called before load() has resolved — this
  // is a caller/integration bug, distinct from "no face this frame" (null).
  function detect(videoEl, timestamp) {
    if (!landmarker) {
      throw new Error("faceMesh.detect() called before load() resolved");
    }
    let ts = Math.round(timestamp);
    if (ts <= lastTs) ts = lastTs + 1; // detectForVideo requires strictly increasing timestamps
    lastTs = ts;

    const result = landmarker.detectForVideo(videoEl, ts);
    const lm = pickBestFace(result && result.faceLandmarks);
    if (!lm) return null;
    return extractFeatures(lm);
  }

  return { load, detect };
}
