/**
 * Auto-hiding custom on-video broadcast controls overlay (`#cinema-controls-root`).
 * Active on desktop/Smart TV (`pointer: fine`) during HLS playback while keeping
 * native `<video controls>` intact on touch phones/tablets (`pointer: coarse`).
 * Strictly DOM-API + SVG icons (zero `innerHTML`, zero inline `style=`).
 * Unique top-level prefix (`cinemaCtrl*`) for single-IIFE Tizen 5.0 bundling.
 */

import { normalizeSoraniDisplay } from "./normalize.js";
import { channelDisplayName, t } from "./i18n.js";
import { findNowAndNext, formatLocalTime, pickLocalizedField } from "./epg.js";
import { formatChannelNumber, populateChannelCrest } from "./channel-grid.js";
import { ktvIconSetButton } from "./icons.js";

const CINEMA_CTRL_HIDE_MS = 3000;

/** Detect desktop / fine-pointer environments that use custom on-video controls (disabled on pointer:none / TV Mode). */
export function cinemaCtrlIsFinePointer(win = typeof window !== "undefined" ? window : null) {
  if (typeof document !== "undefined" && document.body?.classList?.contains?.("tv-mode")) {
    return false;
  }
  if (!win || typeof win.matchMedia !== "function") {
    return true;
  }
  if (win.matchMedia("(pointer: none)").matches) {
    return false;
  }
  const coarse = Boolean(win.matchMedia("(pointer: coarse)").matches);
  const fine = Boolean(win.matchMedia("(pointer: fine)").matches);
  return fine || !coarse;
}

function cinemaCtrlVolumeIcon(videoEl) {
  if (!videoEl || videoEl.muted || videoEl.volume === 0) {
    return "volumeMute";
  }
  return videoEl.volume < 0.5 ? "volumeLow" : "volumeOn";
}

function cinemaCtrlMakeIconBtn(cls, iconName, onClick, label = "") {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = cls;
  ktvIconSetButton(btn, iconName, "", { iconOnly: true, title: label, ariaLabel: label });
  btn.addEventListener("click", (evt) => {
    evt?.stopPropagation?.();
    onClick(evt);
  });
  return btn;
}

function cinemaCtrlMakeTextBtn(cls, text, onClick, title = "") {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = cls;
  btn.textContent = text;
  if (title) {
    btn.title = title;
    btn.setAttribute("aria-label", title);
  }
  btn.addEventListener("click", (evt) => {
    evt?.stopPropagation?.();
    onClick(evt);
  });
  return btn;
}

function cinemaCtrlBuildTopScrim() {
  const top = document.createElement("div");
  top.className = "cinema-scrim-top";
  const identity = document.createElement("div");
  identity.className = "cinema-scrim-identity";
  const crest = document.createElement("span");
  crest.className = "channel-logo scrim-crest";
  const num = document.createElement("span");
  num.className = "cinema-scrim-num";
  num.setAttribute("dir", "ltr");
  const title = document.createElement("bdi");
  title.className = "cinema-scrim-title";
  const liveWrap = document.createElement("span");
  liveWrap.className = "cinema-scrim-live";
  const dot = document.createElement("span");
  dot.className = "signal-dot";
  dot.setAttribute("aria-hidden", "true");
  const signalText = document.createElement("span");
  signalText.className = "cinema-scrim-signal";
  liveWrap.append(dot, signalText);
  const epg = document.createElement("bdi");
  epg.className = "cinema-scrim-epg";
  identity.append(crest, num, title, liveWrap, epg);

  const clock = document.createElement("bdi");
  clock.className = "cinema-scrim-clock";
  clock.setAttribute("dir", "ltr");
  top.append(identity, clock);
  return { top, crest, num, title, signalText, epg, clock };
}

