/**
 * Track A Kurdish Live TV PWA orchestrator ("Kurdish Sun Cinema").
 * Dual-script (ckb RTL / kmr LTR / en LTR), Cinema Hero & Broadcast HUD,
 * instant discovery chips, bilingual EPG drawer, and Smart TV remote controls.
 */

import { applyChromeLabels, categoryLabel, syncFavToggleChrome, t } from "./i18n.js";
import { errLogAttachGlobalHandlers, errLogMountSettingsPanel, errLogRecord } from "./error-log.js";
import {
  USER_PREF_KEYS, userPrefsApplyBodyMode, userPrefsBindSignOutConfirm, userPrefsCreateBackgroundRefresher,
  userPrefsGetTopViewedIds, userPrefsLoadFavorites, userPrefsLoadFlag, userPrefsLoadHomeRegions,
  userPrefsLoadInitialDatasets, userPrefsLoadLang, userPrefsLoadLastChannel, userPrefsLoadMainRegion, userPrefsLoadMultiviewSlots,
  userPrefsLoadPreviousChannel, userPrefsLoadRecent, userPrefsLoadViewCounts, userPrefsPackIdForRegion,
  userPrefsPopulateMainRegionSelect, userPrefsQueryAppDom, userPrefsRecordRecent, userPrefsRecordSwitch,
  userPrefsRecordView, userPrefsRegionForPackId, userPrefsSaveFavorites, userPrefsSaveFlag, userPrefsSaveHomeRegions,
  userPrefsSaveLang, userPrefsSaveMainRegion, userPrefsSaveMultiviewSlots, userPrefsSeedDefaultFavorites, userPrefsWrite,
} from "./user-prefs.js";
import { StreamPlayer } from "./player.js";
import {
  filterChannelList, handleListKeydown, handleSearchInputKeydown, refreshChannelListEpg,
  renderChannelList, renderFilterControls, syncListActiveRow, syncQuickSwitcherControls,
} from "./channel-grid.js";
import { channelWallCreateController } from "./channel-wall.js";
import { multiviewCreateController, multiviewIsSupported } from "./multiview.js";
import { discoveryRenderCategoryChips, discoveryRenderRecentStrip, discoverySyncLastButton } from "./discovery-bar.js";
import {
  filterPanelApplyHomeToggle, filterPanelApplyRegion, filterPanelApplyTopic, filterPanelCollectPool,
  filterPanelCreateController, filterPanelFindChannelById, filterPanelIsRegion,
  filterPanelRenderHomeRegionsSettings, filterPanelResetHomeDefault, filterPanelResetState,
} from "./filter-panel.js";
import {
  epgGuideCreateController, epgGuideFormatNow, epgGuideGetProgress, epgGuideParseXmltv,
} from "./epg-guide.js";
import { cinemaStageCreateController, cinemaStageRenderDockEpg, cinemaStageRenderDockHeader } from "./cinema-stage.js";
import { cinemaHudCreateController } from "./cinema-hud.js";
import {
  createTvRemoteController, detectTvEnvironment, tvRemoteComputeZapTarget,
  tvRemoteCreateQuickTune, tvRemoteFormatOsd, tvRemoteHideOsd, tvRemoteShowOsd,
} from "./tv-remote.js";
import {
  fetchRemoteSyncChannels, loadCustomChannels, loadEnabledPacks, loadRemoteSyncUrl,
  mergeAllChannels, mountChannelManager, saveCustomChannels, saveEnabledPacks, saveRemoteSyncUrl,
} from "./custom-channels.js";

const dom = userPrefsQueryAppDom(document);

const savedTvFlag = userPrefsLoadFlag(USER_PREF_KEYS.tvMode);
const savedAutoPlayTv = userPrefsLoadFlag(USER_PREF_KEYS.autoPlayTv);
const savedPinFavs = userPrefsLoadFlag(USER_PREF_KEYS.pinFavorites);
const state = {
  lang: userPrefsLoadLang(), mainRegion: userPrefsLoadMainRegion(), homeRegions: userPrefsLoadHomeRegions(),
  coreChannels: [], starterPacks: [], enabledPacks: loadEnabledPacks(), customChannels: loadCustomChannels(),
  syncedChannels: [], remoteSyncUrl: loadRemoteSyncUrl(), channels: [], epgByChannel: new Map(),
  favorites: userPrefsLoadFavorites(), recentIds: userPrefsLoadRecent(), viewCounts: userPrefsLoadViewCounts(),
  previousChannelId: userPrefsLoadPreviousChannel(),
  query: "", dialect: "all", category: "all", region: "all", topic: "all", favoritesOnly: false, browserReadyOnly: false,
  activeChannel: null, activeMode: "none", viewMode: "watch", authActive: false,
  tvMode: savedTvFlag !== null ? savedTvFlag : detectTvEnvironment(),
  autoPlayTv: savedAutoPlayTv === true, pinFavorites: savedPinFavs !== false,
};

const isPlayableChannel = (ch) => player.canPlayHls(ch) || Boolean(ch?.youtube?.channel_id && ch.youtube.live_now === true);
const findChannelById = (id) => filterPanelFindChannelById(id, state.channels, state.starterPacks, isPlayableChannel);

let quickTune = null;
let tvRemote = null;
let diagPanelRef = null;

function selectAndReveal(ch) {
  if (state.viewMode !== "watch") { setViewMode("watch"); }
  selectChannel(ch, "auto", true);
  const rect = dom.playerStage?.getBoundingClientRect?.();
  if (rect && rect.top < 0) { dom.playerStage.scrollIntoView?.({ behavior: "smooth", block: "nearest" }); }
}

