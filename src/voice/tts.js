// src/voice/tts.js — Read-aloud (text-to-speech) wrapper over the Web Speech
// API's speechSynthesis.
//
// Browser-only in effect, but import-safe in Node: every access to
// window/speechSynthesis is guarded so the module can be imported (and the
// app bundled/tested) without a DOM. Voices are provided by the operating
// system / browser and synthesized ON-DEVICE — nothing is uploaded, which
// keeps read-aloud consistent with the app's local-first, privacy-first stance.
//
// The app reads line by line (one short utterance per visual line) rather than
// one long utterance. Besides keeping the highlight in sync with the audio,
// this sidesteps the well-known Chrome bug where speechSynthesis silently stops
// after ~15 seconds of a single utterance.

function synth() {
  try {
    return typeof window !== "undefined" && window.speechSynthesis ? window.speechSynthesis : null;
  } catch {
    return null;
  }
}

export function isTTSSupported() {
  return !!synth() && typeof window !== "undefined" && typeof window.SpeechSynthesisUtterance === "function";
}

function clampRate(r) {
  const n = Number(r);
  if (!Number.isFinite(n)) return 1;
  return Math.min(2, Math.max(0.5, n));
}

/**
 * createTTS() -> {
 *   isSupported(): boolean,
 *   getVoices(): SpeechSynthesisVoice[],
 *   onVoicesChanged(cb): () => void,   // returns an unsubscribe fn
 *   speak(text, { rate, pitch, voiceName, onend, onerror }): utterance|null,
 *   cancel(): void,
 *   speaking(): boolean,
 * }
 */
export function createTTS() {
  let current = null;

  function getVoices() {
    const s = synth();
    if (!s) return [];
    try {
      return s.getVoices() || [];
    } catch {
      return [];
    }
  }

  // Voices load asynchronously in some browsers; callers repopulate on change.
  function onVoicesChanged(cb) {
    const s = synth();
    if (!s || typeof cb !== "function") return () => {};
    const handler = () => cb(getVoices());
    try {
      s.addEventListener("voiceschanged", handler);
    } catch {
      return () => {};
    }
    return () => {
      try {
        s.removeEventListener("voiceschanged", handler);
      } catch {
        /* ignore */
      }
    };
  }

  // Speak one chunk. Signals completion via onend/onerror callbacks (not a
  // promise) so the caller stays in control and can cancel cleanly mid-stream.
  function speak(text, { rate = 1, pitch = 1, voiceName = "", onend, onerror } = {}) {
    const s = synth();
    if (!s || !isTTSSupported() || !text) {
      if (onend) onend();
      return null;
    }
    const u = new window.SpeechSynthesisUtterance(String(text));
    u.rate = clampRate(rate);
    u.pitch = Number.isFinite(Number(pitch)) ? Number(pitch) : 1;
    if (voiceName) {
      const v = getVoices().find((vv) => vv.name === voiceName);
      if (v) {
        u.voice = v;
        if (v.lang) u.lang = v.lang;
      }
    }
    u.onend = () => {
      if (current === u) current = null;
      if (onend) onend();
    };
    u.onerror = () => {
      if (current === u) current = null;
      if (onerror) onerror();
      else if (onend) onend();
    };
    current = u;
    try {
      s.speak(u);
    } catch {
      current = null;
      if (onerror) onerror();
      else if (onend) onend();
    }
    return u;
  }

  function cancel() {
    const s = synth();
    current = null;
    if (!s) return;
    try {
      s.cancel();
    } catch {
      /* ignore */
    }
  }

  function speaking() {
    const s = synth();
    try {
      return !!(s && s.speaking);
    } catch {
      return false;
    }
  }

  return { isSupported: isTTSSupported, getVoices, onVoicesChanged, speak, cancel, speaking };
}
