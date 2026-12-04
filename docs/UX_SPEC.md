# UX_SPEC.md — Lexline interaction model

> Defines behavior, not implementation. Engineers map this to INTERFACES.md contracts. Must hold when webcam gaze is inaccurate, unavailable, or disabled — that is the default assumption, not the exception.

## 1. Reading-window interaction model

- **Active line dominant:** full opacity/contrast, sits at a stable vertical anchor (visually centered or a fixed comfortable band — reader's `windowLines`/highlight prefs control exact framing).
- **Surroundings calm:** dimmed to `prefs.dimOpacity`, still present (context, not hidden) so the reader never feels "lost" in a void.
- Movement between lines (manual, auto-scroll, or webcam-driven) is smooth, bounded, and always in the direction/amount the source actually requested — no overshoot, no bounce.
- Reflow (window resize, font/spacing change, zoom) recomputes the `LineMap` and re-anchors the active line without a visible jump or flash.

## 2. Manual controls (always available, always sufficient alone)

**Keyboard** (per INTERFACES.md `keyboard.js`):
| Key | Action |
|---|---|
| ↑ / k | Previous line |
| ↓ / j / Space | Next line |
| Page Up / Page Down | Jump by window-ful |
| Home / End | Jump to start / end of document |

**Mouse:** click a visible (dimmed) line to jump the window directly to it; scroll wheel over the reader nudges the window.

**Contract:** any manual input is authoritative immediately — it calls `manualMove`/`manualJump`, which wins over any in-flight auto or webcam movement and starts a grace period before auto/webcam can resume influencing the window (INTERFACES.md `readingController.js`). The user is never fighting the software for control of their own view.

## 3. Auto modes

### Auto-scroll (`mode: "auto-scroll"`)
- Timed advance at reader-chosen `autoScrollWpm`. No camera involved.
- Any manual key/click/scroll pauses or overrides it instantly (see contract above); it does not fight back.
- Predictable, linear pace — no acceleration curves.

### Auto-webcam (`mode: "auto-webcam"`)
- Only active when `webcamEnabled` and calibration/tracking is in a usable state.
- The window follows the tracking estimate **only within confidence and jump-distance bounds**; it is an assist layer on top of the same manual-first contract above.

## 4. Webcam-assist behavior

### Lifecycle / states (`TrackingState`)
`off → initializing → calibrating → active ⇄ low_confidence → paused`

| State | What the reader sees | Window behavior |
|---|---|---|
| off | No status pill, or a neutral "webcam off" indicator | Manual/auto-scroll only |
| initializing | "Starting camera…" (brief, calm) | Window unaffected, waits |
| calibrating | Short guided dot sequence in an overlay | Window unaffected until calibration completes |
| active | Quiet "tracking" indicator | Window nudges to estimate, within bounds |
| low_confidence | Indicator softens/greys ("unsure") | Window **holds current line** — does not guess |
| paused | Indicator shows "paused" | Window fully static; reverts to feeling like manual mode |

### Graceful degradation — required behavior in every case
- **Camera denied/absent/error:** feature fails silently into "off" behavior; one calm status line explains it; rest of app is 100% unaffected; no repeated permission prompts.
- **MediaPipe fails to load (offline/CDN blocked):** same — core reader unaffected, status communicates unavailability once.
- **Face lost mid-session:** → `low_confidence` then `paused` on sustained loss; window holds last known good line rather than drifting or jumping blind.
- **Estimate arrives that would jump too far (`thresholds.maxJump`):** clamped, not applied wholesale, unless confidence is very high.

### The governing rule: **never take control from the user**
- Webcam-driven movement never overrides a manual action; the moment the reader presses a key or clicks, they are back in charge.
- No confirmation dialogs or interruptions caused by tracking state changes — status is passive/peripheral, never modal.
- Turning webcam off is always one action away and instantly effective.

## 5. Status feedback

- A single small, subtle pill/indicator (INTERFACES.md `statusIndicator.js`) reflecting `tracking.state` + `confidence`.
- No alarming colors (no red/error styling for normal state transitions like `low_confidence`), no flashing, no sound.
- Communicates *state*, not instructions — it should never tell the reader what to do; the reader stays in control regardless of what it says.

## 6. Onboarding

- First load: sample document already rendered in the reading window — the reader sees the product working before doing anything.
- Controls are visible immediately (not hidden behind a settings icon) so the breadth of customization is discoverable at a glance.
- No forced tutorial/walkthrough modal. Optional, skippable, minimal hinting only (e.g., a one-line hint near the keyboard controls) — consistent with low-cognitive-load principle.
- Webcam is opt-in via a clearly labeled, off-by-default control; enabling it triggers `initializing` → `calibrating` inline, not a separate flow that leaves the reading window.

## 7. Empty / error states

| Situation | Behavior |
|---|---|
| No document loaded yet (edge case, shouldn't normally occur due to sample doc) | Friendly empty state inviting paste/import, not a blank pane |
| Invalid/empty pasted text | Clear inline message; previous document (if any) remains visible/untouched |
| Unsupported file extension on import | Specific rejection message naming supported types (`.txt`, `.html`); does not clear existing document |
| Document fails to parse | Error message is specific and calm, not a stack trace; reading window keeps last good state |
| Webcam-related errors | Handled entirely as status-indicator states (§5), never as blocking error dialogs |

## 8. Explicit non-behaviors (guardrails for engineers)

- The reading window must never be moved by anything the reader didn't request or the tracking system infer within its confidence bounds — no "smart" jumps, no auto-summarization, no skipping ahead.
- No modal dialogs interrupt reading except for the initial optional calibration overlay, which the reader enters voluntarily via the webcam toggle.
- No feature may require webcam to function (cross-check against ACCESSIBILITY.md §6).
