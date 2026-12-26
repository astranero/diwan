import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  isAllowedCustomUrl,
  parseM3uPlaylist,
  probeHlsInBrowser,
  probeM3uBatch,
  exportCustomBackup,
  parseCustomBackup,
} from "../web/stream-probe.js";
import {
  DEFAULT_ENABLED_PACKS,
  fetchRemoteSyncChannels,
  loadEnabledPacks,
  mergeAllChannels,
  mountChannelManager,
  saveEnabledPacks,
} from "../web/custom-channels.js";
import { matchesChannelQuery } from "../web/normalize.js";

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

  it("localizes modal tabs, switches, category labels, M3U <progress>, ARIA tablist & focus restore in ckb/kmr", () => {
    const docListeners = new Map();
    const makeEl = (tag) => {
      const listeners = new Map();
      const attrs = new Map();
      const classes = new Set();
      const el = {
        tagName: tag.toUpperCase(),
        children: [],
        dataset: {},
        textContent: "",
        placeholder: "",
        value: "",
        hidden: false,
        disabled: false,
        get className() { return [...classes].join(" "); },
        set className(val) {
          classes.clear();
          for (const tok of String(val || "").split(/\s+/).filter(Boolean)) { classes.add(tok); }
        },
        setAttribute(k, v) { attrs.set(k, String(v)); },
        getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
        appendChild(c) { el.children.push(c); return c; },
        append(...nodes) { for (const n of nodes) { el.appendChild(n); } },
        replaceChildren(...nodes) { el.children = []; for (const n of nodes) { el.appendChild(n); } },
        contains(t) { return t === el || el.children.some((c) => c.contains?.(t)); },
        querySelectorAll(sel) {
          const out = [];
          const cls = sel.startsWith(".") ? sel.slice(1) : "";
          const walk = (n) => {
            for (const c of n.children) {
              const hit =
                (cls && c.className.split(" ").includes(cls)) ||
                (sel === '[role="tab"]' && c.getAttribute("role") === "tab") ||
                (sel.startsWith("[data-tab-id=") && sel.includes(`"${c.dataset.tabId}"`)) ||
                (sel.includes("button") && ["BUTTON", "INPUT", "SELECT", "TEXTAREA"].includes(c.tagName));
              if (hit) { out.push(c); }
              walk(c);
            }
          };
          walk(el);
          return out;
        },
        querySelector(sel) { return el.querySelectorAll(sel)[0] || null; },
        addEventListener(type, fn) {
          if (!listeners.has(type)) { listeners.set(type, []); }
          listeners.get(type).push(fn);
        },
        dispatch(type, evt = {}) { for (const fn of listeners.get(type) || []) { fn(evt); } },
        focus() { globalThis.document.activeElement = el; },
      };
      return el;
    };

    const prevDoc = globalThis.document;
    globalThis.document = {
      documentElement: { dir: "rtl" },
      activeElement: null,
      createElement: makeEl,
      addEventListener(t, fn) {
        if (!docListeners.has(t)) { docListeners.set(t, new Set()); }
        docListeners.get(t).add(fn);
      },
      removeEventListener(t, fn) { docListeners.get(t)?.delete(fn); },
    };

    try {
      const rootEl = makeEl("div");
      const triggerEl = makeEl("button");
      triggerEl.focus();
      const mgr = mountChannelManager({
        rootEl,
        triggerEl,
        getLang: () => "ckb",
        getStarterPacks: () => [{ id: "p1", name_ckb: "پاکێجی یەکەم", description_ckb: "کەناڵە خۆڕاییەکان", channels: [{ id: "A" }] }],
        getEnabledPacks: () => new Set(),
        getCustomChannels: () => [{ id: "C1", name_en: "My TV", category: "news" }],
        getRemoteSyncUrl: () => "",
        onTogglePack: () => {},
        onAddCustomChannels: () => {},
        onRemoveCustom: () => {},
        onSaveRemoteSync: async () => 0,
        onRestoreBackup: async () => {},
      });

      mgr.open();
      assert.equal(mgr.isOpen(), true);
      const sw = rootEl.querySelector(".ktv-switch");
      assert.ok(sw && sw.getAttribute("role") === "switch", "Starter pack toggle must be CSS switch");

      // Switch to URL tab -> check localized Sorani placeholder & localized category option ("هەواڵ")
      const tabs = rootEl.querySelectorAll('[role="tab"]');
      assert.equal(tabs.length, 5);
      tabs[2].dispatch("click");
      const sel = rootEl.querySelector(".filter-select");
      assert.ok(sel.children.some((o) => o.textContent === "هەواڵ"), "Category options must be localized in Sorani");
      const nameInput = rootEl.querySelector(".search-input");
      assert.ok(nameInput.placeholder.includes("ناوی کەناڵ"));

      // Switch to M3U tab -> check semantic <progress class="m3u-progress">
      rootEl.querySelectorAll('[role="tab"]')[3].dispatch("click");
      const prog = rootEl.querySelector(".m3u-progress");
      assert.ok(prog && prog.tagName === "PROGRESS");

      // Escape closes modal and restores focus to trigger button
      for (const fn of [...(docListeners.get("keydown") || [])]) {
        fn({ key: "Escape", preventDefault() {} });
      }
      assert.equal(mgr.isOpen(), false);
      assert.equal(globalThis.document.activeElement, triggerEl);
    } finally {
      if (prevDoc === undefined) { delete globalThis.document; } else { globalThis.document = prevDoc; }
    }
  });

  it("enables arabic_mbc_iraq and nordic_fta by default, respects explicit opt-out, orders Kurdish first, and searches Aljazeera/al-arabia/hadass", () => {
    const store = new Map();
    const prevStorage = globalThis.localStorage;
    globalThis.localStorage = {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => { store.set(k, String(v)); },
    };

    try {
      // Fresh user with no saved preference gets arabic + iran + turkish + nordic enabled by default
      const defaults = loadEnabledPacks();
      assert.deepEqual([...defaults], DEFAULT_ENABLED_PACKS);
      assert.equal(defaults.has("arabic_mbc_iraq"), true);
      assert.equal(defaults.has("iran_persian_fta"), true);
      assert.equal(defaults.has("turkish_fta"), true);
      assert.equal(defaults.has("nordic_fta"), true);

      // Corrupted storage falls back to default packs; returning pre-v3 storage auto-enables Iran & Turkish once
      store.set("kurdish_tv_enabled_packs", "{bad-json");
      assert.equal(loadEnabledPacks().has("arabic_mbc_iraq"), true);
      assert.equal(loadEnabledPacks().has("iran_persian_fta"), true);
      assert.equal(loadEnabledPacks().has("turkish_fta"), true);
      assert.equal(loadEnabledPacks().has("nordic_fta"), true);
      store.clear();
      store.set("kurdish_tv_enabled_packs", "[]");
      const migrated = loadEnabledPacks();
      assert.equal(migrated.has("arabic_mbc_iraq"), true, "Pre-migration empty storage should enable Arabic pack once");
      assert.equal(migrated.has("iran_persian_fta"), true, "Pre-v3 storage should enable Iranian/Persian pack once");
      assert.equal(migrated.has("turkish_fta"), true, "Pre-v3 storage should enable Turkish pack once");
      assert.equal(migrated.has("nordic_fta"), true, "Pre-v2 storage should enable Nordic pack once");
      // Explicit opt-out after migration is respected permanently
      saveEnabledPacks(new Set());
      assert.deepEqual([...loadEnabledPacks()], []);
      saveEnabledPacks(new Set(["arabic_mbc_iraq", "turkish_fta"]));
      assert.deepEqual([...loadEnabledPacks()], ["arabic_mbc_iraq", "turkish_fta"]);

      // Reset to fresh open and verify real bundled catalog + starter packs
      store.clear();
      const dataDir = path.resolve(import.meta.dirname, "../web/data");
      const catalog = JSON.parse(fs.readFileSync(path.join(dataDir, "catalog.json"), "utf-8"));
      const packsPayload = JSON.parse(fs.readFileSync(path.join(dataDir, "starter-packs.json"), "utf-8"));
      const merged = mergeAllChannels(catalog.channels, packsPayload.packs, loadEnabledPacks(), []);

      assert.ok(catalog.channels.length >= 30, "Core catalog should have at least 30 live Kurdish channels");
      assert.equal(new Set(merged.map((c) => c.id)).size, merged.length, "Merged channels must have zero duplicate IDs");
      assert.deepEqual(
        merged.slice(0, catalog.channels.length).map((c) => c.id),
        catalog.channels.map((c) => c.id),
        "Kurdish core channels must stay ordered first when Main is kurdish"
      );

      const ids = new Set(merged.map((c) => c.id));
      for (const expectedId of ["NRTTV.iq", "AlJazeeraArabic.qa", "AlArabiya.ae", "AlHadath.sa", "BBCArabic.uk", "DWArabic.de", "France24AR.fr", "MBC1.ae"]) {
        assert.equal(ids.has(expectedId), true, `Expected ${expectedId} visible by default`);
      }

      const arabicPack = packsPayload.packs.find((p) => p.id === "arabic_mbc_iraq");
      assert.ok(arabicPack && arabicPack.channels.length >= 40, "Expanded Arabic pack should have >= 40 live channels");
      for (const newPackId of ["nordic_fta", "eu_fta", "usa_fta", "uk_british_fta"]) {
        const pack = packsPayload.packs.find((p) => p.id === newPackId);
        assert.ok(pack && pack.channels.length >= 10, `Optional pack ${newPackId} must contain >= 10 live channels`);
      }

      // Search queries: Latin variants, Sorani variants, Arabic script & regional tokens
      const findIds = (q) => merged.filter((ch) => matchesChannelQuery(ch, q)).map((ch) => ch.id);
      assert.ok(findIds("Aljazeera").includes("AlJazeeraArabic.qa"));
      assert.ok(findIds("الجزيرة").includes("AlJazeeraArabic.qa"));
      assert.ok(findIds("al-arabia").includes("AlArabiya.ae"));
      assert.ok(findIds("العربية").includes("AlArabiya.ae"));
      assert.ok(findIds("عەرەبیە").includes("AlArabiya.ae"));
      assert.equal(findIds("alarabiya").includes("TRTArabi.tr"), false, "alarabiya search must not falsely match TRT Arabi");
      assert.ok(findIds("hadass").includes("AlHadath.sa"));
      assert.ok(findIds("الحدث").includes("AlHadath.sa"));
      assert.ok(findIds("فرانس 24").includes("France24AR.fr"));
      assert.ok(findIds("دويتشه فيله").includes("DWArabic.de"));
      assert.ok(findIds("mecca").includes("MakkahQuranTV.sa"));
      assert.ok(findIds("medina").includes("MadinahSunnahTV.sa"));
      assert.equal(findIds("arabic").length, arabicPack.channels.length, "Searching 'arabic' must match all Arabic pack channels");
      assert.equal(findIds("عەرەبی").length, arabicPack.channels.length, "Searching 'عەرەبی' must match all Arabic pack channels");
      assert.equal(findIds("عربي").length, arabicPack.channels.length, "Searching 'عربي' must match all Arabic pack channels");
    } finally {
      if (prevStorage === undefined) { delete globalThis.localStorage; } else { globalThis.localStorage = prevStorage; }
    }
  });
});
