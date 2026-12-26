/**
 * Persistent playback & runtime diagnostics logger (`localStorage` ring buffer +
 * optional best-effort `/_logs/error` beacon to local LAN / Cloudflare Pages).
 * Leveled (`error` / `warn` / `info`), session-tagged, cached ring buffer (250 entries)
 * with live System Health strip, filter chips, search, and expandable metadata console.
 * Unique top-level prefix (`errLog*` / `ERR_LOG_*`) for single-IIFE Tizen 5.0 bundling.
 */

import { t, tFormat } from "./i18n.js";

export const ERR_LOG_STORAGE_KEY = "kurdish_tv_error_log";
export const ERR_LOG_MAX_ENTRIES = 250;
const ERR_LOG_BEACON_PATH = "/_logs/error";
const ERR_LOG_BEACON_DEDUPE_MS = 15000;
const ERR_LOG_SESSION_ID = `s${Date.now().toString(36).slice(-4)}${Math.floor(Math.random() * 1296).toString(36).padStart(2, "0")}`;

const ERR_LOG_ALWAYS_BEACON_KINDS = new Set([
  "user_report", "runtime_error", "unhandledrejection", "hls_stall_failover",
  "hls_youtube_failover", "tizen_avplay_error", "multiview_hls_error",
]);
const ERR_LOG_ERROR_KINDS = new Set([
  "runtime_error", "unhandledrejection", "video_error", "hls_stall_failover",
  "hls_youtube_failover", "tizen_avplay_error", "multiview_hls_error", "user_report",
]);
const ERR_LOG_INFO_KINDS = new Set([
  "tune_start", "manifest_parsed", "playback_playing",
  "world_probe_start", "world_probe_complete", "auth_refresh",
]);
const ERR_LOG_META_KEYS = [
  "fatal", "type", "details", "httpStatus", "code", "mode", "readyState",
  "networkState", "hlsLevel", "audioTrack", "reason", "videoErrorCode",
  "videoErrorMessage", "ttffMs", "elapsedMs", "loader", "bufferedSec",
  "attempt", "liveCount", "deadCount",
];
const ERR_LOG_COPY = {
  en: {
    all: "All", error: "Errors", playback: "Playback", probe: "Probes", session: "This Session",
    searchPh: "Search logs (channel, 403, manifest, probe)…", copyFail: "Copy failed — use Download JSON.",
    idle: "Idle", online: "Online", offline: "Offline", channels: "ch", packs: "packs",
    sw: "SW", storage: "KB", noMatches: "No diagnostic events match this filter.",
  },
  kmr: {
    all: "Hemû", error: "Çewtî", playback: "Lêdan", probe: "Kontrol", session: "Ev Rûniştin",
    searchPh: "Di tomarê de bigere (qenal, 403, probe)…", copyFail: "Kopîkirin bi ser neket — JSON daxe.",
    idle: "Rawestî", online: "Girêdayî", offline: "Bê înternet", channels: "qenal", packs: "pakêt",
    sw: "SW", storage: "KB", noMatches: "Ti bûyer li gorî vê fîltreyê nehat dîtin.",
  },
  ckb: {
    all: "هەموو", error: "هەڵەکان", playback: "پەخش", probe: "پشکنین", session: "ئەم دانیشتنە",
    searchPh: "گەڕان لە تۆمارەکان (کەناڵ، 403، پشکنین)…", copyFail: "کۆپیکردن سەرکەوتوو نەبوو — JSON دابەزێنە.",
    idle: "وەستاو", online: "ئۆنلاین", offline: "ئۆفلاین", channels: "کەناڵ", packs: "پاکێج",
    sw: "SW", storage: "KB", noMatches: "هیچ تۆمارێک بەپێی ئەم پاڵێوەرە نەدۆزرایەوە.",
  },
};

const errLogListeners = new Set();
const errLogLastBeaconByKey = new Map();
let errLogCache = null;
let errLogCacheStorageRef = null;
let errLogLastRaw = null;

function errLogLabel(lang, key) {
  return (ERR_LOG_COPY[lang] || ERR_LOG_COPY.en)[key] || ERR_LOG_COPY.en[key] || key;
}

/** Return the short unique session identifier for the current page load. */
export function errLogGetSessionId() {
  return ERR_LOG_SESSION_ID;
}

