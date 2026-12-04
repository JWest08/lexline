// tests/ocrLines.test.js — the OCR bridge's pure word→line grouping.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildLinesFromWords, cropTopPx, hashBytes, lineDurationMs } from "../desktop/renderer/ocr.js";

// Two rows of words, deliberately out of order, with a jittery baseline.
const words = [
  { text: "quick", x0: 60, y0: 10, x1: 110, y1: 30 },
  { text: "The", x0: 10, y0: 12, x1: 50, y1: 31 },
  { text: "brown", x0: 120, y0: 11, x1: 180, y1: 30 },
  { text: "jumps", x0: 70, y0: 60, x1: 130, y1: 80 },
  { text: "fox", x0: 10, y0: 61, x1: 50, y1: 81 },
  { text: "", x0: 0, y0: 0, x1: 0, y1: 0 },         // noise
  { text: "  ", x0: 200, y0: 60, x1: 210, y1: 80 }, // whitespace noise
];

test("groups words into ordered lines and joins them left→right", () => {
  const lines = buildLinesFromWords(words);
  assert.equal(lines.length, 2);
  assert.equal(lines[0].text, "The quick brown");
  assert.equal(lines[1].text, "fox jumps");
});

test("line boxes bound their words", () => {
  const [l0] = buildLinesFromWords(words);
  assert.equal(l0.x0, 10);
  assert.equal(l0.x1, 180);
  assert.ok(l0.y0 <= 10 && l0.y1 >= 30);
});

test("empty / whitespace-only words are dropped, single chars filtered", () => {
  assert.deepEqual(buildLinesFromWords([]), []);
  assert.deepEqual(buildLinesFromWords([{ text: "x", x0: 0, y0: 0, x1: 5, y1: 10 }]), []); // len<=1 filtered
});

test("cropTopPx reads from the pointer down, in device pixels, with a lead-in", () => {
  // Pointer parked at band y=400 CSS px on a 2x display: crop starts a touch
  // above it (lead-in) so the pointed-at line stays in frame → (400-8)*2 = 784.
  assert.equal(cropTopPx(400, 2), 784);
  // Non-retina display passes CSS px straight through.
  assert.equal(cropTopPx(400, 1), 392);
});

test("cropTopPx clamps past the menu bar so the top strip is never OCR'd", () => {
  // Pointer at the very top (y≈0) must not capture the OS menu bar: floored to
  // minTopCss (26) → 26*2 = 52 on a 2x display, 26 on 1x.
  assert.equal(cropTopPx(0, 2), 52);
  assert.equal(cropTopPx(5, 1), 26);
  // Missing scale is treated as 1x.
  assert.equal(cropTopPx(300, undefined), 292);
});

test("hashBytes is deterministic and sensitive to change (OCR cache key)", () => {
  const a = Uint8Array.from([10, 20, 30, 40, 50, 60]);
  const b = Uint8Array.from([10, 20, 30, 40, 50, 60]);
  const c = Uint8Array.from([10, 20, 30, 40, 50, 61]); // one byte differs
  assert.equal(hashBytes(a), hashBytes(b));            // same frame → cache hit
  assert.notEqual(hashBytes(a), hashBytes(c));         // screen changed → re-OCR
  assert.equal(typeof hashBytes(a), "string");
  assert.equal(hashBytes([]), hashBytes(null));        // empty/absent handled
});

test("lineDurationMs scales with word count and WPM, with a floor (hands-free pace)", () => {
  // 10 words at 200 wpm = 10/200 min = 3s = 3000ms.
  assert.equal(lineDurationMs("one two three four five six seven eight nine ten", 200), 3000);
  // Faster reader → shorter dwell.
  assert.equal(lineDurationMs("one two three four five six seven eight nine ten", 400), 1500);
  // A 1-word line never flashes below the floor.
  assert.equal(lineDurationMs("hi", 200), 500);
  // Garbage WPM falls back to 200 (6 words → 1800ms), not Infinity/NaN.
  assert.equal(lineDurationMs("a b c d e f", 0), 1800);
  assert.equal(lineDurationMs("", 200), 500);
});

test("lines come out top-to-bottom regardless of input order", () => {
  const shuffled = [
    { text: "third", x0: 0, y0: 200, x1: 50, y1: 220 },
    { text: "first", x0: 0, y0: 0, x1: 50, y1: 20 },
    { text: "second", x0: 0, y0: 100, x1: 60, y1: 120 },
  ];
  const lines = buildLinesFromWords(shuffled);
  assert.deepEqual(lines.map((l) => l.text), ["first", "second", "third"]);
});
