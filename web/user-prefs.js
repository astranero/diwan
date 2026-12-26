/**
 * Safe localStorage preference store for language, favorites, MRU recent
 * channels, last/previous channel recall, 10-foot TV Mode, and Theater Mode.
 * Unique top-level prefix (`userPrefs*`) for single-IIFE Tizen 5.0 bundling.
 */

import { SUPPORTED_LANGS } from "./i18n.js";
import {
  CHANNEL_REGION_ORDER, getDynamicGroupLabel, isDynamicWorldGroupId,
  isNonKurdishRegion, normalizeHomeRegions, normalizeMainRegion, packIdForRegion, regionForPackId,
} from "./regions.js";

export const USER_PREF_KEYS = {
  lang: "kurdish_tv_lang",
  favorites: "kurdish_tv_favorites",
  lastChannel: "kurdish_tv_last_channel",
  previousChannel: "kurdish_tv_prev_channel",
  recent: "kurdish_tv_recent_channels",
  tvMode: "kurdish_tv_mode",
  theaterMode: "kurdish_tv_theater_mode",
  multiviewSlots: "kurdish_tv_multiview_slots",
  viewCounts: "kurdish_tv_view_counts",
  datasetCache: "kurdish_tv_dataset_cache",
  autoPlayTv: "kurdish_tv_autoplay_tv",
  pinFavorites: "kurdish_tv_pin_favorites",
  favPresetV1: "kurdish_tv_fav_preset_v1",
  mainRegion: "kurdish_tv_main_region",
  homeRegions: "kurdish_tv_home_regions",
  homeRegionsV2: "kurdish_tv_home_iran_tr_v1",
};

export const USER_PREFS_DEFAULT_FAVORITES = [
  "RudawTV.iq",
  "Kurdistan24.iq",
  "KurdistanTV.iq",
  "Kurdsat.iq",
  "Channel8.iq",
  "AlJazeeraArabic.qa",
  "AlArabiya.ae",
  "AlHadath.sa",
  "MBC1.ae",
  "MBCDrama.ae",
];

const USER_PREFS_MAX_RECENT = 6;
const USER_PREFS_MAX_VIEW_KEYS = 200;

export function userPrefsRead(key) {
  try {
    return typeof localStorage !== "undefined" ? localStorage.getItem(key) : null;
  } catch {
    return null;
  }
}

export function userPrefsWrite(key, value) {
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(key, String(value));
    }
  } catch {
    // Ignore restricted WebView / Private Mode storage errors.
  }
}

export function userPrefsLoadLang() {
  const saved = userPrefsRead(USER_PREF_KEYS.lang);
  return saved && SUPPORTED_LANGS[saved] ? saved : "ckb";
}

export function userPrefsSaveLang(lang) {
  if (SUPPORTED_LANGS[lang]) {
    userPrefsWrite(USER_PREF_KEYS.lang, lang);
  }
}

export function userPrefsLoadMainRegion() {
  return normalizeMainRegion(userPrefsRead(USER_PREF_KEYS.mainRegion));
}

export function userPrefsSaveMainRegion(region) {
  const clean = normalizeMainRegion(region);
  userPrefsWrite(USER_PREF_KEYS.mainRegion, clean);
  return clean;
}

export function userPrefsLoadHomeRegions() {
  const raw = userPrefsRead(USER_PREF_KEYS.homeRegions);
  if (!raw) { userPrefsWrite(USER_PREF_KEYS.homeRegionsV2, "1"); return new Set(normalizeHomeRegions(null)); }
  try {
    const out = new Set(normalizeHomeRegions(JSON.parse(raw)));
    if (userPrefsRead(USER_PREF_KEYS.homeRegionsV2) !== "1") {
      out.add("iran"); out.add("turkish"); return userPrefsSaveHomeRegions(out);
    }
    return out;
  } catch { userPrefsWrite(USER_PREF_KEYS.homeRegionsV2, "1"); return new Set(normalizeHomeRegions(null)); }
}

export function userPrefsSaveHomeRegions(regions) {
  const clean = normalizeHomeRegions(regions);
  userPrefsWrite(USER_PREF_KEYS.homeRegionsV2, "1");
  userPrefsWrite(USER_PREF_KEYS.homeRegions, JSON.stringify(clean));
  return new Set(clean);
}

export function userPrefsPackIdForRegion(region) {
  return packIdForRegion(region);
}

