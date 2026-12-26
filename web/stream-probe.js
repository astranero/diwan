/**
 * Browser-safe HLS 3-hop prober, M3U/M3U8 parser, blocklist guard, and JSON backup helpers.
 *
 * Uses plain CORS-safe `GET` requests with `AbortController` (never sends custom
 * `Range` headers that trigger CORS preflight failures on live CDNs).
 */

import { isValidRegionId, normalizeHomeRegions } from "./regions.js";

const BLOCKED_HOST_SUFFIXES = [".ir", "telewebion.ir", "ava002.xyz", "andam.uk", "antik.sk"];
const BLOCKED_URL_TOKENS = ["ncdn.telewebion.ir", "irib", "ava002.xyz", "andam.uk", "antik.sk"];
const BAD_SEGMENT_EXTS = [".css", ".html", ".htm", ".txt"];
const BAD_CONTENT_TYPES = new Set([
  "text/html",
  "text/css",
  "application/json",
  "text/plain",
  "application/xml",
  "text/xml",
]);
const HTML_PREFIX_RE = /^(<!doctype|<html|<\?xml)/i;
const EXTINF_ATTR_RE = /([a-zA-Z0-9_-]+)="([^"]*)"/g;
const HLS_ATTR_RE = /([A-Z0-9-]+)=("([^"]*)"|([^,]*))/g;

/**
 * Validate that a custom stream URL is HTTPS and not on the IRIB/broken-relay blocklist.
 *
 * @param {string} rawUrl
 * @returns {boolean}
 */
export function isAllowedCustomUrl(rawUrl) {
  if (typeof rawUrl !== "string") {
    return false;
  }
  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return false;
  }
  if (parsed.protocol !== "https:" || !parsed.hostname) {
    return false;
  }
  const host = parsed.hostname.toLowerCase();
  for (const suffix of BLOCKED_HOST_SUFFIXES) {
    const clean = suffix.replace(/^\./, "");
    if (host === clean || host.endsWith(`.${clean}`)) {
      return false;
    }
  }
  const lowered = parsed.href.toLowerCase();
  return !BLOCKED_URL_TOKENS.some((tok) => lowered.includes(tok));
}

function parseHlsAttributes(raw) {
  const attrs = {};
  for (const match of raw.matchAll(HLS_ATTR_RE)) {
    attrs[match[1]] = (match[3] !== undefined ? match[3] : match[4] || "").trim();
  }
  return attrs;
}

function isHevcOnly(codecsRaw) {
  const tokens = String(codecsRaw || "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  const hasHevc = tokens.some((c) => c.startsWith("hvc1") || c.startsWith("hev1"));
  const hasAvc = tokens.some((c) => c.startsWith("avc1"));
  return hasHevc && !hasAvc;
}

function safeResolveUrl(raw, baseUrl) {
  try {
    return new URL(raw, baseUrl).href;
  } catch {
    return null;
  }
}

function parseMasterVariants(text, baseUrl) {
  const variants = [];
  let pending = null;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) {
      continue;
    }
    if (line.startsWith("#EXT-X-STREAM-INF:")) {
      pending = parseHlsAttributes(line.slice("#EXT-X-STREAM-INF:".length));
    } else if (!line.startsWith("#") && pending) {
      const resolved = safeResolveUrl(line, baseUrl);
      if (resolved) {
        const bw = Number.parseInt(pending.BANDWIDTH || "0", 10) || 0;
        variants.push({
          bandwidth: bw,
          url: resolved,
          hevcOnly: isHevcOnly(pending.CODECS || ""),
          audioGroup: pending.AUDIO || "",
        });
      }
      pending = null;
    }
  }
  return variants;
}

function parseAudioRenditionLine(line, baseUrl) {
  if (!line.startsWith("#EXT-X-MEDIA:")) {
    return null;
  }
  const attrs = parseHlsAttributes(line.slice("#EXT-X-MEDIA:".length));
  if ((attrs.TYPE || "").toUpperCase() !== "AUDIO" || !attrs.URI) {
    return null;
  }
  const url = safeResolveUrl(attrs.URI, baseUrl);
  if (!url) {
    return null;
  }
  return {
    group: attrs["GROUP-ID"] || "",
    isDefault: (attrs.DEFAULT || "").toUpperCase() === "YES",
    url,
  };
}

