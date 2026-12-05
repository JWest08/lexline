// desktop/main.js — Lexline desktop (Electron).
//
// Two modes:
//   1) OVERLAY — a transparent, frameless, always-on-top window covering the
//      whole screen. When "reading mode" is on it dims everything and keeps a
//      bright reading band under your pointer, on top of ANY app. It is
//      click-through (setIgnoreMouseEvents forward:true) so you still use the
//      app underneath normally; only mouse-move is forwarded so the band can
//      follow your pointer. Toggling reading mode off hides it instantly — the
//      real screen is untouched (that's the "basically drops it" behaviour).
//   2) READER — a normal window that opens a PDF / web page / text file and
//      applies the full reading window + read-aloud (renderer/index.html).
//
// Global hotkeys: Cmd/Ctrl+Shift+L toggles the overlay, Cmd/Ctrl+Shift+R opens
// the reader. (The overlay cannot read the text beneath it — auto line-tracking
// / read-aloud over other apps would need screen OCR or the Accessibility API,
// a later addition. The band follows your pointer as a manual focus aid.)

const { app, BrowserWindow, globalShortcut, ipcMain, screen, net, desktopCapturer } = require("electron");
const path = require("path");
const fs = require("fs");
const { execFile } = require("child_process");

let overlay = null;
let reader = null;
let tutorial = null;
let widget = null;
let reading = false;

// First-run flag lives in the app's userData dir (survives relaunch).
const seenFlag = () => path.join(app.getPath("userData"), "seen-tutorial");
const hasSeenTutorial = () => { try { return fs.existsSync(seenFlag()); } catch { return false; } };
const markTutorialSeen = () => { try { fs.writeFileSync(seenFlag(), new Date().toISOString()); } catch {} };

function createOverlay() {
  const disp = screen.getPrimaryDisplay();
  const { x, y, width, height } = disp.bounds;
  overlay = new BrowserWindow({
    x, y, width, height,
    transparent: true, frame: false, resizable: false, movable: false,
    hasShadow: false, skipTaskbar: true, focusable: false, show: false,
    alwaysOnTop: true, fullscreenable: false, type: process.platform === "darwin" ? "panel" : undefined,
    webPreferences: { preload: path.join(__dirname, "preload.js") },
  });
  overlay.setIgnoreMouseEvents(true, { forward: true }); // click-through, but forward mousemove
  overlay.setAlwaysOnTop(true, "screen-saver");
  overlay.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  overlay.loadFile(path.join(__dirname, "renderer", "overlay.html"));
}

function toggleReading() {
  if (!overlay) createOverlay();
  reading = !reading;
  if (reading) { overlay.showInactive(); overlay.webContents.send("reading", true); }
  else { overlay.webContents.send("reading", false); overlay.hide(); }
  pushReadingState();
}

// Turn the band on if needed, then ask the overlay to OCR + read aloud.
function startOcrRead() {
  if (!overlay) createOverlay();
  if (!reading) { reading = true; overlay.showInactive(); overlay.webContents.send("reading", true); pushReadingState(); }
  overlay.webContents.send("ocr-read");
}

// Hands-free line tracking: OCR the screen and step the band down the text at
// reading pace — no cursor needed.
function startAutoFind() {
  if (!overlay) createOverlay();
  if (!reading) { reading = true; overlay.showInactive(); overlay.webContents.send("reading", true); pushReadingState(); }
  overlay.webContents.send("auto-find");
}

function openReader() {
  if (reader && !reader.isDestroyed()) { reader.focus(); return; }
  reader = new BrowserWindow({
    width: 1000, height: 820, title: "Lexline Reader",
    backgroundColor: "#f6ecd9",
    webPreferences: { preload: path.join(__dirname, "preload.js") },
  });
  reader.loadFile(path.join(__dirname, "renderer", "index.html"));
}