export function userPrefsRegionForPackId(packId) {
  return regionForPackId(packId);
}

export function userPrefsPopulateMainRegionSelect(selectEl, selectedRegion, labelFn, starterPacks = [], customChannels = []) {
  if (!selectEl) { return; }
  const availablePacks = new Set((starterPacks || []).map((p) => p.id));
  const builtin = CHANNEL_REGION_ORDER.filter((r) => {
    const pid = packIdForRegion(r);
    return !pid || availablePacks.size === 0 || availablePacks.has(pid);
  });
  const dynSet = new Set();
  for (const ch of customChannels || []) {
    if (isDynamicWorldGroupId(ch?.pack_id)) { dynSet.add(ch.pack_id.toLowerCase()); }
  }
  const dynamic = [...dynSet].sort((a, b) => getDynamicGroupLabel(a).localeCompare(getDynamicGroupLabel(b)));
  const regions = [...builtin, ...dynamic];
  const active = normalizeMainRegion(selectedRegion);
  selectEl.replaceChildren();
  for (const r of regions) {
    const opt = document.createElement("option");
    opt.value = r;
    opt.textContent = labelFn(r);
    opt.selected = r === active;
    selectEl.appendChild(opt);
  }
}

export function userPrefsLoadFavorites() {
  const raw = userPrefsRead(USER_PREF_KEYS.favorites);
  if (!raw) {
    return new Set();
  }
  try {
    const parsed = JSON.parse(raw);
    const out = new Set();
    if (Array.isArray(parsed)) {
      for (const item of parsed) {
        if (typeof item === "string" && item.trim()) {
          out.add(item);
        }
      }
    }
    return out;
  } catch {
    return new Set();
  }
}

export function userPrefsSaveFavorites(favSet) {
  if (!favSet) { return; }
  userPrefsWrite(USER_PREF_KEYS.favPresetV1, "1");
  userPrefsWrite(USER_PREF_KEYS.favorites, JSON.stringify([...favSet]));
}

/** Bind two-step confirmation on the Settings Sign Out button to prevent accidental TV logouts. */
export function userPrefsBindSignOutConfirm(btn, getLabel, getConfirmLabel) {
  if (!btn) { return; }
  let armed = false;
  let timer = null;
  const reset = () => {
    armed = false;
    if (timer) { clearTimeout(timer); timer = null; }
    btn.classList?.remove("is-confirming");
    btn.textContent = getLabel();
  };
  btn.addEventListener("click", (evt) => {
    if (armed) { reset(); return; }
    evt.preventDefault();
    armed = true;
    btn.classList?.add("is-confirming");
    btn.textContent = getConfirmLabel();
    timer = setTimeout(reset, 5000);
  });
}

/** Seed starter Kurdish + Arabic favorites once on a brand-new TV/device so #01-#10 stay familiar. */
export function userPrefsSeedDefaultFavorites(currentFavs, availableChannels) {
  if ((currentFavs && currentFavs.size > 0) || userPrefsRead(USER_PREF_KEYS.favPresetV1) === "1") {
    return currentFavs;
  }
  const ids = new Set((availableChannels || []).map((c) => c.id));
  const seeded = new Set(USER_PREFS_DEFAULT_FAVORITES.filter((id) => ids.has(id)));
  userPrefsSaveFavorites(seeded);
  return seeded;
}

function userPrefsReadId(key) {
  const raw = userPrefsRead(key);
  return typeof raw === "string" ? raw.trim() : "";
}

export function userPrefsLoadLastChannel() {
  return userPrefsReadId(USER_PREF_KEYS.lastChannel);
}

export function userPrefsSaveLastChannel(channelId) {
  const clean = typeof channelId === "string" ? channelId.trim() : "";
  if (clean) {
    userPrefsWrite(USER_PREF_KEYS.lastChannel, clean);
  }
}

export function userPrefsLoadPreviousChannel() {
  return userPrefsReadId(USER_PREF_KEYS.previousChannel);
}

export function userPrefsSavePreviousChannel(channelId) {
  userPrefsWrite(USER_PREF_KEYS.previousChannel, typeof channelId === "string" ? channelId.trim() : "");
}

export function userPrefsLoadRecent(maxItems = USER_PREFS_MAX_RECENT) {
  try {
    const parsed = JSON.parse(userPrefsRead(USER_PREF_KEYS.recent) || "[]");
    if (!Array.isArray(parsed)) {
      return [];
    }
    const clean = [];
    for (const item of parsed) {
      if (typeof item === "string" && item.trim() && !clean.includes(item.trim())) {
        clean.push(item.trim());
      }
      if (clean.length >= maxItems) {
        break;
      }
    }
    return clean;
  } catch {
    return [];
  }
}

