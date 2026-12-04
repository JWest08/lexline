// tests/document.test.js — QA
// src/text/document.js: parseText paragraph splitting, parseHtml tag-strip +
// entity decode + block->paragraph mapping, parseFile extension dispatch and
// rejection, and empty-input safety.

import { test } from "node:test";
import assert from "node:assert/strict";
import { parseText, parseHtml, parseFile } from "../src/text/document.js";

test("parseText: splits on blank lines into paragraphs, collapses internal whitespace", () => {
  const doc = parseText("Hello   world.\nStill line one.\n\nSecond paragraph.\n\n\nThird paragraph.");
  assert.equal(doc.paragraphs.length, 3);
  assert.equal(doc.paragraphs[0].text, "Hello world. Still line one.");
  assert.equal(doc.paragraphs[1].text, "Second paragraph.");
  assert.equal(doc.paragraphs[2].text, "Third paragraph.");
  assert.equal(doc.meta.source, "text");
});

test("parseText: empty or whitespace-only input never throws, yields an explanatory single paragraph", () => {
  for (const input of ["", "   ", "\n\n\n", undefined, null]) {
    const doc = parseText(input);
    assert.equal(doc.paragraphs.length, 1);
    assert.equal(doc.paragraphs[0].text, "This document is empty.");
  }
});

test("parseText: normalizes CRLF and CR line endings", () => {
  const doc = parseText("Para one.\r\n\r\nPara two.\rstill two.");
  assert.equal(doc.paragraphs.length, 2);
  assert.equal(doc.paragraphs[1].text, "Para two. still two.");
});

test("parseHtml: strips tags, maps block elements to paragraph breaks", () => {
  const doc = parseHtml("<p>First paragraph.</p><div>Second <b>bold</b> paragraph.</div>");
  assert.equal(doc.paragraphs.length, 2);
  assert.equal(doc.paragraphs[0].text, "First paragraph.");
  assert.equal(doc.paragraphs[1].text, "Second bold paragraph.");
  assert.equal(doc.meta.source, "html");
});

test("parseHtml: decodes common entities", () => {
  const doc = parseHtml("<p>Fish &amp; chips &mdash;unhandled&mdash; &lt;tag&gt; &quot;quoted&quot; &#39;apos&#39; &#65;</p>");
  // &mdash; is not in our known-entity table, so it should be left as-is (safe fallback).
  assert.equal(doc.paragraphs[0].text, 'Fish & chips &mdash;unhandled&mdash; <tag> "quoted" \'apos\' A');
});

test("parseHtml: drops script/style content entirely", () => {
  const doc = parseHtml("<p>Visible</p><script>alert('should not appear')</script><style>.x{color:red}</style>");
  assert.equal(doc.paragraphs.length, 1);
  assert.equal(doc.paragraphs[0].text, "Visible");
});

test("parseHtml: a single <br> is a soft break (collapses to space), consecutive <br><br> is a paragraph break", () => {
  const soft = parseHtml("<p>Line one<br>Line two</p>");
  assert.equal(soft.paragraphs.length, 1);
  assert.equal(soft.paragraphs[0].text, "Line one Line two");

  const hard = parseHtml("<p>Para one<br><br>Para two</p>");
  assert.equal(hard.paragraphs.length, 2);
  assert.equal(hard.paragraphs[0].text, "Para one");
  assert.equal(hard.paragraphs[1].text, "Para two");
});

test("parseHtml: malformed/unclosed tags and stray '<' do not throw and degrade gracefully", () => {
  assert.doesNotThrow(() => parseHtml("<p>Unclosed paragraph <b>bold forever"));
  assert.doesNotThrow(() => parseHtml("2 < 3 and 5 > 4"));
  const doc = parseHtml("<div>Mismatched</span> tags</div>");
  assert.equal(doc.paragraphs[0].text, "Mismatched tags");
});

test("parseHtml: empty or whitespace-only input never throws, yields an explanatory single paragraph", () => {
  for (const input of ["", "   ", "<p></p><div>   </div>", undefined, null]) {
    const doc = parseHtml(input);
    assert.equal(doc.paragraphs.length, 1);
    assert.equal(doc.paragraphs[0].text, "This document is empty.");
  }
});

test("parseFile: dispatches .txt to parseText and .html/.htm to parseHtml, sets title from filename", async () => {
  const txtFile = fakeFile("notes.txt", "Hello there.\n\nSecond para.");
  const txtDoc = await parseFile(txtFile);
  assert.equal(txtDoc.paragraphs.length, 2);
  assert.equal(txtDoc.meta.title, "notes");
  assert.equal(txtDoc.meta.source, "text");

  const htmlFile = fakeFile("page.html", "<p>Hi</p>");
  const htmlDoc = await parseFile(htmlFile);
  assert.equal(htmlDoc.paragraphs[0].text, "Hi");
  assert.equal(htmlDoc.meta.title, "page");
  assert.equal(htmlDoc.meta.source, "html");

  const htmFile = fakeFile("legacy.htm", "<p>Old</p>");
  const htmDoc = await parseFile(htmFile);
  assert.equal(htmDoc.meta.title, "legacy");
});

test("parseFile: rejects unknown extensions with a clear error, does not throw synchronously", async () => {
  const pdfFile = fakeFile("report.pdf", "%PDF-1.4 ...");
  await assert.rejects(() => parseFile(pdfFile), /Unsupported file type ".pdf"/);

  const noExtFile = fakeFile("README", "plain");
  await assert.rejects(() => parseFile(noExtFile), /Unsupported file type "\(no extension\)"/);
});

test("parseFile: rejects non-File-like input clearly instead of throwing a cryptic TypeError", async () => {
  await assert.rejects(() => parseFile(null), /expects a File/);
  await assert.rejects(() => parseFile({}), /expects a File/);
  await assert.rejects(() => parseFile("just a string"), /expects a File/);
});

// --- helpers ---------------------------------------------------------------

function fakeFile(name, content) {
  return { name, text: async () => content };
}
