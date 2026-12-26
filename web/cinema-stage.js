/**
 * Cinema Player Stage UI controller:
 * - Zero-friction Idle Cinema Hero (1-click "▶ Resume [Last Channel + Live EPG]"
 *   CTA + 4 flagship/favorite quick-launch tiles).
 * - Centered tuning/buffering overlay & auto-hiding `LIVE · 1080p HD` signal pill.
 * - Actionable inline error recovery card ([↻ Retry], [▶ Try YouTube], [CH+ Next]).
 * - Mobile horizontal swipe-to-zap gestures.
 * Unique top-level prefix (`cinemaStage*`) for single-IIFE Tizen 5.0 bundling.
 */

import { normalizeSoraniDisplay } from "./normalize.js";
import { categoryLabel, channelDisplayName, channelSecondaryName, t, tFormat } from "./i18n.js";
import { computeProgrammeProgress, findNowAndNext, formatLocalTime, pickLocalizedField } from "./epg.js";
import { createChannelCrest, populateChannelCrest } from "./channel-grid.js";
import { classifyChannelRegion, getRegionFlagshipIds, normalizeMainRegion } from "./regions.js";
import { createIconSvg, ktvIconSetButton } from "./icons.js";
import { ambientGlowCreateController } from "./ambient-glow.js";
import { cinemaCtrlCreateController } from "./cinema-controls.js";

/**
 * Format signal telemetry string ("LIVE · 1080p HD", "LIVE · 720p HD", or "LIVE").
 */
export function cinemaStageFormatSignal(info, lang) {
  const liveWord = t(lang, "liveBadge");
  const height = Number(info?.height || 0);
  if (height >= 1080) {
    return `${liveWord} · ${height}p HD`;
  }
  if (height >= 720) {
    return `${liveWord} · 720p HD`;
  }
  if (height > 0) {
    return `${liveWord} · ${height}p`;
  }
  if (info?.mode === "youtube") {
    return `${liveWord} · YouTube`;
  }
  return liveWord;
}

function cinemaStagePushTile(picked, seen, ch, excludeId, limit) {
  if (!ch?.id || seen.has(ch.id) || picked.length >= limit) {
    return;
  }
  if (excludeId && ch.id === excludeId) {
    return;
  }
  seen.add(ch.id);
  picked.push(ch);
}

function cinemaStagePushFiltered(picked, seen, list, predicate, excludeId, limit) {
  for (const ch of list) {
    if (predicate(ch)) {
      cinemaStagePushTile(picked, seen, ch, excludeId, limit);
    }
  }
}

/**
 * Pick up to 4 quick-launch tiles prioritizing the active Main region's favorites & flagships.
 */
export function cinemaStageSelectFlagshipTiles(channels, favorites, excludeId = "", limit = 4, mainRegion = "kurdish") {
  const list = Array.isArray(channels) ? channels : [];
  const favSet = favorites instanceof Set ? favorites : new Set();
  const byId = new Map(list.map((c) => [c.id, c]));
  const main = normalizeMainRegion(mainRegion);
  const picked = [];
  const seen = new Set();

  cinemaStagePushFiltered(picked, seen, list, (ch) => favSet.has(ch.id) && (main === "kurdish" || classifyChannelRegion(ch) === main), excludeId, limit);
  for (const id of getRegionFlagshipIds(main)) {
    cinemaStagePushTile(picked, seen, byId.get(id), excludeId, limit);
  }
  cinemaStagePushFiltered(picked, seen, list, (ch) => classifyChannelRegion(ch) === main, excludeId, limit);
  cinemaStagePushFiltered(picked, seen, list, () => true, excludeId, limit);
  if (picked.length < limit && excludeId) {
    cinemaStagePushTile(picked, seen, byId.get(excludeId), "", limit);
  }
  return picked;
}

function cinemaStageNowTitle(epgByChannel, channelId, lang) {
  const { now } = findNowAndNext(epgByChannel?.get?.(channelId));
  return now ? normalizeSoraniDisplay(pickLocalizedField(now.titles, lang)) : "";
}