/** Strip query strings and fragments from a URL before logging so tokens never leak. */
export function errLogSanitizeUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== "string") { return ""; }
  try {
    const parsed = new URL(rawUrl);
    return `${parsed.origin}${parsed.pathname}`.slice(0, 220);
  } catch {
    return rawUrl.split("?")[0].split("#")[0].slice(0, 220);
  }
}

function errLogSanitizeStack(rawStack) {
  if (!rawStack || typeof rawStack !== "string") { return ""; }
  const firstLine = rawStack.split(/\r?\n/).map((l) => l.trim()).find(Boolean) || "";
  return firstLine.replace(/\?[^\s)]+/g, "").slice(0, 160);
}

function errLogInferLevel(kind, meta) {
  if (meta && (meta.level === "error" || meta.level === "warn" || meta.level === "info")) {
    return meta.level;
  }
  if (meta?.fatal === true || ERR_LOG_ERROR_KINDS.has(kind)) { return "error"; }
  if (ERR_LOG_INFO_KINDS.has(kind)) { return "info"; }
  return "warn";
}

function errLogReadStorage() {
  try {
    if (typeof localStorage === "undefined") { return []; }
    const raw = localStorage.getItem(ERR_LOG_STORAGE_KEY);
    if (errLogCache && localStorage === errLogCacheStorageRef && raw === errLogLastRaw) {
      return errLogCache.slice();
    }
    if (!raw) {
      errLogCache = [];
      errLogCacheStorageRef = localStorage;
      errLogLastRaw = raw;
      return [];
    }
    const parsed = JSON.parse(raw);
    const list = Array.isArray(parsed) ? parsed.filter((item) => item && typeof item === "object") : [];
    errLogCache = list;
    errLogCacheStorageRef = localStorage;
    errLogLastRaw = raw;
    return list.slice();
  } catch {
    return [];
  }
}

function errLogWriteStorage(entries) {
  const trimmed = entries.slice(-ERR_LOG_MAX_ENTRIES);
  try {
    if (typeof localStorage !== "undefined") {
      const serialized = JSON.stringify(trimmed);
      localStorage.setItem(ERR_LOG_STORAGE_KEY, serialized);
      errLogCache = trimmed;
      errLogCacheStorageRef = localStorage;
      errLogLastRaw = serialized;
    }
  } catch {
    // Ignore storage quota or private-mode errors.
  }
}

function errLogResolveBeaconTarget() {
  const proto = globalThis.location?.protocol || "";
  if (proto === "http:" || proto === "https:") {
    return { url: ERR_LOG_BEACON_PATH, headers: { "Content-Type": "application/json" } };
  }
  const inline = globalThis.__KTV_INLINE_DATA__;
  const origin = String(inline?.remoteOrigin || "").trim().replace(/\/+$/, "");
  if (proto === "file:" && /^https:\/\//i.test(origin)) {
    const token = String(inline?.remoteSyncToken || "").trim();
    const qs = token ? `?token=${encodeURIComponent(token)}` : "";
    return { url: `${origin}${ERR_LOG_BEACON_PATH}${qs}`, headers: { "Content-Type": "application/json" } };
  }
  return null;
}

function errLogShouldSendBeacon(entry) {
  const critical = entry.meta?.fatal === true || ERR_LOG_ALWAYS_BEACON_KINDS.has(entry.kind);
  if (!critical) { return false; }
  if (entry.kind === "user_report") { return true; }
  const key = `${entry.kind}:${entry.channelId || "global"}`;
  const now = Date.now();
  if (now - (errLogLastBeaconByKey.get(key) || 0) < ERR_LOG_BEACON_DEDUPE_MS) { return false; }
  errLogLastBeaconByKey.set(key, now);
  return true;
}

function errLogSendBeacon(entry) {
  if (!errLogShouldSendBeacon(entry)) { return; }
  const target = errLogResolveBeaconTarget();
  if (!target) { return; }
  try {
    if (typeof globalThis.fetch === "function") {
      Promise.resolve(globalThis.fetch(target.url, {
        method: "POST",
        headers: target.headers,
        body: JSON.stringify(entry),
        keepalive: true,
      })).catch(() => {});
    }
  } catch {
    // Telemetry is strictly best-effort and must never disrupt playback.
  }
}

function errLogCompactMeta(meta) {
  if (!meta || typeof meta !== "object") { return {}; }
  const out = {};
  for (const key of ERR_LOG_META_KEYS) {
    if (meta[key] !== undefined && meta[key] !== null && meta[key] !== "") {
      out[key] = typeof meta[key] === "string" ? meta[key].slice(0, 160) : meta[key];
    }
  }
  if (typeof meta.level === "number") { out.level = meta.level; }
  if (meta.url) { out.url = errLogSanitizeUrl(meta.url); }
  if (meta.stack) {
    const cleanStack = errLogSanitizeStack(meta.stack);
    if (cleanStack) { out.stack = cleanStack; }
  }
  return out;
}