const player = new StreamPlayer({
  videoEl: dom.video, youtubeHostEl: dom.ytHost, statusEl: dom.playerStatus,
  castBtn: dom.castBtn, unmuteBtn: dom.unmuteBtn,
  onZap: (d) => zapWithOsd(d),
  onError: (key) => cinemaStage.showError(key, state.activeChannel, player.lastErrorDetail ? `${String(state.activeChannel?.name_en || state.activeChannel?.id || "TV").replace(/[^A-Za-z0-9]/g, "").slice(0, 4).toUpperCase()} · ${player.lastErrorDetail}` : ""),
  onStateChange: (phase, detail) => {
    cinemaHud.syncAll();
    if (phase === "error" && detail?.errorCode) {
      cinemaStage.showError(detail.key || "streamError", detail.channel || state.activeChannel, detail.errorCode);
      return;
    }
    cinemaStage.setPlaybackState(phase, detail?.channel || detail || state.activeChannel);
  },
  onTelemetry: (info) => { cinemaHud.syncAll(); cinemaStage.updateTelemetry(info); },
  onYoutubeOffline: (ch) => {
    if (ch?.youtube) { ch.youtube.live_now = false; }
    state.activeMode = "none"; renderActiveHeader(); renderChannelGrid();
  },
});

const cinemaStage = cinemaStageCreateController({
  els: dom,
  getLang: () => state.lang, getChannels: () => state.channels, getMainRegion: () => state.mainRegion,
  getFavorites: () => state.favorites, getEpgByChannel: () => state.epgByChannel,
  getResumeChannel: () => state.activeChannel, getQualityLevels: () => player.getQualityLevels(),
  isHlsPlaying: () => player.activeMode === "hls",
  hasPreviousChannel: () => Boolean(state.previousChannelId && state.previousChannelId !== state.activeChannel?.id),
  getCapabilities: () => ({
    airplay: !dom.airplayBtn?.hidden, cast: !dom.castBtn?.hidden, pip: !dom.pipBtn?.hidden,
    theater: cinemaHud.isTheaterMode(), fullscreen: Boolean(tvRemote?.isFullscreen()),
  }),
  onSelectChannel: selectAndReveal, onZap: (d) => zapWithOsd(d), onLastChannel: () => recallLastChannel(),
  onRetry: () => { if (state.activeChannel) { state.activeMode = player.retry(); } },
  onTryYoutube: (ch) => selectChannel(ch, "youtube", false),
  onReportBroken: (ch, code) => errLogRecord("user_report", `User reported broken stream (${code || "unknown"})`, {
    fatal: true, channelId: ch?.id || "", channelName: ch?.name_en || ch?.name_kmr || ch?.id || "",
    url: ch?.hls_url || "",
  }),
  onTogglePlay: () => { player.togglePlayPause(); cinemaStage.syncControls(); },
  onToggleMute: toggleMuteShortcut, onSetVolume: (v) => { player.setVolume(v); cinemaStage.syncControls(); },
  onToggleFavorite: () => dom.favActiveBtn?.click(), onOpenGuide: () => { cinemaHud.closeQualityMenu(); epgGuide.toggle(); },
  onToggleQuality: () => cinemaHud.toggleQualityMenu(), onAirPlay: () => player.showAirPlayPicker(),
  onCast: () => player.castCurrentStream(), onTogglePip: () => dom.pipBtn?.click(),
  onToggleTheater: () => { dom.theaterBtn?.click(); cinemaStage.syncControls(); },
  onOpenSettings: () => cinemaHud.toggleSettings(), onToggleFullscreen: () => tvRemote?.toggleFullscreen(),
});

const epgGuide = epgGuideCreateController({
  drawerEl: dom.epgDrawer, triggerEl: dom.epgGuideBtn,
  getLang: () => state.lang, getActiveChannel: () => state.activeChannel,
  getChannels: () => state.channels, getEpgByChannel: () => state.epgByChannel,
  onSelectChannel: selectAndReveal,
});

const cinemaHud = cinemaHudCreateController({
  els: dom,
  getLang: () => state.lang, getActiveChannel: () => state.activeChannel,
  getChannels: getFilteredChannels, getEpgByChannel: () => state.epgByChannel,
  getTelemetry: () => cinemaStage.getLastTelemetry(), getQualityLevels: () => player.getQualityLevels(),
  getVideoEl: () => dom.video, isHlsPlaying: () => player.activeMode === "hls",
  isFullscreen: () => Boolean(tvRemote?.isFullscreen()),
  hasPreviousChannel: () => Boolean(state.previousChannelId && state.previousChannelId !== state.activeChannel?.id),
  onZap: (d) => zapWithOsd(d), onLastChannel: () => recallLastChannel(),
  onOpenEpg: () => { cinemaHud.closeGuideDrawer(); epgGuide.open(); },
  onExitFullscreen: () => tvRemote?.exitFullscreen(),
  onSelectChannel: (ch) => selectChannel(ch, "auto", true),
  onSelectQuality: (idx) => player.setQualityLevel(idx), onAirPlay: () => player.showAirPlayPicker(),
  getSettingsSummary: () => ({ channelCount: state.channels.length, packCount: state.enabledPacks.size }),
  onSettingsOpen: () => diagPanelRef?.refreshHealth?.(),
  onOpenWorldLists: () => channelManager.open("world"),
  onSleepExpire: () => {
    if (tvRemote?.isFullscreen()) { tvRemote.exitFullscreen(); }
    state.activeMode = "none"; player.stop(true);
    renderActiveHeader(); syncListActiveRow(dom.grid, null, false); cinemaHud.syncAll(); cinemaStage.syncControls();
    tvRemoteShowOsd(t(state.lang, "sleepBtn"));
  },
});

