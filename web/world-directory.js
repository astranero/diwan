/**
 * On-demand Global World Lists directory ("World Lists" tab in + Add Channels).
 * Runs ALL probes in the background so users can immediately close the modal and
 * keep watching TV: live channels stream incrementally into their own isolated
 * group (`wl:<scope>:<slug>`), tracked by a sleek floating bottom toast and
 * seamlessly re-synced if the modal is reopened mid-probe.
 *
 * Unique top-level prefix (`worldDir*` / `WORLD_DIR_*`) for single-IIFE Tizen 5.0 bundling.
 * Strictly ES2018-safe and DOM-only (zero innerHTML).
 */

import {
  getDynamicGroupLabel, isDynamicWorldGroupId, normalizeMainRegion, registerDynamicGroupLabel,
} from "./regions.js";
import { errLogRecord } from "./error-log.js";
import { isAllowedCustomUrl, parseM3uPlaylist, probeM3uBatch } from "./stream-probe.js";

export const WORLD_DIR_SCOPES = ["countries", "regions", "categories", "languages"];
export const WORLD_DIR_DEFAULT_BASE = "https://iptv-org.github.io/iptv";
export const WORLD_DIR_PROBE_CONCURRENCY = 12;
export const WORLD_DIR_PROBE_TIMEOUT_MS = 4500;
const WORLD_DIR_FLUSH_EVERY = 10;
const WORLD_DIR_FLUSH_MS = 2500;

const WORLD_DIR_SLUG_RE = /^[a-z0-9][a-z0-9_-]{0,39}$/i;
const WORLD_DIR_BLOCKED_COUNTRIES = new Set(["ir"]);
const WORLD_DIR_BLOCKED_CATEGORIES = new Set(["xxx"]);
const WORLD_DIR_COPY = {
  en: {
    countries: "Countries", regions: "Regions", categories: "Categories", languages: "Languages",
    searchPlaceholder: "Search 249 countries (Estonia, Pakistan...), regions, languages...",
    sortAlpha: "A–Z", sortPopular: "Most Channels", zeroHttps: "0 pre-indexed HTTPS",
    inAllBadge: "✓ In All", addToAllBtn: "+ In All",
    hint: "Runs in the background — close this window anytime to keep watching TV while live channels stream into their own group.",
    importedHeading: "Imported World Groups", mainBadge: "★ Main", setMainBtn: "Set as Main", removeBtn: "Remove",
    importBtn: "Probe All", stopBtn: "Stop & Keep", stopShort: "Stop", loadingIndex: "Loading world directory...",
    indexFailed: "Could not load world directory.", emptyMatches: "No matching world lists found.",
    startedBg: "Probing {name} in background — you can close this window & watch TV.",
    noStreams: "No new browser-playable HTTPS streams found in {name}.",
    probing: "{name}: {done}/{total} · LIVE: {live} · dead: {dead}",
    imported: "✓ {name}: added {live} LIVE channels ({dead} offline skipped).",
    stopped: "Stopped {name}: kept {live} LIVE channels ({dead} offline skipped).",
    removedGroup: "Removed \"{name}\" group.",
    failed: "Import failed for {name}: {error}",
  },
  kmr: {
    countries: "Welat", regions: "Herêm", categories: "Kategorî", languages: "Ziman",
    searchPlaceholder: "Li 249 welat (Estonia, Pakistan...), herêm û zimanan bigere...",
    sortAlpha: "A–Z", sortPopular: "Herî Zêde", zeroHttps: "0 HTTPS",
    inAllBadge: "✓ Di Hemû de", addToAllBtn: "+ Di Hemû de",
    hint: "Di paşperdeyê de dixebite — tu dikarî vê paceyê bigirî û li TV temaşe bikî dema qenalên zindî li koma xwe zêde dibin.",
    importedHeading: "Komên Cîhanî yên Têxistî", mainBadge: "★ Sereke", setMainBtn: "Bike Sereke", removeBtn: "Jê bibe",
    importBtn: "Hemû Biceribîne", stopBtn: "Rawestîne & Tomar Bike", stopShort: "Rawestîne", loadingIndex: "Lîsteya cîhanî tê barkirin...",
    indexFailed: "Lîsteya cîhanî nehat barkirin.", emptyMatches: "Tu lîste nehat dîtin.",
    startedBg: "{name} di paşperdeyê de tê kontrolkirin — tu dikarî paceyê bigirî.",
    noStreams: "Di {name} de tu weşana HTTPS ya nû nehat dîtin.",
    probing: "{name}: {done}/{total} · ZINDÎ: {live} · mirî: {dead}",
    imported: "✓ {name}: {live} qenalên ZINDÎ hatin zêdekirin ({dead} mirî derbaskirin).",
    stopped: "{name} hat rawestandin: {live} qenalên ZINDÎ hatin tomarkirin.",
    removedGroup: "Koma \"{name}\" hat jêbirin.",
    failed: "Têxistina {name} têk çû: {error}",
  },
  ckb: {
    countries: "وڵاتەکان", regions: "هەرێمەکان", categories: "پۆلەکان", languages: "زمانەکان",
    searchPlaceholder: "گەڕان لە ٢٤٩ وڵات (Estonia، Pakistan...)، هەرێم و زماندا...",
    sortAlpha: "A–Z", sortPopular: "زۆرترین", zeroHttps: "0 HTTPS",
    inAllBadge: "✓ لە هەموو", addToAllBtn: "+ بۆ هەموو",
    hint: "لە باکگراونددا کاردەکات — دەتوانیت ئەم پەنجەرەیە دابخەیت و بەردەوام بیت لە سەیرکردنی تیڤی کاتێک کەناڵە زیندووەکان دەخرێنە گرووپی خۆیان.",
    importedHeading: "گرووپە هاوردەکراوەکان", mainBadge: "★ سەرەکی", setMainBtn: "بیکە بە سەرەکی", removeBtn: "سڕینەوە",
    importBtn: "پشکنینی هەمووی", stopBtn: "وەستان و پاشەکەوت", stopShort: "وەستان", loadingIndex: "بارکردنی پێڕستی جیهان...",
    indexFailed: "پێڕستی جیهان بارنەکرا.", emptyMatches: "هیچ لیستێک نەدۆزرایەوە.",
    startedBg: "پشکنینی {name} لە باکگراونددا دەستی پێکرد — دەتوانیت پەنجەرەکە دابخەیت.",
    noStreams: "هیچ پەخشێکی HTTPSی نوێ لە {name} نەدۆزرایەوە.",
    probing: "{name}: {done}/{total} · زیندوو: {live} · مردوو: {dead}",
    imported: "✓ {name}: {live} کەناڵی زیندوو زیادکرا ({dead} مردوو تێپەڕێنرا).",
    stopped: "{name} وەستێنرا: {live} کەناڵی زیندوو پاشەکەوتکرا.",
    removedGroup: "گرووپی «{name}» سڕایەوە.",
    failed: "هاوردەکردنی {name} سەرکەوتوو نەبوو: {error}",
  },
};

