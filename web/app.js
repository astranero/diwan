/**
 * Track A Kurdish Live TV PWA orchestrator ("Kurdish Sun Cinema").
 * Dual-script (ckb RTL / kmr LTR / en LTR), instant discovery chips, bilingual
 * EPG Schedule / "On Now" drawer, MRU recent strip, and Smart TV controls.
 */

import { normalizeSoraniDisplay } from "./normalize.js";
import { applyChromeLabels, channelDisplayName, channelSecondaryName, t } from "./i18n.js";
import { computeProgrammeProgress, findNowAndNext, formatLocalTime, parseXmltvDocument, pickLocalizedField } from "./epg.js";
import {
  USER_PREF_KEYS, userPrefsLoadFavorites, userPrefsLoadFlag, userPrefsLoadLang,
  userPrefsLoadLastChannel, userPrefsLoadPreviousChannel, userPrefsLoadRecent,
  userPrefsRecordRecent, userPrefsRecordSwitch, userPrefsSaveFavorites,
  userPrefsSaveFlag, userPrefsSaveLang,
} from "./user-prefs.js";
import { StreamPlayer } from "./player.js";
import {
  createChannelCrest, filterChannelList, handleListKeydown, handleSearchInputKeydown,
  refreshChannelListEpg, renderChannelList, renderFilterControls,
  syncListActiveRow, syncQuickSwitcherControls,
} from "./channel-grid.js";
import { discoveryRenderCategoryChips, discoveryRenderRecentStrip, discoverySyncLastButton } from "./discovery-bar.js";
import { epgGuideCreateController } from "./epg-guide.js";
import { computeZapTarget, createQuickTuneController, formatChannelOsdLabel, hideQuickOsd, showQuickOsd } from "./quick-tune.js";
import { createTvRemoteController } from "./tv-remote.js";
import {
  fetchRemoteSyncChannels, loadCustomChannels, loadEnabledPacks, loadRemoteSyncUrl,
  mergeAllChannels, mountChannelManager, saveCustomChannels, saveEnabledPacks, saveRemoteSyncUrl,
} from "./custom-channels.js";

const state = {
  lang: userPrefsLoadLang(),
  coreChannels: [],
  starterPacks: [],
  enabledPacks: loadEnabledPacks(),
  customChannels: loadCustomChannels(),
  syncedChannels: [],
  remoteSyncUrl: loadRemoteSyncUrl(),
  channels: [],
  epgByChannel: new Map(),
  favorites: userPrefsLoadFavorites(),
  recentIds: userPrefsLoadRecent(),
  previousChannelId: userPrefsLoadPreviousChannel(),
  query: "",
  dialect: "all",
  category: "all",
  favoritesOnly: false,
  browserReadyOnly: false,
  activeChannel: null,
  activeMode: "none",
  tvMode: Boolean(userPrefsLoadFlag(USER_PREF_KEYS.tvMode)),
};

const byId = (id) => document.getElementById(id);
const dom = {
  appTitle: byId("app-title"), appSubtitle: byId("app-subtitle"),
  tvModeBtn: byId("tv-mode-btn"), addChannelsBtn: byId("add-channels-btn"),
  packsCountBadge: byId("packs-count-badge"), langButtons: document.querySelectorAll("[data-lang-btn]"),
  searchInput: byId("search-input"), dialectSelect: byId("dialect-filter"),
  categorySelect: byId("category-filter"), favToggle: byId("favorites-toggle"),
  webOnlyToggle: byId("web-only-toggle"), categoryChips: byId("category-chips"),
  recentStrip: byId("recent-strip"), channelListHeading: byId("channel-list-heading"),
  quickSwitcher: byId("quick-switcher"), prevChannelBtn: byId("prev-channel-btn"),
  lastChannelBtn: byId("last-channel-btn"), channelPicker: byId("channel-picker"),
  nextChannelBtn: byId("next-channel-btn"), channelCount: byId("channel-count"),
  grid: byId("channel-grid"), playerStage: byId("player-stage"),
  video: byId("hls-video"), ytHost: byId("youtube-host"), unmuteBtn: byId("unmute-btn"),
  playerPlaceholder: byId("player-placeholder"), playerStatus: byId("player-status"),
  nowChannelCrest: byId("now-channel-crest"), nowTitle: byId("now-channel-title"),
  nowSecondary: byId("now-channel-secondary"), nowEpg: byId("now-epg-line"),
  nextEpg: byId("next-epg-line"), nowEpgProgress: byId("now-epg-progress"),
  nowEpgDesc: byId("now-epg-desc"), favActiveBtn: byId("fav-active-btn"),
  epgGuideBtn: byId("epg-guide-btn"), epgDrawer: byId("epg-drawer"),
  switchSourceBtn: byId("switch-source-btn"), openYoutubeLink: byId("open-youtube-link"),
  castBtn: byId("cast-btn"), airplayBtn: byId("airplay-btn"), pipBtn: byId("pip-btn"),
  theaterBtn: byId("theater-btn"), fullscreenBtn: byId("fullscreen-btn"),
  keyboardHint: byId("keyboard-hint"), modalRoot: byId("channel-modal-root"),
  footerNote: byId("footer-note"), footerM3u: byId("footer-m3u"),
  footerAllM3u: byId("footer-all-m3u"), footerEpg: byId("footer-epg"),
};

