/**
 * In-app "+ Add Channels" 4-tab manager, Starter Pack toggle switches, localStorage
 * persistence, and Remote Auto-Sync client.
 *
 * Strictly uses DOM APIs and `textContent` (never `innerHTML`), full ckb/kmr/en
 * localization, shared focus trap & RTL-aware ARIA tablist (`modal-a11y.js`),
 * semantic `<progress>` for M3U probing, and strict URL/blocklist enforcement.
 */

import { categoryLabel, t, tFormat } from "./i18n.js";
import {
  isDynamicWorldGroupId, normalizeMainRegion, packIdForRegion,
  prioritizeChannelsByMainRegion, regionForPackId,
} from "./regions.js";
import {
  exportCustomBackup, isAllowedCustomUrl, normalizeCustomChannel,
  parseCustomBackup, parseM3uPlaylist, probeHlsInBrowser, probeM3uBatch,
} from "./stream-probe.js";
import {
  modalA11yBindTablist, modalA11yCreateFocusManager, modalA11yGetFocusable, modalA11yTrapFocus,
} from "./modal-a11y.js";
import { worldDirRenderTab, worldDirUpgradeLegacyChannel } from "./world-directory.js";

const KEYS = {
  packs: "kurdish_tv_enabled_packs", packsDefaultV1: "kurdish_tv_arabic_default_v1",
  packsDefaultV2: "kurdish_tv_nordic_default_v2", packsDefaultV3: "kurdish_tv_iran_turkish_default_v3",
  custom: "kurdish_tv_custom_channels", syncUrl: "kurdish_tv_remote_sync_url",
};
const CUSTOM_CATEGORIES = [
  "general", "news", "arabic", "iran", "turkish", "world", "kids", "culture", "entertainment", "music", "sports", "documentary", "movies",
];
export function safeGetStorage(key) { try { return localStorage.getItem(key); } catch { return null; } }
export function safeSetStorage(key, value) { try { localStorage.setItem(key, value); } catch { /* ignore */ } }

export const DEFAULT_ENABLED_PACKS = ["arabic_mbc_iraq", "iran_persian_fta", "turkish_fta", "nordic_fta"];
const PACK_MIGRATIONS = [
  [KEYS.packsDefaultV1, ["arabic_mbc_iraq"]], [KEYS.packsDefaultV2, ["nordic_fta"]],
  [KEYS.packsDefaultV3, ["iran_persian_fta", "turkish_fta"]],
];
function markPackMigrationsDone() { for (const [k] of PACK_MIGRATIONS) { safeSetStorage(k, "1"); } }
function applyPendingPackMigrations(out) {
  let changed = false;
  for (const [k, ids] of PACK_MIGRATIONS) {
    if (safeGetStorage(k) !== "1") { ids.forEach((p) => out.add(p)); changed = true; }
  }
  if (changed) { markPackMigrationsDone(); safeSetStorage(KEYS.packs, JSON.stringify([...out])); }
}

export function loadEnabledPacks() {
  const raw = safeGetStorage(KEYS.packs);
  if (raw === null) { markPackMigrationsDone(); return new Set(DEFAULT_ENABLED_PACKS); }
  try {
    const parsed = JSON.parse(raw);
    const out = Array.isArray(parsed) ? new Set(parsed.filter((x) => typeof x === "string")) : new Set(DEFAULT_ENABLED_PACKS);
    applyPendingPackMigrations(out);
    return out;
  } catch { markPackMigrationsDone(); return new Set(DEFAULT_ENABLED_PACKS); }
}

export function saveEnabledPacks(packSet) {
  markPackMigrationsDone();
  safeSetStorage(KEYS.packs, JSON.stringify([...packSet]));
}

export function loadCustomChannels() {
  try {
    const parsed = JSON.parse(safeGetStorage(KEYS.custom) || "[]");
    return Array.isArray(parsed) ? parsed.map(worldDirUpgradeLegacyChannel).filter(Boolean) : [];
  } catch { return []; }
}

export function saveCustomChannels(channels) {
  const payload = JSON.stringify(channels);
  try { localStorage.setItem(KEYS.custom, payload); }
  catch {
    try { localStorage.removeItem("kurdish_tv_dataset_cache"); localStorage.setItem(KEYS.custom, payload); }
    catch { /* ignore private or full storage */ }
  }
}

