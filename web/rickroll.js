/**
 * External strict-CSP ES module controller for /_auth/rickroll.
 * Keeps muted autoplay uninterrupted (never calls unMute() without a real
 * user gesture, which causes Chrome to abort/blank the video at ~2s), never
 * hijacks manual pause once playback starts, and unlocks 100% audio on the
 * first trusted click, tap, or keypress.
 */

function hideUnmuteControl(ctx) {
  if (ctx.unmuteBtn) { ctx.unmuteBtn.hidden = true; }
  if (ctx.mutePollTimer) {
    ctx.clearIntervalFn(ctx.mutePollTimer);
    ctx.mutePollTimer = null;
  }
}

function showUnmuteControl(ctx) {
  if (ctx.audioUnlocked || !ctx.unmuteBtn) { return; }
  ctx.unmuteBtn.hidden = false;
  if (ctx.mutePollTimer) { return; }
  ctx.mutePollTimer = ctx.setIntervalFn(() => {
    if (!ctx.player || ctx.audioUnlocked) { hideUnmuteControl(ctx); return; }
    try {
      if (typeof ctx.player.isMuted === "function" && !ctx.player.isMuted()) {
        ctx.audioUnlocked = true;
        hideUnmuteControl(ctx);
      }
    } catch { /* ignore cross-origin teardown */ }
  }, 800);
}

function unlockRickrollAudio(ctx) {
  if (!ctx.player || ctx.audioUnlocked) { return; }
  ctx.audioUnlocked = true;
  ctx.pendingUnlock = false;
  hideUnmuteControl(ctx);
  try {
    ctx.player.unMute?.();
    ctx.player.setVolume?.(100);
    ctx.player.playVideo?.();
  } catch { /* ignore cross-origin teardown */ }
}

function ensureInitialMutedStart(ctx) {
  if (!ctx.player || ctx.audioUnlocked) { return; }
  try {
    const pState = typeof ctx.player.getPlayerState === "function" ? ctx.player.getPlayerState() : -1;
    if (pState === 1) {
      ctx.hasPlayedOnce = true;
      if (typeof ctx.player.isMuted === "function" && !ctx.player.isMuted()) {
        ctx.audioUnlocked = true;
        hideUnmuteControl(ctx);
      } else {
        showUnmuteControl(ctx);
      }
      return;
    }
    if (pState === 3) { showUnmuteControl(ctx); return; }
    if (!ctx.hasPlayedOnce && ctx.autoPlayRetries < 3) {
      ctx.autoPlayRetries += 1;
      ctx.player.mute?.();
      ctx.player.playVideo?.();
    }
    showUnmuteControl(ctx);
  } catch {
    showUnmuteControl(ctx);
  }
}

function handleRickrollStateChange(ctx, evt) {
  if (!ctx.player) { return; }
  const code = evt?.data;
  if (code === 0) {
    try { ctx.player.seekTo?.(0, true); ctx.player.playVideo?.(); } catch { /* ignore */ }
    return;
  }
  if (code === 1) {
    ctx.hasPlayedOnce = true;
    ctx.autoPlayRetries = 0;
    if (typeof ctx.player.isMuted === "function" && !ctx.player.isMuted()) {
      ctx.audioUnlocked = true;
      hideUnmuteControl(ctx);
    } else {
      showUnmuteControl(ctx);
    }
    return;
  }
  if (!ctx.audioUnlocked && !ctx.hasPlayedOnce && (code === -1 || code === 5)) {
    ensureInitialMutedStart(ctx);
  }
}

function handleRickrollError(ctx) {
  hideUnmuteControl(ctx);
  if (ctx.fallbackNote) { ctx.fallbackNote.hidden = false; }
}

function handleRickrollGesture(ctx, evt) {
  if (evt && evt.isTrusted === false) { return; }
  if (ctx.audioUnlocked) { return; }
  if (!ctx.player) {
    ctx.pendingUnlock = true;
    hideUnmuteControl(ctx);
    return;
  }
  unlockRickrollAudio(ctx);
}

function handleRickrollReady(ctx) {
  if (ctx.pendingUnlock) { unlockRickrollAudio(ctx); return; }
  ensureInitialMutedStart(ctx);
}

function mountRickrollPlayer(ctx) {
  if (ctx.player || !ctx.win.YT || typeof ctx.win.YT.Player !== "function") { return; }
  ctx.player = new ctx.win.YT.Player("rickroll-player", {
    events: {
      onReady: () => handleRickrollReady(ctx),
      onStateChange: (evt) => handleRickrollStateChange(ctx, evt),
      onError: () => handleRickrollError(ctx),
    },
  });
}

function loadYouTubeIframeApi(ctx) {
  if (ctx.win.YT && typeof ctx.win.YT.Player === "function") { mountRickrollPlayer(ctx); return; }
  const prevReady = ctx.win.onYouTubeIframeAPIReady;
  ctx.win.onYouTubeIframeAPIReady = function onApiReady() {
    if (typeof prevReady === "function") { prevReady(); }
    mountRickrollPlayer(ctx);
  };
  const apiScript = ctx.doc.createElement("script");
  apiScript.src = "https://www.youtube.com/iframe_api";
  apiScript.async = true;
  (ctx.doc.head || ctx.doc.documentElement).appendChild(apiScript);
}

export function createRickrollController(deps = {}) {
  const doc = deps.document ?? (typeof document !== "undefined" ? document : null);
  const win = deps.window ?? (typeof window !== "undefined" ? window : null);
  if (!doc || !win || !doc.getElementById("rickroll-player")) { return null; }

  const ctx = {
    doc,
    win,
    unmuteBtn: doc.getElementById("rickroll-unmute-btn"),
    fallbackNote: doc.getElementById("rickroll-fallback-note"),
    player: null,
    audioUnlocked: false,
    pendingUnlock: false,
    hasPlayedOnce: false,
    autoPlayRetries: 0,
    mutePollTimer: null,
    setIntervalFn: deps.setInterval || setInterval,
    clearIntervalFn: deps.clearInterval || clearInterval,
  };

  const onUserGesture = (evt) => handleRickrollGesture(ctx, evt);
  if (ctx.unmuteBtn) {
    ctx.unmuteBtn.hidden = false;
    ctx.unmuteBtn.addEventListener("click", onUserGesture);
  }
  doc.addEventListener("pointerdown", onUserGesture, { capture: true });
  doc.addEventListener("keydown", onUserGesture, { capture: true });
  loadYouTubeIframeApi(ctx);
  return { ctx, onUserGesture };
}

export function initRickrollController() {
  return createRickrollController();
}

if (typeof document !== "undefined" && typeof window !== "undefined") {
  initRickrollController();
}