const player = new StreamPlayer({
  videoEl: dom.video, youtubeHostEl: dom.ytHost, statusEl: dom.playerStatus,
  castBtn: dom.castBtn, unmuteBtn: dom.unmuteBtn,
  onError: (key) => {
    dom.playerStatus.textContent = t(state.lang, key);
    dom.playerStatus.hidden = false;
  },
  onYoutubeOffline: (channel) => {
    if (channel?.youtube) {
      channel.youtube.live_now = false;
    }
    state.activeMode = "none";
    renderActiveHeader();
    renderChannelGrid();
  },
});

function selectAndReveal(ch) {
  selectChannel(ch, "auto", true);
  revealPlayerIfAboveViewport();
}

const epgGuide = epgGuideCreateController({
  drawerEl: dom.epgDrawer,
  triggerEl: dom.epgGuideBtn,
  getLang: () => state.lang,
  getActiveChannel: () => state.activeChannel,
  getChannels: () => state.channels,
  getEpgByChannel: () => state.epgByChannel,
  onSelectChannel: selectAndReveal,
});

const channelManager = mountChannelManager({
  rootEl: dom.modalRoot,
  getLang: () => state.lang,
  getStarterPacks: () => state.starterPacks,
  getEnabledPacks: () => state.enabledPacks,
  getCustomChannels: () => state.customChannels,
  getRemoteSyncUrl: () => state.remoteSyncUrl,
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

async function fetchWithFallback(paths) {
  for (const url of paths) {
    try {
      const resp = await fetch(url, { cache: "no-cache" });
      if (resp.redirected && new URL(resp.url).pathname.startsWith("/_auth/")) {
        window.location.assign(resp.url);
        return null;
      }
      if (resp.ok) { return resp; }
    } catch { /* Try next fallback path. */ }
  }
  return null;
}

function isChannelLivePlayable(ch) {
  return player.canPlayHls(ch) || Boolean(ch.youtube?.channel_id && ch.youtube.live_now === true);
}

function getFilteredChannels() {
  return filterChannelList(state.channels, {
    favorites: state.favorites, favoritesOnly: state.favoritesOnly,
    browserReadyOnly: state.browserReadyOnly, dialect: state.dialect,
    category: state.category, query: state.query, canPlayHls: (ch) => player.canPlayHls(ch),
  });
}

function formatNowEpgSnippet(channelId) {
  const { now } = findNowAndNext(state.epgByChannel.get(channelId));
  if (!now) { return ""; }
  const title = pickLocalizedField(now.titles, state.lang);
  return title ? `${formatLocalTime(now.startMs)} ${title}` : "";
}

function getChannelEpgProgress(channelId) {
  const { now } = findNowAndNext(state.epgByChannel.get(channelId));
  return computeProgrammeProgress(now);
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
      if (clearFavs && state.favoritesOnly) {
        state.favoritesOnly = false;
        syncFavToggleButton();
      }
      if (dom.categorySelect) { dom.categorySelect.value = cat; }
      renderChannelGrid();
    },
    onToggleFavorites: () => {
      state.favoritesOnly = !state.favoritesOnly;
      syncFavToggleButton();
      renderChannelGrid();
    },
  });
  discoveryRenderRecentStrip(dom.recentStrip, state.recentIds, state.channels, {
    lang: state.lang, activeChannelId: state.activeChannel?.id || null,
    isPlaying: state.activeMode !== "none",
    onSelectChannel: selectAndReveal,
  });
  const prevCh = state.previousChannelId && state.previousChannelId !== state.activeChannel?.id
    ? state.channels.find((c) => c.id === state.previousChannelId) || null
    : null;
  discoverySyncLastButton(dom.lastChannelBtn, dom.quickSwitcher, prevCh, state.lang);
}