function cinemaStageBuildResumeBtn(channel, opts) {
  const lang = opts.getLang();
  const name = normalizeSoraniDisplay(channelDisplayName(channel, lang));
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "cinema-resume-btn";
  const labelSpan = document.createElement("span");
  labelSpan.textContent = tFormat(lang, "resumeWatching", { name });
  btn.appendChild(labelSpan);

  const liveTitle = cinemaStageNowTitle(opts.getEpgByChannel?.(), channel.id, lang);
  if (liveTitle) {
    const epgSpan = document.createElement("span");
    epgSpan.className = "cinema-resume-epg";
    epgSpan.textContent = `· ${liveTitle}`;
    btn.appendChild(epgSpan);
  }
  const playIco = createIconSvg("play", "ktv-ico cinema-resume-icon");
  if (playIco) {
    btn.appendChild(playIco);
  }
  btn.addEventListener("click", () => opts.onSelectChannel?.(channel));
  return btn;
}

function cinemaStageBuildTile(channel, opts) {
  const lang = opts.getLang();
  const primary = normalizeSoraniDisplay(channelDisplayName(channel, lang));
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "cinema-hero-tile";
  btn.dataset.channelId = channel.id;

  const textWrap = document.createElement("span");
  textWrap.className = "cinema-hero-tile-text";
  const nameEl = document.createElement("bdi");
  nameEl.className = "cinema-hero-tile-name";
  nameEl.textContent = primary;
  const subEl = document.createElement("span");
  subEl.className = "cinema-hero-tile-sub";
  const liveTitle = cinemaStageNowTitle(opts.getEpgByChannel?.(), channel.id, lang);
  subEl.textContent = liveTitle || categoryLabel(lang, channel.category);
  textWrap.append(nameEl, subEl);

  btn.append(createChannelCrest(channel, primary), textWrap);
  btn.addEventListener("click", () => opts.onSelectChannel?.(channel));
  return btn;
}

function cinemaStageRenderHeroDom(els, opts) {
  if (!els.hero || !els.heroActions) { return; }
  const channels = opts.getChannels?.() || [];
  const resumeCh = opts.getResumeChannel?.() || null;
  const mainRegion = opts.getMainRegion ? opts.getMainRegion() : "kurdish";
  const tiles = cinemaStageSelectFlagshipTiles(channels, opts.getFavorites?.(), resumeCh?.id || "", 4, mainRegion);
  const frag = document.createDocumentFragment();
  if (resumeCh) {
    frag.appendChild(cinemaStageBuildResumeBtn(resumeCh, opts));
  }
  if (tiles.length) {
    const grid = document.createElement("div");
    grid.className = "cinema-hero-tiles";
    for (const ch of tiles) {
      grid.appendChild(cinemaStageBuildTile(ch, opts));
    }
    frag.appendChild(grid);
  }
  els.heroActions.replaceChildren(frag);
  els.hero.classList.toggle("is-idle-empty", !resumeCh && !tiles.length);
}

function cinemaStageBuildErrorButtons(channel, lang, actions, msgKey) {
  const frag = document.createDocumentFragment();
  const makeBtn = (iconName, label, cls, fn) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = cls;
    ktvIconSetButton(btn, iconName, label);
    btn.addEventListener("click", fn);
    return btn;
  };
  frag.appendChild(makeBtn("retry", t(lang, "retryBtn"), "pill-btn active", () => actions.onRetry?.()));
  const canTryYt = Boolean(
    channel?.youtube?.channel_id && msgKey !== "youtubeOffline" && channel.youtube.live_now !== false
  );
  if (canTryYt) {
    frag.appendChild(makeBtn("play", t(lang, "tryYoutubeBtn"), "action-btn", () => actions.onTryYoutube?.(channel)));
  }
  frag.appendChild(makeBtn("chevronRight", t(lang, "nextChannelShort"), "action-btn", () => actions.onNext?.()));
  if (typeof actions.onReportBroken === "function" && channel) {
    const reportBtn = makeBtn("info", t(lang, "reportBrokenBtn"), "action-btn", () => {
      actions.onReportBroken(channel, actions.errorCode || "");
      reportBtn.disabled = true;
      reportBtn.textContent = t(lang, "reportSentBtn");
    });
    frag.appendChild(reportBtn);
  }
  return frag;
}