function errLogWriteConsole(entry) {
  if (typeof console === "undefined") { return; }
  const fn = entry.level === "info" ? (console.info || console.log) : console.warn;
  if (typeof fn === "function") {
    fn.call(console, "[KTV]", entry.kind, entry.channelName || entry.channelId || "-", entry.detail, entry.meta);
  }
}

/** Record a structured diagnostic event into localStorage, console, listeners, and optional beacon. */
export function errLogRecord(kind, detail, meta = {}) {
  const cleanKind = String(kind || "runtime_error").slice(0, 40);
  const entry = {
    ts: new Date().toISOString(),
    level: errLogInferLevel(cleanKind, meta),
    session: ERR_LOG_SESSION_ID,
    kind: cleanKind,
    channelId: String(meta?.channelId || "").slice(0, 64),
    channelName: String(meta?.channelName || "").slice(0, 80),
    detail: String(detail || "").slice(0, 260),
    meta: errLogCompactMeta(meta),
  };
  const entries = errLogReadStorage();
  entries.push(entry);
  errLogWriteStorage(entries);
  errLogWriteConsole(entry);
  for (const fn of errLogListeners) {
    try { fn(entry, entries); } catch { /* ignore listener errors */ }
  }
  if (meta?.skipBeacon !== true) {
    errLogSendBeacon(entry);
  }
  return entry;
}

/** Return all stored diagnostic entries (newest last). */
export function errLogLoad() {
  return errLogReadStorage();
}

/** Clear all stored diagnostic entries and notify listeners. */
export function errLogClear() {
  errLogWriteStorage([]);
  for (const fn of errLogListeners) {
    try { fn(null, []); } catch { /* ignore */ }
  }
}

/** Subscribe to error-log updates; returns an unsubscribe function. */
export function errLogSubscribe(fn) {
  if (typeof fn !== "function") { return () => {}; }
  errLogListeners.add(fn);
  return () => errLogListeners.delete(fn);
}

/** Estimate total localStorage footprint in KB (safe across restricted WebViews). */
export function errLogEstimateStorageKb() {
  try {
    if (typeof localStorage === "undefined" || typeof localStorage.length !== "number") { return 0; }
    let chars = 0;
    for (let i = 0; i < localStorage.length; i += 1) {
      const k = localStorage.key(i) || "";
      chars += k.length + (localStorage.getItem(k) || "").length;
    }
    return Math.round((chars * 2) / 1024);
  } catch {
    return 0;
  }
}

/** Build a complete shareable JSON diagnostic bundle for troubleshooting parent TVs. */
export function errLogBuildReport(extraContext = {}) {
  const entries = errLogLoad();
  return {
    exportedAt: new Date().toISOString(),
    sessionId: ERR_LOG_SESSION_ID,
    url: errLogSanitizeUrl(globalThis.location?.href || ""),
    userAgent: String(globalThis.navigator?.userAgent || "").slice(0, 240),
    viewport: typeof window !== "undefined" ? `${window.innerWidth || 0}x${window.innerHeight || 0}` : "",
    online: typeof navigator !== "undefined" && typeof navigator.onLine === "boolean" ? navigator.onLine : true,
    storageUsedKb: errLogEstimateStorageKb(),
    context: extraContext,
    count: entries.length,
    entries,
  };
}

function errLogHandleWindowError(evt, getContext) {
  const ctx = typeof getContext === "function" ? getContext() : {};
  const col = evt?.colno ? `:${evt.colno}` : "";
  const loc = evt?.lineno ? `line:${evt.lineno}${col}` : "";
  errLogRecord("runtime_error", evt?.message || "Uncaught script error", {
    ...ctx, fatal: true, url: evt?.filename || "", reason: loc, stack: evt?.error?.stack || "",
  });
}

function errLogHandleRejection(evt, getContext) {
  const ctx = typeof getContext === "function" ? getContext() : {};
  const reason = evt?.reason;
  const msg = reason?.message || String(reason || "Unhandled promise rejection");
  errLogRecord("unhandledrejection", msg, { ...ctx, fatal: true, stack: reason?.stack || "" });
}

