// desktop/renderer/loader.js — ingests any source (PDF / text / web article)
// into clean, reflowed paragraphs inside #content, then applies the shared
// Lexline reading engine (overlay/inject.js). Reflowing (rather than showing a
// PDF's raw layout) is deliberate: it makes any document comfortable and lets
// the reading window, read-aloud, WPM and the reading profile all work the same
// way regardless of where the text came from.
//
// Testable standalone in a browser (PDF + text work; web URLs need the Electron
// shell, which fetches without CORS). window.LexReader exposes the loaders.

import * as pdfjs from "https://cdn.jsdelivr.net/npm/pdfjs-dist@4.7.76/build/pdf.min.mjs";
pdfjs.GlobalWorkerOptions.workerSrc = "https://cdn.jsdelivr.net/npm/pdfjs-dist@4.7.76/build/pdf.worker.min.mjs";
import { googleDocsExportUrl, looksLikeSignInOrShell } from "./urlutil.js";

const content = () => document.getElementById("content");
const setStatus = (msg) => { const s = document.getElementById("status"); if (s) s.textContent = msg || ""; };

// ---- PDF → reflowed paragraphs ----------------------------------------
async function extractPdf(data) {
  const pdf = await pdfjs.getDocument({ data }).promise;
  const paragraphs = [];
  for (let pn = 1; pn <= pdf.numPages; pn++) {
    const page = await pdf.getPage(pn);
    const tc = await page.getTextContent();
    // Group text items into visual lines by their y position.
    const lines = [];
    for (const it of tc.items) {
      if (!it.str) continue;
      const y = it.transform[5], x = it.transform[4];
      const h = it.height || Math.abs(it.transform[3]) || 10;
      let line = lines.find((l) => Math.abs(l.y - y) <= Math.max(2, h * 0.5));
      if (!line) { line = { y, h, parts: [] }; lines.push(line); }
      line.parts.push({ x, str: it.str, w: it.width || 0 });
    }
    lines.sort((a, b) => b.y - a.y); // PDF y increases upward → top first
    const lineTexts = lines.map((l) => {
      l.parts.sort((a, b) => a.x - b.x);
      let s = "";
      for (let i = 0; i < l.parts.length; i++) {
        const p = l.parts[i];
        if (i > 0) {
          const prev = l.parts[i - 1];
          const gap = p.x - (prev.x + prev.w);
          // Only a real inter-word gap (not kerning between glyphs) becomes a
          // space; and never double a space the item already carries.
          if (gap > l.h * 0.45 && !s.endsWith(" ") && !p.str.startsWith(" ")) s += " ";
        }
        s += p.str;
      }
      return { y: l.y, h: l.h, text: s.replace(/\s+/g, " ").trim() };
    }).filter((l) => l.text);
    // Lines → paragraphs on a larger vertical gap.
    let cur = "", prevY = null, prevH = null;
    for (const l of lineTexts) {
      if (prevY !== null && (prevY - l.y) > prevH * 1.8) { if (cur.trim()) paragraphs.push(cur.trim()); cur = ""; }
      // join hyphenated line breaks
      if (cur.endsWith("-")) cur = cur.slice(0, -1) + l.text;
      else cur += (cur ? " " : "") + l.text;
      prevY = l.y; prevH = l.h;
    }
    if (cur.trim()) paragraphs.push(cur.trim());
  }
  return paragraphs;
}

// ---- HTML (web article) → paragraphs ----------------------------------
function extractHtml(html) {
  const doc = new DOMParser().parseFromString(html, "text/html");
  doc.querySelectorAll("script,style,nav,header,footer,aside,noscript,form").forEach((e) => e.remove());
  // pick the densest article container
  let root = doc.querySelector("article, main, [role='main']");
  if (!root) {
    let best = doc.body, score = 0;
    for (const el of doc.querySelectorAll("div, section, article, main")) {
      let s = 0; for (const p of el.querySelectorAll("p")) s += (p.textContent || "").length;
      if (s > score) { score = s; best = el; }
    }
    root = best;
  }
  const title = (doc.querySelector("h1")?.textContent || doc.title || "").trim();
  const paras = [...root.querySelectorAll("p, h1, h2, h3, li, blockquote")]
    .map((e) => (e.textContent || "").replace(/\s+/g, " ").trim())
    .filter((t) => t.length > 1);
  return { title, paras: paras.length ? paras : [(root.textContent || "").replace(/\s+/g, " ").trim()] };
}

