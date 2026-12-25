import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  isAllowedCustomUrl,
  parseM3uPlaylist,
  probeHlsInBrowser,
  probeM3uBatch,
  exportCustomBackup,
  parseCustomBackup,
} from "../web/stream-probe.js";
import { mergeAllChannels, fetchRemoteSyncChannels } from "../web/custom-channels.js";

function makeFakeResponse({ ok = true, status = 200, url = "", text = "", bytes = null, contentType = "video/mp2t" }) {
  return {
    ok,
    status,
    url,
    headers: {
      get(name) {
        return name.toLowerCase() === "content-type" ? contentType : null;
      },
    },
    async text() {
      return text;
    },
    async arrayBuffer() {
      return (bytes || new Uint8Array([0x47, 0x40, 0x11, 0x10])).buffer;
    },
  };
}

describe("In-app + Add Channels CORS-safe 3-hop probe, M3U live-only import & XSS safety", () => {
  it("enforces HTTPS-only and IRIB/broken-relay blocklist on custom URLs", () => {
    assert.equal(isAllowedCustomUrl("https://live.rudaw.net/hls/rudaw-tv/master.m3u8"), true);
    assert.equal(isAllowedCustomUrl("http://54.36.110.140/live3/live3.m3u8"), false);
    assert.equal(isAllowedCustomUrl("javascript:alert(1)"), false);
    assert.equal(isAllowedCustomUrl("file:///etc/passwd"), false);
    assert.equal(isAllowedCustomUrl("https://ncdn.telewebion.ir/live/index.m3u8"), false);
    assert.equal(isAllowedCustomUrl("https://dash4.antik.sk/live/test/playlist.m3u8"), false);
    assert.equal(isAllowedCustomUrl("https://ava002.xyz/live/index.m3u8"), false);
  });

  it("runs a CORS-safe 3-hop + demuxed audio probe without preflight-breaking Range headers", async () => {
    const seenOptions = [];
    const master = [
      "#EXTM3U",
      '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud",DEFAULT=YES,URI="audio/index.m3u8"',
      '#EXT-X-STREAM-INF:BANDWIDTH=2500000,CODECS="avc1.640028,mp4a.40.2",AUDIO="aud"',
      "video/index.m3u8",
    ].join("\n");
    const vidPl = "#EXTM3U\n#EXTINF:4,\nv1.ts\n";
    const audPl = "#EXTM3U\n#EXTINF:4,\na1.aac\n";

    const fakeFetch = async (url, opts) => {
      seenOptions.push({ url, opts });
      assert.equal(opts.headers, undefined, "Must not send custom Range headers that trigger CORS preflight");
      if (url.endsWith("master.m3u8")) {
        return makeFakeResponse({ url, text: master, contentType: "application/vnd.apple.mpegurl" });
      }
      if (url.endsWith("video/index.m3u8")) {
        return makeFakeResponse({ url, text: vidPl, contentType: "application/vnd.apple.mpegurl" });
      }
      if (url.endsWith("audio/index.m3u8")) {
        return makeFakeResponse({ url, text: audPl, contentType: "application/vnd.apple.mpegurl" });
      }
      return makeFakeResponse({ url, bytes: new Uint8Array([0x47, 0x40, 0x11, 0x10]) });
    };

    const res = await probeHlsInBrowser("https://cdn.example.org/live/master.m3u8", { fetchFn: fakeFetch });
    assert.equal(res.ok, true);
    assert.equal(res.variantCount, 1);
    assert.equal(seenOptions.length, 5);
  });

  it("rejects HEVC-only and dead/HTML streams in browser probe", async () => {
    const hevcMaster = '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=9000000,CODECS="hvc1.1.6.L120.90"\nuhd.m3u8\n';
    const hevcRes = await probeHlsInBrowser("https://cdn.example.org/hevc.m3u8", {
      fetchFn: async (url) => makeFakeResponse({ url, text: hevcMaster }),
    });
    assert.equal(hevcRes.ok, false);
    assert.equal(hevcRes.status, "hevc_only_unsupported");

    const htmlSegRes = await probeHlsInBrowser("https://cdn.example.org/html.m3u8", {
      fetchFn: async (url) => {
        if (url.endsWith(".m3u8")) {
          return makeFakeResponse({ url, text: "#EXTM3U\n#EXTINF:4,\nseg.ts\n" });
        }
        return makeFakeResponse({
          url,
          bytes: new TextEncoder().encode("<!DOCTYPE html><html>blocked</html>"),
          contentType: "application/octet-stream",
        });
      },
    });
    assert.equal(htmlSegRes.ok, false);
    assert.equal(htmlSegRes.status, "segment_html_payload");
  });

  it("imports ONLY verified LIVE streams from M3U playlists and preserves raw text safely", async () => {
    const m3u = [
      "#EXTM3U",
      '#EXTINF:-1 tvg-id="LiveA.iq" group-title="News",<img src=x onerror=alert(1)> Live A',
      "https://live-a.example.org/index.m3u8",
      '#EXTINF:-1 tvg-id="DeadB.iq" group-title="News",Dead B',
      "https://dead-b.example.org/index.m3u8",
      '#EXTINF:-1 tvg-id="Blocked.ir",Blocked IRIB',
      "https://ncdn.telewebion.ir/live.m3u8",
    ].join("\n");

    const parsed = parseM3uPlaylist(m3u);
    assert.equal(parsed.length, 2);
    assert.equal(parsed[0].name_en, "<img src=x onerror=alert(1)> Live A");

    const progress = [];
    const { live, dead } = await probeM3uBatch(parsed, {
      concurrency: 2,
      onProgress: (p) => progress.push(p),
      fetchFn: async (url) => {
        if (url.includes("dead-b")) {
          return makeFakeResponse({ ok: false, status: 404, url });
        }
        if (url.endsWith(".m3u8")) {
          return makeFakeResponse({ url, text: "#EXTM3U\n#EXTINF:4,\nseg.ts\n" });
        }
        return makeFakeResponse({ url });
      },
    });

    assert.equal(live.length, 1);
    assert.equal(live[0].id, "LiveA.iq");
    assert.equal(dead.length, 1);
    assert.equal(progress.length, 2);
  });

  it("round-trips JSON backups while filtering disallowed URLs and merges channels cleanly", async () => {
    const exported = exportCustomBackup({
      enabledPacks: ["arabic_mbc_iraq"],
      customChannels: [
        { id: "Good.iq", name_en: "Good TV", hls_url: "https://good.example.org/live.m3u8" },
        { id: "Evil.ir", name_en: "Evil", hls_url: "javascript:alert(1)" },
      ],
      remoteSyncUrl: "https://site.pages.dev/data/catalog.json?token=abc",
    });
    const restored = parseCustomBackup(exported);
    assert.deepEqual(restored.enabledPacks, ["arabic_mbc_iraq"]);
    assert.equal(restored.customChannels.length, 1);
    assert.equal(restored.customChannels[0].id, "Good.iq");

    const synced = await fetchRemoteSyncChannels("https://site.pages.dev/data/catalog.json?token=abc", async () => ({
      ok: true,
      status: 200,
      async json() {
        return {
          channels: [
            { id: "Synced1.iq", hls_url: "https://synced.example.org/live.m3u8", browser_ok: true },
            { id: "BadSync.ir", hls_url: "https://ncdn.telewebion.ir/live.m3u8", browser_ok: true },
          ],
        };
      },
    }));
    assert.equal(synced.length, 1);

    const merged = mergeAllChannels(
      [{ id: "Core.iq", hls_url: "https://stale-inline.example.org/old.m3u8" }],
      [{ id: "arabic_mbc_iraq", channels: [{ id: "MBC1.ae" }] }],
      new Set(["arabic_mbc_iraq"]),
      restored.customChannels,
      [...synced, { id: "Core.iq", hls_url: "https://fresh-remote.example.org/new.m3u8", browser_ok: true }]
    );
    assert.deepEqual(
      merged.map((c) => c.id),
      ["Core.iq", "MBC1.ae", "Synced1.iq", "Good.iq"]
    );
    assert.equal(
      merged[0].hls_url,
      "https://fresh-remote.example.org/new.m3u8",
      "Remote Auto-Sync must update matching stale bundled channel URLs"
    );

    // Malformed playlist line must fail gracefully without throwing uncaught TypeError.
    const badUriRes = await probeHlsInBrowser("https://cdn.example.org/bad.m3u8", {
      fetchFn: async (url) => makeFakeResponse({ url, text: "#EXTM3U\n#EXTINF:4,\nhttp://[::1\n" }),
    });
    assert.equal(badUriRes.ok, false);
    assert.equal(badUriRes.status, "no_segments");
  });
});