let worldDirCachedIndex = null;
let worldDirCachedFromFallback = false;
const worldDirActiveJobs = new Map();
let worldDirToastTimer = null;
let worldDirActiveCtx = null;

function worldDirMsg(lang, key, vars = null) {
  const table = WORLD_DIR_COPY[lang] || WORLD_DIR_COPY.en;
  const raw = table[key] || WORLD_DIR_COPY.en[key] || key;
  if (!vars) { return raw; }
  return raw.replace(/\{(\w+)\}/g, (_m, k) => (vars[k] !== undefined && vars[k] !== null ? String(vars[k]) : ""));
}

/** Build the isolated group/pack ID for a world list (`wl:<scope>:<slug>`). */
export function worldDirGroupId(scope, slug) {
  const cleanScope = String(scope || "").trim().toLowerCase();
  const cleanSlug = String(slug || "").trim().toLowerCase();
  if (!WORLD_DIR_SCOPES.includes(cleanScope) || !WORLD_DIR_SLUG_RE.test(cleanSlug)) { return ""; }
  return `wl:${cleanScope}:${cleanSlug}`;
}

/** Build a validated CORS-enabled iptv-org .m3u URL for a world directory entry. */
export function worldDirBuildPlaylistUrl(scope, slug, baseM3u = WORLD_DIR_DEFAULT_BASE) {
  const cleanScope = String(scope || "").trim().toLowerCase();
  const cleanSlug = String(slug || "").trim().toLowerCase();
  if (!WORLD_DIR_SCOPES.includes(cleanScope) || !WORLD_DIR_SLUG_RE.test(cleanSlug)) { return ""; }
  if (cleanScope === "countries" && WORLD_DIR_BLOCKED_COUNTRIES.has(cleanSlug)) { return ""; }
  if (cleanScope === "categories" && WORLD_DIR_BLOCKED_CATEGORIES.has(cleanSlug)) { return ""; }
  const cleanBase = String(baseM3u || WORLD_DIR_DEFAULT_BASE).replace(/\/+$/, "");
  const url = `${cleanBase}/${cleanScope}/${cleanSlug}.m3u`;
  return isAllowedCustomUrl(url) ? url : "";
}