function cinemaCtrlBuildBottomLeft(opts) {
  const left = document.createElement("div");
  left.className = "cinema-scrim-left";
  const playBtn = cinemaCtrlMakeIconBtn("scrim-btn", "pause", () => opts.onTogglePlay?.());
  const muteBtn = cinemaCtrlMakeIconBtn("scrim-btn", "volumeOn", () => opts.onToggleMute?.());
  const volSlider = document.createElement("input");
  volSlider.type = "range";
  volSlider.className = "cinema-volume-slider";
  volSlider.min = "0";
  volSlider.max = "100";
  volSlider.step = "1";
  volSlider.value = "100";
  volSlider.addEventListener("click", (evt) => evt?.stopPropagation?.());
  volSlider.addEventListener("input", () => opts.onSetVolume?.(Number(volSlider.value) / 100));

  const prevBtn = cinemaCtrlMakeTextBtn("scrim-zap-btn", "CH−", () => opts.onZap?.(-1));
  prevBtn.setAttribute("dir", "ltr");
  const lastBtn = cinemaCtrlMakeIconBtn("scrim-btn", "history", () => opts.onLastChannel?.());
  lastBtn.hidden = true;
  const nextBtn = cinemaCtrlMakeTextBtn("scrim-zap-btn", "CH+", () => opts.onZap?.(1));
  nextBtn.setAttribute("dir", "ltr");
  left.append(playBtn, muteBtn, volSlider, prevBtn, lastBtn, nextBtn);
  return { left, playBtn, muteBtn, volSlider, prevBtn, lastBtn, nextBtn };
}

function cinemaCtrlBuildBottomRight(opts) {
  const right = document.createElement("div");
  right.className = "cinema-scrim-right";
  const favBtn = cinemaCtrlMakeIconBtn("scrim-btn", "star", () => opts.onToggleFavorite?.());
  const guideBtn = cinemaCtrlMakeIconBtn("scrim-btn", "guide", () => opts.onOpenGuide?.());
  const qualityBtn = cinemaCtrlMakeIconBtn("scrim-btn scrim-pill-btn", "quality", () => opts.onToggleQuality?.());
  qualityBtn.hidden = true;
  const airplayBtn = cinemaCtrlMakeIconBtn("scrim-btn", "airplay", () => opts.onAirPlay?.());
  airplayBtn.hidden = true;
  const castBtn = cinemaCtrlMakeIconBtn("scrim-btn", "cast", () => opts.onCast?.());
  castBtn.hidden = true;
  const pipBtn = cinemaCtrlMakeIconBtn("scrim-btn", "pip", () => opts.onTogglePip?.());
  pipBtn.hidden = true;
  const theaterBtn = cinemaCtrlMakeIconBtn("scrim-btn", "theater", () => opts.onToggleTheater?.());
  const settingsBtn = cinemaCtrlMakeIconBtn("scrim-btn", "settings", () => opts.onOpenSettings?.());
  const fsBtn = cinemaCtrlMakeIconBtn("scrim-btn", "fullscreen", () => opts.onToggleFullscreen?.());
  right.append(favBtn, guideBtn, qualityBtn, airplayBtn, castBtn, pipBtn, theaterBtn, settingsBtn, fsBtn);
  return { right, favBtn, guideBtn, qualityBtn, airplayBtn, castBtn, pipBtn, theaterBtn, settingsBtn, fsBtn };
}

function cinemaCtrlBuildDom(rootEl, opts) {
  const topNodes = cinemaCtrlBuildTopScrim();
  const edgePrev = cinemaCtrlMakeIconBtn("cinema-edge-zap cinema-edge-prev", "chevronLeft", () => opts.onZap?.(-1));
  edgePrev.setAttribute("dir", "ltr");
  const edgeNext = cinemaCtrlMakeIconBtn("cinema-edge-zap cinema-edge-next", "chevronRight", () => opts.onZap?.(1));
  edgeNext.setAttribute("dir", "ltr");

  const bottom = document.createElement("div");
  bottom.className = "cinema-scrim-bottom";
  const leftNodes = cinemaCtrlBuildBottomLeft(opts);
  const rightNodes = cinemaCtrlBuildBottomRight(opts);
  bottom.append(leftNodes.left, rightNodes.right);
  rootEl.replaceChildren(topNodes.top, edgePrev, edgeNext, bottom);
  return { ...topNodes, ...leftNodes, ...rightNodes, edgePrev, edgeNext, bottom };
}

