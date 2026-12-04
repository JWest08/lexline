// src/reader/reader.js — Reading Interface
//
// Owns the actual reading window: renders the Document (one element per
// paragraph, text wraps naturally) and keeps a highlight/dim overlay in
// sync with the active visual line via layout.js's LineMap.
//
// HIGHLIGHT / DIMMING TECHNIQUE (see also the header comment in reader.css):
// Visual lines are NOT wrapped in their own DOM elements — that would break
// natural text reflow. Instead the active line is a single absolutely
// positioned "highlight band" sized/positioned from the LineMap, and
// everything outside a small window around it is covered by absolutely
// positioned "scrim" panels whose background color equals the theme's page
// background. Because the scrims paint *above* the text at partial opacity,
// the glyphs underneath blend toward the background color instead of being
// hidden — a simple, reliable way to dim wrapped lines without per-line
// elements. All of these overlays are children of the same scrolling
// container as the paragraphs, so they scroll together with the text for
// free (see layout.js's "content coordinates" note).
//
// `windowLines` gets a genuine third tier rather than a binary
// dim/undim: a "near" scrim (lighter opacity) covers the neighbor lines
// kept partially lit, and a "far" scrim (full dimOpacity) covers everything
// beyond that. When windowLines is 0 the near scrims simply collapse to
// zero height.
//
// Movement: the highlight band's position is driven by `transform:
// translateY(...)` (GPU-friendly, transform-only) since it moves on every
// setActiveLine call. The scrim panels animate `top`/`height` directly
// instead of a pure transform — their two edges are independently variable
// (a "far" scrim's far edge is fixed at the container boundary while its
// near edge tracks the window), so representing that as a single transform
// would need extra wrapper elements for no real benefit at this scale: the
// deltas are one line-height (~1-2 rem) per step, not a continuous
// animation, so a short top/height transition is not a jank risk in
// practice. Both are capped at 150ms ease and are skipped entirely under
// prefers-reduced-motion.

import { computeLineMap } from "./layout.js";

const THEMES = ["light", "dark", "cream"];

function clamp01(value, fallback) {
  const n = typeof value === "number" && Number.isFinite(value) ? value : fallback;
  return Math.min(1, Math.max(0, n));
}

function prefersReducedMotion() {
  try {
    return !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  } catch {
    return false;
  }
}

/**
 * @param {HTMLElement} rootEl
 * @param {{ onReflow?: (lineMap: Array) => void, onLineClick?: (index:number) => void }} callbacks
 */