export function userPrefsRecordRecent(currentRecent, channelId, maxItems = USER_PREFS_MAX_RECENT) {
  const id = typeof channelId === "string" ? channelId.trim() : "";
  if (!id) {
    return Array.isArray(currentRecent) ? [...currentRecent] : [];
  }
  const base = Array.isArray(currentRecent) ? currentRecent : [];
  const next = [id, ...base.filter((item) => item !== id)].slice(0, maxItems);
  userPrefsWrite(USER_PREF_KEYS.recent, JSON.stringify(next));
  return next;
}

/**
 * Compute updated last/previous channel IDs when tuning from currentActiveId to nextId.
 */
export function userPrefsRecordSwitch(currentActiveId, nextId, currentPrevId) {
  const nextClean = typeof nextId === "string" ? nextId.trim() : "";
  const activeClean = typeof currentActiveId === "string" ? currentActiveId.trim() : "";
  let prevOut = typeof currentPrevId === "string" ? currentPrevId.trim() : "";
  if (activeClean && nextClean && activeClean !== nextClean) {
    prevOut = activeClean;
  } else if (prevOut === nextClean) {
    prevOut = "";
  }
  if (nextClean) {
    userPrefsSaveLastChannel(nextClean);
  }
  userPrefsSavePreviousChannel(prevOut);
  return { lastChannelId: nextClean, previousChannelId: prevOut };
}

export function userPrefsLoadMultiviewSlots() {
  try {
    const parsed = JSON.parse(userPrefsRead(USER_PREF_KEYS.multiviewSlots) || "[]");
    if (!Array.isArray(parsed)) {
      return [];
    }
    return parsed.filter((id) => typeof id === "string" && id.trim()).slice(0, 4);
  } catch {
    return [];
  }
}

export function userPrefsSaveMultiviewSlots(slotIds) {
  if (!Array.isArray(slotIds)) {
    return;
  }
  const clean = slotIds.filter((id) => typeof id === "string" && id.trim()).slice(0, 4);
  userPrefsWrite(USER_PREF_KEYS.multiviewSlots, JSON.stringify(clean));
}

export function userPrefsLoadViewCounts() {
  try {
    const parsed = JSON.parse(userPrefsRead(USER_PREF_KEYS.viewCounts) || "{}");
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {};
    }
    const clean = {};
    for (const [k, v] of Object.entries(parsed)) {
      const id = typeof k === "string" ? k.trim() : "";
      const n = Number(v);
      if (id && Number.isFinite(n) && n > 0) {
        clean[id] = Math.floor(n);
      }
    }
    return clean;
  } catch {
    return {};
  }
}

export function userPrefsRecordView(currentCounts, channelId) {
  const id = typeof channelId === "string" ? channelId.trim() : "";
  const base = currentCounts && typeof currentCounts === "object" ? { ...currentCounts } : {};
  if (!id) {
    return base;
  }
  base[id] = (Number(base[id]) || 0) + 1;
  const entries = Object.entries(base)
    .sort((a, b) => b[1] - a[1])
    .slice(0, USER_PREFS_MAX_VIEW_KEYS);
  const trimmed = {};
  for (const [k, v] of entries) {
    trimmed[k] = v;
  }
  userPrefsWrite(USER_PREF_KEYS.viewCounts, JSON.stringify(trimmed));
  return trimmed;
}

export function userPrefsGetTopViewedIds(counts, limit = 8) {
  if (!counts || typeof counts !== "object") {
    return [];
  }
  return Object.entries(counts)
    .filter(([id, n]) => typeof id === "string" && id.trim() && Number(n) > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([id]) => id);
}

export function userPrefsLoadFlag(key) {
  const raw = userPrefsRead(key);
  if (raw === "1" || raw === "true") {
    return true;
  }
  if (raw === "0" || raw === "false") {
    return false;
  }
  return null;
}

export function userPrefsSaveFlag(key, enabled) {
  userPrefsWrite(key, enabled ? "1" : "0");
}

