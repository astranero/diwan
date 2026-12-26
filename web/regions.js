/**
 * Single declarative regional pack registry, trilingual labels, channel region
 * classification, search tokens, and "Main" pack ordering.
 * Zero imports — placed first in Tizen 5.0 (Chromium 63) single-IIFE bundle.
 */

export const REGION_REGISTRY = [
  {
    id: "kurdish", packId: null,
    labels: { en: "Kurdish", kmr: "Kurdî", ckb: "کوردی" },
    wallTitles: { en: "Kurdish", kmr: "Kurdî", ckb: "کوردی" },
    searchTokens: ["kurdish", "kurdi", "کوردی"],
    flagships: ["RudawTV.iq", "Kurdistan24.iq", "Kurdsat.iq", "AVAMedia.iq", "NRTTV.iq", "KurdistanTV.iq"],
  },
  {
    id: "arabic", packId: "arabic_mbc_iraq",
    labels: { en: "Arabic", kmr: "Erebî", ckb: "عەرەبی" },
    wallTitles: { en: "Arabic, Iraqi & MBC", kmr: "Erebî, Iraqî & MBC", ckb: "عەرەبی، عێراقی و MBC" },
    searchTokens: ["arabic", "عەرەبی", "عربي", "erebi", "iraq", "mbc"],
    flagships: ["AlJazeeraArabic.qa", "AlArabiya.ae", "AlHadath.sa", "MBC1.ae", "BBCArabic.uk", "SkyNewsArabia.ae"],
  },
  {
    id: "iran", packId: "iran_persian_fta",
    labels: { en: "Iranian", kmr: "Îranî", ckb: "ئێرانی" },
    wallTitles: { en: "Iranian / Persian (Independent & Diaspora)", kmr: "Îranî û Farisî (Serbixwe & Diyaspora)", ckb: "ئێرانی و فارسی (سەربەخۆ و دیاسپۆرا)" },
    searchTokens: ["iran", "iranian", "persian", "farsi", "ئێران", "ئێرانی", "فارسی", "irani", "farisi", "ایران", "ایرانی"],
    flagships: ["IranInternational.uk", "BBCNewsPersian.uk", "MBCPersia.ae", "PersianaCinema.fr", "PMC.ae", "VoATVPersian.us"],
  },
  {
    id: "turkish", packId: "turkish_fta",
    labels: { en: "Turkish", kmr: "Tirkî", ckb: "تورکی" },
    wallTitles: { en: "Turkish", kmr: "Tirkî", ckb: "تورکی" },
    searchTokens: ["turkish", "تورکی", "tirki", "turkey", "turkiye", "türkiye"],
    flagships: ["ATV.tr", "TRT1.tr", "TRTHaber.tr", "ShowTurk.tr", "HaberGlobal.tr", "HaberturkTV.tr"],
  },
  {
    id: "nordic", packId: "nordic_fta",
    labels: { en: "Nordic", kmr: "Nordîk", ckb: "نۆردیک" },
    wallTitles: { en: "Nordic (FI, DK, SE, IS, NO)", kmr: "Nordîk (FI, DK, SE, IS, NO)", ckb: "نۆردیک (فینلاند، دانیمارک، سوید، ئایسلەند)" },
    searchTokens: ["nordic", "نۆردیک", "nordik", "finland", "suomi", "sweden", "denmark", "iceland", "norway"],
    flagships: ["YleTV1.fi", "YleTV2.fi", "DRTV.dk", "RUV.is", "ExpressenTV.se", "YleTeemaFem.fi"],
  },
  {
    id: "eu", packId: "eu_fta",
    labels: { en: "Europe (EU)", kmr: "Ewropa", ckb: "ئەورووپا" },
    wallTitles: { en: "Europe (EU)", kmr: "Ewropa (EU)", ckb: "ئەورووپا (EU)" },
    searchTokens: ["eu", "europe", "european", "ئەورووپا", "ewropa", "germany", "france", "spain", "italy", "netherlands"],
    flagships: ["tagesschau24.de", "ZDF.de", "BFMTV.fr", "24h.es", "Rai1.it", "RTP1.pt"],
  },
  {
    id: "usa", packId: "usa_fta",
    labels: { en: "USA", kmr: "DYA / USA", ckb: "ئەمریکا" },
    wallTitles: { en: "USA", kmr: "DYA / USA", ckb: "ئەمریکا (USA)" },
    searchTokens: ["usa", "us", "america", "american", "ئەمریکا", "dya"],
    flagships: ["ABCNewsLive1.us", "CBSNews247.us", "CNNInternational.us", "BloombergTV.us", "NBCNewsNOW.us", "ReutersTV.us"],
  },
  {
    id: "british", packId: "uk_british_fta",
    labels: { en: "British (UK)", kmr: "Brîtanya", ckb: "بەریتانیا" },
    wallTitles: { en: "British / UK", kmr: "Brîtanya / UK", ckb: "بەریتانیا (UK)" },
    searchTokens: ["british", "uk", "britain", "england", "بەریتانیا", "britanya"],
    flagships: ["BBCNews.uk", "BBCEarth.uk", "BBCDrama.uk", "talkSPORT.uk", "GBNews.uk", "CNBCUK.uk"],
  },
  {
    id: "canada", packId: "canada_fta",
    labels: { en: "Canada", kmr: "Kanada", ckb: "کەنەدا" },
    wallTitles: { en: "Canada", kmr: "Kanada", ckb: "کەنەدا" },
    searchTokens: ["canada", "canadian", "kanada", "کەنەدا", "cbc", "cpac"],
    flagships: ["CBCNewsNetwork.ca", "CityNewsToronto.ca", "IciRadioCanadaTele.ca", "KnowledgeNetwork.ca", "FightNetwork.ca", "NatureTime.ca"],
  },
  {
    id: "latam", packId: "latam_fta",
    labels: { en: "Latin America", kmr: "Amerîkaya Latînî", ckb: "ئەمریکای لاتین" },
    wallTitles: { en: "Latin America & Caribbean", kmr: "Amerîkaya Latînî & Karîb", ckb: "ئەمریکای لاتین و کاریبی" },
    searchTokens: ["latam", "latin", "brazil", "mexico", "argentina", "chile", "colombia", "peru", "لاتین"],
    flagships: ["CNNBrasil.br", "MilenioTelevision.mx", "Canal26.ar", "LatinaNoticias247.pe", "Noticiero90Minutos.co", "ADNTV.cl"],
  },
  {
    id: "eastern_eu", packId: "eastern_eu_fta",
    labels: { en: "Eastern Europe", kmr: "Ewropaya Rojhilat", ckb: "ئەورووپای ڕۆژهەڵات" },
    wallTitles: { en: "Eastern Europe & Balkans", kmr: "Ewropaya Rojhilat & Balkan", ckb: "ئەورووپای ڕۆژهەڵات و باڵکان" },
    searchTokens: ["eastern", "balkans", "poland", "romania", "ukraine", "greece", "hungary", "czech", "باڵکان"],
    flagships: ["Euronews.pl", "EuronewsRomania.ro", "24Kanal.ua", "CurrentTimeTV.cz", "HirTV.hu", "LRTRadijas.lt"],
  },
  {
    id: "east_asia", packId: "east_asia_fta",
    labels: { en: "East Asia", kmr: "Asyaya Rojhilat", ckb: "ڕۆژهەڵاتی ئاسیا" },
    wallTitles: { en: "East Asia (JP, KR, TW, HK)", kmr: "Asyaya Rojhilat (JP, KR, TW, HK)", ckb: "ڕۆژهەڵاتی ئاسیا (ژاپۆن، کۆریا، تایوان)" },
    searchTokens: ["asia", "east asia", "japan", "korea", "taiwan", "hong kong", "ژاپۆن", "کۆریا"],
    flagships: ["NHKWorldPremium.jp", "ArirangTV.kr", "Weathernews.jp", "NewsWorld.hk", "KTV.kr", "TaiwanIndigenousTV.tw"],
  },
  {
    id: "south_asia", packId: "south_asia_fta",
    labels: { en: "South Asia", kmr: "Asyaya Başûr", ckb: "باشووری ئاسیا" },
    wallTitles: { en: "South Asia (IN, PK, BD, LK)", kmr: "Asyaya Başûr (IN, PK, BD, LK)", ckb: "باشووری ئاسیا (هیندستان، پاکستان)" },
    searchTokens: ["south asia", "india", "pakistan", "bangladesh", "sri lanka", "هیندستان", "پاکستان"],
    flagships: ["ABPNews.in", "ABPAnanda.in", "DunyaNews.pk", "24NewsHD.pk", "KantipurTV.np", "GaziTV.bd"],
  },
  {
    id: "southeast_asia", packId: "southeast_asia_fta",
    labels: { en: "SE Asia", kmr: "Başûrrojhilatê Asyayê", ckb: "باشووری ڕۆژهەڵاتی ئاسیا" },
    wallTitles: { en: "Southeast Asia (SG, TH, ID, VN, PH)", kmr: "Başûrrojhilatê Asyayê (SG, TH, ID, VN)", ckb: "باشووری ڕۆژهەڵاتی ئاسیا" },
    searchTokens: ["southeast asia", "singapore", "thailand", "indonesia", "vietnam", "philippines", "cna"],
    flagships: ["CNAInternational.sg", "CNAOriginals.sg", "BilyonaryoNewsChannel.ph", "UpinIpinChannel.my", "NationTV.th", "BTV.id"],
  },
  {
    id: "africa", packId: "africa_fta",
    labels: { en: "Africa", kmr: "Afrîka", ckb: "ئەفریقا" },
    wallTitles: { en: "Africa", kmr: "Afrîka", ckb: "ئەفریقا" },
    searchTokens: ["africa", "african", "south africa", "nigeria", "kenya", "ghana", "senegal", "ئەفریقا"],
    flagships: ["SABCNews.za", "Medi1TVAfrique.ma", "AL24News.dz", "ElWatania1.tn", "TV3.gh", "NewsCentral.ng"],
  },
  {
    id: "oceania", packId: "oceania_fta",
    labels: { en: "Oceania", kmr: "Okyanûsya", ckb: "ئۆقیانووسیا" },
    wallTitles: { en: "Oceania (AU, NZ)", kmr: "Okyanûsya (AU, NZ)", ckb: "ئۆقیانووسیا (ئوسترالیا، نیوزیلاند)" },
    searchTokens: ["oceania", "australia", "new zealand", "ئوسترالیا", "نیوزیلاند"],
    flagships: ["ABCTV.au", "FoxSportsNews.au", "SkyNewsExtra1.au", "ABCKids.au", "HGTV.nz", "WhakaataMaori.nz"],
  },
  {
    id: "world", packId: "world_news_kids_docs",
    labels: { en: "World", kmr: "Cîhanî", ckb: "جیهانی" },
    wallTitles: { en: "World News & Documentaries", kmr: "Nûçeyên Cîhanî & Belgefîlm", ckb: "هەواڵی جیهانی و دۆکیومێنتاری" },
    searchTokens: ["world", "جیهانی", "cihani", "international"],
    flagships: ["AlJazeeraEnglish.qa", "DWEnglish.de", "France24EN.fr", "EuronewsEnglish.fr", "NHKWorldJapan.jp", "TRTWorld.tr"],
  },
];