export function loadRemoteSyncUrl() {
  const url = safeGetStorage(KEYS.syncUrl) || "";
  return url && isAllowedCustomUrl(url) ? url : "";
}

export function saveRemoteSyncUrl(url) {
  safeSetStorage(KEYS.syncUrl, url && isAllowedCustomUrl(url) ? url.trim() : "");
}

/** Fetch live catalog or starter-packs JSON from a configured Remote Auto-Sync HTTPS URL. */
export async function fetchRemoteSyncChannels(syncUrl, fetchFn = globalThis.fetch) {
  if (!syncUrl || !isAllowedCustomUrl(syncUrl)) {
    return [];
  }
  const resp = await fetchFn(syncUrl, { mode: "cors", cache: "no-store" });
  if (!resp.ok) {
    throw new Error(`HTTP ${resp.status}`);
  }
  const payload = await resp.json();
  const rawList = Array.isArray(payload.channels) ? [...payload.channels] : [];
  for (const pack of Array.isArray(payload.packs) ? payload.packs : []) {
    if (Array.isArray(pack.channels)) {
      rawList.push(...pack.channels);
    }
  }
  return rawList.filter((ch) => ch?.id && ch.hls_url && ch.browser_ok !== false && isAllowedCustomUrl(ch.hls_url));
}

function indexChannelsById(channels) {
  const map = new Map();
  for (const ch of channels || []) {
    if (ch?.id) { map.set(ch.id, ch); }
  }
  return map;
}

function appendUniqueChannels(target, seen, list, overrides) {
  for (const ch of list || []) {
    if (ch?.id && !seen.has(ch.id)) {
      seen.add(ch.id);
      target.push(overrides?.get(ch.id) || ch);
    }
  }
}

/** Merge core catalog, enabled starter packs, remote sync, and user custom channels. */
export function mergeAllChannels(
  coreChannels,
  starterPacks,
  enabledPacks,
  customChannels,
  syncedChannels = [],
  mainRegion = "kurdish"
) {
  const syncedById = indexChannelsById(syncedChannels);
  const merged = [];
  const seen = new Set();
  const main = normalizeMainRegion(mainRegion);
  const mainPackId = packIdForRegion(main);
  const activePacks = (starterPacks || []).filter((p) => enabledPacks.has(p.id));
  const orderedPacks = mainPackId
    ? [...activePacks.filter((p) => p.id === mainPackId), ...activePacks.filter((p) => p.id !== mainPackId)]
    : activePacks;

  if (mainPackId) {
    for (const pack of orderedPacks.filter((p) => p.id === mainPackId)) {
      appendUniqueChannels(merged, seen, pack.channels, syncedById);
    }
  }
  appendUniqueChannels(merged, seen, coreChannels, syncedById);
  for (const pack of orderedPacks) {
    appendUniqueChannels(merged, seen, pack.channels, syncedById);
  }
  appendUniqueChannels(merged, seen, syncedChannels, null);
  appendUniqueChannels(merged, seen, customChannels, null);
  return main === "kurdish" ? merged : prioritizeChannelsByMainRegion(merged, main);
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) { node.className = className; }
  if (text !== undefined) { node.textContent = text; }
  return node;
}

function localizedPackField(pack, prefix, lang) {
  return pack[`${prefix}_${lang}`] || pack[`${prefix}_en`] || pack[`${prefix}_kmr`] || pack.id;
}

