// tests/urlutil.test.js — Google Docs URL handling for the reader.
import { test } from "node:test";
import assert from "node:assert/strict";
import { googleDocsExportUrl, looksLikeSignInOrShell } from "../desktop/renderer/urlutil.js";

test("Google Docs links become plain-text export URLs", () => {
  assert.equal(
    googleDocsExportUrl("https://docs.google.com/document/d/1A2b_C-dEfG/edit?tab=t.0"),
    "https://docs.google.com/document/d/1A2b_C-dEfG/export?format=txt"
  );
  // bare /d/<id> with no trailing path
  assert.equal(
    googleDocsExportUrl("http://docs.google.com/document/d/XYZ123"),
    "https://docs.google.com/document/d/XYZ123/export?format=txt"
  );
});

test("non-Docs URLs are left for normal article extraction (null)", () => {
  assert.equal(googleDocsExportUrl("https://en.wikipedia.org/wiki/Dyslexia"), null);
  assert.equal(googleDocsExportUrl("https://docs.google.com/spreadsheets/d/XYZ/edit"), null);
  assert.equal(googleDocsExportUrl(""), null);
  assert.equal(googleDocsExportUrl(null), null);
});

test("sign-in / unsupported-browser shells are detected, real text is not", () => {
  // the exact shell the user hit
  assert.ok(looksLikeSignInOrShell("This browser version is no longer supported. Please use a supported browser."));
  assert.ok(looksLikeSignInOrShell("<!doctype html><html><head><title>Sign in</title>"));
  assert.ok(looksLikeSignInOrShell("   <HTML> accounts.google.com ..."));
  // genuine exported document text passes through
  assert.equal(looksLikeSignInOrShell("The effect of interest rates on aggregate demand\n\nThis paper examines…"), false);
  assert.equal(looksLikeSignInOrShell(""), false);
});