// ---- render + apply engine --------------------------------------------
function textColour(bg, contrast) {
  const h = String(bg).replace("#", "");
  const lum = 0.2126 * parseInt(h.substr(0, 2), 16) + 0.7152 * parseInt(h.substr(2, 2), 16) + 0.0722 * parseInt(h.substr(4, 2), 16);
  if (lum < 110) return contrast === "strong" ? "#ffffff" : "#e3e1db";
  return contrast === "strong" ? "#15120d" : "#3a352c";
}
function applyProfile() {
  let p = null;
  try { p = JSON.parse(localStorage.getItem("lexline.profile") || "null"); } catch {}
  const c = content();
  const FONTS = { sans: "Verdana,Arial,sans-serif", comic: '"Comic Sans MS",cursive,sans-serif', dyslexic: 'OpenDyslexic,"Comic Sans MS",Verdana,sans-serif', lexend: '"Lexend",system-ui,sans-serif' };
  if (p) {
    c.style.setProperty("--doc-font", FONTS[p.fontKey] || FONTS.sans);
    c.style.setProperty("--doc-size", (p.size || 19) + "px");
    c.style.setProperty("--doc-line", String(p.line || 1.6));
    c.style.setProperty("--doc-letter", p.letterWide ? "0.09em" : "0.02em");
    c.style.setProperty("--doc-word", p.letterWide ? "0.18em" : "normal");
    c.style.setProperty("--doc-width", (p.lineLen || 64) + "ch");
    c.style.setProperty("--doc-align", p.align || "left");
    c.style.setProperty("--doc-bg", p.bg || "#f6ecd9");
    document.body.style.background = p.bg || "#f6ecd9";
    c.style.color = textColour(p.bg || "#f6ecd9", p.contrast);
  }
}

function renderParagraphs(title, paras) {
  const c = content();
  c.innerHTML = "";
  if (title) { const h = document.createElement("h1"); h.textContent = title; c.appendChild(h); }
  for (const t of paras) { const el = document.createElement("p"); el.textContent = t; c.appendChild(el); }
  applyProfile();
  setStatus(`${paras.length} paragraph${paras.length === 1 ? "" : "s"} loaded.`);
  ensureEngine();
}

let engineLoaded = false;
function ensureEngine() {
  if (engineLoaded) { window.__lexline?.setActive?.(true); return; } // setActive is idempotent + re-scans
  engineLoaded = true;
  const s = document.createElement("script");
  s.type = "module"; s.src = "./shared/inject.js?" + Date.now();
  s.onload = () => setTimeout(() => window.__lexline?.setActive?.(true), 150);
  document.body.appendChild(s);
}