export const CHANNEL_REGION_ORDER = REGION_REGISTRY.map((entry) => entry.id);
export const CHANNEL_REGION_SET = new Set(CHANNEL_REGION_ORDER);
export const DEFAULT_HOME_REGIONS = ["kurdish", "arabic", "iran", "turkish", "nordic"];
export const REGION_PACK_MAP = {};
export const REGION_FLAGSHIP_IDS = {};
const REGION_BY_ID = {};
const PACK_REGION_LOOKUP = { kurdistan_regional: "kurdish" };
const DYNAMIC_GROUP_RE = /^wl:(countries|regions|categories|languages):[a-z0-9][a-z0-9_-]{0,39}$/i;
const DYNAMIC_GROUP_LABELS = new Map();
const CUSTOM_GROUP_LABELS = { en: "Custom", kmr: "Taybet", ckb: "تایبەت" };
const CUSTOM_WALL_TITLES = { en: "Custom Channels", kmr: "Qenalên Taybet", ckb: "کەناڵە تایبەتەکان" };

for (const entry of REGION_REGISTRY) {
  REGION_BY_ID[entry.id] = entry;
  REGION_PACK_MAP[entry.id] = entry.packId;
  REGION_FLAGSHIP_IDS[entry.id] = entry.flagships;
  if (entry.packId) {
    PACK_REGION_LOOKUP[entry.packId] = entry.id;
  }
}