function parseAudioUri(text, baseUrl, audioGroup) {
  const renditions = text
    .split(/\r?\n/)
    .map((line) => parseAudioRenditionLine(line.trim(), baseUrl))
    .filter(Boolean);
  const scoped = audioGroup ? renditions.filter((r) => r.group === audioGroup) : [];
  const pool = scoped.length ? scoped : renditions;
  const pick = pool.find((r) => r.isDefault) || pool[0];
  return pick ? pick.url : null;
}

function parseSegments(text, baseUrl) {
  const segs = [];
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line && !line.startsWith("#")) {
      const resolved = safeResolveUrl(line, baseUrl);
      if (resolved) {
        segs.push(resolved);
      }
    }
  }
  return segs;
}

async function fetchTextWithTimeout(url, fetchFn, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetchFn(url, {
      method: "GET",
      mode: "cors",
      cache: "no-store",
      referrerPolicy: "no-referrer",
      signal: controller.signal,
    });
    const finalUrl = resp.url || url;
    if (!isAllowedCustomUrl(finalUrl)) {
      return { ok: false, status: "redirect_blocked", text: "", finalUrl };
    }
    if (!resp.ok) {
      return { ok: false, status: `http_${resp.status}`, text: "", finalUrl };
    }
    const text = await resp.text();
    if (!text.includes("#EXTM3U")) {
      return { ok: false, status: "not_extm3u", text: "", finalUrl };
    }
    return { ok: true, status: "ok", text, finalUrl };
  } catch (err) {
    return { ok: false, status: err?.name === "AbortError" ? "timeout" : "network_or_cors_error", text: "", finalUrl: url };
  } finally {
    clearTimeout(timer);
  }
}

async function readFirstBytes(resp, controller) {
  if (resp.body && typeof resp.body.getReader === "function") {
    const reader = resp.body.getReader();
    try {
      const { value } = await reader.read();
      controller.abort();
      return value ? new Uint8Array(value) : new Uint8Array(0);
    } finally {
      reader.cancel?.().catch?.(() => {});
    }
  }
  const buf = await resp.arrayBuffer();
  return new Uint8Array(buf);
}

async function probeSegmentStreaming(segUrl, fetchFn, timeoutMs) {
  if (!isAllowedCustomUrl(segUrl)) {
    return { ok: false, status: "segment_blocked" };
  }
  const lowerPath = new URL(segUrl).pathname.toLowerCase();
  if (BAD_SEGMENT_EXTS.some((ext) => lowerPath.endsWith(ext))) {
    return { ok: false, status: "bad_segment_ext" };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetchFn(segUrl, {
      method: "GET",
      mode: "cors",
      cache: "no-store",
      referrerPolicy: "no-referrer",
      signal: controller.signal,
    });
    if (!isAllowedCustomUrl(resp.url || segUrl)) {
      return { ok: false, status: "segment_redirect_blocked" };
    }
    if (!resp.ok) {
      return { ok: false, status: `segment_http_${resp.status}` };
    }
    const ctype = (resp.headers?.get?.("content-type") || "").split(";")[0].trim().toLowerCase();
    if (BAD_CONTENT_TYPES.has(ctype)) {
      return { ok: false, status: `segment_bad_ctype_${ctype}` };
    }
    const bytes = await readFirstBytes(resp, controller);
    if (!bytes.length) {
      return { ok: false, status: "segment_empty" };
    }
    const head = new TextDecoder().decode(bytes.slice(0, 24)).trim();
    if (HTML_PREFIX_RE.test(head)) {
      return { ok: false, status: "segment_html_payload" };
    }
    return { ok: true, status: "ok" };
  } catch (err) {
    return { ok: false, status: err?.name === "AbortError" ? "segment_timeout" : "segment_cors_or_network_error" };
  } finally {
    clearTimeout(timer);
  }
}

async function probePlaylistLeaf(playlistText, baseUrl, fetchFn, timeoutMs) {
  const segs = parseSegments(playlistText, baseUrl);
  if (!segs.length) {
    return { ok: false, status: "no_segments" };
  }
  return probeSegmentStreaming(segs[segs.length - 1], fetchFn, timeoutMs);
}

