# INSTALLATION.md

Lexline is a static web app — **no build step, no npm install, no accounts**. If you can run a tiny local web server, you can run it.

## Requirements

- A modern browser (Chrome, Edge, Firefox, or Safari — recent version).
- Python 3 **or** any static file server (only used to serve the files locally).
- For the optional webcam mode: a webcam and an internet connection **the first time** (to download the face model from a CDN). The core reader needs no network at all.

## Run it

From the project root:

```bash
python3 -m http.server 8123
```

Then open **http://localhost:8123** in your browser.

> Use `localhost`, not your machine's LAN IP. Browsers only allow webcam access on a "secure context", and `http://localhost` qualifies while `http://192.168.x.x` does not. (The reading features work either way; only the optional webcam assist needs the secure context.)

Alternatives to the Python server (pick any one):

```bash
npx serve -l 8123          # Node
php -S localhost:8123      # PHP
```

There is also an npm convenience script (it just runs the Python server):

```bash
npm start
```

## Run the tests

The deterministic logic (state, text parsing, tracking math, the estimator and reading controller, and a webcam-free replay fixture) is unit-tested with Node's built-in runner — no dependencies:

```bash
npm test          # == node --test tests/
```

## Nothing to install, nothing to uninstall

Lexline stores only two small `localStorage` keys in your browser (`lexline.prefs`, and `lexline.calibration` **only if you opt in**). To remove everything, clear site data for `localhost:8123`, or use the in-app "Reset to defaults" button (and untick "Remember calibration"). See `docs/PRIVACY.md`.

## Troubleshooting

- **Blank page / module errors:** make sure you opened it *through the server* (`http://localhost:8123`), not by double-clicking `index.html` (`file://` blocks ES modules).
- **Webcam won't enable:** confirm you're on `http://localhost:8123`, that the browser has camera permission for the page, and that no other app is using the camera. If the model download fails (offline), the app tells you and stays fully usable by keyboard/mouse.
- **Fonts:** "OpenDyslexic" is offered but only applies if it's installed on your system; otherwise Lexline falls back to Verdana automatically. All other options use system fonts.