function cinemaStageBindSwipe(stageEl, onZap) {
  if (!stageEl?.addEventListener || typeof onZap !== "function") { return; }
  let startX = 0;
  let startY = 0;
  stageEl.addEventListener("touchstart", (evt) => {
    const touch = evt.touches?.[0];
    if (touch) { startX = touch.clientX; startY = touch.clientY; }
  }, { passive: true });
  stageEl.addEventListener("touchend", (evt) => {
    const touch = evt.changedTouches?.[0];
    if (!touch) { return; }
    const dx = touch.clientX - startX;
    const dy = touch.clientY - startY;
    if (Math.abs(dx) < 60 || Math.abs(dx) <= Math.abs(dy) * 1.5) { return; }
    const isRtl = typeof document !== "undefined" && document.documentElement?.dir === "rtl";
    const forward = isRtl ? dx > 0 : dx < 0;
    onZap(forward ? 1 : -1);
  }, { passive: true });
}

function cinemaStageApplyIdle(els, opts) {
  if (els.hero) { els.hero.hidden = false; }
  if (els.placeholder) { els.placeholder.hidden = false; }
  if (els.tuningOverlay) { els.tuningOverlay.hidden = true; }
  if (els.signalPill) { els.signalPill.hidden = true; }
  if (els.errorCard) { els.errorCard.hidden = true; }
  cinemaStageRenderHeroDom(els, opts);
}

function cinemaStageApplyLoading(els, phase, channel, lang) {
  if (els.errorCard) { els.errorCard.hidden = true; }
  if (els.tuningText) {
    const name = channel ? normalizeSoraniDisplay(channelDisplayName(channel, lang)) : "";
    els.tuningText.textContent = phase === "tuning" && name
      ? tFormat(lang, "tuningChannel", { name })
      : t(lang, "bufferingStream");
  }
  if (els.tuningOverlay) { els.tuningOverlay.hidden = false; }
}

function cinemaStageApplyPlaying(els, stageState, lang, scheduleFade) {
  if (els.tuningOverlay) { els.tuningOverlay.hidden = true; }
  if (els.errorCard) { els.errorCard.hidden = true; }
  if (els.signalPill && els.signalText) {
    els.signalText.textContent = cinemaStageFormatSignal(stageState.lastTelemetry, lang);
    els.signalPill.hidden = false;
    scheduleFade();
  }
}

function cinemaStageRenderErrorCard(els, msgKey, channel, opts, errorCode = "") {
  if (els.tuningOverlay) { els.tuningOverlay.hidden = true; }
  if (els.signalPill) { els.signalPill.hidden = true; }
  if (els.status) { els.status.hidden = true; }
  if (!els.errorCard || !els.errorText || !els.errorActions) { return; }
  const lang = opts.getLang();
  if (els.errorCode) {
    els.errorCode.textContent = errorCode || "";
    els.errorCode.hidden = !errorCode;
  }
  els.errorText.textContent = t(lang, msgKey || "streamError");
  els.errorActions.replaceChildren(
    cinemaStageBuildErrorButtons(channel, lang, {
      onRetry: opts.onRetry,
      onTryYoutube: opts.onTryYoutube,
      onNext: () => opts.onZap?.(1),
      onReportBroken: opts.onReportBroken,
      errorCode,
    }, msgKey)
  );
  els.errorCard.hidden = false;
  els.errorActions.querySelector?.("button")?.focus?.();
}