function openTutorial() {
  if (tutorial && !tutorial.isDestroyed()) { tutorial.focus(); return; }
  tutorial = new BrowserWindow({
    width: 800, height: 880, title: "Welcome to Lexline",
    backgroundColor: "#f6ecd9", resizable: true, minimizable: true,
    webPreferences: { preload: path.join(__dirname, "preload.js") },
  });
  tutorial.loadFile(path.join(__dirname, "renderer", "tutorial.html"));
}

// Personalize: the research-backed eye test (shared with the web build). It
// writes the reading profile (font, spacing, colour, focus style) that both the
// reader and the overlay band read. Saving broadcasts "profile-updated" so any
// open window re-applies it live.
let personalize = null;
function openPersonalize() {
  if (personalize && !personalize.isDestroyed()) { personalize.focus(); return; }
  personalize = new BrowserWindow({
    width: 900, height: 820, title: "Personalize Lexline",
    backgroundColor: "#ece7dd",
    webPreferences: { preload: path.join(__dirname, "preload.js") },
  });
  personalize.loadFile(path.join(__dirname, "renderer", "shared", "calibrate.html"));
}
// Quick settings: change read-aloud, font, spacing, colours and focus style
// instantly, without retaking the eye test (which stays one click away).
let settingsWin = null;
function openSettings() {
  if (settingsWin && !settingsWin.isDestroyed()) { settingsWin.focus(); return; }
  settingsWin = new BrowserWindow({
    width: 620, height: 860, title: "Lexline Settings",
    backgroundColor: "#ece7dd",
    webPreferences: { preload: path.join(__dirname, "preload.js") },
  });
  settingsWin.loadFile(path.join(__dirname, "renderer", "settings.html"));
}
function broadcastProfile() {
  for (const w of [reader, overlay, tutorial, settingsWin]) {
    if (w && !w.isDestroyed()) w.webContents.send("profile-updated");
  }
}
ipcMain.on("profile-changed", broadcastProfile);
ipcMain.on("open-personalize", openPersonalize);
ipcMain.on("open-settings", openSettings);

// Tutorial → "Got it": remember it so first-run doesn't show again, then close.
ipcMain.on("tutorial-done", () => {
  markTutorialSeen();
  if (tutorial && !tutorial.isDestroyed()) tutorial.close();
});
ipcMain.on("open-reader", () => { markTutorialSeen(); openReader(); });

// Reader asks main to fetch a URL (no CORS in the main process).
ipcMain.handle("fetch-url", async (_e, url) => {
  // A real Chrome UA: some sites (Google among them) serve a stripped
  // "unsupported browser" shell to unknown agents.
  const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
  const res = await net.fetch(url, { headers: { "User-Agent": UA, "Accept-Language": "en-US,en;q=0.9" } });
  return await res.text();
});

// "Read the page I'm viewing in Chrome": ask Chrome (via AppleScript) for the
// URL of its frontmost tab, without launching it if it isn't already running.
// First use triggers the macOS Automation permission prompt for controlling
// Chrome. Returns "" when Chrome is closed or has no window.
function chromeActiveUrl() {
  return new Promise((resolve, reject) => {
    const osa = [
      "-e", 'if application "Google Chrome" is not running then return ""',
      "-e", 'tell application "Google Chrome"',
      "-e", "if (count of windows) is 0 then return \"\"",
      "-e", "return URL of active tab of front window",
      "-e", "end tell",
    ];
    execFile("osascript", osa, { timeout: 5000 }, (err, stdout, stderr) => {
      if (err) return reject(new Error(stderr?.trim() || err.message));
      resolve((stdout || "").trim());
    });
  });
}
ipcMain.handle("chrome-active-url", async () => {
  try { return { url: await chromeActiveUrl() }; }
  catch (e) { return { url: "", error: e?.message || String(e) }; }
});

