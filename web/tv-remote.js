/**
 * Generic Smart TV, Hisense VIDAA OS 9.0 (Odin 111) & 10-foot living-room remote
 * controller: CH+/CH-, Info/Guide/PRE-CH, overlay-first Back, RTL-aware 2D D-pad
 * zone jumps, and TV environment auto-detection.
 * Top-level helpers use unique prefixes for single-IIFE Tizen 5.0 bundling safety.
 */

import { t } from "./i18n.js";
import { ktvIconSetButton } from "./icons.js";
import {
  computeZapTarget, createQuickTuneController, formatChannelOsdLabel, hideQuickOsd, showQuickOsd,
} from "./quick-tune.js";

export function tvRemoteComputeZapTarget(list, active, delta) { return computeZapTarget(list, active, delta); }
export function tvRemoteFormatOsd(list, ch, lang) { return formatChannelOsdLabel(list, ch, lang); }
export function tvRemoteShowOsd(text) { return showQuickOsd(text); }
export function tvRemoteHideOsd() { return hideQuickOsd(); }
export function tvRemoteCreateQuickTune(opts) { return createQuickTuneController(opts); }

const TV_TIZEN_OWNED = new Set([427, 428, 403, 10009, 37, 39, "ChannelUp", "ChannelDown", "ColorF0Red", "ArrowLeft", "ArrowRight"]);
const TV_ARROW_ZAP_BLOCKED_SELECTOR = [
  '[role="tablist"]', ".category-chips", ".recent-strip", ".mode-switcher", ".lang-switcher",
  ".channel-wall-view", ".multiview-stage", ".cinema-hero", ".cinema-error-card",
  ".cinema-hud-bar", ".player-controls", ".cinema-controls-overlay",
].join(", ");
const TV_UA_RE = /Tizen|SMART-TV|VIDAA|Hisense|Web0S|WebOS|NetCast|Android TV|AFT|BRAVIA|Viera|Odin\//i;
const TV_DIRECT_ACTIONS = new Map([
  [427, "zap_up"], [428, "zap_down"], [403, "fullscreen"], [461, "back"], [10009, "back"],
  [457, "info_hud"], [458, "guide_drawer"], [10190, "last_channel"], [449, "mute"],
  [415, "media_play"], [19, "media_pause"], [179, "media_toggle"], [413, "media_stop"],
  ["ChannelUp", "zap_up"], ["ChannelDown", "zap_down"], ["ColorF0Red", "fullscreen"],
  ["Info", "info_hud"], ["Guide", "guide_drawer"], ["ChannelList", "guide_drawer"],
  ["MediaTrackPrevious", "last_channel"], ["AudioVolumeMute", "mute"],
  ["GoBack", "back"], ["BrowserBack", "back"],
  ["MediaPlay", "media_play"], ["MediaPause", "media_pause"],
  ["MediaPlayPause", "media_toggle"], ["MediaStop", "media_stop"],
]);
const TV_EDITABLE_TAGS = new Set(["INPUT", "TEXTAREA", "SELECT"]);
const TV_NO_REPEAT = new Set(["fullscreen", "back", "media_toggle", "info_hud", "guide_drawer", "last_channel", "mute"]);

/** Detect Smart TV browser environments (Tizen, VIDAA, webOS, Android TV, or pointer:none 10-foot displays). */
export function detectTvEnvironment(nav = globalThis.navigator, win = globalThis.window) {
  if (globalThis.__KTV_TV_ADAPTER__) {
    return true;
  }
  const ua = String(nav?.userAgent || "");
  if (TV_UA_RE.test(ua)) {
    return true;
  }
  const wideScreen = Number(win?.screen?.width || win?.innerWidth || 0) >= 1280;
  const noPointer = Boolean(win?.matchMedia?.("(pointer: none)")?.matches);
  return wideScreen && noPointer;
}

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
  ktvIconSetButton(btn, active ? "exitFullscreen" : "fullscreen", label, { title: label, ariaLabel: label });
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
  if (targetActive && typeof opts.canFullscreen === "function" && !opts.canFullscreen()) { return false; }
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
  opts.onFullscreenChange?.(tvRemoteIsFullscreen());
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
  if ((direct.startsWith("media_") || direct === "mute") && editable) { return ""; }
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

function tvRemoteDispatchExtra(action, opts) {
  if (action === "info_hud") { opts.onToggleInfo?.(); return true; }
  if (action === "guide_drawer") { opts.onToggleGuide?.(); return true; }
  if (action === "last_channel") { opts.clearPendingDigits?.(); opts.onLastChannel?.(); return true; }
  if (action === "mute") { opts.onToggleMute?.(); return true; }
  return false;
}

function tvRemoteDispatchAction(action, opts) {
  if (action === "back") {
    if (opts.isModalOpen?.()) { opts.closeModal?.(); return true; }
    return tvRemoteSetFullscreen(false, opts);
  }
  if (opts.isModalOpen?.()) { return false; }
  if (action === "zap_up" || action === "zap_down") {
    opts.clearPendingDigits?.();
    opts.onZap?.(action === "zap_up" ? 1 : -1);
    return true;
  }
  if (action === "fullscreen") { return tvRemoteSetFullscreen(!tvRemoteIsFullscreen(), opts); }
  if (tvRemoteDispatchExtra(action, opts)) { return true; }
  return tvRemoteControlVideo(action, opts.getVideoEl?.());
}