/** Strip blocked countries/categories and normalize a world-index.json payload. */
export function worldDirSanitizeIndex(raw) {
  if (!raw || typeof raw !== "object") {
    return { base_m3u: WORLD_DIR_DEFAULT_BASE, countries: [], regions: [], categories: [], languages: [] };
  }
  const cleanList = (arr, blocked) => (Array.isArray(arr) ? arr : [])
    .filter((item) => item && typeof item.id === "string" && typeof item.name === "string" && !blocked.has(item.id.toLowerCase()));
  return {
    base_m3u: typeof raw.base_m3u === "string" && isAllowedCustomUrl(raw.base_m3u) ? raw.base_m3u : WORLD_DIR_DEFAULT_BASE,
    countries: cleanList(raw.countries, WORLD_DIR_BLOCKED_COUNTRIES),
    regions: cleanList(raw.regions, new Set(["int"])),
    categories: cleanList(raw.categories, WORLD_DIR_BLOCKED_CATEGORIES),
    languages: cleanList(raw.languages, new Set()),
  };
}

function worldDirItemMatches(item, q) {
  const hay = `${item.name || ""} ${item.id || ""} ${item.code || ""}`.toLowerCase();
  return hay.includes(q);
}

/** Filter and sort world directory items for `scope` by free-text `query` (un-capped for all 249 countries). */
export function worldDirFilterItems(index, scope, query = "", limit = 300, sortBy = "count") {
  const safeScope = WORLD_DIR_SCOPES.includes(scope) ? scope : "countries";
  const items = Array.isArray(index?.[safeScope]) ? index[safeScope] : [];
  const q = String(query || "").trim().toLowerCase();
  const matched = q ? items.filter((item) => worldDirItemMatches(item, q)) : [...items];
  if (sortBy === "alpha") {
    matched.sort((a, b) => String(a.name || "").localeCompare(String(b.name || "")));
  }
  return matched.slice(0, limit);
}

/** Load compact world-index.json (with live iptv-org countries fallback). */
export async function worldDirLoadIndex(fetchFn = globalThis.fetch) {
  if (worldDirCachedIndex && !worldDirCachedFromFallback) { return worldDirCachedIndex; }
  try {
    const resp = await fetchFn("./data/world-index.json", { cache: "no-cache" });
    if (resp && resp.ok) {
      worldDirCachedIndex = worldDirSanitizeIndex(await resp.json());
      worldDirCachedFromFallback = false;
      return worldDirCachedIndex;
    }
  } catch { /* fallback below */ }
  const fallback = await fetchFn("https://iptv-org.github.io/api/countries.json", { mode: "cors" });
  if (!fallback || !fallback.ok) { throw new Error(`HTTP ${fallback?.status || 0}`); }
  const rows = await fallback.json();
  const countries = (Array.isArray(rows) ? rows : [])
    .filter((c) => c && c.code && c.name)
    .map((c) => ({ id: String(c.code).toLowerCase(), code: String(c.code).toUpperCase(), name: String(c.name), count: 0 }));
  worldDirCachedIndex = worldDirSanitizeIndex({ base_m3u: WORLD_DIR_DEFAULT_BASE, countries });
  worldDirCachedFromFallback = true;
  return worldDirCachedIndex;
}

/** Reset cached index & active background jobs (used in unit tests). */
export function worldDirResetCache() {
  worldDirCachedIndex = null;
  worldDirCachedFromFallback = false;
  worldDirActiveJobs.clear();
  worldDirActiveCtx = null;
  if (worldDirToastTimer) { clearTimeout(worldDirToastTimer); worldDirToastTimer = null; }
}

/** Return active background probe jobs (read-only snapshot array). */
export function worldDirGetActiveJobs() {
  return [...worldDirActiveJobs.values()];
}

/** Request cooperative cancellation of a running background probe job. */
export function worldDirStopJob(groupId) {
  const job = worldDirActiveJobs.get(groupId);
  if (job) { job.cancelled = true; return true; }
  return false;
}