export function createReader(rootEl, { onReflow, onLineClick } = {}) {
  if (!rootEl) throw new Error("createReader requires a root element");

  let currentDocument = null;
  let currentPrefs = {};
  let lineMap = [];
  let activeIndex = 0;
  let destroyed = false;
  let pendingReflowFrame = null;

  rootEl.innerHTML = "";
  rootEl.classList.add("lx-reader-root");

  // Single element that is simultaneously: the width-constrained reading
  // column (max-width via CSS var, centered), the scroll viewport
  // (overflow-y: auto), and the positioning context (position: relative)
  // for the overlay layers. Keeping all three responsibilities on one
  // element is what makes the LineMap's "content coordinates" (see
  // layout.js) line up exactly with the overlay's `top`/`height` values.
  const containerEl = document.createElement("div");
  containerEl.className = "lx-reader-container";
  containerEl.setAttribute("role", "document");
  containerEl.setAttribute("aria-label", "Reading window");

  const scrimFarTop = document.createElement("div");
  scrimFarTop.className = "lx-scrim lx-scrim-far";
  scrimFarTop.setAttribute("aria-hidden", "true");

  const scrimNearTop = document.createElement("div");
  scrimNearTop.className = "lx-scrim lx-scrim-near";
  scrimNearTop.setAttribute("aria-hidden", "true");

  const scrimNearBottom = document.createElement("div");
  scrimNearBottom.className = "lx-scrim lx-scrim-near";
  scrimNearBottom.setAttribute("aria-hidden", "true");

  const scrimFarBottom = document.createElement("div");
  scrimFarBottom.className = "lx-scrim lx-scrim-far";
  scrimFarBottom.setAttribute("aria-hidden", "true");

  const highlightBand = document.createElement("div");
  highlightBand.className = "lx-highlight-band";
  highlightBand.setAttribute("aria-hidden", "true");

  const anchorBar = document.createElement("div");
  anchorBar.className = "lx-anchor-bar";
  highlightBand.appendChild(anchorBar);

  // Optional overlay that re-renders ONLY the active visual line's text in a
  // dyslexia-friendly font. Because paragraphs are single text nodes (no
  // per-line elements, so text can reflow), we can't restyle one visual line in
  // place — instead this opaque, font-swapped strip is drawn ON TOP of the
  // active line (z above the text), covering the original glyphs. Hidden unless
  // prefs.activeLineDyslexicFont is on.
  const activeFont = document.createElement("div");
  activeFont.className = "lx-active-font";
  activeFont.setAttribute("aria-hidden", "true");

  const paragraphsHost = document.createElement("div");
  paragraphsHost.className = "lx-paragraphs";

  containerEl.appendChild(scrimFarTop);
  containerEl.appendChild(scrimNearTop);
  containerEl.appendChild(scrimNearBottom);
  containerEl.appendChild(scrimFarBottom);
  containerEl.appendChild(highlightBand);
  containerEl.appendChild(paragraphsHost);
  containerEl.appendChild(activeFont);
  rootEl.appendChild(containerEl);

  function renderParagraphs(doc) {
    paragraphsHost.innerHTML = "";
    const paragraphs = (doc && Array.isArray(doc.paragraphs)) ? doc.paragraphs : [];
    if (paragraphs.length === 0) {
      const emptyEl = document.createElement("p");
      emptyEl.className = "lx-paragraph lx-empty-state";
      emptyEl.textContent = "No document loaded yet. Paste text or open a file to begin.";
      paragraphsHost.appendChild(emptyEl);
      return;
    }
    paragraphs.forEach((p) => {
      const pEl = document.createElement("p");
      pEl.className = "lx-paragraph";
      pEl.setAttribute("data-lexline-paragraph", "true");
      pEl.textContent = (p && typeof p.text === "string") ? p.text : "";
      paragraphsHost.appendChild(pEl);
    });
  }

  function applyThemeAndTypography(prefs) {
    for (const t of THEMES) rootEl.classList.remove(`lx-theme-${t}`);
    const theme = THEMES.includes(prefs.theme) ? prefs.theme : "light";
    rootEl.classList.add(`lx-theme-${theme}`);
    rootEl.classList.toggle("lx-reduced-motion", prefersReducedMotion());

    const style = containerEl.style;
    style.setProperty("--lx-font-family", prefs.fontFamily || "Verdana, Arial, sans-serif");
    style.setProperty("--lx-font-size", `${Number(prefs.fontSizePx) || 20}px`);
    style.setProperty("--lx-line-height", `${Number(prefs.lineSpacing) || 1.6}`);
    style.setProperty("--lx-letter-spacing", `${Number(prefs.letterSpacingEm) || 0}em`);
    style.setProperty("--lx-text-width", `${Number(prefs.textWidthCh) || 60}ch`);
    style.setProperty("--lx-highlight-opacity", `${clamp01(prefs.highlightOpacity, 1)}`);
    const dim = clamp01(prefs.dimOpacity, 0.35);
    style.setProperty("--lx-dim-alpha", `${dim}`);
    style.setProperty("--lx-dim-alpha-near", `${dim * 0.4}`);
  }

  function doReflow() {
    if (destroyed) return;
    lineMap = computeLineMap(containerEl);
    if (lineMap.length === 0) {
      activeIndex = 0;
    } else if (activeIndex >= lineMap.length) {
      activeIndex = lineMap.length - 1;
    }
    positionOverlaysForIndex(activeIndex, { smooth: false });
    if (typeof onReflow === "function") onReflow(lineMap);
  }

  function scheduleReflow() {
    if (pendingReflowFrame !== null) return;
    pendingReflowFrame = requestAnimationFrame(() => {
      pendingReflowFrame = null;
      doReflow();
    });
  }

  function windowBounds(index, windowLines) {
    const lo = Math.max(0, index - windowLines);
    const hi = Math.min(lineMap.length - 1, index + windowLines);
    return { lo, hi };
  }

  function setScrimBox(el, top, bottom, animated) {
    el.classList.toggle("lx-animated", animated);
    el.style.top = `${top}px`;
    el.style.height = `${Math.max(0, bottom - top)}px`;
  }

  function positionOverlaysForIndex(index, { smooth = true } = {}) {
    if (!lineMap.length) return;
    const clamped = Math.min(Math.max(index, 0), lineMap.length - 1);
    const entry = lineMap[clamped];
    if (!entry) return;

    const windowLines = Math.max(0, Number(currentPrefs.windowLines) || 0);
    const { lo, hi } = windowBounds(clamped, windowLines);
    const innerTop = lineMap[lo].top;
    const innerBottom = lineMap[hi].bottom;
    const scrollHeight = containerEl.scrollHeight;
    const animated = smooth && !prefersReducedMotion();

    setScrimBox(scrimFarTop, 0, innerTop, animated);
    setScrimBox(scrimNearTop, innerTop, entry.top, animated);
    setScrimBox(scrimNearBottom, entry.bottom, innerBottom, animated);
    setScrimBox(scrimFarBottom, innerBottom, scrollHeight, animated);

    highlightBand.classList.toggle("lx-animated", animated);
    highlightBand.style.height = `${Math.max(0, entry.bottom - entry.top)}px`;
    highlightBand.style.transform = `translateY(${entry.top}px)`;

    if (currentPrefs.activeLineDyslexicFont) {
      activeFont.classList.add("lx-on");
      activeFont.classList.toggle("lx-animated", animated);
      activeFont.textContent = entry.text || "";
      activeFont.style.height = `${Math.max(0, entry.bottom - entry.top)}px`;
      activeFont.style.transform = `translateY(${entry.top}px)`;
    } else {
      activeFont.classList.remove("lx-on");
    }

    scrollToLine(entry, animated);
  }

  function scrollToLine(entry, smooth) {
    const viewportHeight = containerEl.clientHeight;
    const maxScroll = Math.max(0, containerEl.scrollHeight - viewportHeight);
    let target = entry.center - viewportHeight / 2;
    target = Math.min(Math.max(target, 0), maxScroll);
    try {
      containerEl.scrollTo({ top: target, behavior: smooth ? "smooth" : "auto" });
    } catch {
      containerEl.scrollTop = target;
    }
  }

  function findLineAtY(y) {
    for (let i = 0; i < lineMap.length; i++) {
      if (y >= lineMap[i].top && y <= lineMap[i].bottom) return i;
    }
    let best = 0;
    let bestDist = Infinity;
    for (let i = 0; i < lineMap.length; i++) {
      const d = Math.abs(lineMap[i].center - y);
      if (d < bestDist) {
        bestDist = d;
        best = i;
      }
    }
    return lineMap.length ? best : -1;
  }

  function handleClick(event) {
    if (!lineMap.length) return;
    const rect = containerEl.getBoundingClientRect();
    const y = event.clientY - rect.top + containerEl.scrollTop;
    const found = findLineAtY(y);
    if (found !== -1 && typeof onLineClick === "function") onLineClick(found);
  }

  paragraphsHost.addEventListener("click", handleClick);

  const resizeObserver = new ResizeObserver(() => scheduleReflow());
  resizeObserver.observe(containerEl);

  if (typeof document !== "undefined" && document.fonts && document.fonts.ready) {
    document.fonts.ready.then(() => {
      if (!destroyed) scheduleReflow();
    }).catch(() => {});
  }

  let motionMedia = null;
  const motionListener = () => rootEl.classList.toggle("lx-reduced-motion", prefersReducedMotion());
  try {
    motionMedia = window.matchMedia("(prefers-reduced-motion: reduce)");
    if (motionMedia.addEventListener) motionMedia.addEventListener("change", motionListener);
    else if (motionMedia.addListener) motionMedia.addListener(motionListener);
  } catch {
    motionMedia = null;
  }

  function render(doc, prefs) {
    currentDocument = doc || null;
    currentPrefs = { ...currentPrefs, ...(prefs || {}) };
    renderParagraphs(currentDocument);
    applyThemeAndTypography(currentPrefs);
    activeIndex = 0;
    doReflow();
  }

  function applyPrefs(prefs) {
    currentPrefs = { ...currentPrefs, ...(prefs || {}) };
    applyThemeAndTypography(currentPrefs);
    doReflow();
  }

  function setActiveLine(index, { smooth = true } = {}) {
    if (!lineMap.length) {
      activeIndex = 0;
      return;
    }
    activeIndex = Math.min(Math.max(index, 0), lineMap.length - 1);
    positionOverlaysForIndex(activeIndex, { smooth });
  }

  function getActiveLine() {
    return activeIndex;
  }

  function getLineMap() {
    return lineMap;
  }

  function getLineCount() {
    return lineMap.length;
  }

  // Convert a viewport Y (e.g. a webcam gaze prediction, which is calibrated in
  // full-window viewport pixels) into the reader's content coordinate space,
  // which is what the LineMap centers use. Without this, gaze and line centers
  // only agree on the first, unscrolled screenful and diverge by scrollTop as
  // the reader scrolls (QA_REPORT.md #2). Mirrors layout.js's formula:
  //   contentY = clientY - containerRect.top + scrollTop
  function clientYToContentY(clientY) {
    const rect = containerEl.getBoundingClientRect();
    return clientY - rect.top + (containerEl.scrollTop || 0);
  }

  function destroy() {
    destroyed = true;
    if (pendingReflowFrame !== null) cancelAnimationFrame(pendingReflowFrame);
    resizeObserver.disconnect();
    paragraphsHost.removeEventListener("click", handleClick);
    if (motionMedia) {
      if (motionMedia.removeEventListener) motionMedia.removeEventListener("change", motionListener);
      else if (motionMedia.removeListener) motionMedia.removeListener(motionListener);
    }
    rootEl.innerHTML = "";
  }

  return {
    render,
    applyPrefs,
    setActiveLine,
    getActiveLine,
    getLineMap,
    getLineCount,
    clientYToContentY,
    destroy,
  };
}