/** Return true if `id` is a dynamic on-demand World List group (`wl:<scope>:<slug>`). */
export function isDynamicWorldGroupId(id) {
  return typeof id === "string" && DYNAMIC_GROUP_RE.test(id.trim());
}

/** Register a human-readable display label for a dynamic World List group ID. */
export function registerDynamicGroupLabel(id, label) {
  if (!isDynamicWorldGroupId(id)) { return; }
  const cleanLabel = String(label || "").trim();
  if (cleanLabel) {
    DYNAMIC_GROUP_LABELS.set(id.trim().toLowerCase(), cleanLabel);
  }
}

/** Resolve the display label for a dynamic World List group ID. */
export function getDynamicGroupLabel(id) {
  const clean = typeof id === "string" ? id.trim().toLowerCase() : "";
  if (DYNAMIC_GROUP_LABELS.has(clean)) {
    return DYNAMIC_GROUP_LABELS.get(clean);
  }
  const parts = clean.split(":");
  const slug = parts[2] || clean;
  return slug.length <= 3 ? slug.toUpperCase() : slug.charAt(0).toUpperCase() + slug.slice(1).replace(/[-_]+/g, " ");
}

/** Return true if `id` is a built-in region, dynamic World List group, or custom group. */
export function isRegionOrGroupId(id) {
  const clean = typeof id === "string" ? id.trim().toLowerCase() : "";
  return CHANNEL_REGION_SET.has(clean) || isDynamicWorldGroupId(clean) || clean === "custom";
}

