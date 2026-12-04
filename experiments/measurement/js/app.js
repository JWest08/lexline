import { FaceLandmarker, FilesetResolver } from "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14";
import { PASSAGE } from "./passage.js";
import { extractFeatures, Calibrator } from "./gaze.js";
import { nearestLine, HmmTracker } from "./tracker.js";

const $ = (id) => document.getElementById(id);
const status = (msg) => { $("status").textContent = msg; };

let faceLandmarker = null;
let video = null;
let lastFeatures = null;      // most recent feature vector
let lastTs = -1;
const calibrator = new Calibrator();

let phase = "idle";           // idle | calibrating | reading | results
let lineCenters = [];
let hmm = null;

// Reading state
let trueLine = 0;
let metronome = null;
const log = [];

// ---------- Camera + model ----------
async function start() {
  $("startBtn").disabled = true;
  status("Requesting webcam…");
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 480 }, audio: false });
    video = $("cam");
    video.srcObject = stream;
    await video.play();
  } catch (e) {
    status("Webcam blocked: " + e.message + " — reload and allow the camera (must use http://localhost:8123).");
    $("startBtn").disabled = false;
    return;
  }
  status("Downloading face model (first time only)…");
  try {
    const fileset = await FilesetResolver.forVisionTasks(
      "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm"
    );
    faceLandmarker = await FaceLandmarker.createFromOptions(fileset, {
      baseOptions: {
        modelAssetPath:
          "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task",
        delegate: "GPU",
      },
      runningMode: "VIDEO",
      numFaces: 1,
    });
  } catch (e) {
    status("Model load failed: " + e.message);
    return;
  }
  status("Ready. Center your face in the preview, then calibrate.");
  $("calibrateBtn").disabled = false;
  requestAnimationFrame(loop);
}

function loop() {
  if (faceLandmarker && video && video.readyState >= 2) {
    let ts = Math.round(performance.now());
    if (ts <= lastTs) ts = lastTs + 1;
    lastTs = ts;
    const res = faceLandmarker.detectForVideo(video, ts);
    const lm = res.faceLandmarks && res.faceLandmarks[0];
    lastFeatures = lm ? extractFeatures(lm) : null;
    $("face").textContent = lastFeatures ? "face: ok" : "face: —";
    if (phase === "reading") onReadingFrame();
  }
  requestAnimationFrame(loop);
}

// ---------- Calibration ----------
const CALIB_POINTS = [
  [0.1, 0.08], [0.5, 0.08], [0.9, 0.08],
  [0.1, 0.5],  [0.5, 0.5],  [0.9, 0.5],
  [0.1, 0.92], [0.5, 0.92], [0.9, 0.92],
];

async function calibrate() {
  $("calibrateBtn").disabled = true;
  $("readBtn").disabled = true;
  calibrator.clear();
  phase = "calibrating";
  const dot = $("calibDot");
  $("calibOverlay").style.display = "block";
  for (let i = 0; i < CALIB_POINTS.length; i++) {
    const [fx, fy] = CALIB_POINTS[i];
    const px = fx * window.innerWidth;
    const py = fy * window.innerHeight;
    dot.style.left = px + "px";
    dot.style.top = py + "px";
    status(`Calibrating ${i + 1}/${CALIB_POINTS.length} — look at the dot`);
    dot.classList.add("settle");
    await wait(700);                       // let the eyes land
    dot.classList.remove("settle");
    // collect ~30 frames over ~1s
    let got = 0;
    const t0 = performance.now();
    while (got < 30 && performance.now() - t0 < 1600) {
      if (lastFeatures) { calibrator.addSample(lastFeatures, py); got++; }
      await wait(33);
    }
  }
  $("calibOverlay").style.display = "none";
  try {
    const resStd = calibrator.fit();
    status(`Calibrated. Vertical residual ≈ ${resStd.toFixed(0)}px (${calibrator.count} samples). Now read.`);
    $("readBtn").disabled = false;
  } catch (e) {
    status("Calibration failed: " + e.message);
    $("calibrateBtn").disabled = false;
  }
  phase = "idle";
}

// ---------- Reading (ground-truth = the highlighted line) ----------
function renderPassage() {
  const el = $("passage");
  el.innerHTML = "";
  PASSAGE.forEach((txt, i) => {
    const d = document.createElement("div");
    d.className = "line";
    d.dataset.line = i;
    d.textContent = txt;
    el.appendChild(d);
  });
}

