// desktop/preload.js — safe bridge between Electron main and the renderers.
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("lexDesktop", {
  // Overlay: react to reading-mode on/off toggled by the global hotkey.
  onReading: (cb) => ipcRenderer.on("reading", (_e, on) => cb(!!on)),
  // Reader: fetch a web page via the main process (bypasses CORS).
  fetchUrl: (url) => ipcRenderer.invoke("fetch-url", url),
  // OCR bridge: capture the screen, and react to the OCR-read hotkey.
  captureScreen: () => ipcRenderer.invoke("capture-screen"),
  onOcrRead: (cb) => ipcRenderer.on("ocr-read", () => cb()),
  onAutoFind: (cb) => ipcRenderer.on("auto-find", () => cb()),
  // Tutorial window actions.
  tutorialDone: () => ipcRenderer.send("tutorial-done"),
  openReaderNow: () => ipcRenderer.send("open-reader"),
  // Personalize (eye test): open it, announce a saved profile, react to changes.
  openPersonalize: () => ipcRenderer.send("open-personalize"),
  openEyeTest: () => ipcRenderer.send("open-personalize"),
  // Quick settings (read-aloud, font, spacing, colours) — no eye test needed.
  openSettings: () => ipcRenderer.send("open-settings"),
  profileChanged: () => ipcRenderer.send("profile-changed"),
  onProfileUpdated: (cb) => ipcRenderer.on("profile-updated", () => cb()),
  // Reader: grab the URL of the page currently open in Chrome.
  chromeActiveUrl: () => ipcRenderer.invoke("chrome-active-url"),
  // Floating widget: fire a quick action, and reflect the band on/off state.
  widgetAction: (action) => ipcRenderer.send("widget-action", action),
  onReadingState: (cb) => ipcRenderer.on("reading-state", (_e, on) => cb(!!on)),
});
