/**
 * Generic Smart TV & Hisense VIDAA OS 9.0 (Odin 111) remote & fullscreen controller.
 * Top-level helpers use unique prefixes for single-IIFE Tizen 5.0 bundling safety.
 */

import { t } from "./i18n.js";

const TV_TIZEN_OWNED = new Set([427, 428, 403, 10009, "ChannelUp", "ChannelDown", "ColorF0Red"]);
const TV_DIRECT_ACTIONS = new Map([
  [427, "zap_up"], [428, "zap_down"], [403, "fullscreen"], [461, "back"], [10009, "back"],
  [415, "media_play"], [19, "media_pause"], [179, "media_toggle"], [413, "media_stop"],
  ["ChannelUp", "zap_up"], ["ChannelDown", "zap_down"], ["ColorF0Red", "fullscreen"],
  ["GoBack", "back"], ["BrowserBack", "back"],
  ["MediaPlay", "media_play"], ["MediaPause", "media_pause"],
  ["MediaPlayPause", "media_toggle"], ["MediaStop", "media_stop"],
]);
const TV_EDITABLE_TAGS = new Set(["INPUT", "TEXTAREA", "SELECT"]);
const TV_NO_REPEAT = new Set(["fullscreen", "back", "media_toggle"]);

function tvRemoteIsEditable(target) {
  return Boolean(target && (TV_EDITABLE_TAGS.has(String(target.tagName || "").toUpperCase()) || target.isContentEditable));
}

function tvRemoteNativeFullscreenEl() {
  return typeof document === "undefined" ? null : document.fullscreenElement || document.webkitFullscreenElement || null;
}

function tvRemoteIsFullscreen() {
  return typeof document !== "undefined" && Boolean(tvRemoteNativeFullscreenEl() || document.body?.classList?.contains("tv-fullscreen"));
}

function tvRemoteCallSafe(fn, thisArg) {
  if (typeof fn !== "function") { return; }
  try {
    Promise.resolve(fn.call(thisArg)).catch(() => {});
  } catch {
    // Keep CSS body.tv-fullscreen fallback active when Fullscreen API rejects.
  }
}

function tvRemoteSyncButton(opts) {
  const btn = opts.fullscreenBtn;
  if (!btn) { return; }
  const active = tvRemoteIsFullscreen();
  const label = t(opts.getLang ? opts.getLang() : "ckb", active ? "fullscreenExit" : "fullscreenEnter");
  btn.textContent = label;
  btn.title = label;
  btn.setAttribute?.("aria-label", label);
  btn.setAttribute?.("aria-pressed", String(active));
}

function tvRemoteApplyBrowserFullscreen(targetActive) {
  if (targetActive) {
    document.body?.classList?.add("tv-fullscreen");
    const rootEl = typeof document !== "undefined" ? document.documentElement : null;
    tvRemoteCallSafe(rootEl?.requestFullscreen || rootEl?.webkitRequestFullscreen, rootEl);
    return;
  }
  if (tvRemoteNativeFullscreenEl()) {
    tvRemoteCallSafe(document.exitFullscreen || document.webkitExitFullscreen, document);
  }
  document.body?.classList?.remove("tv-fullscreen");
}

function tvRemoteSetFullscreen(targetActive, opts) {
  if (!targetActive && !tvRemoteIsFullscreen()) { return false; }
  if (targetActive && typeof document !== "undefined" && tvRemoteIsEditable(document.activeElement)) {
    document.activeElement.blur?.();
  }
  if (globalThis.__KTV_TV_ADAPTER__?.toggleFullscreen) {
    if (tvRemoteIsFullscreen() !== targetActive) {
      globalThis.__KTV_TV_ADAPTER__.toggleFullscreen();
    }
  } else {
    tvRemoteApplyBrowserFullscreen(targetActive);
  }
  tvRemoteSyncButton(opts);
  return true;
}

function tvRemoteResolveFallbackAction(code, key, editable, hasPendingDigits) {
  if (!editable && (key === "f" || key === "F")) { return "fullscreen"; }
  if (!hasPendingDigits && (key === "Escape" || code === 27 || (!editable && (code === 8 || key === "Backspace")))) {
    return "back";
  }
  return "";
}

