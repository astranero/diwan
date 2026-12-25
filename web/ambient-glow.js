/**
 * Live <canvas> Ambient Glow backdrop behind `#player-stage`.
 * Strictly CSP `style-src 'self'` compliant (zero inline `style=`; CSS handles blur/opacity).
 * Automatically pauses when tab is hidden, in `body.tv-mode`, under `prefers-reduced-motion`,
 * in YouTube/idle mode, or if a stream drops CORS.
 * Unique top-level prefix (`ambientGlow*`) for single-IIFE Tizen 5.0 bundling.
 */

const AMBIENT_GLOW_INTERVAL_MS = 900;

function ambientGlowIsReducedMotion() {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return Boolean(window.matchMedia("(prefers-reduced-motion: reduce)").matches);
}

function ambientGlowIsBlocked(videoEl) {
  if (!videoEl || videoEl.hidden || videoEl.paused) {
    return true;
  }
  if (typeof document !== "undefined" && (document.hidden || document.body?.classList?.contains("tv-mode"))) {
    return true;
  }
  return ambientGlowIsReducedMotion();
}

function ambientGlowClear(canvasEl, stageEl) {
  canvasEl?.classList?.remove("is-active");
  stageEl?.classList?.remove("has-ambient");
  if (!canvasEl || typeof canvasEl.getContext !== "function") {
    return;
  }
  try {
    const ctx = canvasEl.getContext("2d");
    ctx?.clearRect?.(0, 0, canvasEl.width || 16, canvasEl.height || 9);
  } catch {
    // Ignore unsupported canvas contexts in headless/stub environments.
  }
}

function ambientGlowDrawFrame(canvasEl, stageEl, videoEl) {
  if (!canvasEl || ambientGlowIsBlocked(videoEl)) {
    ambientGlowClear(canvasEl, stageEl);
    return false;
  }
  if (typeof videoEl.readyState === "number" && videoEl.readyState < 2) {
    return false;
  }
  if (typeof canvasEl.getContext !== "function") {
    return false;
  }
  try {
    const ctx = canvasEl.getContext("2d");
    if (!ctx || typeof ctx.drawImage !== "function") {
      return false;
    }
    ctx.drawImage(videoEl, 0, 0, canvasEl.width || 16, canvasEl.height || 9);
    canvasEl.classList?.add("is-active");
    stageEl?.classList?.add("has-ambient");
    return true;
  } catch {
    ambientGlowClear(canvasEl, stageEl);
    return false;
  }
}

function ambientGlowStopState(state) {
  state.active = false;
  if (state.timer) {
    clearInterval(state.timer);
    state.timer = null;
  }
  ambientGlowClear(state.canvasEl, state.stageEl);
}

function ambientGlowStartState(state) {
  if (!state.canvasEl || !state.videoEl || ambientGlowIsReducedMotion()) {
    ambientGlowStopState(state);
    return false;
  }
  state.active = true;
  if (state.timer) { clearInterval(state.timer); }
  ambientGlowDrawFrame(state.canvasEl, state.stageEl, state.videoEl);
  state.timer = setInterval(() => {
    if (state.active) { ambientGlowDrawFrame(state.canvasEl, state.stageEl, state.videoEl); }
  }, state.intervalMs);
  return true;
}

function ambientGlowToggleDocListener(method, fn) {
  if (typeof document !== "undefined" && typeof document[method] === "function") {
    document[method]("visibilitychange", fn);
  }
}

/**
 * Create the live `<canvas>` Ambient Glow controller for `#player-stage`.
 */
export function ambientGlowCreateController(opts = {}) {
  const state = {
    canvasEl: opts.canvasEl || null,
    stageEl: opts.stageEl || null,
    videoEl: opts.videoEl || null,
    intervalMs: opts.intervalMs || AMBIENT_GLOW_INTERVAL_MS,
    timer: null,
    active: false,
  };
  const sampleNow = () => (state.active ? ambientGlowDrawFrame(state.canvasEl, state.stageEl, state.videoEl) : false);
  const onVisibility = () => {
    if (typeof document !== "undefined" && document.hidden) {
      ambientGlowClear(state.canvasEl, state.stageEl);
    } else if (state.active) {
      sampleNow();
    }
  };
  ambientGlowToggleDocListener("addEventListener", onVisibility);
  return {
    start: () => ambientGlowStartState(state),
    stop: () => ambientGlowStopState(state),
    sampleNow,
    isActive: () => state.active,
    destroy: () => { ambientGlowStopState(state); ambientGlowToggleDocListener("removeEventListener", onVisibility); },
  };
}
