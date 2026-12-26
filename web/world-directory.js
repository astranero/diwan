/**
 * On-demand Global World Lists directory ("World Lists" tab in + Add Channels).
 * Browses 179 countries, 42 regions, 29 safe categories, and 80 languages from
 * compact data/world-index.json, fetches CORS-enabled iptv-org .m3u playlists on
 * demand, strips #EXTVLCOPT: header-locked & blocklisted streams, and probes live
 * from the viewer's own IP (unlocking local geo-fenced broadcasters with zero bloat).
 *
 * Unique top-level prefix (`worldDir*` / `WORLD_DIR_*`) for single-IIFE Tizen 5.0 bundling.
 * Strictly ES2018-safe and DOM-only (zero innerHTML).
 */

import { isAllowedCustomUrl, parseM3uPlaylist, probeM3uBatch } from "./stream-probe.js";

export const WORLD_DIR_SCOPES = ["countries", "regions", "categories", "languages"];
export const WORLD_DIR_DEFAULT_BASE = "https://iptv-org.github.io/iptv";
export const WORLD_DIR_MAX_CANDIDATES = 60;
export const WORLD_DIR_MAX_LIVE = 40;

const WORLD_DIR_SLUG_RE = /^[a-z0-9][a-z0-9_-]{0,39}$/i;
const WORLD_DIR_BLOCKED_COUNTRIES = new Set(["ir"]);
const WORLD_DIR_BLOCKED_CATEGORIES = new Set(["xxx"]);
const WORLD_DIR_COPY = {
  en: {
    countries: "Countries", regions: "Regions", categories: "Categories", languages: "Languages",
    searchPlaceholder: "Search 179 countries, regions, categories, languages...",
    hint: "Fetches official iptv-org playlists on demand & probes live from your own network (up to 40 live channels per click).",
    importBtn: "Probe & Import", loadingIndex: "Loading world directory...",
    indexFailed: "Could not load world directory.", emptyMatches: "No matching world lists found.",
    fetching: "Fetching {name} playlist...", noStreams: "No browser-playable HTTPS streams found in {name}.",
    probing: "Probing {name}: {done}/{total} · LIVE: {live} · dead: {dead}",
    imported: "Imported {live} LIVE channels from {name} ({dead} offline skipped).",
    failed: "Import failed for {name}: {error}",
  },
  kmr: {
    countries: "Welat", regions: "Herêm", categories: "Kategorî", languages: "Ziman",
    searchPlaceholder: "Li 179 welat, herêm, kategorî û zimanan bigere...",
    hint: "Lîsteyên iptv-org li gorî daxwazê tîne û ji tora te zindî diceribîne (heta 40 qenalên zindî).",
    importBtn: "Biceribîne & Têxe", loadingIndex: "Lîsteya cîhanî tê barkirin...",
    indexFailed: "Lîsteya cîhanî nehat barkirin.", emptyMatches: "Tu lîste nehat dîtin.",
    fetching: "Lîsteya {name} tê daxistin...", noStreams: "Di {name} de tu weşana HTTPS ya gerokê nehat dîtin.",
    probing: "{name} tê kontrolkirin: {done}/{total} · ZINDÎ: {live} · mirî: {dead}",
    imported: "{live} qenalên ZINDÎ ji {name} hatin têxistin ({dead} mirî hatin derbaskirin).",
    failed: "Têxistina {name} têk çû: {error}",
  },
  ckb: {
    countries: "وڵاتەکان", regions: "هەرێمەکان", categories: "پۆلەکان", languages: "زمانەکان",
    searchPlaceholder: "گەڕان لە ١٧٩ وڵات، هەرێم، پۆل و زماندا...",
    hint: "لیستەکانی iptv-org بەپێی داواکاری دەهێنێت و لە هێڵی خۆتەوە پەخشە زیندووەکان دەپشکنێت (تا ٤٠ کەناڵی زیندوو).",
    importBtn: "پشکنین و هاوردەکردن", loadingIndex: "بارکردنی پێڕستی جیهان...",
    indexFailed: "پێڕستی جیهان بارنەکرا.", emptyMatches: "هیچ لیستێک نەدۆزرایەوە.",
    fetching: "داگرتنی لیستی {name}...", noStreams: "هیچ پەخشێکی HTTPSی گونجاو لە {name} نەدۆزرایەوە.",
    probing: "پشکنینی {name}: {done}/{total} · زیندوو: {live} · مردوو: {dead}",
    imported: "{live} کەناڵی زیندوو لە {name} هاوردەکرا ({dead} مردوو تێپەڕێنرا).",
    failed: "هاوردەکردنی {name} سەرکەوتوو نەبوو: {error}",
  },
};

