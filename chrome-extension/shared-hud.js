/**
 * shared-hud.js - Shared NIKS Floating Companion HUD component.
 * Used across all 3 extension surfaces:
 *   1. Content-script closed Shadow DOM floating bubble/panel
 *   2. Document Picture-in-Picture (always-on-top)
 *   3. chrome.sidePanel
 *
 * Pure DOM/CSS (zero external dependencies) so it works inside any CSP/ShadowRoot/PiP window.
 */
(function initSharedHud(global) {
  "use strict";

  const HUD_CSS = `
    :host, .niks-hud-root {
      --bg:#E9EAF6;
      --w1:#C9C2FF;
      --w2:#B6F0E2;
      --panel:#FFFFFF;
      --panel2:#F0F1FA;
      --line:#DADDF0;
      --text:#14183A;
      --mute:#5E6488;
      --you:#6554E8;
      --s1:#B85F00;
      --s2:#0B8A74;
      --ok:#0B8A74;
      --err:#E5484D;
      --c:var(--mute);
      color-scheme:light;
      font-family:"Instrument Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      font-size:14px;
      line-height:1.5;
      color:var(--text);
      box-sizing:border-box;
    }
    @media (prefers-color-scheme:dark) {
      :host, .niks-hud-root {
        --bg:#090B18;
        --w1:#3B2FA8;
        --w2:#0D6E65;
        --panel:#12162B;
        --panel2:#1A1F3B;
        --line:#262C50;
        --text:#ECEEFF;
        --mute:#8F95B8;
        --you:#9A8CFF;
        --s1:#FFB86B;
        --s2:#5CD6C0;
        --ok:#5CE1B9;
        color-scheme:dark;
      }
    }
    .niks-hud-root *, .niks-hud-root *::before, .niks-hud-root *::after {
      box-sizing:border-box;
      margin:0;
    }
    .niks-hud-root button {
      font:inherit;
      color:inherit;
      border:0;
      background:none;
      cursor:pointer;
    }
    .niks-hud-root button:focus-visible {
      outline:2px solid var(--you);
      outline-offset:2px;
    }

    .niks-glass {
      background:color-mix(in srgb, var(--panel) 84%, transparent);
      -webkit-backdrop-filter:blur(24px) saturate(1.5);
      backdrop-filter:blur(24px) saturate(1.5);
      border:1px solid color-mix(in srgb, var(--text) 14%, transparent);
    }

    .niks-panel {
      width:min(360px, calc(100vw - 24px));
      border-radius:22px;
      overflow:hidden;
      box-shadow:0 30px 70px -20px rgba(0,0,0,.45);
      display:flex;
      flex-direction:column;
      color:var(--text);
    }
    .niks-panel.niks-surface-pip {
      width:100%;
      height:100%;
      border-radius:12px;
      outline:1px solid color-mix(in srgb, var(--you) 55%, transparent);
      box-shadow:none;
    }
    .niks-panel.niks-surface-sidepanel {
      width:100%;
      height:100vh;
      border-radius:0;
      border:none;
      box-shadow:none;
    }

    .niks-pbar {
      display:none;
      align-items:center;
      gap:8px;
      padding:6px 12px;
      background:var(--panel2);
      font-size:12px;
      color:var(--mute);
      border-bottom:1px solid var(--line);
    }
    .niks-surface-pip .niks-pbar {
      display:flex;
    }

    .niks-hd {
      display:flex;
      align-items:center;
      gap:9px;
      padding:12px 14px;
      cursor:grab;
      user-select:none;
    }
    .niks-surface-pip .niks-hd,
    .niks-surface-sidepanel .niks-hd {
      cursor:default;
    }
    .niks-hd b {
      font:800 15px "Bricolage Grotesque", "Instrument Sans", system-ui, sans-serif;
      letter-spacing:-0.01em;
    }
    .niks-sp { flex:1; }
    .niks-t {
      font-variant-numeric:tabular-nums;
      color:var(--mute);
      font-size:12px;
    }

    .niks-bars {
      display:flex;
      align-items:center;
      gap:3px;
      height:20px;
    }
    .niks-bars span {
      width:3px;
      height:6px;
      border-radius:3px;
      background:var(--c);
      transition:background .3s, height .18s ease;
    }
    .niks-bars.live span:nth-child(1) { animation:niks-eq 1.1s ease-in-out infinite 0s; }
    .niks-bars.live span:nth-child(2) { animation:niks-eq 1.1s ease-in-out infinite .18s; }
    .niks-bars.live span:nth-child(3) { animation:niks-eq 1.1s ease-in-out infinite .36s; }
    .niks-bars.live span:nth-child(4) { animation:niks-eq 1.1s ease-in-out infinite .22s; }
    .niks-bars.live span:nth-child(5) { animation:niks-eq 1.1s ease-in-out infinite .42s; }
    @keyframes niks-eq {
      0%, 100% { height:6px; }
      50% { height:18px; }
    }

    .niks-ib {
      width:28px;
      height:28px;
      border-radius:9px;
      display:grid;
      place-items:center;
      color:var(--mute);
      transition:background .2s, color .2s;
    }
    .niks-ib:hover {
      background:var(--panel2);
      color:var(--text);
    }
    .niks-ib.danger:hover {
      background:color-mix(in srgb, var(--err) 14%, transparent);
      color:var(--err);
    }
    .niks-ib.active {
      color:var(--you);
    }

    .niks-caps {
      padding:0 14px;
      height:128px;
      display:flex;
      flex-direction:column;
      justify-content:flex-end;
      gap:8px;
      overflow-y:auto;
      -webkit-mask-image:linear-gradient(transparent, #000 32%);
      mask-image:linear-gradient(transparent, #000 32%);
    }
    .niks-surface-sidepanel .niks-caps {
      flex:1;
      height:auto;
      min-height:160px;
      -webkit-mask-image:none;
      mask-image:none;
    }
    .niks-cap {
      animation:niks-rise .25s ease;
    }
    @keyframes niks-rise {
      from { opacity:0; transform:translateY(6px); }
    }
    .niks-cap em {
      font-style:normal;
      font-weight:600;
      font-size:12px;
      display:block;
      margin-bottom:1px;
    }
    .niks-cap em.you { color:var(--you); }
    .niks-cap em.s1 { color:var(--s1); }
    .niks-cap em.s2 { color:var(--s2); }
    .niks-cap p {
      color:var(--text);
      font-size:13px;
      line-height:1.45;
      word-break:break-word;
    }
    .niks-cap.partial p {
      color:var(--mute);
      font-style:italic;
    }
    .niks-empty-cap {
      color:var(--mute);
      font-size:12px;
      text-align:center;
      padding:18px 8px;
    }

    .niks-ans {
      margin:10px 12px 12px;
      border-radius:16px;
      padding:12px 14px;
      background:color-mix(in srgb, var(--you) 12%, var(--panel2));
      min-height:112px;
      transition:opacity .25s;
    }
    .niks-steps {
      display:flex;
      gap:6px;
      margin-bottom:8px;
    }
    .niks-steps i {
      flex:1;
      height:3px;
      border-radius:3px;
      background:var(--line);
      transition:background .35s;
    }
    .niks-steps i.on {
      background:var(--you);
    }
    .niks-lbl {
      font-size:12px;
      color:var(--mute);
      margin-bottom:4px;
      min-height:18px;
      display:flex;
      align-items:center;
      justify-content:space-between;
      gap:8px;
    }
    .niks-lbl.ok { color:var(--ok); font-weight:600; }
    .niks-lbl.err { color:var(--err); font-weight:600; }
    .niks-txt {
      font-size:13.5px;
      line-height:1.55;
      color:var(--text);
      max-height:150px;
      overflow-y:auto;
      white-space:pre-wrap;
      word-break:break-word;
    }
    .niks-caret {
      display:inline-block;
      width:2px;
      height:1em;
      background:var(--you);
      vertical-align:-2px;
      margin-left:2px;
      animation:niks-blink .7s infinite;
    }
    @keyframes niks-blink { 50% { opacity:0; } }

    .niks-rec {
      display:flex;
      align-items:center;
      gap:6px;
      padding:0 14px 12px;
      font-size:11px;
      color:var(--mute);
    }
    .niks-rec i {
      width:6px;
      height:6px;
      border-radius:50%;
      background:var(--err);
      flex:none;
    }
    .niks-rec i.live {
      animation:niks-blink 1.4s infinite;
    }
    .niks-rec i.paused {
      background:var(--s1);
    }
    .niks-rec i.idle {
      background:var(--mute);
    }

    @media (prefers-reduced-motion:reduce) {
      .niks-hud-root *, .niks-hud-root *::before, .niks-hud-root *::after {
        animation:none !important;
        transition:none !important;
      }
    }
  `;

  function escapeHtml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function formatTimer(startedAt, captureState) {
    if (!startedAt || captureState === "idle" || captureState === "stopped") return "00:00";
    const sec = Math.max(0, Math.floor((Date.now() - startedAt) / 1000));
    const m = String(Math.floor(sec / 60)).padStart(2, "0");
    const s = String(sec % 60).padStart(2, "0");
    return `${m}:${s}`;
  }

  function speakerClass(speaker) {
    const s = String(speaker || "").toLowerCase();
    if (s === "you" || s === "mic") return "you";
    if (s.includes("2")) return "s2";
    return "s1";
  }

  function mount(container, options = {}) {
    const surface = options.surface || "bubble";
    const root = document.createElement("div");
    root.className = "niks-hud-root";

    root.innerHTML = `
      <div class="niks-panel niks-glass niks-surface-${escapeHtml(surface)}" data-role="panel">
        <div class="niks-pbar">NIKS HUD, pinned on top of all windows</div>
        <div class="niks-hd" data-role="drag-handle">
          <div class="niks-bars" data-role="bars"><span></span><span></span><span></span><span></span><span></span></div>
          <b>NIKS</b>
          <span class="niks-t" data-role="clock">00:00</span>
          <span class="niks-sp"></span>
          <button class="niks-ib" data-action="pause" title="Pause / Resume" aria-label="Pause or Resume">
            <svg width="15" height="15" viewBox="0 0 16 16" fill="currentColor"><rect x="3.5" y="3" width="3" height="10" rx="1"/><rect x="9.5" y="3" width="3" height="10" rx="1"/></svg>
          </button>
          <button class="niks-ib danger" data-action="stop" title="Stop capture" aria-label="Stop capture">
            <svg width="15" height="15" viewBox="0 0 16 16" fill="currentColor"><rect x="3.5" y="3.5" width="9" height="9" rx="1.8"/></svg>
          </button>
          ${surface === "bubble" ? `
            <button class="niks-ib" data-action="popout" title="Pop out (always on top)" aria-label="Pop out">
              <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M9 2h5v5M14 2 8 8M12 10v3a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h3"/></svg>
            </button>
            <button class="niks-ib" data-action="hide-site" title="Hide on this site" aria-label="Hide on this site">
              <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M2 2l12 12M6.6 6.6a2 2 0 0 0 2.8 2.8M4 4.3C2.5 5.4 1.5 7 1.5 8c0 1.4 2.7 4.5 6.5 4.5 1.2 0 2.3-.3 3.2-.8M8 3.5c3.8 0 6.5 3.1 6.5 4.5 0 .7-.7 1.9-1.8 2.9"/></svg>
            </button>
            <button class="niks-ib" data-action="close" title="Minimize" aria-label="Minimize">
              <svg width="15" height="15" viewBox="0 0 16 16" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M3 8h10"/></svg>
            </button>
          ` : ""}
        </div>
        <div class="niks-caps" data-role="caps"></div>
        <div class="niks-ans">
          <div class="niks-steps"><i data-step="1"></i><i data-step="2"></i><i data-step="3"></i></div>
          <div class="niks-lbl" data-role="lbl">Listening for questions</div>
          <div class="niks-txt" data-role="txt"></div>
        </div>
        <div class="niks-rec"><i data-role="rec-dot" class="idle"></i><span data-role="rec-text">Ready to capture tab audio.</span></div>
      </div>
    `;

    container.appendChild(root);

    const els = {
      bars: root.querySelector('[data-role="bars"]'),
      clock: root.querySelector('[data-role="clock"]'),
      caps: root.querySelector('[data-role="caps"]'),
      lbl: root.querySelector('[data-role="lbl"]'),
      txt: root.querySelector('[data-role="txt"]'),
      step1: root.querySelector('[data-step="1"]'),
      step2: root.querySelector('[data-step="2"]'),
      step3: root.querySelector('[data-step="3"]'),
      recDot: root.querySelector('[data-role="rec-dot"]'),
      recText: root.querySelector('[data-role="rec-text"]'),
      pauseBtn: root.querySelector('[data-action="pause"]'),
      stopBtn: root.querySelector('[data-action="stop"]'),
      popBtn: root.querySelector('[data-action="popout"]'),
      hideBtn: root.querySelector('[data-action="hide-site"]'),
      closeBtn: root.querySelector('[data-action="close"]'),
    };

    if (els.pauseBtn) els.pauseBtn.addEventListener("click", () => options.onPauseResume && options.onPauseResume());
    if (els.stopBtn) els.stopBtn.addEventListener("click", () => options.onStop && options.onStop());
    if (els.popBtn) els.popBtn.addEventListener("click", () => options.onPopOut && options.onPopOut());
    if (els.hideBtn) els.hideBtn.addEventListener("click", () => options.onHideSite && options.onHideSite());
    if (els.closeBtn) els.closeBtn.addEventListener("click", () => options.onClose && options.onClose());

    let latestState = null;

    function render(state) {
      latestState = state || {};
      const st = latestState.captureState || "idle";
      const isLive = st === "live" || st === "capturing";
      const isPaused = st === "paused";
      const ans = latestState.answer || {};
      const ansStatus = ans.status || "idle";
      const ctxStatus = latestState.contextStatus || "idle";

      // Header bars + color
      let accent = "var(--mute)";
      if (ansStatus === "completed") accent = "var(--ok)";
      else if (latestState.partialSpeaker) {
        const sc = speakerClass(latestState.partialSpeaker);
        accent = sc === "you" ? "var(--you)" : sc === "s2" ? "var(--s2)" : "var(--s1)";
      } else if (isLive) accent = "var(--you)";

      root.style.setProperty("--c", accent);
      els.bars.classList.toggle("live", isLive && !isPaused);
      els.clock.textContent = formatTimer(latestState.captureStartedAt, st);

      // Pause/Resume icon swap
      if (els.pauseBtn) {
        els.pauseBtn.innerHTML = isPaused
          ? '<svg width="15" height="15" viewBox="0 0 16 16" fill="currentColor"><path d="M4.5 3.2v9.6l8-4.8-8-4.8z"/></svg>'
          : '<svg width="15" height="15" viewBox="0 0 16 16" fill="currentColor"><rect x="3.5" y="3" width="3" height="10" rx="1"/><rect x="9.5" y="3" width="3" height="10" rx="1"/></svg>';
        els.pauseBtn.title = isPaused ? "Resume" : "Pause";
        els.pauseBtn.disabled = !isLive && !isPaused;
      }
      if (els.stopBtn) {
        els.stopBtn.disabled = st === "idle" || st === "stopped";
      }

      // Captions (last 5 final + partial)
      const items = (latestState.transcripts || []).slice(-5);
      const htmlParts = items.map((t) => {
        const cls = speakerClass(t.speaker);
        return `<div class="niks-cap"><em class="${cls}">${escapeHtml(t.speaker || "Speaker")}</em><p>${escapeHtml(t.text)}</p></div>`;
      });
      if (latestState.partialTranscript) {
        const pCls = speakerClass(latestState.partialSpeaker);
        htmlParts.push(`<div class="niks-cap partial"><em class="${pCls}">${escapeHtml(latestState.partialSpeaker || "Speaker")}</em><p>${escapeHtml(latestState.partialTranscript)}</p></div>`);
      }
      els.caps.innerHTML = htmlParts.length
        ? htmlParts.join("")
        : '<div class="niks-empty-cap">Captions appear here as the meeting runs.</div>';
      els.caps.scrollTop = els.caps.scrollHeight;

      // Stage bars & label
      const step1On = ctxStatus === "preparing" || ctxStatus === "ready" || ansStatus === "streaming" || ansStatus === "completed";
      const step2On = ctxStatus === "ready" || ansStatus === "streaming" || ansStatus === "completed";
      const step3On = ansStatus === "streaming" || ansStatus === "completed";
      els.step1.classList.toggle("on", step1On);
      els.step2.classList.toggle("on", step2On);
      els.step3.classList.toggle("on", step3On);

      els.lbl.className = "niks-lbl";
      if (latestState.error || ansStatus === "error") {
        els.lbl.classList.add("err");
        els.lbl.textContent = latestState.error || "Answer generation failed";
      } else if (ansStatus === "streaming") {
        els.lbl.textContent = ans.question ? `Answering: ${ans.question}` : "Generating answer...";
      } else if (ansStatus === "completed") {
        els.lbl.classList.add("ok");
        els.lbl.textContent = ans.question ? `Answered: ${ans.question}` : "Answer ready";
      } else if (ctxStatus === "preparing") {
        els.lbl.textContent = "Preparing context...";
      } else if (ctxStatus === "ready") {
        els.lbl.textContent = "Context ready";
      } else if (latestState.confirmedQuestion) {
        els.lbl.textContent = `Question: ${latestState.confirmedQuestion}`;
      } else {
        els.lbl.textContent = isPaused ? "Paused" : "Listening for questions";
      }

      // Answer body
      if (ans.text) {
        els.txt.innerHTML = escapeHtml(ans.text) + (ansStatus === "streaming" ? '<span class="niks-caret"></span>' : "");
      } else {
        els.txt.textContent = "";
      }

      // Recording indicator + consent banner
      els.recDot.className = isLive ? "live" : isPaused ? "paused" : "idle";
      els.recText.textContent = isLive
        ? "Recording this tab. Participants are notified."
        : isPaused
          ? "Recording paused. Audio muted."
          : st === "reconnecting"
            ? "Reconnecting to NIKS..."
            : "Click NIKS extension icon to start tab capture.";
    }

    const timer = setInterval(() => {
      if (latestState && (latestState.captureState === "live" || latestState.captureState === "capturing")) {
        els.clock.textContent = formatTimer(latestState.captureStartedAt, latestState.captureState);
      }
    }, 1000);

    return {
      render,
      destroy() {
        clearInterval(timer);
        root.remove();
      },
    };
  }

  global.NiksSharedHUD = { mount, HUD_CSS };
})(typeof globalThis !== "undefined" ? globalThis : window);