const channelWall = channelWallCreateController({
  rootEl: dom.channelWallView, getLang: () => state.lang, getChannels: () => state.channels,
  getMainRegion: () => state.mainRegion, getFavorites: () => state.favorites, getRecentIds: () => state.recentIds,
  getActiveChannel: () => state.activeChannel, getEpgByChannel: () => state.epgByChannel, onSelectChannel: selectAndReveal,
});

const multiview = multiviewCreateController({
  rootEl: dom.multiviewStage, getLang: () => state.lang, getChannels: () => state.channels,
  getMainRegion: () => state.mainRegion, getTopViewedIds: () => userPrefsGetTopViewedIds(state.viewCounts),
  getFavoriteIds: () => [...state.favorites], getRecentIds: () => state.recentIds, onExpandChannel: selectAndReveal,
});

const channelManager = mountChannelManager({
  rootEl: dom.modalRoot, triggerEl: dom.addChannelsBtn, getLang: () => state.lang,
  getMainRegion: () => state.mainRegion, getHomeRegions: () => state.homeRegions, getCoreCount: () => state.coreChannels.length,
  getStarterPacks: () => state.starterPacks, getEnabledPacks: () => state.enabledPacks,
  getCustomChannels: () => state.customChannels, getRemoteSyncUrl: () => state.remoteSyncUrl,
  getBackupPrefs: () => ({
    favorites: [...state.favorites], lang: state.lang, mainRegion: state.mainRegion,
    homeRegions: [...state.homeRegions], tvMode: state.tvMode,
    autoPlayTv: state.autoPlayTv, pinFavorites: state.pinFavorites,
    multiviewSlots: userPrefsLoadMultiviewSlots(), viewCounts: state.viewCounts,
  }),
  onSetMainRegion: (region) => setMainRegion(region, true),
  onToggleHomeRegion: (rid, en) => { filterPanelApplyHomeToggle(state, rid, en, saveEnabledPacks); rebuildVisibleCatalog(); },
  onTogglePack: (id, en) => {
    if (en) { state.enabledPacks.add(id); } else { state.enabledPacks.delete(id); }
    const rid = userPrefsRegionForPackId(id);
    if (!en && rid === state.mainRegion) { state.mainRegion = userPrefsSaveMainRegion("kurdish"); }
    if (!en && rid && state.homeRegions.has(rid) && state.homeRegions.size > 1) { state.homeRegions.delete(rid); state.homeRegions = userPrefsSaveHomeRegions(state.homeRegions); }
    saveEnabledPacks(state.enabledPacks); rebuildVisibleCatalog();
  },
  onAddCustomChannels: (added) => {
    const map = new Map(state.customChannels.map((c) => [c.id, c]));
    for (const ch of added) { map.set(ch.id, ch); }
    state.customChannels = [...map.values()]; saveCustomChannels(state.customChannels); rebuildVisibleCatalog();
  },
  onRemoveCustom: (id) => { state.customChannels = state.customChannels.filter((c) => c.id !== id); saveCustomChannels(state.customChannels); rebuildVisibleCatalog(); },
  onRemoveCustomGroup: (gid) => {
    state.customChannels = state.customChannels.filter((c) => c.pack_id !== gid);
    if (state.mainRegion === gid) { state.mainRegion = userPrefsSaveMainRegion("kurdish"); }
    if (state.region === gid) { state.region = "all"; }
    if (state.homeRegions.has(gid) && state.homeRegions.size > 1) { state.homeRegions.delete(gid); state.homeRegions = userPrefsSaveHomeRegions(state.homeRegions); }
    saveCustomChannels(state.customChannels); rebuildVisibleCatalog();
  },
  onSaveRemoteSync: async (url) => { state.remoteSyncUrl = url; saveRemoteSyncUrl(url); state.syncedChannels = url ? await fetchRemoteSyncChannels(url) : []; rebuildVisibleCatalog(); return state.syncedChannels.length; },
  onRestoreBackup: async (b) => {
    state.enabledPacks = new Set(b.enabledPacks); state.customChannels = b.customChannels; state.remoteSyncUrl = b.remoteSyncUrl;
    saveEnabledPacks(state.enabledPacks); saveCustomChannels(state.customChannels); saveRemoteSyncUrl(state.remoteSyncUrl);
    applyRestoredPrefs(b);
    state.syncedChannels = state.remoteSyncUrl ? await fetchRemoteSyncChannels(state.remoteSyncUrl).catch(() => []) : []; rebuildVisibleCatalog();
  },
});

const filterPanel = filterPanelCreateController({
  popoverEl: dom.filterPopover, triggerEl: dom.filtersOpenBtn,
  getLang: () => state.lang, getChannels: () => state.channels, getStarterPacks: () => state.starterPacks,
  getHomeRegions: () => state.homeRegions, getMainRegion: () => state.mainRegion,
  getFilteredCount: () => getFilteredChannels().length, isPlayable: isPlayableChannel,
  getFilterState: () => ({ region: state.region, topic: state.topic, dialect: state.dialect, favoritesOnly: state.favoritesOnly, browserReadyOnly: state.browserReadyOnly, favoritesCount: state.favorites.size }),
  onBeforeOpen: () => { cinemaHud.closeSettings(); cinemaHud.closeQualityMenu(); epgGuide.close(); },
  onSelectRegion: (rid, clearFavs) => { filterPanelApplyRegion(state, dom, rid, clearFavs, syncFavToggleButton); renderChannelGrid(); },
  onSelectTopic: (top) => { filterPanelApplyTopic(state, dom, top, syncFavToggleButton); renderChannelGrid(); },
  onSelectDialect: (val) => { state.dialect = val; if (dom.dialectSelect) { dom.dialectSelect.value = val; } renderChannelGrid(); },
  onToggleWebOnly: () => dom.webOnlyToggle?.click(), onToggleFavorites: () => toggleFavoritesFilter(),
  onResetFilters: () => resetAllFilters(),
  onCustomizeHome: () => { filterPanel.close(); cinemaHud.openSettings("channels"); },
  onExploreWorld: () => { filterPanel.close(); channelManager.open("world"); },
});

