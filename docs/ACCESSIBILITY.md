# ACCESSIBILITY.md — Lexline accessibility model

> Accessibility is not a layer on top of Lexline — the reading window's entire purpose is accessibility. This doc defines the requirements every other agent's implementation must satisfy.

## 1. Governing principle

**No single visual treatment works for every dyslexic reader.** Dyslexia presentations vary (visual crowding, tracking loss, contrast sensitivity, working-memory load, etc.). Lexline's job is not to pick "the right" font/color/spacing — it's to expose a wide, orthogonal set of controls so each reader converges on *their own* comfortable configuration, fast. Defaults should be sane and calm, never assumed to be sufficient.

## 2. Keyboard-only operation (required, not optional)

- Every feature reachable and fully usable with keyboard alone: import text, adjust every preference, navigate lines, toggle modes, toggle webcam, calibrate.
- Reading navigation: ↑/k = previous line, ↓/j/Space = next line, PageUp/PageDown, Home/End (per INTERFACES.md `keyboard.js`).
- No keyboard traps. Tab order follows visual/logical order (controls → reader → status).
- All interactive controls are real focusable elements (button/input/select), not click-only `div`s.
- Visible focus indicator at all times when navigating by keyboard (never `outline: none` without a replacement).

## 3. Low cognitive load

- One primary decision at a time: the active line is unambiguous; everything else recedes (dimmed, not hidden — context without competition).
- Controls are labeled in plain language, grouped, and persistently visible or one predictable click away — no hunting through nested menus.
- Status feedback is present but peripheral: a small pill, not a modal or a toast that demands attention (see UX_SPEC.md).
- Changing a preference gives instant visual feedback (live-applied), so the reader isn't guessing what a setting does.

## 4. No flashing / excess animation

- No strobing, blinking, or rapid-flash effects anywhere (seizure-safety floor, non-negotiable).
- Transitions (line highlight move, dim/undim, window scroll) are smooth and modest — purpose is to *not* startle or distract, per PROJECT_STATE.md reader contract ("NO flashing/excess animation").
- Respect `prefers-reduced-motion`: when set, transitions collapse to instant or near-instant with no easing flourish.
- Auto-scroll and webcam-driven movement never accelerate/jerk; movement speed is bounded and predictable.

## 5. Configurable settings (MVP set — all live-applied, all persisted to `localStorage`)

| Setting | Purpose | Notes |
|---|---|---|
| Font family | Letterform comfort | Include dyslexia-friendly option(s) (e.g. OpenDyslexic) as a choice, not a default; falls back safely if not installed (PROJECT_STATE.md §7) |
| Font size | Visual acuity / crowding | |
| Line spacing | Reduces line-to-line confusion | |
| Letter spacing | Reduces crowding within a word | |
| Text width (measure) | Shorter lines = less tracking loss | in `ch` units |
| Contrast / theme | Light / dark / cream | Avoid pure black-on-white or pure white-on-black as the *only* options |
| Highlight opacity | Tunes how dominant the active line looks | |
| Reading-window height (context lines) | How much surrounding text stays visible vs. dimmed | `windowLines`, default 0 (single line) |
| Scroll speed (auto-scroll) | Reader sets their own pace | `autoScrollWpm` |
| Manual / auto mode | Reader chooses control model | `manual` / `auto-scroll` / `auto-webcam` |
| Webcam on/off | Opt-in only, never default-on | Independent of mode; disabling always available |

All settings map 1:1 to `Prefs` in INTERFACES.md — accessibility requirements are not aspirational, they're the same contract engineering builds against.

## 6. Webcam accessibility posture

- Webcam is an **assist**, never a requirement. Every accessibility requirement above must hold with webcam permanently off.
- Camera-based tracking must never reduce control: manual input always overrides immediately (INTERFACES.md `manualMove`/`manualJump` are authoritative).
- No visual dependency on the reader's face being visible on-screen (no self-view required for operation).

## 7. Privacy as accessibility

Privacy is treated as an accessibility requirement, not a legal footnote:
- A reader with anxiety about being watched/recorded, or who simply distrusts cameras, must be able to get the **full** reading benefit without ever granting camera access. (See §6.)
- No video frame, gaze data, or document text ever leaves the device — no cloud, no accounts, no telemetry (PROJECT_STATE.md §2). This removes a barrier to adoption for a population that may already feel surveilled/judged around their reading.
- Calibration data is opt-in and local-only (`rememberCalibration`), clearable at any time (`clearCalibration()`).
- Trust is itself an accessibility feature: a reader who doesn't trust the tool won't use it long enough to benefit.

## 8. Non-goals for this doc

- Screen-reader/AT compatibility for blind users is not a target for MVP (Lexline addresses visual reading-tracking, not text-to-speech); standard semantic HTML should still be used so it isn't actively hostile to AT, but no bespoke ARIA reading-flow work is in scope.