function chooseBrowserVariant(variants) {
  const h264 = variants.filter((v) => !v.hevcOnly);
  if (!h264.length) {
    return null;
  }
  const underCap = h264.filter((v) => v.bandwidth <= 6000000);
  const pool = underCap.length ? underCap : h264;
  return pool.reduce((best, cur) => (cur.bandwidth > best.bandwidth ? cur : best), pool[0]);
}

/**
 * Run a CORS-safe 3-hop browser HLS probe (no custom Range header).
 *
 * @param {string} url
 * @param {{ fetchFn?: typeof fetch, timeoutMs?: number }} [options]
 * @returns {Promise<{ ok: boolean, status: string, variantCount: number, finalUrl: string }>}
 */
export async function probeHlsInBrowser(url, options = {}) {
  const fetchFn = options.fetchFn || globalThis.fetch;
  const timeoutMs = options.timeoutMs || 8000;
  if (!isAllowedCustomUrl(url)) {
    return { ok: false, status: "disallowed_or_blocked_url", variantCount: 0, finalUrl: "" };
  }

  const root = await fetchTextWithTimeout(url.trim(), fetchFn, timeoutMs);
  if (!root.ok) {
    return { ok: false, status: `hop1_${root.status}`, variantCount: 0, finalUrl: root.finalUrl };
  }

  const variants = parseMasterVariants(root.text, root.finalUrl);
  if (!variants.length) {
    const segRes = await probePlaylistLeaf(root.text, root.finalUrl, fetchFn, timeoutMs);
    return { ok: segRes.ok, status: segRes.status, variantCount: 1, finalUrl: root.finalUrl };
  }

  const chosen = chooseBrowserVariant(variants);
  if (!chosen) {
    return { ok: false, status: "hevc_only_unsupported", variantCount: variants.length, finalUrl: root.finalUrl };
  }
  const child = await fetchTextWithTimeout(chosen.url, fetchFn, timeoutMs);
  if (!child.ok) {
    return { ok: false, status: `hop2_${child.status}`, variantCount: variants.length, finalUrl: root.finalUrl };
  }
  const segRes = await probePlaylistLeaf(child.text, child.finalUrl, fetchFn, timeoutMs);
  if (!segRes.ok) {
    return { ok: false, status: segRes.status, variantCount: variants.length, finalUrl: root.finalUrl };
  }

  const audioUri = parseAudioUri(root.text, root.finalUrl, chosen.audioGroup);
  if (audioUri) {
    const audioPl = await fetchTextWithTimeout(audioUri, fetchFn, timeoutMs);
    if (!audioPl.ok) {
      return { ok: false, status: `audio_${audioPl.status}`, variantCount: variants.length, finalUrl: root.finalUrl };
    }
    const audioSeg = await probePlaylistLeaf(audioPl.text, audioPl.finalUrl, fetchFn, timeoutMs);
    if (!audioSeg.ok) {
      return { ok: false, status: `audio_${audioSeg.status}`, variantCount: variants.length, finalUrl: root.finalUrl };
    }
  }
  return { ok: true, status: "ok", variantCount: variants.length, finalUrl: root.finalUrl };
}

function parseExtInfMeta(line) {
  const attrs = {};
  for (const m of line.matchAll(EXTINF_ATTR_RE)) {
    attrs[m[1]] = m[2];
  }
  const commaIdx = line.lastIndexOf(",");
  attrs._display = commaIdx >= 0 ? line.slice(commaIdx + 1).trim() : "";
  return attrs;
}

function buildM3uChannel(urlLine, meta, index) {
  if (!isAllowedCustomUrl(urlLine)) {
    return null;
  }
  const name = (meta._display || meta["tvg-name"] || `Channel ${index}`).trim();
  const rawCat = (meta["group-title"] || "general").split(";")[0].trim().toLowerCase();
  const logo = meta["tvg-logo"] || "";
  return normalizeCustomChannel({
    id: meta["tvg-id"] || "",
    name,
    url: urlLine,
    category: rawCat || "general",
    logo: logo.startsWith("https://") ? logo : "",
  });
}

const HEADER_LOCK_OPT_RE = /^#EXTVLCOPT:\s*http-(?:referrer|user-agent)\s*=/i;

/**
 * Parse an M3U/M3U8 playlist string into candidate custom channels (filtering blocklisted
 * and header-locked #EXTVLCOPT entries that browsers cannot play via CORS).
 *
 * @param {string} m3uText
 * @returns {Array<Record<string, any>>}
 */