/** Attach global window error & unhandledrejection listeners once. */
export function errLogAttachGlobalHandlers(getContext) {
  if (typeof window === "undefined" || typeof window.addEventListener !== "function") { return; }
  window.addEventListener("error", (evt) => errLogHandleWindowError(evt, getContext));
  window.addEventListener("unhandledrejection", (evt) => errLogHandleRejection(evt, getContext));
}

function errLogMatchesFilter(entry, filterId) {
  if (!filterId || filterId === "all") { return true; }
  if (filterId === "error") { return entry.level === "error" || entry.meta?.fatal === true; }
  if (filterId === "session") { return entry.session === ERR_LOG_SESSION_ID; }
  const kind = String(entry.kind || "");
  if (filterId === "probe") { return kind.indexOf("probe") >= 0; }
  if (filterId === "playback") {
    return /^(?:tune_|manifest_|playback_|hls_|video_|native_hls|autoplay_|tizen_|multiview_)/.test(kind);
  }
  return true;
}

function errLogMatchesQuery(entry, q) {
  if (!q) { return true; }
  const meta = entry.meta || {};
  const hay = [
    entry.kind, entry.level, entry.channelId, entry.channelName, entry.detail,
    meta.httpStatus, meta.url, meta.reason, meta.videoErrorMessage,
  ].filter(Boolean).join(" ").toLowerCase();
  return hay.includes(q);
}

/** Filter diagnostic entries by category (`all`/`error`/`playback`/`probe`/`session`) and search query. */
export function errLogFilterEntries(entries, filterId = "all", query = "") {
  const q = String(query || "").trim().toLowerCase();
  return (Array.isArray(entries) ? entries : []).filter(
    (item) => errLogMatchesFilter(item, filterId) && errLogMatchesQuery(item, q)
  );
}

function errLogFormatTime(isoTs) {
  const str = String(isoTs || "");
  const tIdx = str.indexOf("T");
  return tIdx >= 0 ? str.slice(tIdx + 1, tIdx + 9) : str.slice(0, 8);
}

function errLogEl(tag, opts = {}) {
  const el = document.createElement(tag);
  if (opts.cls) { el.className = opts.cls; }
  if (opts.text !== undefined) { el.textContent = String(opts.text); }
  if (opts.dir) { el.setAttribute("dir", opts.dir); }
  if (tag === "button") { el.type = "button"; }
  return el;
}

function errLogBuildPlaybackPill(ctx, lang) {
  const activeCh = ctx.activeChannelName || ctx.activeChannel || errLogLabel(lang, "idle");
  const modeStr = ctx.activeMode && ctx.activeMode !== "none" ? ` · ${String(ctx.activeMode).toUpperCase()}` : "";
  const phaseStr = ctx.playerPhase && ctx.playerPhase !== "idle" ? ` (${ctx.playerPhase})` : "";
  return { text: `${activeCh}${modeStr}${phaseStr}`, cls: "is-primary" };
}

function errLogBuildSystemPills(ctx, lang) {
  const pills = [];
  if (typeof ctx.channelCount === "number") {
    const packN = Array.isArray(ctx.enabledPacks) ? ctx.enabledPacks.length : 0;
    pills.push({ text: `${ctx.channelCount} ${errLogLabel(lang, "channels")} · ${packN} ${errLogLabel(lang, "packs")}`, cls: "" });
  }
  const online = ctx.online !== false;
  pills.push({ text: errLogLabel(lang, online ? "online" : "offline"), cls: online ? "is-ok" : "is-err" });
  if (ctx.swControlled) { pills.push({ text: `${errLogLabel(lang, "sw")} ✓`, cls: "is-ok" }); }
  const kb = errLogEstimateStorageKb();
  if (kb > 0) { pills.push({ text: `${kb} ${errLogLabel(lang, "storage")}`, cls: "" }); }
  return pills;
}

function errLogBuildHealthPills(ctx, lang) {
  const pills = [errLogBuildPlaybackPill(ctx, lang)];
  if (ctx.resolution) { pills.push({ text: `${ctx.resolution}p`, cls: "is-ok" }); }
  if (ctx.loaderMode) { pills.push({ text: ctx.loaderMode === "fetch-no-referrer" ? "Fetch (no-ref)" : "XHR", cls: "" }); }
  return pills.concat(errLogBuildSystemPills(ctx, lang));
}