function applyRestoredPrefs(b) {
  if (Array.isArray(b.favorites)) { state.favorites = new Set(b.favorites); userPrefsSaveFavorites(state.favorites); }
  if (Array.isArray(b.homeRegions)) { state.homeRegions = userPrefsSaveHomeRegions(b.homeRegions); }
  if (b.mainRegion) { state.mainRegion = userPrefsSaveMainRegion(b.mainRegion); const pid = userPrefsPackIdForRegion(state.mainRegion); if (pid) { state.enabledPacks.add(pid); saveEnabledPacks(state.enabledPacks); } }
  if (b.lang) { applyLanguageDirection(b.lang); }
  if (typeof b.tvMode === "boolean") { applyTvMode(b.tvMode, true); }
  if (typeof b.autoPlayTv === "boolean") { applyAutoPlayTv(b.autoPlayTv, true); }
  if (typeof b.pinFavorites === "boolean") { applyPinFavorites(b.pinFavorites, true); }
  if (Array.isArray(b.multiviewSlots)) { userPrefsSaveMultiviewSlots(b.multiviewSlots); }
  if (b.viewCounts) { state.viewCounts = b.viewCounts; userPrefsWrite(USER_PREF_KEYS.viewCounts, JSON.stringify(b.viewCounts)); }
}

function getFilteredChannels() {
  return filterChannelList(filterPanelCollectPool(state.channels, state.starterPacks, state.region, isPlayableChannel), {
    favorites: state.favorites, favoritesOnly: state.favoritesOnly, browserReadyOnly: state.browserReadyOnly,
    dialect: state.dialect, category: state.category, region: state.region, topic: state.topic,
    homeRegions: state.homeRegions, query: state.query, pinFavorites: state.pinFavorites,
    mainRegion: state.mainRegion, canPlayHls: (ch) => player.canPlayHls(ch),
  });
}

function syncFavToggleButton() { syncFavToggleChrome(dom.favToggle, state.favoritesOnly, state.lang); }
function resetAllFilters() { filterPanelResetState(state, dom, syncFavToggleButton); renderChannelGrid(); }
function selectCategoryFilter(cat, clearFavs = false) {
  if (cat === "all") { state.topic = "all"; filterPanelApplyRegion(state, dom, "all", clearFavs, syncFavToggleButton); }
  else if (filterPanelIsRegion(cat)) { filterPanelApplyRegion(state, dom, cat, clearFavs, syncFavToggleButton); }
  else { state.region = "all"; filterPanelApplyTopic(state, dom, cat, syncFavToggleButton); }
  renderChannelGrid();
}

function syncMainRegionSelect() {
  userPrefsPopulateMainRegionSelect(dom.mainRegionSelect, state.mainRegion, (r) => categoryLabel(state.lang, r), state.starterPacks, state.customChannels);
  filterPanelRenderHomeRegionsSettings(dom.settingsHomeRegions, {
    lang: state.lang, homeRegions: state.homeRegions, mainRegion: state.mainRegion,
    channels: state.channels, starterPacks: state.starterPacks, isPlayable: isPlayableChannel,
    onToggleHomeRegion: (rid, en) => { filterPanelApplyHomeToggle(state, rid, en, saveEnabledPacks); rebuildVisibleCatalog(); },
    onResetDefault: () => { filterPanelResetHomeDefault(state, saveEnabledPacks); rebuildVisibleCatalog(); },
  });
}

function setMainRegion(region, persist = true) {
  state.mainRegion = persist ? userPrefsSaveMainRegion(region) : region;
  const packId = userPrefsPackIdForRegion(state.mainRegion);
  if (packId && !state.enabledPacks.has(packId)) { state.enabledPacks.add(packId); saveEnabledPacks(state.enabledPacks); }
  if (!state.homeRegions.has(state.mainRegion)) {
    state.homeRegions.add(state.mainRegion);
    if (persist) { state.homeRegions = userPrefsSaveHomeRegions(state.homeRegions); }
  }
  filterPanelResetState(state, dom, syncFavToggleButton);
  rebuildVisibleCatalog();
  if (state.viewMode === "quad") { multiview.mount(); }
}

function toggleFavoritesFilter() {
  const next = !state.favoritesOnly;
  if (next) { filterPanelResetState(state, dom, syncFavToggleButton); }
  state.favoritesOnly = next;
  syncFavToggleButton(); renderChannelGrid();
}

function renderDiscovery() {
  discoveryRenderCategoryChips(dom.categoryChips, state.channels, {
    lang: state.lang, category: state.category, region: state.region, topic: state.topic, dialect: state.dialect,
    browserReadyOnly: state.browserReadyOnly, homeRegions: state.homeRegions, starterPacks: state.starterPacks,
    mainRegion: state.mainRegion, favoritesOnly: state.favoritesOnly, favoritesCount: state.favorites.size,
    filterBtn: dom.filtersOpenBtn, filterBadge: dom.filtersActiveBadge,
    onSelectRegion: (rid, cf) => { filterPanelApplyRegion(state, dom, rid, cf, syncFavToggleButton); renderChannelGrid(); },
    onSelectTopic: (top) => { filterPanelApplyTopic(state, dom, top, syncFavToggleButton); renderChannelGrid(); },
    onSelectCategory: selectCategoryFilter, onToggleFavorites: toggleFavoritesFilter,
  });
  discoveryRenderRecentStrip(dom.recentStrip, state.recentIds, state.channels, { lang: state.lang, activeChannelId: state.activeChannel?.id || null, isPlaying: state.activeMode !== "none", onSelectChannel: selectAndReveal });
  const prevCh = state.previousChannelId && state.previousChannelId !== state.activeChannel?.id ? findChannelById(state.previousChannelId) : null;
  discoverySyncLastButton(dom.lastChannelBtn, dom.quickSwitcher, prevCh, state.lang);
}

