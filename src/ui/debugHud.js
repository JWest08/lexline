// src/ui/debugHud.js — tracking debug overlay (opt-in via ?debug=1, or shown
// during the "Preview tracking" demo). Surfaces the live internals of the
// tracking pipeline so a user can diagnose real webcam calibration on their own
// machine (where is my gaze landing? how confident? is it drifting?), and so
// the simulated demo can show tracking quality. Deliberately compact and calm.

const STATE_TEXT = {
  off: "off", initializing: "starting", calibrating: "calibrating",
  active: "tracking", low_confidence: "unsure", paused: "paused",
};

/**
 * @param {HTMLElement} rootEl
 * @param {{ store: object, getInfo: () => object }} deps
 *   getInfo() -> { mode:"live"|"sim", rawY, predictedLine, trueLine, framesOn, framesTotal }
 * @returns {{ show():void, hide():void, destroy():void }}
 */
export function createDebugHud(rootEl, { store, getInfo } = {}) {
  if (!rootEl) throw new Error("createDebugHud requires a root element");
  // NB: do NOT clear rootEl — the HUD is mounted on a shared root (document.body),
  // so it must only append its own box, never wipe siblings (the reader/controls).

  const box = document.createElement("div");
  box.className = "lx-hud";
  Object.assign(box.style, {
    position: "fixed", left: "10px", bottom: "10px", zIndex: "40",
    font: "12px/1.5 ui-monospace, SFMono-Regular, Menlo, monospace",
    background: "rgba(20,22,26,0.9)", color: "#e8e8ea",
    padding: "8px 10px", borderRadius: "8px", pointerEvents: "none",
    maxWidth: "260px", whiteSpace: "pre", display: "none",
  });
  rootEl.appendChild(box);

  function fmt(n, d = 0) {
    return typeof n === "number" && Number.isFinite(n) ? n.toFixed(d) : "—";
  }

  function render() {
    const tracking = (store.getState().tracking) || {};
    const info = (typeof getInfo === "function" ? getInfo() : {}) || {};
    const conf = tracking.confidence || 0;
    const bars = "█".repeat(Math.round(conf * 10)).padEnd(10, "·");
    const lines = [
      `tracking: ${STATE_TEXT[tracking.state] || tracking.state || "—"}${info.mode === "sim" ? " (demo)" : ""}`,
      `confidence: ${bars} ${fmt(conf, 2)}`,
      `line: ${fmt(info.predictedLine)}${info.mode === "sim" ? `  true: ${fmt(info.trueLine)}` : ""}`,
      `gaze Y: ${fmt(info.rawY)}px`,
    ];
    if (info.mode === "sim" && info.framesTotal) {
      const pct = Math.round((100 * (info.framesOn || 0)) / info.framesTotal);
      lines.push(`on-line: ${pct}%  (${info.framesOn}/${info.framesTotal})`);
    }
    box.textContent = lines.join("\n");
  }

  const timer = setInterval(render, 100);
  render();

  return {
    show() { box.style.display = "block"; render(); },
    hide() { box.style.display = "none"; },
    destroy() { clearInterval(timer); box.remove(); },
  };
}
