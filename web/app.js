/**
 * Track A Kurdish Live TV PWA orchestrator ("Kurdish Sun Cinema").
 * Dual-script (ckb RTL / kmr LTR / en LTR), Cinema Hero & Broadcast HUD,
 * instant discovery chips, bilingual EPG drawer, and Smart TV remote controls.
 */

import { applyChromeLabels, t } from "./i18n.js";
import { epgFormatNowSnippet, epgGetNowProgress, parseXmltvDocument } from "./epg.js";
import {
  USER_PREF_KEYS, userPrefsApplyBodyMode, userPrefsLoadFavorites, userPrefsLoadFlag,
  userPrefsLoadInitialDatasets, userPrefsLoadLang, userPrefsLoadLastChannel,
  userPrefsLoadPreviousChannel, userPrefsLoadRecent, userPrefsRecordRecent,
  userPrefsRecordSwitch, userPrefsSaveFavorites, userPrefsSaveLang,
} from "./user-prefs.js";
import { StreamPlayer } from "./player.js";
import {
  filterChannelList, handleListKeydown, handleSearchInputKeydown, refreshChannelListEpg,
  renderChannelList, renderFilterControls, syncListActiveRow, syncQuickSwitcherControls,
} from "./channel-grid.js";
import { discoveryRenderCategoryChips, discoveryRenderRecentStrip, discoverySyncLastButton } from "./discovery-bar.js";
import { epgGuideCreateController } from "./epg-guide.js";
import { cinemaStageCreateController, cinemaStageRenderDockEpg, cinemaStageRenderDockHeader } from "./cinema-stage.js";
import { cinemaHudCreateController } from "./cinema-hud.js";
import { computeZapTarget, createQuickTuneController, formatChannelOsdLabel, hideQuickOsd, showQuickOsd } from "./quick-tune.js";
import { createTvRemoteController, detectTvEnvironment } from "./tv-remote.js";
import {
  fetchRemoteSyncChannels, loadCustomChannels, loadEnabledPacks, loadRemoteSyncUrl,
  mergeAllChannels, mountChannelManager, saveCustomChannels, saveEnabledPacks, saveRemoteSyncUrl,
} from "./custom-channels.js";

const DOM_ID_MAP = {
  appTitle: "app-title", appSubtitle: "app-subtitle", tvModeBtn: "tv-mode-btn", addChannelsBtn: "add-channels-btn",
  packsCountBadge: "packs-count-badge", searchInput: "search-input", dialectSelect: "dialect-filter", categorySelect: "category-filter",
  favToggle: "favorites-toggle", webOnlyToggle: "web-only-toggle", categoryChips: "category-chips", recentStrip: "recent-strip",
  channelListHeading: "channel-list-heading", quickSwitcher: "quick-switcher", prevChannelBtn: "prev-channel-btn", lastChannelBtn: "last-channel-btn",
  channelPicker: "channel-picker", nextChannelBtn: "next-channel-btn", channelCount: "channel-count", grid: "channel-grid",
  playerStage: "player-stage", video: "hls-video", ytHost: "youtube-host", unmuteBtn: "unmute-btn",
  signalPill: "cinema-signal-pill", signalText: "cinema-signal-text", tuningOverlay: "cinema-tuning-overlay", tuningText: "cinema-tuning-text",
  cinemaHero: "cinema-hero", heroActions: "cinema-hero-actions", playerPlaceholder: "player-placeholder", playerStatus: "player-status",
  errorCard: "cinema-error-card", errorText: "cinema-error-text", errorActions: "cinema-error-actions", nowChannelCrest: "now-channel-crest",
  nowTitle: "now-channel-title", nowSecondary: "now-channel-secondary", nowEpg: "now-epg-line", nextEpg: "next-epg-line",
  nowEpgProgress: "now-epg-progress", nowEpgDesc: "now-epg-desc", favActiveBtn: "fav-active-btn", epgGuideBtn: "epg-guide-btn",
  epgDrawer: "epg-drawer", qualityWrap: "quality-wrap", qualityBtn: "quality-btn", qualityPopover: "quality-popover",
  airplayBtn: "airplay-btn", switchSourceBtn: "switch-source-btn", openYoutubeLink: "open-youtube-link", castBtn: "cast-btn",
  pipBtn: "pip-btn", sleepBtn: "sleep-btn", theaterBtn: "theater-btn", fullscreenBtn: "fullscreen-btn",
  hudBar: "cinema-hud-bar", guideDrawer: "cinema-guide-drawer", keyboardHint: "keyboard-hint", modalRoot: "channel-modal-root",
  footerNote: "footer-note", footerM3u: "footer-m3u", footerAllM3u: "footer-all-m3u", footerEpg: "footer-epg",
};