const syncQuickSwitcher = (list, forcePicker = true) => syncQuickSwitcherControls(
  { prevBtn: dom.prevChannelBtn, nextBtn: dom.nextChannelBtn, picker: dom.channelPicker }, list,
  { lang: state.lang, favorites: state.favorites, activeChannel: state.activeChannel, isPlaying: state.activeMode !== "none" }, forcePicker
);

function syncViewContainers(next) {
  const entries = [["watch", dom.watchView, dom.modeWatchBtn], ["wall", dom.channelWallView, dom.modeWallBtn], ["quad", dom.multiviewStage, dom.modeQuadBtn]];
  for (const [m, el, btn] of entries) {
    if (el) { el.hidden = next !== m; }
    btn?.classList.toggle("active", next === m);
    btn?.setAttribute("aria-pressed", String(next === m));
  }
}

function enterQuadMode() {
  state.activeMode = "none"; player.stop(true); cinemaStage.stopAmbient();
  renderActiveHeader(); syncListActiveRow(dom.grid, null, false);
  cinemaHud.syncAll(); cinemaStage.syncControls(); multiview.mount();
}

function setViewMode(mode) {
  const req = mode === "wall" || mode === "quad" ? mode : "watch";
  const next = req === "quad" && !multiviewIsSupported() ? "watch" : req;
  if (next !== "watch" && tvRemote?.isFullscreen()) { tvRemote.exitFullscreen(); }
  if (state.viewMode === "quad" && next !== "quad") { multiview.unmount(); }
  state.viewMode = next;
  syncViewContainers(next);
  if (next === "wall") { channelWall.render(); }
  if (next === "quad") { enterQuadMode(); }
}

function renderChannelGrid(forcePicker = true) {
  const list = getFilteredChannels();
  dom.channelCount.textContent = `${list.length} ${t(state.lang, "channelsCount")}`;
  renderChannelList(dom.grid, list, {
    lang: state.lang, favorites: state.favorites, activeChannelId: state.activeMode !== "none" ? state.activeChannel?.id : null,
    canPlayHls: (ch) => player.canPlayHls(ch), formatNowEpg: (id) => epgGuideFormatNow(state.epgByChannel, id, state.lang),
    getEpgProgress: (id) => epgGuideGetProgress(state.epgByChannel, id), onSelect: selectAndReveal, onResetFilters: resetAllFilters,
  });
  syncQuickSwitcher(list, forcePicker); renderDiscovery(); filterPanel.render();
  if (state.viewMode === "wall") { channelWall.render(); }
}

function syncPackBadges() {
  const remaining = state.starterPacks.filter((p) => !state.enabledPacks.has(p.id)).reduce((sum, p) => sum + (p.channels?.length || 0), 0);
  for (const el of [dom.packsCountBadge, dom.settingsDot]) { if (el) { el.textContent = `+${remaining}`; el.hidden = remaining <= 0; } }
}

function rebuildVisibleCatalog() {
  const mainPackId = userPrefsPackIdForRegion(state.mainRegion);
  if (mainPackId && state.starterPacks.some((p) => p.id === mainPackId) && !state.enabledPacks.has(mainPackId)) { state.enabledPacks.add(mainPackId); saveEnabledPacks(state.enabledPacks); }
  state.channels = mergeAllChannels(state.coreChannels, state.starterPacks, state.enabledPacks, state.customChannels, state.syncedChannels, state.mainRegion).filter(isPlayableChannel);
  syncPackBadges(); syncMainRegionSelect();
  renderFilterControls(dom.dialectSelect, dom.categorySelect, state.channels, state);
  renderChannelGrid(); cinemaHud.syncAll();
  if (state.activeMode === "none") { cinemaStage.renderHero(); }
}

const renderActiveHeader = () => cinemaStageRenderDockHeader(dom, state.activeChannel, {
  lang: state.lang, favorites: state.favorites, activeMode: state.activeMode, epgByChannel: state.epgByChannel, canPlayHls: (ch) => player.canPlayHls(ch),
});

function applyLanguageDirection(lang) {
  state.lang = applyChromeLabels(dom, lang, state.activeMode === "none");
  syncFavToggleButton(); userPrefsSaveLang(state.lang); syncMainRegionSelect();
  renderFilterControls(dom.dialectSelect, dom.categorySelect, state.channels, state);
  renderActiveHeader(); renderChannelGrid(); cinemaHud.syncAll(); cinemaStage.refreshLocale();
  diagPanelRef?.render?.();
  if (channelManager.isOpen()) { channelManager.refresh(); }
  if (epgGuide.isOpen()) { epgGuide.refresh(); }
  if (state.viewMode === "wall") { channelWall.render(); }
  if (state.viewMode === "quad") { multiview.refreshLocale(); }
}

