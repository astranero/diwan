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