function renderFilterOptions() {
  const synced = renderFilterControls(dom.dialectSelect, dom.categorySelect, state.channels, state);
  state.category = synced.category;
}

function syncQuickSwitcher(list, forcePicker = true) {
  syncQuickSwitcherControls(
    { prevBtn: dom.prevChannelBtn, nextBtn: dom.nextChannelBtn, picker: dom.channelPicker },
    list,
    { lang: state.lang, favorites: state.favorites, activeChannel: state.activeChannel, isPlaying: state.activeMode !== "none" },
    forcePicker
  );
}

function revealPlayerIfAboveViewport() {
  const rect = dom.playerStage?.getBoundingClientRect?.();
  if (rect && rect.top < 0 && typeof dom.playerStage.scrollIntoView === "function") {
    dom.playerStage.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }
}

function renderChannelGrid(forcePicker = true) {
  const list = getFilteredChannels();
  dom.channelCount.textContent = `${list.length} ${t(state.lang, "channelsCount")}`;
  renderChannelList(dom.grid, list, {
    lang: state.lang, favorites: state.favorites,
    activeChannelId: state.activeMode !== "none" ? state.activeChannel?.id : null,
    canPlayHls: (ch) => player.canPlayHls(ch),
    formatNowEpg: formatNowEpgSnippet,
    getEpgProgress: getChannelEpgProgress,
    onSelect: (ch) => {
      selectChannel(ch, "auto", false);
      revealPlayerIfAboveViewport();
    },
  });
  syncQuickSwitcher(list, forcePicker);
  renderDiscovery();
}

function rebuildVisibleCatalog() {
  const combined = mergeAllChannels(
    state.coreChannels, state.starterPacks, state.enabledPacks, state.customChannels, state.syncedChannels
  );
  state.channels = combined.filter(isChannelLivePlayable);
  if (dom.packsCountBadge) {
    const packTotal = state.starterPacks.reduce((sum, p) => sum + (p.channels?.length || 0), 0);
    dom.packsCountBadge.textContent = `+${packTotal}`;
    dom.packsCountBadge.hidden = packTotal <= 0;
  }
  renderFilterOptions();
  renderChannelGrid();
}

function renderActiveEpg(channelId) {
  const { now, next } = findNowAndNext(state.epgByChannel.get(channelId));
  if (!now && !next) {
    dom.nowEpg.textContent = t(state.lang, "noEpg");
    dom.nextEpg.textContent = "";
    if (dom.nowEpgProgress) { dom.nowEpgProgress.hidden = true; }
    if (dom.nowEpgDesc) { dom.nowEpgDesc.hidden = true; }
    return;
  }
  dom.nowEpg.textContent = now
    ? `${t(state.lang, "nowPlaying")}: ${formatLocalTime(now.startMs)}–${formatLocalTime(now.stopMs)} ${pickLocalizedField(now.titles, state.lang)}`
    : "";
  dom.nextEpg.textContent = next
    ? `${t(state.lang, "upNext")}: ${formatLocalTime(next.startMs)} ${pickLocalizedField(next.titles, state.lang)}`
    : "";
  const pct = computeProgrammeProgress(now);
  if (dom.nowEpgProgress) {
    dom.nowEpgProgress.hidden = pct === null;
    if (pct !== null) { dom.nowEpgProgress.value = pct; }
  }
  const desc = now ? pickLocalizedField(now.descs, state.lang) : "";
  if (dom.nowEpgDesc) {
    dom.nowEpgDesc.textContent = normalizeSoraniDisplay(desc);
    dom.nowEpgDesc.hidden = !desc;
  }
}

