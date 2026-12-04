// src/ui/controls.js — Reading Interface
//
// Accessible settings panel + document input area. Every Prefs field gets
// one labeled, keyboard-focusable control (select/range with a visible
// live value via <output>). Renders plain semantic HTML (fieldset/legend/
// label+input) so it degrades gracefully even without reader.css.
//
// This module reads two things from outside its own ownership area:
//   - src/text/document.js's parseText/parseFile (Text/Document engineer's
//     parsers), to turn pasted text / uploaded files into a Document.
//   - src/state/preferences.js's DEFAULT_PREFS (Interaction & State), only
//     to know the reset target and to render sensible initial values before
//     the store has anything — this is a read-only import, never a write.

import { parseText, parseFile } from "../text/document.js";
import { DEFAULT_PREFS } from "../state/preferences.js";

const FONT_OPTIONS = [
  { value: "OpenDyslexic, Verdana, Arial, sans-serif", label: "OpenDyslexic (dyslexia-friendly)" },
  { value: "Verdana, Arial, sans-serif", label: "Verdana" },
  { value: "Arial, Helvetica, sans-serif", label: "Arial" },
  { value: "'Comic Sans MS', 'Comic Sans', cursive, sans-serif", label: "Comic Sans MS" },
  { value: "Georgia, 'Times New Roman', serif", label: "Georgia (serif)" },
  { value: "system-ui, -apple-system, sans-serif", label: "System default" },
];

const THEME_OPTIONS = [
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
  { value: "cream", label: "Cream" },
];

const MODE_OPTIONS = [
  { value: "manual", label: "Manual" },
  { value: "auto-scroll", label: "Auto-scroll" },
  { value: "auto-webcam", label: "Auto (webcam-assisted)" },
];

/**
 * @param {HTMLElement} rootEl
 * @param {{
 *   store: object,
 *   onPrefsChange?: (partialPrefs: object) => void,
 *   onLoadDocument?: (document: object) => void,
 *   onToggleWebcam?: (enabled: boolean) => void,
 *   onCalibrate?: () => void,
 *   onModeChange?: (mode: string) => void,
 *   onToggleReadAloud?: (on: boolean) => void,
 *   tts?: { isSupported: () => boolean, getVoices: () => Array, onVoicesChanged: (cb) => (()=>void) },
 * }} deps
 * @returns {{ refresh: () => void, setReadingState: (on:boolean)=>void, destroy: () => void }}
 */
