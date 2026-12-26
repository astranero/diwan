import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import { parseM3uPlaylist } from "../web/stream-probe.js";
import {
  worldDirBuildPlaylistUrl,
  worldDirFilterItems,
  worldDirImportList,
  worldDirLoadIndex,
  worldDirResetCache,
  worldDirSanitizeIndex,
} from "../web/world-directory.js";

describe("On-Demand World Lists Directory & #EXTVLCOPT Filter", () => {
  it("builds safe iptv-org URLs across all 4 scopes while rejecting blocked/traversal targets", () => {
    assert.equal(worldDirBuildPlaylistUrl("countries", "JP"), "https://iptv-org.github.io/iptv/countries/jp.m3u");
    assert.equal(worldDirBuildPlaylistUrl("regions", "latam"), "https://iptv-org.github.io/iptv/regions/latam.m3u");
    assert.equal(worldDirBuildPlaylistUrl("categories", "news"), "https://iptv-org.github.io/iptv/categories/news.m3u");
    assert.equal(worldDirBuildPlaylistUrl("languages", "kur"), "https://iptv-org.github.io/iptv/languages/kur.m3u");

    assert.equal(worldDirBuildPlaylistUrl("countries", "ir"), "");
    assert.equal(worldDirBuildPlaylistUrl("categories", "xxx"), "");
    assert.equal(worldDirBuildPlaylistUrl("countries", "../etc/passwd"), "");
    assert.equal(worldDirBuildPlaylistUrl("evil", "jp"), "");
  });

  it("sanitizes world-index payloads and filters by name, code, or id", () => {
    const clean = worldDirSanitizeIndex({
      base_m3u: "https://iptv-org.github.io/iptv",
      countries: [
        { id: "jp", code: "JP", name: "Japan", count: 10 },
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
      languages: [{ id: "jpn", name: "Japanese", count: 12 }],
    });
    assert.deepEqual(clean.countries.map((c) => c.id), ["jp", "br"]);
    assert.deepEqual(clean.regions.map((r) => r.id), ["latam"]);
    assert.deepEqual(clean.categories.map((c) => c.id), ["news"]);

    assert.deepEqual(worldDirFilterItems(clean, "countries", "jap").map((c) => c.id), ["jp"]);
    assert.deepEqual(worldDirFilterItems(clean, "countries", "BR").map((c) => c.id), ["br"]);
    assert.deepEqual(worldDirFilterItems(clean, "languages", "japanese").map((l) => l.id), ["jpn"]);
  });

  it("strips #EXTVLCOPT header-locked entries, deduplicates existing URLs, and caps imported live count", async () => {
    const sampleM3u = [
      "#EXTM3U",
      '#EXTINF:-1 tvg-id="Locked.jp",Locked Stream',
      "#EXTVLCOPT:http-referrer=https://locked.example.jp/",
      "https://locked.example.jp/live.m3u8",
      '#EXTINF:-1 tvg-id="UaLocked.jp",UA Locked',
      "#EXTVLCOPT:http-user-agent=CustomTV/1.0",
      "https://ua.example.jp/live.m3u8",
      '#EXTINF:-1 tvg-id="Existing.jp",Already Added',
      "https://existing.example.jp/live.m3u8",
      '#EXTINF:-1 tvg-id="Good1.jp",Good One',
      "https://good1.example.jp/live.m3u8",
      '#EXTINF:-1 tvg-id="Good2.jp",Good Two',
      "https://good2.example.jp/live.m3u8",
      '#EXTINF:-1 tvg-id="Good3.jp",Good Three',
      "https://good3.example.jp/live.m3u8",
    ].join("\n");

    const parsed = parseM3uPlaylist(sampleM3u);
    assert.deepEqual(parsed.map((c) => c.id), ["Existing.jp", "Good1.jp", "Good2.jp", "Good3.jp"]);

    const imported = await worldDirImportList({ id: "jp", code: "JP", name: "Japan" }, "countries", {
      existingUrls: new Set(["https://existing.example.jp/live.m3u8"]),
      maxLive: 2,
      fetchFn: async () => ({ ok: true, status: 200, text: async () => sampleM3u }),
      probeBatch: async (cands) => ({ live: cands, dead: [] }),
    });
    assert.equal(imported.live.length, 2, "Must enforce maxLive cap");
    assert.equal(imported.live[0].id, "Good1.jp");
    assert.equal(imported.live[0].country, "JP");
    assert.equal(imported.live[1].id, "Good2.jp");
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
    assert.ok(built.countries.length >= 150, `Expected >=150 countries, got ${built.countries.length}`);
    assert.ok(built.regions.length >= 30);
    assert.ok(built.categories.length >= 20);
    assert.ok(!built.countries.some((c) => c.id === "ir"), "world-index.json must exclude IR");
    assert.ok(!built.categories.some((c) => c.id === "xxx"), "world-index.json must exclude xxx");
  });
});