const dom = { langButtons: document.querySelectorAll("[data-lang-btn]") };
for (const [key, id] of Object.entries(DOM_ID_MAP)) { dom[key] = document.getElementById(id); }

const savedTvFlag = userPrefsLoadFlag(USER_PREF_KEYS.tvMode);
const state = {
  lang: userPrefsLoadLang(), coreChannels: [], starterPacks: [],
  enabledPacks: loadEnabledPacks(), customChannels: loadCustomChannels(),
  syncedChannels: [], remoteSyncUrl: loadRemoteSyncUrl(),
  channels: [], epgByChannel: new Map(),
  favorites: userPrefsLoadFavorites(), recentIds: userPrefsLoadRecent(),
  previousChannelId: userPrefsLoadPreviousChannel(),
  query: "", dialect: "all", category: "all", favoritesOnly: false, browserReadyOnly: false,
  activeChannel: null, activeMode: "none",
  tvMode: savedTvFlag !== null ? savedTvFlag : detectTvEnvironment(),
};

let quickTune = null;
let tvRemote = null;

function selectAndReveal(ch) {
  selectChannel(ch, "auto", true);
  const rect = dom.playerStage?.getBoundingClientRect?.();
  if (rect && rect.top < 0 && typeof dom.playerStage.scrollIntoView === "function") {
    dom.playerStage.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }
}

const player = new StreamPlayer({
  videoEl: dom.video, youtubeHostEl: dom.ytHost, statusEl: dom.playerStatus,
  castBtn: dom.castBtn, unmuteBtn: dom.unmuteBtn,
  onError: (key) => cinemaStage.showError(key, state.activeChannel),
  onStateChange: (phase, detail) => {
    cinemaStage.setPlaybackState(phase, detail?.channel || detail || state.activeChannel);
    cinemaHud.syncAll();
  },
  onTelemetry: (info) => { cinemaStage.updateTelemetry(info); cinemaHud.syncAll(); },
  onYoutubeOffline: (ch) => {
    if (ch?.youtube) { ch.youtube.live_now = false; }
    state.activeMode = "none";
    renderActiveHeader();
    renderChannelGrid();
  },
});

const cinemaStage = cinemaStageCreateController({
  els: {
    stage: dom.playerStage, hero: dom.cinemaHero, heroActions: dom.heroActions,
    placeholder: dom.playerPlaceholder, tuningOverlay: dom.tuningOverlay,
    tuningText: dom.tuningText, signalPill: dom.signalPill, signalText: dom.signalText,
    status: dom.playerStatus, errorCard: dom.errorCard, errorText: dom.errorText,
    errorActions: dom.errorActions,
  },
  getLang: () => state.lang, getChannels: () => state.channels,
  getFavorites: () => state.favorites, getEpgByChannel: () => state.epgByChannel,
  getResumeChannel: () => state.activeChannel, onSelectChannel: selectAndReveal,
  onRetry: () => { if (state.activeChannel) { state.activeMode = player.retry(); } },
  onTryYoutube: (ch) => selectChannel(ch, "youtube", false), onZap: (d) => zapWithOsd(d),
});