/** Return true if `region` is a registered region or dynamic World List group ID. */
export function isValidRegionId(region) {
  const clean = typeof region === "string" ? region.trim().toLowerCase() : "";
  return CHANNEL_REGION_SET.has(clean) || isDynamicWorldGroupId(clean);
}

/** Return true if `region` is a non-Kurdish regional category (used to reset Kurdish dialect filter). */
export function isNonKurdishRegion(region) {
  const clean = typeof region === "string" ? region.trim().toLowerCase() : "";
  return clean !== "kurdish" && isRegionOrGroupId(clean);
}

function readRegionLocalizedField(region, field, lang = "en") {
  const clean = String(region || "").trim().toLowerCase();
  const rec = REGION_BY_ID[clean];
  if (rec) {
    const map = rec[field] || {};
    return map[lang] || map.en || rec.id;
  }
  if (clean === "custom") {
    const fallback = field === "wallTitles" ? CUSTOM_WALL_TITLES : CUSTOM_GROUP_LABELS;
    return fallback[lang] || fallback.en;
  }
  if (isDynamicWorldGroupId(clean)) {
    return getDynamicGroupLabel(clean);
  }
  return "";
}

/** Return localized short region label (`en`, `kmr`, `ckb`). */
export function getRegionLabel(region, lang = "en") {
  return readRegionLocalizedField(region, "labels", lang);
}

/** Return localized Browse Wall section heading for `region`. */
export function getRegionWallTitle(region, lang = "en") {
  return readRegionLocalizedField(region, "wallTitles", lang);
}

/** Return regional search aliases for fuzzy channel search. */
export function getRegionSearchTokens(region) {
  const rec = REGION_BY_ID[String(region || "").trim().toLowerCase()];
  return rec ? rec.searchTokens : [];
}

/** Normalize an arbitrary region string to a supported Main region or dynamic group ID. */
export function normalizeMainRegion(region) {
  const clean = typeof region === "string" ? region.trim().toLowerCase() : "";
  return isValidRegionId(clean) ? clean : "kurdish";
}

/** Return the optional Starter Pack ID backing `region`, or `null` for core Kurdish / dynamic groups. */
export function packIdForRegion(region) {
  return REGION_PACK_MAP[normalizeMainRegion(region)] || null;
}

/** Map a Starter Pack ID back to its regional bucket ID. */
export function regionForPackId(packId) {
  const clean = typeof packId === "string" ? packId.trim().toLowerCase() : "";
  if (isDynamicWorldGroupId(clean)) {
    return clean;
  }
  if (PACK_REGION_LOOKUP[clean]) {
    return PACK_REGION_LOOKUP[clean];
  }
  for (const entry of REGION_REGISTRY) {
    if (entry.id !== "kurdish" && clean.includes(entry.id)) {
      return entry.id;
    }
  }
  if (clean.includes("uk_")) { return "british"; }
  return null;
}