function renderActiveCrest(ch, primaryName) {
  if (!dom.nowChannelCrest) {
    return;
  }
  const crest = createChannelCrest(ch, primaryName, "now-crest");
  dom.nowChannelCrest.className = crest.className;
  dom.nowChannelCrest.dataset.cat = crest.dataset.cat;
  dom.nowChannelCrest.replaceChildren(...crest.childNodes);
  dom.nowChannelCrest.hidden = false;
}

function renderActiveSourceButtons(ch) {
  const isFav = state.favorites.has(ch.id);
  dom.favActiveBtn.hidden = false;
  dom.favActiveBtn.textContent = isFav ? "★" : "☆";
  dom.favActiveBtn.title = t(state.lang, isFav ? "favoriteRemove" : "favoriteAdd");

  const ytLive = Boolean(ch.youtube?.channel_id && ch.youtube.live_now === true);
  const hasBoth = Boolean(player.canPlayHls(ch) && ytLive && state.activeMode !== "none");
  dom.switchSourceBtn.hidden = !hasBoth;
  if (hasBoth) {
    dom.switchSourceBtn.textContent = t(state.lang, state.activeMode === "youtube" ? "switchToHls" : "switchToYoutube");
  }
  dom.openYoutubeLink.hidden = !ytLive;
  if (ytLive) {
    dom.openYoutubeLink.href = `https://www.youtube.com/channel/${encodeURIComponent(ch.youtube.channel_id)}/live`;
    dom.openYoutubeLink.textContent = t(state.lang, "openYoutube");
  }
}

function renderIdleHeader() {
  dom.nowTitle.textContent = t(state.lang, "appTitle");
  dom.nowSecondary.textContent = "";
  dom.nowEpg.textContent = "";
  dom.nextEpg.textContent = "";
  if (dom.nowChannelCrest) { dom.nowChannelCrest.hidden = true; }
  if (dom.nowEpgProgress) { dom.nowEpgProgress.hidden = true; }
  if (dom.nowEpgDesc) { dom.nowEpgDesc.hidden = true; }
  dom.switchSourceBtn.hidden = true;
  dom.openYoutubeLink.hidden = true;
  dom.favActiveBtn.hidden = true;
}

function renderActiveHeader() {
  const ch = state.activeChannel;
  if (!ch) {
    renderIdleHeader();
    return;
  }
  const primaryName = normalizeSoraniDisplay(channelDisplayName(ch, state.lang));
  dom.nowTitle.textContent = primaryName;
  dom.nowSecondary.textContent = normalizeSoraniDisplay(channelSecondaryName(ch, state.lang));
  renderActiveCrest(ch, primaryName);
  renderActiveSourceButtons(ch);
  renderActiveEpg(ch.id);
}

function applyLanguageDirection(lang) {
  state.lang = applyChromeLabels(dom, lang, state.activeMode === "none");
  userPrefsSaveLang(state.lang);
  renderFilterOptions();
  renderActiveHeader();
  renderChannelGrid();
  if (channelManager.isOpen()) { channelManager.refresh(); }
  if (epgGuide.isOpen()) { epgGuide.refresh(); }
}

function selectChannel(channel, mode, shouldScrollList = false) {
  const prevActiveId = state.activeMode !== "none" ? state.activeChannel?.id || "" : "";
  const switched = userPrefsRecordSwitch(prevActiveId, channel.id, state.previousChannelId);
  state.previousChannelId = switched.previousChannelId;
  state.recentIds = userPrefsRecordRecent(state.recentIds, channel.id);
  state.activeChannel = channel;
  dom.playerPlaceholder.hidden = true;
  dom.playerStatus.hidden = true;
  state.activeMode = player.play(channel, mode);
  renderActiveHeader();
  syncListActiveRow(dom.grid, state.activeMode !== "none" ? state.activeChannel?.id : null, shouldScrollList);
  syncQuickSwitcher(getFilteredChannels(), true);
  renderDiscovery();
}

