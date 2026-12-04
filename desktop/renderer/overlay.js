// desktop/renderer/overlay.js — the transparent reading-band overlay.
//
// Reading mode on: show a bright band that follows the pointer's vertical
// position and dim everything else (over whatever app is beneath this
// transparent, click-through Electron window). Off: hide entirely — the real
// screen is untouched. The band also nudges with the scroll wheel.

import { ocrScreenToLines, lineDurationMs } from "./ocr.js";

const root = document.getElementById("root");
const dimTop = document.getElementById("dimTop");
const dimBot = document.getElementById("dimBot");
const band = document.getElementById("band");
const hint = document.getElementById("hint");

let on = false;
let y = window.innerHeight / 2;
let bandH = 46;

// ---- apply the reading profile (eye-test) to the band's look -----------
// focus style: "dim" (default) darkens the rest, "blur" frosts it, "underline"
// marks the current line with a light touch. Dim strength comes from the shared
// reading prefs (same slider the reader's settings use), so one setting drives
// both. Called at start and whenever the profile changes.
function applyOverlayProfile() {
  let p = {}, o = {};
  try { p = JSON.parse(localStorage.getItem("lexline.profile") || "{}") || {}; } catch {}
  try { o = JSON.parse(localStorage.getItem("lexline.overlay.prefs") || "{}") || {}; } catch {}
  const focus = p.focus || "dim";
  const dim = Math.min(0.85, Math.max(0.12, Number(o.dim) || 0.6));
  const hl = Math.min(0.6, Math.max(0.05, Number(o.highlight) || 0.18));
  const s = root.style;
  s.setProperty("--band-bg", `rgba(255,208,120,${hl})`);
  if (focus === "blur") {
    s.setProperty("--dim-bg", "rgba(12,14,18,0.18)");
    s.setProperty("--dim-blur", "blur(3.5px)");
    s.setProperty("--band-under", "transparent");
  } else if (focus === "underline") {
    s.setProperty("--dim-bg", "rgba(12,14,18,0.06)");
    s.setProperty("--dim-blur", "none");
    s.setProperty("--band-under", "#c07a1e");
  } else { // dim
    s.setProperty("--dim-bg", `rgba(12,14,18,${dim})`);
    s.setProperty("--dim-blur", "none");
    s.setProperty("--band-under", "transparent");
  }
}

// ---- hands-free line tracking (OCR the screen, follow the text) --------
// Two modes, both cursor-free: "speak" reads each line aloud; "auto" steps the
// band down the lines silently at reading pace. Scanning starts from the top of
// the screen (full screen, below the menu bar) so it finds everything.
let ocrLines = [], ocrIdx = 0, ocrMode = null; // null | "speak" | "auto"
let stepTimer = null;
const wpm = () => { try { return JSON.parse(localStorage.getItem("lexline.profile") || "{}").wpm || 200; } catch { return 200; } };
const rateFromWpm = (w) => Math.min(2, Math.max(0.5, (w || 200) / 160));

function hintMsg(text, keep) {
  hint.textContent = text;
  hint.classList.add("show");
  clearTimeout(hintMsg._t);
  if (!keep) hintMsg._t = setTimeout(() => hint.classList.remove("show"), 2600);
}

// Snap the band onto an OCR'd line (position + height hug the text).
function placeLine(i) {
  const l = ocrLines[i];
  y = (l.top + l.bottom) / 2;
  bandH = Math.max(30, (l.bottom - l.top) + 14);
  render();
}

async function startOcr(mode) { // "speak" | "auto"
  if (ocrMode) { stopOcr(); hintMsg(mode === "speak" ? "Stopped reading." : "Stopped."); return; }
  if (!on) setReading(true);
  hintMsg(mode === "speak" ? "Reading the screen aloud…" : "Finding the text…", true);
  try {
    ocrLines = await ocrScreenToLines({ startY: 0 }); // whole screen, top-down
  } catch (e) { hintMsg("Couldn't read the screen: " + (e?.message || e)); return; }
  if (!ocrLines.length) { hintMsg("No readable text found on screen."); return; }
  ocrIdx = 0; ocrMode = mode;
  if (mode === "speak") speakStep(); else autoStep();
}
function speakStep() {
  if (ocrMode !== "speak" || ocrIdx >= ocrLines.length) { stopOcr(); hintMsg("Finished."); return; }
  placeLine(ocrIdx);
  const u = new SpeechSynthesisUtterance(ocrLines[ocrIdx].text);
  u.rate = rateFromWpm(wpm());
  u.onend = () => { if (ocrMode === "speak") { ocrIdx++; speakStep(); } };
  speechSynthesis.cancel();
  speechSynthesis.speak(u);
}
function autoStep() {
  if (ocrMode !== "auto" || ocrIdx >= ocrLines.length) { stopOcr(); hintMsg("Finished."); return; }
  placeLine(ocrIdx);
  const ms = lineDurationMs(ocrLines[ocrIdx].text, wpm());
  stepTimer = setTimeout(() => { ocrIdx++; autoStep(); }, ms);
}
function stopOcr() {
  ocrMode = null;
  clearTimeout(stepTimer); stepTimer = null;
  speechSynthesis.cancel();
  bandH = 46; render();
}

function render() {
  if (!on) return;
  const H = window.innerHeight;
  const top = Math.round(Math.max(0, Math.min(H - bandH, y - bandH / 2)));
  const bottom = top + bandH;
  band.style.top = top + "px"; band.style.height = bandH + "px";
  dimTop.style.top = "0px"; dimTop.style.height = top + "px";
  dimBot.style.top = bottom + "px"; dimBot.style.height = Math.max(0, H - bottom) + "px";
}

function setReading(v) {
  on = !!v;
  root.style.display = on ? "block" : "none";
  if (on) {
    applyOverlayProfile();
    render();
    hintMsg("Reading mode on · ⌘⇧F auto-track the text · ⌘⇧O read aloud · ⌘⇧L to drop it", false);
  } else {
    stopOcr();
    hint.classList.remove("show");
  }
}

window.addEventListener("mousemove", (e) => {
  if (ocrMode) stopOcr();     // manual always wins
  y = e.clientY; render();
});
window.addEventListener("wheel", (e) => {
  if (ocrMode) stopOcr();
  y = Math.max(0, Math.min(window.innerHeight, y + e.deltaY * 0.25));
  render();
}, { passive: true });
window.addEventListener("resize", render);

// Electron drives reading mode + OCR via global hotkeys; in a plain browser
// (no bridge) fall back to a self-running demo so the effect is visible.
if (window.lexDesktop && window.lexDesktop.onReading) {
  window.lexDesktop.onReading(setReading);
  window.lexDesktop.onOcrRead?.(() => startOcr("speak"));
  window.lexDesktop.onAutoFind?.(() => startOcr("auto"));
  window.lexDesktop.onProfileUpdated?.(() => { applyOverlayProfile(); render(); });
} else {
  document.body.classList.add("demo");
  setReading(true);
}
