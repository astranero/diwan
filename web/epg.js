/**
 * Lightweight browser & Node-compatible XMLTV EPG parser and Now/Next lookup.
 */

const XMLTV_TS_RE = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(?:\s*([+-])(\d{2})(\d{2}))?/;

/**
 * Parse an XMLTV timestamp (e.g. "20261225170000 +0000") into epoch milliseconds.
 *
 * @param {string} raw
 * @returns {number | null}
 */
export function parseXmltvTimestamp(raw) {
  if (typeof raw !== "string") {
    return null;
  }
  const match = XMLTV_TS_RE.exec(raw.trim());
  if (!match) {
    return null;
  }
  const [, yr, mo, dy, hr, mi, sc, sign, offHr, offMi] = match;
  let ms = Date.UTC(
    Number(yr),
    Number(mo) - 1,
    Number(dy),
    Number(hr),
    Number(mi),
    Number(sc)
  );
  if (sign && offHr && offMi) {
    const offsetMinutes = Number(offHr) * 60 + Number(offMi);
    ms += (sign === "+" ? -1 : 1) * offsetMinutes * 60_000;
  }
  return ms;
}

/**
 * Parse XMLTV text using browser DOMParser into a Map<channelId, Array<Programme>>.
 *
 * @param {string} xmlText
 * @returns {Map<string, Array<{startMs: number, stopMs: number, titles: Record<string, string>, descs: Record<string, string>}>>}
 */
export function parseXmltvDocument(xmlText) {
  const byChannel = new Map();
  if (!xmlText || typeof DOMParser === "undefined") {
    return byChannel;
  }
  const doc = new DOMParser().parseFromString(xmlText, "application/xml");
  if (doc.querySelector("parsererror")) {
    return byChannel;
  }
  const nodes = doc.querySelectorAll("programme");
  for (const node of nodes) {
    const cid = node.getAttribute("channel");
    const startMs = parseXmltvTimestamp(node.getAttribute("start") || "");
    const stopMs = parseXmltvTimestamp(node.getAttribute("stop") || "");
    if (!cid || startMs === null || stopMs === null) {
      continue;
    }
    const titles = extractLangMap(node, "title");
    const descs = extractLangMap(node, "desc");
    if (!byChannel.has(cid)) {
      byChannel.set(cid, []);
    }
    byChannel.get(cid).push({ startMs, stopMs, titles, descs });
  }
  for (const list of byChannel.values()) {
    list.sort((a, b) => a.startMs - b.startMs);
  }
  return byChannel;
}

function extractLangMap(parent, tagName) {
  const map = {};
  for (const el of parent.querySelectorAll(tagName)) {
    const lang = el.getAttribute("lang") || "default";
    const value = (el.textContent || "").trim();
    if (value) {
      map[lang] = value;
    }
  }
  return map;
}

/**
 * Pick the best localized text entry from a language map.
 *
 * @param {Record<string, string>} map
 * @param {string} lang
 * @returns {string}
 */
export function pickLocalizedField(map, lang) {
  if (!map || typeof map !== "object") {
    return "";
  }
  if (map[lang]) {
    return map[lang];
  }
  if (lang === "kmr" && map.ku) {
    return map.ku;
  }
  return map.en || map.kmr || map.ku || map.ckb || Object.values(map)[0] || "";
}

/**
 * Find the currently airing ("now") and immediately following ("next") programme.
 *
 * @param {Array<{startMs: number, stopMs: number, titles: Record<string, string>, descs: Record<string, string>}> | undefined} programmes
 * @param {number} [nowMs]
 * @returns {{ now: any | null, next: any | null }}
 */
export function findNowAndNext(programmes, nowMs = Date.now()) {
  if (!Array.isArray(programmes) || programmes.length === 0) {
    return { now: null, next: null };
  }
  for (let i = 0; i < programmes.length; i += 1) {
    const item = programmes[i];
    if (item.startMs <= nowMs && nowMs < item.stopMs) {
      return { now: item, next: programmes[i + 1] || null };
    }
    if (item.startMs > nowMs) {
      return { now: null, next: item };
    }
  }
  return { now: null, next: null };
}

/**
 * Format an epoch millisecond timestamp as local HH:MM.
 *
 * @param {number} ms
 * @returns {string}
 */
export function formatLocalTime(ms) {
  const date = new Date(ms);
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
}

/**
 * Compute integer 0..100 elapsed percentage for an airing programme, or null if invalid.
 *
 * @param {{ startMs: number, stopMs: number } | null | undefined} programme
 * @param {number} [nowMs]
 * @returns {number | null}
 */
export function computeProgrammeProgress(programme, nowMs = Date.now()) {
  if (!programme || typeof programme.startMs !== "number" || typeof programme.stopMs !== "number") {
    return null;
  }
  const duration = programme.stopMs - programme.startMs;
  if (duration <= 0) {
    return null;
  }
  const pct = Math.round(((nowMs - programme.startMs) / duration) * 100);
  return Math.max(0, Math.min(100, pct));
}

