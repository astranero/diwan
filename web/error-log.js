/**
 * Persistent playback & runtime diagnostics logger (`localStorage` ring buffer +
 * optional best-effort `/_logs/error` beacon to local LAN / Cloudflare Pages).
 * Strips query parameters from URLs so sync tokens are never logged.
 * Unique top-level prefix (`errLog*`) for single-IIFE Tizen 5.0 bundling.
 */

import { t, tFormat } from "./i18n.js";

export const ERR_LOG_STORAGE_KEY = "kurdish_tv_error_log";
export const ERR_LOG_MAX_ENTRIES = 150;
const ERR_LOG_BEACON_PATH = "/_logs/error";
const ERR_LOG_BEACON_DEDUPE_MS = 15000;
const ERR_LOG_ALWAYS_BEACON_KINDS = new Set([
  "user_report", "runtime_error", "unhandledrejection", "hls_stall_failover",
  "hls_youtube_failover", "tizen_avplay_error", "multiview_hls_error",
]);

const errLogListeners = new Set();
const errLogLastBeaconByKey = new Map();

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

function errLogReadStorage() {
  try {
    const raw = typeof localStorage !== "undefined" ? localStorage.getItem(ERR_LOG_STORAGE_KEY) : null;
    if (!raw) { return []; }
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((item) => item && typeof item === "object") : [];
  } catch {
    return [];
  }
}

function errLogWriteStorage(entries) {
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(ERR_LOG_STORAGE_KEY, JSON.stringify(entries.slice(-ERR_LOG_MAX_ENTRIES)));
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
  for (const key of ["fatal", "type", "details", "httpStatus", "code", "mode", "readyState", "networkState", "level", "audioTrack", "reason"]) {
    if (meta[key] !== undefined && meta[key] !== null && meta[key] !== "") {
      out[key] = typeof meta[key] === "string" ? meta[key].slice(0, 160) : meta[key];
    }
  }
  if (meta.url) { out.url = errLogSanitizeUrl(meta.url); }
  return out;
}

/** Record a structured diagnostic event into localStorage, console, listeners, and optional beacon. */
export function errLogRecord(kind, detail, meta = {}) {
  const entry = {
    ts: new Date().toISOString(),
    kind: String(kind || "runtime_error").slice(0, 40),
    channelId: String(meta?.channelId || "").slice(0, 64),
    channelName: String(meta?.channelName || "").slice(0, 80),
    detail: String(detail || "").slice(0, 260),
    meta: errLogCompactMeta(meta),
  };
  const entries = errLogReadStorage();
  entries.push(entry);
  errLogWriteStorage(entries);
  if (typeof console !== "undefined" && typeof console.warn === "function") {
    console.warn("[KTV]", entry.kind, entry.channelName || entry.channelId || "-", entry.detail, entry.meta);
  }
  for (const fn of errLogListeners) {
    try { fn(entry, entries); } catch { /* ignore listener errors */ }
  }
  if (meta?.skipBeacon !== true) {
    errLogSendBeacon(entry);
  }
  return entry;
}

/** Return all stored error entries (newest last). */
export function errLogLoad() {
  return errLogReadStorage();
}

/** Clear all stored diagnostic error entries and notify listeners. */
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

/** Build a complete shareable JSON diagnostic bundle for troubleshooting parent TVs. */
export function errLogBuildReport(extraContext = {}) {
  return {
    exportedAt: new Date().toISOString(),
    url: errLogSanitizeUrl(globalThis.location?.href || ""),
    userAgent: String(globalThis.navigator?.userAgent || "").slice(0, 240),
    viewport: typeof window !== "undefined" ? `${window.innerWidth || 0}x${window.innerHeight || 0}` : "",
    context: extraContext,
    count: errLogLoad().length,
    entries: errLogLoad(),
  };
}

