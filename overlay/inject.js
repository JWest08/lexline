// overlay/inject.js — Lexline reading-window overlay for ANY page.
//
// Injected (bookmarklet / later a browser extension) onto whatever the user is
// reading. It finds the article text, computes the page's blocks + visual
// lines, and spotlights one line at a time (dimming the rest), with a
// Grammarly-style floating badge + settings panel. Features:
//   * manual nav (keyboard / click) — the reading window
//   * read-aloud (Web Speech API) where the VOICE drives the window: as each
//     word is spoken the window advances to that line (karaoke-style)
//   * built-in voice selection + pitch
//   * WPM is AUTO-MEASURED from how fast you read manually, and sets the
//     read-aloud speed so it reads at your natural pace (manual override too)
//   * an interactive first-run walkthrough
//
// Everything lives in a Shadow DOM so the host page's CSS can't interfere.

(() => {
  if (window.__lexline) { window.__lexline.badgeClick(); return; }

  const Z = 2147483000;
  const PREFS_KEY = "lexline.overlay.prefs";
  const DEFAULTS = {
    dim: 0.6, highlight: 0.28, windowLines: 0, smooth: true, active: false,
    voiceURI: "", pitch: 1, wpm: 200, wpmAuto: true, tutorialSeen: false,
    defineOnSelect: true,
  };
  const WPM_BASELINE = 160; // a typical local TTS voice's words/min at rate 1.0
  const prefs = loadPrefs();

  function loadPrefs() {
    try { const r = localStorage.getItem(PREFS_KEY); return r ? { ...DEFAULTS, ...JSON.parse(r) } : { ...DEFAULTS }; }
    catch { return { ...DEFAULTS }; }
  }
  function savePrefs() { try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch {} }
  const reduceMotion = () => { try { return matchMedia("(prefers-reduced-motion: reduce)").matches; } catch { return false; } };
  const rateFromWpm = (wpm) => Math.min(2, Math.max(0.5, (Number(wpm) || 200) / WPM_BASELINE));

  // ---- Shadow host -------------------------------------------------------
  const host = document.createElement("div");
  host.setAttribute("data-lexline", "");
  const shadow = host.attachShadow({ mode: "open" });
  document.documentElement.appendChild(host);

  shadow.innerHTML = `
    <style>
      :host { all: initial; }
      .layer { position: fixed; inset: 0; z-index: ${Z}; pointer-events: none; }
      .spot { position: fixed; left: 0; top: 0; border-radius: 6px;
        box-shadow: 0 0 0 100vmax rgba(12,14,18, var(--dim,0.6));
        transition: transform 140ms ease, width 140ms ease, height 140ms ease; will-change: transform; }
      .band { position: fixed; left: 0; top: 0; border-radius: 6px;
        background: rgba(255,208,120, var(--hl,0.28));
        box-shadow: inset 3px 0 0 rgba(200,130,30,0.9);
        transition: transform 140ms ease, width 140ms ease, height 140ms ease; will-change: transform; }
      .reduced .spot, .reduced .band { transition: none; }

      .badge { position: fixed; right: 20px; bottom: 20px; width: 46px; height: 46px; border-radius: 50%;
        z-index: ${Z + 2}; pointer-events: auto; cursor: pointer; background: #fff; border: 1px solid #e2dccf;
        box-shadow: 0 4px 16px rgba(0,0,0,0.18); display: flex; align-items: center; justify-content: center;
        transition: transform 120ms ease, box-shadow 120ms ease; }
      .badge:hover { transform: translateY(-1px); box-shadow: 0 6px 20px rgba(0,0,0,0.24); }
      .badge.on { background: #c07a1e; border-color: transparent; }
      .badge.on svg rect { fill: #fff; } .badge.on svg rect.hl { fill: #ffe0a3; }

      .panel { position: fixed; right: 20px; bottom: 78px; width: 300px; max-height: 78vh; overflow-y: auto;
        z-index: ${Z + 2}; pointer-events: auto; display: none;
        font-family: system-ui, -apple-system, "Segoe UI", sans-serif; color: #2c2620;
        background: #fbf9f4; border: 1px solid #e2dccf; border-radius: 14px;
        box-shadow: 0 10px 34px rgba(0,0,0,0.22); }
      .panel.open { display: block; }
      .phead { display: flex; align-items: center; gap: 9px; padding: 13px 15px; border-bottom: 1px solid #eee6d7; position: sticky; top: 0; background: #fbf9f4; }
      .phead .title { font-weight: 700; font-size: 15px; } .phead .tag { color: #6c6558; font-size: 11px; }
      .pclose { margin-left: auto; border: 0; background: transparent; font-size: 20px; line-height: 1; cursor: pointer; color: #6c6558; }
      .pbody { padding: 6px 15px 16px; }

      .sect { padding: 12px 0; border-top: 1px solid #eee6d7; }
      .sect:first-child { border-top: 0; }
      .sect > h3 { margin: 0 0 10px; font-size: 11px; text-transform: uppercase; letter-spacing: 0.05em; color: #c07a1e; }

      .toggle-row { display: flex; align-items: center; gap: 10px; }
      .toggle-row .lbl { font-weight: 600; }
      .switch { margin-left: auto; position: relative; width: 44px; height: 26px; flex: none; }
      .switch input { position: absolute; opacity: 0; width: 100%; height: 100%; margin: 0; cursor: pointer; }
      .track { position: absolute; inset: 0; background: #d8d2c4; border-radius: 999px; transition: background 140ms ease; }
      .knob { position: absolute; top: 3px; left: 3px; width: 20px; height: 20px; border-radius: 50%; background: #fff;
        box-shadow: 0 1px 3px rgba(0,0,0,0.3); transition: transform 140ms ease; }
      .switch input:checked ~ .track { background: #c07a1e; }
      .switch input:checked ~ .knob { transform: translateX(18px); }

      .field { display: flex; flex-direction: column; gap: 5px; margin-top: 10px; }
      .field label { font-size: 13px; color: #3a352c; display: flex; justify-content: space-between; }
      .field label output { color: #6c6558; font-variant-numeric: tabular-nums; }
      .field input[type=range] { width: 100%; accent-color: #c07a1e; cursor: pointer; }
      .field select { width: 100%; font: inherit; padding: 7px 8px; border: 1px solid #e2dccf; border-radius: 8px; background: #fff; color: #2c2620; }
      .row-inline { display: flex; align-items: center; gap: 8px; margin-top: 10px; font-size: 13px; }
      .row-inline input[type=checkbox] { accent-color: #c07a1e; width: 15px; height: 15px; }

      .btns { display: flex; gap: 8px; }
      .btn { flex: 1; font: inherit; font-weight: 600; font-size: 13px; padding: 9px 8px; border-radius: 9px;
        border: 1px solid #e2dccf; background: #f2ede2; color: #2c2620; cursor: pointer; }
      .btn.primary { background: #c07a1e; color: #fff; border-color: transparent; }
      .btn:disabled { opacity: 0.5; cursor: default; }
      .btn:hover:not(:disabled) { filter: brightness(0.98); }
      .btn.primary:hover:not(:disabled) { filter: brightness(1.06); }

      .wpm-read { font-size: 12px; color: #6c6558; margin-top: 8px; }
      .wpm-read b { color: #2c2620; font-variant-numeric: tabular-nums; }
      .linklike { background: none; border: 0; color: #c07a1e; font: inherit; font-size: 12px; cursor: pointer; padding: 0; text-decoration: underline; }
      .help { font-size: 12px; color: #6c6558; line-height: 1.5; margin: 10px 0 0; }
      .help kbd { font: inherit; background: #efe9dc; border: 1px solid #ddd5c4; border-bottom-width: 2px; border-radius: 4px; padding: 0 5px; }

      /* Tutorial */
      .tut-ring { position: fixed; z-index: ${Z + 3}; border: 2px solid #c07a1e; border-radius: 12px;
        box-shadow: 0 0 0 100vmax rgba(10,12,16,0.55); pointer-events: none; transition: all 180ms ease; display: none; }
      .tut { position: fixed; z-index: ${Z + 4}; width: 250px; background: #fff; color: #2c2620; border-radius: 12px;
        box-shadow: 0 10px 30px rgba(0,0,0,0.3); padding: 14px 15px; display: none;
        font-family: system-ui, -apple-system, sans-serif; }
      .tut h4 { margin: 0 0 5px; font-size: 14px; } .tut p { margin: 0 0 12px; font-size: 13px; color: #4a453c; line-height: 1.5; }
      .tut-foot { display: flex; align-items: center; gap: 8px; }
      .tut-foot .prog { font-size: 12px; color: #9a9384; margin-right: auto; }

      /* Word definition popup (highlight a word to see what it means) */
      .defpop { position: fixed; left: 0; top: 0; z-index: ${Z + 5}; width: 320px; max-width: calc(100vw - 24px);
        pointer-events: auto; display: none; font-family: Verdana, system-ui, -apple-system, sans-serif;
        color: #2c2620; background: #fffdf7; border: 1px solid #e2dccf; border-radius: 14px;
        box-shadow: 0 10px 30px rgba(0,0,0,0.22); padding: 12px 14px 14px; }
      .defpop.open { display: block; }
      .dhead { display: flex; align-items: center; gap: 8px; }
      .dword { font-size: 20px; font-weight: 700; letter-spacing: 0.02em; }
      .dphon { color: #6c6558; font-size: 14px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; }
      .dsay { margin-left: auto; border: 1px solid #e2dccf; background: #f2ede2; border-radius: 9px;
        font-size: 16px; padding: 4px 9px; cursor: pointer; }
      .dsay:hover { filter: brightness(0.97); }
      .dclose { border: 0; background: transparent; font-size: 20px; line-height: 1; cursor: pointer; color: #6c6558; }
      .dbody { margin-top: 8px; font-size: 15px; line-height: 1.6; letter-spacing: 0.02em; }
      .dsense { margin: 8px 0 0; }
      .dpos { display: inline-block; font-size: 12px; font-style: italic; color: #fff; background: #c07a1e;
        border-radius: 6px; padding: 0 7px; margin-right: 6px; }
      .dex { color: #6c6558; font-style: italic; margin-top: 2px; }
      .dmsg { color: #6c6558; }
    </style>

    <div class="layer"><div class="spot" style="display:none"></div><div class="band" style="display:none"></div></div>

    <button class="badge" title="Lexline reading window" aria-label="Toggle Lexline reading window">
      <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true">
        <rect x="6.5" y="6" width="11" height="2" rx="1" fill="#b9b1a1"/>
        <rect class="hl" x="5.5" y="10.8" width="13" height="2.6" rx="1.3" fill="#c07a1e"/>
        <rect x="6.5" y="15.5" width="8" height="2" rx="1" fill="#b9b1a1"/>
      </svg>
    </button>

    <section class="panel" role="dialog" aria-label="Lexline settings">
      <div class="phead"><span class="title">Lexline</span><span class="tag">reading window</span>
        <button class="pclose" aria-label="Close">×</button></div>
      <div class="pbody">
        <div class="sect" data-tut="window">
          <div class="toggle-row"><span class="lbl">Reading window</span>
            <label class="switch"><input type="checkbox" class="power"/><span class="track"></span><span class="knob"></span></label></div>
          <div class="field"><label for="lx-dim">Dim the rest <output id="lx-dim-v"></output></label><input type="range" id="lx-dim" min="0" max="0.9" step="0.05"/></div>
          <div class="field"><label for="lx-hl">Highlight strength <output id="lx-hl-v"></output></label><input type="range" id="lx-hl" min="0" max="0.6" step="0.02"/></div>
          <div class="field"><label for="lx-win">Context lines <output id="lx-win-v"></output></label><input type="range" id="lx-win" min="0" max="4" step="1"/></div>
        </div>

        <div class="sect" data-tut="tts">
          <h3>Read aloud</h3>
          <div class="btns">
            <button class="btn primary play" aria-label="Play">▶ Play</button>
            <button class="btn pause" aria-label="Pause" disabled>⏸</button>
            <button class="btn stop" aria-label="Stop" disabled>⏹</button>
          </div>
          <div class="field"><label for="lx-voice">Voice</label><select id="lx-voice"></select></div>
          <div class="field"><label for="lx-pitch">Pitch <output id="lx-pitch-v"></output></label><input type="range" id="lx-pitch" min="0.6" max="1.6" step="0.05"/></div>
        </div>

        <div class="sect" data-tut="wpm">
          <h3>Reading speed</h3>
          <div class="field"><label for="lx-wpm">Words per minute <output id="lx-wpm-v"></output></label><input type="range" id="lx-wpm" min="80" max="500" step="10"/></div>
          <label class="row-inline"><input type="checkbox" id="lx-wpm-auto"/> Match my natural reading pace (auto)</label>
          <p class="wpm-read">Measured pace: <b class="wpm-measured">—</b> wpm</p>
        </div>

        <div class="sect">
          <h3>Word help</h3>
          <label class="row-inline"><input type="checkbox" id="lx-define"/> Show what a word means when I highlight it</label>
        </div>

        <div class="sect">
          <button class="linklike replay-tut">↻ Replay the tutorial</button>
          <p class="help">Move with <kbd>↑</kbd><kbd>↓</kbd>/<kbd>J</kbd><kbd>K</kbd>, <kbd>Space</kbd> next, click a line to jump, <kbd>Esc</kbd> off.</p>
        </div>
      </div>
    </section>

    <div class="tut-ring"></div>
    <div class="tut">
      <h4 class="tut-title"></h4><p class="tut-body"></p>
      <div class="tut-foot"><span class="prog"></span>
        <button class="btn skip">Skip</button><button class="btn primary next">Next</button></div>
    </div>

    <div class="defpop" role="dialog" aria-label="Word meaning">
      <div class="dhead"><span class="dword"></span><span class="dphon"></span>
        <button class="dsay" title="Read the word and its meaning aloud" aria-label="Read aloud">🔊</button>
        <button class="dclose" aria-label="Close">×</button></div>
      <div class="dbody" aria-live="polite"></div>
    </div>
  `;

  const $ = (s) => shadow.querySelector(s);
  const layer = $(".layer"), spot = $(".spot"), band = $(".band"), badge = $(".badge"), panel = $(".panel");
  const powerEl = $(".power");
  const els = {
    dim: $("#lx-dim"), dimV: $("#lx-dim-v"), hl: $("#lx-hl"), hlV: $("#lx-hl-v"), win: $("#lx-win"), winV: $("#lx-win-v"),
    voice: $("#lx-voice"), pitch: $("#lx-pitch"), pitchV: $("#lx-pitch-v"),
    wpm: $("#lx-wpm"), wpmV: $("#lx-wpm-v"), wpmAuto: $("#lx-wpm-auto"), wpmMeasured: $(".wpm-measured"),
    play: $(".play"), pause: $(".pause"), stop: $(".stop"), define: $("#lx-define"),
  };

  // ---- page content model ------------------------------------------------
  let contentRoot = document.body;
  let lines = [];   // { top, bottom, blockIndex } in DOCUMENT coords
  let blocks = [];  // { el, text, words, top, bottom, lineStart, lineCount }
  let contentX = 0, contentW = 0, index = 0, active = false;

  function pickContentRoot() {
    const direct = document.querySelector("article, main, [role='main']");
    if (direct && (direct.innerText || "").trim().length > 200) return direct;
    let best = document.body, bestScore = 0;
    for (const el of document.querySelectorAll("article, main, section, div")) {
      let score = 0;
      for (const p of el.querySelectorAll("p")) score += (p.textContent || "").length;
      if (score > bestScore) { bestScore = score; best = el; }
    }
    return bestScore > 200 ? best : document.body;
  }

  function getBlocks(root) {
    const sel = "p,h1,h2,h3,h4,h5,h6,li,blockquote,figcaption,dd";
    return [...root.querySelectorAll(sel)].filter((el) => {
      if (el.closest("[data-lexline]")) return false;
      const st = getComputedStyle(el);
      if (st.display === "none" || st.visibility === "hidden") return false;
      if ((el.innerText || "").trim().length < 2) return false;
      if (el.querySelector(sel)) return false; // skip containers of other blocks
      return true;
    });
  }

  // The text may scroll inside a box (e.g. the desktop Reader's #scroll) rather
  // than the window. Line positions are stored in that scroller's content
  // coordinates so the band stays glued to the text however the page scrolls.
  let scroller = window;
  function findScroller(el) {
    for (let n = el; n && n !== document.body && n !== document.documentElement; n = n.parentElement) {
      const oy = getComputedStyle(n).overflowY;
      if ((oy === "auto" || oy === "scroll" || oy === "overlay") && n.scrollHeight > n.clientHeight + 1) return n;
    }
    return window;
  }
  const scrollerTop = () => (scroller === window ? 0 : scroller.getBoundingClientRect().top);
  const scrollY = () => (scroller === window ? window.scrollY : scroller.scrollTop);
  const viewH = () => (scroller === window ? window.innerHeight : scroller.clientHeight);
  const toDocY = (vy) => vy - scrollerTop() + scrollY();   // viewport → content
  const toViewY = (dy) => dy + scrollerTop() - scrollY();  // content → viewport

  function computeLines() {
    contentRoot = pickContentRoot();
    scroller = findScroller(contentRoot);
    const rr = contentRoot.getBoundingClientRect();
    contentX = rr.left + window.scrollX; contentW = Math.max(120, rr.width);
    lines = []; blocks = [];
    for (const el of getBlocks(contentRoot)) {
      const text = (el.innerText || "").replace(/\s+/g, " ").trim();
      if (!text) continue;
      const words = text.split(/\s+/).length;
      const range = document.createRange(); range.selectNodeContents(el);
      const rects = [...range.getClientRects()].filter((x) => x.width > 3 && x.height > 6).sort((a, b) => a.top - b.top);
      if (!rects.length) continue;
      const merged = [];
      for (const rc of rects) {
        const last = merged[merged.length - 1];
        if (last && Math.abs(rc.top - last.top) <= 8) { last.top = Math.min(last.top, rc.top); last.bottom = Math.max(last.bottom, rc.bottom); }
        else merged.push({ top: rc.top, bottom: rc.bottom });
      }
      const rb = el.getBoundingClientRect();
      const bi = blocks.length, lineStart = lines.length;
      merged.forEach((m) => lines.push({ top: toDocY(m.top), bottom: toDocY(m.bottom), blockIndex: bi }));
      blocks.push({ el, text, words, top: toDocY(rb.top), bottom: toDocY(rb.bottom), lineStart, lineCount: merged.length });
    }
    if (index >= lines.length) index = Math.max(0, lines.length - 1);
  }

  // ---- overlay rendering -------------------------------------------------
  function positionOverlay() {
    if (!active || !lines.length) { spot.style.display = "none"; band.style.display = "none"; return; }
    const win = Math.max(0, prefs.windowLines | 0);
    const lo = Math.max(0, index - win), hi = Math.min(lines.length - 1, index + win);
    const vTop = toViewY(lines[lo].top) - 4;
    const height = (lines[hi].bottom - lines[lo].top) + 8;
    const vLeft = contentX - window.scrollX - 6, width = contentW + 12;
    for (const el of [spot, band]) {
      el.style.display = "block";
      el.style.transform = `translate(${vLeft}px, ${vTop}px)`;
      el.style.width = width + "px"; el.style.height = height + "px";
    }
  }
  function centerActiveLine(smooth) {
    if (!lines.length) return;
    const L = lines[index];
    const target = L.top - viewH() / 2 + (L.bottom - L.top) / 2;
    scroller.scrollTo({ top: Math.max(0, target), behavior: (smooth && prefs.smooth && !reduceMotion()) ? "smooth" : "auto" });
  }

  // ---- WPM auto-measure (from manual reading) ----------------------------
  const wpmState = { lastBlock: null, enterTime: 0, measured: 0 };
  function measureOnAdvance(toLineIndex) {
    const bi = lines[toLineIndex] ? lines[toLineIndex].blockIndex : null;
    if (bi == null) return;
    if (wpmState.lastBlock != null && bi === wpmState.lastBlock + 1) {
      const dt = performance.now() - wpmState.enterTime;
      const words = (blocks[wpmState.lastBlock] || {}).words || 0;
      if (words >= 4 && dt > 800 && dt < 60000) {
        const sample = words / (dt / 60000);
        if (sample >= 50 && sample <= 900) {
          wpmState.measured = wpmState.measured ? Math.round(0.65 * wpmState.measured + 0.35 * sample) : Math.round(sample);
          els.wpmMeasured.textContent = wpmState.measured;
          if (prefs.wpmAuto) { prefs.wpm = wpmState.measured; savePrefs(); syncWpmUI(); }
        }
      }
    }
    if (bi !== wpmState.lastBlock) { wpmState.lastBlock = bi; wpmState.enterTime = performance.now(); }
  }

  function setIndex(i, { center = true, smooth = true, fromTTS = false } = {}) {
    if (!lines.length) return;
    const next = Math.min(Math.max(i, 0), lines.length - 1);
    if (!fromTTS && active) measureOnAdvance(next);
    index = next;
    if (center) centerActiveLine(smooth);
    positionOverlay();
  }

  // ---- read-aloud (voice drives the window) ------------------------------
  const synth = window.speechSynthesis;
  let ttsPlaying = false, ttsPaused = false, curBlock = -1, wordCount = 0;
  const voiceFor = () => (synth ? synth.getVoices().find((v) => v.voiceURI === prefs.voiceURI) : null) || null;

  function populateVoices() {
    if (!synth) return;
    const voices = synth.getVoices();
    els.voice.innerHTML = "";
    if (!voices.length) { els.voice.appendChild(new Option("(loading voices…)", "")); return; }
    voices.forEach((v) => els.voice.appendChild(new Option(`${v.name} — ${v.lang}${v.default ? " (default)" : ""}`, v.voiceURI)));
    if (prefs.voiceURI) els.voice.value = prefs.voiceURI;
    else { prefs.voiceURI = (voices.find((v) => v.default) || voices[0]).voiceURI; els.voice.value = prefs.voiceURI; }
  }

  function speakBlock(bi) {
    if (!synth || bi < 0 || bi >= blocks.length) { stopTTS(); return; }
    curBlock = bi; wordCount = 0;
    const b = blocks[bi];
    const u = new SpeechSynthesisUtterance(b.text);
    const v = voiceFor(); if (v) u.voice = v;
    u.rate = rateFromWpm(prefs.wpm); u.pitch = Number(prefs.pitch) || 1;
    u.onstart = () => setIndex(b.lineStart, { center: true, smooth: true, fromTTS: true });
    u.onboundary = (e) => {
      if (e.name && e.name !== "word") return;
      wordCount++;
      const frac = b.words ? Math.min(1, (wordCount - 0.5) / b.words) : 0;
      setIndex(b.lineStart + Math.min(b.lineCount - 1, Math.floor(frac * b.lineCount)), { center: true, smooth: false, fromTTS: true });
    };
    u.onend = () => { if (ttsPlaying && !ttsPaused) speakBlock(curBlock + 1); };
    synth.speak(u);
  }
  function startTTS() {
    if (!synth) { els.wpmMeasured.textContent = "no speech support"; return; }
    if (!active) setActive(true);
    if (!blocks.length) return;
    synth.cancel();
    ttsPlaying = true; ttsPaused = false; updateTTSUI();
    speakBlock(lines[index] ? lines[index].blockIndex : 0);
  }
  function pauseTTS() {
    if (!ttsPlaying) return;
    if (ttsPaused) { synth.resume(); ttsPaused = false; } else { synth.pause(); ttsPaused = true; }
    updateTTSUI();
  }
  function stopTTS() { ttsPlaying = false; ttsPaused = false; if (synth) synth.cancel(); updateTTSUI(); }
  function updateTTSUI() {
    els.play.disabled = ttsPlaying && !ttsPaused;
    els.pause.disabled = !ttsPlaying;
    els.pause.textContent = ttsPaused ? "▶" : "⏸";
    els.stop.disabled = !ttsPlaying;
  }

  // ---- interaction -------------------------------------------------------
  const PREV = new Set(["ArrowUp", "k", "K"]), NEXT = new Set(["ArrowDown", "j", "J", " ", "Spacebar"]);
  const isTyping = () => { const el = document.activeElement; if (!el) return false; if (el.isContentEditable) return true; const t = (el.tagName || "").toLowerCase(); return t === "input" || t === "textarea" || t === "select"; };
  function onKey(e) {
    if (!active || e.ctrlKey || e.metaKey || e.altKey || isTyping()) return;
    const k = e.key, nav = PREV.has(k) || NEXT.has(k) || ["PageUp", "PageDown", "Home", "End"].includes(k);
    if (nav && ttsPlaying) stopTTS(); // manual always wins
    if (PREV.has(k)) { e.preventDefault(); setIndex(index - 1); }
    else if (NEXT.has(k)) { e.preventDefault(); setIndex(index + 1); }
    else if (k === "PageUp") { e.preventDefault(); setIndex(index - 10); }
    else if (k === "PageDown") { e.preventDefault(); setIndex(index + 10); }
    else if (k === "Home") { e.preventDefault(); setIndex(0); }
    else if (k === "End") { e.preventDefault(); setIndex(lines.length - 1); }
    else if (k === "Escape") { stopTTS(); setActive(false); }
  }
  function onClick(e) {
    if (!active) return;
    if ((e.composedPath ? e.composedPath() : []).includes(host)) return;
    const y = toDocY(e.clientY);
    let best = -1, bestD = Infinity;
    for (let i = 0; i < lines.length; i++) { const c = (lines[i].top + lines[i].bottom) / 2; const d = Math.abs(c - y); if (d < bestD) { bestD = d; best = i; } }
    if (best >= 0 && bestD < 60) { if (ttsPlaying) stopTTS(); setIndex(best, { center: false }); }
  }
  let rafPending = false;
  function onScroll() { if (rafPending) return; rafPending = true; requestAnimationFrame(() => { rafPending = false; positionOverlay(); }); }
  let resizeT = null;
  function onResize() { clearTimeout(resizeT); resizeT = setTimeout(() => { computeLines(); positionOverlay(); }, 150); }

  let listening = false; // guards against double-binding window listeners
  function setActive(on) {
    active = !!on; prefs.active = active; savePrefs();
    powerEl.checked = active; badge.classList.toggle("on", active);
    if (active) {
      computeLines();
      if (!lines.length) return;
      wpmState.lastBlock = null;
      setIndex(index, { center: true });
      if (!listening) { // only bind once — re-activating/reloading must not stack handlers
        listening = true;
        window.addEventListener("scroll", onScroll, { passive: true, capture: true });
        window.addEventListener("keydown", onKey, true);
        window.addEventListener("click", onClick, true);
        window.addEventListener("resize", onResize);
      }
    } else {
      listening = false;
      stopTTS();
      spot.style.display = "none"; band.style.display = "none";
      window.removeEventListener("scroll", onScroll, { capture: true });
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("click", onClick, true);
      window.removeEventListener("resize", onResize);
    }
  }

  // ---- settings wiring ---------------------------------------------------
  function syncWpmUI() { els.wpm.value = prefs.wpm; els.wpmV.textContent = prefs.wpm; }
  function applyPrefsToUI() {
    layer.style.setProperty("--dim", prefs.dim); layer.style.setProperty("--hl", prefs.highlight);
    els.dim.value = prefs.dim; els.dimV.textContent = prefs.dim;
    els.hl.value = prefs.highlight; els.hlV.textContent = prefs.highlight;
    els.win.value = prefs.windowLines; els.winV.textContent = prefs.windowLines;
    els.pitch.value = prefs.pitch; els.pitchV.textContent = prefs.pitch;
    els.wpmAuto.checked = prefs.wpmAuto; els.wpm.disabled = prefs.wpmAuto;
    syncWpmUI();
    powerEl.checked = active; badge.classList.toggle("on", active);
    layer.classList.toggle("reduced", reduceMotion());
  }
  function openPanel(open) { panel.classList.toggle("open", open ?? !panel.classList.contains("open")); }

  badge.addEventListener("click", () => openPanel());
  $(".pclose").addEventListener("click", () => openPanel(false));
  powerEl.addEventListener("change", () => setActive(powerEl.checked));
  els.dim.addEventListener("input", () => { prefs.dim = +els.dim.value; els.dimV.textContent = prefs.dim; layer.style.setProperty("--dim", prefs.dim); savePrefs(); });
  els.hl.addEventListener("input", () => { prefs.highlight = +els.hl.value; els.hlV.textContent = prefs.highlight; layer.style.setProperty("--hl", prefs.highlight); savePrefs(); });
  els.win.addEventListener("input", () => { prefs.windowLines = +els.win.value; els.winV.textContent = prefs.windowLines; savePrefs(); positionOverlay(); });
  els.voice.addEventListener("change", () => { prefs.voiceURI = els.voice.value; savePrefs(); });
  els.pitch.addEventListener("input", () => { prefs.pitch = +els.pitch.value; els.pitchV.textContent = prefs.pitch; savePrefs(); });
  els.wpm.addEventListener("input", () => { prefs.wpm = +els.wpm.value; els.wpmV.textContent = prefs.wpm; savePrefs(); });
  els.wpmAuto.addEventListener("change", () => { prefs.wpmAuto = els.wpmAuto.checked; els.wpm.disabled = prefs.wpmAuto; if (prefs.wpmAuto && wpmState.measured) { prefs.wpm = wpmState.measured; syncWpmUI(); } savePrefs(); });
  els.play.addEventListener("click", startTTS);
  els.pause.addEventListener("click", pauseTTS);
  els.stop.addEventListener("click", stopTTS);
  $(".replay-tut").addEventListener("click", () => { openPanel(true); runTutorial(); });

  if (synth) { populateVoices(); synth.onvoiceschanged = populateVoices; }

  // ---- interactive first-run tutorial ------------------------------------
  const tut = $(".tut"), tutRing = $(".tut-ring");
  const tutSteps = [
    { sel: ".badge", title: "This is Lexline", body: "Click this badge any time to open or close these settings." },
    { sel: '[data-tut="window"]', title: "The reading window", body: "Turn it on to spotlight one line at a time and calmly dim the rest. Move with the arrow keys, or click a line." },
    { sel: '[data-tut="tts"]', title: "Read aloud", body: "Press Play and the page is read to you — the reading window follows the voice automatically." },
    { sel: '[data-tut="wpm"]', title: "Your natural pace", body: "Lexline learns how fast you read and reads aloud at that speed. You can override it anytime." },
  ];
  let tutIndex = 0;
  function positionTut(sel) {
    const el = shadow.querySelector(sel); if (!el) { tut.style.display = "none"; tutRing.style.display = "none"; return; }
    const r = el.getBoundingClientRect();
    tutRing.style.display = "block";
    tutRing.style.left = (r.left - 6) + "px"; tutRing.style.top = (r.top - 6) + "px";
    tutRing.style.width = (r.width + 12) + "px"; tutRing.style.height = (r.height + 12) + "px";
    tut.style.display = "block";
    const tw = 250, th = tut.offsetHeight || 150;
    let left = Math.min(Math.max(10, r.left), window.innerWidth - tw - 10);
    let top = r.top - th - 14; if (top < 10) top = Math.min(window.innerHeight - th - 10, r.bottom + 14);
    tut.style.left = left + "px"; tut.style.top = top + "px";
  }
  function showTutStep() {
    const s = tutSteps[tutIndex];
    $(".tut-title").textContent = s.title; $(".tut-body").textContent = s.body;
    $(".prog").textContent = `${tutIndex + 1} / ${tutSteps.length}`;
    $(".next").textContent = tutIndex === tutSteps.length - 1 ? "Done" : "Next";
    positionTut(s.sel);
  }
  function endTutorial() { tut.style.display = "none"; tutRing.style.display = "none"; prefs.tutorialSeen = true; savePrefs(); }
  function runTutorial() { tutIndex = 0; openPanel(true); showTutStep(); }
  $(".next").addEventListener("click", () => { if (tutIndex >= tutSteps.length - 1) endTutorial(); else { tutIndex++; showTutStep(); } });
  $(".skip").addEventListener("click", endTutorial);

  // ---- word help: highlight a word → see (and hear) what it means ---------
  // Works whether or not the reading window is on. Only a single highlighted
  // word triggers it. Privacy: just that one word is sent to the free
  // dictionary (dictionaryapi.dev) — never the surrounding text.
  const defpop = $(".defpop"), dWord = $(".dword"), dPhon = $(".dphon"), dBody = $(".dbody");
  const defCache = new Map();
  let defToken = 0, defShown = null; // defShown: { word, spoken }

  // "Reading," / “dog's” / (cats) → "reading" / "dog" / "cats"; "" if not one word.
  function cleanWord(raw) {
    let s = String(raw || "").trim().replace(/[’‘]/g, "'");
    s = s.replace(/^[^\p{L}]+|[^\p{L}]+$/gu, "").replace(/'s$/i, "");
    if (!s || s.length > 40 || !/^[\p{L}][\p{L}'-]*$/u.test(s)) return "";
    return s;
  }

  // dictionaryapi.dev response → { phonetic, senses: [{ pos, def, example }] } (≤3 senses).
  function parseDefinitions(data) {
    if (!Array.isArray(data)) return null;
    const senses = [], seen = new Set();
    let phonetic = "";
    for (const entry of data) {
      phonetic = phonetic || entry.phonetic || (entry.phonetics || []).find((p) => p.text)?.text || "";
      for (const m of entry.meanings || []) {
        const d = (m.definitions || [])[0];
        if (!d?.definition || seen.has(m.partOfSpeech)) continue;
        seen.add(m.partOfSpeech);
        senses.push({ pos: m.partOfSpeech || "", def: d.definition, example: d.example || "" });
        if (senses.length >= 3) return { phonetic, senses };
      }
    }
    return senses.length ? { phonetic, senses } : null;
  }

  async function lookupWord(word) {
    const key = word.toLowerCase();
    if (defCache.has(key)) return defCache.get(key);
    const url = "https://api.dictionaryapi.dev/api/v2/entries/en/" + encodeURIComponent(key);
    // Desktop app: fetch via the main process; browser: plain fetch (the API allows CORS).
    const text = window.lexDesktop?.fetchUrl ? await window.lexDesktop.fetchUrl(url) : await (await fetch(url)).text();
    let result = null;
    try { result = parseDefinitions(JSON.parse(text)); } catch {}
    defCache.set(key, result);
    return result;
  }

  function placeDefpop(rect) {
    const w = defpop.offsetWidth || 320, h = defpop.offsetHeight || 160, m = 12;
    let x = Math.min(Math.max(m, rect.left), innerWidth - w - m);
    let y = rect.bottom + 10;
    if (y + h > innerHeight - m) y = Math.max(m, rect.top - h - 10); // no room below → show above
    defpop.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
  }

  function hideDef() { defToken++; defShown = null; defpop.classList.remove("open"); }

  function senseEl(s) {
    const p = document.createElement("p"); p.className = "dsense";
    if (s.pos) { const tag = document.createElement("span"); tag.className = "dpos"; tag.textContent = s.pos; p.appendChild(tag); }
    p.appendChild(document.createTextNode(s.def));
    if (s.example) { const ex = document.createElement("div"); ex.className = "dex"; ex.textContent = `“${s.example}”`; p.appendChild(ex); }
    return p;
  }
  function setDefMsg(msg) { dBody.textContent = ""; const p = document.createElement("p"); p.className = "dmsg dsense"; p.textContent = msg; dBody.appendChild(p); }

  async function showDef(word, rect) {
    const token = ++defToken;
    dWord.textContent = word; dPhon.textContent = "";
    setDefMsg("Looking it up…");
    defShown = { word, spoken: word };
    defpop.classList.add("open"); placeDefpop(rect);
    let res;
    try { res = await lookupWord(word); }
    catch { if (token === defToken) { setDefMsg("Couldn't reach the dictionary — check your internet connection."); placeDefpop(rect); } return; }
    if (token !== defToken) return; // a newer word was highlighted meanwhile
    if (!res) { setDefMsg("No meaning found for this word."); placeDefpop(rect); return; }
    dPhon.textContent = res.phonetic;
    dBody.textContent = "";
    res.senses.forEach((s) => dBody.appendChild(senseEl(s)));
    defShown.spoken = `${word}. ` + res.senses.map((s) => `${s.pos ? s.pos + ": " : ""}${s.def}`).join(" ... ");
    placeDefpop(rect);
  }

  function speakDef() {
    if (!synth || !defShown) return;
    if (ttsPlaying) stopTTS(); else synth.cancel();
    const u = new SpeechSynthesisUtterance(defShown.spoken);
    const v = voiceFor(); if (v) u.voice = v;
    u.rate = Math.min(1, rateFromWpm(prefs.wpm)); u.pitch = Number(prefs.pitch) || 1;
    synth.speak(u);
  }

  const inLexline = (e) => (e.composedPath ? e.composedPath() : []).includes(host);
  function onSelectEnd(e) {
    if (!host.isConnected || !prefs.defineOnSelect || inLexline(e)) return;
    setTimeout(() => { // let the browser finish updating the selection
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || !sel.rangeCount || isTyping()) return;
      const word = cleanWord(sel.toString());
      if (!word) return;
      const rect = sel.getRangeAt(0).getBoundingClientRect();
      if (!rect.width && !rect.height) return;
      if (defShown && defShown.word === word && defpop.classList.contains("open")) return;
      showDef(word, rect);
    }, 0);
  }
  document.addEventListener("mouseup", onSelectEnd, true);
  document.addEventListener("mousedown", (e) => { if (defpop.classList.contains("open") && !inLexline(e)) hideDef(); }, true);
  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && defpop.classList.contains("open")) { e.stopImmediatePropagation(); hideDef(); }
  }, true);
  window.addEventListener("scroll", (e) => { if (defpop.classList.contains("open") && !inLexline(e)) hideDef(); }, { passive: true, capture: true });
  $(".dclose").addEventListener("click", hideDef);
  $(".dsay").addEventListener("click", speakDef);
  els.define.addEventListener("change", () => { prefs.defineOnSelect = els.define.checked; savePrefs(); if (!prefs.defineOnSelect) hideDef(); });

  // ---- boot --------------------------------------------------------------
  applyPrefsToUI();
  els.define.checked = prefs.defineOnSelect;
  openPanel(true);
  if (prefs.active) setActive(true);
  if (!prefs.tutorialSeen) setTimeout(runTutorial, 300);

  // Re-scan the page after its content changes (e.g. a desktop reader loads a
  // new PDF/article into the same window). Avoids re-adding event listeners.
  // Settings changed elsewhere (desktop Settings window): pick up speed, voice, dim.
  function reloadPrefs() {
    Object.assign(prefs, loadPrefs());
    applyPrefsToUI(); els.define.checked = prefs.defineOnSelect;
    if (voiceFor()) els.voice.value = prefs.voiceURI;
    positionOverlay();
  }

  function recompute() { if (active) { computeLines(); setIndex(Math.min(index, Math.max(0, lines.length - 1)), { center: false }); } }

  window.__lexline = {
    badgeClick: () => openPanel(),
    setActive, startTTS, stopTTS, runTutorial, recompute, reloadPrefs,
    _define: { cleanWord, parseDefinitions, hideDef },
    _state: () => ({ active, lines: lines.length, blocks: blocks.length, index, playing: ttsPlaying, measured: wpmState.measured, wpm: prefs.wpm }),
    destroy() { setActive(false); if (synth) synth.onvoiceschanged = null; host.remove(); delete window.__lexline; },
  };
})();