function cinemaCtrlSyncAudioNodes(nodes, videoEl, lang) {
  const isPaused = Boolean(videoEl?.paused);
  const playLabel = t(lang, isPaused ? "playBtn" : "pauseBtn");
  ktvIconSetButton(nodes.playBtn, isPaused ? "play" : "pause", "", { iconOnly: true, title: playLabel, ariaLabel: playLabel });
  const isMuted = Boolean(videoEl?.muted || videoEl?.volume === 0);
  const muteLabel = t(lang, isMuted ? "unmuteShort" : "muteBtn");
  ktvIconSetButton(nodes.muteBtn, cinemaCtrlVolumeIcon(videoEl), "", { iconOnly: true, title: muteLabel, ariaLabel: muteLabel });
  const pct = isMuted ? 0 : Math.round((typeof videoEl?.volume === "number" ? videoEl.volume : 1) * 100);
  nodes.volSlider.value = String(Math.max(0, Math.min(100, pct)));
  nodes.volSlider.setAttribute("aria-label", t(lang, "volumeLabel"));
}

function cinemaCtrlSyncCapButtons(nodes, caps, lang) {
  nodes.airplayBtn.hidden = !caps.airplay;
  nodes.castBtn.hidden = !caps.cast;
  nodes.pipBtn.hidden = !caps.pip;
  ktvIconSetButton(nodes.airplayBtn, "airplay", "", { iconOnly: true, title: t(lang, "airplayBtn"), ariaLabel: t(lang, "airplayBtn") });
  ktvIconSetButton(nodes.castBtn, "cast", "", { iconOnly: true, title: t(lang, "castBtn"), ariaLabel: t(lang, "castBtn") });
  ktvIconSetButton(nodes.pipBtn, "pip", "", { iconOnly: true, title: t(lang, "pipBtn"), ariaLabel: t(lang, "pipBtn") });
  ktvIconSetButton(nodes.theaterBtn, "theater", "", { iconOnly: true, title: t(lang, "theaterBtn"), ariaLabel: t(lang, "theaterBtn") });
  nodes.theaterBtn.classList?.toggle("active", Boolean(caps.theater));
  ktvIconSetButton(nodes.settingsBtn, "settings", "", { iconOnly: true, title: t(lang, "settingsBtn"), ariaLabel: t(lang, "settingsBtn") });
  const fsLabel = t(lang, caps.fullscreen ? "fullscreenExit" : "fullscreenEnter");
  ktvIconSetButton(nodes.fsBtn, caps.fullscreen ? "exitFullscreen" : "fullscreen", "", { iconOnly: true, title: fsLabel, ariaLabel: fsLabel });
}

function cinemaCtrlSyncRightNodes(nodes, opts, lang) {
  const ch = opts.getActiveChannel?.();
  const isFav = Boolean(ch && opts.getFavorites?.()?.has(ch.id));
  const favLabel = t(lang, isFav ? "favoriteRemove" : "favoriteAdd");
  nodes.favBtn.classList?.toggle("is-favorited", isFav);
  ktvIconSetButton(nodes.favBtn, isFav ? "starFilled" : "star", "", { iconOnly: true, title: favLabel, ariaLabel: favLabel });
  ktvIconSetButton(nodes.guideBtn, "guide", "", { iconOnly: true, title: t(lang, "epgGuideTitle"), ariaLabel: t(lang, "epgGuideTitle") });
  const levels = opts.getQualityLevels?.() || [];
  nodes.qualityBtn.hidden = levels.length === 0;
  if (levels.length) {
    const activeLv = levels.find((l) => l.active) || levels[0];
    const qText = activeLv.height > 0 ? `${activeLv.height}p` : "HD";
    ktvIconSetButton(nodes.qualityBtn, "quality", qText, { title: t(lang, "qualityBtn"), ariaLabel: t(lang, "qualityBtn") });
  }
  cinemaCtrlSyncCapButtons(nodes, opts.getCapabilities?.() || {}, lang);
}

