import { describe, it, afterEach } from "node:test";
import assert from "node:assert/strict";
import { StreamPlayer } from "../web/player.js";

function createFakeDom(canPlayValue = "maybe") {
  const listeners = new Map();
  const videoEl = {
    hidden: true,
    src: "",
    canPlayType: () => canPlayValue,
    pause: () => {},
    load: () => {},
    play: () => Promise.resolve(),
    removeAttribute(attr) {
      if (attr === "src") {
        this.src = "";
      }
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) {
        listeners.set(type, new Set());
      }
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    emit(type) {
      for (const fn of [...(listeners.get(type) || [])]) {
        fn();
      }
    },
  };

  const youtubeHostEl = {
    hidden: true,
    children: [],
    replaceChildren(...nodes) {
      this.children = nodes;
    },
  };
  const statusEl = { hidden: true, textContent: "" };
  const castBtn = { hidden: true, addEventListener: () => {} };
  return { videoEl, youtubeHostEl, statusEl, castBtn };
}

function createFakeHlsClass(supported) {
  return class FakeHls {
    static Events = { MANIFEST_PARSED: "manifestParsed", ERROR: "error" };
    static isSupported() {
      return supported;
    }
    constructor() {
      this.loadedUrl = null;
      this.destroyed = false;
    }
    loadSource(url) {
      this.loadedUrl = url;
    }
    attachMedia() {}
    on() {}
    destroy() {
      this.destroyed = true;
    }
  };
}

const SAFARI_UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15";
const CHROME_UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36";

function setNavigatorUa(ua) {
  const prev = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  Object.defineProperty(globalThis, "navigator", { value: { userAgent: ua }, configurable: true });
  return () => {
    if (prev) {
      Object.defineProperty(globalThis, "navigator", prev);
    } else {
      delete globalThis.navigator;
    }
  };
}

