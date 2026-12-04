# PRODUCT_REQUIREMENTS.md — Lexline MVP

> Source of truth for scope. Ties to PROJECT_STATE.md §1. If a feature doesn't serve "the reading window is the product, not the eye tracker," it's out.

## 1. Core user journey

1. Open app → sample document already loaded in the reading window (no blank state).
2. Reader sees one line visually dominant, rest of the page calm/dimmed. Understands within seconds this is where to look.
3. Reader pastes/loads their own text (paste, `.txt`, `.html`).
4. Reader adjusts typography/theme/spacing to taste via visible controls — no menu-diving.
5. Reader moves through the line window manually (keys/mouse/scroll), or turns on auto-scroll, or (optional) enables webcam so the window nudges to follow their gaze.
6. If webcam is inaccurate/unavailable/off, nothing breaks — manual and auto-scroll always work; webcam is additive only.
7. Preferences persist locally (localStorage) for next visit. No login, no cloud, no sync.

## 2. MVP scope

### In scope
- Single-line reading window over pasted/loaded plain text or simple HTML.
- Manual navigation: keyboard (line up/down, page, home/end) and mouse/click-to-jump.
- Auto-scroll mode (timed, user-controlled speed) as a webcam-free assist.
- Full typography/display controls (see ACCESSIBILITY.md for the list).
- Optional webcam line-tracking assist with calibration, confidence-gated, always overridable by manual input.
- Local persistence of preferences and (opt-in) calibration model.
- Graceful degradation: camera denied/absent/error → app behaves as if webcam were never turned on.
- Status feedback (subtle, non-alarming) on tracking state.
- Sample document on first load; file/paste import.

### Out of scope (post-MVP)
- Accounts, sync, cloud storage, telemetry/analytics.
- PDF import, EPUB, rich formatting/images beyond basic HTML text.
- Bundled OpenDyslexic font (offered only if user already has it installed).
- Per-document reading-position memory across sessions.
- Multi-language/RTL support, text-to-speech, translation.
- Mobile/touch-optimized UI (desktop browser is the MVP target; must not actively break on mobile, but no bespoke mobile UX work).
- Multi-user/collaboration features.

## 3. User stories

| # | As a... | I want... | So that... |
|---|---|---|---|
| 1 | dyslexic reader | one line visually emphasized at a time | I don't lose my place line-to-line |
| 2 | reader with visual strain | to tune font, spacing, contrast, theme | the text is comfortable for *my* eyes specifically |
| 3 | reader who dislikes cameras | to use the app fully via keyboard/mouse | I never have to enable webcam to get value |
| 4 | reader trying webcam mode | the window to nudge with my gaze | I read hands-free without constant scrolling |
| 5 | reader whose webcam mis-tracks | manual input to instantly win | a bad estimate never traps or fights me |
| 6 | new user | a working example on first load | I understand the tool before pasting my own text |
| 7 | returning user | my settings remembered | I don't reconfigure every session |
| 8 | privacy-conscious reader | assurance nothing leaves my device | I trust the tool with my reading material |

## 4. Failure states (must be designed for, not edge cases)

| Failure | Required behavior |
|---|---|
| Camera permission denied | Silent fallback to manual/auto-scroll; clear, calm one-line status; no repeated permission nagging |
| No camera present | Webcam control visibly disabled/absent-in-effect, not a dead end |
| MediaPipe CDN unreachable | Webcam feature fails to enable, core reader unaffected; status says tracking unavailable |
| Low/no face detected mid-session | Drop to `low_confidence` → `paused`; window holds last good line; never guesses wildly |
| Gaze estimate wildly off (drift/mis-calibration) | Jump-clamping prevents large unexplained jumps; manual override always available and instant |
| Empty/invalid document input | Reader shows a clear, friendly empty/error state, not a blank screen or console-only error |
| Unsupported file type on import | Reject clearly with a specific message; don't silently fail |
| Reflow (resize, font change, zoom) | LineMap recomputes; active line stays coherent, no visual jump/flash |

## 5. Success criteria

- **Primary:** a reader can find and keep their place in a body of text using only the reading window, without ever enabling the webcam. This is the bar the whole product is graded against.
- Manual controls alone are sufficient for a complete, comfortable reading session.
- Typography/display settings cover enough range that most dyslexic readers can find *a* comfortable configuration (no single default is expected to fit everyone — see ACCESSIBILITY.md).
- Webcam mode, when enabled and working, measurably reduces manual line-hunting without ever overriding explicit manual input.
- Zero required network calls for core reading; webcam adds exactly one lazy CDN fetch, opt-in.
- No data leaves the device at any point (verifiable: no network calls other than the opt-in MediaPipe fetch).
- App remains usable (keyboard operable, no dead states) through every failure state in §4.