let worldDirCachedIndex = null;

function worldDirMsg(lang, key, vars = null) {
  const table = WORLD_DIR_COPY[lang] || WORLD_DIR_COPY.en;
  const raw = table[key] || WORLD_DIR_COPY.en[key] || key;
  if (!vars) { return raw; }
  return raw.replace(/\{(\w+)\}/g, (_m, k) => (vars[k] !== undefined && vars[k] !== null ? String(vars[k]) : ""));
}

/** Build a validated CORS-enabled iptv-org .m3u URL for a world directory entry. */
export function worldDirBuildPlaylistUrl(scope, slug, baseM3u = WORLD_DIR_DEFAULT_BASE) {
  const cleanScope = String(scope || "").trim().toLowerCase();
  const cleanSlug = String(slug || "").trim().toLowerCase();
  if (!WORLD_DIR_SCOPES.includes(cleanScope) || !WORLD_DIR_SLUG_RE.test(cleanSlug)) {
    return "";
  }
  if (cleanScope === "countries" && WORLD_DIR_BLOCKED_COUNTRIES.has(cleanSlug)) {
    return "";
  }
  if (cleanScope === "categories" && WORLD_DIR_BLOCKED_CATEGORIES.has(cleanSlug)) {
    return "";
  }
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

/** Filter world directory items for `scope` by free-text `query`. */
export function worldDirFilterItems(index, scope, query = "", limit = 120) {
  const safeScope = WORLD_DIR_SCOPES.includes(scope) ? scope : "countries";
  const items = Array.isArray(index?.[safeScope]) ? index[safeScope] : [];
  const q = String(query || "").trim().toLowerCase();
  if (!q) {
    return items.slice(0, limit);
  }
  const matched = items.filter((item) => (
    String(item.name || "").toLowerCase().includes(q)
    || String(item.id || "").toLowerCase().includes(q)
    || String(item.code || "").toLowerCase().includes(q)
  ));
  return matched.slice(0, limit);
}

/** Load compact world-index.json (with live iptv-org countries fallback). */
export async function worldDirLoadIndex(fetchFn = globalThis.fetch) {
  if (worldDirCachedIndex) {
    return worldDirCachedIndex;
  }
  try {
    const resp = await fetchFn("./data/world-index.json", { cache: "no-cache" });
    if (resp && resp.ok) {
      worldDirCachedIndex = worldDirSanitizeIndex(await resp.json());
      return worldDirCachedIndex;
    }
  } catch { /* fallback below */ }
  const fallback = await fetchFn("https://iptv-org.github.io/api/countries.json", { mode: "cors" });
  if (!fallback || !fallback.ok) {
    throw new Error(`HTTP ${fallback?.status || 0}`);
  }
  const rows = await fallback.json();
  const countries = (Array.isArray(rows) ? rows : [])
    .filter((c) => c && c.code && c.name)
    .map((c) => ({ id: String(c.code).toLowerCase(), code: String(c.code).toUpperCase(), name: String(c.name), count: 0 }));
  worldDirCachedIndex = worldDirSanitizeIndex({ base_m3u: WORLD_DIR_DEFAULT_BASE, countries });
  return worldDirCachedIndex;
}

/** Reset cached index (used in unit tests). */
export function worldDirResetCache() {
  worldDirCachedIndex = null;
}

function worldDirDecorateImported(ch, entry, scope) {
  const category = scope === "categories"
    ? String(entry.id || "world").toLowerCase()
    : (ch.category || "world");
  const country = scope === "countries"
    ? String(entry.code || entry.id || "").toUpperCase()
    : (ch.country || "");
  return { ...ch, category, country };
}

async function worldDirFetchPlaylistText(entry, scope, opts) {
  const fetchFn = opts.fetchFn || globalThis.fetch;
  const url = worldDirBuildPlaylistUrl(scope, entry?.id, opts.baseM3u || WORLD_DIR_DEFAULT_BASE);
  if (!url) {
    throw new Error("Invalid or blocked playlist target");
  }
  const resp = await fetchFn(url, { mode: "cors", cache: "no-store" });
  if (!resp || !resp.ok) {
    throw new Error(`HTTP ${resp?.status || 0}`);
  }
  return resp.text();
}

/** Fetch, filter, 3-hop probe, and cap live channels from one world directory entry. */
export async function worldDirImportList(entry, scope, opts = {}) {
  const probeBatch = opts.probeBatch || probeM3uBatch;
  const maxCandidates = Number(opts.maxCandidates || WORLD_DIR_MAX_CANDIDATES);
  const maxLive = Number(opts.maxLive || WORLD_DIR_MAX_LIVE);
  const parsed = parseM3uPlaylist(await worldDirFetchPlaylistText(entry, scope, opts));
  const existing = opts.existingUrls instanceof Set ? opts.existingUrls : new Set();
  const fresh = parsed.filter((ch) => ch?.hls_url && !existing.has(ch.hls_url)).slice(0, maxCandidates);
  if (!fresh.length) {
    return { live: [], dead: [], totalParsed: parsed.length };
  }
  const result = await probeBatch(fresh, { concurrency: 6, onProgress: opts.onProgress });
  const live = (result.live || []).slice(0, maxLive).map((ch) => worldDirDecorateImported(ch, entry, scope));
  return { live, dead: result.dead || [], totalParsed: parsed.length };
}

function worldDirNode(tag, opts = {}) {
  const node = document.createElement(tag);
  if (opts.cls) { node.className = opts.cls; }
  if (opts.text !== undefined) { node.textContent = opts.text; }
  if (opts.type) { node.type = opts.type; }
  return node;
}

function worldDirBuildScopeBar(dirState, index, lang, onScopeChange) {
  const bar = worldDirNode("div", { cls: "ktv-world-scopes" });
  for (const scope of WORLD_DIR_SCOPES) {
    const count = Array.isArray(index?.[scope]) ? index[scope].length : 0;
    const text = count > 0 ? `${worldDirMsg(lang, scope)} (${count})` : worldDirMsg(lang, scope);
    const cls = dirState.scope === scope ? "pill-btn compact-pill active" : "pill-btn compact-pill";
    const btn = worldDirNode("button", { cls, text, type: "button" });
    btn.dataset.worldScope = scope;
    btn.addEventListener("click", () => onScopeChange(scope));
    bar.appendChild(btn);
  }
  return bar;
}

async function worldDirHandleImportClick(entry, dirState, progressBar, btn, ctx) {
  const lang = ctx.opts.getLang();
  btn.disabled = true;
  progressBar.value = 0;
  progressBar.hidden = false;
  ctx.setStatus(worldDirMsg(lang, "fetching", { name: entry.name }), "info");
  try {
    const existingUrls = new Set((ctx.opts.getCustomChannels() || []).map((c) => c.hls_url));
    const res = await worldDirImportList(entry, dirState.scope, {
      baseM3u: dirState.index?.base_m3u,
      existingUrls,
      onProgress: (p) => {
        progressBar.value = p.total > 0 ? Math.round((p.done / p.total) * 100) : 0;
        ctx.setStatus(worldDirMsg(lang, "probing", { ...p, name: entry.name }), "info");
      },
    });
    if (!res.totalParsed || (!res.live.length && !res.dead.length)) {
      progressBar.hidden = true;
      ctx.setStatus(worldDirMsg(lang, "noStreams", { name: entry.name }), "error");
      return;
    }
    if (res.live.length) {
      ctx.opts.onAddCustomChannels(res.live);
    }
    progressBar.value = 100;
    ctx.setStatus(
      worldDirMsg(lang, "imported", { name: entry.name, live: res.live.length, dead: res.dead.length }),
      res.live.length ? "ok" : "error"
    );
  } catch (err) {
    progressBar.hidden = true;
    ctx.setStatus(worldDirMsg(lang, "failed", { name: entry.name, error: err?.message || "unknown" }), "error");
  } finally {
    btn.disabled = false;
  }
}

function worldDirRenderRows(listEl, dirState, progressBar, ctx) {
  const lang = ctx.opts.getLang();
  const rows = worldDirFilterItems(dirState.index, dirState.scope, dirState.query);
  listEl.replaceChildren();
  if (!rows.length) {
    listEl.appendChild(worldDirNode("p", { cls: "ktv-muted", text: worldDirMsg(lang, "emptyMatches") }));
    return;
  }
  const frag = document.createDocumentFragment();
  for (const entry of rows) {
    const row = worldDirNode("div", { cls: "ktv-world-row" });
    const info = worldDirNode("div", { cls: "ktv-world-info" });
    const codeText = entry.code || String(entry.id || "").toUpperCase().slice(0, 4);
    const badge = worldDirNode("span", { cls: "ktv-world-code", text: codeText });
    badge.setAttribute("dir", "ltr");
    const titleText = entry.count > 0 ? `${entry.name} (${entry.count})` : entry.name;
    info.append(badge, worldDirNode("strong", { cls: "ktv-world-name", text: titleText }));
    const btn = worldDirNode("button", { cls: "action-btn", text: worldDirMsg(lang, "importBtn"), type: "button" });
    btn.dataset.worldEntry = entry.id;
    btn.addEventListener("click", () => worldDirHandleImportClick(entry, dirState, progressBar, btn, ctx));
    row.append(info, btn);
    frag.appendChild(row);
  }
  listEl.appendChild(frag);
}

/** Render the on-demand "World Lists" tab inside the + Add Channels modal. */
export function worldDirRenderTab(body, ctx) {
  const lang = ctx.opts.getLang();
  if (!ctx.state.worldDir) {
    ctx.state.worldDir = { scope: "countries", query: "", index: worldDirCachedIndex, loading: false };
  }
  const dirState = ctx.state.worldDir;
  const wrap = worldDirNode("div", { cls: "ktv-form" });
  wrap.appendChild(worldDirNode("p", { cls: "ktv-muted", text: worldDirMsg(lang, "hint") }));

  const searchIn = worldDirNode("input", { cls: "search-input", type: "search" });
  searchIn.value = dirState.query;
  searchIn.placeholder = worldDirMsg(lang, "searchPlaceholder");

  const progressBar = document.createElement("progress");
  progressBar.className = "m3u-progress";
  progressBar.max = 100;
  progressBar.value = 0;
  progressBar.hidden = true;

  const listEl = worldDirNode("div", { cls: "ktv-world-list" });
  const redraw = () => worldDirRenderRows(listEl, dirState, progressBar, ctx);
  const scopeBar = worldDirBuildScopeBar(dirState, dirState.index, lang, (nextScope) => {
    dirState.scope = nextScope;
    ctx.render("world");
  });
  searchIn.addEventListener("input", () => {
    dirState.query = searchIn.value;
    redraw();
  });

  wrap.append(scopeBar, searchIn, progressBar, listEl);
  body.appendChild(wrap);

  if (dirState.index) {
    redraw();
    return;
  }
  listEl.appendChild(worldDirNode("p", { cls: "ktv-muted", text: worldDirMsg(lang, "loadingIndex") }));
  if (dirState.loading) { return; }
  dirState.loading = true;
  worldDirLoadIndex().then((idx) => {
    dirState.index = idx;
    dirState.loading = false;
    if (ctx.state.isOpen && ctx.state.activeTab === "world") {
      ctx.render("world");
    }
  }).catch(() => {
    dirState.loading = false;
    listEl.replaceChildren(worldDirNode("p", { cls: "ktv-muted", text: worldDirMsg(lang, "indexFailed") }));
  });
}
