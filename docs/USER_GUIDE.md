# USER_GUIDE.md — using Lexline

Lexline shows your text one calm line at a time. The line you're reading stands out; the rest fades back so the page doesn't overwhelm you. You are always in control — the webcam is entirely optional and off until you turn it on.

## 1. Load something to read

In the **Reading settings** panel (right side, or below the text on a narrow screen):

- **Paste text** into the box and click **Load pasted text**, or
- **Open a .txt / .html file** with the file picker.

On first launch a short welcome passage is already loaded, which also explains the controls.

## 2. Move the reading window

You never need the mouse, but you can use it:

| Action | Keys | Mouse |
|---|---|---|
| Next line | **↓** or **J** or **Space** | — |
| Previous line | **↑** or **K** | — |
| Jump a screen | **Page Up / Page Down** | — |
| First / last line | **Home / End** | — |
| Go to any line | — | **Click the line** |

The window scrolls to keep the active line comfortably in view. Manual control **always wins** — a keypress or click instantly overrides automatic movement.

## 3. Make it comfortable (Appearance)

No single look works for every reader, so most things are adjustable, and changes apply instantly and are remembered on this device:

- **Font** (including OpenDyslexic, with a safe fallback), **font size**, **line spacing**, **letter spacing**, **column width**.
- **Theme** — Light, Dark, or Cream (default; a soft low-glare background).
- **Highlight strength** and **Dim strength** — how strongly the active line stands out and how much the rest fades.
- **Context lines around active** — keep 0 for a strict one-line window, or show a few neighboring lines partly lit.

Use **Reset to defaults** anytime to return to the starting settings.

## 4. Reading modes

- **Manual** (default) — you move the window.
- **Auto-scroll** — the window advances by itself at a speed you set (**Auto-scroll speed**, in words per minute). Press any movement key to take over instantly.
- **Auto (webcam-assisted)** — see below.

## 5. Optional: webcam assist

This uses your webcam to estimate which line you're reading and nudge the window for you. It is **opt-in and private** — video is processed on your computer and **never uploaded or stored**.

1. Tick **Enable webcam assist**. Your browser asks for camera permission; a small self-view appears in the corner.
2. A short **calibration** runs: follow the single moving dot with your eyes. It takes a few seconds.
3. After that, the window follows your reading. A small status pill shows what's happening.

**It's designed to fail gracefully.** Webcam gaze on a laptop is approximate, so Lexline never makes wild jumps:

- If it becomes **unsure** (poor light, glasses glare, you look away, you blink a lot), it **holds the current line** rather than guessing — the pill reads *"Unsure — manual control."*
- If that continues, it **pauses** automatic movement — *"Paused — manual control."* You just keep reading and moving by hand.
- You can move manually at any moment; that always takes priority.

**Remember calibration on this device** (a checkbox) saves your calibration locally so you can skip it next time. It's off by default; unticking it deletes any saved calibration. The camera never starts on its own — you re-enable webcam assist each session on purpose.

## 6. Privacy in one line

Everything happens in your browser. No account, no cloud, no analytics. The only network use is a one-time download of the face model when you first enable the webcam, and — when you highlight a word to see its meaning — looking up that single word in a free online dictionary. Turn word help off in the settings panel if you'd rather it never go online. Full details in `docs/PRIVACY.md`.

## 7. Quick troubleshooting

- **Text didn't load:** make sure the box isn't empty, or that the file is `.txt`/`.html`.
- **Webcam greyed out / won't start:** open the app at `http://localhost:8123`, allow the camera, and close other apps using it. If it can't start, reading still works normally.
- **The window feels jumpy in webcam mode:** recalibrate (better light, face centered), or just switch back to Manual — it's meant to be an assist, not a requirement.