function tvRemoteSwallowRepeat(event, action, opts) {
  if (!event.repeat || !TV_NO_REPEAT.has(action)) { return false; }
  if (action !== "back" || opts.isModalOpen?.() || tvRemoteIsFullscreen()) {
    event.preventDefault?.();
  }
  return true;
}

function tvRemoteResolveZoneDest(target, towardPlayer, opts) {
  if (towardPlayer && target.closest?.(".channel-row")) {
    return opts.getPlayerFocusTarget?.() || null;
  }
  if (!towardPlayer && target.closest?.(".player-section")) {
    return opts.getListFocusTarget?.() || null;
  }
  return null;
}

function tvRemoteTryZoneJump(event, opts) {
  const key = event.key;
  if ((key !== "ArrowLeft" && key !== "ArrowRight") || opts.isModalOpen?.() || tvRemoteIsFullscreen()) {
    return false;
  }
  const target = event.target;
  if (!target || tvRemoteIsEditable(target) || target.closest?.('[role="tablist"]')) {
    return false;
  }
  const isRtl = typeof document !== "undefined" && document.documentElement?.dir === "rtl";
  const dest = tvRemoteResolveZoneDest(target, isRtl ? key === "ArrowRight" : key === "ArrowLeft", opts);
  if (dest?.focus) {
    dest.focus();
    return true;
  }
  return false;
}

function tvRemoteBindEvents(method, opts, handlers) {
  const bind = (tEl, type, fn) => {
    if (tEl && typeof tEl[method] === "function") { tEl[method](type, fn); }
  };
  bind(opts.fullscreenBtn, "click", handlers.toggleFullscreen);
  if (typeof document !== "undefined") {
    bind(document, "keydown", handlers.handleKeydown);
    bind(document, "fullscreenchange", handlers.handleFullscreenChange);
    bind(document, "webkitfullscreenchange", handlers.handleFullscreenChange);
  }
}

function tvRemoteResolveArrowDelta(event) {
  const code = Number(event.keyCode || 0);
  const key = String(event.key || "");
  if (key === "ArrowLeft" || code === 37) { return -1; }
  if (key === "ArrowRight" || code === 39) { return 1; }
  return 0;
}

function tvRemoteCanArrowZap(event, opts) {
  if (typeof opts.onZap !== "function" || opts.isModalOpen?.()) { return false; }
  if (typeof opts.canArrowZap === "function" && !opts.canArrowZap()) { return false; }
  const target = event.target;
  if (tvRemoteIsEditable(target)) { return false; }
  if (target?.closest?.(TV_ARROW_ZAP_BLOCKED_SELECTOR)) { return false; }
  return true;
}

function tvRemoteTryArrowZap(event, opts) {
  const delta = tvRemoteResolveArrowDelta(event);
  if (!delta || tvRemoteIsTizenOwned(Number(event.keyCode || 0), String(event.key || ""))) {
    return false;
  }
  if (!tvRemoteCanArrowZap(event, opts)) {
    return false;
  }
  opts.clearPendingDigits?.();
  opts.onZap(delta);
  return true;
}

function tvRemoteTryBodyEnterList(event, opts) {
  if (event.key !== "ArrowDown" || opts.isModalOpen?.() || tvRemoteIsFullscreen()) {
    return false;
  }
  if (typeof opts.canArrowZap === "function" && !opts.canArrowZap()) {
    return false;
  }
  const tag = String(event.target?.tagName || "").toUpperCase();
  if (tag && tag !== "BODY" && tag !== "HTML") {
    return false;
  }
  const dest = opts.getListFocusTarget?.();
  if (dest?.focus) {
    dest.focus();
    return true;
  }
  return false;
}

function tvRemoteProcessKey(event, opts) {
  if (!event || event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) {
    return false;
  }
  if (tvRemoteTryBodyEnterList(event, opts)) {
    event.preventDefault?.();
    return true;
  }
  if (tvRemoteTryArrowZap(event, opts)) {
    event.preventDefault?.();
    return true;
  }
  if (tvRemoteTryZoneJump(event, opts)) {
    event.preventDefault?.();
    return true;
  }
  const action = tvRemoteResolveAction(event, tvRemoteIsEditable(event.target), Boolean(opts.hasPendingDigits?.()));
  if (!action || tvRemoteSwallowRepeat(event, action, opts) || !tvRemoteDispatchAction(action, opts)) {
    return false;
  }
  event.preventDefault?.();
  return true;
}

/** Create a Smart TV / VIDAA remote key, zone-jump, and fullscreen controller. */
export function createTvRemoteController(opts = {}) {
  const toggleFullscreen = () => tvRemoteSetFullscreen(!tvRemoteIsFullscreen(), opts);
  const exitFullscreen = () => tvRemoteSetFullscreen(false, opts);
  const syncButton = () => tvRemoteSyncButton(opts);
  const handleFullscreenChange = () => {
    const active = Boolean(tvRemoteNativeFullscreenEl());
    document.body?.classList?.toggle("tv-fullscreen", active);
    tvRemoteSyncButton(opts);
    opts.onFullscreenChange?.(active);
  };
  const handleKeydown = (event) => tvRemoteProcessKey(event, opts);
  const handlers = { toggleFullscreen, handleKeydown, handleFullscreenChange };
  return {
    handleKeydown, handleFullscreenChange, isFullscreen: tvRemoteIsFullscreen,
    toggleFullscreen, exitFullscreen, syncButton,
    attach: () => { tvRemoteBindEvents("addEventListener", opts, handlers); syncButton(); },
    detach: () => tvRemoteBindEvents("removeEventListener", opts, handlers),
  };
}