function cinemaCtrlSyncTopNodes(nodes, opts, lang) {
  const ch = opts.getActiveChannel?.();
  if (!ch) { return; }
  const primary = normalizeSoraniDisplay(channelDisplayName(ch, lang));
  populateChannelCrest(nodes.crest, ch, primary, "scrim-crest");
  const channels = opts.getChannels?.() || [];
  const idx = channels.findIndex((c) => c.id === ch.id);
  nodes.num.textContent = idx >= 0 ? `#${formatChannelNumber(idx)}` : "";
  nodes.title.textContent = primary;
  nodes.signalText.textContent = opts.getSignalText?.() || t(lang, "liveBadge");
  const { now } = findNowAndNext(opts.getEpgByChannel?.()?.get(ch.id), opts.getNowMs?.());
  nodes.epg.textContent = now ? normalizeSoraniDisplay(pickLocalizedField(now.titles, lang)) : "";
  nodes.clock.textContent = formatLocalTime(opts.getNowMs ? opts.getNowMs() : Date.now());
}

function cinemaCtrlApplyNativeControls(videoEl, stageEl, rootEl, useCustom) {
  if (videoEl) {
    videoEl.controls = !useCustom;
    if (useCustom) { videoEl.removeAttribute?.("controls"); }
    else { videoEl.setAttribute?.("controls", ""); }
  }
  if (rootEl) { rootEl.hidden = !useCustom; }
  stageEl?.classList?.toggle("has-custom-controls", useCustom);
  if (typeof document !== "undefined") {
    document.body?.classList?.toggle("has-custom-controls", useCustom);
  }
}

function cinemaCtrlShouldKeepVisible(state, videoEl) {
  return Boolean(state.hoveringControls || videoEl?.paused);
}

function cinemaCtrlIsBackdropClick(target, stageEl, videoEl) {
  if (!target) { return false; }
  if (target === videoEl || target === stageEl) { return true; }
  return Boolean(target.classList?.contains("cinema-controls-overlay"));
}

function cinemaCtrlBindStageEvents(ctx) {
  const { stageEl, rootEl, videoEl, nodes, state, actions, opts } = ctx;
  stageEl?.addEventListener?.("mousemove", () => actions.reveal(), { passive: true });
  stageEl?.addEventListener?.("mouseleave", () => { state.hoveringControls = false; actions.scheduleHide(); });
  for (const el of [nodes.top, nodes.bottom, nodes.edgePrev, nodes.edgeNext]) {
    el.addEventListener("mouseenter", () => { state.hoveringControls = true; actions.reveal(); });
    el.addEventListener("mouseleave", () => { state.hoveringControls = false; actions.scheduleHide(); });
  }
  rootEl.addEventListener("focusin", () => { state.hoveringControls = true; actions.reveal(); });
  rootEl.addEventListener("focusout", () => { state.hoveringControls = false; actions.scheduleHide(); });
  stageEl?.addEventListener?.("click", (evt) => {
    if (!state.active || !cinemaCtrlIsBackdropClick(evt?.target, stageEl, videoEl)) { return; }
    opts.onTogglePlay?.();
    actions.reveal();
  });
  stageEl?.addEventListener?.("dblclick", (evt) => {
    if (state.active && cinemaCtrlIsBackdropClick(evt?.target, stageEl, videoEl)) {
      opts.onToggleFullscreen?.();
    }
  });
  videoEl?.addEventListener?.("play", () => actions.sync());
  videoEl?.addEventListener?.("playing", () => actions.sync());
  videoEl?.addEventListener?.("pause", () => { actions.sync(); actions.reveal(); });
  videoEl?.addEventListener?.("ended", () => { actions.sync(); actions.reveal(); });
  videoEl?.addEventListener?.("volumechange", () => actions.sync());
}