const epgGuide = epgGuideCreateController({
  drawerEl: dom.epgDrawer, triggerEl: dom.epgGuideBtn,
  getLang: () => state.lang, getActiveChannel: () => state.activeChannel,
  getChannels: () => state.channels, getEpgByChannel: () => state.epgByChannel,
  onSelectChannel: selectAndReveal,
});

const cinemaHud = cinemaHudCreateController({
  els: {
    hudBar: dom.hudBar, guideDrawer: dom.guideDrawer, qualityWrap: dom.qualityWrap,
    qualityBtn: dom.qualityBtn, qualityPopover: dom.qualityPopover,
    airplayBtn: dom.airplayBtn, pipBtn: dom.pipBtn, sleepBtn: dom.sleepBtn,
    theaterBtn: dom.theaterBtn, fullscreenBtn: dom.fullscreenBtn,
  },
  getLang: () => state.lang, getActiveChannel: () => state.activeChannel,
  getChannels: getFilteredChannels, getEpgByChannel: () => state.epgByChannel,
  getTelemetry: () => cinemaStage.getLastTelemetry(), getQualityLevels: () => player.getQualityLevels(),
  getVideoEl: () => dom.video, isHlsPlaying: () => state.activeMode === "hls",
  isFullscreen: () => Boolean(tvRemote?.isFullscreen()),
  hasPreviousChannel: () => Boolean(state.previousChannelId && state.previousChannelId !== state.activeChannel?.id),
  onZap: (d) => zapWithOsd(d), onLastChannel: () => recallLastChannel(),
  onOpenEpg: () => { cinemaHud.closeGuideDrawer(); epgGuide.open(); },
  onExitFullscreen: () => tvRemote?.exitFullscreen(),
  onSelectChannel: (ch) => selectChannel(ch, "auto", true),
  onSelectQuality: (idx) => player.setQualityLevel(idx), onAirPlay: () => player.showAirPlayPicker(),
  onSleepExpire: () => {
    player.stop(true);
    state.activeMode = "none";
    renderActiveHeader();
    syncListActiveRow(dom.grid, null, false);
    showQuickOsd(t(state.lang, "sleepBtn"));
  },
});

const channelManager = mountChannelManager({
  rootEl: dom.modalRoot, triggerEl: dom.addChannelsBtn, getLang: () => state.lang,
  getStarterPacks: () => state.starterPacks, getEnabledPacks: () => state.enabledPacks,
  getCustomChannels: () => state.customChannels, getRemoteSyncUrl: () => state.remoteSyncUrl,
  onTogglePack: (packId, enabled) => {
    if (enabled) { state.enabledPacks.add(packId); } else { state.enabledPacks.delete(packId); }
    saveEnabledPacks(state.enabledPacks);
    rebuildVisibleCatalog();
  },
  onAddCustomChannels: (added) => {
    const byMap = new Map(state.customChannels.map((c) => [c.id, c]));
    for (const ch of added) { byMap.set(ch.id, ch); }
    state.customChannels = [...byMap.values()];
    saveCustomChannels(state.customChannels);
    rebuildVisibleCatalog();
  },
  onRemoveCustom: (id) => {
    state.customChannels = state.customChannels.filter((c) => c.id !== id);
    saveCustomChannels(state.customChannels);
    rebuildVisibleCatalog();
  },
  onSaveRemoteSync: async (url) => {
    state.remoteSyncUrl = url;
    saveRemoteSyncUrl(url);
    state.syncedChannels = url ? await fetchRemoteSyncChannels(url) : [];
    rebuildVisibleCatalog();
    return state.syncedChannels.length;
  },
  onRestoreBackup: async (backup) => {
    state.enabledPacks = new Set(backup.enabledPacks);
    state.customChannels = backup.customChannels;
    state.remoteSyncUrl = backup.remoteSyncUrl;
    saveEnabledPacks(state.enabledPacks);
    saveCustomChannels(state.customChannels);
    saveRemoteSyncUrl(state.remoteSyncUrl);
    state.syncedChannels = state.remoteSyncUrl ? await fetchRemoteSyncChannels(state.remoteSyncUrl).catch(() => []) : [];
    rebuildVisibleCatalog();
  },
});