/** Render Now/Next EPG text, semantic `<progress>`, and localized `<desc>` in the player dock. */
export function cinemaStageRenderDockEpg(dockEls, epgByChannel, channelId, lang) {
  const { now, next } = findNowAndNext(epgByChannel?.get?.(channelId));
  if (!now && !next) {
    dockEls.nowEpg.textContent = t(lang, "noEpg");
    dockEls.nextEpg.textContent = "";
    if (dockEls.nowEpgProgress) { dockEls.nowEpgProgress.hidden = true; }
    if (dockEls.nowEpgDesc) { dockEls.nowEpgDesc.hidden = true; }
    return;
  }
  if (now) {
    const prefix = document.createElement("span");
    prefix.textContent = `${t(lang, "nowPlaying")}: `;
    const timeBdi = document.createElement("bdi");
    timeBdi.setAttribute("dir", "ltr");
    timeBdi.textContent = `${formatLocalTime(now.startMs)}–${formatLocalTime(now.stopMs)}`;
    const titleBdi = document.createElement("bdi");
    titleBdi.textContent = ` ${normalizeSoraniDisplay(pickLocalizedField(now.titles, lang))}`;
    dockEls.nowEpg.replaceChildren(prefix, timeBdi, titleBdi);
  } else {
    dockEls.nowEpg.textContent = "";
  }
  dockEls.nextEpg.textContent = next
    ? `${t(lang, "upNext")}: ${formatLocalTime(next.startMs)} ${pickLocalizedField(next.titles, lang)}`
    : "";
  const pct = computeProgrammeProgress(now);
  if (dockEls.nowEpgProgress) {
    dockEls.nowEpgProgress.hidden = pct === null;
    if (pct !== null) { dockEls.nowEpgProgress.value = pct; }
  }
  const desc = now ? pickLocalizedField(now.descs, lang) : "";
  if (dockEls.nowEpgDesc) {
    dockEls.nowEpgDesc.textContent = normalizeSoraniDisplay(desc);
    dockEls.nowEpgDesc.hidden = !desc;
  }
}

function cinemaStageRenderDockCrest(crestEl, ch, primaryName) {
  if (!crestEl) { return; }
  populateChannelCrest(crestEl, ch, primaryName, "now-crest");
  crestEl.hidden = false;
}

function cinemaStageRenderDockSources(dockEls, ch, ctx) {
  const isFav = ctx.favorites.has(ch.id);
  const favLabel = t(ctx.lang, isFav ? "favoriteRemove" : "favoriteAdd");
  dockEls.favActiveBtn.hidden = false;
  dockEls.favActiveBtn.classList?.toggle?.("is-favorited", isFav);
  ktvIconSetButton(dockEls.favActiveBtn, isFav ? "starFilled" : "star", "", {
    iconOnly: true, title: favLabel, ariaLabel: favLabel,
  });

  const ytLive = Boolean(ch.youtube?.channel_id && ch.youtube.live_now === true);
  const hasBoth = Boolean(ctx.canPlayHls(ch) && ytLive && ctx.activeMode !== "none");
  dockEls.switchSourceBtn.hidden = !hasBoth;
  if (hasBoth) {
    dockEls.switchSourceBtn.textContent = t(ctx.lang, ctx.activeMode === "youtube" ? "switchToHls" : "switchToYoutube");
  }
  dockEls.openYoutubeLink.hidden = !ytLive;
  if (ytLive) {
    dockEls.openYoutubeLink.href = `https://www.youtube.com/channel/${encodeURIComponent(ch.youtube.channel_id)}/live`;
    ktvIconSetButton(dockEls.openYoutubeLink, "external", t(ctx.lang, "openYoutube"));
  }
}

