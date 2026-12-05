# Lexline

**A calm reading aid for people with dyslexia — one line lit, the rest dimmed away.**

Lexline shows on-screen text one line at a time: the line you're reading stays bright while everything else fades back, so your eyes always have one clear place to rest. Unlike most reading tools, it works **on top of any app** — a webpage, a PDF, a Google Doc, an email — not just inside its own window.

- 🪟 **Reading band** over any app — follows your pointer, dims the rest, drops away instantly when you turn it off
- 🔊 **Read aloud** — recognizes the text on screen (OCR) and reads it to you, the band following each line
- 🙌 **Hands-free line tracking** — finds the text and steps through it at your reading pace, no cursor needed
- 📖 **Reader mode** — open a PDF, web page, or your current Chrome tab in a clean, reflowed layout
- 🎛️ **Personalized** — a short, research-based eye test tunes the font (incl. OpenDyslexic), spacing, colour, and focus style to how *you* read best

---

## Download (macOS, Apple Silicon)

1. Go to the [**Releases**](../../releases) page and download `Lexline-macOS-arm64.zip`.
2. Unzip it and drag **Lexline.app** into your **Applications** folder.
3. **First launch:** because the app isn't signed with a paid Apple certificate, macOS will warn you. **Right-click the app → Open → Open** (you only do this once).

> **Permissions it will ask for (all optional, all local):**
> - *Screen Recording* — so "Read aloud" / auto-track can see the text under the band (first time you press ⌘⇧O or ⌘⇧F).
> - *Automation → Google Chrome* — so "Read my Chrome tab" can grab the page you're viewing.
>
> Lexline runs entirely on your Mac. Nothing you read is uploaded anywhere. The one exception: when you highlight a single word to see its meaning, just that word is looked up in a free online dictionary ([dictionaryapi.dev](https://dictionaryapi.dev)). You can turn this off under **Word help** in the settings panel.

*Currently Apple Silicon (M1/M2/M3…) only. Intel and Windows builds are future work.*

---

## Shortcuts

| Shortcut | What it does |
|---|---|
| `⌘⇧L` | Turn the reading band on / off |
| `⌘⇧F` | Auto-track the text, hands-free |
| `⌘⇧O` | Read the screen aloud |
| `⌘⇧R` | Open the Reader (PDF / web / text) |
| `⌘⇧P` | Settings — change read-aloud, font, spacing and colours instantly (the eye test is one click inside) |
| `⌘⇧H` | Show the tutorial / help |
| `⌘⇧W` | Show / hide the floating widget |

There's also a small floating widget pinned to your screen edge with all of these as buttons.

---

## Run from source

Requires [Node.js](https://nodejs.org) (for Electron).

```bash
cd desktop
npm install
npm start
```

Build a double-click `.app`:

```bash
cd desktop
npm run package
# → desktop/dist/Lexline-darwin-arm64/Lexline.app
```

There's also a no-install **web version** of the reading window (no overlay/OCR) — serve the repo root and open it:

```bash
python3 serve.py 8123   # then open http://localhost:8123
```

Run the test suite:

```bash
npm test   # node --test tests/*.test.js
```

---

## How it works

Lexline started as a webcam eye-tracking experiment, but a normal webcam's gaze error is larger than a line of text, so exact-line pointing is physically impossible. The project pivoted to **tracking the text itself** — via on-screen OCR, read-aloud, and manual control — and invested its effort in the *reading experience* instead of the sensor. The design choices (fonts, spacing, colour) are grounded in dyslexia research, including the British Dyslexia Association style guidelines and Zorzi et al. (2012, PNAS) on letter spacing.

- **Overlay / OCR / read-aloud:** Electron, `desktopCapturer`, Tesseract.js, the Web Speech API
- **Reader ingestion:** PDF.js, article extraction
- **No analytics, no accounts, no network calls** beyond loading the OCR/PDF libraries and looking up a highlighted word's meaning (only that one word is sent)

See [`docs/PROJECT_STATE.md`](docs/PROJECT_STATE.md) for the full architecture and build history.

---

## License

[MIT](LICENSE) — free to use, modify, and share.