function measureCenters() {
  lineCenters = [...document.querySelectorAll(".line")].map((d) => {
    const r = d.getBoundingClientRect();
    return r.top + r.height / 2;
  });
}

function startReading() {
  renderPassage();
  measureCenters();
  hmm = new HmmTracker(lineCenters, { sigma: Math.max(calibrator.residualStd, spacing() * 0.7) });
  log.length = 0;
  trueLine = 0;
  phase = "reading";
  $("readBtn").disabled = true;
  $("results").style.display = "none";
  const dwell = parseInt($("dwell").value, 10);
  highlight(trueLine);
  metronome = setInterval(() => {
    trueLine++;
    if (trueLine >= PASSAGE.length) { finishReading(); return; }
    highlight(trueLine);
  }, dwell);
}

function spacing() {
  return lineCenters.length > 1 ? Math.abs(lineCenters[1] - lineCenters[0]) : 30;
}

function highlight(i) {
  document.querySelectorAll(".line").forEach((d, idx) => d.classList.toggle("true", idx === i));
  status(`Reading line ${i + 1}/${PASSAGE.length} — read it, keep pace with the green highlight`);
}

function onReadingFrame() {
  if (!lastFeatures) return;
  const rawY = calibrator.predict(lastFeatures);
  const estA = nearestLine(lineCenters, rawY);
  const b = hmm.update(rawY);
  log.push({ t: Math.round(performance.now()), rawY: Math.round(rawY), trueLine, estA, estB: b.line, conf: +b.confidence.toFixed(3) });
  drawMarkers(rawY, estA, b.line);
  liveMetrics();
}

function finishReading() {
  clearInterval(metronome);
  metronome = null;
  phase = "results";
  document.querySelectorAll(".line").forEach((d) => d.classList.remove("true"));
  showResults();
}

// ---------- Live overlay ----------
function drawMarkers(rawY, a, b) {
  place("mRaw", rawY);
  place("mA", lineCenters[a]);
  place("mB", lineCenters[b]);
  place("mTrue", lineCenters[trueLine]);
}
function place(id, y) { $(id).style.top = y + "px"; }

function liveMetrics() {
  const n = log.length;
  if (!n) return;
  let a = 0, bb = 0;
  for (const r of log) { if (r.estA === r.trueLine) a++; if (r.estB === r.trueLine) bb++; }
  $("metrics").textContent = `frames ${n} · nearest-line ${(100 * a / n).toFixed(0)}% · HMM ${(100 * bb / n).toFixed(0)}%`;
}

// ---------- Results ----------
function showResults() {
  const n = log.length;
  const acc = (pred) => 100 * log.filter((r) => r[pred] === r.trueLine).length / n;
  const within1 = (pred) => 100 * log.filter((r) => Math.abs(r[pred] - r.trueLine) <= 1).length / n;
  const mae = (pred) => log.reduce((s, r) => s + Math.abs(r[pred] - r.trueLine), 0) / n;
  const row = (label, p) =>
    `<tr><td>${label}</td><td>${acc(p).toFixed(1)}%</td><td>${within1(p).toFixed(1)}%</td><td>${mae(p).toFixed(2)}</td></tr>`;
  $("resTable").innerHTML =
    `<tr><th>estimator</th><th>exact line</th><th>within ±1</th><th>mean line err</th></tr>` +
    row("Nearest-line (naive)", "estA") + row("HMM + drift correction", "estB");
  $("resNote").textContent = `${n} frames over ${PASSAGE.length} lines. Compare exact-line accuracy — that gap is the value of the model layer on your hardware.`;
  $("results").style.display = "block";
  status("Done. Review results, export, or recalibrate and run again.");
}

function exportJson() {
  const blob = new Blob([JSON.stringify({
    when: new Date().toISOString(),
    passageLines: PASSAGE.length,
    dwellMs: parseInt($("dwell").value, 10),
    calibResidualPx: calibrator.residualStd,
    lineCenters,
    log,
  }, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = `gaze-session-${Date.now()}.json`; a.click();
  URL.revokeObjectURL(url);
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- Wire up ----------
$("startBtn").addEventListener("click", start);
$("calibrateBtn").addEventListener("click", calibrate);
$("readBtn").addEventListener("click", startReading);
$("exportBtn").addEventListener("click", exportJson);
renderPassage();