function recallLastChannel() {
  if (!state.previousChannelId) { return null; }
  const prev = state.channels.find((c) => c.id === state.previousChannelId);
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
  state.tvMode = Boolean(enabled);
  document.body?.classList?.toggle("tv-mode", state.tvMode);
  if (dom.tvModeBtn) {
    dom.tvModeBtn.classList.toggle("active", state.tvMode);
    dom.tvModeBtn.setAttribute("aria-pressed", String(state.tvMode));
  }
  if (persist) { userPrefsSaveFlag(USER_PREF_KEYS.tvMode, state.tvMode); }
}

function closeTopOverlay() {
  if (channelManager.isOpen()) { channelManager.close(); return true; }
  if (epgGuide.isOpen()) { epgGuide.close(); return true; }
  return false;
}

let quickTune = null;
let tvRemote = null;

function bindFilterEvents() {
  for (const btn of dom.langButtons) {
    btn.addEventListener("click", () => applyLanguageDirection(btn.dataset.langBtn));
  }
  dom.tvModeBtn?.addEventListener("click", () => applyTvMode(!state.tvMode, true));
  dom.addChannelsBtn.addEventListener("click", () => {
    quickTune?.clearBuffer();
    hideQuickOsd();
    epgGuide.close();
    channelManager.open();
  });
  dom.searchInput.addEventListener("input", (e) => { state.query = e.target.value; renderChannelGrid(); });
  dom.searchInput.addEventListener("keydown", (event) => handleSearchInputKeydown(event, {
    inputEl: dom.searchInput, listEl: dom.grid, getQuery: () => state.query,
    clearQuery: () => { state.query = ""; dom.searchInput.value = ""; renderChannelGrid(); },
    getChannels: getFilteredChannels, onSelectChannel: (ch) => selectChannel(ch, "auto", true),
  }));
  dom.dialectSelect.addEventListener("change", (e) => { state.dialect = e.target.value; renderChannelGrid(); });
  dom.categorySelect.addEventListener("change", (e) => { state.category = e.target.value; renderChannelGrid(); });
  dom.favToggle.addEventListener("click", () => {
    state.favoritesOnly = !state.favoritesOnly;
    syncFavToggleButton();
    renderChannelGrid();
  });
  dom.webOnlyToggle.addEventListener("click", () => {
    state.browserReadyOnly = !state.browserReadyOnly;
    dom.webOnlyToggle.classList.toggle("active", state.browserReadyOnly);
    dom.webOnlyToggle.setAttribute("aria-pressed", String(state.browserReadyOnly));
    renderChannelGrid();
  });
}

function bindPlayerAndRemoteEvents() {
  dom.channelPicker.addEventListener("change", (e) => {
    const chosen = state.channels.find((c) => c.id === e.target.value);
    if (chosen) { selectChannel(chosen, "auto", true); }
  });
  dom.prevChannelBtn.addEventListener("click", () => zapChannel(-1));
  dom.nextChannelBtn.addEventListener("click", () => zapChannel(1));
  dom.lastChannelBtn?.addEventListener("click", () => recallLastChannel());
  dom.epgGuideBtn?.addEventListener("click", () => epgGuide.toggle());
  dom.switchSourceBtn.addEventListener("click", () => {
    if (state.activeChannel) {
      selectChannel(state.activeChannel, state.activeMode === "youtube" ? "hls" : "youtube", false);
    }
  });
  dom.favActiveBtn.addEventListener("click", () => {
    if (!state.activeChannel) { return; }
    const cid = state.activeChannel.id;
    if (state.favorites.has(cid)) { state.favorites.delete(cid); } else { state.favorites.add(cid); }
    userPrefsSaveFavorites(state.favorites);
    renderActiveHeader();
    renderChannelGrid();
  });
  dom.grid.addEventListener("keydown", (event) => handleListKeydown(event, dom.grid));

  quickTune = createQuickTuneController({
    getChannels: getFilteredChannels,
    isBlocked: () => channelManager.isOpen() || epgGuide.isOpen(),
    focusSearch: () => { dom.searchInput.focus(); dom.searchInput.select(); },
    showNotice: showQuickOsd, hideNotice: hideQuickOsd, onZap: zapWithOsd,
    onSelectChannel: (ch) => {
      selectChannel(ch, "auto", true);
      showQuickOsd(formatChannelOsdLabel(getFilteredChannels(), ch, state.lang));
    },
  });
  document.addEventListener("keydown", quickTune.handleKeydown, true);

  tvRemote = createTvRemoteController({
    fullscreenBtn: dom.fullscreenBtn, getLang: () => state.lang, getVideoEl: () => dom.video,
    isModalOpen: () => channelManager.isOpen() || epgGuide.isOpen(),
    closeModal: closeTopOverlay,
    hasPendingDigits: () => Boolean(quickTune?.hasPendingDigits()),
    clearPendingDigits: () => quickTune?.clearBuffer(), onZap: zapWithOsd,
  });
  tvRemote.attach();
}

