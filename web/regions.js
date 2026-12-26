/**
 * Regional pack registry, channel region classification, and "Main" pack ordering.
 * Unique top-level identifiers for single-IIFE Tizen 5.0 (Chromium 63) bundling.
 */

export const CHANNEL_REGION_ORDER = [
  "kurdish",
  "arabic",
  "nordic",
  "eu",
  "usa",
  "british",
  "turkish",
  "world",
];

export const REGION_PACK_MAP = {
  kurdish: null,
  arabic: "arabic_mbc_iraq",
  nordic: "nordic_fta",
  eu: "eu_fta",
  usa: "usa_fta",
  british: "uk_british_fta",
  turkish: "turkish_fta",
  world: "world_news_kids_docs",
};

const PACK_REGION_LOOKUP = {
  kurdistan_regional: "kurdish",
  arabic_mbc_iraq: "arabic",
  nordic_fta: "nordic",
  eu_fta: "eu",
  usa_fta: "usa",
  uk_british_fta: "british",
  turkish_fta: "turkish",
  world_news_kids_docs: "world",
};

export const REGION_FLAGSHIP_IDS = {
  kurdish: ["RudawTV.iq", "Kurdistan24.iq", "Kurdsat.iq", "AVAMedia.iq", "NRTTV.iq", "KurdistanTV.iq"],
  arabic: ["AlJazeeraArabic.qa", "AlArabiya.ae", "AlHadath.sa", "MBC1.ae", "BBCArabic.uk", "SkyNewsArabia.ae"],
  nordic: ["YleTV1.fi", "YleTV2.fi", "DRTV.dk", "RUV.is", "ExpressenTV.se", "YleTeemaFem.fi"],
  eu: ["tagesschau24.de", "ZDF.de", "BFMTV.fr", "24h.es", "Rai1.it", "RTP1.pt"],
  usa: ["ABCNewsLive1.us", "CBSNews247.us", "CNNInternational.us", "BloombergTV.us", "NBCNewsNOW.us", "ReutersTV.us"],
  british: ["BBCNews.uk", "BBCEarth.uk", "BBCDrama.uk", "talkSPORT.uk", "GBNews.uk", "CNBCUK.uk"],
  turkish: ["TRTHaber.tr", "TRT1.tr", "HaberturkTV.tr", "HalkTV.tr", "TRTTurk.tr", "TRTCocuk.tr"],
  world: ["AlJazeeraEnglish.qa", "DWEnglish.de", "France24EN.fr", "EuronewsEnglish.fr", "NHKWorldJapan.jp", "TRTWorld.tr"],
};

export const CHANNEL_REGION_SET = new Set(CHANNEL_REGION_ORDER);

/** Normalize an arbitrary region string to a supported Main region ID. */
export function normalizeMainRegion(region) {
  const clean = typeof region === "string" ? region.trim().toLowerCase() : "";
  return CHANNEL_REGION_SET.has(clean) ? clean : "kurdish";
}

/** Return the optional Starter Pack ID backing `region`, or `null` for core Kurdish. */
export function packIdForRegion(region) {
  return REGION_PACK_MAP[normalizeMainRegion(region)] || null;
}

/** Map a Starter Pack ID back to its regional bucket ID. */
export function regionForPackId(packId) {
  const clean = typeof packId === "string" ? packId.trim().toLowerCase() : "";
  if (PACK_REGION_LOOKUP[clean]) {
    return PACK_REGION_LOOKUP[clean];
  }
  if (clean.includes("arabic")) { return "arabic"; }
  if (clean.includes("nordic")) { return "nordic"; }
  if (clean.includes("british") || clean.includes("uk_")) { return "british"; }
  if (clean.includes("usa")) { return "usa"; }
  if (clean.includes("eu_")) { return "eu"; }
  if (clean.includes("turkish")) { return "turkish"; }
  if (clean.includes("world")) { return "world"; }
  return null;
}

/** Classify a channel into its primary regional group (`kurdish`, `arabic`, `nordic`, `eu`, `usa`, `british`, `turkish`, `world`). */
export function classifyChannelRegion(ch) {
  const byPack = regionForPackId(ch?.pack_id);
  if (byPack) {
    return byPack;
  }
  const cat = String(ch?.category || "").toLowerCase();
  if (CHANNEL_REGION_SET.has(cat)) {
    return cat;
  }
  return "kurdish";
}

/** Order `regions` with `mainRegion` hoisted to index 0 while preserving canonical order for the rest. */
export function orderRegionsWithMain(regions, mainRegion = "kurdish") {
  const list = Array.isArray(regions) ? regions : [];
  const main = normalizeMainRegion(mainRegion);
  if (!list.includes(main)) {
    return [...list];
  }
  return [main, ...list.filter((r) => r !== main)];
}

/** Return ordered regional groups present in `channels`, hoisted by `mainRegion`. */
export function listPresentChannelRegions(channels, mainRegion = "kurdish") {
  const present = new Set();
  for (const ch of channels || []) {
    present.add(classifyChannelRegion(ch));
  }
  const canonical = CHANNEL_REGION_ORDER.filter((region) => present.has(region));
  return orderRegionsWithMain(canonical, mainRegion);
}

/** Stably move channels belonging to `mainRegion` to the front of `channels`. */
export function prioritizeChannelsByMainRegion(channels, mainRegion = "kurdish") {
  const list = Array.isArray(channels) ? channels : [];
  const main = normalizeMainRegion(mainRegion);
  const head = [];
  const tail = [];
  for (const ch of list) {
    if (classifyChannelRegion(ch) === main) {
      head.push(ch);
    } else {
      tail.push(ch);
    }
  }
  return head.length ? [...head, ...tail] : [...list];
}

/** Return curated flagship channel IDs for `mainRegion`. */
export function getRegionFlagshipIds(mainRegion = "kurdish") {
  return REGION_FLAGSHIP_IDS[normalizeMainRegion(mainRegion)] || REGION_FLAGSHIP_IDS.kurdish;
}
