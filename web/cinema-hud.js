/**
 * Top-Anchored Fullscreen Broadcast HUD (`#cinema-hud-bar`, z-index: 52),
 * Translucent Fullscreen Guide Drawer (`#cinema-guide-drawer`, z-index: 56),
 * Quality level popover, Safari AirPlay, PiP, Sleep Timer, and Theater Mode.
 * Unique top-level prefix (`cinemaHud*`) for single-IIFE Tizen 5.0 bundling.
 */

import { normalizeSoraniDisplay } from "./normalize.js";
import { channelDisplayName, t, tFormat } from "./i18n.js";
import { computeProgrammeProgress, findNowAndNext, formatLocalTime, pickLocalizedField } from "./epg.js";
import { createChannelCrest, formatChannelNumber } from "./channel-grid.js";
import { cinemaStageFormatSignal } from "./cinema-stage.js";
import { USER_PREF_KEYS, userPrefsApplyBodyMode, userPrefsLoadFlag } from "./user-prefs.js";
import { modalA11yCreateFocusManager, modalA11yGetFocusable, modalA11yTrapFocus } from "./modal-a11y.js";
import { ktvIconSetButton } from "./icons.js";
import { settingsViewCreateController } from "./settings-view.js";

const CINEMA_HUD_SLEEP_STEPS = [0, 30, 60, 90];

function cinemaHudMakeBtn(label, cls, onClick, title = "", iconName = "") {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = cls;
  ktvIconSetButton(btn, iconName, label, {
    iconOnly: Boolean(iconName && !label),
    title,
    ariaLabel: title || label,
  });
  btn.addEventListener("click", onClick);
  return btn;
}

function cinemaHudAppendEpg(copy, channelId, opts, lang) {
  const { now, next } = findNowAndNext(opts.getEpgByChannel?.().get(channelId), opts.getNowMs?.());
  if (!now && !next) { return; }
  const epgLine = document.createElement("div");
  epgLine.className = "cinema-hud-epg";
  if (now) {
    const timeBdi = document.createElement("bdi");
    timeBdi.setAttribute("dir", "ltr");
    timeBdi.textContent = `${formatLocalTime(now.startMs)}–${formatLocalTime(now.stopMs)}`;
    const nowTitle = document.createElement("bdi");
    nowTitle.textContent = ` ${normalizeSoraniDisplay(pickLocalizedField(now.titles, lang))}`;
    epgLine.append(timeBdi, nowTitle);
  }
  if (next) {
    const nextSpan = document.createElement("span");
    nextSpan.textContent = `${now ? " · " : ""}${t(lang, "upNext")}: ${normalizeSoraniDisplay(pickLocalizedField(next.titles, lang))}`;
    epgLine.appendChild(nextSpan);
  }
  copy.appendChild(epgLine);
  const pct = computeProgrammeProgress(now, opts.getNowMs?.());
  if (pct !== null) {
    const bar = document.createElement("progress");
    bar.className = "epg-progress";
    bar.max = 100;
    bar.value = pct;
    copy.appendChild(bar);
  }
}

function cinemaHudBuildMainInfo(ch, opts, lang) {
  const main = document.createElement("div");
  main.className = "cinema-hud-main";
  const primary = normalizeSoraniDisplay(channelDisplayName(ch, lang));
  const copy = document.createElement("div");
  copy.className = "cinema-hud-copy";

  const top = document.createElement("div");
  top.className = "cinema-hud-top";
  const titleEl = document.createElement("bdi");
  titleEl.className = "cinema-hud-title";
  titleEl.textContent = primary;
  const badge = document.createElement("span");
  badge.className = "cinema-hud-badge";
  badge.textContent = cinemaStageFormatSignal(opts.getTelemetry?.(), lang);
  const clock = document.createElement("span");
  clock.className = "cinema-hud-clock";
  clock.setAttribute("dir", "ltr");
  clock.textContent = formatLocalTime(opts.getNowMs ? opts.getNowMs() : Date.now());
  top.append(titleEl, badge, clock);
  copy.appendChild(top);

  cinemaHudAppendEpg(copy, ch.id, opts, lang);
  main.append(createChannelCrest(ch, primary), copy);
  return main;
}

