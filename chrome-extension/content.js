/**
 * content.js - Persistent floating NIKS Companion injected into every page (all_urls).
 * Uses a closed Shadow DOM so host-page CSS cannot leak in or break the HUD.
 * Survives page navigation and SPA route changes by syncing from the Service Worker.
 */
(function initNiksContentScript() {
  if (globalThis.__NIKS_CONTENT_MOUNTED__) return;
  globalThis.__NIKS_CONTENT_MOUNTED__ = true;

  const POS_KEY = "niks_orb_pos_v1";
  const HIDE_KEY = "niks_hidden_hosts_v1";
  const HOST_ORIGIN = location.hostname;

  let port = null;
  let currentState = {
    captureState: "idle",
    last_seq: 0,
    transcripts: [],
    partialTranscript: "",
    answer: { status: "idle", text: "" },
  };
  let isExpanded = false;
  let isHiddenOnSite = false;
  let pipWindow = null;
  let bubbleHud = null;
  let pipHud = null;
  let badgeDismissedForResponseId = null;

  // Root host element in closed Shadow DOM
  const host = document.createElement("div");
  host.id = "niks-floating-host";
  host.style.cssText = "position:fixed;inset:0;pointer-events:none;z-index:2147483647;";
  const shadow = host.attachShadow({ mode: "closed" });

  const style = document.createElement("style");
  style.textContent = `
    ${globalThis.NiksSharedHUD.HUD_CSS}
    .niks-bot {
      position:fixed;
      pointer-events:auto;
      --c:var(--mute);
      --panel:#FFFFFF;
      --text:#14183A;
      --mute:#5E6488;
      --you:#6554E8;
      --s1:#B85F00;
      --s2:#0B8A74;
      --ok:#0B8A74;
      touch-action:none;
      font-family:"Instrument Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    }
    @media (prefers-color-scheme:dark) {
      .niks-bot {
        --panel:#12162B;
        --text:#ECEEFF;
        --mute:#8F95B8;
        --you:#9A8CFF;
        --s1:#FFB86B;
        --s2:#5CD6C0;
        --ok:#5CE1B9;
      }
    }
    .niks-orb {
      width:64px;
      height:64px;
      border-radius:50%;
      border:1px solid color-mix(in srgb, var(--text) 14%, transparent);
      display:grid;
      place-items:center;
      position:relative;
      cursor:grab;
      background:color-mix(in srgb, var(--panel) 84%, transparent);
      -webkit-backdrop-filter:blur(24px) saturate(1.5);
      backdrop-filter:blur(24px) saturate(1.5);
      box-shadow:0 18px 40px -12px color-mix(in srgb, var(--c) 70%, transparent);
      transition:transform .2s ease, box-shadow .3s ease;
    }
    .niks-orb:active { cursor:grabbing; transform:scale(.96); }
    .niks-orb::before {
      content:"";
      position:absolute;
      inset:-3px;
      border-radius:50%;
      background:conic-gradient(from 0deg, var(--c), transparent 55%, var(--c));
      animation:niks-orb-spin 3s linear infinite;
      z-index:-1;
      opacity:.9;
    }
    .niks-orb::after {
      content:"";
      position:absolute;
      inset:0;
      border-radius:50%;
      background:var(--panel);
      z-index:-1;
    }
    @keyframes niks-orb-spin { to { transform:rotate(360deg); } }

    .niks-orb-bars {
      display:flex;
      align-items:center;
      gap:3px;
      height:24px;
    }
    .niks-orb-bars span {
      width:3px;
      height:6px;
      border-radius:3px;
      background:var(--c);
      transition:background .3s;
    }
    .niks-orb.live .niks-orb-bars span:nth-child(1) { animation:niks-orb-eq 1.05s ease-in-out infinite 0s; }
    .niks-orb.live .niks-orb-bars span:nth-child(2) { animation:niks-orb-eq 1.05s ease-in-out infinite .18s; }
    .niks-orb.live .niks-orb-bars span:nth-child(3) { animation:niks-orb-eq 1.05s ease-in-out infinite .34s; }
    .niks-orb.live .niks-orb-bars span:nth-child(4) { animation:niks-orb-eq 1.05s ease-in-out infinite .22s; }
    .niks-orb.live .niks-orb-bars span:nth-child(5) { animation:niks-orb-eq 1.05s ease-in-out infinite .40s; }
    @keyframes niks-orb-eq {
      0%, 100% { height:6px; }
      50% { height:20px; }
    }

    .niks-badge {
      position:absolute;
      right:76px;
      top:14px;
      white-space:nowrap;
      padding:7px 12px;
      border-radius:999px;
      font-weight:600;
      font-size:13px;
      color:var(--text);
      background:color-mix(in srgb, var(--panel) 84%, transparent);
      -webkit-backdrop-filter:blur(24px) saturate(1.5);
      backdrop-filter:blur(24px) saturate(1.5);
      border:1px solid color-mix(in srgb, var(--text) 14%, transparent);
      box-shadow:0 12px 30px -10px rgba(0,0,0,.35);
      opacity:0;
      transform:translateX(12px);
      transition:opacity .3s ease, transform .3s ease;
      pointer-events:none;
    }
    .niks-badge.on {
      opacity:1;
      transform:none;
      pointer-events:auto;
      cursor:pointer;
    }

    .niks-hide { display:none !important; }
    @media (prefers-reduced-motion:reduce) {
      .niks-orb::before, .niks-orb-bars span { animation:none !important; }
      .niks-orb, .niks-badge { transition:none !important; }
    }
  `;
  shadow.appendChild(style);

  const bot = document.createElement("div");
  bot.className = "niks-bot";
  bot.style.left = `${Math.max(16, window.innerWidth - 88)}px`;
  bot.style.top = `${Math.max(16, window.innerHeight - 96)}px`;
  shadow.appendChild(bot);

  const badge = document.createElement("button");
  badge.className = "niks-badge";
  badge.type = "button";
  badge.textContent = "Answer ready";
  bot.appendChild(badge);

  const orb = document.createElement("button");
  orb.className = "niks-orb";
  orb.type = "button";
  orb.setAttribute("aria-label", "Open NIKS Companion");
  orb.innerHTML = '<div class="niks-orb-bars"><span></span><span></span><span></span><span></span><span></span></div>';
  bot.appendChild(orb);

  const panelWrap = document.createElement("div");
  panelWrap.className = "niks-hide";
  bot.appendChild(panelWrap);

  bubbleHud = globalThis.NiksSharedHUD.mount(panelWrap, {
    surface: "bubble",
    onPauseResume: () => {
      const action = currentState.captureState === "paused" ? "RESUME_CAPTURE" : "PAUSE_CAPTURE";
      chrome.runtime.sendMessage({ type: action }).catch(() => {});
    },
    onStop: () => chrome.runtime.sendMessage({ type: "STOP_CAPTURE" }).catch(() => {}),
    onPopOut: openPiP,
    onHideSite: hideOnThisSite,
    onClose: () => setExpanded(false),
  });

  function mountHost() {
    if (!document.documentElement.contains(host)) {
      document.documentElement.appendChild(host);
    }
  }
  mountHost();

  function clampPosition(left, top) {
    const w = bot.offsetWidth || 64;
    const h = bot.offsetHeight || 64;
    return {
      left: Math.max(8, Math.min(window.innerWidth - w - 8, left)),
      top: Math.max(8, Math.min(window.innerHeight - h - 8, top)),
    };
  }

  function applyPosition(left, top) {
    const clamped = clampPosition(left, top);
    bot.style.left = `${clamped.left}px`;
    bot.style.top = `${clamped.top}px`;
  }

  // Restore saved position & per-site hide state
  chrome.storage.local.get([POS_KEY, HIDE_KEY], (res) => {
    if (res[POS_KEY]) {
      applyPosition(res[POS_KEY].left, res[POS_KEY].top);
    }
    const hiddenHosts = res[HIDE_KEY] || {};
    if (hiddenHosts[HOST_ORIGIN]) {
      isHiddenOnSite = true;
      updateVisibility();
    }
  });

  // Draggable orb & panel header
  function attachDrag(handle, onClick) {
    let dragging = false;
    let moved = false;
    let startX = 0;
    let startY = 0;
    let origLeft = 0;
    let origTop = 0;

    handle.addEventListener("pointerdown", (e) => {
      if (e.target.closest("button[data-action]")) return;
      dragging = true;
      moved = false;
      startX = e.clientX;
      startY = e.clientY;
      origLeft = parseFloat(bot.style.left) || 0;
      origTop = parseFloat(bot.style.top) || 0;
      handle.setPointerCapture(e.pointerId);
    });

    handle.addEventListener("pointermove", (e) => {
      if (!dragging) return;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      if (Math.abs(dx) + Math.abs(dy) > 4) moved = true;
      applyPosition(origLeft + dx, origTop + dy);
    });

    handle.addEventListener("pointerup", () => {
      if (!dragging) return;
      dragging = false;
      if (moved) {
        chrome.storage.local.set({
          [POS_KEY]: {
            left: parseFloat(bot.style.left) || 0,
            top: parseFloat(bot.style.top) || 0,
          },
        });
      } else if (onClick) {
        onClick();
      }
    });
  }

  attachDrag(orb, () => setExpanded(true));
  const dragHandle = panelWrap.querySelector('[data-role="drag-handle"]');
  if (dragHandle) attachDrag(dragHandle);

  badge.addEventListener("click", () => {
    badgeDismissedForResponseId = currentState.answer?.response_id || "__done__";
    setExpanded(true);
  });

  window.addEventListener("resize", () => {
    applyPosition(parseFloat(bot.style.left) || 0, parseFloat(bot.style.top) || 0);
  });

  function setExpanded(next) {
    const rightEdge = (parseFloat(bot.style.left) || 0) + (bot.offsetWidth || 64);
    const bottomEdge = (parseFloat(bot.style.top) || 0) + (bot.offsetHeight || 64);
    isExpanded = next;
    orb.classList.toggle("niks-hide", isExpanded);
    panelWrap.classList.toggle("niks-hide", !isExpanded);
    if (isExpanded) {
      badge.classList.remove("on");
      badgeDismissedForResponseId = currentState.answer?.response_id || "__done__";
    }
    const newW = bot.offsetWidth || (isExpanded ? 360 : 64);
    const newH = bot.offsetHeight || (isExpanded ? 360 : 64);
    applyPosition(rightEdge - newW, bottomEdge - newH);
  }

  function hideOnThisSite() {
    isHiddenOnSite = true;
    chrome.storage.local.get([HIDE_KEY], (res) => {
      const map = res[HIDE_KEY] || {};
      map[HOST_ORIGIN] = true;
      chrome.storage.local.set({ [HIDE_KEY]: map });
    });
    updateVisibility();
  }

  function updateVisibility() {
    const isFullscreen = Boolean(document.fullscreenElement);
    host.style.display = isHiddenOnSite || isFullscreen ? "none" : "block";
  }

  document.addEventListener("fullscreenchange", updateVisibility);

  // Document Picture-in-Picture (always-on-top) with Side Panel fallback
  async function openPiP() {
    if (!("documentPictureInPicture" in window)) {
      chrome.runtime.sendMessage({ type: "OPEN_SIDEPANEL" }).catch(() => {});
      return;
    }
    try {
      pipWindow = await window.documentPictureInPicture.requestWindow({
        width: 390,
        height: 460,
      });
      const pipStyle = pipWindow.document.createElement("style");
      pipStyle.textContent = `
        html, body { margin:0; padding:0; width:100%; height:100%; background:#090B18; overflow:hidden; }
        ${globalThis.NiksSharedHUD.HUD_CSS}
      `;
      pipWindow.document.head.appendChild(pipStyle);

      const container = pipWindow.document.createElement("div");
      container.style.cssText = "width:100%;height:100%;";
      pipWindow.document.body.appendChild(container);

      pipHud = globalThis.NiksSharedHUD.mount(container, {
        surface: "pip",
        onPauseResume: () => {
          const action = currentState.captureState === "paused" ? "RESUME_CAPTURE" : "PAUSE_CAPTURE";
          chrome.runtime.sendMessage({ type: action }).catch(() => {});
        },
        onStop: () => chrome.runtime.sendMessage({ type: "STOP_CAPTURE" }).catch(() => {}),
      });
      pipHud.render(currentState);

      pipWindow.addEventListener("pagehide", () => {
        if (pipHud) pipHud.destroy();
        pipHud = null;
        pipWindow = null;
      });
    } catch (_) {
      chrome.runtime.sendMessage({ type: "OPEN_SIDEPANEL" }).catch(() => {});
    }
  }

  function renderAll(state) {
    currentState = state || currentState;
    const st = currentState.captureState || "idle";
    const isLive = st === "live" || st === "capturing";
    const ansStatus = currentState.answer?.status || "idle";
    const respId = currentState.answer?.response_id || "__done__";

    // Orb accent color & animation driven by real state
    let orbColor = "var(--mute)";
    if (ansStatus === "completed") orbColor = "var(--ok)";
    else if (currentState.partialSpeaker) {
      const sp = String(currentState.partialSpeaker).toLowerCase();
      orbColor = sp === "you" || sp === "mic" ? "var(--you)" : sp.includes("2") ? "var(--s2)" : "var(--s1)";
    } else if (isLive) {
      orbColor = "var(--you)";
    }
    bot.style.setProperty("--c", orbColor);
    orb.classList.toggle("live", isLive);

    // Show "Answer ready" badge on orb when a new answer completes while minimized
    const showBadge = !isExpanded && ansStatus === "completed" && badgeDismissedForResponseId !== respId;
    badge.classList.toggle("on", showBadge);

    if (bubbleHud) bubbleHud.render(currentState);
    if (pipHud) pipHud.render(currentState);
  }

  // Connect to Service Worker state hub with automatic reconnect + last_seq replay
  function connectHub() {
    try {
      port = chrome.runtime.connect({ name: "niks-hud" });
      port.postMessage({ type: "NIKS_SYNC", last_seq: currentState.last_seq || 0 });
      port.onMessage.addListener((msg) => {
        if (msg?.type === "NIKS_STATE" && msg.state) {
          renderAll(msg.state);
        }
      });
      port.onDisconnect.addListener(() => {
        port = null;
        setTimeout(connectHub, 1000);
      });
    } catch (_) {
      setTimeout(connectHub, 1500);
    }
  }
  connectHub();

  // Re-ensure host stays mounted across SPA DOM replacements
  const observer = new MutationObserver(() => {
    if (!document.documentElement.contains(host)) mountHost();
  });
  observer.observe(document.documentElement, { childList: true });
})();
