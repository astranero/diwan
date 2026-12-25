/**
 * In-app "+ Add Channels" 4-tab manager, Starter Pack toggles, localStorage
 * persistence, and Remote Auto-Sync client.
 *
 * Strictly uses DOM APIs and `textContent` (never `innerHTML`) for XSS safety,
 * and rejects any dead, CORS-blocked, non-HTTPS, or blocklisted stream URL.
 */

import { t } from "./i18n.js";
import {
  exportCustomBackup,
  isAllowedCustomUrl,
  normalizeCustomChannel,
  parseCustomBackup,
  parseM3uPlaylist,
  probeHlsInBrowser,
  probeM3uBatch,
} from "./stream-probe.js";

const KEYS = {
  packs: "kurdish_tv_enabled_packs",
  custom: "kurdish_tv_custom_channels",
  syncUrl: "kurdish_tv_remote_sync_url",
};

const CUSTOM_CATEGORIES = [
  "general", "news", "kids", "culture", "entertainment", "music", "sports", "documentary", "movies",
];

export function safeGetStorage(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function safeSetStorage(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Ignore restricted WebView / Private Mode storage errors.
  }
}

export function loadEnabledPacks() {
  try {
    const parsed = JSON.parse(safeGetStorage(KEYS.packs) || "[]");
    return new Set(Array.isArray(parsed) ? parsed.filter((x) => typeof x === "string") : []);
  } catch {
    return new Set();
  }
}

export function saveEnabledPacks(packSet) {
  safeSetStorage(KEYS.packs, JSON.stringify([...packSet]));
}

export function loadCustomChannels() {
  try {
    const parsed = JSON.parse(safeGetStorage(KEYS.custom) || "[]");
    return Array.isArray(parsed) ? parsed.filter((c) => c && isAllowedCustomUrl(c.hls_url)) : [];
  } catch {
    return [];
  }
}

export function saveCustomChannels(channels) {
  safeSetStorage(KEYS.custom, JSON.stringify(channels));
}

export function loadRemoteSyncUrl() {
  const url = safeGetStorage(KEYS.syncUrl) || "";
  return url && isAllowedCustomUrl(url) ? url : "";
}

export function saveRemoteSyncUrl(url) {
  safeSetStorage(KEYS.syncUrl, url && isAllowedCustomUrl(url) ? url.trim() : "");
}

/**
 * Fetch live catalog or starter-packs JSON from a configured Remote Auto-Sync HTTPS URL.
 */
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
    if (ch?.id) {
      map.set(ch.id, ch);
    }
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

/**
 * Merge core catalog, enabled starter packs, remote sync (superseding stale IDs),
 * and user custom channels while preserving display ordering.
 */
export function mergeAllChannels(coreChannels, starterPacks, enabledPacks, customChannels, syncedChannels = []) {
  const syncedById = indexChannelsById(syncedChannels);
  const merged = [];
  const seen = new Set();
  appendUniqueChannels(merged, seen, coreChannels, syncedById);
  const enabledLists = (starterPacks || []).filter((p) => enabledPacks.has(p.id));
  for (const pack of enabledLists) {
    appendUniqueChannels(merged, seen, pack.channels, syncedById);
  }
  appendUniqueChannels(merged, seen, syncedChannels, null);
  appendUniqueChannels(merged, seen, customChannels, null);
  return merged;
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) {
    node.className = className;
  }
  if (text !== undefined) {
    node.textContent = text;
  }
  return node;
}

function localizedPackField(pack, prefix, lang) {
  return pack[`${prefix}_${lang}`] || pack[`${prefix}_en`] || pack[`${prefix}_kmr`] || pack.id;
}