function cinemaHudRenderBar(hudEl, opts, actions) {
  const ch = opts.getActiveChannel?.();
  if (!hudEl || !ch) { return; }
  const lang = opts.getLang();
  const actionRow = document.createElement("div");
  actionRow.className = "cinema-hud-actions";
  const prevBtn = cinemaHudMakeBtn("CH−", "zap-btn", () => opts.onZap?.(-1), t(lang, "prevChannel"));
  prevBtn.setAttribute("dir", "ltr");
  actionRow.appendChild(prevBtn);
  if (opts.hasPreviousChannel?.()) {
    actionRow.appendChild(cinemaHudMakeBtn("", "zap-btn", () => opts.onLastChannel?.(), t(lang, "lastChannel"), "history"));
  }
  const nextBtn = cinemaHudMakeBtn("CH+", "zap-btn", () => opts.onZap?.(1), t(lang, "nextChannel"));
  nextBtn.setAttribute("dir", "ltr");
  actionRow.appendChild(nextBtn);
  actionRow.appendChild(cinemaHudMakeBtn(t(lang, "guideDrawerBtn"), "action-btn", actions.openGuide, "", "menu"));
  actionRow.appendChild(cinemaHudMakeBtn(t(lang, "epgGuideBtn"), "action-btn", () => opts.onOpenEpg?.(), "", "guide"));
  actionRow.appendChild(cinemaHudMakeBtn("", "action-btn", () => opts.onExitFullscreen?.(), t(lang, "fullscreenExit"), "exitFullscreen"));
  hudEl.replaceChildren(cinemaHudBuildMainInfo(ch, opts, lang), actionRow);
}

function cinemaHudRenderGuideDrawer(drawerEl, opts, closeDrawer) {
  if (!drawerEl) { return; }
  const lang = opts.getLang();
  const channels = opts.getChannels?.() || [];
  const activeId = opts.getActiveChannel?.()?.id || "";

  const head = document.createElement("div");
  head.className = "drawer-head";
  const h2 = document.createElement("h2");
  h2.textContent = t(lang, "guideDrawerTitle");
  head.append(h2, cinemaHudMakeBtn(t(lang, "closeBtn"), "action-btn", closeDrawer));

  const body = document.createElement("div");
  body.className = "drawer-body";
  const frag = document.createDocumentFragment();
  channels.forEach((ch, idx) => {
    const primary = normalizeSoraniDisplay(channelDisplayName(ch, lang));
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = ch.id === activeId ? "guide-drawer-row is-playing" : "guide-drawer-row";
    btn.dataset.channelId = ch.id;
    const num = document.createElement("span");
    num.className = "channel-num";
    num.setAttribute("dir", "ltr");
    num.textContent = formatChannelNumber(idx);
    const bodyCol = document.createElement("span");
    bodyCol.className = "channel-row-body";
    const nameEl = document.createElement("bdi");
    nameEl.className = "channel-row-name";
    nameEl.textContent = primary;
    bodyCol.appendChild(nameEl);
    btn.append(num, createChannelCrest(ch, primary), bodyCol);
    btn.addEventListener("click", () => {
      closeDrawer();
      opts.onSelectChannel?.(ch);
    });
    frag.appendChild(btn);
  });
  body.appendChild(frag);
  drawerEl.setAttribute("aria-label", t(lang, "guideDrawerTitle"));
  drawerEl.replaceChildren(head, body);
}

function cinemaHudFormatLevelLabel(level, lang) {
  if (level.index === -1) {
    return t(lang, "qualityAuto");
  }
  if (level.height >= 720) {
    return `${level.height}p HD`;
  }
  return level.height > 0 ? `${level.height}p` : `${Math.round((level.bitrate || 0) / 1000)} kbps`;
}