async function readM3uInputs(urlStr, fileObj, rawText, lang) {
  if (fileObj) {
    return fileObj.text();
  }
  if (urlStr) {
    if (!isAllowedCustomUrl(urlStr)) {
      throw new Error(t(lang, "modalM3uUrlInvalid"));
    }
    const resp = await fetch(urlStr, { mode: "cors", cache: "no-store" });
    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status}`);
    }
    return resp.text();
  }
  return rawText || "";
}

function buildMainRegionBtn(regionId, activeMain, lang, ctx) {
  const isMain = regionId === activeMain;
  const btn = el("button", isMain ? "ktv-main-btn is-main" : "ktv-main-btn", t(lang, isMain ? "mainPackBadge" : "setAsMainBtn"));
  btn.type = "button";
  btn.dataset.mainRegion = regionId;
  btn.setAttribute("aria-pressed", String(isMain));
  btn.addEventListener("click", (evt) => {
    evt.preventDefault();
    evt.stopPropagation();
    ctx.opts.onSetMainRegion?.(regionId);
    ctx.render();
  });
  return btn;
}

function buildCoreKurdishPackRow(activeMain, lang, ctx) {
  const row = el("div", activeMain === "kurdish" ? "ktv-pack-row is-main-pack" : "ktv-pack-row");
  const meta = el("div", "ktv-pack-meta");
  const coreCount = typeof ctx.opts.getCoreCount === "function" ? ctx.opts.getCoreCount() : 0;
  const title = coreCount > 0 ? `${t(lang, "coreKurdishPackName")} (${coreCount})` : t(lang, "coreKurdishPackName");
  meta.append(el("strong", "", title), el("span", "ktv-muted", t(lang, "coreKurdishPackDesc")));
  const actions = el("div", "ktv-pack-actions");
  actions.appendChild(buildMainRegionBtn("kurdish", activeMain, lang, ctx));
  row.append(meta, actions);
  return row;
}

function buildPackRow(pack, enabled, activeMain, lang, ctx) {
  const regionId = regionForPackId(pack.id);
  const isMain = Boolean(regionId && regionId !== "kurdish" && regionId === activeMain);
  const row = el("label", isMain ? "ktv-pack-row is-main-pack" : "ktv-pack-row");
  const meta = el("div", "ktv-pack-meta");
  meta.append(
    el("strong", "", `${localizedPackField(pack, "name", lang)} (${pack.channels.length})`),
    el("span", "ktv-muted", localizedPackField(pack, "description", lang))
  );
  const actions = el("div", "ktv-pack-actions");
  if (typeof ctx.opts.onSetMainRegion === "function" && regionId && regionId !== "kurdish") {
    actions.appendChild(buildMainRegionBtn(regionId, activeMain, lang, ctx));
  }
  const box = document.createElement("input");
  box.type = "checkbox"; box.className = "ktv-switch"; box.setAttribute("role", "switch");
  box.dataset.packId = pack.id; box.checked = enabled.has(pack.id);
  box.addEventListener("change", () => { ctx.opts.onTogglePack(pack.id, box.checked); ctx.render(); });
  actions.appendChild(box);
  row.append(meta, actions);
  return row;
}

function renderPacksTab(body, ctx) {
  const lang = ctx.opts.getLang();
  const packs = ctx.opts.getStarterPacks();
  const enabled = ctx.opts.getEnabledPacks();
  const activeMain = normalizeMainRegion(ctx.opts.getMainRegion ? ctx.opts.getMainRegion() : "kurdish");
  if (!packs.length) { body.appendChild(el("p", "ktv-muted", t(lang, "packEmptyNote"))); return; }
  const list = el("div", "ktv-pack-list");
  if (typeof ctx.opts.onSetMainRegion === "function") {
    list.appendChild(buildCoreKurdishPackRow(activeMain, lang, ctx));
  }
  for (const pack of packs) { list.appendChild(buildPackRow(pack, enabled, activeMain, lang, ctx)); }
  body.appendChild(list);
}

function renderSavedCustomList(body, ctx) {
  const lang = ctx.opts.getLang();
  const saved = (ctx.opts.getCustomChannels() || []).filter((ch) => !isDynamicWorldGroupId(ch?.pack_id));
  if (!saved.length) {
    return;
  }
  const wrap = el("div", "ktv-saved-list");
  for (const ch of saved) {
    const row = el("div", "ktv-saved-row");
    const delBtn = el("button", "action-btn", t(lang, "deleteBtn"));
    delBtn.type = "button";
    delBtn.addEventListener("click", () => {
      ctx.opts.onRemoveCustom(ch.id);
      ctx.render();
    });
    const catName = categoryLabel(lang, ch.category || "general");
    row.append(el("span", "", `${ch.name_en || ch.id} (${catName})`), delBtn);
    wrap.appendChild(row);
  }
  body.appendChild(wrap);
}

async function handleAddUrlSubmit(nameIn, urlIn, catSel, submit, ctx) {
  const lang = ctx.opts.getLang();
  const rawUrl = urlIn.value.trim();
  if (!isAllowedCustomUrl(rawUrl)) {
    ctx.setStatus(t(lang, "modalUrlRejected"), "error");
    return;
  }
  submit.disabled = true;
  ctx.setStatus(t(lang, "probingMsg"), "info");
  try {
    const probe = await probeHlsInBrowser(rawUrl);
    if (!probe.ok) {
      ctx.setStatus(tFormat(lang, "modalStreamDead", { status: probe.status }), "error");
      return;
    }
    const ch = normalizeCustomChannel({ name: nameIn.value.trim(), url: probe.finalUrl || rawUrl, category: catSel.value });
    ctx.opts.onAddCustomChannels([ch]);
    ctx.setStatus(tFormat(lang, "modalAddedLive", { name: ch.name_en }), "ok");
    nameIn.value = "";
    urlIn.value = "";
    ctx.render();
  } catch (err) {
    ctx.setStatus(tFormat(lang, "modalProbeError", { error: err?.message || "unknown" }), "error");
  } finally {
    submit.disabled = false;
  }
}

function renderAddUrlTab(body, ctx) {
  const lang = ctx.opts.getLang();
  const form = el("form", "ktv-form");
  const nameIn = el("input", "search-input");
  nameIn.placeholder = t(lang, "modalNamePlaceholder");
  nameIn.required = true;

  const urlIn = el("input", "search-input");
  urlIn.type = "url";
  urlIn.placeholder = t(lang, "modalUrlPlaceholder");
  urlIn.required = true;

  const catSel = el("select", "filter-select");
  for (const cat of CUSTOM_CATEGORIES) {
    const opt = document.createElement("option");
    opt.value = cat;
    opt.textContent = categoryLabel(lang, cat);
    catSel.appendChild(opt);
  }

  const submit = el("button", "pill-btn active", t(lang, "testAndAddBtn"));
  submit.type = "submit";
  form.append(nameIn, urlIn, catSel, submit);
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    handleAddUrlSubmit(nameIn, urlIn, catSel, submit, ctx);
  });
  body.appendChild(form);
  renderSavedCustomList(body, ctx);
}

async function handleM3uImport(urlIn, fileIn, textIn, progressBar, runBtn, ctx) {
  const lang = ctx.opts.getLang();
  runBtn.disabled = true;
  progressBar.value = 0;
  progressBar.hidden = false;
  try {
    const text = await readM3uInputs(urlIn.value.trim(), fileIn.files?.[0], textIn.value, lang);
    const candidates = parseM3uPlaylist(text);
    if (!candidates.length) {
      progressBar.hidden = true;
      ctx.setStatus(t(lang, "modalM3uNoEntries"), "error");
      return;
    }
    const { live, dead } = await probeM3uBatch(candidates, {
      onProgress: (p) => {
        progressBar.value = p.total > 0 ? Math.round((p.done / p.total) * 100) : 0;
        ctx.setStatus(tFormat(lang, "modalM3uProgress", p), "info");
      },
    });
    if (live.length) { ctx.opts.onAddCustomChannels(live); }
    progressBar.value = 100;
    ctx.setStatus(tFormat(lang, "modalM3uImported", { live: live.length, dead: dead.length }), live.length ? "ok" : "error");
  } catch (err) {
    progressBar.hidden = true;
    ctx.setStatus(tFormat(lang, "modalM3uError", { error: err?.message || "unknown" }), "error");
  } finally {
    runBtn.disabled = false;
  }
}

function renderImportM3uTab(body, ctx) {
  const lang = ctx.opts.getLang();
  const wrap = el("div", "ktv-form");
  const urlIn = el("input", "search-input");
  urlIn.type = "url";
  urlIn.placeholder = t(lang, "modalM3uUrlPlaceholder");

  const fileIn = document.createElement("input");
  fileIn.type = "file";
  fileIn.accept = ".m3u,.m3u8,text/plain";

  const textIn = el("textarea", "ktv-textarea");
  textIn.rows = 5;
  textIn.placeholder = t(lang, "modalM3uTextPlaceholder");

  const progressBar = document.createElement("progress");
  progressBar.className = "m3u-progress";
  progressBar.max = 100;
  progressBar.value = 0;
  progressBar.hidden = true;

  const runBtn = el("button", "pill-btn active", t(lang, "importLiveOnlyBtn"));
  runBtn.type = "button";
  runBtn.addEventListener("click", () => handleM3uImport(urlIn, fileIn, textIn, progressBar, runBtn, ctx));
  wrap.append(urlIn, fileIn, textIn, progressBar, runBtn);
  body.appendChild(wrap);
}

function buildBackupRow(ctx) {
  const lang = ctx.opts.getLang();
  const row = el("div", "ktv-btn-row");
  const exportBtn = el("button", "action-btn", t(lang, "exportJsonBtn"));
  exportBtn.type = "button";
  exportBtn.addEventListener("click", () => {
    const extraPrefs = typeof ctx.opts.getBackupPrefs === "function" ? ctx.opts.getBackupPrefs() : {};
    const json = exportCustomBackup({
      enabledPacks: [...ctx.opts.getEnabledPacks()],
      customChannels: ctx.opts.getCustomChannels(),
      remoteSyncUrl: ctx.opts.getRemoteSyncUrl(),
      ...extraPrefs,
    });
    const blob = new Blob([json], { type: "application/json" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = "kurdish-tv-channels-backup.json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    ctx.setStatus(t(lang, "modalExportedBackup"), "ok");
  });

  const importFile = document.createElement("input");
  importFile.type = "file";
  importFile.accept = ".json,application/json";
  importFile.hidden = true;
  importFile.addEventListener("change", async () => {
    const file = importFile.files?.[0];
    if (!file) { return; }
    try {
      const restored = parseCustomBackup(await file.text());
      await ctx.opts.onRestoreBackup(restored);
      ctx.setStatus(tFormat(lang, "modalRestoredBackup", { packs: restored.enabledPacks.length, channels: restored.customChannels.length }), "ok");
      ctx.render();
    } catch (err) {
      ctx.setStatus(tFormat(lang, "modalBackupFailed", { error: err?.message || "unknown" }), "error");
    }
  });

  const importBtn = el("button", "action-btn", t(lang, "importJsonBtn"));
  importBtn.type = "button";
  importBtn.addEventListener("click", () => importFile.click());
  row.append(exportBtn, importBtn, importFile);
  return row;
}

function renderSyncTab(body, ctx) {
  const lang = ctx.opts.getLang();
  const wrap = el("div", "ktv-form");
  const syncIn = el("input", "search-input");
  syncIn.type = "url";
  syncIn.value = ctx.opts.getRemoteSyncUrl();
  syncIn.placeholder = t(lang, "modalSyncUrlPlaceholder");

  const syncBtn = el("button", "pill-btn active", t(lang, "syncNowBtn"));
  syncBtn.type = "button";
  syncBtn.addEventListener("click", async () => {
    const target = syncIn.value.trim();
    if (target && !isAllowedCustomUrl(target)) {
      ctx.setStatus(t(lang, "modalSyncInvalidUrl"), "error");
      return;
    }
    syncBtn.disabled = true;
    try {
      const count = await ctx.opts.onSaveRemoteSync(target);
      ctx.setStatus(target ? tFormat(lang, "modalSyncedCount", { count }) : t(lang, "modalSyncCleared"), "ok");
    } catch (err) {
      ctx.setStatus(tFormat(lang, "modalSyncFailed", { error: err?.message || "unknown" }), "error");
    } finally {
      syncBtn.disabled = false;
    }
  });

  wrap.append(syncIn, syncBtn, buildBackupRow(ctx));
  body.appendChild(wrap);
}

const TAB_RENDERERS = {
  packs: renderPacksTab,
  world: worldDirRenderTab,
  url: renderAddUrlTab,
  m3u: renderImportM3uTab,
  sync: renderSyncTab,
};

function renderModalTabs(ctx, lang) {
  const tabs = el("div", "ktv-tabs");
  const tabDefs = [
    ["packs", t(lang, "tabPacks")],
    ["world", t(lang, "tabWorldLists")],
    ["url", t(lang, "tabAddUrl")],
    ["m3u", t(lang, "tabImportM3u")],
    ["sync", t(lang, "tabSync")],
  ];
  const activate = (id) => {
    ctx.state.activeTab = id;
    ctx.render(id);
  };
  for (const [id, label] of tabDefs) {
    const isActive = id === ctx.state.activeTab;
    const btn = el("button", isActive ? "pill-btn active" : "pill-btn", label);
    btn.type = "button";
    btn.dataset.tabId = id;
    btn.setAttribute("role", "tab");
    btn.setAttribute("aria-selected", String(isActive));
    btn.setAttribute("tabindex", isActive ? "0" : "-1");
    btn.addEventListener("click", () => activate(id));
    tabs.appendChild(btn);
  }
  modalA11yBindTablist(tabs, activate);
  return tabs;
}

function restoreModalFocusAfterRender(root, focusTabId) {
  if (focusTabId) {
    root.querySelector?.(`[data-tab-id="${focusTabId}"]`)?.focus?.();
    return;
  }
  const dialog = root.querySelector?.(".ktv-modal");
  modalA11yGetFocusable(dialog)[0]?.focus?.();
}

function renderModalShell(ctx, focusTabId = "") {
  const root = ctx.opts.rootEl;
  root.replaceChildren();
  if (!ctx.state.isOpen) {
    return;
  }
  const lang = ctx.opts.getLang();
  const backdrop = el("div", "ktv-modal-backdrop");
  backdrop.addEventListener("click", (e) => { if (e.target === backdrop) { ctx.close(); } });

  const dialog = el("div", "ktv-modal");
  dialog.setAttribute("role", "dialog");
  dialog.setAttribute("aria-modal", "true");
  dialog.setAttribute("aria-label", t(lang, "modalTitle"));

  const head = el("div", "ktv-modal-head");
  const closeBtn = el("button", "action-btn", t(lang, "closeBtn"));
  closeBtn.type = "button";
  closeBtn.addEventListener("click", ctx.close);
  head.append(el("h2", "", t(lang, "modalTitle")), closeBtn);

  const statusBox = el("div", "ktv-modal-status", ctx.state.statusText);
  statusBox.dataset.kind = ctx.state.statusKind;
  statusBox.hidden = !ctx.state.statusText;

  const body = el("div", "ktv-modal-body");
  body.setAttribute("role", "tabpanel");
  (TAB_RENDERERS[ctx.state.activeTab] || renderPacksTab)(body, ctx);

  dialog.append(head, renderModalTabs(ctx, lang), statusBox, body);
  backdrop.appendChild(dialog);
  root.appendChild(backdrop);
  restoreModalFocusAfterRender(root, focusTabId);
}

/** Mount the 4-tab "+ Add Channels" modal controller with focus trap & ARIA tablist. */
export function mountChannelManager(opts) {
  const modalState = { activeTab: "packs", isOpen: false, statusText: "", statusKind: "info" };
  const focusMgr = modalA11yCreateFocusManager();
  const onKeydown = (e) => {
    if (!modalState.isOpen) { return; }
    if (e.key === "Escape") { e.preventDefault?.(); ctx.close(); return; }
    modalA11yTrapFocus(e, opts.rootEl.querySelector?.(".ktv-modal"));
  };
  const ctx = {
    opts, state: modalState,
    setStatus(text, kind = "info") {
      modalState.statusText = text;
      modalState.statusKind = kind;
      const box = opts.rootEl.querySelector?.(".ktv-modal-status");
      if (box) { box.textContent = text; box.dataset.kind = kind; box.hidden = !text; }
    },
    render(focusTabId = "") { renderModalShell(ctx, focusTabId); },
    close() {
      if (!modalState.isOpen) { return; }
      modalState.isOpen = false;
      document.removeEventListener("keydown", onKeydown);
      renderModalShell(ctx);
      focusMgr.restore(opts.triggerEl);
    },
  };
  return {
    open(tabId = "") {
      const wasOpen = modalState.isOpen;
      if (!wasOpen) { focusMgr.capture(); }
      if (tabId && TAB_RENDERERS[tabId]) { modalState.activeTab = tabId; }
      modalState.isOpen = true;
      modalState.statusText = "";
      if (!wasOpen) { document.addEventListener("keydown", onKeydown); }
      ctx.render();
    },
    close: ctx.close,
    isOpen: () => modalState.isOpen,
    refresh: () => ctx.render(modalState.activeTab),
  };
}