export function parseM3uPlaylist(m3uText) {
  if (typeof m3uText !== "string" || !m3uText.trim()) {
    return [];
  }
  const results = [];
  let pending = {};
  let headerLocked = false;
  for (const rawLine of m3uText.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) {
      continue;
    }
    if (line.startsWith("#EXTINF:")) {
      pending = parseExtInfMeta(line);
      headerLocked = false;
      continue;
    }
    if (HEADER_LOCK_OPT_RE.test(line)) {
      headerLocked = true;
      continue;
    }
    if (line.startsWith("#")) {
      continue;
    }
    const built = headerLocked ? null : buildM3uChannel(line, pending, results.length + 1);
    pending = {};
    headerLocked = false;
    if (built) {
      results.push(built);
    }
  }
  return results;
}

/**
 * Normalize a verified custom channel record for safe storage and rendering.
 *
 * @param {{ id?: string, name: string, url: string, category?: string, dialect?: string, logo?: string }} input
 * @returns {Record<string, any>}
 */
function attachCustomGroupMeta(out, input) {
  if (typeof input.pack_id === "string" && input.pack_id.trim()) {
    out.pack_id = input.pack_id.trim().toLowerCase();
  }
  if (typeof input.group_label === "string" && input.group_label.trim()) {
    out.group_label = input.group_label.trim().slice(0, 64);
  }
  return out;
}

export function normalizeCustomChannel(input) {
  const cleanName = String(input.name || "Custom Channel").trim().slice(0, 80) || "Custom Channel";
  const slug = cleanName.replace(/[^A-Za-z0-9]+/g, "").slice(0, 28) || "Custom";
  const safeId = String(input.id || "").trim() || `custom.${slug}.${Math.abs(hashText(input.url)).toString(36)}`;
  const country = typeof input.country === "string" ? input.country.trim().toUpperCase().slice(0, 4) : "";
  const logo = typeof input.logo === "string" && input.logo.startsWith("https://") ? input.logo : "";
  return attachCustomGroupMeta({
    id: safeId,
    name_ckb: cleanName,
    name_kmr: cleanName,
    name_en: cleanName,
    dialect: String(input.dialect || "multi"),
    category: String(input.category || "general").toLowerCase(),
    country,
    logo,
    hls_url: String(input.url).trim(),
    backup_hls: [],
    browser_ok: true,
    native_ok: true,
    cors_ok: true,
    tizen_cors_ok: true,
    probe_status: "ok",
    youtube: null,
    custom: true,
  }, input);
}

function hashText(text) {
  let hash = 0;
  for (let i = 0; i < text.length; i += 1) {
    hash = (hash * 31 + text.charCodeAt(i)) | 0;
  }
  return hash;
}

/**
 * Concurrently probe M3U candidates and return ONLY live verified entries plus stats.
 *
 * @param {Array<Record<string, any>>} candidates
 * @param {{ concurrency?: number, fetchFn?: typeof fetch, timeoutMs?: number, onProgress?: (p: { done: number, total: number, live: number, dead: number }) => void }} [options]
 * @returns {Promise<{ live: Array<Record<string, any>>, dead: Array<{ channel: Record<string, any>, status: string }> }>}
 */
export async function probeM3uBatch(candidates, options = {}) {
  const concurrency = Math.max(1, Math.min(options.concurrency || 6, 16));
  const live = [];
  const dead = [];
  let cursor = 0;
  let done = 0;

  async function worker() {
    while (cursor < candidates.length) {
      if (options.isCancelled?.()) { break; }
      const idx = cursor;
      cursor += 1;
      const cand = candidates[idx];
      const res = await probeHlsInBrowser(cand.hls_url, options);
      if (res.ok) {
        const liveItem = { ...cand, hls_url: res.finalUrl || cand.hls_url, variant_count: res.variantCount };
        live.push(liveItem);
        options.onLiveFound?.(liveItem);
      } else {
        dead.push({ channel: cand, status: res.status });
      }
      done += 1;
      options.onProgress?.({ done, total: candidates.length, live: live.length, dead: dead.length });
    }
  }

  const workers = Array.from({ length: Math.min(concurrency, candidates.length) }, () => worker());
  await Promise.all(workers);
  return { live, dead, cancelled: Boolean(options.isCancelled?.()) };
}

