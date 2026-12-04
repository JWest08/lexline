// src/text/document.js — Text/Document model + parsers
//
// Document = { paragraphs: [ { text: string } ], meta: { title: string, source: string } }
//
// Pure module: must be importable in plain Node (no browser globals required
// at import time). A browser-only fast path (DOMParser) is optional and
// guarded behind a runtime typeof check; the default/fallback path is a
// hand-rolled regex/tokenizer stripper that works identically in Node and
// the browser, so QA can unit-test this file with `node`.

const HTML_ENTITIES = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  "#39": "'",
  apos: "'",
  nbsp: " ",
};

function decodeEntities(str) {
  return str.replace(/&(#\d+|#x[0-9a-fA-F]+|[a-zA-Z0-9]+);/g, (match, ent) => {
    if (ent[0] === "#") {
      let codePoint;
      if (ent[1] === "x" || ent[1] === "X") {
        codePoint = parseInt(ent.slice(2), 16);
      } else {
        codePoint = parseInt(ent.slice(1), 10);
      }
      if (Number.isFinite(codePoint)) {
        try {
          return String.fromCodePoint(codePoint);
        } catch {
          return match;
        }
      }
      return match;
    }
    const key = ent.toLowerCase();
    if (key in HTML_ENTITIES) return HTML_ENTITIES[key];
    // Also allow exact-case named entities we know about (e.g. &amp;)
    if (ent in HTML_ENTITIES) return HTML_ENTITIES[ent];
    return match;
  });
}

function collapseWhitespaceLine(str) {
  // Collapse runs of horizontal whitespace/newlines-within-a-paragraph to a
  // single space, but leave the paragraph's own leading/trailing trimming to
  // the caller. This preserves "intentional structure" (paragraph breaks)
  // while cleaning up incidental wrapping whitespace.
  return str.replace(/[ \t\f\v]+/g, " ").replace(/\s*\n\s*/g, " ").trim();
}

/**
 * Parse plain text into a Document. Paragraphs are separated by one or more
 * blank lines. Whitespace within a paragraph is collapsed, but blank-line
 * separated structure is preserved. Never throws; empty/whitespace-only
 * input yields a Document with a single explanatory paragraph.
 * @param {string} str
 * @returns {{paragraphs: {text: string}[], meta: {title: string, source: string}}}
 */
export function parseText(str) {
  const safe = typeof str === "string" ? str : "";
  // Normalize line endings.
  const normalized = safe.replace(/\r\n?/g, "\n");
  // Split on blank lines (one or more consecutive newlines that form an
  // empty line between content).
  const rawParagraphs = normalized.split(/\n\s*\n+/);

  const paragraphs = rawParagraphs
    .map((p) => collapseWhitespaceLine(p))
    .filter((p) => p.length > 0)
    .map((text) => ({ text }));

  if (paragraphs.length === 0) {
    return {
      paragraphs: [{ text: "This document is empty." }],
      meta: { title: "Untitled", source: "text" },
    };
  }

  return {
    paragraphs,
    meta: { title: "Untitled", source: "text" },
  };
}

// Block-level tags that should force a paragraph break (both opening and
// closing act as a break boundary so content isn't accidentally merged
// across siblings).
const BLOCK_TAGS = new Set([
  "p",
  "div",
  "li",
  "ul",
  "ol",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "blockquote",
  "section",
  "article",
  "header",
  "footer",
  "tr",
  "table",
  "pre",
]);

// Tags whose entire contents should be dropped (never rendered as text).
const SKIP_CONTENT_TAGS = new Set(["script", "style", "head", "title", "noscript"]);