/** Toggle a body CSS mode class, sync its button state, and optionally persist the flag. */
export function userPrefsApplyBodyMode(className, btnEl, prefKey, enabled, persist = false) {
  const active = Boolean(enabled);
  document.body?.classList?.toggle(className, active);
  btnEl?.classList?.toggle("active", active);
  btnEl?.setAttribute("aria-pressed", String(active));
  if (persist && prefKey) {
    userPrefsSaveFlag(prefKey, active);
  }
  return active;
}

async function userPrefsFetchFallback(paths, fetchOpts = { cache: "no-cache" }) {
  for (const url of paths) {
    try {
      const resp = await fetch(url, fetchOpts);
      if (resp.status === 401 && typeof window !== "undefined" && window.location?.protocol?.startsWith("http")) {
        window.location.assign("/_auth/login");
        return null;
      }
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

async function userPrefsReadJsonArray(resp, fieldName) {
  if (!resp) { return null; }
  try {
    const payload = await resp.json();
    return Array.isArray(payload[fieldName]) ? payload[fieldName] : null;
  } catch {
    return null;
  }
}

function userPrefsReadInlineDatasets(out, parseXmltv) {
  const inline = globalThis.__KTV_INLINE_DATA__;
  if (!inline) { return; }
  out.coreChannels = Array.isArray(inline.catalog?.channels) ? inline.catalog.channels : [];
  out.starterPacks = Array.isArray(inline.starterPacks?.packs) ? inline.starterPacks.packs : [];
  if (typeof inline.epgXml === "string") {
    out.epgByChannel = parseXmltv(inline.epgXml);
  }
}

function userPrefsLoadCachedDatasets(out) {
  const raw = userPrefsRead(USER_PREF_KEYS.datasetCache);
  if (!raw) { return; }
  try {
    const cached = JSON.parse(raw);
    if (Array.isArray(cached?.coreChannels) && cached.coreChannels.length > 0) {
      out.coreChannels = cached.coreChannels;
    }
    if (Array.isArray(cached?.starterPacks) && cached.starterPacks.length > 0) {
      out.starterPacks = cached.starterPacks;
    }
  } catch {
    // Ignore corrupt offline snapshot.
  }
}

function userPrefsSaveCachedDatasets(coreChannels, starterPacks) {
  if (!Array.isArray(coreChannels) || coreChannels.length === 0) { return; }
  userPrefsWrite(USER_PREF_KEYS.datasetCache, JSON.stringify({
    savedAt: Date.now(),
    coreChannels,
    starterPacks: Array.isArray(starterPacks) ? starterPacks : [],
  }));
}

function userPrefsBuildRemoteDataUrl(origin, relPath, token) {
  const base = String(origin || "").replace(/\/+$/, "");
  if (!/^https:\/\//i.test(base)) { return ""; }
  const qs = token ? `?token=${encodeURIComponent(token)}` : "";
  return `${base}${relPath}${qs}`;
}

async function userPrefsApplyDatasetResponses(out, parseXmltv, catResp, packsResp, epgResp) {
  if (catResp && catResp.headers && typeof catResp.headers.get === "function") {
    out.authActive = catResp.headers.get("X-KTV-Auth") === "active";
  }
  const freshCore = await userPrefsReadJsonArray(catResp, "channels");
  const freshPacks = await userPrefsReadJsonArray(packsResp, "packs");
  let updated = false;
  if (freshCore && freshCore.length > 0) { out.coreChannels = freshCore; updated = true; }
  if (freshPacks && freshPacks.length > 0) { out.starterPacks = freshPacks; updated = true; }
  if (epgResp) {
    try { out.epgByChannel = parseXmltv(await epgResp.text()); updated = true; } catch { /* keep prior */ }
  }
  if (updated) {
    userPrefsSaveCachedDatasets(out.coreChannels, out.starterPacks);
  }
  return updated;
}

async function userPrefsMergeNetworkDatasets(out, parseXmltv) {
  const [catResp, packsResp, epgResp] = await Promise.all([
    userPrefsFetchFallback(["./data/catalog.json", "../dist/catalog.json"]),
    userPrefsFetchFallback(["./data/starter-packs.json", "../dist/starter-packs.json"]),
    userPrefsFetchFallback(["./data/epg.xml", "../dist/epg.xml"]),
  ]);
  return userPrefsApplyDatasetResponses(out, parseXmltv, catResp, packsResp, epgResp);
}

async function userPrefsMergeRemoteOriginDatasets(out, parseXmltv, inline) {
  const origin = String(inline?.remoteOrigin || "").trim();
  if (!/^https:\/\//i.test(origin)) { return false; }
  const token = String(inline?.remoteSyncToken || "").trim();
  const fetchOpts = { mode: "cors", cache: "no-store" };
  const [catResp, packsResp, epgResp] = await Promise.all([
    userPrefsFetchFallback([userPrefsBuildRemoteDataUrl(origin, "/data/catalog.json", token)], fetchOpts),
    userPrefsFetchFallback([userPrefsBuildRemoteDataUrl(origin, "/data/starter-packs.json", token)], fetchOpts),
    userPrefsFetchFallback([userPrefsBuildRemoteDataUrl(origin, "/data/epg.xml", token)], fetchOpts),
  ]);
  return userPrefsApplyDatasetResponses(out, parseXmltv, catResp, packsResp, epgResp);
}

const USER_PREFS_DOM_ID_MAP = {
  appTitle: "app-title", appSubtitle: "app-subtitle", tvModeBtn: "tv-mode-btn", addChannelsBtn: "add-channels-btn",
  packsCountBadge: "packs-count-badge", searchInput: "search-input", dialectSelect: "dialect-filter", categorySelect: "category-filter",
  favToggle: "favorites-toggle", webOnlyToggle: "web-only-toggle", categoryChips: "category-chips", recentStrip: "recent-strip",
  filtersOpenBtn: "filters-open-btn", filtersActiveBadge: "filters-active-badge", filterPopover: "filter-popover",
  settingsHomeRegions: "settings-home-regions", settingsHomeRegionsLabel: "settings-home-regions-label",
  channelListHeading: "channel-list-heading", quickSwitcher: "quick-switcher", prevChannelBtn: "prev-channel-btn", lastChannelBtn: "last-channel-btn",
  channelPicker: "channel-picker", nextChannelBtn: "next-channel-btn", channelCount: "channel-count", grid: "channel-grid",
  playerStage: "player-stage", video: "hls-video", ytHost: "youtube-host", unmuteBtn: "unmute-btn",
  ambientCanvas: "ambient-canvas", cinemaControlsRoot: "cinema-controls-root",
  signalPill: "cinema-signal-pill", signalText: "cinema-signal-text", tuningOverlay: "cinema-tuning-overlay", tuningText: "cinema-tuning-text",
  cinemaHero: "cinema-hero", heroActions: "cinema-hero-actions", playerPlaceholder: "player-placeholder", playerStatus: "player-status",
  errorCard: "cinema-error-card", errorCode: "cinema-error-code", errorText: "cinema-error-text", errorActions: "cinema-error-actions", nowChannelCrest: "now-channel-crest",
  nowTitle: "now-channel-title", nowSecondary: "now-channel-secondary", nowEpg: "now-epg-line", nextEpg: "next-epg-line",
  nowEpgProgress: "now-epg-progress", nowEpgDesc: "now-epg-desc", favActiveBtn: "fav-active-btn", epgGuideBtn: "epg-guide-btn",
  epgDrawer: "epg-drawer", qualityWrap: "quality-wrap", qualityBtn: "quality-btn", qualityPopover: "quality-popover",
  airplayBtn: "airplay-btn", switchSourceBtn: "switch-source-btn", openYoutubeLink: "open-youtube-link", castBtn: "cast-btn",
  pipBtn: "pip-btn", sleepBtn: "sleep-btn", theaterBtn: "theater-btn", fullscreenBtn: "fullscreen-btn",
  hudBar: "cinema-hud-bar", guideDrawer: "cinema-guide-drawer", keyboardHint: "keyboard-hint", modalRoot: "channel-modal-root",
  footerNote: "footer-note", footerM3u: "footer-m3u", footerAllM3u: "footer-all-m3u", footerEpg: "footer-epg",
  modeSwitcher: "mode-switcher", modeWatchBtn: "mode-watch-btn", modeWallBtn: "mode-wall-btn", modeQuadBtn: "mode-quad-btn",
  wallShortcutBtn: "wall-shortcut-btn", settingsBtn: "settings-btn", settingsDot: "settings-dot",
  settingsPopover: "settings-popover", settingsCloseBtn: "settings-close-btn",
  settingsTitle: "settings-title", settingsPlaybackTitle: "settings-playback-title",
  settingsFiltersTitle: "settings-filters-title", settingsMainRegionLabel: "settings-main-region-label",
  mainRegionSelect: "main-region-select", settingsExportsTitle: "settings-exports-title",
  settingsShortcutsTitle: "settings-shortcuts-title", settingsAuthSection: "settings-auth-section",
  settingsSessionTitle: "settings-session-title", settingsSessionNote: "settings-session-note",
  settingsDisclaimerTitle: "settings-disclaimer-title", settingsDisclaimerText: "settings-disclaimer-text",
  signOutBtn: "sign-out-btn", autoPlayTvBtn: "autoplay-tv-btn", pinFavoritesBtn: "pin-favorites-btn",
  settingsDiagTitle: "settings-diag-title", settingsDiagCount: "settings-diag-count",
  diagCopyBtn: "diag-copy-btn", diagDownloadBtn: "diag-download-btn",
  diagClearBtn: "diag-clear-btn", diagStatus: "diag-status", diagLogList: "diag-log-list",
  diagHealthStrip: "diag-health-strip", diagFilterBar: "diag-filter-bar",
  watchView: "watch-view", channelWallView: "channel-wall-view", multiviewStage: "multiview-stage",
  searchIconSlot: "search-icon-slot",
};

/** Resolve all application DOM element references from the active document. */
export function userPrefsQueryAppDom(doc = document) {
  const dom = { langButtons: doc.querySelectorAll("[data-lang-btn]") };
  for (const [key, id] of Object.entries(USER_PREFS_DOM_ID_MAP)) {
    dom[key] = doc.getElementById(id);
  }
  return dom;
}

/**
 * Load core catalog, starter packs, EPG XML, and optional Remote Auto-Sync channels
 * with inline Tizen file:// + localStorage offline fallback support.
 */
export async function userPrefsLoadInitialDatasets(opts) {
  const out = { coreChannels: [], starterPacks: [], epgByChannel: new Map(), syncedChannels: [], authActive: false };
  userPrefsReadInlineDatasets(out, opts.parseXmltv);
  userPrefsLoadCachedDatasets(out);
  const inline = globalThis.__KTV_INLINE_DATA__;
  if (globalThis.location?.protocol === "file:") {
    await userPrefsMergeRemoteOriginDatasets(out, opts.parseXmltv, inline);
  } else {
    await userPrefsMergeNetworkDatasets(out, opts.parseXmltv);
  }
  if (opts.remoteSyncUrl) {
    out.syncedChannels = await opts.fetchRemote(opts.remoteSyncUrl).catch(() => []);
  }
  return out;
}

export function userPrefsIsNonKurdishRegion(region) {
  return isNonKurdishRegion(region);
}

/** Silently refresh catalog, starter packs, and EPG in the background for always-on TVs. */
export async function userPrefsRefreshDatasets(opts) {
  const out = {
    coreChannels: Array.isArray(opts.coreChannels) ? opts.coreChannels : [],
    starterPacks: Array.isArray(opts.starterPacks) ? opts.starterPacks : [],
    epgByChannel: opts.epgByChannel instanceof Map ? opts.epgByChannel : new Map(),
    syncedChannels: Array.isArray(opts.syncedChannels) ? opts.syncedChannels : [],
    authActive: Boolean(opts.authActive),
    updated: false,
  };
  if (globalThis.location?.protocol === "file:") {
    out.updated = await userPrefsMergeRemoteOriginDatasets(out, opts.parseXmltv, globalThis.__KTV_INLINE_DATA__);
  } else {
    out.updated = await userPrefsMergeNetworkDatasets(out, opts.parseXmltv);
  }
  if (opts.remoteSyncUrl) {
    const synced = await opts.fetchRemote(opts.remoteSyncUrl).catch(() => null);
    if (Array.isArray(synced) && synced.length > 0) {
      out.syncedChannels = synced;
      out.updated = true;
    }
  }
  return out;
}

/** Run a guarded 6-hour & visibilitychange background refresh loop for always-on TVs. */
export function userPrefsCreateBackgroundRefresher(opts) {
  const intervalMs = Number(opts.intervalMs || 6 * 60 * 60 * 1000);
  let lastAt = Date.now();
  let inFlight = false;
  const runIfStale = async () => {
    if (inFlight || Date.now() - lastAt < intervalMs) { return; }
    inFlight = true;
    try {
      const next = await userPrefsRefreshDatasets(opts.getState());
      lastAt = Date.now();
      if (next.updated) { opts.onUpdated(next); }
    } finally {
      inFlight = false;
    }
  };
  return { runIfStale };
}