function worldDirDecorateImported(ch, entry, scope, groupId) {
  const label = String(entry?.name || entry?.id || groupId).trim();
  registerDynamicGroupLabel(groupId, label);
  const rawId = String(ch.id || "ch");
  const scopedId = rawId.startsWith(`${groupId}::`) ? rawId : `${groupId}::${rawId}`;
  const category = scope === "categories" ? String(entry.id || "general").toLowerCase() : (ch.category || "general");
  const country = scope === "countries" ? String(entry.code || entry.id || "").toUpperCase() : (ch.country || "");
  return { ...ch, id: scopedId, pack_id: groupId, group_label: label, category, country };
}

async function worldDirFetchPlaylistText(entry, scope, opts) {
  const fetchFn = opts.fetchFn || globalThis.fetch;
  const url = worldDirBuildPlaylistUrl(scope, entry?.id, opts.baseM3u || WORLD_DIR_DEFAULT_BASE);
  if (!url) { throw new Error("Invalid or blocked playlist target"); }
  const resp = await fetchFn(url, { mode: "cors", cache: "no-store" });
  if (!resp || !resp.ok) { throw new Error(`HTTP ${resp?.status || 0}`); }
  return resp.text();
}

function worldDirSliceIfCapped(list, cap) {
  const n = Number(cap);
  return Number.isFinite(n) && n > 0 ? list.slice(0, n) : list;
}

function worldDirCreateBatchFlusher(entry, scope, groupId, onLiveBatch) {
  let pending = [];
  let flushedFirst = false;
  let lastFlushAt = Date.now();
  const flush = () => {
    if (!pending.length || typeof onLiveBatch !== "function") { return; }
    const batch = pending;
    pending = [];
    lastFlushAt = Date.now();
    onLiveBatch(batch);
  };
  const push = (rawCh) => {
    pending.push(worldDirDecorateImported(rawCh, entry, scope, groupId));
    if (!flushedFirst || pending.length >= WORLD_DIR_FLUSH_EVERY || Date.now() - lastFlushAt >= WORLD_DIR_FLUSH_MS) {
      flushedFirst = true;
      flush();
    }
  };
  return { push, flush };
}

/**
 * Fetch, filter, and concurrently 3-hop probe ALL clean streams from one world directory entry,
 * streaming newly verified live channels incrementally via `opts.onLiveBatch` while running.
 */
export async function worldDirImportList(entry, scope, opts = {}) {
  const groupId = worldDirGroupId(scope, entry?.id);
  const probeBatch = opts.probeBatch || probeM3uBatch;
  const parsed = parseM3uPlaylist(await worldDirFetchPlaylistText(entry, scope, opts));
  const existing = opts.existingUrls instanceof Set ? opts.existingUrls : new Set();
  const fresh = worldDirSliceIfCapped(parsed.filter((ch) => ch?.hls_url && !existing.has(ch.hls_url)), opts.maxCandidates);
  if (!fresh.length) {
    return { live: [], dead: [], totalParsed: parsed.length, groupId, cancelled: false };
  }
  const flusher = worldDirCreateBatchFlusher(entry, scope, groupId, opts.onLiveBatch);
  const result = await probeBatch(fresh, {
    concurrency: opts.concurrency || WORLD_DIR_PROBE_CONCURRENCY,
    timeoutMs: opts.timeoutMs || WORLD_DIR_PROBE_TIMEOUT_MS,
    isCancelled: opts.isCancelled,
    onLiveFound: opts.onLiveBatch ? flusher.push : undefined,
    onProgress: opts.onProgress,
  });
  flusher.flush();
  const capped = worldDirSliceIfCapped(result.live || [], opts.maxLive);
  const live = capped.map((ch) => worldDirDecorateImported(ch, entry, scope, groupId));
  return { live, dead: result.dead || [], totalParsed: parsed.length, groupId, cancelled: Boolean(result.cancelled) };
}

