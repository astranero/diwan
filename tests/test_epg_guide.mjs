import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import {
  computeProgrammeProgress,
  getChannelUpcoming,
  getOnNowSnapshot,
} from "../web/epg.js";
import { epgGuideCreateController } from "../web/epg-guide.js";
import {
  refreshChannelListEpg,
  renderChannelList,
} from "../web/channel-grid.js";

function createFakeNode(tag) {
  const listeners = new Map();
  const attrs = new Map();
  const classes = new Set();
  const el = {
    tagName: tag.toUpperCase(),
    children: [],
    parentNode: null,
    dataset: {},
    textContent: "",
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
    querySelectorAll(selector) {
      const out = [];
      const cls = selector.startsWith(".") ? selector.slice(1) : "";
      const walk = (node) => {
        for (const child of node.children) {
          const matchCls = cls && child.classList.contains(cls);
          const matchTab = selector === '[role="tab"]' && child.getAttribute("role") === "tab";
          const matchDataTab = selector.startsWith("[data-tab-id=") && selector.includes(`"${child.dataset.tabId}"`);
          const matchFocusable = selector.includes("button") && ["BUTTON", "A", "INPUT"].includes(child.tagName);
          if (matchCls || matchTab || matchDataTab || matchFocusable) { out.push(child); }
          walk(child);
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
    dispatch(type, evt = {}) {
      for (const fn of listeners.get(type) || []) { fn(evt); }
    },
    focus() { el.focused += 1; globalThis.document.activeElement = el; },
  };
  return el;
}

describe("EPG progress helpers, bilingual Schedule/On Now drawer & in-place list refresh", () => {
  let docListeners;

  beforeEach(() => {
    docListeners = new Map();
    globalThis.document = {
      documentElement: { dir: "rtl" },
      activeElement: null,
      createElement: createFakeNode,
      createDocumentFragment: () => ({ isFragment: true, children: [], appendChild(c) { this.children.push(c); } }),
      addEventListener(type, fn) {
        if (!docListeners.has(type)) { docListeners.set(type, new Set()); }
        docListeners.get(type).add(fn);
      },
      removeEventListener(type, fn) { docListeners.get(type)?.delete(fn); },
      emit(type, evt = {}) {
        for (const fn of [...(docListeners.get(type) || [])]) { fn(evt); }
      },
    };
  });

  afterEach(() => {
    delete globalThis.document;
  });

  it("computes programme progress, upcoming schedule slots, and On Now snapshots accurately", () => {
    const start = 1_700_000_000_000;
    const prog = { startMs: start, stopMs: start + 3_600_000, titles: { ckb: "هەواڵ", en: "News" }, descs: { ckb: "وردەکاری هەواڵ", en: "Full bulletin" } };
    assert.equal(computeProgrammeProgress(prog, start + 1_800_000), 50);
    assert.equal(computeProgrammeProgress(prog, start - 5000), 0);
    assert.equal(computeProgrammeProgress(prog, start + 9_000_000), 100);
    assert.equal(computeProgrammeProgress({ startMs: start, stopMs: start }, start), null);
    assert.equal(computeProgrammeProgress(null, start), null);

    const nextProg = { startMs: start + 3_600_000, stopMs: start + 7_200_000, titles: { en: "Debate" }, descs: {} };
    const pastProg = { startMs: start - 7_200_000, stopMs: start - 3_600_000, titles: { en: "Old" }, descs: {} };
    const upcoming = getChannelUpcoming([pastProg, prog, nextProg], start + 1_800_000, 10);
    assert.deepEqual(upcoming.map((p) => p.titles.en), ["News", "Debate"]);

    const channels = [
      { id: "RudawTV.iq", name_en: "Rudaw TV" },
      { id: "NoEpg.iq", name_en: "No EPG TV" },
    ];
    const epgMap = new Map([["RudawTV.iq", [prog, nextProg]]]);
    const snapshot = getOnNowSnapshot(epgMap, channels, start + 1_800_000);
    assert.equal(snapshot.length, 1);
    assert.equal(snapshot[0].channel.id, "RudawTV.iq");
    assert.equal(snapshot[0].progress, 50);
  });

  it("defaults to Channel tab when active channel has EPG and On Now when non-EPG, rendering trilingual <desc>", () => {
    const nowMs = 1_700_000_900_000;
    const prog = {
      startMs: nowMs - 900_000,
      stopMs: nowMs + 2_700_000,
      titles: { ckb: "بەرنامەی سەرەکی", en: "Main Bulletin" },
      descs: { ckb: "گەشتی هەواڵەکانی ڕۆژ", en: "Daily Kurdish news broadcast" },
    };
    const channels = [
      { id: "RudawTV.iq", name_ckb: "ڕووداو", name_en: "Rudaw TV" },
      { id: "NoEpg.iq", name_ckb: "کەناڵی بێ خشتە", name_en: "No EPG TV" },
    ];
    const epgByChannel = new Map([["RudawTV.iq", [prog]]]);
    const drawerEl = createFakeNode("aside");
    const triggerEl = createFakeNode("button");
    let activeChannel = channels[1]; // Non-EPG channel
    const tuned = [];

    const guide = epgGuideCreateController({
      drawerEl,
      triggerEl,
      getLang: () => "ckb",
      getActiveChannel: () => activeChannel,
      getChannels: () => channels,
      getEpgByChannel: () => epgByChannel,
      getNowMs: () => nowMs,
      onSelectChannel: (ch) => tuned.push(ch.id),
    });

    // Non-EPG active channel -> smart defaults to "onNow"
    triggerEl.focus();
    guide.open();
    assert.equal(guide.isOpen(), true);
    assert.equal(guide.getActiveTab(), "onNow");
    assert.equal(drawerEl.querySelector(".epg-card-desc").textContent, "گەشتی هەواڵەکانی ڕۆژ");
    assert.equal(drawerEl.querySelector(".epg-progress").value, 25);

    // Clicking On Now card closes drawer and tunes to RudawTV.iq
    drawerEl.querySelector(".epg-card-btn").dispatch("click");
    assert.equal(guide.isOpen(), false);
    assert.deepEqual(tuned, ["RudawTV.iq"]);

    // Active channel WITH EPG -> defaults to "channel" schedule tab, Escape closes & restores focus
    activeChannel = channels[0];
    guide.open();
    assert.equal(guide.getActiveTab(), "channel");
    assert.equal(drawerEl.querySelector(".epg-card-title").textContent, "بەرنامەی سەرەکی");
    globalThis.document.emit("keydown", { key: "Escape", preventDefault() {} });
    assert.equal(guide.isOpen(), false);
    assert.equal(globalThis.document.activeElement, triggerEl);
  });

  it("updates channel list EPG text and progress IN-PLACE without recreating row nodes", () => {
    const listEl = createFakeNode("div");
    const channels = [
      { id: "RudawTV.iq", name_en: "Rudaw TV", category: "news", dialect: "multi", browser_ok: true },
    ];
    let currentSnippet = "14:00 News Hour";
    let currentProgress = 40;

    renderChannelList(listEl, channels, {
      lang: "en",
      favorites: new Set(),
      activeChannelId: "RudawTV.iq",
      canPlayHls: () => true,
      formatNowEpg: () => currentSnippet,
      getEpgProgress: () => currentProgress,
      onSelect: () => {},
    });

    const originalRow = listEl.querySelector(".channel-row");
    assert.equal(originalRow.querySelector(".channel-logo").dataset.cat, "news");
    assert.equal(originalRow.querySelector(".row-epg-progress").value, 40);

    // 60s refresh changes snippet & progress on the exact same DOM row object
    currentSnippet = "15:00 Evening Debate";
    currentProgress = 75;
    const count = refreshChannelListEpg(listEl, channels, {
      lang: "en",
      formatNowEpg: () => currentSnippet,
      getEpgProgress: () => currentProgress,
    });
    assert.equal(count, 1);
    assert.equal(listEl.querySelector(".channel-row"), originalRow, "Row node identity must stay intact");
    assert.equal(originalRow.querySelector(".channel-row-sub").children[0].textContent, "15:00 Evening Debate");
    assert.equal(originalRow.querySelector(".row-epg-progress").value, 75);
  });
});
