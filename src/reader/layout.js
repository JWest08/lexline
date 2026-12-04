// src/reader/layout.js — Reading Interface
//
// Measures the actual rendered VISUAL (wrapped) lines of a reader container,
// not character/string offsets. This is the foundation that makes line-level
// tracking possible: the document is rendered one <p> per paragraph and the
// browser wraps text naturally, so a single paragraph can span many visual
// lines whose boundaries only the layout engine knows.
//
// Technique: for each paragraph's text node, take a Range over the whole
// node and call getClientRects() — the browser returns one rect per visual
// line (line box). We then binary-search, per line boundary, for the text
// offset where the line break falls (using the fact that character position
// "top" is monotonically non-decreasing as offset increases for normal
// left-to-right wrapped text). This is O(numLines * log(paragraphLength))
// measurements instead of one per character, which keeps reflow cheap even
// for long paragraphs.
//
// Contract (INTERFACES.md):
//   computeLineMap(containerEl) -> LineMap
//   LineMap = [ { index, paragraphIndex, text, top, bottom, center } ] // px, content coords
//
// "Content coordinates" means position relative to containerEl's own
// scrollable content, independent of current scroll offset — i.e. the
// coordinate space is stable even as the user scrolls. This is what lets
// reader.js position absolutely-positioned overlay elements (the highlight
// band / dim scrims) as children of the very same scrolling container: an
// absolutely positioned child's `top` is measured from the container's own
// box, so it naturally scrolls together with the text.

const LINE_MERGE_EPSILON_PX = 2;

/**
 * Groups raw per-glyph-run client rects into per-visual-line boxes. Plain
 * left-to-right wrapped text normally yields exactly one rect per visual
 * line already, but bidi text or ligature splits can occasionally produce
 * multiple rects with (near-)identical tops; merge those together so each
 * output box really is one visual line.
 */
function mergeLineBoxes(rectList) {
  const sorted = Array.from(rectList).sort((a, b) => a.top - b.top);
  const merged = [];
  for (const r of sorted) {
    const last = merged[merged.length - 1];
    if (last && Math.abs(r.top - last.top) <= LINE_MERGE_EPSILON_PX) {
      last.top = Math.min(last.top, r.top);
      last.bottom = Math.max(last.bottom, r.bottom);
      last.left = Math.min(last.left, r.left);
      last.right = Math.max(last.right, r.right);
    } else {
      merged.push({ top: r.top, bottom: r.bottom, left: r.left, right: r.right });
    }
  }
  return merged;
}

/** Returns the viewport `top` of the character at `offset` in `textNode`, or null if unmeasurable. */
function measureOffsetTop(textNode, offset) {
  const len = textNode.nodeValue.length;
  const start = Math.max(0, Math.min(offset, len));
  const end = Math.min(len, start + 1);
  const range = document.createRange();
  try {
    range.setStart(textNode, start);
    range.setEnd(textNode, end > start ? end : start);
    const rects = range.getClientRects();
    if (rects.length > 0) return rects[0].top;
    if (start > 0) {
      range.setStart(textNode, start - 1);
      range.setEnd(textNode, start);
      const fallback = range.getClientRects();
      if (fallback.length > 0) return fallback[0].top;
    }
  } catch {
    return null;
  }
  return null;
}

/** Binary-search the smallest offset in [low, high] whose measured top has reached `boundaryTop`. */
function findBoundaryOffset(textNode, low, high, boundaryTop) {
  let lo = low;
  let hi = high;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    const top = measureOffsetTop(textNode, mid);
    if (top === null || top < boundaryTop) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  return lo;
}

/**
 * Computes { box, text } for every visual line of a single paragraph
 * element, assuming its rendered content is a single Text node (true for
 * reader.js's rendering, which sets `.textContent = paragraph.text`).
 */
function computeLineTextsForParagraph(pEl) {
  const textNode = pEl.firstChild;
  if (!textNode || textNode.nodeType !== Node.TEXT_NODE) return [];
  const fullText = textNode.nodeValue || "";
  const len = fullText.length;
  if (len === 0) return [];

  const wholeRange = document.createRange();
  wholeRange.setStart(textNode, 0);
  wholeRange.setEnd(textNode, len);
  const rawRects = wholeRange.getClientRects();
  if (rawRects.length === 0) return [];

  const lineBoxes = mergeLineBoxes(rawRects);

  if (lineBoxes.length === 1) {
    return [{ box: lineBoxes[0], text: fullText.trim() }];
  }

  const boundaries = [0];
  for (let k = 0; k < lineBoxes.length - 1; k++) {
    const midTop = (lineBoxes[k].top + lineBoxes[k + 1].top) / 2;
    const boundary = findBoundaryOffset(textNode, boundaries[k], len, midTop);
    boundaries.push(Math.max(boundary, boundaries[k]));
  }
  boundaries.push(len);

  return lineBoxes.map((box, i) => ({
    box,
    text: fullText.slice(boundaries[i], boundaries[i + 1]).trim(),
  }));
}

/**
 * Measures every visual line currently rendered inside `containerEl` and
 * returns a LineMap in content coordinates. `containerEl` must contain
 * paragraph elements marked with `data-lexline-paragraph`, each holding its
 * paragraph text as a single text node (reader.js guarantees this).
 * @param {HTMLElement} containerEl
 * @returns {Array<{index:number, paragraphIndex:number, text:string, top:number, bottom:number, center:number}>}
 */
export function computeLineMap(containerEl) {
  const lineMap = [];
  if (!containerEl || typeof containerEl.querySelectorAll !== "function") return lineMap;

  const containerRect = containerEl.getBoundingClientRect();
  const scrollTop = containerEl.scrollTop || 0;
  const paragraphEls = containerEl.querySelectorAll("[data-lexline-paragraph]");

  let globalIndex = 0;
  paragraphEls.forEach((pEl, paragraphIndex) => {
    const lines = computeLineTextsForParagraph(pEl);
    lines.forEach(({ box, text }) => {
      const top = box.top - containerRect.top + scrollTop;
      const bottom = box.bottom - containerRect.top + scrollTop;
      lineMap.push({
        index: globalIndex++,
        paragraphIndex,
        text,
        top,
        bottom,
        center: (top + bottom) / 2,
      });
    });
  });

  return lineMap;
}
