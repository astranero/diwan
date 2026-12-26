import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import { parseM3uPlaylist, probeM3uBatch } from "../web/stream-probe.js";
import { classifyChannelRegion, getRegionLabel, listPresentChannelRegions } from "../web/regions.js";
import { filterChannelList } from "../web/channel-grid.js";
import { channelWallGroupChannels } from "../web/channel-wall.js";
import { mergeAllChannels } from "../web/custom-channels.js";
import {
  worldDirBuildPlaylistUrl,
  worldDirFilterItems,
  worldDirGetActiveJobs,
  worldDirGroupId,
  worldDirImportList,
  worldDirLoadIndex,
  worldDirResetCache,
  worldDirSanitizeIndex,
  worldDirStartBackgroundJob,
  worldDirStopJob,
  worldDirSummarizeImportedGroups,
} from "../web/world-directory.js";

describe("On-Demand World Lists Directory, Full Probing & Per-Country Group Isolation", () => {
  it("builds safe iptv-org URLs and isolated group IDs across all 4 scopes while rejecting blocked/traversal targets", () => {
    assert.equal(worldDirBuildPlaylistUrl("countries", "IN"), "https://iptv-org.github.io/iptv/countries/in.m3u");
    assert.equal(worldDirBuildPlaylistUrl("regions", "latam"), "https://iptv-org.github.io/iptv/regions/latam.m3u");
    assert.equal(worldDirBuildPlaylistUrl("categories", "news"), "https://iptv-org.github.io/iptv/categories/news.m3u");
    assert.equal(worldDirBuildPlaylistUrl("languages", "kur"), "https://iptv-org.github.io/iptv/languages/kur.m3u");
    assert.equal(worldDirGroupId("countries", "IN"), "wl:countries:in");
    assert.equal(worldDirGroupId("regions", "EUR"), "wl:regions:eur");

    assert.equal(worldDirBuildPlaylistUrl("countries", "ir"), "");
    assert.equal(worldDirBuildPlaylistUrl("categories", "xxx"), "");
    assert.equal(worldDirBuildPlaylistUrl("countries", "../etc/passwd"), "");
    assert.equal(worldDirBuildPlaylistUrl("evil", "jp"), "");
  });

  it("sanitizes world-index payloads and filters by name, code, or id", () => {
    const clean = worldDirSanitizeIndex({
      base_m3u: "https://iptv-org.github.io/iptv",
      countries: [
        { id: "in", code: "IN", name: "India", count: 748 },
        { id: "ir", code: "IR", name: "Iran", count: 99 },
        { id: "br", code: "BR", name: "Brazil", count: 170 },
      ],
      regions: [
        { id: "latam", code: "LATAM", name: "Latin America", count: 1400 },
        { id: "int", code: "INT", name: "International", count: 500 },
      ],
      categories: [
        { id: "news", name: "News", count: 800 },
        { id: "xxx", name: "Adult", count: 12 },
      ],
      languages: [{ id: "hin", name: "Hindi", count: 220 }],
    });
    assert.deepEqual(clean.countries.map((c) => c.id), ["in", "br"]);
    assert.deepEqual(clean.regions.map((r) => r.id), ["latam"]);
    assert.deepEqual(clean.categories.map((c) => c.id), ["news"]);

    assert.deepEqual(worldDirFilterItems(clean, "countries", "ind").map((c) => c.id), ["in"]);
    assert.deepEqual(worldDirFilterItems(clean, "countries", "BR").map((c) => c.id), ["br"]);
    assert.deepEqual(worldDirFilterItems(clean, "languages", "hindi").map((l) => l.id), ["hin"]);
  });

  it("probes ALL streams in large lists (no 40-channel cap), skips #EXTVLCOPT, and supports Stop & Keep cancellation", async () => {
    const lines = ["#EXTM3U", '#EXTINF:-1 tvg-id="Locked.in",Locked', "#EXTVLCOPT:http-referrer=https://locked.in/", "https://locked.in/live.m3u8"];
    for (let i = 1; i <= 120; i += 1) {
      lines.push(`#EXTINF:-1 tvg-id="Ch${i}.in" group-title="News",India Channel ${i}`);
      lines.push(`https://stream${i}.example.in/live.m3u8`);
    }
    const bigM3u = lines.join("\n");
    assert.equal(parseM3uPlaylist(bigM3u).length, 120, "Must skip #EXTVLCOPT and parse all 120 clean streams");

    const full = await worldDirImportList({ id: "in", code: "IN", name: "India" }, "countries", {
      fetchFn: async () => ({ ok: true, status: 200, text: async () => bigM3u }),
      probeBatch: async (cands) => ({ live: cands, dead: [], cancelled: false }),
    });
    assert.equal(full.live.length, 120, "Must NOT cap India at 40 or 60 streams");
    assert.equal(full.groupId, "wl:countries:in");
    assert.equal(full.live[0].pack_id, "wl:countries:in");
    assert.equal(full.live[0].group_label, "India");
    assert.equal(full.live[0].id, "wl:countries:in::Ch1.in");

    // Cooperative cancellation stops early and keeps live streams found so far
    let stop = false;
    const cands = parseM3uPlaylist(bigM3u).slice(0, 20);
    const partial = await probeM3uBatch(cands, {
      concurrency: 1,
      isCancelled: () => stop,
      onProgress: (p) => { if (p.done >= 5) { stop = true; } },
      fetchFn: async (url) => ({
        ok: true, status: 200, url,
        headers: new Headers({ "content-type": url.endsWith(".m3u8") ? "application/vnd.apple.mpegurl" : "video/mp2t" }),
        text: async () => "#EXTM3U\n#EXTINF:4,\nseg.ts\n",
        arrayBuffer: async () => new Uint8Array([0x47, 0x40, 0x11]).buffer,
      }),
    });
    assert.equal(partial.cancelled, true);
    assert.equal(partial.live.length, 5);
  });

  it("runs probes in the background after modal closes, streams live batches immediately, and prevents duplicate jobs", async () => {
    worldDirResetCache();
    const lines = ["#EXTM3U"];
    for (let i = 1; i <= 15; i += 1) {
      lines.push(`#EXTINF:-1 tvg-id="Bg${i}.in",BG India ${i}`, `https://bg${i}.example.in/live.m3u8`);
    }
    const m3u = lines.join("\n");
    const batches = [];
    const saved = [];
    const ctx = {
      state: { isOpen: false, activeTab: "world" },
      opts: {
        getLang: () => "en",
        getCustomChannels: () => saved,
        onAddCustomChannels: (chunk) => { batches.push(chunk.length); saved.push(...chunk); },
      },
      setStatus: () => {},
      render: () => {},
    };
    const fakeProbeFetch = async (url) => ({
      ok: true, status: 200, url,
      headers: new Headers({ "content-type": url.endsWith(".m3u8") ? "application/vnd.apple.mpegurl" : "video/mp2t" }),
      text: async () => "#EXTM3U\n#EXTINF:4,\nseg.ts\n",
      arrayBuffer: async () => new Uint8Array([0x47, 0x40, 0x11]).buffer,
    });
    const job1 = worldDirStartBackgroundJob({ id: "in", code: "IN", name: "India" }, "countries", ctx, {
      concurrency: 2,
      fetchFn: async (url) => (url.endsWith("/countries/in.m3u")
        ? { ok: true, status: 200, text: async () => m3u }
        : fakeProbeFetch(url)),
      probeBatch: (cands, o) => probeM3uBatch(cands, { ...o, fetchFn: fakeProbeFetch }),
    });
    const job2 = worldDirStartBackgroundJob({ id: "in", code: "IN", name: "India" }, "countries", ctx);
    assert.equal(job1, job2, "Clicking the same country while running must reuse active background job");
    assert.equal(worldDirGetActiveJobs().length, 1);

    await job1.promise;
    assert.equal(worldDirGetActiveJobs().length, 0, "Completed job must clear from active registry");
    assert.equal(saved.length, 15, "All 15 channels must save even with modal closed");
    assert.ok(batches.length >= 2, `Expected incremental batches while probing, got ${batches.length}`);
    assert.equal(batches[0], 1, "First live channel must flush immediately so chip appears right away");
    assert.equal(worldDirStopJob("wl:countries:in"), false);
  });

  it("packages India and other countries/regions into isolated groups that NEVER contaminate Kurdish or collide with built-in packs", () => {
    const coreKurdish = [
      { id: "RudawTV.iq", name_en: "Rudaw TV", category: "news", dialect: "ckb", hls_url: "https://rudaw.example/live.m3u8" },
      { id: "Kurdistan24.iq", name_en: "Kurdistan 24", category: "news", dialect: "ckb", hls_url: "https://k24.example/live.m3u8" },
    ];
    const starterPacks = [
      {
        id: "south_asia_fta",
        channels: [
          { id: "ABPNews.in", name_en: "ABP News", category: "news", pack_id: "south_asia_fta", dialect: "multi", hls_url: "https://abp.example/live.m3u8" },
        ],
      },
    ];
    const importedCustom = [
      { id: "wl:countries:in::ABPNews.in", name_en: "ABP News", category: "news", country: "IN", pack_id: "wl:countries:in", group_label: "India", dialect: "multi", custom: true, hls_url: "https://abp.example/live.m3u8" },
      { id: "wl:countries:in::DDNews.in", name_en: "DD News", category: "general", country: "IN", pack_id: "wl:countries:in", group_label: "India", dialect: "multi", custom: true, hls_url: "https://ddnews.example/live.m3u8" },
      { id: "wl:regions:eur::Arte.fr", name_en: "Arte", category: "culture", pack_id: "wl:regions:eur", group_label: "Europe", dialect: "multi", custom: true, hls_url: "https://arte.example/live.m3u8" },
      { id: "custom.Manual.1", name_en: "Manual URL", category: "news", dialect: "multi", custom: true, hls_url: "https://manual.example/live.m3u8" },
    ];

    const merged = mergeAllChannels(coreKurdish, starterPacks, new Set(["south_asia_fta"]), importedCustom, [], "kurdish");
    assert.equal(merged.length, 7, "Namespaced India channels must not conflict with built-in south_asia_fta or Kurdish");

    // Kurdish filter contains ONLY Kurdish channels — ZERO Indian/European/Custom contamination
    const kurdishOnly = filterChannelList(merged, {
      favorites: new Set(), favoritesOnly: false, browserReadyOnly: false,
      dialect: "all", category: "kurdish", query: "", pinFavorites: false, mainRegion: "kurdish", canPlayHls: () => true,
    });
    assert.deepEqual(kurdishOnly.map((c) => c.id), ["RudawTV.iq", "Kurdistan24.iq"]);

    // India filter contains ONLY India's group channels
    const indiaOnly = filterChannelList(merged, {
      favorites: new Set(), favoritesOnly: false, browserReadyOnly: false,
      dialect: "all", category: "wl:countries:in", query: "", pinFavorites: false, mainRegion: "kurdish", canPlayHls: () => true,
    });
    assert.deepEqual(indiaOnly.map((c) => c.id), ["wl:countries:in::ABPNews.in", "wl:countries:in::DDNews.in"]);
    assert.equal(getRegionLabel("wl:countries:in", "en"), "India");
    assert.equal(classifyChannelRegion(importedCustom[3]), "custom");

    // Discovery regions list includes India, Europe, South Asia, Kurdish, and Custom separately
    const regions = listPresentChannelRegions(merged, "kurdish");
    assert.ok(regions.includes("wl:countries:in"));
    assert.ok(regions.includes("wl:regions:eur"));
    assert.ok(regions.includes("custom"));

    // Browse Wall puts India in its own section — zero Indian channels in Kurdish News/General
    const wallSections = channelWallGroupChannels(merged, { mainRegion: "kurdish" });
    const kurdishNews = wallSections.find((s) => s.id === "kurdishNews");
    const indiaSec = wallSections.find((s) => s.id === "wl:countries:in");
    assert.deepEqual(kurdishNews.channels.map((c) => c.id), ["RudawTV.iq", "Kurdistan24.iq"]);
    assert.deepEqual(indiaSec.channels.map((c) => c.id), ["wl:countries:in::ABPNews.in", "wl:countries:in::DDNews.in"]);

    // Imported group summary lists Europe & India cleanly (excluding single manual URLs)
    assert.deepEqual(worldDirSummarizeImportedGroups(importedCustom), [
      { id: "wl:regions:eur", name: "Europe", count: 1 },
      { id: "wl:countries:in", name: "India", count: 2 },
    ]);

    // India can even be promoted to ★ Main without errors
    const indiaMain = mergeAllChannels(coreKurdish, starterPacks, new Set(["south_asia_fta"]), importedCustom, [], "wl:countries:in");
    assert.equal(indiaMain[0].pack_id, "wl:countries:in");
  });

  it("loads local world-index.json with fallback to iptv-org countries API and validates built web/data/world-index.json", async () => {
    worldDirResetCache();
    const fallbackIdx = await worldDirLoadIndex(async (url) => {
      if (url.includes("world-index.json")) {
        return { ok: false, status: 404 };
      }
      return {
        ok: true,
        status: 200,
        json: async () => [{ code: "FI", name: "Finland" }, { code: "IR", name: "Iran" }],
      };
    });
    assert.deepEqual(fallbackIdx.countries.map((c) => c.id), ["fi"]);
    worldDirResetCache();

    const builtPath = path.resolve(import.meta.dirname, "../web/data/world-index.json");
    const built = JSON.parse(fs.readFileSync(builtPath, "utf-8"));
    assert.ok(built.countries.length >= 240, `Expected >=240 countries (all non-blocked), got ${built.countries.length}`);
    assert.ok(built.countries.some((c) => c.id === "ee" && c.name === "Estonia"), "world-index.json must include Estonia (ee)");
    assert.ok(built.countries.some((c) => c.id === "pk" && c.name === "Pakistan"), "world-index.json must include Pakistan (pk)");
    assert.ok(built.regions.length >= 30);
    assert.ok(built.categories.length >= 20);
    assert.ok(!built.countries.some((c) => c.id === "ir"), "world-index.json must exclude IR");
    assert.ok(!built.categories.some((c) => c.id === "xxx"), "world-index.json must exclude xxx");
  });

  it("supports >=250 items without 180 truncation, A-Z sorting, fallback cache retry, and no-referrer probing", async () => {
    const synthetic = {
      countries: Array.from({ length: 250 }, (_, i) => ({
        id: `c${String(i).padStart(3, "0")}`,
        code: `C${i}`,
        name: i === 249 ? "Zimbabwe" : i === 248 ? "Estonia" : `Country ${String(250 - i).padStart(3, "0")}`,
        count: i === 248 ? 0 : 250 - i,
      })),
    };
    const allItems = worldDirFilterItems(synthetic, "countries", "");
    assert.equal(allItems.length, 250, "Default limit must accommodate all 249+ countries without 180-item truncation");

    const alphaItems = worldDirFilterItems(synthetic, "countries", "", 300, "alpha");
    assert.equal(alphaItems[alphaItems.length - 1].name, "Zimbabwe");
    assert.ok(alphaItems.some((c) => c.name === "Estonia" && c.count === 0));

    // Fallback load must NOT permanently stick if ./data/world-index.json succeeds on retry
    worldDirResetCache();
    let failLocal = true;
    const fetcher = async (url) => {
      if (url.includes("world-index.json")) {
        if (failLocal) { return { ok: false, status: 503 }; }
        return { ok: true, status: 200, json: async () => ({ countries: [{ id: "ee", code: "EE", name: "Estonia", count: 18 }] }) };
      }
      return { ok: true, status: 200, json: async () => [{ code: "EE", name: "Estonia" }] };
    };
    const first = await worldDirLoadIndex(fetcher);
    assert.equal(first.countries[0].count, 0);
    failLocal = false;
    const retried = await worldDirLoadIndex(fetcher);
    assert.equal(retried.countries[0].count, 18, "Fallback index must not permanently shadow a recovered local world-index.json");
    worldDirResetCache();

    // stream-probe.js must strip Referer on probe requests so Referer-sensitive CDNs are not falsely dropped
    const probeSrc = fs.readFileSync(path.resolve(import.meta.dirname, "../web/stream-probe.js"), "utf-8");
    assert.ok(probeSrc.includes('referrerPolicy: "no-referrer"'), "stream-probe.js must pass referrerPolicy: 'no-referrer'");
  });
});