function cinemaHudRenderQualityMenu(els, hudState, levels, lang, onPick) {
  if (!els.qualityWrap || !els.qualityBtn || !els.qualityPopover) { return; }
  if (!levels.length) {
    cinemaHudCloseQuality(els, hudState);
    els.qualityWrap.hidden = true;
    els.qualityPopover.hidden = true;
    els.qualityBtn.setAttribute("aria-expanded", "false");
    return;
  }
  els.qualityWrap.hidden = false;
  const active = levels.find((l) => l.active) || levels[0];
  const qLabel = active.index === -1
    ? `HD · ${t(lang, "qualityAuto")}`
    : cinemaHudFormatLevelLabel(active, lang);
  ktvIconSetButton(els.qualityBtn, "quality", qLabel, { title: t(lang, "qualityBtn") });

  const frag = document.createDocumentFragment();
  for (const lv of levels) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = lv.active ? "quality-option active" : "quality-option";
    btn.setAttribute("role", "menuitemradio");
    btn.setAttribute("aria-checked", String(Boolean(lv.active)));
    btn.textContent = cinemaHudFormatLevelLabel(lv, lang);
    btn.addEventListener("click", () => onPick(lv.index));
    frag.appendChild(btn);
  }
  els.qualityPopover.replaceChildren(frag);
}

function cinemaHudSyncSleepBtn(btn, remainingMins, lang) {
  if (!btn) { return; }
  const active = remainingMins > 0;
  btn.classList.toggle("active", active);
  btn.setAttribute("aria-pressed", String(active));
  const text = active ? tFormat(lang, "sleepMinutes", { mins: remainingMins }) : t(lang, "sleepBtn");
  const title = active
    ? `${t(lang, "sleepBtn")}: ${tFormat(lang, "sleepMinutes", { mins: remainingMins })}`
    : `${t(lang, "sleepBtn")}: ${t(lang, "sleepOff")}`;
  ktvIconSetButton(btn, "sleep", text, { title, ariaLabel: title });
}

function cinemaHudSyncDockCapabilities(els, videoEl, isHlsPlaying) {
  if (els.airplayBtn) {
    const canAirplay = Boolean(isHlsPlaying && typeof videoEl?.webkitShowPlaybackTargetPicker === "function");
    els.airplayBtn.hidden = !canAirplay;
  }
  if (els.pipBtn) {
    const canPip = Boolean(
      isHlsPlaying &&
      typeof document !== "undefined" &&
      document.pictureInPictureEnabled &&
      typeof videoEl?.requestPictureInPicture === "function"
    );
    els.pipBtn.hidden = !canPip;
  }
}

function cinemaHudTogglePip(videoEl) {
  if (!videoEl || typeof document === "undefined") { return; }
  if (document.pictureInPictureElement && typeof document.exitPictureInPicture === "function") {
    Promise.resolve(document.exitPictureInPicture()).catch(() => {});
  } else if (typeof videoEl.requestPictureInPicture === "function") {
    Promise.resolve(videoEl.requestPictureInPicture()).catch(() => {});
  }
}

function cinemaHudSetSleep(hudState, els, opts, nextStep, settingsView) {
  if (hudState.sleepInterval) {
    clearInterval(hudState.sleepInterval);
    hudState.sleepInterval = null;
  }
  const cleanStep = CINEMA_HUD_SLEEP_STEPS.includes(Number(nextStep)) ? Number(nextStep) : 0;
  hudState.sleepStep = cleanStep;
  hudState.sleepRemaining = cleanStep;
  cinemaHudSyncSleepBtn(els.sleepBtn, hudState.sleepRemaining, opts.getLang());
  settingsView?.sync?.(opts.getLang(), hudState.sleepStep, opts.getSettingsSummary?.());
  if (cleanStep <= 0) { return 0; }
  hudState.sleepInterval = setInterval(() => {
    hudState.sleepRemaining -= 1;
    cinemaHudSyncSleepBtn(els.sleepBtn, hudState.sleepRemaining, opts.getLang());
    if (hudState.sleepRemaining <= 0) {
      clearInterval(hudState.sleepInterval);
      hudState.sleepInterval = null;
      hudState.sleepStep = 0;
      settingsView?.sync?.(opts.getLang(), 0, opts.getSettingsSummary?.());
      opts.onSleepExpire?.();
    }
  }, opts.sleepTickMs || 60000);
  return cleanStep;
}

