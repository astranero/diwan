/**
 * Track A Kurdish Live TV PWA controller.
 * Dual-script (ckb RTL / kmr LTR / en LTR), instant search, Now/Next EPG,
 * in-app "+ Add Channels" Starter Packs & M3U manager, favorites persistence,
 * zero-dead-entry filtering, and RTL-aware D-pad/TV remote navigation.
 */

import { normalizeSoraniDisplay } from "./normalize.js";
import { SUPPORTED_LANGS, applyChromeLabels, channelDisplayName, channelSecondaryName, t } from "./i18n.js";
import { findNowAndNext, formatLocalTime, parseXmltvDocument, pickLocalizedField } from "./epg.js";
import { StreamPlayer } from "./player.js";
import {
  filterChannelList, handleListKeydown, handleSearchInputKeydown,
  renderChannelList, renderFilterControls, syncListActiveRow, syncQuickSwitcherControls,
} from "./channel-grid.js";
import { computeZapTarget, createQuickTuneController, formatChannelOsdLabel, hideQuickOsd, showQuickOsd } from "./quick-tune.js";
import { createTvRemoteController } from "./tv-remote.js";
import {
  fetchRemoteSyncChannels, loadCustomChannels, loadEnabledPacks, loadRemoteSyncUrl,
  mergeAllChannels, mountChannelManager, safeGetStorage, safeSetStorage,
  saveCustomChannels, saveEnabledPacks, saveRemoteSyncUrl,
} from "./custom-channels.js";

const STORAGE_KEYS = {
  lang: "kurdish_tv_lang",
  favorites: "kurdish_tv_favorites",
  lastChannel: "kurdish_tv_last_channel",
};

const state = {
  lang: loadStoredLang(),
  coreChannels: [],
  starterPacks: [],
  enabledPacks: loadEnabledPacks(),
  customChannels: loadCustomChannels(),
  syncedChannels: [],
  remoteSyncUrl: loadRemoteSyncUrl(),
  channels: [],
  epgByChannel: new Map(),
  favorites: loadFavorites(),
  query: "",
  dialect: "all",
  category: "all",
  favoritesOnly: false,
  browserReadyOnly: false,
  activeChannel: null,
  activeMode: "none",
};

const dom = {
  appTitle: document.getElementById("app-title"),
  appSubtitle: document.getElementById("app-subtitle"),
  addChannelsBtn: document.getElementById("add-channels-btn"),
  langButtons: document.querySelectorAll("[data-lang-btn]"),
  searchInput: document.getElementById("search-input"),
  dialectSelect: document.getElementById("dialect-filter"),
  categorySelect: document.getElementById("category-filter"),
  favToggle: document.getElementById("favorites-toggle"),
  webOnlyToggle: document.getElementById("web-only-toggle"),
  channelListHeading: document.getElementById("channel-list-heading"),
  quickSwitcher: document.getElementById("quick-switcher"),
  channelPicker: document.getElementById("channel-picker"),
  prevChannelBtn: document.getElementById("prev-channel-btn"),
  nextChannelBtn: document.getElementById("next-channel-btn"),
  channelCount: document.getElementById("channel-count"),
  grid: document.getElementById("channel-grid"),
  playerStage: document.getElementById("player-stage"),
  video: document.getElementById("hls-video"),
  ytHost: document.getElementById("youtube-host"),
  unmuteBtn: document.getElementById("unmute-btn"),
  playerPlaceholder: document.getElementById("player-placeholder"),
  playerStatus: document.getElementById("player-status"),
  nowTitle: document.getElementById("now-channel-title"),
  nowSecondary: document.getElementById("now-channel-secondary"),
  nowEpg: document.getElementById("now-epg-line"),
  nextEpg: document.getElementById("next-epg-line"),
  switchSourceBtn: document.getElementById("switch-source-btn"),
  openYoutubeLink: document.getElementById("open-youtube-link"),
  favActiveBtn: document.getElementById("fav-active-btn"),
  castBtn: document.getElementById("cast-btn"),
  fullscreenBtn: document.getElementById("fullscreen-btn"),
  keyboardHint: document.getElementById("keyboard-hint"),
  modalRoot: document.getElementById("channel-modal-root"),
};

const player = new StreamPlayer({
  videoEl: dom.video,
  youtubeHostEl: dom.ytHost,
  statusEl: dom.playerStatus,
  castBtn: dom.castBtn,
  unmuteBtn: dom.unmuteBtn,
  onError: (key) => {
    dom.playerStatus.textContent = t(state.lang, key);
    dom.playerStatus.hidden = false;
  },
  onYoutubeOffline: (channel) => {
    if (channel && channel.youtube) {
      channel.youtube.live_now = false;
    }
    state.activeMode = "none";
    renderActiveHeader();
    renderChannelGrid();
  },
});

