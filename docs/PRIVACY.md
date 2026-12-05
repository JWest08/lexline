# PRIVACY.md — the privacy model, plainly

> Owner: Performance & Privacy engineer. This document states what Lexline does with data, in concrete terms an engineer can implement against and a user can be told in-UI. It does not change any interface in `INTERFACES.md`; it describes the privacy properties those interfaces are already designed to have (see `TECHNICAL_DECISIONS.md` ADR-2/ADR-3/ADR-6) and pins them down so future changes can be checked against them.

**Headline: your text never leaves the device.** Lexline has no backend, no accounts, and no analytics. Network traffic is limited to static library/model downloads (see §2) and, when the user highlights a single word, a dictionary lookup of **that one word only** (see §2a).

## 1. Data inventory

| Data | Where it lives | Persisted? | Leaves the device? |
|---|---|---|---|
| Webcam video frames | Decoded in-memory only, inside the `<video>` element and whatever internal buffer `FaceLandmarker.detect()` uses for a single call | **No** — never written to disk, `localStorage`, or any variable that outlives one detect cycle | **No** |
| Face landmarks / feature vector (output of `faceMesh.detect()`) | In-memory, passed as a plain array/number[] from `faceMesh` → `calibration`/`estimator` for the current tick only | **No** — not stored beyond the current processing step | **No** |
| Gaze / reading-position estimates (`ReadingPositionEstimate`) | In-memory, held briefly by `LineEstimator`/`ReadingController` (smoothing state, HMM belief) | **No** (belief state resets each session unless calibration is remembered — see below) | **No** |
| Calibration model (`Calibrator.toJSON()` — a small set of regression weights + `residualStd`) | In-memory always; `localStorage` **only if** `prefs.rememberCalibration === true` | **Opt-in only** | **No** |
| Document text (pasted or loaded file) | In-memory (`Document` object); not written to `localStorage` at all in the current design | **No** (re-enter/re-load each session) | **No** |
| Preferences (`Prefs` — font, theme, spacing, mode, `webcamEnabled`, `rememberCalibration`, etc.) | `localStorage` (`lexline.prefs`) | **Yes, always** — this is the one thing meant to persist by default | **No** |

Nothing in this table has a network path. There is no server for any of it to go to — Lexline has none.

## 2. The one network caveat: MediaPipe model + WASM from CDN

This is the single exception to "zero network calls," and it's worth being explicit and unambiguous about what it is and isn't:

- **What happens:** the first time the user turns webcam mode on, `faceMesh.load()` fetches the MediaPipe Tasks-Vision `FaceLandmarker` model file and WASM runtime from a CDN (per ADR-2). This is a **download of static, public, non-personalized files** — the same bytes every user of the library gets, requested the same way a web font or a JS library from a CDN would be.
- **What does *not* happen:** no webcam frame, landmark, feature vector, gaze estimate, document text, or preference is ever sent as part of this request or any other request this app makes. The request is "give me this model file," not "here is my data." There is no telemetry callback, no beacon, no analytics pixel bundled with this fetch.
- **When it happens:** only on-demand, only when the user explicitly enables webcam mode (`webcamEnabled` / mode → `"auto-webcam"`), and typically only once per browser (subsequent loads may hit HTTP cache). Core reading (text, layout, manual line control) has **zero** network dependency, before or after this — per ADR-1/ADR-3, the reader works fully offline.
- **Why it's a caveat, not a violation:** "local-first" and "nothing leaves the device" are both about *the user's data*, which this fetch does not touch. It is still worth disclosing plainly (see §4) because a user reasonably asking "does this app use the network at all" deserves an accurate "yes, once, to fetch a model, and here's exactly what for" rather than a technically-true-but-misleading blanket "no."
- If a future change ever bundles the model locally instead of fetching from CDN (removing this caveat entirely), update this section and `TECHNICAL_DECISIONS.md` ADR-2 together.

## 2a. Word-meaning lookups (dictionaryapi.dev)

- **What happens:** when the user highlights a single word (double-click or drag), the reading engine (`overlay/inject.js`) requests `https://api.dictionaryapi.dev/api/v2/entries/en/<word>` to show its meaning. In the desktop app the request goes through the main process (`fetch-url`); in the browser it is a plain `fetch`.
- **What is sent:** the single highlighted word, lower-cased, and nothing else — never the sentence, paragraph, document, title, or URL being read. Multi-word selections never trigger a lookup.
- **What is kept:** results are cached in memory for the session only; nothing is written to disk.
- **User control:** on by default; the **Word help** checkbox in the settings panel (`defineOnSelect` in `lexline.overlay.prefs`) turns it off, after which no lookup is ever made.
- **Offline:** without internet the popup says the dictionary couldn't be reached; nothing else is affected.

## 3. `localStorage` contents and how to clear them

Lexline uses exactly two `localStorage` keys (see `src/state/preferences.js`):

| Key | Contents | Written when |
|---|---|---|
| `lexline.prefs` | The `Prefs` object — font, theme, spacing, mode, `webcamEnabled`, `rememberCalibration`, etc. **No document text, no biometric data.** | Whenever the user changes a setting (`savePrefs`) |
| `lexline.calibration` | Calibration model: regression weights + `residualStd` (a handful of floats derived from the calibration dot sequence). **Not raw landmarks or video** — just the fitted model. | Only if `prefs.rememberCalibration === true`; otherwise never written, and calibration is redone fresh each session |

**How a user clears this data**, in order of ease:
1. **In-app** (if/when Integration wires a control for it): call `clearCalibration()` to remove just the calibration model, or clear all prefs back to `DEFAULT_PREFS` by removing `lexline.prefs`. Recommend Integration expose at least a "Clear calibration" and "Reset preferences" action in the controls panel — cheap to add, and directly answers the privacy-conscious user's likely first question ("how do I undo the webcam setup").
2. **Browser DevTools**: Application/Storage tab → Local Storage → the page's origin → delete `lexline.prefs` / `lexline.calibration` individually, or "Clear site data" for everything at once.
3. **Browser settings**: any browser's "Clear browsing data" → cookies/site data, scoped to this site, removes both keys (and resets the app to first-run defaults on next load, since `loadPrefs()` merges over `DEFAULT_PREFS` when nothing is stored).

Because `rememberCalibration` defaults to `false` (ADR-3/ADR-6), a user who never touches that setting has **only** `lexline.prefs` ever written — no biometric-derived data persists across sessions unless they explicitly opt in.

## 4. No analytics, no telemetry — and what to tell the user in-UI

- There is no analytics SDK, no error-reporting service, no usage-tracking pixel, no A/B testing framework, and no crash reporter anywhere in this app. This isn't a configuration toggled off — the code paths don't exist (ADR-3: "the absence of a feature is the compliance story"). There's nothing to opt out of because nothing is collected.
- Recommended in-UI disclosure (short, plain-language, placed near the webcam-enable control — this is copy guidance for Integration/UX, not a mandate on exact wording):
  > "Webcam tracking runs entirely on your device. Video is never recorded or sent anywhere — it's used frame by frame to estimate which line you're reading, then discarded. The first time you enable it, your browser downloads a small vision model (a few MB) from a CDN so it can run locally; that's the only thing this app ever sends over the network. Your calibration is only saved if you check 'remember calibration' — otherwise it's forgotten when you close the tab."
- This disclosure should appear **before or at** the webcam permission prompt, not buried in a separate privacy-policy page the user has to go find — the moment of "should I grant camera access" is exactly when this information is decision-relevant.
- If a formal privacy policy page is ever added, it should say nothing beyond what §1–§3 of this document already states as fact; there is no hidden data flow to disclose separately.
