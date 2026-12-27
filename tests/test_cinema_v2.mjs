import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createIconSvg, ktvIconNames, ktvIconSetButton } from "../web/icons.js";
import { ambientGlowCreateController } from "../web/ambient-glow.js";
import { cinemaCtrlCreateController } from "../web/cinema-controls.js";
import { channelWallCreateController, channelWallGroupChannels } from "../web/channel-wall.js";
import { buildEpgTimeGridData } from "../web/epg.js";
import { epgGuideCreateController } from "../web/epg-guide.js";
import {
  MULTIVIEW_DEFAULT_IDS,
  multiviewCreateController,
  multiviewIsSupported,
  multiviewPickRandomSlots,
  multiviewResolveSlots,
} from "../web/multiview.js";
import { createTvRemoteController } from "../web/tv-remote.js";
import { StreamPlayer } from "../web/player.js";

function createTestNode(tag, ns = "") {
  const listeners = new Map();
  const attrs = new Map();
  const classes = new Set();
  const el = {
    tagName: String(tag || "div").toUpperCase(),
    namespaceURI: ns,
    children: [],
    parentNode: null,
    dataset: {},
    textContent: "",
    title: "",
    value: "",
    hidden: false,
    disabled: false,
    muted: false,
    volume: 1,
    paused: false,
    controls: true,
    focused: 0,
    get className() { return [...classes].join(" "); },
    set className(val) {
      classes.clear();
      for (const tok of String(val || "").split(/\s+/).filter(Boolean)) { classes.add(tok); }
    },
    classList: {
      add: (c) => classes.add(c),
      remove: (c) => classes.delete(c),
      contains: (c) => classes.has(c),
      toggle(c, force) {
        const next = force === undefined ? !classes.has(c) : Boolean(force);
        if (next) { classes.add(c); } else { classes.delete(c); }
        return next;
      },
    },
    setAttribute(k, v) {
      attrs.set(k, String(v));
      if (k === "class") { el.className = v; }
    },
    getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
    removeAttribute(k) { attrs.delete(k); },
    appendChild(child) {
      if (child?.isFragment) {
        for (const item of child.children) { el.appendChild(item); }
        return child;
      }
      child.parentNode = el;
      el.children.push(child);
      return child;
    },
    append(...nodes) { for (const n of nodes) { el.appendChild(n); } },
    replaceChildren(...nodes) { el.children = []; for (const n of nodes) { el.appendChild(n); } },
    remove() {
      if (!el.parentNode) { return; }
      const idx = el.parentNode.children.indexOf(el);
      if (idx >= 0) { el.parentNode.children.splice(idx, 1); }
      el.parentNode = null;
    },
    contains(target) { return target === el || el.children.some((c) => c.contains?.(target)); },
    closest(selector) {
      const parts = selector.split(",").map((s) => s.trim());
      let cur = el;
      while (cur) {
        for (const p of parts) {
          if (p.startsWith(".") && cur.classList.contains(p.slice(1))) { return cur; }
          if (p === '[role="tablist"]' && cur.getAttribute("role") === "tablist") { return cur; }
        }
        cur = cur.parentNode;
      }
      return null;
    },
    querySelectorAll(selector) {
      const out = [];
      const cls = selector.startsWith(".") ? selector.slice(1) : "";
      const walk = (node) => {
        for (const c of node.children) {
          const hit = (cls && c.classList.contains(cls)) || (selector === "svg" && c.tagName === "SVG");
          if (hit) { out.push(c); }
          walk(c);
        }
      };
      walk(el);
      return out;
    },
    querySelector(selector) { return el.querySelectorAll(selector)[0] || null; },
    addEventListener(type, fn) {
      if (!listeners.has(type)) { listeners.set(type, []); }
      listeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const list = listeners.get(type);
      if (list) { listeners.set(type, list.filter((f) => f !== fn)); }
    },
    dispatch(type, evt = {}) {
      for (const fn of [...(listeners.get(type) || [])]) { fn(evt); }
    },
    focus() { el.focused += 1; globalThis.document.activeElement = el; },
    play() { el.paused = false; return Promise.resolve(); },
    pause() { el.paused = true; },
    load() {},
  };
  return el;
}