const channelManager = mountChannelManager({
  rootEl: dom.modalRoot,
  getLang: () => state.lang,
  getStarterPacks: () => state.starterPacks,
  getEnabledPacks: () => state.enabledPacks,
  getCustomChannels: () => state.customChannels,
  getRemoteSyncUrl: () => state.remoteSyncUrl,
  onTogglePack: (packId, enabled) => {
    if (enabled) {
      state.enabledPacks.add(packId);
    } else {
      state.enabledPacks.delete(packId);
    }
    saveEnabledPacks(state.enabledPacks);
    rebuildVisibleCatalog();
  },
  onAddCustomChannels: (added) => {
    const byId = new Map(state.customChannels.map((c) => [c.id, c]));
    for (const ch of added) {
      byId.set(ch.id, ch);
    }
    state.customChannels = [...byId.values()];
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

function loadStoredLang() {
  const saved = safeGetStorage(STORAGE_KEYS.lang);
  return saved && SUPPORTED_LANGS[saved] ? saved : "ckb";
}

function loadFavorites() {
  try {
    const parsed = JSON.parse(safeGetStorage(STORAGE_KEYS.favorites) || "[]");
    return new Set(Array.isArray(parsed) ? parsed : []);
  } catch {
    return new Set();
  }
}

function saveFavorites() {
  safeSetStorage(STORAGE_KEYS.favorites, JSON.stringify([...state.favorites]));
}

async function fetchWithFallback(paths) {
  for (const url of paths) {
    try {
      const resp = await fetch(url, { cache: "no-cache" });
      if (resp.redirected && new URL(resp.url).pathname.startsWith("/_auth/")) {
        window.location.assign(resp.url);
        return null;
      }
      if (resp.ok) {
        return resp;
      }
    } catch {
      // Try next fallback path.
    }
  }
  return null;
}

function isChannelLivePlayable(ch) {
  if (player.canPlayHls(ch)) {
    return true;
  }
  return Boolean(ch.youtube?.channel_id && ch.youtube.live_now === true);
}

function rebuildVisibleCatalog() {
  const combined = mergeAllChannels(
    state.coreChannels,
    state.starterPacks,
    state.enabledPacks,
    state.customChannels,
    state.syncedChannels
  );
  state.channels = combined.filter(isChannelLivePlayable);
  renderFilterOptions();
  renderChannelGrid();
}

function applyLanguageDirection(lang) {
  state.lang = applyChromeLabels(dom, lang, state.activeMode === "none");
  safeSetStorage(STORAGE_KEYS.lang, state.lang);
  renderFilterOptions();
  renderActiveHeader();
  renderChannelGrid();
  if (channelManager.isOpen()) {
    channelManager.refresh();
  }
}

function renderFilterOptions() {
  const synced = renderFilterControls(dom.dialectSelect, dom.categorySelect, state.channels, state);
  state.category = synced.category;
}

function getFilteredChannels() {
  return filterChannelList(state.channels, {
    favorites: state.favorites,
    favoritesOnly: state.favoritesOnly,
    browserReadyOnly: state.browserReadyOnly,
    dialect: state.dialect,
    category: state.category,
    query: state.query,
    canPlayHls: (ch) => player.canPlayHls(ch),
  });
}

function formatNowEpgSnippet(channelId) {
  const { now } = findNowAndNext(state.epgByChannel.get(channelId));
  if (!now) {
    return "";
  }
  const title = pickLocalizedField(now.titles, state.lang);
  return title ? `${formatLocalTime(now.startMs)} ${title}` : "";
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
    lang: state.lang,
    favorites: state.favorites,
    activeChannelId: state.activeMode !== "none" ? state.activeChannel?.id : null,
    canPlayHls: (ch) => player.canPlayHls(ch),
    formatNowEpg: formatNowEpgSnippet,
    onSelect: (ch) => {
      selectChannel(ch, "auto", false);
      revealPlayerIfAboveViewport();
    },
  });
  syncQuickSwitcher(list, forcePicker);
}

function renderActiveHeader() {
  const ch = state.activeChannel;
  if (!ch) {
    dom.nowTitle.textContent = t(state.lang, "appTitle");
    dom.nowSecondary.textContent = "";
    dom.nowEpg.textContent = "";
    dom.nextEpg.textContent = "";
    dom.switchSourceBtn.hidden = true;
    dom.openYoutubeLink.hidden = true;
    dom.favActiveBtn.hidden = true;
    return;
  }

  dom.nowTitle.textContent = normalizeSoraniDisplay(channelDisplayName(ch, state.lang));
  dom.nowSecondary.textContent = normalizeSoraniDisplay(channelSecondaryName(ch, state.lang));

  const isFav = state.favorites.has(ch.id);
  dom.favActiveBtn.hidden = false;
  dom.favActiveBtn.textContent = isFav ? "★" : "☆";
  dom.favActiveBtn.title = t(state.lang, isFav ? "favoriteRemove" : "favoriteAdd");

  const ytLive = Boolean(ch.youtube?.channel_id && ch.youtube.live_now === true);
  const hasBoth = Boolean(player.canPlayHls(ch) && ytLive && state.activeMode !== "none");
  dom.switchSourceBtn.hidden = !hasBoth;
  if (hasBoth) {
    const nextKey = state.activeMode === "youtube" ? "switchToHls" : "switchToYoutube";
    dom.switchSourceBtn.textContent = t(state.lang, nextKey);
  }

  if (ytLive) {
    dom.openYoutubeLink.hidden = false;
    dom.openYoutubeLink.href = `https://www.youtube.com/channel/${encodeURIComponent(ch.youtube.channel_id)}/live`;
    dom.openYoutubeLink.textContent = t(state.lang, "openYoutube");
  } else {
    dom.openYoutubeLink.hidden = true;
  }

  renderActiveEpg(ch.id);
}

function renderActiveEpg(channelId) {
  const { now, next } = findNowAndNext(state.epgByChannel.get(channelId));
  if (!now && !next) {
    dom.nowEpg.textContent = t(state.lang, "noEpg");
    dom.nextEpg.textContent = "";
    return;
  }
  if (now) {
    const title = pickLocalizedField(now.titles, state.lang);
    dom.nowEpg.textContent = `${t(state.lang, "nowPlaying")}: ${formatLocalTime(now.startMs)}–${formatLocalTime(now.stopMs)} ${title}`;
  } else {
    dom.nowEpg.textContent = "";
  }
  if (next) {
    const title = pickLocalizedField(next.titles, state.lang);
    dom.nextEpg.textContent = `${t(state.lang, "upNext")}: ${formatLocalTime(next.startMs)} ${title}`;
  } else {
    dom.nextEpg.textContent = "";
  }
}

function selectChannel(channel, mode, shouldScrollList = false) {
  state.activeChannel = channel;
  safeSetStorage(STORAGE_KEYS.lastChannel, channel.id);
  dom.playerPlaceholder.hidden = true;
  dom.playerStatus.hidden = true;
  state.activeMode = player.play(channel, mode);
  renderActiveHeader();
  const activeId = state.activeMode !== "none" ? state.activeChannel?.id : null;
  syncListActiveRow(dom.grid, activeId, shouldScrollList);
  syncQuickSwitcher(getFilteredChannels(), true);
}

function zapChannel(delta) {
  const target = computeZapTarget(getFilteredChannels(), state.activeChannel, delta);
  if (target) {
    selectChannel(target, "auto", true);
  }
  return target;
}

function zapWithOsd(delta) {
  const target = zapChannel(delta);
  if (target) {
    showQuickOsd(formatChannelOsdLabel(getFilteredChannels(), target, state.lang));
  }
  return target;
}

let quickTune = null;
let tvRemote = null;

function bindFilterEvents() {
  for (const btn of dom.langButtons) {
    btn.addEventListener("click", () => applyLanguageDirection(btn.dataset.langBtn));
  }
  dom.addChannelsBtn.addEventListener("click", () => {
    quickTune?.clearBuffer();
    hideQuickOsd();
    channelManager.open();
  });
  dom.searchInput.addEventListener("input", (e) => {
    state.query = e.target.value;
    renderChannelGrid();
  });
  dom.searchInput.addEventListener("keydown", (event) =>
    handleSearchInputKeydown(event, {
      inputEl: dom.searchInput,
      listEl: dom.grid,
      getQuery: () => state.query,
      clearQuery: () => {
        state.query = "";
        dom.searchInput.value = "";
        renderChannelGrid();
      },
      getChannels: getFilteredChannels,
      onSelectChannel: (ch) => selectChannel(ch, "auto", true),
    })
  );
  dom.dialectSelect.addEventListener("change", (e) => {
    state.dialect = e.target.value;
    renderChannelGrid();
  });
  dom.categorySelect.addEventListener("change", (e) => {
    state.category = e.target.value;
    renderChannelGrid();
  });
  dom.favToggle.addEventListener("click", () => {
    state.favoritesOnly = !state.favoritesOnly;
    dom.favToggle.classList.toggle("active", state.favoritesOnly);
    dom.favToggle.setAttribute("aria-pressed", String(state.favoritesOnly));
    renderChannelGrid();
  });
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
    if (chosen) {
      selectChannel(chosen, "auto", true);
    }
  });
  dom.prevChannelBtn.addEventListener("click", () => zapChannel(-1));
  dom.nextChannelBtn.addEventListener("click", () => zapChannel(1));
  dom.switchSourceBtn.addEventListener("click", () => {
    if (state.activeChannel) {
      const nextMode = state.activeMode === "youtube" ? "hls" : "youtube";
      selectChannel(state.activeChannel, nextMode, false);
    }
  });
  dom.favActiveBtn.addEventListener("click", () => {
    if (!state.activeChannel) {
      return;
    }
    const cid = state.activeChannel.id;
    if (state.favorites.has(cid)) {
      state.favorites.delete(cid);
    } else {
      state.favorites.add(cid);
    }
    saveFavorites();
    renderActiveHeader();
    renderChannelGrid();
  });
  dom.grid.addEventListener("keydown", (event) => handleListKeydown(event, dom.grid));
}