function cinemaHudCycleSleep(hudState, els, opts, settingsView) {
  const curIdx = CINEMA_HUD_SLEEP_STEPS.indexOf(hudState.sleepStep);
  const nextStep = CINEMA_HUD_SLEEP_STEPS[(curIdx + 1) % CINEMA_HUD_SLEEP_STEPS.length];
  return cinemaHudSetSleep(hudState, els, opts, nextStep, settingsView);
}

function cinemaHudMakeDialogKeyHandler(isOpenFn, dialogEl, closeFn) {
  return (evt) => {
    if (!isOpenFn()) { return; }
    if (evt.key === "Escape") { evt.preventDefault?.(); closeFn(); return; }
    modalA11yTrapFocus(evt, dialogEl);
  };
}

function cinemaHudCreateGuideSub(els, opts, hudState, focusMgr) {
  const close = () => {
    if (!hudState.guideOpen) { return false; }
    hudState.guideOpen = false;
    if (els.guideDrawer) { els.guideDrawer.hidden = true; els.guideDrawer.replaceChildren(); }
    document.removeEventListener("keydown", onKeydown);
    focusMgr.restore(els.fullscreenBtn);
    return true;
  };
  const onKeydown = cinemaHudMakeDialogKeyHandler(() => hudState.guideOpen, els.guideDrawer, close);
  const open = () => {
    if (!els.guideDrawer) { return; }
    const wasOpen = hudState.guideOpen;
    if (!wasOpen) { focusMgr.capture(); }
    hudState.guideOpen = true;
    els.guideDrawer.hidden = false;
    cinemaHudRenderGuideDrawer(els.guideDrawer, opts, close);
    if (!wasOpen) {
      document.addEventListener("keydown", onKeydown);
      modalA11yGetFocusable(els.guideDrawer)[0]?.focus?.();
    }
  };
  return { open, close };
}

function cinemaHudToggleSettingsPopover(els, hudState, open, onKeydown, focusMgr, settingsView) {
  hudState.settingsOpen = open;
  if (els.settingsPopover) { els.settingsPopover.hidden = !open; }
  settingsView?.setBackdrop?.(open);
  els.settingsBtn?.setAttribute?.("aria-expanded", String(open));
  if (open) {
    focusMgr.capture();
    document.addEventListener("keydown", onKeydown);
    modalA11yGetFocusable(els.settingsPopover)[0]?.focus?.();
    return true;
  }
  document.removeEventListener("keydown", onKeydown);
  focusMgr.restore(els.settingsBtn);
  return true;
}

function cinemaHudCreateSettingsSub(els, hudState, opts, settingsView) {
  const focusMgr = modalA11yCreateFocusManager();
  const close = () => (hudState.settingsOpen ? cinemaHudToggleSettingsPopover(els, hudState, false, onKeydown, focusMgr, settingsView) : false);
  const onKeydown = cinemaHudMakeDialogKeyHandler(() => hudState.settingsOpen, els.settingsPopover, close);
  const open = (tabId) => {
    if (!els.settingsPopover) { return; }
    if (tabId) { settingsView?.setTab?.(tabId); }
    settingsView?.sync?.(opts.getLang(), hudState.sleepStep, opts.getSettingsSummary?.());
    if (!hudState.settingsOpen) {
      cinemaHudCloseQuality(els, hudState);
      cinemaHudToggleSettingsPopover(els, hudState, true, onKeydown, focusMgr, settingsView);
    }
    opts.onSettingsOpen?.(settingsView?.getTab?.() || "general");
  };
  const toggle = () => (hudState.settingsOpen ? close() : open());
  els.settingsBtn?.addEventListener("click", (evt) => { evt?.stopPropagation?.(); toggle(); });
  els.settingsCloseBtn?.addEventListener("click", close);
  return { open, close, toggle };
}