function errLogRenderHealth(healthEl, ctx, lang) {
  if (!healthEl) { return; }
  const frag = document.createDocumentFragment();
  for (const item of errLogBuildHealthPills(ctx || {}, lang)) {
    const cls = item.cls ? `diag-health-pill ${item.cls}` : "diag-health-pill";
    frag.appendChild(errLogEl("span", { cls, text: item.text, dir: "ltr" }));
  }
  healthEl.replaceChildren(frag);
}

function errLogBuildMetaDrawer(item) {
  const dl = errLogEl("dl", { cls: "diag-meta-grid", dir: "ltr" });
  const pairs = [];
  if (item.session) { pairs.push(["session", item.session]); }
  if (item.channelId) { pairs.push(["channelId", item.channelId]); }
  const meta = item.meta || {};
  for (const key of Object.keys(meta)) { pairs.push([key, String(meta[key])]); }
  for (const [k, v] of pairs) {
    const row = errLogEl("div", { cls: "diag-meta-row" });
    row.append(errLogEl("dt", { cls: "diag-meta-k", text: k }), errLogEl("dd", { cls: "diag-meta-v", text: v }));
    dl.appendChild(row);
  }
  return dl;
}

function errLogRowSuffix(meta) {
  const parts = [];
  if (meta?.httpStatus) { parts.push(`HTTP ${meta.httpStatus}`); }
  if (typeof meta?.ttffMs === "number") { parts.push(`${meta.ttffMs}ms`); }
  if (meta?.videoErrorCode) { parts.push(`ERR#${meta.videoErrorCode}`); }
  return parts.length ? ` [${parts.join(" · ")}]` : "";
}

function errLogBuildRow(item, uiState) {
  const level = item.level || errLogInferLevel(item.kind, item.meta);
  const key = `${item.ts}|${item.kind}|${item.channelId}`;
  const isExpanded = uiState.expandedKeys.has(key);
  const row = errLogEl("div", { cls: `diag-row is-${level}` });

  const btn = errLogEl("button", { cls: "diag-row-btn" });
  btn.setAttribute("aria-expanded", String(isExpanded));
  const head = errLogEl("div", { cls: "diag-row-head" });
  const left = errLogEl("span", { cls: "diag-row-left", dir: "ltr" });
  const lvlText = level === "error" ? "ERR" : level === "warn" ? "WARN" : "INFO";
  left.append(
    errLogEl("span", { cls: `diag-lvl is-${level}`, text: lvlText }),
    errLogEl("span", { cls: "diag-ts", text: `${errLogFormatTime(item.ts)} · ${item.kind}` })
  );
  head.append(left, errLogEl("span", { cls: "diag-ch", text: item.channelName || item.channelId || "—" }));

  btn.append(head, errLogEl("p", { cls: "diag-detail", text: `${item.detail}${errLogRowSuffix(item.meta)}`, dir: "ltr" }));
  const metaBox = errLogEl("div", { cls: "diag-row-meta" });
  metaBox.hidden = !isExpanded;
  if (isExpanded) { metaBox.appendChild(errLogBuildMetaDrawer(item)); }
  btn.addEventListener("click", () => {
    const next = metaBox.hidden;
    metaBox.hidden = !next;
    btn.setAttribute("aria-expanded", String(next));
    if (next) {
      uiState.expandedKeys.add(key);
      if (!metaBox.children.length) { metaBox.appendChild(errLogBuildMetaDrawer(item)); }
    } else {
      uiState.expandedKeys.delete(key);
    }
  });
  row.append(btn, metaBox);
  return row;
}

function errLogRenderList(listEl, countEl, entries, lang, uiState) {
  const filtered = errLogFilterEntries(entries, uiState.filter, uiState.query);
  if (countEl) {
    const shown = filtered.length === entries.length
      ? tFormat(lang, "settingsDiagCount", { count: entries.length })
      : `${filtered.length} / ${entries.length}`;
    countEl.textContent = shown;
  }
  if (!listEl) { return; }
  if (!filtered.length) {
    const emptyMsg = entries.length ? errLogLabel(lang, "noMatches") : t(lang, "settingsDiagEmpty");
    listEl.replaceChildren(errLogEl("p", { cls: "diag-empty", text: emptyMsg }));
    return;
  }
  const frag = document.createDocumentFragment();
  const recent = filtered.slice(-60).reverse();
  for (const item of recent) { frag.appendChild(errLogBuildRow(item, uiState)); }
  listEl.replaceChildren(frag);
}