function bindRemoteEvents() {
  quickTune = createQuickTuneController({
    getChannels: getFilteredChannels,
    isBlocked: () => channelManager.isOpen(),
    focusSearch: () => {
      dom.searchInput.focus();
      dom.searchInput.select();
    },
    showNotice: showQuickOsd,
    hideNotice: hideQuickOsd,
    onZap: zapWithOsd,
    onSelectChannel: (ch) => {
      selectChannel(ch, "auto", true);
      showQuickOsd(formatChannelOsdLabel(getFilteredChannels(), ch, state.lang));
    },
  });
  document.addEventListener("keydown", quickTune.handleKeydown, true);

  tvRemote = createTvRemoteController({
    fullscreenBtn: dom.fullscreenBtn,
    getLang: () => state.lang,
    getVideoEl: () => dom.video,
    isModalOpen: () => channelManager.isOpen(),
    closeModal: () => channelManager.close(),
    hasPendingDigits: () => Boolean(quickTune?.hasPendingDigits()),
    clearPendingDigits: () => quickTune?.clearBuffer(),
    onZap: zapWithOsd,
  });
  tvRemote.attach();
}

function bindEvents() {
  bindFilterEvents();
  bindPlayerEvents();
  bindRemoteEvents();
}

async function readJsonField(resp, fieldName) {
  if (!resp) {
    return null;
  }
  try {
    const payload = await resp.json();
    return Array.isArray(payload[fieldName]) ? payload[fieldName] : null;
  } catch {
    return null;
  }
}