export function createControls(rootEl, {
  store,
  onPrefsChange,
  onLoadDocument,
  onToggleWebcam,
  onCalibrate,
  onModeChange,
  onPreviewTracking,
  onToggleReadAloud,
  tts,
} = {}) {
  if (!rootEl) throw new Error("createControls requires a root element");

  rootEl.innerHTML = "";
  rootEl.classList.add("lx-controls-root");

  const details = document.createElement("details");
  details.className = "lx-controls";
  details.open = true;

  const summary = document.createElement("summary");
  summary.textContent = "Reading settings";
  details.appendChild(summary);

  const body = document.createElement("div");
  body.className = "lx-controls-body";
  details.appendChild(body);
  rootEl.appendChild(details);

  body.innerHTML = `
    <fieldset class="lx-field-group">
      <legend>Load a document</legend>
      <div class="lx-row">
        <label for="lx-paste-text">Paste text to read</label>
        <textarea id="lx-paste-text" rows="4" placeholder="Paste or type text here…"></textarea>
      </div>
      <div class="lx-row lx-row-inline">
        <button type="button" id="lx-load-pasted">Load pasted text</button>
      </div>
      <div class="lx-row">
        <label for="lx-file-input">Or open a .txt / .html file</label>
        <input type="file" id="lx-file-input" accept=".txt,.html,.htm,text/plain,text/html" />
      </div>
      <p id="lx-doc-status" class="lx-doc-status" role="status" aria-live="polite"></p>
    </fieldset>

    <fieldset class="lx-field-group">
      <legend>Appearance</legend>
      <div class="lx-row">
        <label for="lx-font-family">Font</label>
        <select id="lx-font-family"></select>
      </div>
      <div class="lx-row">
        <label for="lx-font-size">Font size (<output id="lx-font-size-val"></output>px)</label>
        <input type="range" id="lx-font-size" min="14" max="36" step="1" />
      </div>
      <div class="lx-row">
        <label for="lx-line-spacing">Line spacing (<output id="lx-line-spacing-val"></output>)</label>
        <input type="range" id="lx-line-spacing" min="1.2" max="2.6" step="0.1" />
      </div>
      <div class="lx-row">
        <label for="lx-letter-spacing">Letter spacing (<output id="lx-letter-spacing-val"></output>em)</label>
        <input type="range" id="lx-letter-spacing" min="0" max="0.3" step="0.01" />
      </div>
      <div class="lx-row">
        <label for="lx-text-width">Column width (<output id="lx-text-width-val"></output>ch)</label>
        <input type="range" id="lx-text-width" min="30" max="100" step="1" />
      </div>
      <div class="lx-row">
        <label for="lx-theme">Theme</label>
        <select id="lx-theme"></select>
      </div>
      <div class="lx-row">
        <label for="lx-highlight-opacity">Highlight strength (<output id="lx-highlight-opacity-val"></output>)</label>
        <input type="range" id="lx-highlight-opacity" min="0" max="1" step="0.05" />
      </div>
      <div class="lx-row">
        <label for="lx-dim-opacity">Dim strength (<output id="lx-dim-opacity-val"></output>)</label>
        <input type="range" id="lx-dim-opacity" min="0" max="1" step="0.05" />
      </div>
      <div class="lx-row">
        <label for="lx-window-lines">Context lines around active (<output id="lx-window-lines-val"></output>)</label>
        <input type="range" id="lx-window-lines" min="0" max="4" step="1" />
      </div>
      <div class="lx-row lx-row-inline">
        <input type="checkbox" id="lx-active-dys-font" />
        <label for="lx-active-dys-font">Show the current line in a dyslexia-friendly font</label>
      </div>
    </fieldset>

    <fieldset class="lx-field-group">
      <legend>Reading mode</legend>
      <div class="lx-row">
        <label for="lx-mode-select">Mode</label>
        <select id="lx-mode-select"></select>
      </div>
      <div class="lx-row" id="lx-autoscroll-row">
        <label for="lx-autoscroll-wpm">Auto-scroll speed (<output id="lx-autoscroll-wpm-val"></output> wpm)</label>
        <input type="range" id="lx-autoscroll-wpm" min="80" max="400" step="10" />
      </div>
      <div class="lx-row lx-row-inline">
        <input type="checkbox" id="lx-webcam-toggle" />
        <label for="lx-webcam-toggle">Enable webcam assist (opt-in, local only)</label>
      </div>
      <p class="lx-privacy-note" style="font-size:0.85em; opacity:0.85; margin:0.15em 0 0.4em;">
        Video is analyzed on your device to estimate which line you're reading.
        It is never uploaded, recorded, or stored. The camera only runs while
        this is on, and never starts by itself.
      </p>
      <div class="lx-row lx-row-inline">
        <input type="checkbox" id="lx-remember-calibration" />
        <label for="lx-remember-calibration">Remember calibration on this device</label>
      </div>
      <div class="lx-row lx-row-inline">
        <button type="button" id="lx-calibrate-btn" disabled>Calibrate webcam</button>
        <button type="button" id="lx-preview-btn">Preview tracking (demo)</button>
      </div>
      <p class="lx-hint" style="font-size:0.85em; opacity:0.85; margin:0.15em 0 0;">
        "Preview tracking" simulates a reader (no camera) so you can see how the
        window follows along before enabling your webcam.
      </p>
    </fieldset>

    <fieldset class="lx-field-group">
      <legend>Read aloud</legend>
      <div class="lx-row lx-row-inline">
        <button type="button" id="lx-read-aloud" aria-pressed="false">▶ Read aloud</button>
      </div>
      <div class="lx-row">
        <label for="lx-tts-rate">Speed (<output id="lx-tts-rate-val"></output>×)</label>
        <input type="range" id="lx-tts-rate" min="0.5" max="1.5" step="0.1" />
      </div>
      <div class="lx-row">
        <label for="lx-tts-voice">Voice</label>
        <select id="lx-tts-voice"></select>
      </div>
      <p class="lx-hint" style="font-size:0.85em; opacity:0.85; margin:0.15em 0 0;">
        Reads from the current line onward, highlighting each line as it speaks.
        Voices come from your device and are spoken on-device — nothing is uploaded.
      </p>
    </fieldset>

    <div class="lx-row lx-row-inline">
      <button type="button" id="lx-reset-btn">Reset to defaults</button>
    </div>
  `;

  const fontSelect = body.querySelector("#lx-font-family");
  FONT_OPTIONS.forEach((opt) => fontSelect.appendChild(new Option(opt.label, opt.value)));

  const themeSelect = body.querySelector("#lx-theme");
  THEME_OPTIONS.forEach((opt) => themeSelect.appendChild(new Option(opt.label, opt.value)));

  const modeSelect = body.querySelector("#lx-mode-select");
  MODE_OPTIONS.forEach((opt) => modeSelect.appendChild(new Option(opt.label, opt.value)));

  const els = {
    pasteText: body.querySelector("#lx-paste-text"),
    loadPastedBtn: body.querySelector("#lx-load-pasted"),
    fileInput: body.querySelector("#lx-file-input"),
    docStatus: body.querySelector("#lx-doc-status"),
    fontFamily: fontSelect,
    fontSize: body.querySelector("#lx-font-size"),
    fontSizeVal: body.querySelector("#lx-font-size-val"),
    lineSpacing: body.querySelector("#lx-line-spacing"),
    lineSpacingVal: body.querySelector("#lx-line-spacing-val"),
    letterSpacing: body.querySelector("#lx-letter-spacing"),
    letterSpacingVal: body.querySelector("#lx-letter-spacing-val"),
    textWidth: body.querySelector("#lx-text-width"),
    textWidthVal: body.querySelector("#lx-text-width-val"),
    theme: themeSelect,
    highlightOpacity: body.querySelector("#lx-highlight-opacity"),
    highlightOpacityVal: body.querySelector("#lx-highlight-opacity-val"),
    dimOpacity: body.querySelector("#lx-dim-opacity"),
    dimOpacityVal: body.querySelector("#lx-dim-opacity-val"),
    windowLines: body.querySelector("#lx-window-lines"),
    windowLinesVal: body.querySelector("#lx-window-lines-val"),
    activeDysFont: body.querySelector("#lx-active-dys-font"),
    mode: modeSelect,
    autoscrollRow: body.querySelector("#lx-autoscroll-row"),
    autoscrollWpm: body.querySelector("#lx-autoscroll-wpm"),
    autoscrollWpmVal: body.querySelector("#lx-autoscroll-wpm-val"),
    webcamToggle: body.querySelector("#lx-webcam-toggle"),
    rememberCalibration: body.querySelector("#lx-remember-calibration"),
    calibrateBtn: body.querySelector("#lx-calibrate-btn"),
    previewBtn: body.querySelector("#lx-preview-btn"),
    readAloudBtn: body.querySelector("#lx-read-aloud"),
    ttsRate: body.querySelector("#lx-tts-rate"),
    ttsRateVal: body.querySelector("#lx-tts-rate-val"),
    ttsVoice: body.querySelector("#lx-tts-voice"),
    resetBtn: body.querySelector("#lx-reset-btn"),
  };

  // Read-aloud availability + voice list. Guarded so the panel still renders
  // (just disabled here) when the browser has no speechSynthesis.
  const ttsSupported = !!(tts && tts.isSupported && tts.isSupported());
  let reading = false; // reflected on the toggle button

  function populateVoices() {
    if (!ttsSupported || !els.ttsVoice) return;
    const want = els.ttsVoice.value || currentPrefs().ttsVoice || "";
    const voices = tts.getVoices() || [];
    els.ttsVoice.innerHTML = "";
    els.ttsVoice.appendChild(new Option("Automatic (device default)", ""));
    voices.forEach((v) => els.ttsVoice.appendChild(new Option(`${v.name} — ${v.lang}`, v.name)));
    els.ttsVoice.value = want;
  }

  function setDocStatus(message, isError) {
    els.docStatus.textContent = message || "";
    els.docStatus.classList.toggle("lx-doc-status-error", !!isError);
  }

  function currentPrefs() {
    const state = store && typeof store.getState === "function" ? store.getState() : {};
    return { ...DEFAULT_PREFS, ...(state.prefs || {}) };
  }

  function ensureFontOptionExists(value) {
    const exists = Array.from(fontSelect.options).some((o) => o.value === value);
    if (!exists) fontSelect.appendChild(new Option(value, value));
  }

  function syncFromState() {
    const prefs = currentPrefs();

    ensureFontOptionExists(prefs.fontFamily);
    els.fontFamily.value = prefs.fontFamily;

    els.fontSize.value = prefs.fontSizePx;
    els.fontSizeVal.textContent = prefs.fontSizePx;

    els.lineSpacing.value = prefs.lineSpacing;
    els.lineSpacingVal.textContent = prefs.lineSpacing;

    els.letterSpacing.value = prefs.letterSpacingEm;
    els.letterSpacingVal.textContent = prefs.letterSpacingEm;

    els.textWidth.value = prefs.textWidthCh;
    els.textWidthVal.textContent = prefs.textWidthCh;

    els.theme.value = prefs.theme;

    els.highlightOpacity.value = prefs.highlightOpacity;
    els.highlightOpacityVal.textContent = prefs.highlightOpacity;

    els.dimOpacity.value = prefs.dimOpacity;
    els.dimOpacityVal.textContent = prefs.dimOpacity;

    els.windowLines.value = prefs.windowLines;
    els.windowLinesVal.textContent = prefs.windowLines;

    els.activeDysFont.checked = !!prefs.activeLineDyslexicFont;

    els.mode.value = prefs.mode;
    els.autoscrollRow.style.display = prefs.mode === "auto-scroll" ? "" : "none";

    els.autoscrollWpm.value = prefs.autoScrollWpm;
    els.autoscrollWpmVal.textContent = prefs.autoScrollWpm;

    els.webcamToggle.checked = !!prefs.webcamEnabled;
    els.rememberCalibration.checked = !!prefs.rememberCalibration;
    els.calibrateBtn.disabled = !prefs.webcamEnabled;

    const rate = Number(prefs.ttsRate) || 1;
    els.ttsRate.value = rate;
    els.ttsRateVal.textContent = rate.toFixed(1);
    if (ttsSupported) els.ttsVoice.value = prefs.ttsVoice || "";
  }

  function emitPrefsChange(partial) {
    if (typeof onPrefsChange === "function") onPrefsChange(partial);
  }

  els.loadPastedBtn.addEventListener("click", () => {
    const text = els.pasteText.value;
    if (!text || !text.trim()) {
      setDocStatus("Nothing to load — paste some text first.", true);
      return;
    }
    try {
      const doc = parseText(text);
      if (typeof onLoadDocument === "function") onLoadDocument(doc);
      const count = doc.paragraphs.length;
      setDocStatus(`Loaded pasted text (${count} paragraph${count === 1 ? "" : "s"}).`, false);
    } catch (err) {
      setDocStatus(`Could not read that text: ${err && err.message ? err.message : err}`, true);
    }
  });

  els.fileInput.addEventListener("change", async () => {
    const file = els.fileInput.files && els.fileInput.files[0];
    if (!file) return;
    try {
      const doc = await parseFile(file);
      if (typeof onLoadDocument === "function") onLoadDocument(doc);
      setDocStatus(`Loaded "${file.name}".`, false);
    } catch (err) {
      setDocStatus(err && err.message ? err.message : "Could not open that file.", true);
    } finally {
      els.fileInput.value = "";
    }
  });

  els.fontFamily.addEventListener("change", () => emitPrefsChange({ fontFamily: els.fontFamily.value }));

  els.fontSize.addEventListener("input", () => {
    const v = Number(els.fontSize.value);
    els.fontSizeVal.textContent = v;
    emitPrefsChange({ fontSizePx: v });
  });

  els.lineSpacing.addEventListener("input", () => {
    const v = Number(els.lineSpacing.value);
    els.lineSpacingVal.textContent = v;
    emitPrefsChange({ lineSpacing: v });
  });

  els.letterSpacing.addEventListener("input", () => {
    const v = Number(els.letterSpacing.value);
    els.letterSpacingVal.textContent = v;
    emitPrefsChange({ letterSpacingEm: v });
  });

  els.textWidth.addEventListener("input", () => {
    const v = Number(els.textWidth.value);
    els.textWidthVal.textContent = v;
    emitPrefsChange({ textWidthCh: v });
  });

  els.theme.addEventListener("change", () => emitPrefsChange({ theme: els.theme.value }));

  els.highlightOpacity.addEventListener("input", () => {
    const v = Number(els.highlightOpacity.value);
    els.highlightOpacityVal.textContent = v;
    emitPrefsChange({ highlightOpacity: v });
  });

  els.dimOpacity.addEventListener("input", () => {
    const v = Number(els.dimOpacity.value);
    els.dimOpacityVal.textContent = v;
    emitPrefsChange({ dimOpacity: v });
  });

  els.windowLines.addEventListener("input", () => {
    const v = Number(els.windowLines.value);
    els.windowLinesVal.textContent = v;
    emitPrefsChange({ windowLines: v });
  });

  els.activeDysFont.addEventListener("change", () => {
    emitPrefsChange({ activeLineDyslexicFont: els.activeDysFont.checked });
  });

  els.autoscrollWpm.addEventListener("input", () => {
    const v = Number(els.autoscrollWpm.value);
    els.autoscrollWpmVal.textContent = v;
    emitPrefsChange({ autoScrollWpm: v });
  });

  els.mode.addEventListener("change", () => {
    els.autoscrollRow.style.display = els.mode.value === "auto-scroll" ? "" : "none";
    if (typeof onModeChange === "function") onModeChange(els.mode.value);
  });

  els.webcamToggle.addEventListener("change", () => {
    els.calibrateBtn.disabled = !els.webcamToggle.checked;
    if (typeof onToggleWebcam === "function") onToggleWebcam(els.webcamToggle.checked);
  });

  els.rememberCalibration.addEventListener("change", () => {
    emitPrefsChange({ rememberCalibration: els.rememberCalibration.checked });
  });

  els.calibrateBtn.addEventListener("click", () => {
    if (typeof onCalibrate === "function") onCalibrate();
  });

  els.previewBtn.addEventListener("click", () => {
    if (typeof onPreviewTracking === "function") onPreviewTracking();
  });

  // --- Read aloud (text-to-speech) ---
  let unsubscribeVoices = null;
  if (!ttsSupported) {
    els.readAloudBtn.disabled = true;
    els.readAloudBtn.textContent = "Read aloud (not supported here)";
    els.ttsRate.disabled = true;
    els.ttsVoice.disabled = true;
    els.ttsVoice.appendChild(new Option("Unavailable in this browser", ""));
  } else {
    populateVoices();
    unsubscribeVoices = tts.onVoicesChanged(() => populateVoices());

    els.readAloudBtn.addEventListener("click", () => {
      if (typeof onToggleReadAloud === "function") onToggleReadAloud(!reading);
    });

    els.ttsRate.addEventListener("input", () => {
      const v = Number(els.ttsRate.value);
      els.ttsRateVal.textContent = v.toFixed(1);
      emitPrefsChange({ ttsRate: v });
    });

    els.ttsVoice.addEventListener("change", () => emitPrefsChange({ ttsVoice: els.ttsVoice.value }));
  }

  // Reflect play/stop state driven by the app (e.g. reading finished on its own).
  function setReadingState(on) {
    reading = !!on;
    els.readAloudBtn.textContent = reading ? "◼ Stop reading" : "▶ Read aloud";
    els.readAloudBtn.setAttribute("aria-pressed", reading ? "true" : "false");
    els.readAloudBtn.classList.toggle("lx-reading", reading);
  }

  els.resetBtn.addEventListener("click", () => {
    emitPrefsChange({ ...DEFAULT_PREFS });
    if (typeof onModeChange === "function") onModeChange(DEFAULT_PREFS.mode);
    if (typeof onToggleWebcam === "function") onToggleWebcam(DEFAULT_PREFS.webcamEnabled);
    setDocStatus("Preferences reset to defaults.", false);
    syncFromState();
  });

  let unsubscribe = null;
  if (store && typeof store.subscribe === "function") {
    unsubscribe = store.subscribe(() => syncFromState());
  }

  syncFromState();

  return {
    refresh: syncFromState,
    setReadingState,
    destroy() {
      if (unsubscribe) unsubscribe();
      if (unsubscribeVoices) unsubscribeVoices();
    },
  };
}