function cinemaHudApplyTheater(els, hudState, enabled, persist) {
  hudState.theaterMode = userPrefsApplyBodyMode("theater-mode", els.theaterBtn, USER_PREF_KEYS.theaterMode, enabled, persist);
}

function cinemaHudToggleQuality(els, hudState, settings) {
  if (!els.qualityPopover || els.qualityWrap?.hidden) { return false; }
  hudState.qualityOpen = !hudState.qualityOpen;
  if (hudState.qualityOpen) { settings?.close?.(); }
  els.qualityPopover.hidden = !hudState.qualityOpen;
  els.qualityBtn?.setAttribute?.("aria-expanded", String(hudState.qualityOpen));
  if (hudState.qualityOpen) {
    els.qualityPopover.querySelector?.(".quality-option")?.focus?.();
  }
  return hudState.qualityOpen;
}

function cinemaHudBindControls(els, hudState, opts, settings, settingsView) {
  els.qualityBtn?.addEventListener("click", () => cinemaHudToggleQuality(els, hudState, settings));
  if (typeof document !== "undefined" && document.addEventListener) {
    document.addEventListener("click", (evt) => {
      if (hudState.qualityOpen && !els.qualityWrap?.contains?.(evt.target) && !els.qualityPopover?.contains?.(evt.target)) {
        cinemaHudCloseQuality(els, hudState);
      }
      if (hudState.settingsOpen && !els.settingsPopover?.contains?.(evt.target) && !els.settingsBtn?.contains?.(evt.target)) {
        settings.close();
      }
    });
  }
  els.airplayBtn?.addEventListener("click", () => opts.onAirPlay?.());
  els.pipBtn?.addEventListener("click", () => cinemaHudTogglePip(opts.getVideoEl?.()));
  els.sleepBtn?.addEventListener("click", () => cinemaHudCycleSleep(hudState, els, opts, settingsView));
  els.theaterBtn?.addEventListener("click", () => cinemaHudApplyTheater(els, hudState, !hudState.theaterMode, true));
}

function cinemaHudCloseQuality(els, hudState) {
  if (!hudState.qualityOpen) { return false; }
  hudState.qualityOpen = false;
  if (els.qualityPopover) { els.qualityPopover.hidden = true; }
  els.qualityBtn?.setAttribute("aria-expanded", "false");
  return true;
}

function cinemaHudHideBar(els, hudState) {
  if (hudState.hudTimer) { clearTimeout(hudState.hudTimer); hudState.hudTimer = null; }
  els.hudBar?.classList?.add("is-hidden");
  document.body?.classList?.remove("hud-visible");
}

function cinemaHudDisplayBar(els, hudState, opts, guide) {
  if (!els.hudBar || !opts.isFullscreen?.() || !opts.getActiveChannel?.()) { return; }
  cinemaHudRenderBar(els.hudBar, opts, { openGuide: guide.open });
  els.hudBar.hidden = false;
  els.hudBar.classList.remove("is-hidden");
  document.body?.classList?.add("hud-visible");
  if (hudState.hudTimer) { clearTimeout(hudState.hudTimer); }
  hudState.hudTimer = setTimeout(() => cinemaHudHideBar(els, hudState), opts.hudHideMs || 4500);
}