// ---- Grammarly-style floating side widget -----------------------------
// A small always-on-top toolbar docked to the right edge: toggle the reading
// band, read aloud, open the reader, open help — so the app is usable without
// memorising the hotkeys. Draggable; survives across apps and Spaces.
function createWidget() {
  if (widget && !widget.isDestroyed()) return;
  const wa = screen.getPrimaryDisplay().workArea;
  const W = 60, H = 372;
  widget = new BrowserWindow({
    width: W, height: H,
    x: wa.x + wa.width - W - 16,
    y: Math.round(wa.y + (wa.height - H) / 2),
    transparent: true, frame: false, resizable: false,
    hasShadow: false, skipTaskbar: true, show: false,
    alwaysOnTop: true, fullscreenable: false, maximizable: false, minimizable: false,
    type: process.platform === "darwin" ? "panel" : undefined,
    webPreferences: { preload: path.join(__dirname, "preload.js") },
  });
  widget.setAlwaysOnTop(true, "screen-saver");
  widget.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  widget.loadFile(path.join(__dirname, "renderer", "widget.html"));
  widget.once("ready-to-show", () => { widget.showInactive(); pushReadingState(); });
}
function toggleWidget() {
  if (!widget || widget.isDestroyed()) return createWidget();
  if (widget.isVisible()) widget.hide(); else widget.showInactive();
}
function pushReadingState() {
  if (widget && !widget.isDestroyed()) widget.webContents.send("reading-state", reading);
}

// Widget button actions.
ipcMain.on("widget-action", (_e, action) => {
  if (action === "toggle-reading") toggleReading();
  else if (action === "auto-find") startAutoFind();
  else if (action === "ocr") startOcrRead();
  else if (action === "open-reader") openReader();
  else if (action === "personalize") openSettings();
  else if (action === "help") openTutorial();
});

// OCR bridge: capture the screen for the overlay. The overlay is hidden for the
// single capture frame so we don't OCR our own dim/band. Needs macOS Screen
// Recording permission (the first call triggers the system prompt).
ipcMain.handle("capture-screen", async () => {
  const disp = screen.getPrimaryDisplay();
  const scale = disp.scaleFactor || 1;
  const size = disp.size; // CSS points
  const wasVisible = overlay && overlay.isVisible();
  if (wasVisible) { overlay.hide(); await new Promise((r) => setTimeout(r, 80)); }
  const sources = await desktopCapturer.getSources({
    types: ["screen"],
    thumbnailSize: { width: Math.round(size.width * scale), height: Math.round(size.height * scale) },
  });
  if (wasVisible) overlay.showInactive();
  const src = sources.find((s) => String(s.display_id) === String(disp.id)) || sources[0];
  return { dataURL: src.thumbnail.toDataURL(), scale, width: size.width, height: size.height };
});

app.whenReady().then(() => {
  createOverlay();
  globalShortcut.register("CommandOrControl+Shift+L", toggleReading);
  globalShortcut.register("CommandOrControl+Shift+R", openReader);
  // Read the text under the overlay aloud (OCR the screen).
  globalShortcut.register("CommandOrControl+Shift+O", startOcrRead);
  // Hands-free: auto-find the text and track it line by line (no cursor).
  globalShortcut.register("CommandOrControl+Shift+F", startAutoFind);
  // Reopen the tutorial / help anytime.
  globalShortcut.register("CommandOrControl+Shift+H", openTutorial);
  // Personalize (eye test).
  globalShortcut.register("CommandOrControl+Shift+P", openSettings);
  // Show/hide the floating widget.
  globalShortcut.register("CommandOrControl+Shift+W", toggleWidget);

  createWidget(); // the always-present side widget

  // First launch → show the walkthrough; afterwards → go straight to the reader.
  if (hasSeenTutorial()) openReader();
  else openTutorial();
});

app.on("will-quit", () => globalShortcut.unregisterAll());
app.on("window-all-closed", () => { if (process.platform !== "darwin") app.quit(); });
app.on("activate", () => { if (!reader || reader.isDestroyed()) openReader(); });
