// desktop/renderer/ocr.js — the OCR bridge.
//
// Lets the transparent overlay "read" the text under it: capture the screen,
// OCR it (Tesseract.js), turn the recognized words into lines, and read those
// lines aloud while the band follows along — over ANY app. The screen capture
// comes from the Electron main process (which hides the overlay for the single
// capture frame, so we don't OCR our own dim). The word→line grouping is a
// pure function (no browser deps at import) so it is unit-tested in Node.

// --- pure: group OCR words into visual lines ---------------------------
// words: [{ text, x0, y0, x1, y1 }] in image pixels. Returns ordered lines
// [{ text, x0, y0, x1, y1 }] (top→bottom), words within a line joined L→R.
export function buildLinesFromWords(words, { yTol = 0.6 } = {}) {
  const ws = (words || [])
    .filter((w) => w && typeof w.text === "string" && w.text.trim())
    .map((w) => ({ text: w.text.trim(), x0: w.x0, y0: w.y0, x1: w.x1, y1: w.y1, cy: (w.y0 + w.y1) / 2, h: Math.max(1, w.y1 - w.y0) }))
    .sort((a, b) => a.cy - b.cy || a.x0 - b.x0);
  const lines = [];
  for (const w of ws) {
    const last = lines[lines.length - 1];
    const tol = Math.max(4, (last ? last.y1 - last.y0 : w.h) * yTol);
    if (last && Math.abs(w.cy - last.cy) <= tol) {
      last.words.push(w);
      last.x0 = Math.min(last.x0, w.x0); last.y0 = Math.min(last.y0, w.y0);
      last.x1 = Math.max(last.x1, w.x1); last.y1 = Math.max(last.y1, w.y1);
      last.cy = (last.y0 + last.y1) / 2;
    } else {
      lines.push({ x0: w.x0, y0: w.y0, x1: w.x1, y1: w.y1, cy: w.cy, words: [w] });
    }
  }
  return lines.map((l) => {
    l.words.sort((a, b) => a.x0 - b.x0);
    return { text: l.words.map((w) => w.text).join(" ").replace(/\s+/g, " ").trim(), x0: l.x0, y0: l.y0, x1: l.x1, y1: l.y1 };
  }).filter((l) => l.text.length > 1);
}

// --- pure: where to start the OCR crop ---------------------------------
// Region-only OCR reads from the pointer line downward instead of the whole
// screen: faster (fewer pixels for Tesseract), and it skips the OS menu bar and
// whatever is above where you're looking. startYcss is the band's vertical
// position in CSS px; scale is the display's device-pixel ratio. A small lead-in
// keeps the pointed-at line itself in frame, and minTopCss clamps past the menu
// bar so a pointer parked at the very top still doesn't OCR the clock/menus.
// Returns the crop's top edge in image (device) pixels.
export function cropTopPx(startYcss, scale, { minTopCss = 26, leadInCss = 8 } = {}) {
  const topCss = Math.max(minTopCss, (startYcss || 0) - leadInCss);
  return Math.round(topCss * (scale || 1));
}

// --- pure: how long the band rests on one line in hands-free mode -------
// Auto-advance (line-lock) steps the band down one OCR'd line at a time at the
// reader's own pace, so no cursor is needed. Each line's dwell time scales with
// its word count and the measured WPM, with a floor so short lines don't flash.
export function lineDurationMs(text, wpm, { minMs = 500 } = {}) {
  const words = Math.max(1, String(text || "").trim().split(/\s+/).filter(Boolean).length);
  return Math.max(minMs, (words / (wpm > 0 ? wpm : 200)) * 60000);
}

// --- pure: cheap frame signature for caching ---------------------------
// FNV-1a over a downscaled frame's bytes. Same screen → same hash, so we can
// skip re-running Tesseract (the slow part) when nothing under the band changed.
export function hashBytes(bytes) {
  let h = 2166136261 >>> 0;
  const n = bytes ? bytes.length : 0;
  for (let i = 0; i < n; i++) { h ^= bytes[i]; h = Math.imul(h, 16777619) >>> 0; }
  return (h >>> 0).toString(16);
}

// --- browser/Electron: capture + OCR -----------------------------------
let _worker = null;
let _cache = null; // { sig, startY, lines } — last OCR result, reused if unchanged
async function getWorker() {
  if (_worker) return _worker;
  const mod = await import("https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.esm.min.js");
  const T = mod.default || mod;
  _worker = await T.createWorker("eng");
  return _worker;
}
function loadImage(dataURL) {
  return new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = dataURL; });
}
// Downscale the frame to a tiny canvas and hash it — a fast "did the screen
// change?" signature that ignores sub-pixel noise.
function frameSignature(img) {
  const c = document.createElement("canvas");
  c.width = 48; c.height = 48;
  const ctx = c.getContext("2d");
  ctx.drawImage(img, 0, 0, 48, 48);
  return hashBytes(ctx.getImageData(0, 0, 48, 48).data);
}

// Capture the screen (via Electron main) and OCR it into lines expressed in
// CSS/overlay pixels (image px ÷ display scale), ready to position the band.
// Region-only: OCR just the strip from `startY` (the pointer band, CSS px) down
// to the bottom. Pass startY omitted/0 to read the whole screen below the menu
// bar. The crop's top offset is added back so returned coords stay full-screen.
export async function ocrScreenToLines({ startY = 0 } = {}) {
  if (!window.lexDesktop || !window.lexDesktop.captureScreen) throw new Error("Screen capture is only available in the desktop app.");
  const cap = await window.lexDesktop.captureScreen();     // { dataURL, scale }
  const img = await loadImage(cap.dataURL);
  const scale = cap.scale || 1;

  // Cache: if the screen and start line are unchanged, reuse the last OCR
  // instead of re-running Tesseract (the expensive step).
  const sig = frameSignature(img);
  if (_cache && _cache.sig === sig && _cache.startY === startY) return _cache.lines;

  // Crop to the region from the pointer line downward (device px).
  const topPx = Math.min(cropTopPx(startY, scale), Math.max(0, img.height - 1));
  const cropH = Math.max(1, img.height - topPx);
  const canvas = document.createElement("canvas");
  canvas.width = img.width; canvas.height = cropH;
  canvas.getContext("2d").drawImage(img, 0, topPx, img.width, cropH, 0, 0, img.width, cropH);

  const worker = await getWorker();
  const { data } = await worker.recognize(canvas);
  // Shift word Y back into full-screen image space before scaling to CSS px.
  const words = (data.words || []).map((w) => ({ text: w.text, x0: w.bbox.x0, y0: w.bbox.y0 + topPx, x1: w.bbox.x1, y1: w.bbox.y1 + topPx }));
  const lines = buildLinesFromWords(words).map((l) => ({
    text: l.text,
    top: l.y0 / scale, bottom: l.y1 / scale, left: l.x0 / scale, right: l.x1 / scale,
  }));
  _cache = { sig, startY, lines };
  return lines;
}