function cinemaHudSyncState(els, hudState, opts, guide, settingsView) {
  const lang = opts.getLang();
  cinemaHudRenderQualityMenu(els, hudState, opts.getQualityLevels?.() || [], lang, (idx) => {
    opts.onSelectQuality?.(idx);
    cinemaHudCloseQuality(els, hudState);
    cinemaHudSyncState(els, hudState, opts, guide, settingsView);
  });
  cinemaHudSyncDockCapabilities(els, opts.getVideoEl?.(), opts.isHlsPlaying?.());
  cinemaHudSyncSleepBtn(els.sleepBtn, hudState.sleepRemaining, lang);
  settingsView?.sync?.(lang, hudState.sleepStep, opts.getSettingsSummary?.());
  const inFs = Boolean(opts.isFullscreen?.());
  if (els.hudBar && !inFs) {
    els.hudBar.hidden = true;
    document.body?.classList?.remove("hud-visible");
  } else if (els.hudBar && inFs && !els.hudBar.hidden && !els.hudBar.classList?.contains("is-hidden")) {
    cinemaHudRenderBar(els.hudBar, opts, { openGuide: guide.open });
  }
  if (hudState.guideOpen) { cinemaHudRenderGuideDrawer(els.guideDrawer, opts, guide.close); }
}

/**
 * Create the Fullscreen Broadcast HUD, Fullscreen Guide Drawer & Dock Controls controller.
 */
export function cinemaHudCreateController(opts) {
  const els = opts.els || {};
  const focusMgr = modalA11yCreateFocusManager();
  const hudState = {
    hudTimer: null, guideOpen: false, qualityOpen: false, settingsOpen: false,
    sleepStep: 0, sleepRemaining: 0, sleepInterval: null,
    theaterMode: Boolean(userPrefsLoadFlag(USER_PREF_KEYS.theaterMode)),
  };
  const guide = cinemaHudCreateGuideSub(els, opts, hudState, focusMgr);
  let settings = null;
  const settingsView = settingsViewCreateController({
    popoverEl: els.settingsPopover,
    backdropEl: els.settingsBackdrop,
    onRequestClose: () => settings?.close?.(),
    onTabChange: (tabId) => { if (hudState.settingsOpen) { opts.onSettingsOpen?.(tabId); } },
    onSetSleep: (mins) => cinemaHudSetSleep(hudState, els, opts, mins, settingsView),
    onOpenWorldLists: () => { settings?.close?.(); opts.onOpenWorldLists?.(); },
  });
  settings = cinemaHudCreateSettingsSub(els, hudState, opts, settingsView);
  const showHud = () => cinemaHudDisplayBar(els, hudState, opts, guide);
  const hideHud = () => cinemaHudHideBar(els, hudState);

  cinemaHudBindControls(els, hudState, opts, settings, settingsView);
  cinemaHudApplyTheater(els, hudState, hudState.theaterMode, false);

  return {
    showHud, hideHud,
    syncAll: () => cinemaHudSyncState(els, hudState, opts, guide, settingsView),
    toggleQualityMenu: () => cinemaHudToggleQuality(els, hudState, settings),
    closeQualityMenu: () => cinemaHudCloseQuality(els, hudState),
    openGuideDrawer: guide.open, closeGuideDrawer: guide.close,
    openSettings: settings.open, closeSettings: settings.close, toggleSettings: settings.toggle,
    isSettingsOpen: () => hudState.settingsOpen,
    applyTheater: (en, p = false) => cinemaHudApplyTheater(els, hudState, en, p),
    toggleHud: () => (els.hudBar?.classList?.contains("is-hidden") || els.hudBar?.hidden ? showHud() : hideHud()),
    toggleGuideDrawer: () => (hudState.guideOpen ? guide.close() : guide.open()),
    isGuideDrawerOpen: () => hudState.guideOpen,
    isQualityOpen: () => hudState.qualityOpen,
    getSleepRemaining: () => hudState.sleepRemaining,
    isTheaterMode: () => hudState.theaterMode,
    setSleep: (mins) => cinemaHudSetSleep(hudState, els, opts, mins, settingsView),
    cycleSleep: () => cinemaHudCycleSleep(hudState, els, opts, settingsView),
  };
}