/** Classify a channel into its primary regional group (never leaking imported/custom channels into Kurdish). */
export function classifyChannelRegion(ch) {
  const rawPack = typeof ch?.pack_id === "string" ? ch.pack_id.trim().toLowerCase() : "";
  if (isDynamicWorldGroupId(rawPack)) {
    if (ch.group_label) { registerDynamicGroupLabel(rawPack, ch.group_label); }
    return rawPack;
  }
  const byPack = regionForPackId(rawPack);
  if (byPack) {
    return byPack;
  }
  const cat = String(ch?.category || "").toLowerCase();
  if (CHANNEL_REGION_SET.has(cat)) {
    return cat;
  }
  if (ch?.custom) {
    return "custom";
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

/** Return ordered built-in + dynamic imported regional groups present in `channels`, hoisted by `mainRegion`. */
export function listPresentChannelRegions(channels, mainRegion = "kurdish") {
  const present = new Set();
  for (const ch of channels || []) {
    present.add(classifyChannelRegion(ch));
  }
  const canonical = CHANNEL_REGION_ORDER.filter((region) => present.has(region));
  const dynamic = [...present]
    .filter((r) => isDynamicWorldGroupId(r))
    .sort((a, b) => getDynamicGroupLabel(a).localeCompare(getDynamicGroupLabel(b)));
  const tail = present.has("custom") ? ["custom"] : [];
  return orderRegionsWithMain([...canonical, ...dynamic, ...tail], mainRegion);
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

/** Validate and normalize a list/Set of region IDs included in the default "All" feed. */
export function normalizeHomeRegions(regions) {
  const input = regions instanceof Set ? [...regions] : (Array.isArray(regions) ? regions : null);
  if (!input) { return [...DEFAULT_HOME_REGIONS]; }
  const out = [];
  const seen = new Set();
  for (const raw of input) {
    const clean = typeof raw === "string" ? raw.trim().toLowerCase() : "";
    if (clean && isRegionOrGroupId(clean) && !seen.has(clean)) {
      seen.add(clean);
      out.push(clean);
    }
  }
  return out.length ? out : [...DEFAULT_HOME_REGIONS];
}

/** Return all browsable region IDs (loaded channels + available starter packs + dynamic groups). */
export function listAllAvailableRegionIds(channels, starterPacks = [], mainRegion = "kurdish") {
  const present = new Set();
  for (const ch of channels || []) {
    present.add(classifyChannelRegion(ch));
  }
  for (const pack of starterPacks || []) {
    const rid = Array.isArray(pack?.channels) && pack.channels.length ? regionForPackId(pack.id) : null;
    if (rid) { present.add(rid); }
  }
  const canonical = CHANNEL_REGION_ORDER.filter((r) => present.has(r));
  const dynamic = [...present]
    .filter((r) => isDynamicWorldGroupId(r))
    .sort((a, b) => getDynamicGroupLabel(a).localeCompare(getDynamicGroupLabel(b)));
  const tail = present.has("custom") ? ["custom"] : [];
  return orderRegionsWithMain([...canonical, ...dynamic, ...tail], mainRegion);
}

function findStarterPackChannels(starterPacks, region, isPlayable) {
  const packId = packIdForRegion(region);
  const pack = packId ? (starterPacks || []).find((p) => p?.id === packId) : null;
  if (!pack || !Array.isArray(pack.channels)) { return []; }
  return typeof isPlayable === "function" ? pack.channels.filter(isPlayable) : pack.channels;
}

/** Return channels available for a specific region filter, loading un-enabled Starter Packs on demand. */
export function collectChannelsForRegionFilter(channels, starterPacks, regionFilter, isPlayable = null) {
  const list = Array.isArray(channels) ? channels : [];
  const clean = typeof regionFilter === "string" ? regionFilter.trim().toLowerCase() : "all";
  if (!CHANNEL_REGION_SET.has(clean) || list.some((ch) => classifyChannelRegion(ch) === clean)) {
    return list;
  }
  const extra = findStarterPackChannels(starterPacks, clean, isPlayable);
  if (!extra.length) { return list; }
  const seen = new Set(list.map((c) => c.id));
  return [...list, ...extra.filter((c) => c?.id && !seen.has(c.id))];
}