function getFilteredChannels() {
  return filterChannelList(state.channels, {
    favorites: state.favorites, favoritesOnly: state.favoritesOnly,
    browserReadyOnly: state.browserReadyOnly, dialect: state.dialect,
    category: state.category, query: state.query, canPlayHls: (ch) => player.canPlayHls(ch),
  });
}

function syncFavToggleButton() {
  dom.favToggle.classList.toggle("active", state.favoritesOnly);
  dom.favToggle.setAttribute("aria-pressed", String(state.favoritesOnly));
}

function renderDiscovery() {
  discoveryRenderCategoryChips(dom.categoryChips, state.channels, {
    lang: state.lang, category: state.category, favoritesOnly: state.favoritesOnly,
    favoritesCount: state.favorites.size,
    onSelectCategory: (cat, clearFavs) => {
      state.category = cat;
      if (clearFavs && state.favoritesOnly) { state.favoritesOnly = false; syncFavToggleButton(); }
      if (dom.categorySelect) { dom.categorySelect.value = cat; }
      renderChannelGrid();
    },
    onToggleFavorites: () => { state.favoritesOnly = !state.favoritesOnly; syncFavToggleButton(); renderChannelGrid(); },
  });
  discoveryRenderRecentStrip(dom.recentStrip, state.recentIds, state.channels, {
    lang: state.lang, activeChannelId: state.activeChannel?.id || null,
    isPlaying: state.activeMode !== "none", onSelectChannel: selectAndReveal,
  });
  const prevCh = state.previousChannelId && state.previousChannelId !== state.activeChannel?.id
    ? state.channels.find((c) => c.id === state.previousChannelId) || null : null;
  discoverySyncLastButton(dom.lastChannelBtn, dom.quickSwitcher, prevCh, state.lang);
}

function syncQuickSwitcher(list, forcePicker = true) {
  syncQuickSwitcherControls(
    { prevBtn: dom.prevChannelBtn, nextBtn: dom.nextChannelBtn, picker: dom.channelPicker }, list,
    { lang: state.lang, favorites: state.favorites, activeChannel: state.activeChannel, isPlaying: state.activeMode !== "none" },
    forcePicker
  );
}

function renderChannelGrid(forcePicker = true) {
  const list = getFilteredChannels();
  dom.channelCount.textContent = `${list.length} ${t(state.lang, "channelsCount")}`;
  renderChannelList(dom.grid, list, {
    lang: state.lang, favorites: state.favorites,
    activeChannelId: state.activeMode !== "none" ? state.activeChannel?.id : null,
    canPlayHls: (ch) => player.canPlayHls(ch),
    formatNowEpg: (id) => epgFormatNowSnippet(state.epgByChannel, id, state.lang),
    getEpgProgress: (id) => epgGetNowProgress(state.epgByChannel, id),
    onSelect: selectAndReveal,
  });
  syncQuickSwitcher(list, forcePicker);
  renderDiscovery();
}

function rebuildVisibleCatalog() {
  const combined = mergeAllChannels(
    state.coreChannels, state.starterPacks, state.enabledPacks, state.customChannels, state.syncedChannels
  );
  state.channels = combined.filter((ch) => player.canPlayHls(ch) || Boolean(ch.youtube?.channel_id && ch.youtube.live_now === true));
  if (dom.packsCountBadge) {
    const packTotal = state.starterPacks.reduce((sum, p) => sum + (p.channels?.length || 0), 0);
    dom.packsCountBadge.textContent = `+${packTotal}`;
    dom.packsCountBadge.hidden = packTotal <= 0;
  }
  state.category = renderFilterControls(dom.dialectSelect, dom.categorySelect, state.channels, state).category;
  renderChannelGrid();
  if (state.activeMode === "none") { cinemaStage.renderHero(); }
}