// ---- public API + input wiring ----------------------------------------
export const LexReader = {
  async openPdfData(arrayBuffer, title) {
    setStatus("Reading PDF…");
    const paras = await extractPdf(arrayBuffer);
    renderParagraphs(title || "", paras);
  },
  openText(text, title) {
    const paras = text.split(/\n\s*\n/).map((t) => t.replace(/\s+/g, " ").trim()).filter(Boolean);
    renderParagraphs(title || "", paras);
  },
  async openUrl(url) {
    if (!window.lexDesktop?.fetchUrl) { setStatus("Opening web pages needs the desktop app (browsers block cross-site fetches)."); return; }
    const docExport = googleDocsExportUrl(url);
    setStatus(docExport ? "Reading your Google Doc…" : "Fetching page…");
    try {
      const raw = await window.lexDesktop.fetchUrl(docExport || url);
      if (docExport) {
        // Google Docs: the export endpoint gives plain text for public / link-
        // shared docs; a private doc redirects to a sign-in/shell page instead.
        if (looksLikeSignInOrShell(raw)) {
          setStatus("That Google Doc is private, so it can't be read by link. In Chrome use File → Download → Plain text (.txt) or PDF, then open that file here.");
          return;
        }
        this.openText(raw.replace(/\r/g, ""), "Google Doc");
        return;
      }
      const { title, paras } = extractHtml(raw);
      renderParagraphs(title, paras);
    } catch (e) { setStatus("Couldn't open that page: " + (e?.message || e)); }
  },
  // Auto-detect the page currently open in Chrome and read it.
  async openChromeTab() {
    if (!window.lexDesktop?.chromeActiveUrl) { setStatus("Reading your Chrome tab needs the desktop app."); return; }
    setStatus("Finding your Chrome tab…");
    const { url, error } = await window.lexDesktop.chromeActiveUrl();
    if (error) { setStatus("Couldn't reach Chrome: " + error); return; }
    if (!url) { setStatus("No page found — open a tab in Google Chrome, then try again."); return; }
    if (!/^https?:\/\//i.test(url)) { setStatus("That Chrome tab isn't a web page (" + url.split(":")[0] + ":…)."); return; }
    const inp = document.getElementById("url-input"); if (inp) inp.value = url;
    await this.openUrl(url);
  },
  async openFile(file) {
    if (!file) return;
    const name = file.name.replace(/\.[^.]+$/, "");
    if (/\.pdf$/i.test(file.name) || file.type === "application/pdf") {
      await this.openPdfData(await file.arrayBuffer(), name);
    } else {
      this.openText(await file.text(), name);
    }
  },
};
window.LexReader = LexReader;

addEventListener("DOMContentLoaded", () => {
  document.getElementById("file-input")?.addEventListener("change", (e) => LexReader.openFile(e.target.files[0]));
  document.getElementById("url-go")?.addEventListener("click", () => {
    const u = document.getElementById("url-input")?.value?.trim(); if (u) LexReader.openUrl(u);
  });
  document.getElementById("chrome-go")?.addEventListener("click", () => LexReader.openChromeTab());
  // drag & drop anywhere
  addEventListener("dragover", (e) => e.preventDefault());
  addEventListener("drop", (e) => { e.preventDefault(); const f = e.dataTransfer?.files?.[0]; if (f) LexReader.openFile(f); });
  // Personalize (eye test) → re-apply the new profile to the open document live.
  document.getElementById("personalize")?.addEventListener("click", () => window.lexDesktop?.openSettings?.());
  window.lexDesktop?.onProfileUpdated?.(() => { applyProfile(); window.__lexline?.reloadPrefs?.(); window.__lexline?.recompute?.(); });
  // One-click read aloud: start from the current line; click again to stop.
  const readBtn = document.getElementById("read-aloud");
  const syncReadBtn = () => {
    const playing = !!window.__lexline?._state?.().playing;
    readBtn.textContent = playing ? "⏹ Stop reading" : "🔊 Read aloud";
  };
  readBtn?.addEventListener("click", () => {
    const L = window.__lexline;
    if (!L || !document.querySelector("#content p")) { setStatus("Open something to read first."); return; }
    if (L._state().playing) L.stopTTS(); else L.startTTS();
    syncReadBtn();
  });
  setInterval(() => readBtn && syncReadBtn(), 500); // reflect when reading finishes or Esc stops it
  // Electron "open file" menu bridge
  window.lexDesktop?.onOpenFilePath?.(async (path, bytes) => {
    const name = path.split("/").pop().replace(/\.[^.]+$/, "");
    if (/\.pdf$/i.test(path)) await LexReader.openPdfData(bytes, name);
    else LexReader.openText(new TextDecoder().decode(bytes), name);
  });
});