const SAMPLE_CATALOG = [
  { id: "RudawTV.iq", name_ckb: "ڕووداو", name_kmr: "Rûdaw TV", name_en: "Rudaw TV", category: "news", dialect: "multi", hls_url: "https://cdn.example.org/rudaw.m3u8", native_ok: true, browser_ok: true },
  { id: "Kurdistan24.iq", name_ckb: "کوردستان ٢٤", name_kmr: "Kurdistan 24", name_en: "Kurdistan 24", category: "news", dialect: "ckb", hls_url: "https://cdn.example.org/k24.m3u8", native_ok: true, browser_ok: true },
  { id: "KurdistanTV.iq", name_ckb: "کوردستان تیڤی", name_kmr: "Kurdistan TV", name_en: "Kurdistan TV", category: "general", dialect: "multi", hls_url: "https://cdn.example.org/ktv.m3u8", native_ok: true, browser_ok: true },
  { id: "Channel8.iq", name_ckb: "کەناڵ ٨", name_kmr: "Channel 8", name_en: "Channel 8", category: "news", dialect: "ckb", hls_url: "https://cdn.example.org/ch8.m3u8", native_ok: true, browser_ok: true },
  { id: "ZarokTV.tr", name_ckb: "زارۆک تیڤی", name_kmr: "Zarok TV", name_en: "Zarok TV", category: "kids", dialect: "kmr", hls_url: "https://cdn.example.org/zarok.m3u8", native_ok: true, browser_ok: true },
  { id: "MBC1.ae", name_ckb: "ئێم بی سی ١", name_kmr: "MBC 1", name_en: "MBC 1", category: "arabic", dialect: "multi", pack_id: "arabic_mbc_iraq", hls_url: "https://cdn.example.org/mbc1.m3u8", native_ok: true, browser_ok: true },
  { id: "TRT1.tr", name_ckb: "TRT 1", name_kmr: "TRT 1", name_en: "TRT 1", category: "turkish", dialect: "multi", pack_id: "turkish_fta", hls_url: "https://cdn.example.org/trt1.m3u8", native_ok: true, browser_ok: true },
  { id: "BBCWorld.uk", name_ckb: "بی بی سی", name_kmr: "BBC News", name_en: "BBC News", category: "world", dialect: "multi", pack_id: "world_news_kids_docs", hls_url: "https://cdn.example.org/bbc.m3u8", native_ok: true, browser_ok: true },
];