describe("StreamPlayer browser capability, failover, and Cast initialization", () => {
  afterEach(() => {
    delete globalThis.Hls;
    delete globalThis.cast;
    delete globalThis.chrome;
    delete globalThis.__onGCastApiAvailable;
    delete globalThis.document;
  });

  it("blocks HTTP-only and expired-TLS HLS in Chrome even when canPlayType returns maybe", () => {
    globalThis.Hls = createFakeHlsClass(true);
    const dom = createFakeDom("maybe");
    const errors = [];
    const player = new StreamPlayer({ ...dom, onError: (k) => errors.push(k) });

    const medMuzik = {
      id: "MedMuzik.tr",
      hls_url: "http://54.36.110.140/live3/live3.m3u8",
      native_ok: true,
      browser_ok: false,
      probe_status: "ok",
    };
    const afarinBaxcha = {
      id: "AfarinBaxcha.iq",
      hls_url: "https://5dcabf026b188.streamlock.net/afarinTV/livestream/playlist.m3u8",
      native_ok: true,
      browser_ok: false,
      probe_status: "expired_tls_native_only",
    };

    assert.equal(player.canPlayHls(medMuzik), false);
    assert.equal(player.play(medMuzik), "native_only");
    assert.equal(player.canPlayHls(afarinBaxcha), false);
    assert.equal(player.play(afarinBaxcha), "native_only");
    assert.deepEqual(errors, ["nativeOnlyNote", "nativeOnlyNote"]);
  });

  it("falls back to YouTube iframe with strict-origin-when-cross-origin when HLS is down", () => {
    globalThis.Hls = createFakeHlsClass(true);
    globalThis.document = { createElement: (tag) => ({ tagName: tag }) };
    const dom = createFakeDom("maybe");
    const player = new StreamPlayer({ ...dom, onError: () => {} });

    const channel = {
      id: "Kurdistan24.iq",
      name_en: "Kurdistan 24",
      hls_url: "https://down.example.org/K24.m3u8",
      native_ok: false,
      browser_ok: false,
      probe_status: "hop1_invalid_503",
      youtube: { channel_id: "UC3RHl2mbrQbHeXdY15NmXZw", mode: "backup" },
    };

    assert.equal(player.play(channel), "youtube");
    assert.equal(dom.youtubeHostEl.hidden, false);
    assert.equal(dom.youtubeHostEl.children.length, 1);
    const iframe = dom.youtubeHostEl.children[0];
    assert.equal(iframe.referrerPolicy, "strict-origin-when-cross-origin");
    assert.ok(iframe.src.includes("channel=UC3RHl2mbrQbHeXdY15NmXZw"));
    assert.equal(iframe.allowFullscreen, undefined);
  });

  it("supports native-only Safari HTTPS HLS and fails over to backup_hls on video error", () => {
    globalThis.Hls = createFakeHlsClass(false);
    const dom = createFakeDom("maybe");
    const errors = [];
    const player = new StreamPlayer({ ...dom, onError: (k) => errors.push(k) });

    const channel = {
      id: "NoCorsHttps.iq",
      hls_url: "https://primary.example.org/live.m3u8",
      backup_hls: ["https://backup.example.org/live.m3u8"],
      native_ok: true,
      browser_ok: false,
      probe_status: "ok",
    };

    assert.equal(player.canPlayHls(channel), true);
    assert.equal(player.play(channel), "hls");
    assert.equal(dom.videoEl.src, "https://primary.example.org/live.m3u8");

    dom.videoEl.emit("error");
    assert.equal(dom.videoEl.src, "https://backup.example.org/live.m3u8");
    assert.equal(errors.length, 0);

    dom.videoEl.emit("error");
    assert.deepEqual(errors, ["streamError"]);
  });

  it("configures Google Cast even when Cast SDK loaded before StreamPlayer initialization", () => {
    let configuredOpts = null;
    globalThis.Hls = createFakeHlsClass(true);
    globalThis.chrome = { cast: { AutoJoinPolicy: { ORIGIN_SCOPED: "origin_scoped" } } };
    globalThis.cast = {
      framework: {
        CastContext: {
          getInstance: () => ({
            setOptions(opts) {
              configuredOpts = opts;
            },
          }),
        },
      },
    };
    const dom = createFakeDom("");
    const player = new StreamPlayer({ ...dom, onError: () => {} });
    assert.equal(configuredOpts?.receiverApplicationId, "CC1AD845");
    assert.equal(player.castConfigured, true);

    player.play({
      id: "RudawTV.iq",
      hls_url: "https://live.rudaw.net/hls/rudaw-tv/master.m3u8",
      native_ok: true,
      browser_ok: true,
      probe_status: "ok",
    });
    assert.equal(dom.castBtn.hidden, false);
  });

  it("handles NotAllowedError autoplay fallback with Unmute pill and explicit unmute()", async () => {
    globalThis.Hls = createFakeHlsClass(false);
    const dom = createFakeDom("maybe");
    dom.videoEl.muted = false;
    dom.videoEl.volume = 0;
    dom.videoEl.paused = true;
    let playAttempts = 0;
    dom.videoEl.play = () => {
      playAttempts += 1;
      if (playAttempts === 1) {
        const err = new Error("Autoplay blocked");
        err.name = "NotAllowedError";
        return Promise.reject(err);
      }
      dom.videoEl.paused = false;
      return Promise.resolve();
    };
    const unmuteBtn = { hidden: true, addEventListener: () => {} };
    const player = new StreamPlayer({ ...dom, unmuteBtn, onError: () => {} });

    player.play({
      id: "RudawTV.iq",
      hls_url: "https://live.rudaw.net/hls/rudaw-tv/master.m3u8",
      native_ok: true,
      browser_ok: true,
      probe_status: "ok",
    });
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(dom.videoEl.muted, true);
    assert.equal(unmuteBtn.hidden, false);
    assert.equal(dom.videoEl.disableRemotePlayback, false);

    player.unmute();
    assert.equal(dom.videoEl.muted, false);
    assert.equal(dom.videoEl.volume, 1);
    assert.equal(unmuteBtn.hidden, true);
  });

  it("prefers native Safari HLS over hls.js and configures hls.js with lowLatencyMode=false & audio recovery", () => {
    const createdConfigs = [];
    const callOrder = [];
    let errorCb = null;
    let recoverCalls = 0;
    let swapCalls = 0;

    globalThis.Hls = class TrackedHls {
      static Events = { MEDIA_ATTACHED: "mediaAttached", MANIFEST_PARSED: "manifestParsed", ERROR: "error" };
      static ErrorTypes = { MEDIA_ERROR: "mediaError" };
      static isSupported() {
        return true;
      }
      constructor(cfg) {
        createdConfigs.push(cfg);
      }
      on(evt, fn) {
        callOrder.push(`on:${evt}`);
        if (evt === "mediaAttached") {
          this._onAttached = fn;
        }
        if (evt === "error") {
          errorCb = fn;
        }
      }
      attachMedia() {
        callOrder.push("attachMedia");
        this._onAttached?.();
      }
      loadSource(url) {
        callOrder.push(`loadSource:${url}`);
      }
      recoverMediaError() {
        recoverCalls += 1;
      }
      swapAudioCodec() {
        swapCalls += 1;
      }
      destroy() {}
    };

    // Genuine Apple Safari (canPlayType === "maybe") prioritizes native HLS for AirPlay without forced crossOrigin
    const restoreSafari = setNavigatorUa(SAFARI_UA);
    try {
      const safariDom = createFakeDom("maybe");
      const safariPlayer = new StreamPlayer({ ...safariDom, onError: () => {} });
      safariPlayer.play({
        id: "RudawTV.iq",
        hls_url: "https://live.rudaw.net/hls/rudaw-tv/master.m3u8",
        native_ok: true,
        browser_ok: true,
        probe_status: "ok",
      });
      assert.equal(safariDom.videoEl.src, "https://live.rudaw.net/hls/rudaw-tv/master.m3u8");
      assert.equal(safariDom.videoEl.disableRemotePlayback, false);
      assert.equal(safariDom.videoEl.crossOrigin, undefined);
      assert.equal(createdConfigs.length, 0);
      safariPlayer.stop();
    } finally {
      restoreSafari();
    }

    // Chrome/Chromium returning "maybe" for canPlayType MUST STILL route to hls.js first (fixes Zagros 24!)
    const restoreChrome = setNavigatorUa(CHROME_UA);
    try {
      const chromeDom = createFakeDom("maybe");
      const chromePlayer = new StreamPlayer({ ...chromeDom, onError: () => {} });
      chromePlayer.play({
        id: "Zagros24.eu",
        hls_url: "https://hlspackager.akamaized.net/live/DB/ZAGROS_24/HLS/ZAGROS_24.m3u8",
        native_ok: true,
        browser_ok: true,
        probe_status: "ok",
      });
      assert.equal(chromeDom.videoEl.src, "", "Chrome must NOT assign raw m3u8 src when hls.js is supported");
      assert.equal(chromeDom.videoEl.crossOrigin, undefined, "hls.js must not force crossOrigin on video element");
      assert.equal(createdConfigs[0].lowLatencyMode, false);
      assert.ok(callOrder.indexOf("on:mediaAttached") < callOrder.indexOf("attachMedia"));
      assert.ok(callOrder.indexOf("attachMedia") < callOrder.indexOf("loadSource:https://hlspackager.akamaized.net/live/DB/ZAGROS_24/HLS/ZAGROS_24.m3u8"));

      errorCb({}, { fatal: false, type: "mediaError", details: "bufferStalledError" });
      assert.equal(recoverCalls, 0, "Benign bufferStalledError must not trigger recoverMediaError");

      errorCb({}, { fatal: true, type: "mediaError" });
      errorCb({}, { fatal: true, type: "mediaError" });
      assert.equal(recoverCalls, 2);
      assert.equal(swapCalls, 1);
      chromePlayer.stop();
    } finally {
      restoreChrome();
    }
  });

  it("falls back to hls.js if native Safari HLS stalls silently past watchdog timeout and cancels on playing/stop", async () => {
    const loadedUrls = [];
    globalThis.Hls = class WatchdogHls {
      static Events = { MEDIA_ATTACHED: "mediaAttached", MANIFEST_PARSED: "manifestParsed", ERROR: "error" };
      static isSupported() { return true; }
      on(evt, fn) { if (evt === "mediaAttached") { this._onAttached = fn; } }
      attachMedia() { this._onAttached?.(); }
      loadSource(url) { loadedUrls.push(url); }
      destroy() {}
    };
    const restoreSafari = setNavigatorUa(SAFARI_UA);
    try {
      const dom = createFakeDom("maybe");
      const player = new StreamPlayer({ ...dom, nativeStallTimeoutMs: 25, onError: () => {} });
      const ch = {
        id: "Zagros24.eu",
        hls_url: "https://hlspackager.akamaized.net/live/DB/ZAGROS_24/HLS/ZAGROS_24.m3u8",
        native_ok: true,
        browser_ok: true,
      };
      player.play(ch);
      assert.equal(dom.videoEl.src, ch.hls_url);
      assert.deepEqual(loadedUrls, []);
      await new Promise((r) => setTimeout(r, 45));
      assert.deepEqual(loadedUrls, [ch.hls_url], "Silent native stall must fall back to hls.js on same URL");

      // Watchdog must cancel cleanly when playing fires before timeout
      loadedUrls.length = 0;
      player.play(ch);
      dom.videoEl.emit("playing");
      await new Promise((r) => setTimeout(r, 45));
      assert.deepEqual(loadedUrls, [], "Watchdog must not trigger after playing fires");
      player.stop();
    } finally {
      restoreSafari();
    }
  });

  it("ignores stale async play() errors after channel switch and reports error when file:// YouTube launch fails", async () => {
    globalThis.Hls = createFakeHlsClass(false);
    const dom = createFakeDom("maybe");
    dom.videoEl.muted = false;
    let rejectFirstPlay = null;
    dom.videoEl.play = () =>
      new Promise((_resolve, reject) => {
        rejectFirstPlay = reject;
      });
    const errors = [];
    const player = new StreamPlayer({ ...dom, onError: (k) => errors.push(k) });

    player.play({
      id: "ChA.iq",
      hls_url: "https://a.example.org/live.m3u8",
      native_ok: true,
      browser_ok: true,
    });
    player.stop();
    const err = new Error("Autoplay blocked");
    err.name = "NotAllowedError";
    rejectFirstPlay(err);
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(dom.videoEl.muted, false, "Stale play rejection after stop() must not mutate muted state");

    const origLocation = globalThis.location;
    globalThis.location = { protocol: "file:" };
    globalThis.__KTV_TV_ADAPTER__ = { launchYouTube: () => false };
    try {
      player.play({
        id: "YTOnly.iq",
        hls_url: null,
        native_ok: false,
        browser_ok: false,
        youtube: { channel_id: "UC3RHl2mbrQbHeXdY15NmXZw", mode: "primary", live_now: true },
      });
      assert.equal(player.activeMode, "none");
      assert.deepEqual(errors, ["streamError"]);
    } finally {
      delete globalThis.__KTV_TV_ADAPTER__;
      globalThis.location = origLocation;
    }
  });

  it("hides broken YouTube iframe on runtime offline message and uses TV adapter on file://", () => {
    globalThis.Hls = createFakeHlsClass(true);
    globalThis.document = { createElement: (tag) => ({ tagName: tag }) };
    const dom = createFakeDom("");
    const errors = [];
    const offlineChannels = [];
    const player = new StreamPlayer({
      ...dom,
      onError: (k) => errors.push(k),
      onYoutubeOffline: (ch) => offlineChannels.push(ch?.id),
    });

    const ytChannel = {
      id: "TestYT.iq",
      name_en: "Test YT",
      hls_url: null,
      native_ok: false,
      browser_ok: false,
      youtube: { channel_id: "UC3RHl2mbrQbHeXdY15NmXZw", mode: "primary", live_now: true },
    };
    player.play(ytChannel);
    assert.equal(dom.youtubeHostEl.hidden, false);
    assert.ok(dom.youtubeHostEl.children[0].src.includes("enablejsapi=1"));

    player._handleYoutubeMessage({
      origin: "https://www.youtube.com",
      data: JSON.stringify({ event: "infoDelivery", info: { videoData: { video_id: "live_stream" } } }),
    });
    assert.equal(dom.youtubeHostEl.hidden, true);
    assert.deepEqual(errors, ["youtubeOffline"]);
    assert.deepEqual(offlineChannels, ["TestYT.iq"]);
  });

  it("recovers once on fatal HLS NETWORK_ERROR and fails over via hls.js stall watchdog when playback never starts", async () => {
    const startLoadCalls = [];
    const loadedUrls = [];
    let errorCb = null;
    globalThis.Hls = class StallFakeHls {
      static Events = { MANIFEST_PARSED: "manifestParsed", ERROR: "error" };
      static ErrorTypes = { MEDIA_ERROR: "mediaError", NETWORK_ERROR: "networkError" };
      static isSupported() { return true; }
      loadSource(url) { loadedUrls.push(url); }
      attachMedia() {}
      startLoad(pos) { startLoadCalls.push(pos); }
      on(evt, fn) { if (evt === "error") { errorCb = fn; } }
      destroy() {}
    };
    const dom = createFakeDom("");
    const errors = [];
    const player = new StreamPlayer({ ...dom, hlsStallTimeoutMs: 25, onError: (k) => errors.push(k) });

    player.play({
      id: "Zagros24.eu",
      hls_url: "https://cdn.example.org/primary.m3u8",
      backup_hls: ["https://cdn.example.org/backup.m3u8"],
      native_ok: true,
      browser_ok: true,
    });
    // Fatal network error triggers one live-edge startLoad(-1) instead of dying immediately
    errorCb("error", { fatal: true, type: "networkError", details: "fragLoadError" });
    assert.deepEqual(startLoadCalls, [-1]);
    assert.equal(loadedUrls.length, 1);

    // Wait for stall watchdog (1st tick -> startLoad(-1), 2nd tick -> failover to backup)
    await new Promise((r) => setTimeout(r, 95));
    assert.ok(startLoadCalls.length >= 2, "Stall watchdog should retry startLoad(-1) before failing over");
    assert.equal(loadedUrls[1], "https://cdn.example.org/backup.m3u8", "Stall watchdog must fail over to backup URL");
    player.stop();
  });

  it("records sanitized playback diagnostics in localStorage without leaking URL query tokens", async () => {
    const {
      ERR_LOG_MAX_ENTRIES, errLogAttachGlobalHandlers, errLogBuildReport, errLogClear,
      errLogCopyText, errLogFilterEntries, errLogGetSessionId, errLogLoad,
      errLogMountSettingsPanel, errLogRecord, errLogSanitizeUrl,
    } = await import("../web/error-log.js");
    const store = new Map();
    const prevStorage = globalThis.localStorage;
    const prevWindow = globalThis.window;
    const prevNav = Object.getOwnPropertyDescriptor(globalThis, "navigator");
    globalThis.localStorage = {
      get length() { return store.size; },
      key: (i) => [...store.keys()][i] || null,
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => { store.set(k, String(v)); },
    };
    const winListeners = new Map();
    globalThis.window = {
      innerWidth: 1280, innerHeight: 820,
      addEventListener: (t, fn) => { winListeners.set(t, fn); },
    };
    try {
      assert.equal(ERR_LOG_MAX_ENTRIES, 250);
      errLogClear();
      assert.equal(errLogSanitizeUrl("https://cdn.example.org/live/a.m3u8?token=secret123"), "https://cdn.example.org/live/a.m3u8");
      errLogRecord("hls_error", "networkError/fragLoadError", {
        channelId: "Zagros24.eu", channelName: "Zagros 24", httpStatus: 500, fatal: true,
        videoErrorCode: 3, videoErrorMessage: "PIPELINE_ERROR_DECODE",
        url: "https://hlspackager.akamaized.net/live/DB/ZAGROS_24/HLS/seg.ts?hdnts=secret",
        skipBeacon: true,
      });
      errLogRecord("playback_playing", "Playing MBC Drama", {
        channelId: "MBCDrama.ae", channelName: "MBC Drama", ttffMs: 420, loader: "fetch-no-referrer", skipBeacon: true,
      });
      errLogRecord("world_probe_complete", "Estonia done", {
        channelId: "wl:countries:ee", channelName: "Estonia", liveCount: 10, deadCount: 2, skipBeacon: true,
      });

      // Global unhandledrejection must log under kind="unhandledrejection" with sanitized stack
      errLogAttachGlobalHandlers(() => ({ channelId: "Test.iq" }));
      winListeners.get("unhandledrejection")({
        reason: { message: "Boom rejection", stack: "Error: Boom\n    at https://app.example/a.js?tok=hide:1:1" },
      });

      const list = errLogLoad();
      assert.equal(list.length, 4);
      assert.equal(list[0].level, "error");
      assert.equal(list[0].session, errLogGetSessionId());
      assert.equal(list[0].meta.videoErrorCode, 3);
      assert.ok(!list[0].meta.url.includes("secret"), "Sanitized log URL must never include query tokens");
      assert.equal(list[1].level, "info");
      assert.equal(list[1].meta.ttffMs, 420);
      assert.equal(list[1].meta.loader, "fetch-no-referrer");
      assert.equal(list[2].meta.liveCount, 10);
      assert.equal(list[3].kind, "unhandledrejection");
      assert.equal(list[3].level, "error");
      assert.ok(!String(list[3].meta.stack || "").includes("tok=hide"));

      assert.equal(errLogFilterEntries(list, "error").length, 2);
      assert.equal(errLogFilterEntries(list, "playback").length, 2);
      assert.equal(errLogFilterEntries(list, "probe").length, 1);
      assert.equal(errLogFilterEntries(list, "session").length, 4);
      assert.equal(errLogFilterEntries(list, "all", "estonia").length, 1);

      const report = errLogBuildReport({ activeChannel: "MBCDrama.ae", loaderMode: "fetch-no-referrer" });
      assert.equal(report.sessionId, errLogGetSessionId());
      assert.equal(report.count, 4);

      // Console UI mounts Health strip, filter chips, expandable metadata rows, and clipboard fallback
      const mkNode = (tag) => {
        const listeners = new Map();
        const attrs = new Map();
        const classes = new Set();
        const n = {
          tagName: tag.toUpperCase(), children: [], dataset: {}, textContent: "", value: "", hidden: false,
          get className() { return [...classes].join(" "); },
          set className(v) { classes.clear(); for (const c of String(v || "").split(/\s+/).filter(Boolean)) { classes.add(c); } },
          classList: { add: (c) => classes.add(c), remove: (c) => classes.delete(c), contains: (c) => classes.has(c), toggle: (c, f) => (f ? classes.add(c) : classes.delete(c)) },
          setAttribute: (k, v) => attrs.set(k, String(v)),
          getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null),
          appendChild: (c) => { if (c?.isFrag) { n.children.push(...c.children); } else { n.children.push(c); } return c; },
          append: (...xs) => xs.forEach((x) => n.appendChild(x)),
          replaceChildren: (...xs) => { n.children = []; xs.forEach((x) => n.appendChild(x)); },
          addEventListener: (t, fn) => { listeners.set(t, fn); },
          dispatch: (t, e = {}) => listeners.get(t)?.(e),
          select() {}, remove() {},
        };
        return n;
      };
      let execCopied = 0;
      globalThis.document = {
        body: mkNode("body"),
        createElement: mkNode,
        createDocumentFragment: () => ({ isFrag: true, children: [], appendChild(c) { this.children.push(c); } }),
        execCommand: (cmd) => { if (cmd === "copy") { execCopied += 1; return true; } return false; },
      };
      Object.defineProperty(globalThis, "navigator", { value: {}, configurable: true });
      const health = mkNode("div");
      const filterBar = mkNode("div");
      const listEl = mkNode("div");
      const countEl = mkNode("span");
      const statusEl = mkNode("p");
      errLogMountSettingsPanel(
        { health, filterBar, list: listEl, count: countEl, status: statusEl },
        { getLang: () => "en", getContext: () => ({ activeChannelName: "MBC Drama", activeMode: "hls", resolution: 1080, loaderMode: "fetch-no-referrer", channelCount: 66, enabledPacks: ["arabic_mbc_iraq"], online: true }) }
      );
      assert.ok(health.children.some((c) => c.textContent.includes("MBC Drama")), "Health strip must display active channel");
      assert.ok(health.children.some((c) => c.textContent.includes("Fetch (no-ref)")), "Health strip must display loader mode");
      assert.equal(listEl.children.length, 4);
      const firstRowBtn = listEl.children[0].children[0];
      const firstMetaBox = listEl.children[0].children[1];
      assert.equal(firstMetaBox.hidden, true);
      firstRowBtn.dispatch("click");
      assert.equal(firstMetaBox.hidden, false, "Clicking a diagnostic row must expand structured metadata");
      assert.equal(await errLogCopyText("fallback-report"), true);
      assert.equal(execCopied, 1, "Clipboard fallback must use execCommand('copy') when navigator.clipboard is unavailable");
    } finally {
      if (prevStorage === undefined) { delete globalThis.localStorage; } else { globalThis.localStorage = prevStorage; }
      if (prevWindow === undefined) { delete globalThis.window; } else { globalThis.window = prevWindow; }
      if (prevNav) { Object.defineProperty(globalThis, "navigator", prevNav); } else { delete globalThis.navigator; }
    }
  });

  it("jumps back to live edge on Play resume and retries cleanly when resuming after a failed stream", () => {
    let startLoadCalls = 0;
    let loadCount = 0;
    globalThis.Hls = class ResumeFakeHls {
      static Events = { MANIFEST_PARSED: "manifestParsed", ERROR: "error" };
      static ErrorTypes = { MEDIA_ERROR: "mediaError", NETWORK_ERROR: "networkError" };
      static isSupported() { return true; }
      constructor() { this.liveSyncPosition = 240; }
      loadSource() { loadCount += 1; }
      attachMedia() {}
      startLoad() { startLoadCalls += 1; }
      on() {}
      destroy() {}
    };
    const dom = createFakeDom("");
    dom.videoEl.paused = false;
    dom.videoEl.currentTime = 120;
    const player = new StreamPlayer({ ...dom, onError: () => {} });

    const ch = { id: "K24.iq", hls_url: "https://cdn.example.org/k24.m3u8", native_ok: true, browser_ok: true };
    player.play(ch);
    assert.equal(loadCount, 1);

    // Pause, then resume -> seeks to liveSyncPosition (240) and calls hls.startLoad()
    assert.equal(player.togglePlayPause(), false);
    dom.videoEl.paused = true;
    assert.equal(player.togglePlayPause(), true);
    assert.equal(dom.videoEl.currentTime, 240);
    assert.equal(startLoadCalls, 1);

    // After total failover exhaustion, activeMode resets to "none" and Play cleanly retries
    player._failoverHls(ch, []);
    assert.equal(player.activeMode, "none");
    assert.equal(player.togglePlayPause(), true);
    assert.equal(loadCount, 2);
    player.stop();
  });

  it("auto-fails over to verified live YouTube backup and schedules bounded backoff reconnect on HLS loss", async () => {
    globalThis.document = { createElement: (tag) => ({ tagName: tag }) };
    let loads = 0;
    globalThis.Hls = class ReconnectFakeHls {
      static Events = { MEDIA_ATTACHED: "ma", MANIFEST_PARSED: "mp", ERROR: "err" };
      static ErrorTypes = { NETWORK_ERROR: "networkError", MEDIA_ERROR: "mediaError" };
      static isSupported() { return true; }
      on(evt, fn) { if (evt === "ma") { this._ma = fn; } }
      attachMedia() { this._ma?.(); }
      loadSource() { loads += 1; }
      destroy() {}
    };

    const dom = createFakeDom("");
    const states = [];
    const player = new StreamPlayer({
      ...dom,
      onError: () => {},
      onStateChange: (st, meta) => states.push({ st, meta }),
      hlsStallTimeoutMs: 0,
      reconnectDelaysMs: [20],
    });

    // Live YouTube backup engages automatically on HLS exhaustion
    const ytBackupCh = {
      id: "Kurdistan24.iq", name_en: "Kurdistan 24", hls_url: "https://down.example.org/k24.m3u8",
      native_ok: true, browser_ok: true,
      youtube: { channel_id: "UC3RHl2mbrQbHeXdY15NmXZw", mode: "backup", live_now: true },
    };
    player.play(ytBackupCh, "auto");
    player._failoverHls(ytBackupCh, []);
    assert.equal(player.activeMode, "youtube");
    assert.equal(dom.youtubeHostEl.hidden, false);

    // Without live YouTube backup, emits compact errorCode and auto-reconnects after backoff
    const hlsOnlyCh = {
      id: "Zagros24.eu", name_en: "Zagros 24", hls_url: "https://down.example.org/z24.m3u8",
      native_ok: true, browser_ok: true,
    };
    loads = 0;
    player.play(hlsOnlyCh, "auto");
    player.lastErrorDetail = "HTTP 500";
    player._failoverHls(hlsOnlyCh, []);
    const errEvt = states.find((s) => s.st === "error");
    assert.equal(errEvt?.meta?.errorCode, "ZAGR · HTTP 500");
    await new Promise((r) => setTimeout(r, 45));
    assert.equal(loads, 2, "Bounded backoff must retry HLS automatically once");
    player.stop();
  });

  it("uses atomic NoReferrerFetchLoader (progressive=false) on modern browsers (guarded off on file://), fails fast on HTTP 403, and clears stuck tuning/buffering states", async () => {
    const { playerRecBuildHlsConfig, playerRecClassifyNetworkFatal, playerRecIsAudioCodecError } = await import("../web/player-recovery.js");
    // Modern browser: atomic custom FetchLoader with referrerPolicy: "no-referrer" and progressive: false
    const webCfg = playerRecBuildHlsConfig(() => false);
    assert.equal(webCfg.progressive, false, "Must disable progressive partial-chunk streaming to prevent TS buffer holes");
    assert.equal(webCfg.startFragPrefetch, false, "Must keep startFragPrefetch disabled for demuxed Akamai streams");
    assert.equal(webCfg.fragLoadPolicy.default.maxTimeToFirstByteMs, 8000);
    assert.equal(webCfg.fragLoadPolicy.default.maxLoadTimeMs, 25000, "Must allow slow 10s high-bitrate chunks (e.g. Kurdistan TV) without aborting at 16s");
    assert.equal(webCfg.maxBufferHole, 0.5);
    assert.equal(webCfg.nudgeMaxRetry, 6);
    assert.equal(webCfg.nudgeOffset, 0.2);
    assert.equal(typeof webCfg.loader, "function");

    const seenInit = [];
    const prevFetch = globalThis.fetch;
    globalThis.fetch = async (url, init) => {
      seenInit.push({ url, init });
      return {
        ok: true, status: 200, statusText: "OK", url,
        headers: new Headers({ "content-length": "12", age: "2" }),
        text: async () => "#EXTM3U\n",
        arrayBuffer: async () => new Uint8Array([0x47, 0x40]).buffer,
      };
    };
    try {
      const loader = new webCfg.loader();
      const loaded = await new Promise((resolve, reject) => {
        loader.load(
          { url: "https://shd-gcp-live.edgenextcdn.net/live/mbc/index.m3u8", responseType: "text" },
          { loadPolicy: { maxTimeToFirstByteMs: 5000, maxLoadTimeMs: 8000 } },
          { onSuccess: (res, stats) => resolve({ res, stats }), onError: (e) => reject(e) }
        );
      });
      assert.equal(seenInit[0].init.referrerPolicy, "no-referrer");
      assert.equal(seenInit[0].init.credentials, "omit");
      assert.equal(loaded.res.data, "#EXTM3U\n");
      assert.equal(loader.getCacheAge(), 2);
    } finally {
      globalThis.fetch = prevFetch;
    }

    assert.equal(playerRecIsAudioCodecError({ details: "bufferStalledError" }, {}), false);
    assert.equal(playerRecIsAudioCodecError({ details: "bufferAppendError" }, {}), true);

    // file:// (Samsung Tizen 5.0): skips custom FetchLoader to stay safe on XhrLoader
    const prevLoc = globalThis.location;
    globalThis.location = { protocol: "file:" };
    try {
      const tizenCfg = playerRecBuildHlsConfig(() => false);
      assert.equal(tizenCfg.progressive, false);
      assert.equal(tizenCfg.loader, undefined);
    } finally {
      globalThis.location = prevLoc;
    }

    assert.equal(playerRecClassifyNetworkFatal({ details: "manifestLoadError", response: { code: 403 } }), "fail_fast");
    assert.equal(playerRecClassifyNetworkFatal({ details: "manifestLoadError", response: { code: 503 } }), "reload_manifest");
    assert.equal(playerRecClassifyNetworkFatal({ details: "fragLoadError", response: { code: 500 } }), "start_load");

    // HTTP 403 manifestLoadError must fail over IMMEDIATELY without calling no-op startLoad(-1) or scheduling backoff
    const startLoadCalls = [];
    const loadedUrls = [];
    let errorCb = null;
    let loadCalls = 0;
    globalThis.Hls = class FastFailHls {
      static Events = { MANIFEST_PARSED: "mp", ERROR: "err" };
      static ErrorTypes = { NETWORK_ERROR: "networkError", MEDIA_ERROR: "mediaError" };
      static isSupported() { return true; }
      constructor() { this.levels = []; }
      loadSource(url) { loadCalls += 1; loadedUrls.push(url); }
      attachMedia() {}
      startLoad(pos) { startLoadCalls.push(pos); }
      on(evt, fn) { if (evt === "err") { errorCb = fn; } }
      destroy() {}
    };
    const dom = createFakeDom("");
    let videoResetCount = 0;
    dom.videoEl.load = () => { videoResetCount += 1; };
    const phases = [];
    const player = new StreamPlayer({
      ...dom,
      onError: () => {},
      onStateChange: (p) => phases.push(p),
      hlsStallTimeoutMs: 25,
      reconnectDelaysMs: [20],
    });

    const mbc = { id: "MBCDrama.ae", hls_url: "https://shd-gcp-live.edgenextcdn.net/live/mbc/index.m3u8", native_ok: true, browser_ok: true };
    player.play(mbc);
    errorCb("err", { fatal: true, type: "networkError", details: "manifestLoadError", response: { code: 403 } });
    assert.deepEqual(startLoadCalls, [], "HTTP 403 manifestLoadError must NOT call no-op startLoad(-1)");
    assert.equal(phases[phases.length - 1], "error", "HTTP 403 must transition immediately to error state");
    await new Promise((r) => setTimeout(r, 45));
    assert.equal(loadCalls, 1, "Permanent HTTP 403 must NOT trigger blind reconnect backoff");

    // Stale videoEl.error resets video element on HLS-to-HLS switch, waiting re-arms stall watchdog, timeupdate clears stuck spinner
    dom.videoEl.error = { code: 3, message: "PIPELINE_ERROR_DECODE" };
    videoResetCount = 0;
    player.play({ id: "KurdsatNews.iq", hls_url: "https://cdn.example.org/kn.m3u8", native_ok: true, browser_ok: true });
    assert.equal(videoResetCount, 1, "Stale HTMLMediaElement.error must force video element reset on next play()");
    dom.videoEl.error = null;
    dom.videoEl.emit("playing");
    assert.equal(player.playbackPhase, "playing");
    dom.videoEl.emit("waiting");
    assert.equal(player.playbackPhase, "buffering");
    assert.ok(player.hlsStallTimer, "Mid-playback waiting must re-arm the stall watchdog");
    dom.videoEl.paused = false;
    dom.videoEl.readyState = 4;
    dom.videoEl.currentTime = 12.5;
    dom.videoEl.emit("timeupdate");
    assert.equal(player.playbackPhase, "playing", "Active timeupdate progress must clear stuck buffering overlay");
    player.stop();
  });

  it("recovers fatal bufferStalledError via live-edge seek & clean re-attach without swapAudioCodec, clears stale error state, and guards paused stall failovers", async () => {
    let errorCb = null;
    let swapCalls = 0;
    let detachCalls = 0;
    let startLoadCalls = 0;
    let loadedUrls = [];
    globalThis.Hls = class StallRecoveryHls {
      static Events = { MEDIA_ATTACHED: "ma", MANIFEST_PARSED: "mp", ERROR: "err" };
      static ErrorTypes = { MEDIA_ERROR: "mediaError", NETWORK_ERROR: "networkError" };
      static isSupported() { return true; }
      constructor() { this.liveSyncPosition = 52; this.levels = [{ height: 1080 }]; }
      on(evt, fn) { if (evt === "err") { errorCb = fn; } if (evt === "ma") { this._ma = fn; } }
      attachMedia() { this._ma?.(); }
      detachMedia() { detachCalls += 1; }
      loadSource(url) { loadedUrls.push(url); }
      startLoad() { startLoadCalls += 1; }
      swapAudioCodec() { swapCalls += 1; }
      recoverMediaError() {}
      destroy() {}
    };
    const dom = createFakeDom("");
    let videoResetCount = 0;
    dom.videoEl.load = () => { videoResetCount += 1; };
    dom.videoEl.currentTime = 10;
    dom.videoEl.paused = false;

    const player = new StreamPlayer({ ...dom, hlsStallTimeoutMs: 25, onError: () => {} });
    const rudaw = {
      id: "RudawTV.iq", name_en: "Rudaw TV",
      hls_url: "https://live.rudaw.net/hls/rudaw-tv/master.m3u8",
      backup_hls: ["https://hlspackager.akamaized.net/live/DB/RUDAW/HLS/RUDAW.m3u8"],
      native_ok: true, browser_ok: true,
    };
    player.play(rudaw);

    // Non-fatal bufferStalledError must NOT poison lastErrorDetail
    errorCb("err", { fatal: false, type: "mediaError", details: "bufferStalledError", error: new Error("low buffer") });
    assert.equal(player.lastErrorDetail, "");

    // 1st fatal bufferStalledError -> seeks to liveSyncPosition (52) & calls startLoad(-1), NEVER swapAudioCodec
    errorCb("err", { fatal: true, type: "mediaError", details: "bufferStalledError", error: new Error("Playhead not moving") });
    assert.equal(dom.videoEl.currentTime, 52);
    assert.equal(startLoadCalls, 1);
    assert.equal(swapCalls, 0);

    // 2nd fatal bufferStalledError -> detaches, resets videoEl, re-attaches & reloads live manifest, still NEVER swapAudioCodec
    videoResetCount = 0;
    errorCb("err", { fatal: true, type: "mediaError", details: "bufferStalledError" });
    assert.equal(detachCalls, 1);
    assert.equal(videoResetCount, 1);
    assert.equal(swapCalls, 0);

    // Healthy playing resets lastErrorDetail and stall retries
    player.lastErrorDetail = "BUFFERSTALLED";
    dom.videoEl.emit("playing");
    assert.equal(player.lastErrorDetail, "");

    // Paused video must NOT be killed by stall watchdog
    dom.videoEl.paused = true;
    const prevLoads = loadedUrls.length;
    player._armHlsStallWatchdog(player.hlsInstance, rudaw, rudaw.backup_hls);
    await new Promise((r) => setTimeout(r, 45));
    assert.equal(loadedUrls.length, prevLoads, "Stall watchdog must not fail over a paused video");

    // Failover to Akamai backup resets videoEl cleanly before switching muxed -> demuxed
    dom.videoEl.paused = false;
    videoResetCount = 0;
    player._failoverHls(rudaw, rudaw.backup_hls);
    assert.equal(videoResetCount, 1, "Failover to backup HLS must reset HTMLMediaElement before attaching backup");
    player.stop();
  });
});