function renderActiveHeader() {
  cinemaStageRenderDockHeader(dom, state.activeChannel, {
    lang: state.lang, favorites: state.favorites, activeMode: state.activeMode,
    epgByChannel: state.epgByChannel, canPlayHls: (ch) => player.canPlayHls(ch),
  });
}

function applyLanguageDirection(lang) {
  state.lang = applyChromeLabels(dom, lang, state.activeMode === "none");
  userPrefsSaveLang(state.lang);
  state.category = renderFilterControls(dom.dialectSelect, dom.categorySelect, state.channels, state).category;
  renderActiveHeader();
  renderChannelGrid();
  cinemaHud.syncAll();
  if (state.activeMode === "none") { cinemaStage.renderHero(); }
  if (channelManager.isOpen()) { channelManager.refresh(); }
  if (epgGuide.isOpen()) { epgGuide.refresh(); }
}

function selectChannel(channel, mode, shouldScrollList = false) {
  const prevActiveId = state.activeMode !== "none" ? state.activeChannel?.id || "" : "";
  const switched = userPrefsRecordSwitch(prevActiveId, channel.id, state.previousChannelId);
  state.previousChannelId = switched.previousChannelId;
  state.recentIds = userPrefsRecordRecent(state.recentIds, channel.id);
  state.activeChannel = channel;
  cinemaStage.hideError();
  dom.playerStatus.hidden = true;
  state.activeMode = player.play(channel, mode);
  renderActiveHeader();
  syncListActiveRow(dom.grid, state.activeMode !== "none" ? state.activeChannel?.id : null, shouldScrollList);
  syncQuickSwitcher(getFilteredChannels(), true);
  renderDiscovery();
  cinemaHud.syncAll();
  if (tvRemote?.isFullscreen()) { cinemaHud.showHud(); }
}

function recallLastChannel() {
  const prev = state.previousChannelId ? state.channels.find((c) => c.id === state.previousChannelId) : null;
  if (!prev || prev.id === state.activeChannel?.id) { return null; }
  selectChannel(prev, "auto", true);
  showQuickOsd(formatChannelOsdLabel(getFilteredChannels(), prev, state.lang));
  return prev;
}

function zapChannel(delta) {
  const target = computeZapTarget(getFilteredChannels(), state.activeChannel, delta);
  if (target) { selectChannel(target, "auto", true); }
  return target;
}

function zapWithOsd(delta) {
  const target = zapChannel(delta);
  if (target) { showQuickOsd(formatChannelOsdLabel(getFilteredChannels(), target, state.lang)); }
  return target;
}

function applyTvMode(enabled, persist = false) {
  state.tvMode = userPrefsApplyBodyMode("tv-mode", dom.tvModeBtn, USER_PREF_KEYS.tvMode, enabled, persist);
}

function hasOpenOverlay() {
  return channelManager.isOpen() || cinemaHud.isGuideDrawerOpen() || epgGuide.isOpen() || cinemaHud.isQualityOpen();
}

function closeTopOverlay() {
  if (channelManager.isOpen()) { channelManager.close(); return true; }
  if (cinemaHud.isGuideDrawerOpen()) { cinemaHud.closeGuideDrawer(); return true; }
  if (epgGuide.isOpen()) { epgGuide.close(); return true; }
  if (cinemaHud.isQualityOpen()) { cinemaHud.closeQualityMenu(); return true; }
  return false;
}

function toggleGuideShortcut() {
  if (tvRemote?.isFullscreen()) { cinemaHud.toggleGuideDrawer(); } else { epgGuide.toggle(); }
}