/** Render active channel crest, titles, source actions, and EPG in the stream control dock. */
export function cinemaStageRenderDockHeader(dockEls, ch, ctx) {
  if (!ch) {
    dockEls.nowTitle.textContent = t(ctx.lang, "appTitle");
    dockEls.nowSecondary.textContent = "";
    dockEls.nowEpg.textContent = "";
    dockEls.nextEpg.textContent = "";
    for (const node of [dockEls.nowChannelCrest, dockEls.nowEpgProgress, dockEls.nowEpgDesc, dockEls.switchSourceBtn, dockEls.openYoutubeLink, dockEls.favActiveBtn]) {
      if (node) { node.hidden = true; }
    }
    return;
  }
  const primary = normalizeSoraniDisplay(channelDisplayName(ch, ctx.lang));
  dockEls.nowTitle.textContent = primary;
  dockEls.nowSecondary.textContent = normalizeSoraniDisplay(channelSecondaryName(ch, ctx.lang));
  cinemaStageRenderDockCrest(dockEls.nowChannelCrest, ch, primary);
  cinemaStageRenderDockSources(dockEls, ch, ctx);
  cinemaStageRenderDockEpg(dockEls, ctx.epgByChannel, ch.id, ctx.lang);
}

function cinemaStageScheduleFade(els, stageState, hideMs) {
  if (stageState.signalTimer) { clearTimeout(stageState.signalTimer); }
  els.signalPill?.classList?.remove("is-faded");
  stageState.signalTimer = setTimeout(() => {
    els.signalPill?.classList?.add("is-faded");
  }, hideMs || 4500);
}

function cinemaStageApplyPhase(els, stageState, phase, channel, opts) {
  const lang = opts.getLang();
  stageState.phase = phase;
  stageState.channel = channel || null;
  stageState.isPlaying = phase === "playing";
  if (phase !== "error") { stageState.errorKey = ""; }
  if (phase === "idle") { cinemaStageApplyIdle(els, opts); return; }
  if (els.hero) { els.hero.hidden = true; }
  if (els.placeholder) { els.placeholder.hidden = true; }
  if (phase === "tuning" || phase === "buffering") {
    cinemaStageApplyLoading(els, phase, channel, lang);
  } else if (phase === "playing") {
    cinemaStageApplyPlaying(els, stageState, lang, () => cinemaStageScheduleFade(els, stageState, opts.signalHideMs));
  }
}

function cinemaStageRefreshLocale(els, stageState, opts) {
  const lang = opts.getLang();
  if (stageState.errorKey && els.errorCard && !els.errorCard.hidden) {
    cinemaStageRenderErrorCard(els, stageState.errorKey, stageState.errorChannel, opts, stageState.errorCode);
    return;
  }
  if (stageState.phase === "tuning" || stageState.phase === "buffering") {
    cinemaStageApplyLoading(els, stageState.phase, stageState.channel, lang);
  } else if (stageState.isPlaying && els.signalText) {
    els.signalText.textContent = cinemaStageFormatSignal(stageState.lastTelemetry, lang);
  } else if (stageState.phase === "idle") {
    cinemaStageRenderHeroDom(els, opts);
  }
}

function cinemaStageBuildControls(els, stageState, opts) {
  return cinemaCtrlCreateController({
    rootEl: els.controlsRoot, stageEl: els.stage, videoEl: els.video,
    getLang: opts.getLang, getActiveChannel: opts.getResumeChannel,
    getChannels: opts.getChannels, getFavorites: opts.getFavorites,
    getEpgByChannel: opts.getEpgByChannel, getQualityLevels: opts.getQualityLevels,
    getCapabilities: opts.getCapabilities, isHlsPlaying: opts.isHlsPlaying,
    hasPreviousChannel: opts.hasPreviousChannel,
    getSignalText: () => cinemaStageFormatSignal(stageState.lastTelemetry, opts.getLang()),
    onTogglePlay: opts.onTogglePlay, onToggleMute: opts.onToggleMute,
    onSetVolume: opts.onSetVolume, onZap: opts.onZap, onLastChannel: opts.onLastChannel,
    onToggleFavorite: opts.onToggleFavorite, onOpenGuide: opts.onOpenGuide,
    onToggleQuality: opts.onToggleQuality, onAirPlay: opts.onAirPlay,
    onCast: opts.onCast, onTogglePip: opts.onTogglePip,
    onToggleTheater: opts.onToggleTheater, onOpenSettings: opts.onOpenSettings,
    onToggleFullscreen: opts.onToggleFullscreen,
  });
}

