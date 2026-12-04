// src/ui/keyboard.js — Reading Interface
//
// Global keyboard shortcuts for reading navigation. Installed on `window`
// (or any EventTarget) so it works regardless of what currently has focus,
// EXCEPT while focus is inside a text-entry control (textarea/input/select/
// contenteditable) — typing "j" into the paste box must never move the
// reading window. Modifier combinations (ctrl/cmd/alt) are ignored so
// browser/OS shortcuts (e.g. cmd+k) are never hijacked.

const MOVE_PREV_KEYS = new Set(["ArrowUp", "k", "K"]);
const MOVE_NEXT_KEYS = new Set(["ArrowDown", "j", "J", " ", "Spacebar"]);

function isTextEntryFocused(doc) {
  const el = doc && doc.activeElement;
  if (!el) return false;
  if (el.isContentEditable) return true;
  const tag = el.tagName ? el.tagName.toLowerCase() : "";
  return tag === "textarea" || tag === "input" || tag === "select";
}

// Elements whose native activation key is Space (and Enter). When one is
// focused we must NOT hijack Space for "next line", or a keyboard user who
// tabbed to a button (e.g. "Reset to defaults") and pressed Space would move
// the reading window instead of pressing it (QA_REPORT.md #3).
function isActivationControlFocused(doc) {
  const el = doc && doc.activeElement;
  if (!el) return false;
  const tag = el.tagName ? el.tagName.toLowerCase() : "";
  if (tag === "button" || tag === "summary" || tag === "a") return true;
  const role = el.getAttribute && el.getAttribute("role");
  return role === "button" || role === "link";
}

const SPACE_KEYS = new Set([" ", "Spacebar"]);

/**
 * @param {EventTarget} target Typically `window`.
 * @param {{
 *   onMoveLine?: (delta:number) => void,
 *   onJumpLine?: (kind: "home"|"end"|"pageup"|"pagedown") => void,
 *   onToggleWebcam?: () => void,
 *   onToggleMode?: () => void,
 * }} handlers
 * @returns {() => void} uninstall
 */
export function installKeyboard(target, { onMoveLine, onJumpLine, onToggleWebcam, onToggleMode } = {}) {
  if (!target || typeof target.addEventListener !== "function") {
    throw new Error("installKeyboard requires an EventTarget (e.g. window)");
  }

  function handleKeydown(event) {
    if (event.ctrlKey || event.metaKey || event.altKey) return;

    const doc = (target.document) || (typeof document !== "undefined" ? document : null);
    if (isTextEntryFocused(doc)) return;

    const key = event.key;

    if (MOVE_PREV_KEYS.has(key)) {
      event.preventDefault();
      if (typeof onMoveLine === "function") onMoveLine(-1);
      return;
    }
    if (MOVE_NEXT_KEYS.has(key)) {
      // Space is also the native "activate" key for buttons/summary/links — let
      // it through when one of those is focused instead of moving the line.
      if (SPACE_KEYS.has(key) && isActivationControlFocused(doc)) return;
      event.preventDefault();
      if (typeof onMoveLine === "function") onMoveLine(1);
      return;
    }
    if (key === "PageUp") {
      event.preventDefault();
      if (typeof onJumpLine === "function") onJumpLine("pageup");
      return;
    }
    if (key === "PageDown") {
      event.preventDefault();
      if (typeof onJumpLine === "function") onJumpLine("pagedown");
      return;
    }
    if (key === "Home") {
      event.preventDefault();
      if (typeof onJumpLine === "function") onJumpLine("home");
      return;
    }
    if (key === "End") {
      event.preventDefault();
      if (typeof onJumpLine === "function") onJumpLine("end");
      return;
    }
    if (key === "w" || key === "W") {
      if (typeof onToggleWebcam === "function") onToggleWebcam();
      return;
    }
    if (key === "m" || key === "M") {
      if (typeof onToggleMode === "function") onToggleMode();
    }
  }

  target.addEventListener("keydown", handleKeydown);

  return function uninstall() {
    target.removeEventListener("keydown", handleKeydown);
  };
}