function cinemaCtrlSyncNavButtons(nodes, opts, lang) {
  const prevLbl = t(lang, "prevChannel");
  const nextLbl = t(lang, "nextChannel");
  for (const btn of [nodes.prevBtn, nodes.edgePrev]) {
    btn.title = prevLbl;
    btn.setAttribute("aria-label", prevLbl);
  }
  for (const btn of [nodes.nextBtn, nodes.edgeNext]) {
    btn.title = nextLbl;
    btn.setAttribute("aria-label", nextLbl);
  }
  nodes.lastBtn.hidden = !opts.hasPreviousChannel?.();
  ktvIconSetButton(nodes.lastBtn, "history", "", {
    iconOnly: true, title: t(lang, "lastChannel"), ariaLabel: t(lang, "lastChannel"),
  });
}

function cinemaCtrlClearTimer(state) {
  if (state.timer) {
    clearTimeout(state.timer);
    state.timer = null;
  }
}

function cinemaCtrlHideOverlay(rootEl, videoEl, state) {
  cinemaCtrlClearTimer(state);
  if (cinemaCtrlShouldKeepVisible(state, videoEl)) { return; }
  state.visible = false;
  rootEl.classList?.remove("is-visible");
}

function cinemaCtrlScheduleHide(rootEl, videoEl, state, hideDelayMs) {
  cinemaCtrlClearTimer(state);
  if (!state.active || cinemaCtrlShouldKeepVisible(state, videoEl)) { return; }
  state.timer = setTimeout(() => cinemaCtrlHideOverlay(rootEl, videoEl, state), hideDelayMs);
}

function cinemaCtrlSyncAll(ctx) {
  const { rootEl, stageEl, videoEl, nodes, state, finePointer, opts } = ctx;
  const videoVisible = !videoEl || !videoEl.hidden;
  const useCustom = Boolean(finePointer() && opts.isHlsPlaying?.() && videoVisible);
  state.active = useCustom;
  cinemaCtrlApplyNativeControls(videoEl, stageEl, rootEl, useCustom);
  if (!useCustom) {
    cinemaCtrlClearTimer(state);
    state.visible = false;
    rootEl.classList?.remove("is-visible");
    return;
  }
  const lang = opts.getLang ? opts.getLang() : "ckb";
  cinemaCtrlSyncTopNodes(nodes, opts, lang);
  cinemaCtrlSyncAudioNodes(nodes, videoEl, lang);
  cinemaCtrlSyncRightNodes(nodes, opts, lang);
  cinemaCtrlSyncNavButtons(nodes, opts, lang);
}

/**
 * Create the custom on-video broadcast controls overlay controller.
 */
export function cinemaCtrlCreateController(opts = {}) {
  const rootEl = opts.rootEl || null;
  if (!rootEl) {
    return { sync() {}, reveal() {}, hide() {}, isActive: () => false, isVisible: () => false };
  }
  const stageEl = opts.stageEl || null;
  const videoEl = opts.videoEl || null;
  const hideDelayMs = opts.hideDelayMs || CINEMA_CTRL_HIDE_MS;
  const finePointer = typeof opts.isFinePointer === "function" ? opts.isFinePointer : cinemaCtrlIsFinePointer;
  const state = { active: false, visible: false, hoveringControls: false, timer: null };
  const nodes = cinemaCtrlBuildDom(rootEl, opts);
  const ctx = { rootEl, stageEl, videoEl, nodes, state, finePointer, opts };

  const hide = () => cinemaCtrlHideOverlay(rootEl, videoEl, state);
  const scheduleHide = () => cinemaCtrlScheduleHide(rootEl, videoEl, state, hideDelayMs);
  const reveal = () => {
    if (!state.active) { return; }
    state.visible = true;
    rootEl.classList?.add("is-visible");
    scheduleHide();
  };
  const sync = () => cinemaCtrlSyncAll(ctx);

  cinemaCtrlBindStageEvents({ stageEl, rootEl, videoEl, nodes, state, actions: { reveal, scheduleHide, sync }, opts });
  return { sync, reveal, hide, isActive: () => state.active, isVisible: () => state.visible };
}