async function readM3uInputs(urlStr, fileObj, rawText) {
  if (fileObj) {
    return fileObj.text();
  }
  if (urlStr) {
    if (!isAllowedCustomUrl(urlStr)) {
      throw new Error("M3U URL must be HTTPS and not blocklisted");
    }
    const resp = await fetch(urlStr, { mode: "cors", cache: "no-store" });
    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status}`);
    }
    return resp.text();
  }
  return rawText || "";
}

function renderPacksTab(body, ctx) {
  const lang = ctx.opts.getLang();
  const packs = ctx.opts.getStarterPacks();
  const enabled = ctx.opts.getEnabledPacks();
  if (!packs.length) {
    body.appendChild(el("p", "ktv-muted", t(lang, "packEmptyNote")));
    return;
  }
  const list = el("div", "ktv-pack-list");
  for (const pack of packs) {
    const row = el("label", "ktv-pack-row");
    const box = document.createElement("input");
    box.type = "checkbox";
    box.checked = enabled.has(pack.id);
    box.addEventListener("change", () => ctx.opts.onTogglePack(pack.id, box.checked));
    const meta = el("div", "ktv-pack-meta");
    meta.append(
      el("strong", "", `${localizedPackField(pack, "name", lang)} (${pack.channels.length})`),
      el("span", "ktv-muted", localizedPackField(pack, "description", lang))
    );
    row.append(box, meta);
    list.appendChild(row);
  }
  body.appendChild(list);
}

function renderSavedCustomList(body, ctx) {
  const lang = ctx.opts.getLang();
  const saved = ctx.opts.getCustomChannels();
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
    row.append(el("span", "", `${ch.name_en || ch.id} (${ch.category})`), delBtn);
    wrap.appendChild(row);
  }
  body.appendChild(wrap);
}

function renderAddUrlTab(body, ctx) {
  const lang = ctx.opts.getLang();
  const form = el("form", "ktv-form");
  const nameIn = el("input", "search-input");
  nameIn.placeholder = "Channel name (e.g. Kurdistan 24)";
  nameIn.required = true;

  const urlIn = el("input", "search-input");
  urlIn.type = "url";
  urlIn.placeholder = "https://example.org/live/index.m3u8";
  urlIn.required = true;

  const catSel = el("select", "filter-select");
  for (const cat of CUSTOM_CATEGORIES) {
    const opt = document.createElement("option");
    opt.value = cat;
    opt.textContent = cat;
    catSel.appendChild(opt);
  }

  const submit = el("button", "pill-btn active", t(lang, "testAndAddBtn"));
  submit.type = "submit";
  form.append(nameIn, urlIn, catSel, submit);

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const rawUrl = urlIn.value.trim();
    if (!isAllowedCustomUrl(rawUrl)) {
      ctx.setStatus("Blocked or non-HTTPS URL rejected.", "error");
      return;
    }
    submit.disabled = true;
    ctx.setStatus(t(lang, "probingMsg"), "info");
    try {
      const probe = await probeHlsInBrowser(rawUrl);
      if (!probe.ok) {
        ctx.setStatus(`Stream dead or CORS-blocked (${probe.status}). Not saved.`, "error");
        return;
      }
      const ch = normalizeCustomChannel({ name: nameIn.value.trim(), url: probe.finalUrl || rawUrl, category: catSel.value });
      ctx.opts.onAddCustomChannels([ch]);
      ctx.setStatus(`Verified LIVE and added: ${ch.name_en}`, "ok");
      nameIn.value = "";
      urlIn.value = "";
      ctx.render();
    } catch (err) {
      ctx.setStatus(`Probe error: ${err?.message || "unknown"}`, "error");
    } finally {
      submit.disabled = false;
    }
  });
  body.appendChild(form);
  renderSavedCustomList(body, ctx);
}

function renderImportM3uTab(body, ctx) {
  const lang = ctx.opts.getLang();
  const wrap = el("div", "ktv-form");
  const urlIn = el("input", "search-input");
  urlIn.type = "url";
  urlIn.placeholder = "Optional HTTPS M3U/M3U8 playlist URL";

  const fileIn = document.createElement("input");
  fileIn.type = "file";
  fileIn.accept = ".m3u,.m3u8,text/plain";

  const textIn = el("textarea", "ktv-textarea");
  textIn.rows = 5;
  textIn.placeholder = "#EXTM3U\n#EXTINF:-1,Channel Name\nhttps://example.org/live.m3u8";

  const runBtn = el("button", "pill-btn active", t(lang, "importLiveOnlyBtn"));
  runBtn.type = "button";
  wrap.append(urlIn, fileIn, textIn, runBtn);

  runBtn.addEventListener("click", async () => {
    runBtn.disabled = true;
    try {
      const text = await readM3uInputs(urlIn.value.trim(), fileIn.files?.[0], textIn.value);
      const candidates = parseM3uPlaylist(text);
      if (!candidates.length) {
        ctx.setStatus("No valid HTTPS entries found in M3U.", "error");
        return;
      }
      const { live, dead } = await probeM3uBatch(candidates, {
        onProgress: (p) => ctx.setStatus(`Probed ${p.done}/${p.total} · LIVE: ${p.live} · DEAD: ${p.dead}`, "info"),
      });
      if (live.length) {
        ctx.opts.onAddCustomChannels(live);
      }
      ctx.setStatus(`Imported ${live.length} LIVE channels (${dead.length} dead skipped).`, live.length ? "ok" : "error");
    } catch (err) {
      ctx.setStatus(`M3U import error: ${err.message}`, "error");
    } finally {
      runBtn.disabled = false;
    }
  });
  body.appendChild(wrap);
}

function buildBackupRow(ctx) {
  const lang = ctx.opts.getLang();
  const row = el("div", "ktv-btn-row");
  const exportBtn = el("button", "action-btn", t(lang, "exportJsonBtn"));
  exportBtn.type = "button";
  exportBtn.addEventListener("click", () => {
    const json = exportCustomBackup({
      enabledPacks: [...ctx.opts.getEnabledPacks()],
      customChannels: ctx.opts.getCustomChannels(),
      remoteSyncUrl: ctx.opts.getRemoteSyncUrl(),
    });
    const blob = new Blob([json], { type: "application/json" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = "kurdish-tv-channels-backup.json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    ctx.setStatus("Exported settings backup JSON.", "ok");
  });

  const importFile = document.createElement("input");
  importFile.type = "file";
  importFile.accept = ".json,application/json";
  importFile.hidden = true;
  importFile.addEventListener("change", async () => {
    const file = importFile.files?.[0];
    if (!file) {
      return;
    }
    try {
      const restored = parseCustomBackup(await file.text());
      await ctx.opts.onRestoreBackup(restored);
      ctx.setStatus(`Restored ${restored.enabledPacks.length} packs and ${restored.customChannels.length} channels.`, "ok");
      ctx.render();
    } catch (err) {
      ctx.setStatus(`Backup restore failed: ${err.message}`, "error");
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
  syncIn.placeholder = "https://your-site.pages.dev/data/catalog.json?token=...";

  const syncBtn = el("button", "pill-btn active", t(lang, "syncNowBtn"));
  syncBtn.type = "button";
  syncBtn.addEventListener("click", async () => {
    const target = syncIn.value.trim();
    if (target && !isAllowedCustomUrl(target)) {
      ctx.setStatus("Remote Auto-Sync requires a valid HTTPS URL.", "error");
      return;
    }
    syncBtn.disabled = true;
    try {
      const count = await ctx.opts.onSaveRemoteSync(target);
      ctx.setStatus(target ? `Synced ${count} live channels from remote URL.` : "Remote Auto-Sync cleared.", "ok");
    } catch (err) {
      ctx.setStatus(`Remote sync failed: ${err.message}`, "error");
    } finally {
      syncBtn.disabled = false;
    }
  });

  wrap.append(syncIn, syncBtn, buildBackupRow(ctx));
  body.appendChild(wrap);
}

const TAB_RENDERERS = {
  packs: renderPacksTab,
  url: renderAddUrlTab,
  m3u: renderImportM3uTab,
  sync: renderSyncTab,
};

function renderModalTabs(ctx, lang) {
  const tabs = el("div", "ktv-tabs");
  const tabDefs = [
    ["packs", t(lang, "tabPacks")],
    ["url", t(lang, "tabAddUrl")],
    ["m3u", t(lang, "tabImportM3u")],
    ["sync", t(lang, "tabSync")],
  ];
  for (const [id, label] of tabDefs) {
    const btn = el("button", id === ctx.state.activeTab ? "pill-btn active" : "pill-btn", label);
    btn.type = "button";
    btn.addEventListener("click", () => {
      ctx.state.activeTab = id;
      ctx.render();
    });
    tabs.appendChild(btn);
  }
  return tabs;
}

function renderModalShell(ctx) {
  const root = ctx.opts.rootEl;
  root.replaceChildren();
  if (!ctx.state.isOpen) {
    return;
  }
  const lang = ctx.opts.getLang();
  const backdrop = el("div", "ktv-modal-backdrop");
  backdrop.addEventListener("click", (e) => {
    if (e.target === backdrop) {
      ctx.close();
    }
  });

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
  (TAB_RENDERERS[ctx.state.activeTab] || renderPacksTab)(body, ctx);

  dialog.append(head, renderModalTabs(ctx, lang), statusBox, body);
  backdrop.appendChild(dialog);
  root.appendChild(backdrop);
}

/**
 * Mount the 4-tab "+ Add Channels" modal controller.
 */
export function mountChannelManager(opts) {
  const modalState = { activeTab: "packs", isOpen: false, statusText: "", statusKind: "info" };
  const onKeydown = (e) => {
    if (e.key === "Escape" && modalState.isOpen) {
      e.preventDefault();
      ctx.close();
    }
  };
  const ctx = {
    opts,
    state: modalState,
    setStatus(text, kind = "info") {
      modalState.statusText = text;
      modalState.statusKind = kind;
      const box = opts.rootEl.querySelector(".ktv-modal-status");
      if (box) {
        box.textContent = text;
        box.dataset.kind = kind;
        box.hidden = !text;
      }
    },
    render() {
      renderModalShell(ctx);
    },
    close() {
      modalState.isOpen = false;
      document.removeEventListener("keydown", onKeydown);
      renderModalShell(ctx);
    },
  };
  return {
    open() {
      modalState.isOpen = true;
      modalState.statusText = "";
      document.addEventListener("keydown", onKeydown);
      ctx.render();
    },
    close: ctx.close,
    isOpen: () => modalState.isOpen,
    refresh: ctx.render,
  };
}