/** Attach global window error & unhandledrejection listeners once. */
export function errLogAttachGlobalHandlers(getContext) {
  if (typeof window === "undefined" || typeof window.addEventListener !== "function") { return; }
  window.addEventListener("error", (evt) => {
    const ctx = typeof getContext === "function" ? getContext() : {};
    errLogRecord("runtime_error", evt?.message || "Uncaught script error", {
      ...ctx, url: evt?.filename || "", reason: evt?.lineno ? `line:${evt.lineno}` : "",
    });
  });
  window.addEventListener("unhandledrejection", (evt) => {
    const ctx = typeof getContext === "function" ? getContext() : {};
    const msg = evt?.reason?.message || String(evt?.reason || "Unhandled promise rejection");
    errLogRecord("runtime_error", msg, ctx);
  });
}

function errLogFormatTime(isoTs) {
  const str = String(isoTs || "");
  const tIdx = str.indexOf("T");
  return tIdx >= 0 ? str.slice(tIdx + 1, tIdx + 9) : str.slice(0, 8);
}

function errLogRenderList(listEl, countEl, entries, lang) {
  if (countEl) {
    countEl.textContent = tFormat(lang, "settingsDiagCount", { count: entries.length });
  }
  if (!listEl) { return; }
  if (!entries.length) {
    const empty = document.createElement("p");
    empty.className = "diag-empty";
    empty.textContent = t(lang, "settingsDiagEmpty");
    listEl.replaceChildren(empty);
    return;
  }
  const frag = document.createDocumentFragment();
  const recent = entries.slice(-25).reverse();
  for (const item of recent) {
    const row = document.createElement("div");
    row.className = "diag-row";
    const head = document.createElement("div");
    head.className = "diag-row-head";
    const ts = document.createElement("span");
    ts.className = "diag-ts";
    ts.setAttribute("dir", "ltr");
    ts.textContent = `${errLogFormatTime(item.ts)} · ${item.kind}`;
    const ch = document.createElement("span");
    ch.className = "diag-ch";
    ch.textContent = item.channelName || item.channelId || "—";
    head.append(ts, ch);
    const detail = document.createElement("p");
    detail.className = "diag-detail";
    detail.setAttribute("dir", "ltr");
    const statusTxt = item.meta?.httpStatus ? ` [HTTP ${item.meta.httpStatus}]` : "";
    detail.textContent = `${item.detail}${statusTxt}`;
    row.append(head, detail);
    frag.appendChild(row);
  }
  listEl.replaceChildren(frag);
}

function errLogDownloadJson(report) {
  if (typeof Blob === "undefined" || typeof URL === "undefined" || !URL.createObjectURL) { return; }
  const blob = new Blob([JSON.stringify(report, null, 2)], { type: "application/json" });
  const href = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = href;
  link.download = `tv-diagnostics-${new Date().toISOString().slice(0, 10)}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(href), 1500);
}

/** Mount the Settings Diagnostics & Error Log panel with Copy, Download JSON, and Clear actions. */
export function errLogMountSettingsPanel(els, opts = {}) {
  const getLang = opts.getLang || (() => "en");
  const getContext = opts.getContext || (() => ({}));
  const render = () => errLogRenderList(els.list, els.count, errLogLoad(), getLang());
  errLogSubscribe(render);
  els.copyBtn?.addEventListener("click", () => {
    const text = JSON.stringify(errLogBuildReport(getContext()), null, 2);
    if (globalThis.navigator?.clipboard?.writeText) {
      Promise.resolve(globalThis.navigator.clipboard.writeText(text)).then(() => {
        if (els.status) { els.status.textContent = t(getLang(), "settingsDiagCopied"); }
      }).catch(() => {});
    }
  });
  els.downloadBtn?.addEventListener("click", () => {
    errLogDownloadJson(errLogBuildReport(getContext()));
    if (els.status) { els.status.textContent = t(getLang(), "settingsDiagDownloaded"); }
  });
  els.clearBtn?.addEventListener("click", () => {
    errLogClear();
    if (els.status) { els.status.textContent = t(getLang(), "settingsDiagCleared"); }
  });
  render();
  return { render };
}