function selectChannel(channel, mode, shouldScrollList = false) {
  if (state.viewMode !== "watch") { setViewMode("watch"); }
  const prevActiveId = state.activeMode !== "none" ? state.activeChannel?.id || "" : "";
  const switched = userPrefsRecordSwitch(prevActiveId, channel.id, state.previousChannelId);
  state.previousChannelId = switched.previousChannelId;
  state.recentIds = userPrefsRecordRecent(state.recentIds, channel.id);
  state.viewCounts = userPrefsRecordView(state.viewCounts, channel.id);
  state.activeChannel = channel;
  cinemaStage.hideError(); dom.playerStatus.hidden = true;
  state.activeMode = player.play(channel, mode);
  renderActiveHeader(); syncListActiveRow(dom.grid, state.activeMode !== "none" ? state.activeChannel?.id : null, shouldScrollList);
  syncQuickSwitcher(getFilteredChannels(), true); renderDiscovery(); cinemaHud.syncAll(); cinemaStage.syncControls();
  if (tvRemote?.isFullscreen()) { cinemaHud.showHud(); }
}

function recallLastChannel() {
  const prev = state.previousChannelId ? findChannelById(state.previousChannelId) : null;
  if (!prev || prev.id === state.activeChannel?.id) { return null; }
  selectChannel(prev, "auto", true);
  tvRemoteShowOsd(tvRemoteFormatOsd(getFilteredChannels(), prev, state.lang));
  return prev;
}

function zapChannel(delta) { const tCh = tvRemoteComputeZapTarget(getFilteredChannels(), state.activeChannel, delta); if (tCh) { selectChannel(tCh, "auto", true); } return tCh; }
function zapWithOsd(delta) { const tCh = zapChannel(delta); if (tCh) { tvRemoteShowOsd(tvRemoteFormatOsd(getFilteredChannels(), tCh, state.lang)); } return tCh; }
function applyTvMode(enabled, persist = false) { state.tvMode = userPrefsApplyBodyMode("tv-mode", dom.tvModeBtn, USER_PREF_KEYS.tvMode, enabled, persist); cinemaStage.syncControls(); }

function applyTogglePref(key, btn, prop, enabled, persist, rerender = false) {
  state[prop] = Boolean(enabled);
  btn?.classList?.toggle("active", state[prop]);
  btn?.setAttribute?.("aria-pressed", String(state[prop]));
  if (persist) { userPrefsSaveFlag(key, state[prop]); }
  if (rerender) { renderChannelGrid(); }
}
const applyAutoPlayTv = (en, p = false) => applyTogglePref(USER_PREF_KEYS.autoPlayTv, dom.autoPlayTvBtn, "autoPlayTv", en, p);
const applyPinFavorites = (en, p = false) => applyTogglePref(USER_PREF_KEYS.pinFavorites, dom.pinFavoritesBtn, "pinFavorites", en, p, true);
const bindSignOutConfirmation = () => userPrefsBindSignOutConfirm(dom.signOutBtn, () => t(state.lang, "signOutBtn"), () => t(state.lang, "signOutConfirmBtn"));

function hasOpenOverlay() {
  return channelManager.isOpen() || filterPanel.isOpen() || cinemaHud.isGuideDrawerOpen() || epgGuide.isOpen() || cinemaHud.isQualityOpen() || cinemaHud.isSettingsOpen() || multiview.isPickerOpen();
}

function closeTopOverlay() {
  if (channelManager.isOpen()) { channelManager.close(); return true; }
  if (filterPanel.isOpen()) { filterPanel.close(); return true; }
  if (multiview.isPickerOpen()) { multiview.closePicker(); return true; }
  if (cinemaHud.isGuideDrawerOpen()) { cinemaHud.closeGuideDrawer(); return true; }
  if (epgGuide.isOpen()) { epgGuide.close(); return true; }
  if (cinemaHud.isSettingsOpen()) { cinemaHud.closeSettings(); return true; }
  if (cinemaHud.isQualityOpen()) { cinemaHud.closeQualityMenu(); return true; }
  return false;
}
function toggleGuideShortcut() { return tvRemote?.isFullscreen() ? cinemaHud.toggleGuideDrawer() : epgGuide.toggle(); }
function toggleInfoShortcut() {
  if (tvRemote?.isFullscreen()) { cinemaHud.toggleHud(); return; }
  if (state.activeChannel) { cinemaStage.revealSignal(); tvRemoteShowOsd(tvRemoteFormatOsd(getFilteredChannels(), state.activeChannel, state.lang)); }
}
function toggleMuteShortcut() {
  const muted = state.viewMode === "quad" ? multiview.toggleMute() : player.toggleMute();
  tvRemoteShowOsd(t(state.lang, muted ? "muteBtn" : "unmuteShort"));
}
function handleFullscreenChange(active) {
  if (active) { cinemaHud.showHud(); cinemaStage.syncControls(); return; }
  cinemaHud.hideHud(); cinemaHud.closeGuideDrawer(); cinemaHud.syncAll(); cinemaStage.syncControls();
}
function clearPendingQuickTune() { quickTune?.clearBuffer(); tvRemoteHideOsd(); }