async function readJsonField(resp, fieldName) {
  if (!resp) { return null; }
  try {
    const payload = await resp.json();
    return Array.isArray(payload[fieldName]) ? payload[fieldName] : null;
  } catch { return null; }
}

function applyInlineFallback() {
  const inlineData = globalThis.__KTV_INLINE_DATA__;
  if (!inlineData) { return; }
  state.coreChannels = Array.isArray(inlineData.catalog?.channels) ? inlineData.catalog.channels : [];
  state.starterPacks = Array.isArray(inlineData.starterPacks?.packs) ? inlineData.starterPacks.packs : [];
  if (typeof inlineData.epgXml === "string") { state.epgByChannel = parseXmltvDocument(inlineData.epgXml); }
}

async function loadInitialDatasets() {
  applyInlineFallback();
  if (!(window.location.protocol === "file:" && state.coreChannels.length > 0)) {
    const [catalogResp, packsResp, epgResp] = await Promise.all([
      fetchWithFallback(["./data/catalog.json", "../dist/catalog.json"]),
      fetchWithFallback(["./data/starter-packs.json", "../dist/starter-packs.json"]),
      fetchWithFallback(["./data/epg.xml", "../dist/epg.xml"]),
    ]);
    state.coreChannels = (await readJsonField(catalogResp, "channels")) || state.coreChannels;
    state.starterPacks = (await readJsonField(packsResp, "packs")) || state.starterPacks;
    if (epgResp) {
      try { state.epgByChannel = parseXmltvDocument(await epgResp.text()); } catch { /* keep inline */ }
    }
  }
  if (state.remoteSyncUrl) {
    state.syncedChannels = await fetchRemoteSyncChannels(state.remoteSyncUrl).catch(() => []);
  }
}

async function init() {
  bindFilterEvents();
  bindPlayerAndRemoteEvents();
  applyTvMode(state.tvMode, false);
  applyLanguageDirection(state.lang);
  globalThis.__KTV_APP__ = {
    zapChannel, recallLastChannel, closeTopOverlay,
    toggleFullscreen: () => tvRemote?.toggleFullscreen(),
    syncFullscreenButton: () => tvRemote?.syncButton(),
    getActiveChannel: () => state.activeChannel, getLang: () => state.lang,
    isModalOpen: () => channelManager.isOpen() || epgGuide.isOpen(),
    closeModal: closeTopOverlay,
  };

  await loadInitialDatasets();
  rebuildVisibleCatalog();

  const lastId = userPrefsLoadLastChannel();
  const initial = state.channels.find((c) => c.id === lastId);
  if (initial) {
    state.activeChannel = initial;
    renderActiveHeader();
    syncQuickSwitcher(getFilteredChannels(), true);
    renderDiscovery();
  }

  setInterval(() => {
    if (state.activeChannel) { renderActiveEpg(state.activeChannel.id); }
    refreshChannelListEpg(dom.grid, getFilteredChannels(), {
      lang: state.lang, formatNowEpg: formatNowEpgSnippet, getEpgProgress: getChannelEpgProgress,
    });
    if (epgGuide.isOpen()) { epgGuide.refresh(); }
  }, 60000);

  if ("serviceWorker" in navigator && window.location.protocol === "https:") {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  }
}

init();
