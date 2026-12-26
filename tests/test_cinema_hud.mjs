import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import {
  cinemaStageCreateController,
  cinemaStageFormatSignal,
  cinemaStageRenderDockHeader,
  cinemaStageSelectFlagshipTiles,
} from "../web/cinema-stage.js";
import { cinemaHudCreateController } from "../web/cinema-hud.js";
import { createQuickTuneController } from "../web/quick-tune.js";
import { createTvRemoteController, detectTvEnvironment } from "../web/tv-remote.js";
import { StreamPlayer } from "../web/player.js";

function makeNode(tag) {
  const listeners = new Map();
  const attrs = new Map();
  const classes = new Set();
  const el = {
    tagName: tag.toUpperCase(),
    children: [],
    parentNode: null,
    dataset: {},
    textContent: "",
    title: "",
    hidden: false,
    disabled: false,
    value: 0,
    max: 100,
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
    setAttribute(k, v) { attrs.set(k, String(v)); },
    getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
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
    contains(target) { return target === el || el.children.some((c) => c.contains?.(target)); },
    closest(sel) {
      const cls = sel.startsWith(".") ? sel.slice(1) : "";
      let cur = el;
      while (cur) {
        if (cls && cur.classList.contains(cls)) { return cur; }
        cur = cur.parentNode;
      }
      return null;
    },
    querySelectorAll(sel) {
      const out = [];
      const cls = sel.startsWith(".") ? sel.slice(1) : "";
      const walk = (node) => {
        for (const c of node.children) {
          const hit = (cls && c.classList.contains(cls)) || (sel.includes("button") && c.tagName === "BUTTON");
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
    dispatch(type, evt = {}) {
      for (const fn of listeners.get(type) || []) { fn(evt); }
    },
    focus() { el.focused += 1; globalThis.document.activeElement = el; },
  };
  return el;
}

const TEST_CHANNELS = Array.from({ length: 22 }, (_, i) => ({
  id: i === 0 ? "RudawTV.iq" : i === 1 ? "Kurdistan24.iq" : i === 2 ? "Kurdsat.iq" : i === 3 ? "AVAMedia.iq" : `Ch${i + 1}.iq`,
  name_ckb: `کەناڵ ${i + 1}`,
  name_kmr: `Qenal ${i + 1}`,
  name_en: i === 0 ? "Rudaw TV" : i === 1 ? "Kurdistan 24" : `Channel ${i + 1}`,
  category: i % 2 === 0 ? "news" : "general",
  dialect: "multi",
  hls_url: `https://cdn.example.org/ch${i + 1}/master.m3u8`,
  native_ok: true,
  browser_ok: true,
  youtube: i === 0 ? { channel_id: "UCAUHoE2Ykw0sguyi5AjhrjQ", live_now: true } : null,
}));

describe("Cinema Stage, Broadcast HUD, Quick-Tune 0/L/M/G, TV Detection & Tizen Adapter", () => {
  let docListeners;

  beforeEach(() => {
    docListeners = new Map();
    globalThis.document = {
      documentElement: { dir: "rtl" },
      body: makeNode("body"),
      activeElement: null,
      pictureInPictureEnabled: true,
      createElement: makeNode,
      createDocumentFragment: () => ({ isFragment: true, children: [], appendChild(c) { this.children.push(c); } }),
      addEventListener(type, fn) {
        if (!docListeners.has(type)) { docListeners.set(type, new Set()); }
        docListeners.get(type).add(fn);
      },
      removeEventListener(type, fn) { docListeners.get(type)?.delete(fn); },
    };
  });

  afterEach(() => {
    delete globalThis.document;
    delete globalThis.Hls;
    delete globalThis.__KTV_TV_ADAPTER__;
  });

  it("renders Cinema Hero Resume CTA + 4 flagship tiles, LIVE 1080p telemetry, and Retry/YouTube/Next error recovery", async () => {
    assert.equal(cinemaStageFormatSignal({ height: 1080 }, "en"), "LIVE · 1080p HD");
    assert.equal(cinemaStageFormatSignal({ height: 576 }, "ckb"), "ڕاستەوخۆ · 576p");
    assert.equal(cinemaStageFormatSignal({ mode: "youtube" }, "en"), "LIVE · YouTube");

    const pickedTiles = cinemaStageSelectFlagshipTiles(TEST_CHANNELS, new Set(["Ch10.iq"]), "RudawTV.iq", 4);
    assert.equal(pickedTiles.length, 4);
    assert.equal(pickedTiles[0].id, "Ch10.iq", "Favorites must come first in flagship tiles");
    assert.ok(!pickedTiles.some((c) => c.id === "RudawTV.iq"), "Resume channel excluded from 4 tiles");

    const els = {
      stage: makeNode("div"), hero: makeNode("div"), heroActions: makeNode("div"),
      placeholder: makeNode("div"), tuningOverlay: makeNode("div"), tuningText: makeNode("span"),
      signalPill: makeNode("div"), signalText: makeNode("span"), status: makeNode("div"),
      errorCard: makeNode("div"), errorText: makeNode("p"), errorActions: makeNode("div"),
    };
    const events = [];
    const stage = cinemaStageCreateController({
      els,
      signalHideMs: 25,
      getLang: () => "en",
      getChannels: () => TEST_CHANNELS,
      getFavorites: () => new Set(["Ch10.iq"]),
      getEpgByChannel: () => new Map(),
      getResumeChannel: () => TEST_CHANNELS[0],
      onSelectChannel: (ch) => events.push(`select:${ch.id}`),
      onRetry: () => events.push("retry"),
      onTryYoutube: (ch) => events.push(`yt:${ch.id}`),
      onZap: (d) => events.push(`zap:${d}`),
    });

    stage.renderHero();
    const resumeBtn = els.heroActions.querySelector(".cinema-resume-btn");
    assert.ok(resumeBtn.children[0].textContent.includes("Resume Rudaw TV"));
    resumeBtn.dispatch("click");
    els.heroActions.querySelectorAll(".cinema-hero-tile")[0].dispatch("click");
    assert.deepEqual(events, ["select:RudawTV.iq", "select:Ch10.iq"]);

    // Tuning -> Playing -> Telemetry -> Auto-fade
    stage.setPlaybackState("tuning", TEST_CHANNELS[0]);
    assert.equal(els.hero.hidden, true);
    assert.equal(els.tuningOverlay.hidden, false);
    stage.setPlaybackState("playing", TEST_CHANNELS[0]);
    stage.updateTelemetry({ height: 1080 });
    assert.equal(els.tuningOverlay.hidden, true);
    assert.equal(els.signalText.textContent, "LIVE · 1080p HD");
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(els.signalPill.classList.contains("is-faded"), true);

    // Inline error recovery renders Retry + Try YouTube (when YT exists) + Next
    stage.showError("streamError", TEST_CHANNELS[0]);
    assert.equal(els.errorCard.hidden, false);
    const btns = els.errorActions.querySelectorAll("button");
    assert.equal(btns.length, 3);
    btns[0].dispatch("click");
    btns[1].dispatch("click");
    btns[2].dispatch("click");
    assert.deepEqual(events.slice(2), ["retry", "yt:RudawTV.iq", "zap:1"]);

    // Channel without YouTube renders only Retry + Next
    stage.showError("streamError", TEST_CHANNELS[1]);
    assert.equal(els.errorActions.querySelectorAll("button").length, 2);

    // youtubeOffline hides redundant Try YouTube CTA and refreshLocale() updates error text live
    let dynLang = "en";
    const locStage = cinemaStageCreateController({
      els, getLang: () => dynLang, getChannels: () => TEST_CHANNELS, getFavorites: () => new Set(),
      getEpgByChannel: () => new Map(), getResumeChannel: () => TEST_CHANNELS[0],
    });
    locStage.showError("youtubeOffline", TEST_CHANNELS[0]);
    assert.equal(els.errorActions.querySelectorAll("button").length, 2);
    const enErr = els.errorText.textContent;
    dynLang = "ckb";
    locStage.refreshLocale();
    assert.notEqual(els.errorText.textContent, enErr);

    // Dock crest populates live node in place so <img> error swaps to monogram instead of mutating detached span
    const dockEls = {
      nowTitle: makeNode("bdi"), nowSecondary: makeNode("bdi"), nowChannelCrest: makeNode("span"),
      nowEpg: makeNode("span"), nextEpg: makeNode("span"), nowEpgProgress: makeNode("progress"),
      nowEpgDesc: makeNode("p"), favActiveBtn: makeNode("button"), switchSourceBtn: makeNode("button"),
      openYoutubeLink: makeNode("a"),
    };
    const chWithLogo = { ...TEST_CHANNELS[0], logo: "https://cdn.example.org/broken.png" };
    cinemaStageRenderDockHeader(dockEls, chWithLogo, {
      lang: "en", favorites: new Set(), activeMode: "hls",
      epgByChannel: new Map(), canPlayHls: () => true,
    });
    const dockImg = dockEls.nowChannelCrest.querySelector(".channel-logo-img");
    assert.ok(dockImg);
    dockImg.dispatch("error");
    assert.equal(dockEls.nowChannelCrest.classList.contains("is-monogram"), true);
    assert.ok(dockEls.nowChannelCrest.querySelector(".channel-logo-fallback"));
  });

  it("controls top-anchored Fullscreen HUD, Guide Drawer, Quality menu, Sleep timer & Theater mode", async () => {
    const els = {
      hudBar: makeNode("div"), guideDrawer: makeNode("aside"), qualityWrap: makeNode("div"),
      qualityBtn: makeNode("button"), qualityPopover: makeNode("div"),
      airplayBtn: makeNode("button"), pipBtn: makeNode("button"),
      sleepBtn: makeNode("button"), theaterBtn: makeNode("button"), fullscreenBtn: makeNode("button"),
    };
    let fullscreen = true;
    let lang = "en";
    let hasQuality = true;
    let selectedQuality = -1;
    let sleepExpired = 0;
    const tuned = [];

    const hud = cinemaHudCreateController({
      els,
      hudHideMs: 25,
      sleepTickMs: 20,
      getLang: () => lang,
      getActiveChannel: () => TEST_CHANNELS[0],
      getChannels: () => TEST_CHANNELS.slice(0, 3),
      getEpgByChannel: () => new Map(),
      getTelemetry: () => ({ height: 1080 }),
      getQualityLevels: () => (hasQuality ? [
        { index: -1, height: 0, bitrate: 0, active: selectedQuality === -1 },
        { index: 1, height: 1080, bitrate: 4500000, active: selectedQuality === 1 },
        { index: 0, height: 720, bitrate: 2200000, active: selectedQuality === 0 },
      ] : []),
      getVideoEl: () => ({ webkitShowPlaybackTargetPicker() {}, requestPictureInPicture() {} }),
      isHlsPlaying: () => true,
      isFullscreen: () => fullscreen,
      hasPreviousChannel: () => true,
      onSelectChannel: (ch) => tuned.push(ch.id),
      onSelectQuality: (idx) => { selectedQuality = idx; },
      onSleepExpire: () => { sleepExpired += 1; },
    });

    hud.showHud();
    assert.equal(els.hudBar.hidden, false);
    assert.equal(els.hudBar.classList.contains("is-hidden"), false);
    assert.equal(globalThis.document.body.classList.contains("hud-visible"), true);

    // Language switch refreshes visible fullscreen HUD bar immediately
    const enHud = els.hudBar.querySelectorAll("button").map((b) => b.textContent).join("|");
    lang = "ckb";
    hud.syncAll();
    const ckbHud = els.hudBar.querySelectorAll("button").map((b) => b.textContent).join("|");
    assert.notEqual(ckbHud, enHud);
    lang = "en";
    hud.syncAll();

    await new Promise((r) => setTimeout(r, 40));
    assert.equal(els.hudBar.classList.contains("is-hidden"), true);
    assert.equal(globalThis.document.body.classList.contains("hud-visible"), false);

    // Fullscreen Guide drawer opens, lists channels, and tunes cleanly
    hud.openGuideDrawer();
    assert.equal(hud.isGuideDrawerOpen(), true);
    const rows = els.guideDrawer.querySelectorAll(".guide-drawer-row");
    assert.equal(rows.length, 3);
    rows[1].dispatch("click");
    assert.equal(hud.isGuideDrawerOpen(), false);
    assert.deepEqual(tuned, ["Kurdistan24.iq"]);

    // Quality popover, outside click dismiss, and non-ABR reset (prevents stuck overlay lockout!)
    hud.syncAll();
    assert.equal(els.qualityWrap.hidden, false);
    assert.equal(els.airplayBtn.hidden, false);
    assert.equal(els.pipBtn.hidden, false);
    els.qualityBtn.dispatch("click");
    assert.equal(hud.isQualityOpen(), true);
    for (const fn of [...(docListeners.get("click") || [])]) { fn({ target: makeNode("div") }); }
    assert.equal(hud.isQualityOpen(), false, "Outside click must dismiss quality popover");

    els.qualityBtn.dispatch("click");
    assert.equal(hud.isQualityOpen(), true);
    hasQuality = false;
    hud.syncAll();
    assert.equal(hud.isQualityOpen(), false, "Switching to 0-level channel must reset qualityOpen");
    hasQuality = true;
    hud.syncAll();

    els.qualityBtn.dispatch("click");
    els.qualityPopover.querySelectorAll(".quality-option")[1].dispatch("click");
    assert.equal(selectedQuality, 1);
    assert.equal(hud.isQualityOpen(), false);

    // Theater mode toggles body.theater-mode
    els.theaterBtn.dispatch("click");
    assert.equal(globalThis.document.body.classList.contains("theater-mode"), true);
    assert.equal(hud.isTheaterMode(), true);

    // Sleep timer cycles 30 -> 60 -> 90 -> 0 cleanly
    assert.equal(hud.cycleSleep(), 30);
    assert.equal(hud.cycleSleep(), 60);
    assert.equal(hud.cycleSleep(), 90);
    assert.equal(hud.cycleSleep(), 0);
    assert.equal(sleepExpired, 0);
    fullscreen = false;
    hud.syncAll();
    assert.equal(els.hudBar.hidden, true);
  });

  it("handles standalone '0' as Last Channel without breaking '10'/'20'/'02', plus L/M/G/I shortcuts & TV zone jumps", () => {
    const tuned = [];
    const actions = [];
    const quick = createQuickTuneController({
      getChannels: () => TEST_CHANNELS,
      isBlocked: () => false,
      showNotice: () => {},
      hideNotice: () => {},
      onZap: () => {},
      onLastChannel: () => actions.push("last"),
      onToggleMute: () => actions.push("mute"),
      onToggleGuide: () => actions.push("guide"),
      onToggleInfo: () => actions.push("info"),
      onSelectChannel: (ch) => tuned.push(ch.id),
      commitDelayMs: 500,
    });
    const mkEvt = (key, extra = {}) => ({
      key, keyCode: 0, target: { tagName: "BODY" },
      preventDefault() {}, stopPropagation() {}, ...extra,
    });

    // Standalone "0" + Enter -> Last Channel recall
    quick.handleKeydown(mkEvt("0"));
    quick.handleKeydown(mkEvt("Enter"));
    assert.deepEqual(actions, ["last"]);
    assert.deepEqual(tuned, []);

    // Multi-digit "10", "20", "02" still tune channels 10, 20, 2!
    for (const seq of [["1", "0"], ["2", "0"], ["0", "2"]]) {
      for (const d of seq) { quick.handleKeydown(mkEvt(d)); }
      quick.handleKeydown(mkEvt("Enter"));
    }
    assert.deepEqual(tuned, ["Ch10.iq", "Ch20.iq", "Kurdistan24.iq"]);

    // Single-letter shortcuts L, M, G, I
    quick.handleKeydown(mkEvt("l"));
    quick.handleKeydown(mkEvt("m"));
    quick.handleKeydown(mkEvt("g"));
    quick.handleKeydown(mkEvt("i"));
    assert.deepEqual(actions, ["last", "last", "mute", "guide", "info"]);

    // TV environment detection + Info (457) / Guide (458) / PRE-CH (10190) + RTL D-pad zone jumps
    assert.equal(detectTvEnvironment({ userAgent: "Mozilla/5.0 VIDAA/9.0 Odin/111" }, {}), true);
    assert.equal(detectTvEnvironment({ userAgent: "Mozilla/5.0 (Macintosh)" }, { screen: { width: 1440 } }), false);

    const playerBtn = makeNode("button");
    const rowEl = makeNode("div");
    rowEl.className = "channel-row";
    const remoteActions = [];
    const remote = createTvRemoteController({
      getLang: () => "ckb",
      onToggleInfo: () => remoteActions.push("info"),
      onToggleGuide: () => remoteActions.push("guide"),
      onLastChannel: () => remoteActions.push("prech"),
      onToggleMute: () => remoteActions.push("mute"),
      getPlayerFocusTarget: () => playerBtn,
      getListFocusTarget: () => rowEl,
    });
    assert.equal(remote.handleKeydown(mkEvt("Info", { keyCode: 457 })), true);
    assert.equal(remote.handleKeydown(mkEvt("Guide", { keyCode: 458 })), true);
    assert.equal(remote.handleKeydown(mkEvt("", { keyCode: 10190 })), true);
    assert.equal(remote.handleKeydown(mkEvt("", { keyCode: 449 })), true);
    assert.deepEqual(remoteActions, ["info", "guide", "prech", "mute"]);

    // In RTL, ArrowRight from .channel-row jumps focus to player target
    globalThis.document.documentElement.dir = "rtl";
    assert.equal(remote.handleKeydown(mkEvt("ArrowRight", { target: rowEl })), true);
    assert.equal(globalThis.document.activeElement, playerBtn);
  });

  it("supports StreamPlayer quality levels, retry(), toggleMute() and Tizen overlay-first Return + telemetry", () => {
    const levels = [{ height: 480, bitrate: 1200000 }, { height: 1080, bitrate: 4800000 }];
    globalThis.Hls = class QualityHls {
      static Events = { MEDIA_ATTACHED: "ma", MANIFEST_PARSED: "mp", LEVEL_SWITCHED: "ls", ERROR: "err" };
      static isSupported() { return true; }
      constructor() { this.levels = levels; this.currentLevel = -1; this.loadLevel = 1; this._cbs = {}; }
      on(e, fn) { this._cbs[e] = fn; }
      attachMedia() { this._cbs.ma?.(); }
      loadSource() { this._cbs.mp?.(); }
      destroy() {}
    };
    const videoEl = {
      hidden: true, muted: false, volume: 1, paused: false, videoHeight: 1080,
      canPlayType: () => "", pause() {}, load() {}, play: () => Promise.resolve(),
      removeAttribute() {}, addEventListener() {}, removeEventListener() {},
      webkitShowPlaybackTargetPicker() { this.airplayOpened = true; },
    };
    const telemetry = [];
    const player = new StreamPlayer({
      videoEl, youtubeHostEl: { hidden: true, replaceChildren() {} },
      statusEl: { hidden: true, textContent: "" }, castBtn: { hidden: true, addEventListener() {} },
      onError: () => {}, onTelemetry: (info) => telemetry.push(info),
    });
    player.play(TEST_CHANNELS[0]);
    assert.equal(player.getQualityLevels().length, 3);
    assert.equal(player.setQualityLevel(0), true);
    assert.equal(telemetry[telemetry.length - 1].height, 480);
    assert.equal(player.toggleMute(), true);
    assert.equal(videoEl.muted, true);
    assert.equal(player.toggleMute(), false);
    assert.equal(player.showAirPlayPicker(), true);
    assert.equal(videoEl.airplayOpened, true);
    assert.equal(player.retry(), "hls");
    player.stop();

    // Verify tizen/tv-adapter.js ES5 execution: hardware keys, overlay-first Return, syncDisplayRect
    const adapterSrc = fs.readFileSync(path.resolve(import.meta.dirname, "../tizen/tv-adapter.js"), "utf-8");
    const registeredKeys = [];
    const docEvts = {};
    const winEvts = {};
    let overlayClosed = 0;
    let overlayOpen = true;
    let pendingDigits = true;
    let digitsCleared = 0;
    let zapped = 0;
    const sandbox = {
      document: {
        hidden: false,
        body: { classList: { toggle() {} }, appendChild() {} },
        getElementById: () => null,
        createElement: () => ({ style: {}, hidden: false }),
        addEventListener: (t, fn) => { docEvts[t] = fn; },
      },
      window: {
        innerWidth: 1920,
        innerHeight: 1080,
        addEventListener: (t, fn) => { winEvts[t] = fn; },
        tizen: { tvinputdevice: { registerKey: (k) => registeredKeys.push(k) } },
        __KTV_APP__: {
          isModalOpen: () => overlayOpen,
          hasPendingDigits: () => pendingDigits,
          clearPendingDigits() { pendingDigits = false; digitsCleared += 1; },
          zapChannel() { zapped += 1; return TEST_CHANNELS[0]; },
          closeTopOverlay() {
            if (overlayOpen) { overlayOpen = false; overlayClosed += 1; return true; }
            return false;
          },
        },
      },
      setTimeout,
      clearTimeout,
    };
    vm.runInNewContext(adapterSrc, sandbox);
    assert.ok(registeredKeys.includes("Info"));
    assert.ok(registeredKeys.includes("Guide"));
    assert.ok(registeredKeys.includes("0"));
    assert.equal(typeof sandbox.window.__KTV_TV_ADAPTER__.syncDisplayRect, "function");
    assert.equal(typeof winEvts.scroll, "function");

    // CH+ ignored while modal/overlay is open; Return clears pending digits first, then closes overlay
    docEvts.keydown({ keyCode: 427, preventDefault() {} });
    assert.equal(zapped, 0);
    sandbox.window.__KTV_TV_ADAPTER__.toggleFullscreen();
    docEvts.keydown({ keyCode: 10009, preventDefault() {} });
    assert.equal(digitsCleared, 1);
    assert.equal(overlayClosed, 0);
    docEvts.keydown({ keyCode: 10009, preventDefault() {} });
    assert.equal(overlayClosed, 1);
    docEvts.keydown({ keyCode: 427, preventDefault() {} });
    assert.equal(zapped, 1);
  });

  it("drives the 4-Tab Settings Studio with direct tab opening, segmented sleep timer, backdrop, and trilingual kbd shortcuts", async () => {
    const mkRichNode = (tag, id = "") => {
      const n = makeNode(tag);
      n.id = id;
      n.querySelectorAll = (sel) => {
        const out = [];
        const walk = (root) => {
          for (const c of root.children) {
            const hit = (
              (sel === '[role="tab"][data-settings-tab]' && c.getAttribute("role") === "tab" && c.dataset.settingsTab)
              || (sel === '[role="tab"]' && c.getAttribute("role") === "tab")
              || (sel === "[data-settings-panel]" && c.dataset.settingsPanel)
              || (sel === "[data-sleep-step]" && c.dataset.sleepStep !== undefined)
              || (sel === "[data-sv-key]" && c.dataset.svKey)
              || (sel === ".settings-toggle-row" && c.classList.contains("settings-toggle-row"))
              || (sel === "#settings-tabs" && c.id === "settings-tabs")
              || (sel === "#settings-kbd-grid" && c.id === "settings-kbd-grid")
              || (sel === "#settings-world-browse-btn" && c.id === "settings-world-browse-btn")
              || (sel === '[data-sv-stat="catalog"]' && c.dataset.svStat === "catalog")
              || (sel === "button" && c.tagName === "BUTTON")
              || (sel.startsWith(".") && c.classList.contains(sel.slice(1)))
            );
            if (hit) { out.push(c); }
            walk(c);
          }
        };
        walk(n);
        return out;
      };
      n.querySelector = (sel) => n.querySelectorAll(sel)[0] || null;
      return n;
    };

    const popover = mkRichNode("aside", "settings-popover");
    popover.hidden = true;
    const backdrop = mkRichNode("div", "settings-backdrop");
    backdrop.hidden = true;
    const tablist = mkRichNode("div", "settings-tabs");
    const panels = {};
    for (const id of ["general", "channels", "diagnostics", "about"]) {
      const tab = mkRichNode("button");
      tab.setAttribute("role", "tab");
      tab.dataset.settingsTab = id;
      tab.dataset.svKey = `tab${id[0].toUpperCase()}${id.slice(1)}`;
      tablist.appendChild(tab);
      const panel = mkRichNode("div");
      panel.dataset.settingsPanel = id;
      panels[id] = panel;
      popover.appendChild(panel);
    }
    const statNode = mkRichNode("span");
    statNode.dataset.svStat = "catalog";
    const kbdGrid = mkRichNode("div", "settings-kbd-grid");
    const sleep60 = mkRichNode("button");
    sleep60.dataset.sleepStep = "60";
    const worldBtn = mkRichNode("button", "settings-world-browse-btn");
    popover.append(tablist, statNode, kbdGrid, sleep60, worldBtn);

    let lang = "en";
    let openedTabs = [];
    let worldOpens = 0;
    const hud = cinemaHudCreateController({
      els: { settingsPopover: popover, settingsBackdrop: backdrop, settingsBtn: mkRichNode("button"), sleepBtn: mkRichNode("button") },
      getLang: () => lang,
      getSettingsSummary: () => ({ channelCount: 120, packCount: 3 }),
      onSettingsOpen: (tabId) => openedTabs.push(tabId),
      onOpenWorldLists: () => { worldOpens += 1; },
    });

    hud.openSettings("channels");
    assert.equal(hud.isSettingsOpen(), true);
    assert.equal(backdrop.hidden, false);
    assert.equal(panels.channels.hidden, false);
    assert.equal(panels.general.hidden, true);
    assert.deepEqual(openedTabs, ["channels"]);
    assert.ok(statNode.textContent.includes("120"));
    assert.ok(kbdGrid.children.length >= 8, "Shortcuts grid must populate kbd rows");

    // Segmented sleep preset sets 60 min cleanly
    sleep60.dispatch("click", { stopPropagation() {} });
    assert.equal(hud.getSleepRemaining(), 60);
    assert.equal(sleep60.classList.contains("active"), true);
    hud.setSleep(0);
    assert.equal(hud.getSleepRemaining(), 0);

    // Language switch updates studio labels & shortcuts in Sorani (ckb)
    lang = "ckb";
    hud.syncAll();
    assert.ok(statNode.textContent.includes("کەناڵی ڕاستەوخۆ"));

    // Clicking Browse 249 Countries closes Settings and invokes onOpenWorldLists
    worldBtn.dispatch("click", { stopPropagation() {} });
    assert.equal(hud.isSettingsOpen(), false);
    assert.equal(backdrop.hidden, true);
    assert.equal(worldOpens, 1);
  });
});