function asArrayOrEmpty(val) {
  return Array.isArray(val) ? val : [];
}

function asStringOrEmpty(val) {
  return typeof val === "string" ? val : "";
}

/**
 * Serialize user settings (packs, custom channels, remote sync, favorites & TV prefs) as JSON.
 */
export function exportCustomBackup(data) {
  return JSON.stringify(
    {
      schema_version: 2,
      enabled_packs: asArrayOrEmpty(data.enabledPacks),
      custom_channels: asArrayOrEmpty(data.customChannels),
      remote_sync_url: asStringOrEmpty(data.remoteSyncUrl),
      favorites: asArrayOrEmpty(data.favorites),
      lang: asStringOrEmpty(data.lang),
      tv_mode: parseBoolOrNull(data.tvMode),
      autoplay_tv: parseBoolOrNull(data.autoPlayTv),
      pin_favorites: parseBoolOrNull(data.pinFavorites),
      main_region: asStringOrEmpty(data.mainRegion),
      home_regions: Array.isArray(data.homeRegions) ? normalizeHomeRegions(data.homeRegions) : null,
      multiview_slots: asArrayOrEmpty(data.multiviewSlots),
      view_counts: data.viewCounts && typeof data.viewCounts === "object" ? data.viewCounts : {},
    },
    null,
    2
  );
}

function normalizeBackupChannel(ch) {
  const url = ch?.hls_url || ch?.url || "";
  if (!isAllowedCustomUrl(url)) {
    return null;
  }
  const nameCandidates = [ch.name_en, ch.name_kmr, ch.name_ckb, ch.name];
  const name = nameCandidates.find((v) => typeof v === "string" && v.trim()) || "Custom Channel";
  return normalizeCustomChannel({
    id: ch.id,
    name,
    url,
    category: ch.category,
    dialect: ch.dialect,
    logo: ch.logo,
    country: ch.country,
    pack_id: ch.pack_id,
    group_label: ch.group_label,
  });
}

function parseStringArray(val, maxLen = 500) {
  if (!Array.isArray(val)) { return null; }
  return val.filter((id) => typeof id === "string" && id.trim()).slice(0, maxLen);
}

function parseBoolOrNull(val) {
  return typeof val === "boolean" ? val : null;
}

function parseBackupPrefs(parsed) {
  const lang = typeof parsed.lang === "string" && ["ckb", "kmr", "en"].includes(parsed.lang) ? parsed.lang : "";
  const mainRegion = typeof parsed.main_region === "string" && isValidRegionId(parsed.main_region)
    ? parsed.main_region.trim().toLowerCase()
    : "";
  const viewCounts = parsed.view_counts && typeof parsed.view_counts === "object" && !Array.isArray(parsed.view_counts)
    ? parsed.view_counts
    : null;
  const homeRegions = Array.isArray(parsed.home_regions) ? normalizeHomeRegions(parsed.home_regions) : null;
  return {
    favorites: parseStringArray(parsed.favorites),
    lang,
    mainRegion,
    homeRegions,
    tvMode: parseBoolOrNull(parsed.tv_mode),
    autoPlayTv: parseBoolOrNull(parsed.autoplay_tv),
    pinFavorites: parseBoolOrNull(parsed.pin_favorites),
    multiviewSlots: parseStringArray(parsed.multiview_slots, 4),
    viewCounts,
  };
}

/**
 * Parse and validate an imported custom backup JSON payload (filters disallowed URLs).
 */
export function parseCustomBackup(jsonText) {
  const parsed = JSON.parse(jsonText);
  if (!parsed || typeof parsed !== "object") {
    throw new Error("Invalid backup JSON");
  }
  const enabledPacks = parseStringArray(parsed.enabled_packs) || [];
  const rawChannels = Array.isArray(parsed.custom_channels) ? parsed.custom_channels : [];
  const customChannels = rawChannels.map(normalizeBackupChannel).filter(Boolean);
  const rawSync = typeof parsed.remote_sync_url === "string" ? parsed.remote_sync_url.trim() : "";
  const remoteSyncUrl = isAllowedCustomUrl(rawSync) ? rawSync : "";
  return { enabledPacks, customChannels, remoteSyncUrl, ...parseBackupPrefs(parsed) };
}