/** Upgrade legacy saved custom channels (that had country without pack_id) into isolated World List groups. */
export function worldDirUpgradeLegacyChannel(ch) {
  if (!ch || !isAllowedCustomUrl(ch.hls_url)) { return null; }
  if (isDynamicWorldGroupId(ch.pack_id)) {
    if (ch.group_label) { registerDynamicGroupLabel(ch.pack_id, ch.group_label); }
    return ch;
  }
  if (!ch.pack_id && typeof ch.country === "string" && /^[A-Za-z]{2,3}$/.test(ch.country.trim())) {
    const code = ch.country.trim().toUpperCase();
    const gid = `wl:countries:${code.toLowerCase()}`;
    const label = ch.group_label || code;
    registerDynamicGroupLabel(gid, label);
    return { ...ch, pack_id: gid, group_label: label };
  }
  return ch;
}

/** Summarize imported dynamic World List groups currently saved in custom channels. */
export function worldDirSummarizeImportedGroups(customChannels) {
  const map = new Map();
  for (const ch of customChannels || []) {
    if (!isDynamicWorldGroupId(ch?.pack_id)) { continue; }
    const gid = ch.pack_id.trim().toLowerCase();
    if (ch.group_label) { registerDynamicGroupLabel(gid, ch.group_label); }
    const prev = map.get(gid) || { id: gid, name: getDynamicGroupLabel(gid), count: 0 };
    prev.count += 1;
    map.set(gid, prev);
  }
  return [...map.values()].sort((a, b) => a.name.localeCompare(b.name));
}

function worldDirNode(tag, opts = {}) {
  const node = document.createElement(tag);
  if (opts.cls) { node.className = opts.cls; }
  if (opts.text !== undefined) { node.textContent = opts.text; }
  if (opts.type) { node.type = opts.type; }
  return node;
}

function worldDirEnsureBgToast() {
  if (typeof document === "undefined" || !document.body) { return null; }
  let box = document.getElementById?.("world-bg-toast");
  if (!box) {
    box = worldDirNode("aside", { cls: "ktv-world-bg-toast" });
    box.id = "world-bg-toast";
    box.setAttribute("role", "status");
    box.setAttribute("aria-live", "polite");
    box.hidden = true;
    document.body.appendChild(box);
  }
  return box;
}

function worldDirRenderBgToast(lang, finalBanner = null) {
  const box = worldDirEnsureBgToast();
  if (!box) { return; }
  if (worldDirToastTimer) { clearTimeout(worldDirToastTimer); worldDirToastTimer = null; }
  const jobs = worldDirGetActiveJobs();
  if (!jobs.length) {
    if (!finalBanner) { box.hidden = true; box.replaceChildren(); return; }
    box.hidden = false;
    box.dataset.kind = finalBanner.kind || "ok";
    box.replaceChildren(worldDirNode("span", { cls: "ktv-world-bg-text", text: finalBanner.text }));
    worldDirToastTimer = setTimeout(() => { box.hidden = true; }, 4500);
    return;
  }
  const job = jobs[0];
  const pct = job.total > 0 ? Math.round((job.done / job.total) * 100) : 0;
  const extra = jobs.length > 1 ? ` (+${jobs.length - 1})` : "";
  const text = job.total > 0
    ? `${worldDirMsg(lang, "probing", job)}${extra}`
    : `${worldDirMsg(lang, "startedBg", { name: job.name })}${extra}`;
  const head = worldDirNode("div", { cls: "ktv-world-bg-head" });
  const stopBtn = worldDirNode("button", { cls: "action-btn", text: worldDirMsg(lang, "stopShort"), type: "button" });
  stopBtn.disabled = job.cancelled;
  stopBtn.addEventListener("click", () => { worldDirStopJob(job.groupId); worldDirRenderBgToast(lang); });
  head.append(worldDirNode("span", { cls: "ktv-world-bg-text", text }), stopBtn);
  const bar = document.createElement("progress");
  bar.className = "m3u-progress";
  bar.max = 100;
  bar.value = pct;
  box.hidden = false;
  box.dataset.kind = "info";
  box.replaceChildren(head, bar);
}

function worldDirSyncModalLiveUi(job, lang, statusText = "", statusKind = "info") {
  const ctx = worldDirActiveCtx;
  if (!ctx || !ctx.state.isOpen || ctx.state.activeTab !== "world") { return; }
  if (statusText) { ctx.setStatus(statusText, statusKind); }
  const root = ctx.opts.rootEl;
  const bar = root?.querySelector?.(".ktv-world-progress");
  if (bar && job) {
    bar.hidden = false;
    bar.value = job.total > 0 ? Math.round((job.done / job.total) * 100) : 0;
  }
  const rowBtn = root?.querySelector?.(`[data-world-group="${job?.groupId}"]`);
  if (rowBtn && job) {
    rowBtn.textContent = job.total > 0 ? `${worldDirMsg(lang, "stopBtn")} (${job.done}/${job.total})` : worldDirMsg(lang, "stopBtn");
    rowBtn.disabled = Boolean(job.cancelled);
  }
}

