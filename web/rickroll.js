/**
 * External strict-CSP ES module controller for /_auth/rickroll.
 * Attempts unmuted autoplay first; if the browser's autoplay policy rejects
 * unmuted audio (NotAllowedError), immediately plays muted (zero black screen)
 * and unlocks 100% audio on the first click, tap, or keypress.
 */

const state = {
  unmuteBtn: null,
  player: null,
  audioUnlocked: false,
  checkTimer: null,
  mutePollTimer: null,
};

function clearTimers() {
  if (state.checkTimer) {
    clearTimeout(state.checkTimer);
    state.checkTimer = null;
  }
  if (state.mutePollTimer) {
    clearInterval(state.mutePollTimer);
    state.mutePollTimer = null;
  }
}

function hideUnmuteBtn() {
  if (state.unmuteBtn) { state.unmuteBtn.hidden = true; }
  if (state.mutePollTimer) {
    clearInterval(state.mutePollTimer);
    state.mutePollTimer = null;
  }
}

function startMuteSyncPoll() {
  if (state.mutePollTimer || state.audioUnlocked) { return; }
  state.mutePollTimer = setInterval(() => {
    if (!state.player || state.audioUnlocked) { hideUnmuteBtn(); return; }
    try {
      if (typeof state.player.isMuted === "function" && !state.player.isMuted()) {
        state.audioUnlocked = true;
        hideUnmuteBtn();
      }
    } catch { /* ignore cross-origin teardown */ }
  }, 1000);
}

function showUnmuteBtn() {
  if (state.unmuteBtn && !state.audioUnlocked) {
    state.unmuteBtn.hidden = false;
    startMuteSyncPoll();
  }
}

function unlockAudio() {
  if (!state.player || state.audioUnlocked) { return; }
  state.audioUnlocked = true;
  clearTimers();
  hideUnmuteBtn();
  try {
    state.player.unMute?.();
    state.player.setVolume?.(100);
    state.player.playVideo?.();
  } catch { /* ignore cross-origin teardown */ }
}

function enforcePlayingOrMutedFallback(allowBufferRetry) {
  state.checkTimer = null;
  if (!state.player || state.audioUnlocked) { return; }
  try {
    const pState = typeof state.player.getPlayerState === "function" ? state.player.getPlayerState() : -1;
    const muted = typeof state.player.isMuted === "function" ? state.player.isMuted() : true;
    if (pState === 1 && !muted) {
      state.audioUnlocked = true;
      hideUnmuteBtn();
      return;
    }
    if (allowBufferRetry && pState === 3 && !muted) {
      state.checkTimer = setTimeout(() => enforcePlayingOrMutedFallback(false), 800);
      return;
    }
    state.player.mute?.();
    state.player.playVideo?.();
    showUnmuteBtn();
  } catch {
    showUnmuteBtn();
  }
}

function onPlayerReady() {
  try {
    state.player.unMute?.();
    state.player.setVolume?.(100);
    state.player.playVideo?.();
  } catch { /* fallback handled by watchdog */ }
  clearTimers();
  state.checkTimer = setTimeout(() => enforcePlayingOrMutedFallback(true), 700);
}

function onPlayerStateChange(evt) {
  if (!state.player) { return; }
  const code = evt?.data;
  if (code === 0) {
    try {
      state.player.seekTo?.(0, true);
      state.player.playVideo?.();
    } catch { /* ignore */ }
    return;
  }
  if (code === 1 && typeof state.player.isMuted === "function") {
    if (!state.player.isMuted()) {
      state.audioUnlocked = true;
      hideUnmuteBtn();
    } else {
      showUnmuteBtn();
    }
  }
}

function mountPlayer() {
  if (state.player || !window.YT || typeof window.YT.Player !== "function") { return; }
  state.player = new window.YT.Player("rickroll-player", {
    events: {
      onReady: onPlayerReady,
      onStateChange: onPlayerStateChange,
      onError: hideUnmuteBtn,
    },
  });
}

function loadYouTubeApi() {
  if (window.YT && typeof window.YT.Player === "function") {
    mountPlayer();
    return;
  }
  const prevReady = window.onYouTubeIframeAPIReady;
  window.onYouTubeIframeAPIReady = function onApiReady() {
    if (typeof prevReady === "function") { prevReady(); }
    mountPlayer();
  };
  const apiScript = document.createElement("script");
  apiScript.src = "https://www.youtube.com/iframe_api";
  apiScript.async = true;
  (document.head || document.documentElement).appendChild(apiScript);
}

function initRickrollController() {
  if (!document.getElementById("rickroll-player")) { return; }
  state.unmuteBtn = document.getElementById("rickroll-unmute-btn");
  if (state.unmuteBtn) { state.unmuteBtn.addEventListener("click", unlockAudio); }
  const onGesture = () => { if (!state.audioUnlocked) { unlockAudio(); } };
  document.addEventListener("pointerdown", onGesture, { capture: true });
  document.addEventListener("keydown", onGesture, { capture: true });
  loadYouTubeApi();
}

initRickrollController();