describe("Service Worker auth-redirect safety", () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    delete globalThis.self;
    delete globalThis.caches;
  });

  it("converts redirected navigate auth responses to 302 and never caches login HTML", async () => {
    const handlers = {};
    const cachedPuts = [];
    globalThis.self = {
      location: new URL("https://kurd.example.pages.dev/sw.js"),
      addEventListener(type, fn) {
        handlers[type] = fn;
      },
      skipWaiting() {},
      clients: { claim() {} },
    };
    globalThis.caches = {
      open: async () => ({
        put: async (req, resp) => cachedPuts.push({ req, resp }),
        addAll: async () => {},
      }),
      keys: async () => [],
      match: async () => undefined,
    };

    await import("../web/sw.js");
    assert.equal(typeof handlers.fetch, "function");

    globalThis.fetch = async () => ({
      ok: true,
      status: 200,
      type: "basic",
      redirected: true,
      url: "https://kurd.example.pages.dev/_auth/login",
      clone() {
        return this;
      },
    });

    let responsePromise = null;
    handlers.fetch({
      request: {
        method: "GET",
        mode: "navigate",
        url: "https://kurd.example.pages.dev/",
      },
      respondWith(p) {
        responsePromise = p;
      },
    });

    const result = await responsePromise;
    assert.equal(result.status, 302);
    assert.equal(result.headers.get("Location"), "https://kurd.example.pages.dev/_auth/login");
    assert.equal(cachedPuts.length, 0);
  });
});