function worldDirNotifyFinished(groupId, lang, finalMsg, kind) {
  worldDirActiveJobs.delete(groupId);
  worldDirRenderBgToast(lang, { text: finalMsg, kind });
  if (worldDirActiveCtx?.state.isOpen && worldDirActiveCtx.state.activeTab === "world") {
    worldDirActiveCtx.setStatus(finalMsg, kind);
    worldDirActiveCtx.render("world");
  }
}

function worldDirFinishBackgroundJob(groupId, entry, ctx, res, streamedAny) {
  if (!streamedAny && res.live.length) { ctx.opts.onAddCustomChannels(res.live); }
  const curLang = ctx.opts.getLang();
  const empty = !res.totalParsed || (!res.live.length && !res.dead.length);
  const key = empty ? "noStreams" : (res.cancelled ? "stopped" : "imported");
  const kind = !empty && res.live.length ? "ok" : "error";
  const finalMsg = worldDirMsg(curLang, key, { name: entry.name, live: res.live.length, dead: res.dead.length });
  errLogRecord("world_probe_complete", finalMsg, {
    level: res.live.length ? "info" : "warn", channelId: groupId, channelName: entry.name,
    liveCount: res.live.length, deadCount: res.dead.length, skipBeacon: true,
  });
  worldDirNotifyFinished(groupId, curLang, finalMsg, kind);
  return res;
}

/** Launch a background World List probe & incremental import job (survives closing modal). */
export function worldDirStartBackgroundJob(entry, scope, ctx, opts = {}) {
  const groupId = worldDirGroupId(scope, entry?.id);
  if (!groupId) { return null; }
  if (worldDirActiveJobs.has(groupId)) { return worldDirActiveJobs.get(groupId); }
  const lang = ctx.opts.getLang();
  const job = { groupId, scope, entryId: entry.id, name: entry.name, done: 0, total: 0, live: 0, dead: 0, cancelled: false };
  worldDirActiveJobs.set(groupId, job);
  errLogRecord("world_probe_start", `Probing ${entry.name} (${scope})`, {
    level: "info", channelId: groupId, channelName: entry.name, skipBeacon: true,
  });
  worldDirSyncModalLiveUi(job, lang, worldDirMsg(lang, "startedBg", { name: entry.name }), "info");
  worldDirRenderBgToast(lang);

  const existingUrls = new Set(
    (ctx.opts.getCustomChannels() || []).filter((c) => c.pack_id === groupId).map((c) => c.hls_url)
  );
  let streamedAny = false;
  job.promise = worldDirImportList(entry, scope, {
    ...opts,
    baseM3u: opts.baseM3u || worldDirCachedIndex?.base_m3u,
    existingUrls,
    isCancelled: () => job.cancelled,
    onLiveBatch: (batch) => { streamedAny = true; ctx.opts.onAddCustomChannels(batch); },
    onProgress: (p) => {
      job.done = p.done; job.total = p.total; job.live = p.live; job.dead = p.dead;
      const curLang = ctx.opts.getLang();
      worldDirSyncModalLiveUi(job, curLang, worldDirMsg(curLang, "probing", job), "info");
      worldDirRenderBgToast(curLang);
    },
  }).then((res) => worldDirFinishBackgroundJob(groupId, entry, ctx, res, streamedAny))
    .catch((err) => {
      const curLang = ctx.opts.getLang();
      worldDirNotifyFinished(groupId, curLang, worldDirMsg(curLang, "failed", { name: entry.name, error: err?.message || "unknown" }), "error");
      return null;
    });
  return job;
}