function toggleInfoShortcut() {
  if (tvRemote?.isFullscreen()) { cinemaHud.toggleHud(); return; }
  if (state.activeChannel) {
    cinemaStage.revealSignal();
    showQuickOsd(formatChannelOsdLabel(getFilteredChannels(), state.activeChannel, state.lang));
  }
}

function toggleMuteShortcut() {
  showQuickOsd(t(state.lang, player.toggleMute() ? "muteBtn" : "unmuteShort"));
}

function bindFilterEvents() {
  for (const btn of dom.langButtons) { btn.addEventListener("click", () => applyLanguageDirection(btn.dataset.langBtn)); }
  dom.tvModeBtn?.addEventListener("click", () => applyTvMode(!state.tvMode, true));
  dom.addChannelsBtn.addEventListener("click", () => { quickTune?.clearBuffer(); hideQuickOsd(); epgGuide.close(); channelManager.open(); });
  dom.searchInput.addEventListener("input", (e) => { state.query = e.target.value; renderChannelGrid(); });
  dom.searchInput.addEventListener("keydown", (event) => handleSearchInputKeydown(event, {
    inputEl: dom.searchInput, listEl: dom.grid, getQuery: () => state.query,
    clearQuery: () => { state.query = ""; dom.searchInput.value = ""; renderChannelGrid(); },
    getChannels: getFilteredChannels, onSelectChannel: (ch) => selectChannel(ch, "auto", true),
  }));
  dom.dialectSelect.addEventListener("change", (e) => { state.dialect = e.target.value; renderChannelGrid(); });
  dom.categorySelect.addEventListener("change", (e) => { state.category = e.target.value; renderChannelGrid(); });
  dom.favToggle.addEventListener("click", () => { state.favoritesOnly = !state.favoritesOnly; syncFavToggleButton(); renderChannelGrid(); });
  dom.webOnlyToggle.addEventListener("click", () => {
    state.browserReadyOnly = !state.browserReadyOnly;
    dom.webOnlyToggle.classList.toggle("active", state.browserReadyOnly);
    dom.webOnlyToggle.setAttribute("aria-pressed", String(state.browserReadyOnly));
    renderChannelGrid();
  });
}

function bindPlayerEvents() {
  dom.channelPicker.addEventListener("change", (e) => {
    const chosen = state.channels.find((c) => c.id === e.target.value);
    if (chosen) { selectChannel(chosen, "auto", true); }
  });
  dom.prevChannelBtn.addEventListener("click", () => zapChannel(-1));
  dom.nextChannelBtn.addEventListener("click", () => zapChannel(1));
  dom.lastChannelBtn?.addEventListener("click", () => recallLastChannel());
  dom.epgGuideBtn?.addEventListener("click", () => epgGuide.toggle());
  dom.switchSourceBtn.addEventListener("click", () => {
    if (state.activeChannel) { selectChannel(state.activeChannel, state.activeMode === "youtube" ? "hls" : "youtube", false); }
  });
  dom.favActiveBtn.addEventListener("click", () => {
    if (!state.activeChannel) { return; }
    if (state.favorites.has(state.activeChannel.id)) { state.favorites.delete(state.activeChannel.id); }
    else { state.favorites.add(state.activeChannel.id); }
    userPrefsSaveFavorites(state.favorites);
    renderActiveHeader();
    renderChannelGrid();
  });
  dom.grid.addEventListener("keydown", (event) => handleListKeydown(event, dom.grid));
}

