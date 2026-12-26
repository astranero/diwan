import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createTvRemoteController } from "../web/tv-remote.js";
import { createQuickTuneController, hideQuickOsd, showQuickOsd } from "../web/quick-tune.js";
import { applyChromeLabels } from "../web/i18n.js";
import { StreamPlayer } from "../web/player.js";

function createClassList() {
  const set = new Set();
  return {
    add: (c) => set.add(c),
    remove: (c) => set.delete(c),
    contains: (c) => set.has(c),
    toggle(c, force) {
      const next = force === undefined ? !set.has(c) : Boolean(force);
      if (next) {
        set.add(c);
      } else {
        set.delete(c);
      }
      return next;
    },
  };
}

function createFakeDoc(opts = {}) {
  const docListeners = new Map();
  const bodyChildren = [];
  let fsElement = null;
  let requestCalls = 0;
  let exitCalls = 0;

  const docEl = {
    lang: "ckb",
    dir: "rtl",
    requestFullscreen() {
      requestCalls += 1;
      if (opts.rejectFullscreen) {
        return Promise.reject(new Error("Fullscreen denied"));
      }
      fsElement = docEl;
      return Promise.resolve();
    },
  };

  const body = {
    classList: createClassList(),
    children: bodyChildren,
    appendChild(node) {
      bodyChildren.push(node);
      return node;
    },
  };

  const doc = {
    documentElement: docEl,
    body,
    title: "",
    get fullscreenElement() {
      return fsElement;
    },
    setFullscreenElement(val) {
      fsElement = val;
    },
    exitFullscreen() {
      exitCalls += 1;
      fsElement = null;
      return Promise.resolve();
    },
    createElement(tag) {
      return {
        tagName: tag.toUpperCase(),
        id: "",
        className: "",
        textContent: "",
        hidden: false,
        attrs: {},
        setAttribute(k, v) { this.attrs[k] = String(v); },
      };
    },
    getElementById(id) {
      return bodyChildren.find((n) => n.id === id) || null;
    },
    addEventListener(type, fn) {
      if (!docListeners.has(type)) {
        docListeners.set(type, new Set());
      }
      docListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      docListeners.get(type)?.delete(fn);
    },
    emit(type, evt = {}) {
      for (const fn of [...(docListeners.get(type) || [])]) {
        fn(evt);
      }
    },
    stats: () => ({ requestCalls, exitCalls }),
  };
  return doc;
}