function worldDirBuildScopeBar(dirState, index, lang, onScopeChange, onSortChange) {
  const bar = worldDirNode("div", { cls: "ktv-world-toolbar" });
  const scopes = worldDirNode("div", { cls: "ktv-world-scopes" });
  for (const scope of WORLD_DIR_SCOPES) {
    const count = Array.isArray(index?.[scope]) ? index[scope].length : 0;
    const text = count > 0 ? `${worldDirMsg(lang, scope)} (${count})` : worldDirMsg(lang, scope);
    const btn = worldDirNode("button", { cls: dirState.scope === scope ? "pill-btn compact-pill active" : "pill-btn compact-pill", text, type: "button" });
    btn.dataset.worldScope = scope;
    btn.addEventListener("click", () => onScopeChange(scope));
    scopes.appendChild(btn);
  }
  const nextSort = dirState.sortBy === "alpha" ? "count" : "alpha";
  const sortBtn = worldDirNode("button", { cls: "action-btn ktv-world-sort-btn", text: worldDirMsg(lang, dirState.sortBy === "alpha" ? "sortAlpha" : "sortPopular"), type: "button" });
  sortBtn.dataset.worldSort = dirState.sortBy;
  sortBtn.addEventListener("click", () => onSortChange(nextSort));
  bar.append(scopes, sortBtn);
  return bar;
}

function worldDirBuildImportedRow(grp, activeMain, homeSet, lang, ctx) {
  const isMain = grp.id === activeMain;
  const inAll = Boolean(homeSet?.has?.(grp.id));
  const row = worldDirNode("div", { cls: isMain ? "ktv-world-row is-main-pack" : "ktv-world-row" });
  row.appendChild(worldDirNode("strong", { cls: "ktv-world-name", text: `${grp.name} (${grp.count})` }));
  const actions = worldDirNode("div", { cls: "ktv-world-group-actions" });
  if (typeof ctx.opts.onToggleHomeRegion === "function") {
    const homeBtn = worldDirNode("button", { cls: inAll ? "ktv-main-btn is-main" : "ktv-main-btn", text: worldDirMsg(lang, inAll ? "inAllBadge" : "addToAllBtn"), type: "button" });
    homeBtn.addEventListener("click", () => { ctx.opts.onToggleHomeRegion(grp.id, !inAll); ctx.render("world"); });
    actions.appendChild(homeBtn);
  }
  if (typeof ctx.opts.onSetMainRegion === "function") {
    const mainBtn = worldDirNode("button", { cls: isMain ? "ktv-main-btn is-main" : "ktv-main-btn", text: worldDirMsg(lang, isMain ? "mainBadge" : "setMainBtn"), type: "button" });
    mainBtn.addEventListener("click", () => { ctx.opts.onSetMainRegion(grp.id); ctx.render("world"); });
    actions.appendChild(mainBtn);
  }
  const delBtn = worldDirNode("button", { cls: "action-btn", text: worldDirMsg(lang, "removeBtn"), type: "button" });
  delBtn.addEventListener("click", () => {
    worldDirStopJob(grp.id); ctx.opts.onRemoveCustomGroup?.(grp.id);
    ctx.setStatus(worldDirMsg(lang, "removedGroup", { name: grp.name }), "ok"); ctx.render("world");
  });
  actions.appendChild(delBtn);
  row.appendChild(actions);
  return row;
}

function worldDirBuildImportedSection(lang, ctx) {
  const groups = worldDirSummarizeImportedGroups(ctx.opts.getCustomChannels());
  if (!groups.length) { return null; }
  const activeMain = normalizeMainRegion(ctx.opts.getMainRegion ? ctx.opts.getMainRegion() : "kurdish");
  const homeSet = ctx.opts.getHomeRegions ? ctx.opts.getHomeRegions() : null;
  const wrap = worldDirNode("div", { cls: "ktv-world-imported" });
  wrap.appendChild(worldDirNode("div", { cls: "ktv-world-imported-title", text: worldDirMsg(lang, "importedHeading") }));
  for (const grp of groups) { wrap.appendChild(worldDirBuildImportedRow(grp, activeMain, homeSet, lang, ctx)); }
  return wrap;
}

