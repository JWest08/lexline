// src/ui/statusIndicator.js — Reading Interface
//
// A small, calm status pill bound to the store's `tracking` state. Never
// uses alarming colors (no red/flashing) — per UX_SPEC.md, "paused" and
// "low_confidence" are communicated gently with a reassurance that manual
// control is always available, never as an error.

const STATE_TEXT = {
  off: "Webcam off",
  initializing: "Starting camera…",
  calibrating: "Calibrating…",
  active: "Tracking",
  low_confidence: "Unsure — manual control",
  paused: "Paused — manual control",
};

const STATE_LABEL_FALLBACK = "Manual";

function confidenceBucket(confidence) {
  if (typeof confidence !== "number" || Number.isNaN(confidence)) return "unknown";
  if (confidence >= 0.66) return "high";
  if (confidence >= 0.33) return "mid";
  return "low";
}

/**
 * @param {HTMLElement} rootEl
 * @param {{ store: object }} deps
 * @returns {{ destroy: () => void }}
 */
export function createStatusIndicator(rootEl, { store } = {}) {
  if (!rootEl) throw new Error("createStatusIndicator requires a root element");

  rootEl.innerHTML = "";
  rootEl.classList.add("lx-status-root");

  const pill = document.createElement("div");
  pill.className = "lx-status-pill";
  pill.setAttribute("role", "status");
  pill.setAttribute("aria-live", "polite");

  const dot = document.createElement("span");
  dot.className = "lx-status-dot";
  dot.setAttribute("aria-hidden", "true");

  const label = document.createElement("span");
  label.className = "lx-status-label";

  pill.appendChild(dot);
  pill.appendChild(label);
  rootEl.appendChild(pill);

  function render(state) {
    const tracking = (state && state.tracking) || {};
    const trackingState = tracking.state || "off";
    label.textContent = STATE_TEXT[trackingState] || STATE_LABEL_FALLBACK;
    pill.dataset.state = trackingState;
    pill.dataset.confidence = confidenceBucket(tracking.confidence);
  }

  render(store && typeof store.getState === "function" ? store.getState() : {});

  let unsubscribe = null;
  if (store && typeof store.subscribe === "function") {
    unsubscribe = store.subscribe((state) => render(state));
  }

  return {
    destroy() {
      if (unsubscribe) unsubscribe();
      rootEl.innerHTML = "";
    },
  };
}