function cinemaStageSyncOverlays(ambient, controls, phase, isHls) {
  controls.sync();
  if (phase === "playing" && isHls) {
    ambient.start();
    controls.reveal();
    return;
  }
  if (phase !== "buffering") {
    ambient.stop();
  }
}

function cinemaStageNormalizeEls(raw = {}) {
  return {
    stage: raw.stage || raw.playerStage, hero: raw.hero || raw.cinemaHero,
    heroActions: raw.heroActions, placeholder: raw.placeholder || raw.playerPlaceholder,
    tuningOverlay: raw.tuningOverlay, tuningText: raw.tuningText,
    signalPill: raw.signalPill, signalText: raw.signalText,
    status: raw.status || raw.playerStatus, errorCard: raw.errorCard, errorCode: raw.errorCode,
    errorText: raw.errorText, errorActions: raw.errorActions,
    ambientCanvas: raw.ambientCanvas, controlsRoot: raw.controlsRoot || raw.cinemaControlsRoot,
    video: raw.video,
  };
}

/**
 * Create the Cinema Stage controller for Hero, Spinner, Signal Pill, Ambient Glow, Controls & Swipe.
 */
export function cinemaStageCreateController(opts) {
  const els = cinemaStageNormalizeEls(opts.els);
  const stageState = {
    signalTimer: null, lastTelemetry: null, isPlaying: false,
    phase: "idle", channel: null, errorKey: "", errorChannel: null, errorCode: "",
  };
  const ambient = ambientGlowCreateController({ canvasEl: els.ambientCanvas, stageEl: els.stage, videoEl: els.video });
  const controls = cinemaStageBuildControls(els, stageState, opts);
  const scheduleFade = () => cinemaStageScheduleFade(els, stageState, opts.signalHideMs);
  const revealSignal = () => {
    if (stageState.isPlaying && els.signalPill && !els.signalPill.hidden) { scheduleFade(); }
    controls.reveal();
  };

  if (els.stage?.addEventListener) {
    els.stage.addEventListener("mousemove", revealSignal, { passive: true });
    els.stage.addEventListener("touchstart", revealSignal, { passive: true });
  }
  cinemaStageBindSwipe(els.stage, opts.onZap);

  return {
    renderHero: () => cinemaStageRenderHeroDom(els, opts),
    setPlaybackState: (phase, ch) => {
      cinemaStageApplyPhase(els, stageState, phase, ch, opts);
      cinemaStageSyncOverlays(ambient, controls, phase, Boolean(opts.isHlsPlaying?.()));
    },
    updateTelemetry: (info) => {
      stageState.lastTelemetry = info || null;
      if (stageState.isPlaying) { cinemaStageApplyPlaying(els, stageState, opts.getLang(), scheduleFade); }
      controls.sync();
    },
    showError: (msgKey, ch, errorCode = "") => {
      stageState.isPlaying = false;
      stageState.phase = "error";
      stageState.errorKey = msgKey || "streamError";
      stageState.errorChannel = ch || null;
      stageState.errorCode = errorCode || "";
      ambient.stop();
      controls.sync();
      cinemaStageRenderErrorCard(els, stageState.errorKey, stageState.errorChannel, opts, stageState.errorCode);
    },
    hideError: () => { stageState.errorKey = ""; if (els.errorCard) { els.errorCard.hidden = true; } },
    refreshLocale: () => { cinemaStageRefreshLocale(els, stageState, opts); controls.sync(); },
    syncControls: () => controls.sync(),
    stopAmbient: () => ambient.stop(),
    revealSignal,
    getLastTelemetry: () => stageState.lastTelemetry,
  };
}