function worldDirBuildEntryRow(entry, dirState, lang, ctx) {
  const gid = worldDirGroupId(dirState.scope, entry.id);
  const activeJob = worldDirActiveJobs.get(gid);
  const row = worldDirNode("div", { cls: "ktv-world-row" });
  const info = worldDirNode("div", { cls: "ktv-world-info" });
  const badge = worldDirNode("span", { cls: "ktv-world-code", text: entry.code || String(entry.id || "").toUpperCase().slice(0, 4) });
  badge.setAttribute("dir", "ltr");
  const hasHttps = entry.count > 0;
  const label = hasHttps ? `${entry.name} (${entry.count})` : `${entry.name} · ${worldDirMsg(lang, "zeroHttps")}`;
  info.append(badge, worldDirNode("strong", { cls: hasHttps ? "ktv-world-name" : "ktv-world-name ktv-world-zero", text: label }));

  const stopLabel = activeJob && activeJob.total > 0
    ? `${worldDirMsg(lang, "stopBtn")} (${activeJob.done}/${activeJob.total})`
    : worldDirMsg(lang, "stopBtn");
  const btn = worldDirNode("button", { cls: "action-btn", text: activeJob ? stopLabel : worldDirMsg(lang, "importBtn"), type: "button" });
  btn.dataset.worldEntry = entry.id;
  btn.dataset.worldGroup = gid;
  btn.disabled = Boolean(activeJob?.cancelled);
  btn.addEventListener("click", () => {
    if (worldDirActiveJobs.has(gid)) { worldDirStopJob(gid); btn.disabled = true; worldDirRenderBgToast(lang); return; }
    worldDirStartBackgroundJob(entry, dirState.scope, ctx, { baseM3u: dirState.index?.base_m3u });
  });
  row.append(info, btn);
  return row;
}

function worldDirRenderRows(listEl, dirState, ctx) {
  const lang = ctx.opts.getLang();
  const rows = worldDirFilterItems(dirState.index, dirState.scope, dirState.query, 300, dirState.sortBy);
  listEl.replaceChildren();
  if (!rows.length) {
    listEl.appendChild(worldDirNode("p", { cls: "ktv-muted", text: worldDirMsg(lang, "emptyMatches") }));
    return;
  }
  const frag = document.createDocumentFragment();
  for (const entry of rows) { frag.appendChild(worldDirBuildEntryRow(entry, dirState, lang, ctx)); }
  listEl.appendChild(frag);
}

/** Render the on-demand "World Lists" tab inside the + Add Channels modal. */
export function worldDirRenderTab(body, ctx) {
  worldDirActiveCtx = ctx;
  const lang = ctx.opts.getLang();
  if (!ctx.state.worldDir) {
    ctx.state.worldDir = { scope: "countries", sortBy: "alpha", query: "", index: worldDirCachedIndex, loading: false };
  }
  const dirState = ctx.state.worldDir;
  const wrap = worldDirNode("div", { cls: "ktv-form" });
  wrap.appendChild(worldDirNode("p", { cls: "ktv-muted", text: worldDirMsg(lang, "hint") }));

  const importedBox = worldDirBuildImportedSection(lang, ctx);
  if (importedBox) { wrap.appendChild(importedBox); }

  const searchIn = worldDirNode("input", { cls: "search-input ktv-modal-input", type: "search" });
  searchIn.value = dirState.query;
  searchIn.placeholder = worldDirMsg(lang, "searchPlaceholder");

  const activeJobs = worldDirGetActiveJobs();
  const progressBar = document.createElement("progress");
  progressBar.className = "m3u-progress ktv-world-progress";
  progressBar.max = 100;
  progressBar.value = activeJobs[0]?.total > 0 ? Math.round((activeJobs[0].done / activeJobs[0].total) * 100) : 0;
  progressBar.hidden = activeJobs.length === 0;

  const listEl = worldDirNode("div", { cls: "ktv-world-list" });
  const redraw = () => worldDirRenderRows(listEl, dirState, ctx);
  const scopeBar = worldDirBuildScopeBar(dirState, dirState.index, lang, (nextScope) => {
    dirState.scope = nextScope; ctx.render("world");
  }, (nextSort) => {
    dirState.sortBy = nextSort; ctx.render("world");
  });
  searchIn.addEventListener("input", () => { dirState.query = searchIn.value; redraw(); });

  wrap.append(scopeBar, searchIn, progressBar, listEl);
  body.appendChild(wrap);

  if (dirState.index && !worldDirCachedFromFallback) { redraw(); return; }
  listEl.appendChild(worldDirNode("p", { cls: "ktv-muted", text: worldDirMsg(lang, "loadingIndex") }));
  if (dirState.loading) { return; }
  dirState.loading = true;
  worldDirLoadIndex().then((idx) => {
    dirState.index = idx; dirState.loading = false;
    if (ctx.state.isOpen && ctx.state.activeTab === "world") { ctx.render("world"); }
  }).catch(() => {
    dirState.loading = false;
    listEl.replaceChildren(worldDirNode("p", { cls: "ktv-muted", text: worldDirMsg(lang, "indexFailed") }));
  });
}