function createFakeButton() {
  const listeners = new Map();
  const attrs = new Map();
  return {
    textContent: "",
    title: "",
    attrs,
    setAttribute(k, v) { attrs.set(k, String(v)); },
    getAttribute(k) { return attrs.get(k); },
    addEventListener(type, fn) {
      if (!listeners.has(type)) {
        listeners.set(type, new Set());
      }
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    click() {
      for (const fn of [...(listeners.get("click") || [])]) {
        fn();
      }
    },
  };
}

function makeKeyEvent(props = {}) {
  const evt = {
    key: "",
    keyCode: 0,
    target: { tagName: "BODY" },
    defaultPrevented: false,
    stopped: false,
    preventDefault() { this.defaultPrevented = true; },
    stopPropagation() { this.stopped = true; },
    ...props,
  };
  return evt;
}

describe("Smart TV & VIDAA OS 9.0 remote control & fullscreen controller", () => {
  beforeEach(() => {
    globalThis.document = createFakeDoc();
  });

  afterEach(() => {
    delete globalThis.document;
    delete globalThis.__KTV_TV_ADAPTER__;
    delete globalThis.Hls;
  });

  it("handles VIDAA CH+/CH-, Red/F fullscreen, Back/Return, and media keys accurately", () => {
    const zaps = [];
    let clearedDigits = 0;
    let modalOpen = true;
    let modalClosed = 0;
    const videoEl = {
      hidden: false,
      paused: true,
      playCalls: 0,
      pauseCalls: 0,
      play() { this.playCalls += 1; this.paused = false; return Promise.resolve(); },
      pause() { this.pauseCalls += 1; this.paused = true; },
    };
    const fsBtn = createFakeButton();
    const ctrl = createTvRemoteController({
      fullscreenBtn: fsBtn,
      getLang: () => "en",
      getVideoEl: () => videoEl,
      isModalOpen: () => modalOpen,
      closeModal: () => { modalOpen = false; modalClosed += 1; },
      hasPendingDigits: () => false,
      clearPendingDigits: () => { clearedDigits += 1; },
      onZap: (d) => zaps.push(d),
    });
    ctrl.attach();

    // While modal is open, CH+ and Red are blocked, while VK_BACK (461) closes modal
    assert.equal(ctrl.handleKeydown(makeKeyEvent({ keyCode: 427 })), false);
    assert.equal(ctrl.handleKeydown(makeKeyEvent({ keyCode: 403 })), false);
    const backModalEvt = makeKeyEvent({ keyCode: 461, target: { tagName: "INPUT" } });
    assert.equal(ctrl.handleKeydown(backModalEvt), true);
    assert.equal(backModalEvt.defaultPrevented, true);
    assert.equal(modalClosed, 1);

    // Backspace inside INPUT must NOT close an open modal
    modalOpen = true;
    assert.equal(ctrl.handleKeydown(makeKeyEvent({ key: "Backspace", keyCode: 8, target: { tagName: "INPUT" } })), false);
    assert.equal(modalOpen, true);
    modalOpen = false;

    // CH+ / CH- via numeric keyCode and OIPF key names
    assert.equal(ctrl.handleKeydown(makeKeyEvent({ keyCode: 427 })), true);
    assert.equal(ctrl.handleKeydown(makeKeyEvent({ key: "ChannelDown" })), true);
    assert.equal(ctrl.handleKeydown(makeKeyEvent({ key: "ChannelUp" })), true);
    assert.equal(ctrl.handleKeydown(makeKeyEvent({ keyCode: 428 })), true);
    assert.deepEqual(zaps, [1, -1, 1, -1]);
    assert.equal(clearedDigits, 4);

    // Media keys control active <video>
    assert.equal(ctrl.handleKeydown(makeKeyEvent({ keyCode: 415 })), true);
    assert.equal(videoEl.playCalls, 1);
    assert.equal(ctrl.handleKeydown(makeKeyEvent({ keyCode: 19 })), true);
    assert.equal(videoEl.pauseCalls, 1);
    assert.equal(ctrl.handleKeydown(makeKeyEvent({ keyCode: 179 })), true);
    assert.equal(videoEl.playCalls, 2);
    assert.equal(ctrl.handleKeydown(makeKeyEvent({ keyCode: 413 })), true);
    assert.equal(videoEl.pauseCalls, 2);

    // Hidden video ignores media keys cleanly
    videoEl.hidden = true;
    assert.equal(ctrl.handleKeydown(makeKeyEvent({ key: "MediaPlay" })), false);

    // Back/Escape when neither modal nor fullscreen is active must NOT preventDefault
    const idleBack = makeKeyEvent({ key: "Backspace", keyCode: 8 });
    assert.equal(ctrl.handleKeydown(idleBack), false);
    assert.equal(idleBack.defaultPrevented, false);

    // Ctrl+F and 'f' inside INPUT must NOT trigger fullscreen
    assert.equal(ctrl.handleKeydown(makeKeyEvent({ key: "f", ctrlKey: true })), false);
    assert.equal(ctrl.handleKeydown(makeKeyEvent({ key: "f", target: { tagName: "INPUT" } })), false);
    assert.equal(ctrl.isFullscreen(), false);

    ctrl.detach();
  });

  it("toggles documentElement fullscreen keeping #tv-osd visible, syncs button labels, and falls back to CSS when rejected", async () => {
    const fsBtn = createFakeButton();
    let lang = "ckb";
    const ctrl = createTvRemoteController({
      fullscreenBtn: fsBtn,
      getLang: () => lang,
    });
    ctrl.attach();
    assert.equal(fsBtn.getAttribute("aria-pressed"), "false");
    assert.ok(fsBtn.textContent.includes("شاشەی تەواو"));

    // Click button -> requests fullscreen on documentElement + adds body.tv-fullscreen
    fsBtn.click();
    assert.equal(globalThis.document.stats().requestCalls, 1);
    assert.equal(globalThis.document.body.classList.contains("tv-fullscreen"), true);
    assert.equal(fsBtn.getAttribute("aria-pressed"), "true");

    // #tv-osd lives under document.body (inside documentElement top layer)
    showQuickOsd("01 · ڕووداو");
    const osd = globalThis.document.getElementById("tv-osd");
    assert.ok(osd && osd.hidden === false);
    hideQuickOsd();

    // Backspace (8), GoBack, BrowserBack, 10009, and Escape exit fullscreen with preventDefault
    for (const backProps of [
      { key: "Backspace", keyCode: 8 },
      { key: "GoBack" },
      { key: "BrowserBack" },
      { keyCode: 10009 },
      { key: "Escape" },
    ]) {
      if (!ctrl.isFullscreen()) {
        ctrl.toggleFullscreen();
      }
      assert.equal(ctrl.isFullscreen(), true);
      const evt = makeKeyEvent(backProps);
      assert.equal(ctrl.handleKeydown(evt), true);
      assert.equal(evt.defaultPrevented, true);
      assert.equal(ctrl.isFullscreen(), false);
    }

    // Native fullscreenchange (e.g., browser Escape) clears body.tv-fullscreen
    ctrl.toggleFullscreen();
    globalThis.document.setFullscreenElement(null);
    globalThis.document.emit("fullscreenchange");
    assert.equal(globalThis.document.body.classList.contains("tv-fullscreen"), false);
    assert.equal(fsBtn.getAttribute("aria-pressed"), "false");

    // CSS fallback when Fullscreen API rejects
    ctrl.detach();
    globalThis.document = createFakeDoc({ rejectFullscreen: true });
    lang = "en";
    const fallbackCtrl = createTvRemoteController({ fullscreenBtn: fsBtn, getLang: () => lang });
    fallbackCtrl.attach();
    fallbackCtrl.handleKeydown(makeKeyEvent({ keyCode: 403 }));
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(globalThis.document.body.classList.contains("tv-fullscreen"), true);
    assert.equal(fallbackCtrl.isFullscreen(), true);
    assert.ok(fsBtn.textContent.includes("Exit"));
    fallbackCtrl.handleKeydown(makeKeyEvent({ key: "F" }));
    assert.equal(fallbackCtrl.isFullscreen(), false);
    fallbackCtrl.detach();
  });

  it("guards Tizen-owned keys (427/428/403/10009) from double-firing and delegates fullscreen to __KTV_TV_ADAPTER__", () => {
    const zaps = [];
    let adapterFsToggles = 0;
    globalThis.__KTV_TV_ADAPTER__ = {
      toggleFullscreen() {
        adapterFsToggles += 1;
        globalThis.document.body.classList.toggle("tv-fullscreen");
      },
    };
    const fsBtn = createFakeButton();
    const ctrl = createTvRemoteController({
      fullscreenBtn: fsBtn,
      getLang: () => "kmr",
      onZap: (d) => zaps.push(d),
    });
    ctrl.attach();

    assert.equal(ctrl.handleKeydown(makeKeyEvent({ keyCode: 427, key: "ChannelUp" })), false);
    assert.equal(ctrl.handleKeydown(makeKeyEvent({ keyCode: 428, key: "ChannelDown" })), false);
    assert.equal(ctrl.handleKeydown(makeKeyEvent({ keyCode: 403, key: "ColorF0Red" })), false);
    assert.equal(ctrl.handleKeydown(makeKeyEvent({ keyCode: 10009 })), false);
    assert.equal(zaps.length, 0);
    assert.equal(adapterFsToggles, 0);

    // Button click & 'f' key still delegate cleanly to Tizen adapter
    fsBtn.click();
    assert.equal(adapterFsToggles, 1);
    assert.equal(ctrl.isFullscreen(), true);
    assert.equal(ctrl.handleKeydown(makeKeyEvent({ key: "f" })), true);
    assert.equal(adapterFsToggles, 2);
    assert.equal(ctrl.isFullscreen(), false);

    // OIPF VK_BACK (461) still exits fullscreen when Tizen adapter is present
    ctrl.toggleFullscreen();
    assert.equal(ctrl.handleKeydown(makeKeyEvent({ keyCode: 461 })), true);
    assert.equal(ctrl.isFullscreen(), false);
    ctrl.detach();
  });

  it("handles Smart TV Unidentified numeric keyCodes (48..57) and coordinates Backspace with digit buffer", () => {
    const tuned = [];
    const notices = [];
    const channels = [
      { id: "Ch1.iq", name_en: "Ch 1" },
      { id: "Ch2.iq", name_en: "Ch 2" },
      { id: "Ch3.iq", name_en: "Ch 3" },
    ];
    const quick = createQuickTuneController({
      getChannels: () => channels,
      isBlocked: () => false,
      showNotice: (txt) => notices.push(txt),
      hideNotice: () => {},
      onZap: () => {},
      onSelectChannel: (ch) => tuned.push(ch.id),
      commitDelayMs: 500,
    });
    const remote = createTvRemoteController({
      getLang: () => "en",
      hasPendingDigits: () => quick.hasPendingDigits(),
    });

    // Enter fullscreen, then type Unidentified keyCode 50 ('2')
    remote.toggleFullscreen();
    assert.equal(quick.hasPendingDigits(), false);
    quick.handleKeydown(makeKeyEvent({ key: "Unidentified", keyCode: 50 }));
    assert.equal(quick.hasPendingDigits(), true);
    assert.deepEqual(notices, ["CH 2"]);

    // Shift+1 ('!' with keyCode 49) must NOT be misparsed as digit '1'
    quick.handleKeydown(makeKeyEvent({ key: "!", keyCode: 49 }));
    assert.deepEqual(notices, ["CH 2"]);

    // Backspace deletes pending digit (preventDefault + stopPropagation) and must NOT exit fullscreen
    const bsEvt = makeKeyEvent({ key: "Backspace", keyCode: 8 });
    quick.handleKeydown(bsEvt);
    assert.equal(bsEvt.defaultPrevented, true);
    assert.equal(bsEvt.stopped, true);
    assert.equal(quick.hasPendingDigits(), false);
    assert.equal(remote.handleKeydown(bsEvt), false);
    assert.equal(remote.isFullscreen(), true);

    // Typing '3' via Unidentified keyCode 51 + Enter tunes Ch3
    quick.handleKeydown(makeKeyEvent({ key: "Unidentified", keyCode: 51 }));
    quick.handleKeydown(makeKeyEvent({ key: "Enter" }));
    assert.deepEqual(tuned, ["Ch3.iq"]);

    // Now with no pending digits, Backspace cleanly exits fullscreen
    assert.equal(remote.handleKeydown(makeKeyEvent({ key: "Backspace", keyCode: 8 })), true);
    assert.equal(remote.isFullscreen(), false);
  });

  it("syncs fullscreenBtn label via applyChromeLabels across ckb, kmr, and en", () => {
    const stub = () => ({ textContent: "", title: "", placeholder: "", setAttribute() {}, classList: createClassList(), dataset: {} });
    const fsBtn = createFakeButton();
    const dom = {
      appTitle: stub(), appSubtitle: stub(), addChannelsBtn: stub(), unmuteBtn: stub(),
      channelListHeading: stub(), quickSwitcher: stub(), channelPicker: stub(),
      prevChannelBtn: stub(), nextChannelBtn: stub(), searchInput: stub(),
      dialectSelect: stub(), categorySelect: stub(), favToggle: stub(),
      webOnlyToggle: stub(), keyboardHint: stub(), castBtn: stub(),
      playerPlaceholder: stub(), fullscreenBtn: fsBtn, langButtons: [],
    };
    applyChromeLabels(dom, "en", true);
    assert.equal(fsBtn.textContent, "Fullscreen");
    globalThis.document.body.classList.add("tv-fullscreen");
    applyChromeLabels(dom, "kmr", true);
    assert.ok(fsBtn.textContent.includes("Ji Dîmendera Tam"));
  });

  it("falls back from native HLS error to hls.js on the SAME URL before advancing to backup_hls", () => {
    const loadedHlsUrls = [];
    let hlsErrorCb = null;
    const videoEvents = [];
    const listeners = new Map();
    const videoEl = {
      hidden: true,
      src: "",
      canPlayType: () => "maybe",
      pause: () => {},
      load() { videoEvents.push("load"); },
      play: () => Promise.resolve(),
      removeAttribute(attr) {
        videoEvents.push(`removeAttribute:${attr}`);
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
      removeEventListener(type, fn) { listeners.get(type)?.delete(fn); },
      emit(type) { for (const fn of [...(listeners.get(type) || [])]) { fn(); } },
    };

    globalThis.Hls = class FallbackHls {
      static Events = { MEDIA_ATTACHED: "mediaAttached", MANIFEST_PARSED: "manifestParsed", ERROR: "error" };
      static ErrorTypes = { NETWORK_ERROR: "networkError", MEDIA_ERROR: "mediaError" };
      static isSupported() { return true; }
      on(evt, fn) {
        if (evt === "mediaAttached") { this._onAttached = fn; }
        if (evt === "error") { hlsErrorCb = fn; }
      }
      attachMedia() { this._onAttached?.(); }
      loadSource(url) { loadedHlsUrls.push(url); }
      destroy() {}
    };

    const origNavDesc = Object.getOwnPropertyDescriptor(globalThis, "navigator");
    Object.defineProperty(globalThis, "navigator", {
      value: { userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15" },
      configurable: true,
    });
    const errors = [];
    const player = new StreamPlayer({
      videoEl,
      youtubeHostEl: { hidden: true, replaceChildren() {} },
      statusEl: { hidden: true, textContent: "" },
      castBtn: { hidden: true, addEventListener() {} },
      nativeStallTimeoutMs: 0,
      onError: (k) => errors.push(k),
    });
    try {

    const channel = {
      id: "VidaaTest.iq",
      hls_url: "https://primary.example.org/master.m3u8",
      backup_hls: ["https://backup.example.org/master.m3u8"],
      native_ok: true,
      browser_ok: true,
      probe_status: "ok",
    };

    // Initial playback prefers native HLS (preserving Safari AirPlay 2)
    assert.equal(player.play(channel), "hls");
    assert.equal(videoEl.src, "https://primary.example.org/master.m3u8");
    assert.deepEqual(loadedHlsUrls, []);

    // Native error clears src, calls load(), and retries SAME primary URL via hls.js
    videoEl.emit("error");
    assert.deepEqual(videoEvents, ["removeAttribute:src", "load"]);
    assert.deepEqual(loadedHlsUrls, ["https://primary.example.org/master.m3u8"]);
    assert.equal(errors.length, 0);

    // Fatal hls.js error on primary advances to backup_hls
    hlsErrorCb({}, { fatal: true, type: "networkError" });
    assert.equal(videoEl.src, "https://backup.example.org/master.m3u8");

    // Native error on backup retries backup via hls.js, then fatal error reports streamError
    videoEl.emit("error");
    assert.deepEqual(loadedHlsUrls, [
      "https://primary.example.org/master.m3u8",
      "https://backup.example.org/master.m3u8",
    ]);
    hlsErrorCb({}, { fatal: true, type: "networkError" });
    assert.deepEqual(errors, ["streamError"]);

    // Stale hls.js error after channel switch must NOT disrupt the newly active channel
    const staleCb = hlsErrorCb;
    assert.equal(player.play(channel), "hls");
    staleCb({}, { fatal: true, type: "networkError" });
    assert.equal(videoEl.src, "https://primary.example.org/master.m3u8");
    assert.deepEqual(errors, ["streamError"]);
    } finally {
      if (origNavDesc) {
        Object.defineProperty(globalThis, "navigator", origNavDesc);
      } else {
        delete globalThis.navigator;
      }
    }
  });

  it("includes all Cinema modules, self-hosted hls.min.js & fonts in Service Worker shell cache v25, keeps #fullscreen-btn accessible, and sizes Multi-View picker rows", () => {
    const swPath = path.resolve(import.meta.dirname, "../web/sw.js");
    const swText = fs.readFileSync(swPath, "utf-8");
    assert.ok(swText.includes('SHELL_CACHE = "kurdish-tv-shell-v25"'));
    for (const asset of [
      "./vendor/hls.min.js",
      "./regions.js",
      "./world-directory.js",
      "./player-recovery.js",
      "./icons/icon-512.png",
      "./icons.js",
      "./error-log.js",
      "./ambient-glow.js",
      "./cinema-controls.js",
      "./channel-wall.js",
      "./multiview.js",
      "./tv-remote.js",
      "./user-prefs.js",
      "./modal-a11y.js",
      "./discovery-bar.js",
      "./filter-panel.js",
      "./epg-guide.js",
      "./cinema-stage.js",
      "./settings-view.js",
      "./cinema-hud.js",
      "./assets/fonts/Vazirmatn-Regular.woff2",
      "./assets/fonts/Vazirmatn-Bold.woff2",
      "./assets/fonts/NotoSansArabic-Regular.woff2",
      "./assets/fonts/NotoSansArabic-Bold.woff2",
    ]) {
      assert.ok(swText.includes(`"${asset}"`), `Missing SW shell asset: ${asset}`);
    }
    const cssText = fs.readFileSync(path.resolve(import.meta.dirname, "../web/styles.css"), "utf-8");
    assert.ok(cssText.includes("body.tv-fullscreen #fullscreen-btn"));
    assert.ok(cssText.includes(".multiview-picker-list .guide-drawer-row"));
    assert.ok(!cssText.includes("body.tv-fullscreen .player-meta,\n"));
  });

  it("handles VIDAA Back/Unidentified Enter+Escape on digit buffer, blurs editable focus on Red 403, and suppresses key-repeat strobing", async () => {
    const tuned = [];
    const channels = [{ id: "Ch1.iq", name_en: "Ch 1" }, { id: "Ch2.iq", name_en: "Ch 2" }];
    const quick = createQuickTuneController({
      getChannels: () => channels,
      isBlocked: () => false,
      showNotice: () => {},
      hideNotice: () => {},
      onZap: () => {},
      onSelectChannel: (c) => tuned.push(c.id),
      commitDelayMs: 30,
    });
    let blurred = 0;
    let modalOpen = false;
    globalThis.document.activeElement = { tagName: "INPUT", blur() { blurred += 1; globalThis.document.activeElement = { tagName: "BODY" }; } };
    const remote = createTvRemoteController({
      getLang: () => "en",
      isModalOpen: () => modalOpen,
      closeModal: () => { modalOpen = false; },
      hasPendingDigits: () => quick.hasPendingDigits(),
      clearPendingDigits: () => quick.clearBuffer(),
    });

    // Red (403) while focused in INPUT blurs activeElement and enters fullscreen
    assert.equal(remote.handleKeydown(makeKeyEvent({ keyCode: 403, target: globalThis.document.activeElement })), true);
    assert.equal(blurred, 1);
    assert.equal(remote.isFullscreen(), true);

    // Held 'f' / Red repeat must NOT strobe fullscreen off
    const repFs = makeKeyEvent({ key: "f", repeat: true });
    assert.equal(remote.handleKeydown(repFs), false);
    assert.equal(repFs.defaultPrevented, true);
    assert.equal(remote.isFullscreen(), true);

    // Digit '2' then VIDAA Back (461) cancels buffer WITHOUT exiting fullscreen or tuning after timer
    quick.handleKeydown(makeKeyEvent({ key: "Unidentified", keyCode: 50 }));
    const back461 = makeKeyEvent({ key: "Unidentified", keyCode: 461 });
    quick.handleKeydown(back461);
    assert.equal(remote.handleKeydown(back461), false);
    assert.equal(quick.hasPendingDigits(), false);
    assert.equal(remote.isFullscreen(), true);
    await new Promise((r) => setTimeout(r, 50));
    assert.deepEqual(tuned, []);

    // Unidentified digit '1' + Unidentified Enter (13) commits immediately
    quick.handleKeydown(makeKeyEvent({ key: "Unidentified", keyCode: 49 }));
    quick.handleKeydown(makeKeyEvent({ key: "Unidentified", keyCode: 13 }));
    assert.deepEqual(tuned, ["Ch1.iq"]);

    // Unidentified Escape (27) closes modal, and repeat Escape must NOT immediately exit fullscreen
    modalOpen = true;
    assert.equal(remote.handleKeydown(makeKeyEvent({ key: "Unidentified", keyCode: 27 })), true);
    assert.equal(modalOpen, false);
    assert.equal(remote.isFullscreen(), true);
    const repEsc = makeKeyEvent({ key: "Escape", keyCode: 27, repeat: true });
    assert.equal(remote.handleKeydown(repEsc), false);
    assert.equal(repEsc.defaultPrevented, true);
    assert.equal(remote.isFullscreen(), true);

    // applyChromeLabels respects native fullscreenElement even without body.tv-fullscreen
    globalThis.document.body.classList.remove("tv-fullscreen");
    globalThis.document.setFullscreenElement({ tagName: "VIDEO" });
    const stub = () => ({ textContent: "", title: "", placeholder: "", setAttribute() {}, classList: createClassList(), dataset: {} });
    const fsBtn = createFakeButton();
    applyChromeLabels({
      appTitle: stub(), appSubtitle: stub(), addChannelsBtn: stub(), unmuteBtn: stub(),
      channelListHeading: stub(), quickSwitcher: stub(), channelPicker: stub(),
      prevChannelBtn: stub(), nextChannelBtn: stub(), searchInput: stub(),
      dialectSelect: stub(), categorySelect: stub(), favToggle: stub(),
      webOnlyToggle: stub(), keyboardHint: stub(), castBtn: stub(),
      playerPlaceholder: stub(), fullscreenBtn: fsBtn, langButtons: [],
    }, "en", true);
    assert.equal(fsBtn.getAttribute("aria-pressed"), "true");
    assert.ok(fsBtn.textContent.includes("Exit"));
  });
});