/**
 * Return the currently airing and upcoming programmes for a channel (stopMs > nowMs).
 *
 * @param {Array<{ startMs: number, stopMs: number, titles: Record<string, string>, descs: Record<string, string> }> | undefined} programmes
 * @param {number} [nowMs]
 * @param {number} [limit]
 */
export function getChannelUpcoming(programmes, nowMs = Date.now(), limit = 12) {
  if (!Array.isArray(programmes) || !programmes.length) {
    return [];
  }
  const out = [];
  for (const item of programmes) {
    if (item && typeof item.stopMs === "number" && item.stopMs > nowMs) {
      out.push(item);
      if (out.length >= limit) {
        break;
      }
    }
  }
  return out;
}

/**
 * Build a live "On Now" snapshot across all EPG-equipped channels in catalog order.
 *
 * @param {Map<string, Array<any>>} epgByChannel
 * @param {Array<Record<string, any>>} channels
 * @param {number} [nowMs]
 */
export function getOnNowSnapshot(epgByChannel, channels, nowMs = Date.now()) {
  if (!epgByChannel || !Array.isArray(channels)) {
    return [];
  }
  const snapshot = [];
  for (const channel of channels) {
    if (!channel?.id) {
      continue;
    }
    const { now, next } = findNowAndNext(epgByChannel.get(channel.id), nowMs);
    if (now) {
      snapshot.push({
        channel,
        now,
        next,
        progress: computeProgrammeProgress(now, nowMs),
      });
    }
  }
  return snapshot;
}

/** Format a compact "HH:MM Title" snippet for a channel's currently airing show. */
export function epgFormatNowSnippet(epgByChannel, channelId, lang, nowMs = Date.now()) {
  const { now } = findNowAndNext(epgByChannel?.get?.(channelId), nowMs);
  const title = now ? pickLocalizedField(now.titles, lang) : "";
  return title ? `${formatLocalTime(now.startMs)} ${title}` : "";
}

/** Return 0..100 elapsed percentage for a channel's currently airing show, or null. */
export function epgGetNowProgress(epgByChannel, channelId, nowMs = Date.now()) {
  const { now } = findNowAndNext(epgByChannel?.get?.(channelId), nowMs);
  return computeProgrammeProgress(now, nowMs);
}

function epgBuildChannelGridBlocks(programmes, windowStartMs, windowEndMs, nowMs, totalSlots) {
  const slotMs = 300000;
  const blocks = [];
  for (const prog of programmes || []) {
    if (!prog || prog.stopMs <= windowStartMs || prog.startMs >= windowEndMs) { continue; }
    const clippedStart = Math.max(prog.startMs, windowStartMs);
    const clippedStop = Math.min(prog.stopMs, windowEndMs);
    const startIdx = Math.floor((clippedStart - windowStartMs) / slotMs);
    const endIdx = Math.ceil((clippedStop - windowStartMs) / slotMs);
    const startCol = Math.max(1, Math.min(totalSlots, startIdx + 1));
    const maxSpan = totalSlots - startCol + 1;
    const spanCols = Math.max(1, Math.min(maxSpan, endIdx - startIdx));
    blocks.push({
      prog,
      startCol,
      spanCols,
      isNow: prog.startMs <= nowMs && nowMs < prog.stopMs,
    });
  }
  return blocks;
}

/**
 * Build a Horizontal Time-Axis EPG matrix (default 4 hours = 48 five-minute CSS Grid columns).
 */
export function buildEpgTimeGridData(epgByChannel, channels, nowMs = Date.now(), hours = 4) {
  const totalHours = Math.max(1, Math.min(4, Number(hours) || 4));
  const totalSlots = totalHours * 12;
  const slotMs = 300000;
  const startDate = new Date(nowMs);
  startDate.setMinutes(0, 0, 0);
  const windowStartMs = startDate.getTime();
  const windowEndMs = windowStartMs + totalSlots * slotMs;
  const nowCol = Math.max(1, Math.min(totalSlots, Math.floor((nowMs - windowStartMs) / slotMs) + 1));

  const hourHeaders = [];
  for (let h = 0; h < totalHours; h += 1) {
    hourHeaders.push({
      col: h * 12 + 1,
      span: 12,
      label: formatLocalTime(windowStartMs + h * 3600000),
    });
  }

  const rows = [];
  for (const ch of channels || []) {
    if (!ch?.id || !epgByChannel?.has?.(ch.id)) { continue; }
    const blocks = epgBuildChannelGridBlocks(epgByChannel.get(ch.id), windowStartMs, windowEndMs, nowMs, totalSlots);
    if (blocks.length) {
      rows.push({ channel: ch, blocks });
    }
  }
  return { windowStartMs, windowEndMs, totalSlots, nowCol, hourHeaders, rows };
}
