import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  CHANNEL_REGION_ORDER,
  classifyChannelRegion,
  getRegionFlagshipIds,
  listPresentChannelRegions,
  normalizeMainRegion,
  orderRegionsWithMain,
  packIdForRegion,
  prioritizeChannelsByMainRegion,
  regionForPackId,
} from "../web/regions.js";
import { filterChannelList } from "../web/channel-grid.js";
import { mergeAllChannels } from "../web/custom-channels.js";
import { cinemaStageSelectFlagshipTiles } from "../web/cinema-stage.js";
import { multiviewResolveSlots } from "../web/multiview.js";
import { channelWallGroupChannels } from "../web/channel-wall.js";
import { exportCustomBackup, parseCustomBackup } from "../web/stream-probe.js";
import { matchesChannelQuery } from "../web/normalize.js";
import {
  userPrefsLoadMainRegion,
  userPrefsSaveMainRegion,
} from "../web/user-prefs.js";

const SAMPLE_CORE = [
  { id: "RudawTV.iq", name_en: "Rudaw TV", category: "news", dialect: "multi", hls_url: "https://example.org/rudaw.m3u8", native_ok: true, browser_ok: true },
  { id: "Kurdistan24.iq", name_en: "Kurdistan 24", category: "news", dialect: "multi", hls_url: "https://example.org/k24.m3u8", native_ok: true, browser_ok: true },
];

const SAMPLE_PACKS = [
  {
    id: "arabic_mbc_iraq",
    channels: [
      { id: "AlJazeeraArabic.qa", name_en: "Al Jazeera Arabic", category: "news", pack_id: "arabic_mbc_iraq", dialect: "multi", hls_url: "https://example.org/aja.m3u8", native_ok: true, browser_ok: true },
    ],
  },
  {
    id: "nordic_fta",
    channels: [
      { id: "YleTV1.fi", name_en: "Yle TV1", category: "general", pack_id: "nordic_fta", dialect: "multi", hls_url: "https://example.org/yle1.m3u8", native_ok: true, browser_ok: true },
      { id: "DRTV.dk", name_en: "DRTV", category: "general", pack_id: "nordic_fta", dialect: "multi", hls_url: "https://example.org/drtv.m3u8", native_ok: true, browser_ok: true },
      { id: "RUV.is", name_en: "RÚV", category: "general", pack_id: "nordic_fta", dialect: "multi", hls_url: "https://example.org/ruv.m3u8", native_ok: true, browser_ok: true },
      { id: "ExpressenTV.se", name_en: "Expressen TV", category: "news", pack_id: "nordic_fta", dialect: "multi", hls_url: "https://example.org/expr.m3u8", native_ok: true, browser_ok: true },
    ],
  },
  {
    id: "eu_fta",
    channels: [
      { id: "ZDF.de", name_en: "ZDF", category: "general", pack_id: "eu_fta", dialect: "multi", hls_url: "https://example.org/zdf.m3u8", native_ok: true, browser_ok: true },
      { id: "tagesschau24.de", name_en: "tagesschau24", category: "news", pack_id: "eu_fta", dialect: "multi", hls_url: "https://example.org/t24.m3u8", native_ok: true, browser_ok: true },
    ],
  },
  {
    id: "usa_fta",
    channels: [
      { id: "ABCNewsLive1.us", name_en: "ABC News Live", category: "news", pack_id: "usa_fta", dialect: "multi", hls_url: "https://example.org/abc.m3u8", native_ok: true, browser_ok: true },
      { id: "CBSNews247.us", name_en: "CBS News 24/7", category: "news", pack_id: "usa_fta", dialect: "multi", hls_url: "https://example.org/cbs.m3u8", native_ok: true, browser_ok: true },
      { id: "NBCNewsNOW.us", name_en: "NBC News NOW", category: "news", pack_id: "usa_fta", dialect: "multi", hls_url: "https://example.org/nbc.m3u8", native_ok: true, browser_ok: true },
    ],
  },
  {
    id: "uk_british_fta",
    channels: [
      { id: "BBCNews.uk", name_en: "BBC News", category: "news", pack_id: "uk_british_fta", dialect: "multi", hls_url: "https://example.org/bbc.m3u8", native_ok: true, browser_ok: true },
      { id: "BBCEarth.uk", name_en: "BBC Earth", category: "documentary", pack_id: "uk_british_fta", dialect: "multi", hls_url: "https://example.org/bbcearth.m3u8", native_ok: true, browser_ok: true },
    ],
  },
  {
    id: "world_news_kids_docs",
    channels: [
      { id: "NBCNewsNOW.us", name_en: "NBC News NOW", category: "world", pack_id: "world_news_kids_docs", dialect: "multi", hls_url: "https://example.org/nbc-world.m3u8", native_ok: true, browser_ok: true },
    ],
  },
];