function bindFilterEvents() {
  for (const btn of dom.langButtons) { btn.addEventListener("click", () => applyLanguageDirection(btn.dataset.langBtn)); }
  for (const [btn, mode] of [[dom.modeWatchBtn, "watch"], [dom.modeWallBtn, "wall"], [dom.modeQuadBtn, "quad"], [dom.wallShortcutBtn, "wall"]]) {
    btn?.addEventListener("click", () => setViewMode(mode));
  }
  dom.tvModeBtn?.addEventListener("click", () => applyTvMode(!state.tvMode, true));
  dom.autoPlayTvBtn?.addEventListener("click", () => applyAutoPlayTv(!state.autoPlayTv, true));
  dom.pinFavoritesBtn?.addEventListener("click", () => applyPinFavorites(!state.pinFavorites, true));
  bindSignOutConfirmation();
  dom.addChannelsBtn.addEventListener("click", () => {
    clearPendingQuickTune(); cinemaHud.closeQualityMenu(); cinemaHud.closeSettings(); epgGuide.close(); channelManager.open();
  });
  dom.searchInput.addEventListener("input", (e) => { state.query = e.target.value; renderChannelGrid(); });
  dom.searchInput.addEventListener("keydown", (event) => handleSearchInputKeydown(event, {
    inputEl: dom.searchInput, listEl: dom.grid, getQuery: () => state.query,
    clearQuery: () => { state.query = ""; dom.searchInput.value = ""; renderChannelGrid(); },
    getChannels: getFilteredChannels, onSelectChannel: (ch) => selectChannel(ch, "auto", true),
  }));
  dom.mainRegionSelect?.addEventListener("change", (e) => setMainRegion(e.target.value, true));
  dom.dialectSelect.addEventListener("change", (e) => { state.dialect = e.target.value; renderChannelGrid(); });
  dom.categorySelect.addEventListener("change", (e) => selectCategoryFilter(e.target.value, false));
  dom.favToggle.addEventListener("click", toggleFavoritesFilter);
  dom.webOnlyToggle.addEventListener("click", () => {
    state.browserReadyOnly = !state.browserReadyOnly;
    dom.webOnlyToggle.classList.toggle("active", state.browserReadyOnly);
    dom.webOnlyToggle.setAttribute("aria-pressed", String(state.browserReadyOnly)); renderChannelGrid();
  });
}

function toggleActiveFavorite() {
  if (!state.activeChannel) { return; }
  if (state.favorites.has(state.activeChannel.id)) { state.favorites.delete(state.activeChannel.id); } else { state.favorites.add(state.activeChannel.id); }
  userPrefsSaveFavorites(state.favorites); renderActiveHeader(); renderChannelGrid(); cinemaStage.syncControls();
}

function bindPlayerEvents() {
  dom.channelPicker.addEventListener("change", (e) => { const c = findChannelById(e.target.value); if (c) { selectChannel(c, "auto", true); } });
  dom.prevChannelBtn.addEventListener("click", () => zapChannel(-1));
  dom.nextChannelBtn.addEventListener("click", () => zapChannel(1));
  dom.lastChannelBtn?.addEventListener("click", () => recallLastChannel());
  dom.epgGuideBtn?.addEventListener("click", () => { cinemaHud.closeQualityMenu(); epgGuide.toggle(); });
  dom.switchSourceBtn.addEventListener("click", () => { if (state.activeChannel) { selectChannel(state.activeChannel, state.activeMode === "youtube" ? "hls" : "youtube", false); } });
  dom.favActiveBtn.addEventListener("click", toggleActiveFavorite);
  dom.grid.addEventListener("keydown", (event) => handleListKeydown(event, dom.grid));
}

function bindRemoteControllers() {
  quickTune = tvRemoteCreateQuickTune({
    getChannels: getFilteredChannels, isBlocked: hasOpenOverlay,
    focusSearch: () => { if (state.viewMode === "wall") { channelWall.focusSearch(); } else if (state.viewMode === "watch") { dom.searchInput.focus(); dom.searchInput.select(); } },
    showNotice: tvRemoteShowOsd, hideNotice: tvRemoteHideOsd, onZap: zapWithOsd,
    onLastChannel: recallLastChannel, onToggleMute: toggleMuteShortcut,
    onToggleGuide: toggleGuideShortcut, onToggleInfo: toggleInfoShortcut,
    onToggleWall: () => setViewMode(state.viewMode === "wall" ? "watch" : "wall"),
    onToggleQuad: () => { if (multiviewIsSupported()) { setViewMode(state.viewMode === "quad" ? "watch" : "quad"); } },
    onSelectChannel: (ch) => { selectChannel(ch, "auto", true); tvRemoteShowOsd(tvRemoteFormatOsd(getFilteredChannels(), ch, state.lang)); },
  });
  document.addEventListener("keydown", quickTune.handleKeydown, true);
  tvRemote = createTvRemoteController({
    fullscreenBtn: dom.fullscreenBtn, getLang: () => state.lang, getVideoEl: () => dom.video,
    isModalOpen: hasOpenOverlay, closeModal: closeTopOverlay,
    canArrowZap: () => state.viewMode === "watch", canFullscreen: () => state.viewMode === "watch",
    hasPendingDigits: () => Boolean(quickTune?.hasPendingDigits()), clearPendingDigits: clearPendingQuickTune,
    onZap: zapWithOsd, onLastChannel: recallLastChannel, onToggleMute: toggleMuteShortcut,
    onToggleGuide: toggleGuideShortcut, onToggleInfo: toggleInfoShortcut,
    getPlayerFocusTarget: () => dom.fullscreenBtn || dom.prevChannelBtn,
    getListFocusTarget: () => dom.grid?.querySelector?.('.channel-row[tabindex="0"]') || dom.grid?.querySelector?.(".channel-row"),
    onFullscreenChange: handleFullscreenChange,
  });
  tvRemote.attach();
  document.addEventListener("mousemove", () => { if (tvRemote.isFullscreen()) { cinemaHud.showHud(); } }, { passive: true });
}

const bgRefresher = userPrefsCreateBackgroundRefresher({
  getState: () => ({
    coreChannels: state.coreChannels, starterPacks: state.starterPacks, epgByChannel: state.epgByChannel,
    syncedChannels: state.syncedChannels, authActive: state.authActive, remoteSyncUrl: state.remoteSyncUrl,
    parseXmltv: epgGuideParseXmltv, fetchRemote: fetchRemoteSyncChannels,
  }),
  onUpdated: (next) => {
    state.coreChannels = next.coreChannels; state.starterPacks = next.starterPacks;
    state.epgByChannel = next.epgByChannel; state.syncedChannels = next.syncedChannels;
    rebuildVisibleCatalog();
    if (state.activeChannel) { state.activeChannel = state.channels.find((c) => c.id === state.activeChannel.id) || state.activeChannel; renderActiveHeader(); }
  },
});