function bindRemoteControllers() {
  quickTune = createQuickTuneController({
    getChannels: getFilteredChannels, isBlocked: hasOpenOverlay,
    focusSearch: () => { dom.searchInput.focus(); dom.searchInput.select(); },
    showNotice: showQuickOsd, hideNotice: hideQuickOsd, onZap: zapWithOsd,
    onLastChannel: recallLastChannel, onToggleMute: toggleMuteShortcut,
    onToggleGuide: toggleGuideShortcut, onToggleInfo: toggleInfoShortcut,
    onSelectChannel: (ch) => { selectChannel(ch, "auto", true); showQuickOsd(formatChannelOsdLabel(getFilteredChannels(), ch, state.lang)); },
  });
  document.addEventListener("keydown", quickTune.handleKeydown, true);
  tvRemote = createTvRemoteController({
    fullscreenBtn: dom.fullscreenBtn, getLang: () => state.lang, getVideoEl: () => dom.video,
    isModalOpen: hasOpenOverlay, closeModal: closeTopOverlay,
    hasPendingDigits: () => Boolean(quickTune?.hasPendingDigits()), clearPendingDigits: () => quickTune?.clearBuffer(),
    onZap: zapWithOsd, onLastChannel: recallLastChannel, onToggleMute: toggleMuteShortcut,
    onToggleGuide: toggleGuideShortcut, onToggleInfo: toggleInfoShortcut,
    getPlayerFocusTarget: () => dom.fullscreenBtn || dom.prevChannelBtn,
    getListFocusTarget: () => dom.grid?.querySelector?.('.channel-row[tabindex="0"]') || dom.grid?.querySelector?.(".channel-row"),
    onFullscreenChange: (active) => {
      if (active) { cinemaHud.showHud(); } else { cinemaHud.hideHud(); cinemaHud.closeGuideDrawer(); cinemaHud.syncAll(); }
    },
  });
  tvRemote.attach();
  document.addEventListener("mousemove", () => { if (tvRemote.isFullscreen()) { cinemaHud.showHud(); } }, { passive: true });
}

async function init() {
  bindFilterEvents();
  bindPlayerEvents();
  bindRemoteControllers();
  applyTvMode(state.tvMode, false);
  applyLanguageDirection(state.lang);
  globalThis.__KTV_APP__ = {
    zapChannel, recallLastChannel, closeTopOverlay,
    toggleFullscreen: () => tvRemote?.toggleFullscreen(), syncFullscreenButton: () => tvRemote?.syncButton(),
    getActiveChannel: () => state.activeChannel, getLang: () => state.lang,
    isModalOpen: hasOpenOverlay, closeModal: closeTopOverlay,
    onTvPlaybackState: (phase, ch) => cinemaStage.setPlaybackState(phase, ch || state.activeChannel),
    onTvTelemetry: (info) => { cinemaStage.updateTelemetry(info); cinemaHud.syncAll(); },
    onFullscreenChange: (active) => { if (active) { cinemaHud.showHud(); } else { cinemaHud.hideHud(); cinemaHud.closeGuideDrawer(); } },
  };
  const loaded = await userPrefsLoadInitialDatasets({
    remoteSyncUrl: state.remoteSyncUrl, parseXmltv: parseXmltvDocument, fetchRemote: fetchRemoteSyncChannels,
  });
  Object.assign(state, loaded);
  rebuildVisibleCatalog();
  const initial = state.channels.find((c) => c.id === userPrefsLoadLastChannel());
  if (initial) {
    state.activeChannel = initial;
    renderActiveHeader();
    syncQuickSwitcher(getFilteredChannels(), true);
    renderDiscovery();
  }
  cinemaStage.renderHero();
  setInterval(() => {
    if (state.activeChannel) { cinemaStageRenderDockEpg(dom, state.epgByChannel, state.activeChannel.id, state.lang); }
    refreshChannelListEpg(dom.grid, getFilteredChannels(), {
      lang: state.lang, formatNowEpg: (id) => epgFormatNowSnippet(state.epgByChannel, id, state.lang),
      getEpgProgress: (id) => epgGetNowProgress(state.epgByChannel, id),
    });
    if (epgGuide.isOpen()) { epgGuide.refresh(); }
    if (tvRemote?.isFullscreen() && !dom.hudBar?.classList?.contains("is-hidden")) { cinemaHud.showHud(); }
  }, 60000);
  if ("serviceWorker" in navigator && window.location.protocol === "https:") {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  }
}

init();