function stripHtmlPure(html) {
  let out = "";
  let i = 0;
  const len = html.length;

  while (i < len) {
    const ch = html[i];

    if (ch === "<") {
      // Comment
      if (html.startsWith("<!--", i)) {
        const end = html.indexOf("-->", i + 4);
        i = end === -1 ? len : end + 3;
        continue;
      }

      // Try to match a tag: <tagname ...> or </tagname>
      const tagMatch = /^<\/?([a-zA-Z][a-zA-Z0-9]*)\b[^>]*>/.exec(html.slice(i));
      if (!tagMatch) {
        // Not a real tag (e.g. a stray "<") — treat literally.
        out += "&lt;";
        i += 1;
        continue;
      }

      const fullTag = tagMatch[0];
      const tagName = tagMatch[1].toLowerCase();
      const isClosing = fullTag[1] === "/";

      if (SKIP_CONTENT_TAGS.has(tagName)) {
        if (!isClosing) {
          // Skip until matching closing tag.
          const closeRe = new RegExp(`</${tagName}\\s*>`, "i");
          const rest = html.slice(i + fullTag.length);
          const closeMatch = closeRe.exec(rest);
          i = closeMatch
            ? i + fullTag.length + closeMatch.index + closeMatch[0].length
            : len;
        } else {
          i += fullTag.length;
        }
        continue;
      }

      if (tagName === "br") {
        // A single <br> is a soft line break within a paragraph; treat as
        // whitespace. Two consecutive <br> (with only whitespace between)
        // act as a paragraph break — handled by inserting a double newline
        // and letting the paragraph splitter collapse singles later.
        out += "\n";
        i += fullTag.length;
        continue;
      }

      if (BLOCK_TAGS.has(tagName)) {
        out += "\n\n";
        i += fullTag.length;
        continue;
      }

      // Inline tag (span, a, b, em, strong, etc.) — drop the tag, keep content.
      i += fullTag.length;
      continue;
    }

    out += ch;
    i += 1;
  }

  return out;
}

/**
 * Strip HTML tags to plain text, mapping block-level elements (p, div, li,
 * headings, table rows, etc.) and paired <br> to paragraph breaks. Decodes
 * common HTML entities. Works in Node (no DOMParser required); optionally
 * takes a fast path via DOMParser when running in a browser, guarded behind
 * a runtime check so the pure fallback remains the default/testable path.
 * @param {string} str
 * @returns {{paragraphs: {text: string}[], meta: {title: string, source: string}}}
 */
export function parseHtml(str) {
  const safe = typeof str === "string" ? str : "";

  let rawText;
  // Browser fast path is intentionally NOT used by default so behavior is
  // identical (and testable) in Node and the browser. Uncomment/adapt if a
  // browser-specific fast path is ever desired:
  // if (typeof DOMParser !== "undefined") { ... }

  rawText = stripHtmlPure(safe);
  rawText = decodeEntities(rawText);

  const normalized = rawText.replace(/\r\n?/g, "\n");
  const rawParagraphs = normalized.split(/\n\s*\n+/);

  const paragraphs = rawParagraphs
    .map((p) => collapseWhitespaceLine(p))
    .filter((p) => p.length > 0)
    .map((text) => ({ text }));

  if (paragraphs.length === 0) {
    return {
      paragraphs: [{ text: "This document is empty." }],
      meta: { title: "Untitled", source: "html" },
    };
  }

  return {
    paragraphs,
    meta: { title: "Untitled", source: "html" },
  };
}

/**
 * Parse a browser File (or File-like object exposing .name and .text())
 * into a Document, branching on file extension. Rejects unsupported
 * extensions with a clear Error message.
 * @param {File} file
 * @returns {Promise<{paragraphs: {text: string}[], meta: {title: string, source: string}}>}
 */
export async function parseFile(file) {
  if (!file || typeof file.text !== "function" || typeof file.name !== "string") {
    throw new Error("parseFile expects a File (or File-like object with .name and .text()).");
  }

  const name = file.name;
  const dotIndex = name.lastIndexOf(".");
  const ext = dotIndex === -1 ? "" : name.slice(dotIndex).toLowerCase();

  let doc;
  if (ext === ".txt") {
    const content = await file.text();
    doc = parseText(content);
  } else if (ext === ".html" || ext === ".htm") {
    const content = await file.text();
    doc = parseHtml(content);
  } else {
    throw new Error(
      `Unsupported file type "${ext || "(no extension)"}". Lexline can open .txt, .html, or .htm files.`
    );
  }

  const title = dotIndex === -1 ? name : name.slice(0, dotIndex);
  doc.meta.title = title || doc.meta.title;
  return doc;
}
