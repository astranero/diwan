/**
 * Dual-script Kurdish normalization (Sorani Arabic script + Kurmanji Latin script).
 *
 * Design guarantees:
 * - Separates non-destructive display cleanup (`normalizeSoraniDisplay`) from
 *   aggressive search normalization (`normalizeForSearch`).
 * - Protects `ئ` (U+0626) by restricting Unicode NFD diacritic stripping
 *   strictly to Latin character runs.
 * - Folds Turkish/Kurmanji `İ` (U+0130), `ı` (U+0131), and `I` BEFORE calling
 *   `.toLowerCase()` so no combining dot-above artifact remains.
 * - Maps Eastern Arabic (٠-٩) and Persian (۰-۹) digits to ASCII 0-9.
 * - Unifies `ھ` (U+06BE), `ه` (U+0647), and `ە` (U+06D5) to `ه` for search,
 *   plus exposes space-collapsed keys (`کەناڵ ٨` <-> `کەناڵ٨`).
 */

const LATIN_RUN_RE = /[A-Za-z\u00C0-\u024F\u1E00-\u1EFF][\u0300-\u036fA-Za-z\u00C0-\u024F\u1E00-\u1EFF]*/g;
const COMBINING_MARKS_RE = /[\u0300-\u036f]/g;
const ARABIC_DIACRITICS_RE = /[\u064B-\u065F\u0670\u0640\u200C\u200D\u00AD]/g;
const PUNCTUATION_RE = /[()[\]{}<>.,!?;:'"`~|\\/–—_،؛؟«»-]+/g;
const MULTI_SPACE_RE = /\s+/g;

const DIGIT_MAP = {
  "٠": "0", "١": "1", "٢": "2", "٣": "3", "٤": "4",
  "٥": "5", "٦": "6", "٧": "7", "٨": "8", "٩": "9",
  "۰": "0", "۱": "1", "۲": "2", "۳": "3", "۴": "4",
  "۵": "5", "۶": "6", "۷": "7", "۸": "8", "۹": "9",
};

const DIGIT_RE = /[٠-٩۰-۹]/g;

/**
 * Non-destructive Sorani display normalization.
 * Fixes common Arabic keyboard substitutions while preserving `ئ`, `ە`, `ھ`, `ڕ`, `ڵ`.
 *
 * @param {string} input
 * @returns {string}
 */
export function normalizeSoraniDisplay(input) {
  if (typeof input !== "string" || !input) {
    return "";
  }
  return input
    .replace(/\u0647\u200C/g, "\u06D5") // ه + ZWNJ -> Kurdish ae (ە)
    .replace(/\u0643/g, "\u06A9")       // Arabic kaf (ك) -> Kurdish kaf (ک)
    .replace(/[\u064A\u0649]/g, "\u06CC") // Arabic yeh (ي/ى) -> Kurdish yeh (ی)
    .replace(MULTI_SPACE_RE, " ")
    .trim();
}

/**
 * Fold a Latin-script run into plain lowercase ASCII without touching Arabic script.
 *
 * @param {string} segment
 * @returns {string}
 */
function foldLatinRun(segment) {
  const prefolded = segment
    .replace(/\u0130/g, "i") // Turkish dotted capital İ
    .replace(/\u0131/g, "i") // Turkish dotless lowercase ı
    .replace(/I/g, "i");     // ASCII capital I before locale-sensitive lowercase
  return prefolded
    .toLowerCase()
    .normalize("NFD")
    .replace(COMBINING_MARKS_RE, "");
}

/**
 * Unified dual-script search normalization for Sorani, Kurmanji, Turkish, and English.
 *
 * @param {string} input
 * @returns {string}
 */
export function normalizeForSearch(input) {
  if (typeof input !== "string" || !input) {
    return "";
  }
  const latinFolded = input.replace(LATIN_RUN_RE, foldLatinRun);
  const digitsFolded = latinFolded.replace(DIGIT_RE, (ch) => DIGIT_MAP[ch] ?? ch);
  return digitsFolded
    .replace(ARABIC_DIACRITICS_RE, "")
    .replace(/\u0643/g, "\u06A9")                 // ك -> ک
    .replace(/[\u064A\u0649\u06CD\u06D0]/g, "\u06CC") // ي/ى/ۍ/ې -> ی
    .replace(/[\u0622\u0623\u0625]/g, "\u0627")   // آ/أ/إ -> ا (ئ U+0626 is preserved!)
    .replace(/[\u06BE\u06D5\u0629]/g, "\u0647")   // ھ/ە/ة -> ه
    .replace(PUNCTUATION_RE, " ")
    .replace(MULTI_SPACE_RE, " ")
    .trim();
}

/**
 * Produce a space-collapsed search key so `کەناڵ ٨` matches `کەناڵ٨` and `Channel 8` matches `channel8`.
 *
 * @param {string} input
 * @returns {string}
 */
export function toCompactSearchKey(input) {
  return normalizeForSearch(input).replace(/\s+/g, "");
}

const REGION_SEARCH_RULES = [
  ["arabic", ["arabic"], ["arabic", "عەرەبی", "عربي", "erebi"]],
  ["nordic", ["nordic"], ["nordic", "نۆردیک", "nordik", "finland", "suomi", "sweden", "denmark", "iceland", "norway"]],
  ["british", ["british", "uk_"], ["british", "uk", "britain", "england", "بەریتانیا", "britanya"]],
  ["usa", ["usa"], ["usa", "us", "america", "american", "ئەمریکا", "dya"]],
  ["eu", ["eu_"], ["eu", "europe", "european", "ئەورووپا", "ewropa"]],
  ["turkish", ["turkish"], ["turkish", "تورکی", "tirki"]],
  ["world", ["world"], ["world", "جیهانی", "cihani"]],
];

function normalizeRegionSearchTokens(channel) {
  const cat = String(channel?.category || "").toLowerCase();
  const pack = String(channel?.pack_id || "").toLowerCase();
  for (const [region, packNeedles, tokens] of REGION_SEARCH_RULES) {
    if (cat === region || packNeedles.some((needle) => pack.includes(needle))) {
      return tokens;
    }
  }
  return [];
}

/**
 * Build searchable fields for a catalog channel object.
 *
 * @param {Record<string, any>} channel
 * @returns {{ standard: string, compact: string }}
 */
export function buildChannelSearchIndex(channel) {
  const aliasList = Array.isArray(channel?.aliases)
    ? channel.aliases
    : (typeof channel?.aliases === "string" ? [channel.aliases] : []);
  const parts = [
    channel?.name_ckb,
    channel?.name_kmr,
    channel?.name_en,
    channel?.id,
    channel?.category,
    channel?.dialect,
    channel?.youtube?.handle,
    ...normalizeRegionSearchTokens(channel),
    ...aliasList,
  ].filter(Boolean);
  const joined = parts.join(" ");
  return {
    standard: normalizeForSearch(joined),
    compact: toCompactSearchKey(joined),
  };
}

/**
 * Test whether a user search query matches a channel across both Kurdish scripts.
 *
 * @param {Record<string, any>} channel
 * @param {string} query
 * @returns {boolean}
 */
export function matchesChannelQuery(channel, query) {
  const normQuery = normalizeForSearch(query);
  if (!normQuery) {
    return true;
  }
  const index = buildChannelSearchIndex(channel);
  if (index.standard.includes(normQuery)) {
    return true;
  }
  const compactQuery = normQuery.replace(/\s+/g, "");
  return Boolean(compactQuery) && index.compact.includes(compactQuery);
}