describe("Regional Starter Packs & Per-Device Main Pack Switcher", () => {
  it("classifies all 17 world regions and resolves pack mappings symmetrically", () => {
    assert.deepEqual(CHANNEL_REGION_ORDER, [
      "kurdish", "arabic", "iran", "turkish", "nordic", "eu", "usa", "british",
      "canada", "latam", "eastern_eu", "east_asia", "south_asia", "southeast_asia", "africa", "oceania",
      "world",
    ]);
    assert.equal(classifyChannelRegion(SAMPLE_CORE[0]), "kurdish");
    assert.equal(classifyChannelRegion(SAMPLE_PACKS[0].channels[0]), "arabic");
    assert.equal(classifyChannelRegion(SAMPLE_PACKS[1].channels[0]), "nordic");
    assert.equal(classifyChannelRegion(SAMPLE_PACKS[2].channels[0]), "eu");
    assert.equal(classifyChannelRegion(SAMPLE_PACKS[3].channels[0]), "usa");
    assert.equal(classifyChannelRegion(SAMPLE_PACKS[4].channels[0]), "british");
    assert.equal(classifyChannelRegion(SAMPLE_PACKS[5].channels[0]), "world");

    assert.equal(packIdForRegion("kurdish"), null);
    assert.equal(packIdForRegion("nordic"), "nordic_fta");
    assert.equal(packIdForRegion("canada"), "canada_fta");
    assert.equal(packIdForRegion("east_asia"), "east_asia_fta");
    assert.equal(packIdForRegion("oceania"), "oceania_fta");
    assert.equal(regionForPackId("uk_british_fta"), "british");
    assert.equal(regionForPackId("latam_fta"), "latam");
    assert.equal(regionForPackId("africa_fta"), "africa");
    assert.equal(normalizeMainRegion("invalid"), "kurdish");
    assert.deepEqual(orderRegionsWithMain(["kurdish", "arabic", "nordic"], "nordic"), ["nordic", "kurdish", "arabic"]);
  });

  it("promotes the selected Main pack to #01 in mergeAllChannels and preserves pack_id on shared channels", () => {
    const enabled = new Set(["arabic_mbc_iraq", "nordic_fta", "usa_fta", "world_news_kids_docs"]);
    const nordicMain = mergeAllChannels(SAMPLE_CORE, SAMPLE_PACKS, enabled, [], [], "nordic");
    assert.equal(nordicMain[0].id, "YleTV1.fi");
    assert.equal(classifyChannelRegion(nordicMain[0]), "nordic");
    assert.equal(listPresentChannelRegions(nordicMain, "nordic")[0], "nordic");

    // When USA is Main and World is also enabled, shared NBCNewsNOW.us keeps pack_id = usa_fta
    const usaMain = mergeAllChannels(SAMPLE_CORE, SAMPLE_PACKS, enabled, [], [], "usa");
    assert.equal(usaMain[0].id, "ABCNewsLive1.us");
    const nbc = usaMain.find((c) => c.id === "NBCNewsNOW.us");
    assert.equal(nbc.pack_id, "usa_fta");
    assert.equal(classifyChannelRegion(nbc), "usa");

    // prioritizeChannelsByMainRegion stably hoists chosen region
    const euFirst = prioritizeChannelsByMainRegion([...SAMPLE_CORE, ...SAMPLE_PACKS[2].channels], "eu");
    assert.equal(euFirst[0].id, "ZDF.de");
  });

  it("pins Main-region channels ahead of seeded Kurdish favorites when Main is switched", () => {
    const enabled = new Set(["arabic_mbc_iraq", "nordic_fta"]);
    const merged = mergeAllChannels(SAMPLE_CORE, SAMPLE_PACKS, enabled, [], [], "nordic");
    const favs = new Set(["RudawTV.iq", "DRTV.dk"]);

    const list = filterChannelList(merged, {
      favorites: favs,
      favoritesOnly: false,
      browserReadyOnly: false,
      dialect: "all",
      category: "all",
      query: "",
      pinFavorites: true,
      mainRegion: "nordic",
      canPlayHls: () => true,
    });
    assert.equal(list[0].id, "DRTV.dk", "Favorite inside active Main region must be #01");
    assert.equal(list[1].id, "YleTV1.fi", "Other Main-region channels must follow ahead of non-Main favorites");
    assert.equal(list[4].id, "RudawTV.iq", "Non-Main favorite appears after Main-region block");
  });

  it("adapts Cinema Hero tiles, 2x2 Multi-View defaults, and Browse Wall sections to Main region", () => {
    const enabled = new Set(["arabic_mbc_iraq", "nordic_fta", "uk_british_fta"]);
    const merged = mergeAllChannels(SAMPLE_CORE, SAMPLE_PACKS, enabled, [], [], "nordic");

    const heroTiles = cinemaStageSelectFlagshipTiles(merged, new Set(["RudawTV.iq"]), "", 4, "nordic");
    assert.equal(heroTiles[0].id, "YleTV1.fi");
    assert.ok(heroTiles.every((c) => classifyChannelRegion(c) === "nordic"));

    const mvSlots = multiviewResolveSlots(merged, [], {
      topViewedIds: ["RudawTV.iq"],
      favoriteIds: ["Kurdistan24.iq"],
      mainRegion: "nordic",
    });
    assert.deepEqual(
      mvSlots.map((c) => c.id),
      ["YleTV1.fi", "DRTV.dk", "RUV.is", "ExpressenTV.se"]
    );
    assert.ok(getRegionFlagshipIds("british").includes("BBCNews.uk"));

    const wallSections = channelWallGroupChannels(merged, { mainRegion: "nordic" });
    assert.equal(wallSections[0].id, "nordic");
  });

  it("persists Main region in localStorage, round-trips v2 JSON backup, and matches regional search keywords", () => {
    const store = new Map();
    const prev = globalThis.localStorage;
    globalThis.localStorage = {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => { store.set(k, String(v)); },
    };
    try {
      assert.equal(userPrefsLoadMainRegion(), "kurdish");
      userPrefsSaveMainRegion("british");
      assert.equal(userPrefsLoadMainRegion(), "british");
    } finally {
      if (prev === undefined) { delete globalThis.localStorage; } else { globalThis.localStorage = prev; }
    }

    const json = exportCustomBackup({
      enabledPacks: ["uk_british_fta"],
      customChannels: [],
      remoteSyncUrl: "",
      mainRegion: "british",
    });
    const parsed = parseCustomBackup(json);
    assert.equal(parsed.mainRegion, "british");

    assert.equal(matchesChannelQuery(SAMPLE_PACKS[1].channels[0], "nordic"), true);
    assert.equal(matchesChannelQuery(SAMPLE_PACKS[1].channels[0], "suomi"), true);
    assert.equal(matchesChannelQuery(SAMPLE_PACKS[2].channels[0], "europe"), true);
    assert.equal(matchesChannelQuery(SAMPLE_PACKS[3].channels[0], "america"), true);
    assert.equal(matchesChannelQuery(SAMPLE_PACKS[4].channels[0], "british"), true);
  });
});