function startPeriodicRefresh() {
  setInterval(() => {
    if (state.activeChannel) { cinemaStageRenderDockEpg(dom, state.epgByChannel, state.activeChannel.id, state.lang); }
    refreshChannelListEpg(dom.grid, getFilteredChannels(), {
      lang: state.lang, formatNowEpg: (id) => epgGuideFormatNow(state.epgByChannel, id, state.lang),
      getEpgProgress: (id) => epgGuideGetProgress(state.epgByChannel, id),
    });
    if (epgGuide.isOpen()) { epgGuide.refresh(); }
    if (state.viewMode === "wall") { channelWall.render(); }
    if (tvRemote?.isFullscreen() && !dom.hudBar?.classList?.contains("is-hidden")) { cinemaHud.showHud(); }
    bgRefresher.runIfStale();
  }, 60000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) { bgRefresher.runIfStale(); } });
}

function registerGlobalAppBridge() {
  globalThis.__KTV_APP__ = {
    zapChannel, recallLastChannel, closeTopOverlay, toggleFullscreen: () => tvRemote?.toggleFullscreen(),
    syncFullscreenButton: () => tvRemote?.syncButton(), togglePlayPause: () => player.togglePlayPause(),
    getActiveChannel: () => state.activeChannel, getLang: () => state.lang, isModalOpen: hasOpenOverlay,
    canArrowZap: () => state.viewMode === "watch", canFullscreen: () => state.viewMode === "watch",
    closeModal: closeTopOverlay, hasPendingDigits: () => Boolean(quickTune?.hasPendingDigits()),
    clearPendingDigits: clearPendingQuickTune, onFullscreenChange: handleFullscreenChange,
    onTvPlaybackState: (phase, ch) => cinemaStage.setPlaybackState(phase, ch || state.activeChannel),
    onTvTelemetry: (info) => { cinemaStage.updateTelemetry(info); cinemaHud.syncAll(); },
    onTvError: (errorType, ch, url) => errLogRecord("tizen_avplay_error", String(errorType || "AVPLAY_ERROR"), {
      fatal: true, channelId: ch?.id || state.activeChannel?.id || "",
      channelName: ch?.name_en || state.activeChannel?.name_en || "", url: url || "",
    }),
  };
}

function mountDiagnosticsSupport() {
  const getContext = () => ({
    activeChannel: state.activeChannel?.id || "", activeChannelName: state.activeChannel?.name_en || "",
    activeMode: state.activeMode, playerPhase: player.playbackPhase || "idle",
    resolution: cinemaStage.getLastTelemetry()?.height || 0, loaderMode: player.loaderMode,
    swControlled: Boolean(typeof navigator !== "undefined" && navigator.serviceWorker?.controller),
    online: typeof navigator !== "undefined" ? navigator.onLine !== false : true,
    viewMode: state.viewMode, mainRegion: state.mainRegion, homeRegions: [...state.homeRegions],
    enabledPacks: [...state.enabledPacks], customChannelCount: state.customChannels.length, channelCount: state.channels.length,
  });
  const diagPanel = errLogMountSettingsPanel(
    { list: dom.diagLogList, count: dom.settingsDiagCount, status: dom.diagStatus, health: dom.diagHealthStrip, filterBar: dom.diagFilterBar, copyBtn: dom.diagCopyBtn, downloadBtn: dom.diagDownloadBtn, clearBtn: dom.diagClearBtn },
    { getLang: () => state.lang, getContext }
  );
  errLogAttachGlobalHandlers(() => ({ channelId: state.activeChannel?.id || "", channelName: state.activeChannel?.name_en || "" }));
  return diagPanel;
}

async function init() {
  if (dom.modeQuadBtn && !multiviewIsSupported()) { dom.modeQuadBtn.hidden = true; }
  diagPanelRef = mountDiagnosticsSupport();
  bindFilterEvents(); bindPlayerEvents(); bindRemoteControllers();
  applyTvMode(state.tvMode, false); applyAutoPlayTv(state.autoPlayTv, false); applyLanguageDirection(state.lang);
  diagPanelRef.render(); registerGlobalAppBridge();
  Object.assign(state, await userPrefsLoadInitialDatasets({ remoteSyncUrl: state.remoteSyncUrl, parseXmltv: epgGuideParseXmltv, fetchRemote: fetchRemoteSyncChannels }));
  if (dom.settingsAuthSection) { dom.settingsAuthSection.hidden = !state.authActive; }
  rebuildVisibleCatalog();
  state.favorites = userPrefsSeedDefaultFavorites(state.favorites, state.channels);
  applyPinFavorites(state.pinFavorites, false);
  const initial = findChannelById(userPrefsLoadLastChannel());
  if (initial) { state.activeChannel = initial; renderActiveHeader(); syncQuickSwitcher(getFilteredChannels(), true); renderDiscovery(); }
  cinemaStage.renderHero();
  if (state.tvMode && state.autoPlayTv && initial) { selectChannel(initial, "auto", false); }
  else { (dom.heroActions?.querySelector?.("button") || dom.grid?.querySelector?.(".channel-row"))?.focus?.(); }
  startPeriodicRefresh();
  if ("serviceWorker" in navigator && window.location.protocol === "https:") { navigator.serviceWorker.register("./sw.js").catch(() => {}); }
}

init();
