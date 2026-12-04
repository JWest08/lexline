// desktop/renderer/urlutil.js — small, pure URL helpers (no DOM, no CDN imports)
// so they're unit-testable in Node. Used by loader.js when ingesting a web page.

// Google Docs renders its text to a canvas behind an auth wall, so fetching the
// document URL just returns Google's "unsupported browser" / sign-in shell — not
// the paper. The reliable programmatic route is the doc's plain-text export
// endpoint, which works for public / "anyone with the link" docs. Returns the
// export URL for a Docs link, or null for anything else.
export function googleDocsExportUrl(url) {
  const m = /^https?:\/\/docs\.google\.com\/document\/d\/([A-Za-z0-9_-]+)/.exec(url || "");
  return m ? `https://docs.google.com/document/d/${m[1]}/export?format=txt` : null;
}

// After fetching an export URL we might get the real text — or, if the doc is
// private, a redirect to an HTML sign-in / "upgrade your browser" page. Detect
// that so we can give the user actionable guidance instead of rendering menus.
export function looksLikeSignInOrShell(text) {
  const head = (text || "").slice(0, 1000);
  if (/^\s*<(!doctype|html)\b/i.test(head)) return true;
  return /accounts\.google\.com|sign in to continue|no longer supported|please use a supported browser|enable (cookies|javascript)/i.test(head);
}