describe("Cinema v2 (Studio Air) SVG Icons, Ambient Glow, Broadcast Controls, Arrow Zapping, Wall, Grid EPG & 2x2 Multi-View", () => {
  let docListeners;

  beforeEach(() => {
    docListeners = new Map();
    const store = new Map();
    globalThis.localStorage = {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => { store.set(k, String(v)); },
    };
    globalThis.document = {
      hidden: false,
      documentElement: { dir: "rtl" },
      body: createTestNode("body"),
      activeElement: null,
      createElement: (tag) => createTestNode(tag),
      createElementNS: (ns, tag) => createTestNode(tag, ns),
      createDocumentFragment: () => ({ isFragment: true, children: [], appendChild(c) { this.children.push(c); } }),
      addEventListener(type, fn) {
        if (!docListeners.has(type)) { docListeners.set(type, new Set()); }
        docListeners.get(type).add(fn);
      },
      removeEventListener(type, fn) { docListeners.get(type)?.delete(fn); },
      emit(type, evt = {}) { for (const fn of [...(docListeners.get(type) || [])]) { fn(evt); } },
    };
  });

  afterEach(() => {
    delete globalThis.document;
    delete globalThis.localStorage;
    delete globalThis.window;
    delete globalThis.Hls;
    delete globalThis.webapis;
    delete globalThis.__KTV_TV_ADAPTER__;
  });

  it("builds 1.75px SVG icons via createElementNS with zero innerHTML, zero inline style=, and zero banned emojis", () => {
    const names = ktvIconNames();
    assert.ok(names.length >= 25);
    const svg = createIconSvg("settings", "ktv-ico");
    assert.equal(svg.namespaceURI, "http://www.w3.org/2000/svg");
    assert.equal(svg.getAttribute("stroke-width"), "1.75");
    assert.ok(svg.children.length >= 2);

    const btn = createTestNode("button");
    ktvIconSetButton(btn, "guide", "Guide", { title: "Program Guide" });
    assert.equal(btn.children[0].tagName, "SVG");
    assert.equal(btn.children[1].textContent, "Guide");
    assert.equal(btn.title, "Program Guide");

    const webDir = path.resolve(import.meta.dirname, "../web");
    const html = fs.readFileSync(path.join(webDir, "index.html"), "utf-8");
    const i18nSrc = fs.readFileSync(path.join(webDir, "i18n.js"), "utf-8");
    for (const banned of ["📅", "🌙", "▭", "⛶", "🔊", "☆"]) {
      assert.ok(!html.includes(banned), `Raw emoji ${banned} leaked into web/index.html`);
      assert.ok(!i18nSrc.includes(banned), `Raw emoji ${banned} leaked into web/i18n.js`);
    }
    assert.ok(!/\bstyle\s*=/.test(html), "web/index.html must contain zero inline style= attributes");
    for (const file of fs.readdirSync(webDir).filter((f) => f.endsWith(".js"))) {
      const codeOnly = fs.readFileSync(path.join(webDir, file), "utf-8")
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/\/\/[^\n]*/g, "");
      assert.ok(!/\.\s*innerHTML\b/.test(codeOnly), `innerHTML forbidden in web/${file}`);
      assert.ok(!/\.\s*style\s*\./.test(codeOnly), `Inline .style mutation forbidden under strict CSP in web/${file}`);
    }
  });

  it("samples live video frames into Ambient Glow <canvas> and pauses safely on tv-mode, hidden tab, reduced motion, or CORS taint", () => {
    let drawn = 0;
    let cleared = 0;
    let shouldThrow = false;
    const canvasEl = createTestNode("canvas");
    canvasEl.width = 16;
    canvasEl.height = 9;
    canvasEl.getContext = () => ({
      drawImage() {
        if (shouldThrow) { throw new Error("SecurityError: tainted canvas"); }
        drawn += 1;
      },
      clearRect() { cleared += 1; },
    });
    const stageEl = createTestNode("div");
    const videoEl = createTestNode("video");
    videoEl.readyState = 4;
    videoEl.paused = false;

    const glow = ambientGlowCreateController({ canvasEl, stageEl, videoEl, intervalMs: 5000 });
    assert.equal(glow.start(), true);
    assert.equal(drawn, 1);
    assert.equal(canvasEl.classList.contains("is-active"), true);
    assert.equal(stageEl.classList.contains("has-ambient"), true);

    // CORS SecurityError safely clears without crashing
    shouldThrow = true;
    assert.equal(glow.sampleNow(), false);
    assert.equal(canvasEl.classList.contains("is-active"), false);
    shouldThrow = false;

    // body.tv-mode pauses ambient glow
    globalThis.document.body.classList.add("tv-mode");
    assert.equal(glow.sampleNow(), false);
    globalThis.document.body.classList.remove("tv-mode");

    // visibilitychange hidden clears ambient canvas
    globalThis.document.hidden = true;
    globalThis.document.emit("visibilitychange");
    assert.ok(cleared >= 2);
    assert.equal(canvasEl.classList.contains("is-active"), false);
    glow.destroy();
  });

  it("renders custom on-video broadcast controls on fine-pointer desktop, keeps native mobile controls, and wires volume/play/edge zap", async () => {
    const rootEl = createTestNode("div");
    const stageEl = createTestNode("div");
    const videoEl = createTestNode("video");
    videoEl.paused = false;
    let fine = true;
    const events = [];

    const player = new StreamPlayer({
      videoEl,
      youtubeHostEl: createTestNode("div"),
      statusEl: createTestNode("div"),
      castBtn: createTestNode("button"),
      onError: () => {},
    });
    player.activeMode = "hls";
    videoEl.hidden = false;

    const ctrl = cinemaCtrlCreateController({
      rootEl, stageEl, videoEl,
      hideDelayMs: 25,
      isFinePointer: () => fine,
      getLang: () => "en",
      getActiveChannel: () => SAMPLE_CATALOG[0],
      getChannels: () => SAMPLE_CATALOG,
      getFavorites: () => new Set(["RudawTV.iq"]),
      getEpgByChannel: () => new Map(),
      getSignalText: () => "LIVE · 1080p HD",
      getCapabilities: () => ({ airplay: true, cast: true, pip: true, theater: false, fullscreen: false }),
      isHlsPlaying: () => true,
      hasPreviousChannel: () => true,
      onTogglePlay: () => { events.push("play:" + player.togglePlayPause()); },
      onToggleMute: () => { events.push("mute:" + player.toggleMute()); },
      onSetVolume: (v) => { events.push("vol:" + player.setVolume(v)); },
      onZap: (d) => events.push(`zap:${d}`),
      onLastChannel: () => events.push("last"),
    });

    ctrl.sync();
    assert.equal(ctrl.isActive(), true);
    assert.equal(videoEl.controls, false, "Desktop fine-pointer hides native video controls");
    assert.equal(rootEl.hidden, false);
    const scrimBtns = rootEl.querySelectorAll(".scrim-btn");
    assert.ok(scrimBtns.every((b) => b.hidden || Boolean(b.getAttribute("aria-label"))), "All visible scrim buttons must have aria-label");

    // Hidden <video> (Samsung Tizen webapis.avplay) disables custom video controls
    videoEl.hidden = true;
    ctrl.sync();
    assert.equal(ctrl.isActive(), false, "Custom <video> scrim must disable when video is hidden (avplay)");
    videoEl.hidden = false;
    ctrl.sync();

    // Edge zap arrows, play/pause, and volume slider
    rootEl.querySelector(".cinema-edge-prev").dispatch("click");
    rootEl.querySelector(".cinema-edge-next").dispatch("click");
    const slider = rootEl.querySelector(".cinema-volume-slider");
    slider.value = "40";
    slider.dispatch("input");
    assert.equal(videoEl.volume, 0.4);
    stageEl.dispatch("click", { target: videoEl });
    assert.deepEqual(events, ["zap:-1", "zap:1", "vol:0.4", "play:false"]);

    // Auto-hides after idle delay when playing
    videoEl.paused = false;
    ctrl.reveal();
    assert.equal(ctrl.isVisible(), true);
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(ctrl.isVisible(), false);

    // Touch mobile (pointer: coarse) restores native video controls and hides custom scrim
    fine = false;
    ctrl.sync();
    assert.equal(ctrl.isActive(), false);
    assert.equal(videoEl.controls, true);
    assert.equal(rootEl.hidden, true);
  });

  it("handles controller ArrowLeft (37) / ArrowRight (39) channel zapping while stepping aside in inputs, sliders, tabs, modals, Wall & Tizen", () => {
    const zaps = [];
    let modalOpen = false;
    let arrowZapAllowed = true;
    const remote = createTvRemoteController({
      getLang: () => "ckb",
      isModalOpen: () => modalOpen,
      canArrowZap: () => arrowZapAllowed,
      onZap: (d) => zaps.push(d),
    });

    const mkEvt = (key, keyCode, target = createTestNode("body")) => ({
      key, keyCode, target, defaultPrevented: false,
      preventDefault() { this.defaultPrevented = true; },
    });

    // Watch view: ArrowLeft (37) -> -1, ArrowRight (39) -> +1
    assert.equal(remote.handleKeydown(mkEvt("ArrowLeft", 37)), true);
    assert.equal(remote.handleKeydown(mkEvt("ArrowRight", 39)), true);
    assert.deepEqual(zaps, [-1, 1]);

    // Blocked inside search input, range volume slider, select, category chips, tablist, modal, and Browse Wall
    const slider = createTestNode("input");
    const chips = createTestNode("div");
    chips.className = "category-chips";
    const chipBtn = createTestNode("button");
    chips.appendChild(chipBtn);
    const tablist = createTestNode("div");
    tablist.setAttribute("role", "tablist");
    const tabBtn = createTestNode("button");
    tablist.appendChild(tabBtn);

    assert.equal(remote.handleKeydown(mkEvt("ArrowLeft", 37, slider)), false);
    assert.equal(remote.handleKeydown(mkEvt("ArrowRight", 39, createTestNode("select"))), false);
    assert.equal(remote.handleKeydown(mkEvt("ArrowRight", 39, chipBtn)), false);
    assert.equal(remote.handleKeydown(mkEvt("ArrowLeft", 37, tabBtn)), false);
    modalOpen = true;
    assert.equal(remote.handleKeydown(mkEvt("ArrowRight", 39)), false);
    modalOpen = false;
    arrowZapAllowed = false;
    assert.equal(remote.handleKeydown(mkEvt("ArrowRight", 39)), false);
    assert.deepEqual(zaps, [-1, 1]);

    // Tizen ES5 tv-adapter.js handles 37/39 directly and tv-remote.js yields (zero double-firing!)
    const adapterSrc = fs.readFileSync(path.resolve(import.meta.dirname, "../tizen/tv-adapter.js"), "utf-8");
    const docEvts = {};
    const tizenZaps = [];
    const sandbox = {
      document: {
        hidden: false,
        body: { classList: { toggle() {} }, appendChild() {} },
        getElementById: () => null,
        createElement: () => ({ style: {}, hidden: false }),
        addEventListener: (t, fn) => { docEvts[t] = fn; },
      },
      window: {
        innerWidth: 1920, innerHeight: 1080, addEventListener() {},
        __KTV_APP__: {
          isModalOpen: () => false,
          canArrowZap: () => true,
          zapChannel(d) { tizenZaps.push(d); return SAMPLE_CATALOG[0]; },
        },
      },
      setTimeout, clearTimeout,
    };
    vm.runInNewContext(adapterSrc, sandbox);
    globalThis.__KTV_TV_ADAPTER__ = sandbox.window.__KTV_TV_ADAPTER__;
    arrowZapAllowed = true;
    assert.equal(remote.handleKeydown(mkEvt("ArrowRight", 39)), false, "tv-remote must yield 39 to Tizen adapter");
    docEvts.keydown(mkEvt("ArrowLeft", 37, { tagName: "BODY" }));
    docEvts.keydown(mkEvt("ArrowRight", 39, { tagName: "BODY" }));
    docEvts.keydown(mkEvt("ArrowRight", 39, { tagName: "INPUT" }));
    assert.deepEqual(tizenZaps, [-1, 1]);
  });

  it("groups Visual Channel Wall sections, filters queries, navigates with arrows, and tunes on tile click", () => {
    const sections = channelWallGroupChannels(SAMPLE_CATALOG, {
      recentIds: ["Kurdistan24.iq"],
      favorites: new Set(["ZarokTV.tr"]),
    });
    assert.deepEqual(
      sections.map((s) => s.id),
      ["recent", "favorites", "kurdishNews", "kurdishGeneral", "arabic", "turkish", "world"]
    );

    const rootEl = createTestNode("section");
    const picked = [];
    const wall = channelWallCreateController({
      rootEl,
      getLang: () => "en",
      getChannels: () => SAMPLE_CATALOG,
      getFavorites: () => new Set(["ZarokTV.tr"]),
      getRecentIds: () => ["Kurdistan24.iq"],
      getActiveChannel: () => SAMPLE_CATALOG[0],
      getEpgByChannel: () => new Map(),
      onSelectChannel: (ch) => picked.push(ch.id),
    });
    wall.render();
    const tiles = rootEl.querySelectorAll(".wall-tile");
    assert.ok(tiles.length >= SAMPLE_CATALOG.length);
    tiles[0].dispatch("click");
    assert.deepEqual(picked, ["Kurdistan24.iq"]);

    // ArrowDown from 1-item Recent section moves to first tile of next section (Favorites), not skipping 3 items
    rootEl.dispatch("keydown", { key: "ArrowDown", target: tiles[0], preventDefault() {} });
    assert.equal(globalThis.document.activeElement?.dataset?.channelId, "ZarokTV.tr");
    wall.focusSearch();
    assert.equal(globalThis.document.activeElement?.className, "wall-search-input");

    // Search filters cleanly across scripts
    wall.setQuery("کوردستان 24");
    const filteredTiles = rootEl.querySelectorAll(".wall-tile");
    assert.equal(filteredTiles.length, 1);
    assert.equal(filteredTiles[0].dataset.channelId, "Kurdistan24.iq");

    // Browse Wall cleanly splits Arabic News from Arabic General / MBC
    const withArabicNews = [
      ...SAMPLE_CATALOG,
      { id: "AlJazeeraArabic.qa", name_ckb: "ئەلجەزیرە", name_kmr: "Al Jazeera Arabic", name_en: "Al Jazeera Arabic", category: "news", dialect: "multi", pack_id: "arabic_mbc_iraq", hls_url: "https://cdn.example.org/aja.m3u8", native_ok: true, browser_ok: true },
    ];
    const arabicSplit = channelWallGroupChannels(withArabicNews);
    assert.deepEqual(
      arabicSplit.map((s) => s.id),
      ["kurdishNews", "kurdishGeneral", "arabicNews", "arabic", "turkish", "world"]
    );
    assert.deepEqual(arabicSplit.find((s) => s.id === "arabicNews").channels.map((c) => c.id), ["AlJazeeraArabic.qa"]);
    assert.deepEqual(arabicSplit.find((s) => s.id === "arabic").channels.map((c) => c.id), ["MBC1.ae"]);
  });

  it("renders CSP-safe Horizontal Time-Grid EPG with hourly headers, live Now needle, and clickable programme detail", () => {
    const base = new Date(2026, 11, 25, 19, 25, 0, 0).getTime();
    const h19 = new Date(2026, 11, 25, 19, 0, 0, 0).getTime();
    const epgMap = new Map([
      ["RudawTV.iq", [
        { startMs: h19, stopMs: h19 + 3600000, titles: { en: "News Hour", ckb: "گەشتی هەواڵ" }, descs: { en: "Evening Kurdish news", ckb: "هەواڵەکانی ئێوارە" } },
        { startMs: h19 + 3600000, stopMs: h19 + 7200000, titles: { en: "Debate Live" }, descs: { en: "Political panel" } },
      ]],
    ]);
    const grid = buildEpgTimeGridData(epgMap, SAMPLE_CATALOG.slice(0, 2), base, 4);
    assert.equal(grid.totalSlots, 48);
    assert.equal(grid.hourHeaders.length, 4);
    assert.equal(grid.nowCol, 6);
    assert.equal(grid.rows.length, 1);
    assert.equal(grid.rows[0].blocks[0].startCol, 1);
    assert.equal(grid.rows[0].blocks[0].spanCols, 12);
    assert.equal(grid.rows[0].blocks[0].isNow, true);

    const drawerEl = createTestNode("aside");
    const watched = [];
    const guide = epgGuideCreateController({
      drawerEl,
      triggerEl: createTestNode("button"),
      getLang: () => "en",
      getActiveChannel: () => SAMPLE_CATALOG[0],
      getChannels: () => SAMPLE_CATALOG.slice(0, 2),
      getEpgByChannel: () => epgMap,
      getNowMs: () => base,
      onSelectChannel: (ch) => watched.push(ch.id),
    });
    guide.open("grid");
    assert.equal(drawerEl.classList.contains("is-wide-grid"), true);
    assert.ok(drawerEl.querySelector(".epg-now-needle"));
    const blocks = drawerEl.querySelectorAll(".epg-grid-block");
    assert.equal(blocks.length, 2);
    assert.equal(blocks[0].dataset.gs, "1");
    assert.equal(blocks[0].dataset.gw, "12");
    blocks[0].dispatch("click");
    assert.equal(blocks[0].classList.contains("is-selected"), true);
    const detail = drawerEl.querySelector(".epg-grid-detail");
    assert.equal(detail.hidden, false);
    assert.ok(detail.querySelector(".epg-card-desc").textContent.includes("Evening Kurdish news"));
    detail.querySelector(".pill-btn").dispatch("click");
    assert.deepEqual(watched, ["RudawTV.iq"]);
  });

  it("runs 2x2 Multi-View with 720p cap, sole audio focus, channel swap, strict hls.js destroy, and Tizen avplay auto-hide", () => {
    const resolved = multiviewResolveSlots(SAMPLE_CATALOG, []);
    assert.deepEqual(resolved.map((c) => c.id), ["RudawTV.iq", "Kurdistan24.iq", "KurdistanTV.iq", "Channel8.iq"]);

    // Single-decoder Samsung Tizen webapis.avplay hides Multi-View
    globalThis.webapis = { avplay: {} };
    assert.equal(multiviewIsSupported(), false);
    delete globalThis.webapis;
    assert.equal(multiviewIsSupported(), true);

    const createdHls = [];
    globalThis.Hls = class QuadHls {
      static Events = { MEDIA_ATTACHED: "ma", MANIFEST_PARSED: "mp", ERROR: "err" };
      static ErrorTypes = { MEDIA_ERROR: "mediaError", NETWORK_ERROR: "networkError" };
      static isSupported() { return true; }
      constructor(cfg) {
        this.cfg = cfg;
        this.levels = [{ height: 1080 }, { height: 720 }, { height: 360 }];
        this.autoLevelCapping = -1;
        this.destroyed = 0;
        this.recovered = 0;
        this.startedLoad = 0;
        this._cbs = {};
        createdHls.push(this);
      }
      on(e, fn) { this._cbs[e] = fn; }
      attachMedia() { this._cbs.ma?.(); }
      loadSource(url) { this.url = url; this._cbs.mp?.(); }
      recoverMediaError() { this.recovered += 1; }
      startLoad() { this.startedLoad += 1; }
      destroy() { this.destroyed += 1; }
    };

    const rootEl = createTestNode("section");
    const expanded = [];
    const quad = multiviewCreateController({
      rootEl,
      getLang: () => "en",
      getChannels: () => SAMPLE_CATALOG,
      onExpandChannel: (ch) => expanded.push(ch.id),
    });

    assert.equal(quad.mount(), true);
    assert.equal(createdHls.length, 4);
    assert.ok(createdHls.every((h) => h.autoLevelCapping === 1), "Descending levels must still cap at 720p (index 1)");
    assert.equal(createdHls[0].cfg.capLevelToPlayerSize, true);
    assert.equal(createdHls[0].cfg.liveSyncDurationCount, 2);
    assert.equal(createdHls[0].cfg.maxBufferLength, 16);
    assert.equal(createdHls[0].cfg.backBufferLength, 15);
    assert.equal(createdHls[0].cfg.startFragPrefetch, false, "Must keep startFragPrefetch off for Akamai demuxed audio streams");
    assert.equal(createdHls[0].cfg.fragLoadPolicy.default.maxTimeToFirstByteMs, 8000);
    assert.equal(createdHls[0].cfg.fragLoadPolicy.default.maxLoadTimeMs, 25000);
    const cells = rootEl.querySelectorAll(".multiview-cell");
    assert.equal(cells.length, 4);
    assert.equal(cells[0].querySelector(".multiview-video").muted, false);
    assert.equal(cells[1].querySelector(".multiview-video").muted, true);

    // Fatal HLS error triggers recoverMediaError and startLoad cleanly
    createdHls[0]._cbs.err?.({}, { fatal: true, type: "mediaError" });
    createdHls[0]._cbs.err?.({}, { fatal: true, type: "networkError" });
    assert.equal(createdHls[0].recovered, 1);
    assert.equal(createdHls[0].startedLoad, 1);

    // Clicking tile speaker button on focused tile mutes ALL 4 tiles, clicking again unmutes
    const badge0 = cells[0].querySelector(".multiview-audio-badge");
    const badge2 = cells[2].querySelector(".multiview-audio-badge");
    const topMuteBtn = rootEl.querySelector(".multiview-mute-btn");
    assert.equal(badge0.tagName, "BUTTON", "Tile audio badge must be an interactive <button>");
    assert.equal(badge0.title, "Mute", "Audible tile speaker tooltip must say Mute");
    assert.equal(badge2.title, "Unmute", "Muted tile speaker tooltip must say Unmute");
    assert.ok(topMuteBtn, "Multi-View bar must expose a dedicated Mute button");

    let stopped = 0;
    badge0.dispatch("click", { stopPropagation() { stopped += 1; } });
    assert.equal(stopped, 1, "Tile speaker click must stop propagation so tile click does not re-unmute");
    assert.equal(quad.isMuted(), true);
    assert.ok(cells.every((c) => c.querySelector(".multiview-video").muted === true), "Muting must mute all 4 videos");
    assert.equal(cells[0].classList.contains("is-muted"), true);
    assert.equal(badge0.title, "Unmute");
    assert.equal(topMuteBtn.classList.contains("active"), true);

    // Clicking tile speaker button on focused muted tile unmutes it cleanly
    badge0.dispatch("click", { stopPropagation() {} });
    assert.equal(quad.isMuted(), false);
    assert.equal(cells[0].querySelector(".multiview-video").muted, false);
    assert.equal(topMuteBtn.classList.contains("active"), false);

    // Top-bar Mute button and keyboard toggleMute() mute/unmute cleanly; clicking another tile's badge focuses & unmutes
    topMuteBtn.dispatch("click");
    assert.equal(quad.isMuted(), true);
    badge2.dispatch("click", { stopPropagation() {} });
    assert.equal(quad.isMuted(), false);
    assert.equal(quad.getAudioIndex(), 2);
    assert.equal(cells[2].querySelector(".multiview-video").muted, false);
    assert.equal(quad.toggleMute(), true);
    assert.equal(cells[2].querySelector(".multiview-video").muted, true);
    assert.equal(quad.toggleMute(), false);

    // Clicking quadrant 2 switches sole audio focus; arrows move focus across 2x2 quadrants
    cells[0].dispatch("click");
    assert.equal(quad.getAudioIndex(), 0);
    cells[2].dispatch("click");
    assert.equal(quad.getAudioIndex(), 2);
    assert.equal(cells[0].querySelector(".multiview-video").muted, true);
    assert.equal(cells[2].querySelector(".multiview-video").muted, false);
    cells[0].dispatch("keydown", { key: "ArrowRight", target: cells[0], preventDefault() {} });
    assert.equal(globalThis.document.activeElement, cells[1]);

    // Swapping slot 1 updates crest monogram/logo & deduplicates when picking channel already in slot 0
    const crestBefore = cells[1].querySelector(".channel-logo-fallback").textContent;
    quad.swapSlot(1, SAMPLE_CATALOG[4]);
    assert.equal(createdHls[1].destroyed, 1);
    assert.equal(quad.getSlotIds()[1], "ZarokTV.tr");
    assert.notEqual(cells[1].querySelector(".channel-logo-fallback").textContent, crestBefore, "Swap must update quadrant crest");
    quad.swapSlot(1, SAMPLE_CATALOG[0]);
    assert.equal(new Set(quad.getSlotIds()).size, 4, "Swapping to an existing channel must swap slots without duplicates");
    assert.equal(quad.getSlotIds()[0], "ZarokTV.tr");
    assert.equal(quad.getSlotIds()[1], "RudawTV.iq");

    // Double-clicking slot 2 destroys ALL active hls.js instances and expands solo
    cells[2].dispatch("dblclick");
    assert.deepEqual(expanded, ["KurdistanTV.iq"]);
    assert.equal(quad.isMounted(), false);
    assert.ok(createdHls.every((h) => h.destroyed === 1), "Exiting Multi-View must destroy every hls.js instance");
  });

  it("prioritizes most-viewed channels in Multi-View and supports Top 4 & Shuffle 4 header controls", () => {
    const bigCatalog = [
      ...SAMPLE_CATALOG,
      { id: "Kurdsat.iq", name_en: "Kurdsat HD", hls_url: "https://example.org/kurdsat.m3u8", native_ok: true, browser_ok: true, category: "general" },
      { id: "AlJazeeraArabic.qa", name_en: "Al Jazeera Arabic", hls_url: "https://example.org/aj.m3u8", native_ok: true, browser_ok: true, category: "arabic" },
      { id: "AlArabiya.ae", name_en: "Al Arabiya", hls_url: "https://example.org/aa.m3u8", native_ok: true, browser_ok: true, category: "arabic" },
      { id: "AlHadath.sa", name_en: "Al Hadath", hls_url: "https://example.org/ah.m3u8", native_ok: true, browser_ok: true, category: "arabic" },
      { id: "AVAMedia.iq", name_en: "AVA Media", hls_url: "https://example.org/ava.m3u8", native_ok: true, browser_ok: true, category: "general" },
    ];
    // Empty prefs default to Kurdish + Arabic flagships when present
    const resolvedFlagship = multiviewResolveSlots(bigCatalog, []);
    assert.deepEqual(resolvedFlagship.map((c) => c.id), MULTIVIEW_DEFAULT_IDS);

    // Priority: pinned -> most-viewed -> favorites -> recent -> flagships
    const resolvedTop = multiviewResolveSlots(bigCatalog, [], {
      topViewedIds: ["AlHadath.sa", "AlArabiya.ae"],
      favoriteIds: ["ZarokTV.tr"],
      recentIds: ["AVAMedia.iq"],
    });
    assert.deepEqual(resolvedTop.map((c) => c.id), ["AlHadath.sa", "AlArabiya.ae", "ZarokTV.tr", "AVAMedia.iq"]);

    // Shuffle 4 prefers fresh unseen channels when >= 8 playable channels exist
    const current = ["RudawTV.iq", "Kurdistan24.iq", "AlJazeeraArabic.qa", "KurdistanTV.iq"];
    const shuffled = multiviewPickRandomSlots(bigCatalog, current, 4, () => 0.42);
    assert.equal(shuffled.length, 4);
    assert.equal(new Set(shuffled.map((c) => c.id)).size, 4);
    assert.ok(shuffled.every((c) => !current.includes(c.id)), "Shuffle 4 must pick fresh channels when enough unseen channels exist");

    // Mount with Top 4 & Shuffle 4 buttons in .multiview-bar
    globalThis.Hls = class BarFakeHls {
      static Events = { MEDIA_ATTACHED: "ma", MANIFEST_PARSED: "mp", ERROR: "err" };
      static isSupported() { return true; }
      on() {}
      attachMedia() {}
      loadSource() {}
      destroy() {}
    };
    const rootEl = createTestNode("section");
    const quad = multiviewCreateController({
      rootEl,
      getLang: () => "en",
      getChannels: () => bigCatalog,
      getTopViewedIds: () => ["AlHadath.sa", "AlArabiya.ae", "ZarokTV.tr", "AVAMedia.iq"],
      rng: () => 0.25,
    });
    assert.equal(quad.mount(), true);
    assert.deepEqual(quad.getSlotIds(), ["AlHadath.sa", "AlArabiya.ae", "ZarokTV.tr", "AVAMedia.iq"]);

    const shuffleBtn = rootEl.querySelector(".multiview-shuffle-btn");
    const topBtn = rootEl.querySelector(".multiview-top-btn");
    assert.ok(shuffleBtn && topBtn, "Multi-View bar must render Top 4 and Shuffle 4 buttons");

    shuffleBtn.dispatch("click");
    assert.equal(new Set(quad.getSlotIds()).size, 4);
    assert.notDeepEqual(quad.getSlotIds(), ["AlHadath.sa", "AlArabiya.ae", "ZarokTV.tr", "AVAMedia.iq"]);

    topBtn.dispatch("click");
    assert.deepEqual(quad.getSlotIds(), ["AlHadath.sa", "AlArabiya.ae", "ZarokTV.tr", "AVAMedia.iq"]);
    quad.unmount();
  });

  it("blocks fullscreen entry outside Watch mode via canFullscreen guard", () => {
    let allowFs = false;
    const remote = createTvRemoteController({
      getLang: () => "en",
      canFullscreen: () => allowFs,
    });
    assert.equal(remote.toggleFullscreen(), false);
    assert.equal(remote.isFullscreen(), false);
    allowFs = true;
    assert.equal(remote.toggleFullscreen(), true);
    assert.equal(remote.isFullscreen(), true);
    assert.equal(remote.exitFullscreen(), true);
  });
});