function tvRemoteIsTizenOwned(code, key) {
  return Boolean(globalThis.__KTV_TV_ADAPTER__ && (TV_TIZEN_OWNED.has(code) || TV_TIZEN_OWNED.has(key)));
}

function tvRemoteFilterDirect(direct, editable, hasPendingDigits) {
  if (direct === "back" && hasPendingDigits) { return ""; }
  if (direct.startsWith("media_") && editable) { return ""; }
  return direct;
}

function tvRemoteResolveAction(event, editable, hasPendingDigits) {
  const code = Number(event.keyCode || 0);
  const key = String(event.key || "");
  if (tvRemoteIsTizenOwned(code, key)) { return ""; }
  const direct = TV_DIRECT_ACTIONS.get(code) || TV_DIRECT_ACTIONS.get(key) || "";
  if (direct) { return tvRemoteFilterDirect(direct, editable, hasPendingDigits); }
  return tvRemoteResolveFallbackAction(code, key, editable, hasPendingDigits);
}

function tvRemoteControlVideo(action, videoEl) {
  if (!videoEl || videoEl.hidden) { return false; }
  if (action === "media_play" || (action === "media_toggle" && videoEl.paused)) {
    tvRemoteCallSafe(videoEl.play, videoEl);
    return true;
  }
  videoEl.pause?.();
  return true;
}

function tvRemoteDispatchAction(action, opts) {
  if (action === "back") {
    if (opts.isModalOpen?.()) {
      opts.closeModal?.();
      return true;
    }
    return tvRemoteSetFullscreen(false, opts);
  }
  if (opts.isModalOpen?.()) { return false; }
  if (action === "zap_up" || action === "zap_down") {
    opts.clearPendingDigits?.();
    opts.onZap?.(action === "zap_up" ? 1 : -1);
    return true;
  }
  if (action === "fullscreen") { return tvRemoteSetFullscreen(!tvRemoteIsFullscreen(), opts); }
  return tvRemoteControlVideo(action, opts.getVideoEl?.());
}

function tvRemoteSwallowRepeat(event, action, opts) {
  if (!event.repeat || !TV_NO_REPEAT.has(action)) { return false; }
  if (action !== "back" || opts.isModalOpen?.() || tvRemoteIsFullscreen()) {
    event.preventDefault?.();
  }
  return true;
}

/** Create a Smart TV / VIDAA remote key and fullscreen controller. */
export function createTvRemoteController(opts = {}) {
  const toggleFullscreen = () => tvRemoteSetFullscreen(!tvRemoteIsFullscreen(), opts);
  const exitFullscreen = () => tvRemoteSetFullscreen(false, opts);
  const syncButton = () => tvRemoteSyncButton(opts);
  const handleFullscreenChange = () => {
    document.body?.classList?.toggle("tv-fullscreen", Boolean(tvRemoteNativeFullscreenEl()));
    tvRemoteSyncButton(opts);
  };
  const handleKeydown = (event) => {
    if (!event || event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) {
      return false;
    }
    const action = tvRemoteResolveAction(event, tvRemoteIsEditable(event.target), Boolean(opts.hasPendingDigits?.()));
    if (!action || tvRemoteSwallowRepeat(event, action, opts) || !tvRemoteDispatchAction(action, opts)) {
      return false;
    }
    event.preventDefault?.();
    return true;
  };
  const toggleListeners = (method) => {
    const bind = (tEl, type, fn) => tEl && typeof tEl[method] === "function" && tEl[method](type, fn);
    bind(opts.fullscreenBtn, "click", toggleFullscreen);
    if (typeof document !== "undefined") {
      bind(document, "keydown", handleKeydown);
      bind(document, "fullscreenchange", handleFullscreenChange);
      bind(document, "webkitfullscreenchange", handleFullscreenChange);
    }
  };
  return {
    handleKeydown, handleFullscreenChange, isFullscreen: tvRemoteIsFullscreen,
    toggleFullscreen, exitFullscreen, syncButton,
    attach: () => { toggleListeners("addEventListener"); syncButton(); },
    detach: () => toggleListeners("removeEventListener"),
  };
}