function errLogMountFilterBar(filterBarEl, uiState, getLang, onFilterChange) {
  if (!filterBarEl) { return { syncLabels: () => {} }; }
  const chipsWrap = errLogEl("div", { cls: "diag-filter-chips" });
  const filterIds = ["all", "error", "playback", "probe", "session"];
  const chipBtns = new Map();
  for (const fid of filterIds) {
    const btn = errLogEl("button", { cls: fid === uiState.filter ? "chip-btn active" : "chip-btn" });
    btn.dataset.diagFilter = fid;
    btn.setAttribute("aria-pressed", String(fid === uiState.filter));
    btn.addEventListener("click", () => {
      uiState.filter = fid;
      for (const [id, node] of chipBtns) {
        node.classList.toggle("active", id === fid);
        node.setAttribute("aria-pressed", String(id === fid));
      }
      onFilterChange();
    });
    chipBtns.set(fid, btn);
    chipsWrap.appendChild(btn);
  }
  const searchIn = errLogEl("input", { cls: "search-input diag-search-input" });
  searchIn.type = "search";
  searchIn.autocomplete = "off";
  searchIn.addEventListener("input", () => { uiState.query = searchIn.value; onFilterChange(); });
  filterBarEl.replaceChildren(chipsWrap, searchIn);

  const syncLabels = () => {
    const lang = getLang();
    for (const [fid, btn] of chipBtns) { btn.textContent = errLogLabel(lang, fid); }
    searchIn.placeholder = errLogLabel(lang, "searchPh");
    searchIn.setAttribute("aria-label", searchIn.placeholder);
  };
  syncLabels();
  return { syncLabels };
}

/** Resilient clipboard copy with offscreen textarea fallback when Clipboard API is blocked. */
export async function errLogCopyText(text) {
  try {
    if (globalThis.navigator?.clipboard?.writeText) {
      await globalThis.navigator.clipboard.writeText(text);
      return true;
    }
  } catch { /* fall through to textarea fallback */ }
  try {
    if (typeof document === "undefined" || !document.body || typeof document.execCommand !== "function") {
      return false;
    }
    const ta = document.createElement("textarea");
    ta.className = "sr-only";
    ta.value = text;
    ta.setAttribute("readonly", "");
    document.body.appendChild(ta);
    ta.select();
    const ok = Boolean(document.execCommand("copy"));
    if (typeof ta.remove === "function") { ta.remove(); } else { document.body.removeChild?.(ta); }
    return ok;
  } catch {
    return false;
  }
}

function errLogDownloadJson(report) {
  if (typeof Blob === "undefined" || typeof URL === "undefined" || !URL.createObjectURL) { return; }
  const blob = new Blob([JSON.stringify(report, null, 2)], { type: "application/json" });
  const href = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = href;
  link.download = `diwan-diagnostics-${new Date().toISOString().slice(0, 10)}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(href), 1500);
}

/** Mount the Settings Diagnostics Console with live Health Strip, filters, expandable rows, and exports. */
export function errLogMountSettingsPanel(els, opts = {}) {
  const getLang = opts.getLang || (() => "en");
  const getContext = opts.getContext || (() => ({}));
  const uiState = { filter: "all", query: "", expandedKeys: new Set() };
  const renderListOnly = () => errLogRenderList(els.list, els.count, errLogLoad(), getLang(), uiState);
  const filterCtrl = errLogMountFilterBar(els.filterBar, uiState, getLang, renderListOnly);
  const refreshHealth = () => errLogRenderHealth(els.health, getContext(), getLang());
  const render = () => {
    filterCtrl.syncLabels();
    refreshHealth();
    renderListOnly();
  };
  errLogSubscribe(render);
  els.copyBtn?.addEventListener("click", () => {
    const text = JSON.stringify(errLogBuildReport(getContext()), null, 2);
    errLogCopyText(text).then((ok) => {
      if (els.status) {
        els.status.textContent = ok ? t(getLang(), "settingsDiagCopied") : errLogLabel(getLang(), "copyFail");
      }
    });
  });
  els.downloadBtn?.addEventListener("click", () => {
    errLogDownloadJson(errLogBuildReport(getContext()));
    if (els.status) { els.status.textContent = t(getLang(), "settingsDiagDownloaded"); }
  });
  els.clearBtn?.addEventListener("click", () => {
    uiState.expandedKeys.clear();
    errLogClear();
    if (els.status) { els.status.textContent = t(getLang(), "settingsDiagCleared"); }
  });
  render();
  return { render, refreshHealth };
}