function applyInlineFallback() {
  const inlineData = globalThis.__KTV_INLINE_DATA__;
  if (!inlineData) {
    return;
  }
  state.coreChannels = Array.isArray(inlineData.catalog?.channels) ? inlineData.catalog.channels : [];
  state.starterPacks = Array.isArray(inlineData.starterPacks?.packs) ? inlineData.starterPacks.packs : [];
  if (typeof inlineData.epgXml === "string") {
    state.epgByChannel = parseXmltvDocument(inlineData.epgXml);
  }
}

async function loadInitialDatasets() {
  applyInlineFallback();
  const isFileInline = window.location.protocol === "file:" && state.coreChannels.length > 0;
  if (!isFileInline) {
    const [catalogResp, packsResp, epgResp] = await Promise.all([
      fetchWithFallback(["./data/catalog.json", "../dist/catalog.json"]),
      fetchWithFallback(["./data/starter-packs.json", "../dist/starter-packs.json"]),
      fetchWithFallback(["./data/epg.xml", "../dist/epg.xml"]),
    ]);
    const liveCore = await readJsonField(catalogResp, "channels");
    if (liveCore) {
      state.coreChannels = liveCore;
    }
    const livePacks = await readJsonField(packsResp, "packs");
    if (livePacks) {
      state.starterPacks = livePacks;
    }
    if (epgResp) {
      try {
        state.epgByChannel = parseXmltvDocument(await epgResp.text());
      } catch {
        // Keep inline fallback if present.
      }
    }
  }
  if (state.remoteSyncUrl) {
    state.syncedChannels = await fetchRemoteSyncChannels(state.remoteSyncUrl).catch(() => []);
  }
}

async function init() {
  bindEvents();
  applyLanguageDirection(state.lang);
  globalThis.__KTV_APP__ = {
    zapChannel,
    toggleFullscreen: () => tvRemote?.toggleFullscreen(),
    syncFullscreenButton: () => tvRemote?.syncButton(),
    getActiveChannel: () => state.activeChannel,
    getLang: () => state.lang,
    isModalOpen: () => channelManager.isOpen(),
    closeModal: () => channelManager.close(),
  };

  await loadInitialDatasets();
  rebuildVisibleCatalog();

  const lastId = safeGetStorage(STORAGE_KEYS.lastChannel);
  const initial = state.channels.find((c) => c.id === lastId);
  if (initial) {
    state.activeChannel = initial;
    renderActiveHeader();
  }

  setInterval(() => {
    if (state.activeChannel) {
      renderActiveEpg(state.activeChannel.id);
    }
    renderChannelGrid(false);
  }, 60000);

  if ("serviceWorker" in navigator && window.location.protocol === "https:") {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  }
}

init();
