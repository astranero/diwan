import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import {
  USER_PREF_KEYS,
  userPrefsGetTopViewedIds,
  userPrefsLoadFavorites,
  userPrefsLoadFlag,
  userPrefsLoadHomeRegions,
  userPrefsLoadInitialDatasets,
  userPrefsLoadLang,
  userPrefsLoadLastChannel,
  userPrefsLoadMainRegion,
  userPrefsLoadPreviousChannel,
  userPrefsLoadRecent,
  userPrefsLoadViewCounts,
  userPrefsRecordRecent,
  userPrefsRecordSwitch,
  userPrefsRecordView,
  userPrefsRefreshDatasets,
  userPrefsSaveFavorites,
  userPrefsSaveFlag,
  userPrefsSaveHomeRegions,
  userPrefsSaveLang,
} from "../web/user-prefs.js";
import {
  discoveryRenderCategoryChips,
  discoveryRenderRecentStrip,
  discoverySyncLastButton,
} from "../web/discovery-bar.js";
import {
  filterPanelCollectPool,
  filterPanelCreateController,
  filterPanelRenderHomeRegionsSettings,
} from "../web/filter-panel.js";
import {
  filterChannelList,
  renderChannelList,
  renderFilterControls,
} from "../web/channel-grid.js";
import { cinemaCtrlIsFinePointer } from "../web/cinema-controls.js";
import { exportCustomBackup, parseCustomBackup } from "../web/stream-probe.js";
import {
  modalA11yBindTablist,
  modalA11yCreateFocusManager,
  modalA11yGetFocusable,
  modalA11yTrapFocus,
} from "../web/modal-a11y.js";

function createFakeStorage(shouldThrow = false) {
  const store = new Map();
  return {
    getItem(k) {
      if (shouldThrow) { throw new Error("Storage blocked"); }
      return store.has(k) ? store.get(k) : null;
    },
    setItem(k, v) {
      if (shouldThrow) { throw new Error("Storage blocked"); }
      store.set(k, String(v));
    },
  };
}

function createEl(tag) {
  const listeners = new Map();
  const attrs = new Map();
  const classes = new Set();
  const el = {
    tagName: tag.toUpperCase(),
    children: [],
    dataset: {},
    textContent: "",
    title: "",
    hidden: false,
    disabled: false,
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
      toggle: (c, force) => {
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
      el.children.push(child);
      return child;
    },
    append(...nodes) { for (const n of nodes) { el.appendChild(n); } },
    replaceChildren(...nodes) { el.children = []; for (const n of nodes) { el.appendChild(n); } },
    contains(target) { return target === el || el.children.some((c) => c.contains?.(target)); },
    querySelectorAll(sel) {
      const out = [];
      const walk = (node) => {
        for (const child of node.children) {
          if (sel === '[role="tab"]' ? child.getAttribute("role") === "tab" : !child.disabled) {
            out.push(child);
          }
          walk(child);
        }
      };
      walk(el);
      return out;
    },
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

describe("user-prefs persistence, discovery-bar & modal-a11y", () => {
  beforeEach(() => {
    globalThis.localStorage = createFakeStorage();
    globalThis.document = {
      documentElement: { dir: "rtl" },
      activeElement: null,
      createElement: createEl,
      createDocumentFragment: () => ({ isFragment: true, children: [], appendChild(c) { this.children.push(c); } }),
    };
  });

  afterEach(() => {
    delete globalThis.localStorage;
    delete globalThis.document;
  });

  it("persists language, favorites, MRU recent list (max 6), flags, and last/previous recall safely", () => {
    assert.equal(userPrefsLoadLang(), "ckb");
    userPrefsSaveLang("kmr");
    assert.equal(userPrefsLoadLang(), "kmr");
    globalThis.localStorage.setItem(USER_PREF_KEYS.lang, "invalid");
    assert.equal(userPrefsLoadLang(), "ckb");

    userPrefsSaveFavorites(new Set(["RudawTV.iq", "Kurdistan24.iq"]));
    assert.deepEqual([...userPrefsLoadFavorites()], ["RudawTV.iq", "Kurdistan24.iq"]);

    let recent = [];
    for (const id of ["C1", "C2", "C3", "C4", "C5", "C6", "C7", "C3"]) {
      recent = userPrefsRecordRecent(recent, id);
    }
    assert.deepEqual(recent, ["C3", "C7", "C6", "C5", "C4", "C2"]);
    assert.deepEqual(userPrefsLoadRecent(), ["C3", "C7", "C6", "C5", "C4", "C2"]);

    // Switch tracking A -> B -> C and cold-start collision prevention
    const s1 = userPrefsRecordSwitch("", "ChA", "ChA");
    assert.equal(s1.lastChannelId, "ChA");
    assert.equal(s1.previousChannelId, "");
    const s2 = userPrefsRecordSwitch("ChA", "ChB", s1.previousChannelId);
    assert.equal(s2.lastChannelId, "ChB");
    assert.equal(s2.previousChannelId, "ChA");
    assert.equal(userPrefsLoadLastChannel(), "ChB");
    assert.equal(userPrefsLoadPreviousChannel(), "ChA");

    // View counts track most-viewed channels accurately in descending order
    let counts = userPrefsLoadViewCounts();
    assert.deepEqual(counts, {});
    counts = userPrefsRecordView(counts, "AlJazeeraArabic.qa");
    counts = userPrefsRecordView(counts, "Kurdistan24.iq");
    counts = userPrefsRecordView(counts, "AlJazeeraArabic.qa");
    counts = userPrefsRecordView(counts, "AlArabiya.ae");
    counts = userPrefsRecordView(counts, "AlJazeeraArabic.qa");
    counts = userPrefsRecordView(counts, "Kurdistan24.iq");
    assert.deepEqual(userPrefsGetTopViewedIds(userPrefsLoadViewCounts(), 3), [
      "AlJazeeraArabic.qa",
      "Kurdistan24.iq",
      "AlArabiya.ae",
    ]);

    // Flags distinguish unset null from explicit true/false
    assert.equal(userPrefsLoadFlag(USER_PREF_KEYS.tvMode), null);
    userPrefsSaveFlag(USER_PREF_KEYS.tvMode, true);
    assert.equal(userPrefsLoadFlag(USER_PREF_KEYS.tvMode), true);
    userPrefsSaveFlag(USER_PREF_KEYS.tvMode, false);
    assert.equal(userPrefsLoadFlag(USER_PREF_KEYS.tvMode), false);

    // Graceful degradation when localStorage throws SecurityError
    globalThis.localStorage = createFakeStorage(true);
    assert.equal(userPrefsLoadLang(), "ckb");
    assert.deepEqual([...userPrefsLoadFavorites()], []);
    assert.deepEqual(userPrefsLoadRecent(), []);
  });

  it("renders synced category chips, MRU recent pills, and Last Channel button", () => {
    const channels = [
      { id: "RudawTV.iq", name_en: "Rudaw TV", category: "news" },
      { id: "ZarokTV.tr", name_en: "Zarok TV", category: "kids" },
    ];
    const chipsEl = createEl("div");
    const events = [];
    discoveryRenderCategoryChips(chipsEl, channels, {
      lang: "en",
      category: "news",
      favoritesOnly: false,
      favoritesCount: 2,
      onSelectCategory: (cat, clear) => events.push(["cat", cat, clear]),
      onToggleFavorites: () => events.push(["fav"]),
    });
    assert.equal(chipsEl.children.length, 4);
    assert.equal(chipsEl.children[1].textContent, "★ Favorites (2)");
    assert.equal(chipsEl.children[2].classList.contains("active"), true);
    chipsEl.children[1].dispatch("click");
    chipsEl.children[3].dispatch("click");
    assert.deepEqual(events, [["fav"], ["cat", "kids", true]]);

    const recentEl = createEl("div");
    const picked = [];
    discoveryRenderRecentStrip(recentEl, ["Missing.iq", "ZarokTV.tr"], channels, {
      lang: "en",
      activeChannelId: "ZarokTV.tr",
      isPlaying: true,
      onSelectChannel: (ch) => picked.push(ch.id),
    });
    assert.equal(recentEl.hidden, false);
    assert.equal(recentEl.children[1].classList.contains("is-playing"), true);
    recentEl.children[1].dispatch("click");
    assert.deepEqual(picked, ["ZarokTV.tr"]);

    const lastBtn = createEl("button");
    const switcher = createEl("div");
    discoverySyncLastButton(lastBtn, switcher, channels[0], "en");
    assert.equal(lastBtn.hidden, false);
    assert.equal(switcher.classList.contains("has-last-btn"), true);
    assert.ok(lastBtn.title.includes("Rudaw TV"));
    discoverySyncLastButton(lastBtn, switcher, null, "en");
    assert.equal(lastBtn.hidden, true);
    assert.equal(switcher.classList.contains("has-last-btn"), false);
  });

  it("traps Tab focus, restores opener focus, and reverses tablist arrows in RTL vs LTR", () => {
    const opener = createEl("button");
    opener.focus();
    const mgr = modalA11yCreateFocusManager();
    mgr.capture();

    const dialog = createEl("div");
    const first = createEl("button");
    const last = createEl("button");
    dialog.append(first, last);
    assert.equal(modalA11yGetFocusable(dialog).length, 2);

    last.focus();
    let prevented = 0;
    assert.equal(modalA11yTrapFocus({ key: "Tab", shiftKey: false, preventDefault: () => { prevented += 1; } }, dialog), true);
    assert.equal(globalThis.document.activeElement, first);

    assert.equal(modalA11yTrapFocus({ key: "Tab", shiftKey: true, preventDefault: () => { prevented += 1; } }, dialog), true);
    assert.equal(globalThis.document.activeElement, last);
    assert.equal(prevented, 2);

    // RTL tablist: ArrowLeft moves forward (0 -> 1), ArrowRight moves back (1 -> 0)
    const tablist = createEl("div");
    const t0 = createEl("button");
    t0.setAttribute("role", "tab");
    t0.dataset.tabId = "tabA";
    const t1 = createEl("button");
    t1.setAttribute("role", "tab");
    t1.dataset.tabId = "tabB";
    tablist.append(t0, t1);
    const activated = [];
    modalA11yBindTablist(tablist, (id) => activated.push(id));

    globalThis.document.documentElement.dir = "rtl";
    tablist.dispatch("keydown", { key: "ArrowLeft", target: t0, preventDefault() {} });
    assert.deepEqual(activated, ["tabB"]);
    globalThis.document.documentElement.dir = "ltr";
    tablist.dispatch("keydown", { key: "ArrowRight", target: t0, preventDefault() {} });
    assert.deepEqual(activated, ["tabB", "tabB"]);

    mgr.restore();
    assert.equal(globalThis.document.activeElement, opener);
  });

  it("renders 1-click All / Kurdish / Arabic quick filter pills and filters full Arabic pack cleanly", () => {
    const mixed = [
      { id: "RudawTV.iq", name_en: "Rudaw TV", category: "news", dialect: "multi", browser_ok: true },
      { id: "ZarokTV.tr", name_en: "Zarok TV", category: "kids", dialect: "kmr", browser_ok: true },
      { id: "AlJazeeraArabic.qa", name_en: "Al Jazeera Arabic", category: "news", dialect: "multi", pack_id: "arabic_mbc_iraq", browser_ok: true },
      { id: "MBC3.ae", name_en: "MBC 3 (Kids)", category: "kids", dialect: "multi", pack_id: "arabic_mbc_iraq", browser_ok: true },
      { id: "AlIraqiaSport.iq", name_en: "Al Iraqia Sport", category: "sports", dialect: "multi", pack_id: "arabic_mbc_iraq", browser_ok: true },
    ];
    const chipsEl = createEl("div");
    const picked = [];
    discoveryRenderCategoryChips(chipsEl, mixed, {
      lang: "en",
      category: "arabic",
      favoritesOnly: false,
      favoritesCount: 0,
      onSelectCategory: (cat, clear) => picked.push([cat, clear]),
      onToggleFavorites: () => picked.push(["fav"]),
    });

    const buttons = chipsEl.children.filter((c) => c.tagName === "BUTTON");
    assert.deepEqual(buttons.slice(0, 3).map((b) => b.textContent), ["All", "★ Kurdish", "Arabic"]);
    assert.equal(buttons[1].classList.contains("chip-main"), true);
    assert.equal(buttons[2].classList.contains("active"), true);
    assert.equal(buttons.filter((b) => b.textContent === "Arabic").length, 1, "Arabic chip must not duplicate");
    assert.ok(chipsEl.children.some((c) => c.className === "chip-sep"));
    buttons[1].dispatch("click");
    buttons[2].dispatch("click");
    assert.deepEqual(picked, [["kurdish", true], ["arabic", true]]);

    const baseOpts = {
      favorites: new Set(), favoritesOnly: false, browserReadyOnly: false,
      dialect: "all", query: "", canPlayHls: () => true,
    };
    assert.deepEqual(
      filterChannelList(mixed, { ...baseOpts, category: "kurdish" }).map((c) => c.id),
      ["RudawTV.iq", "ZarokTV.tr"]
    );
    assert.deepEqual(
      filterChannelList(mixed, { ...baseOpts, category: "arabic" }).map((c) => c.id),
      ["AlJazeeraArabic.qa", "MBC3.ae", "AlIraqiaSport.iq"],
      "Arabic filter must include all channels in arabic_mbc_iraq (including news/kids/sports/MBC)"
    );
    assert.deepEqual(
      filterChannelList(mixed, { ...baseOpts, category: "news" }).map((c) => c.id),
      ["RudawTV.iq", "AlJazeeraArabic.qa"],
      "News filter must include both Kurdish and Arabic news channels"
    );

    const dialectSel = createEl("select");
    const catSel = createEl("select");
    const res = renderFilterControls(dialectSel, catSel, mixed, { lang: "en", dialect: "all", category: "kurdish" });
    assert.equal(res.category, "kurdish");
    assert.deepEqual(catSel.children.slice(0, 3).map((o) => o.value), ["all", "kurdish", "arabic"]);
  });

  it("supports D-pad ArrowUp/ArrowDown in drawers, Pin Favorites Top, empty-list reset, TV controls guard & v2 backup", () => {
    // 1. D-pad vertical stepping in modalA11yTrapFocus
    const dlg = createEl("aside");
    const b1 = createEl("button");
    const b2 = createEl("button");
    dlg.append(b1, b2);
    b1.focus();
    const downEvt = { key: "ArrowDown", prevented: false, preventDefault() { this.prevented = true; } };
    assert.equal(modalA11yTrapFocus(downEvt, dlg), true);
    assert.equal(downEvt.prevented, true);
    assert.equal(globalThis.document.activeElement, b2);

    // 2. Pin Favorites to Top keeps starred channels at #01-#N
    const list = [
      { id: "A", name_en: "A", category: "news", dialect: "ckb", browser_ok: true },
      { id: "B", name_en: "B", category: "news", dialect: "ckb", browser_ok: true },
      { id: "C", name_en: "C", category: "arabic", dialect: "multi", browser_ok: true },
    ];
    const pinned = filterChannelList(list, {
      favorites: new Set(["C"]), favoritesOnly: false, browserReadyOnly: false,
      dialect: "all", category: "all", query: "", pinFavorites: true, canPlayHls: () => true,
    });
    assert.deepEqual(pinned.map((c) => c.id), ["C", "A", "B"]);

    // 3. Empty list renders 1-click "Show All Channels" reset button
    const gridEl = createEl("div");
    let resetCalls = 0;
    renderChannelList(gridEl, [], { lang: "en", onResetFilters: () => { resetCalls += 1; } });
    const resetBtn = gridEl.children[0]?.children?.find((c) => c.tagName === "BUTTON");
    assert.ok(resetBtn && resetBtn.textContent.includes("Show All"));
    resetBtn.dispatch("click");
    assert.equal(resetCalls, 1);

    // 4. Smart TV (pointer: none) keeps persistent dock buttons visible (cinemaCtrlIsFinePointer = false)
    assert.equal(cinemaCtrlIsFinePointer({ matchMedia: (q) => ({ matches: q === "(pointer: none)" }) }), false);

    // 5. v2 backup preserves favorites, TV flags, Multi-View slots, and view counts
    const raw = exportCustomBackup({
      enabledPacks: ["arabic_mbc_iraq"], customChannels: [], remoteSyncUrl: "",
      favorites: ["RudawTV.iq", "AlJazeeraArabic.qa"], lang: "en",
      tvMode: true, autoPlayTv: true, pinFavorites: true,
      multiviewSlots: ["RudawTV.iq"], viewCounts: { "RudawTV.iq": 7 },
    });
    const parsed = parseCustomBackup(raw);
    assert.deepEqual(parsed.favorites, ["RudawTV.iq", "AlJazeeraArabic.qa"]);
    assert.equal(parsed.lang, "en");
    assert.equal(parsed.autoPlayTv, true);
    assert.equal(parsed.pinFavorites, true);
    assert.deepEqual(parsed.viewCounts, { "RudawTV.iq": 7 });
  });

  it("loads inline, network, and offline cached datasets without ReferenceError in userPrefsLoadInitialDatasets", async () => {
    const prevFetch = globalThis.fetch;
    const prevInline = globalThis.__KTV_INLINE_DATA__;
    globalThis.__KTV_INLINE_DATA__ = {
      catalog: { channels: [{ id: "InlineCh.iq" }] },
      starterPacks: { packs: [{ id: "nordic_fta", channels: [{ id: "YleTV1.fi" }] }] },
      epgXml: "<tv></tv>",
    };
    globalThis.fetch = async (url) => {
      if (String(url).includes("catalog.json")) {
        return { ok: true, status: 200, url, headers: { get: (h) => (h === "X-KTV-Auth" ? "active" : null) }, json: async () => ({ channels: [{ id: "RudawTV.iq" }, { id: "NRTTV.iq" }] }) };
      }
      if (String(url).includes("starter-packs.json")) {
        return { ok: true, status: 200, url, headers: { get: () => null }, json: async () => ({ packs: [{ id: "nordic_fta", channels: [{ id: "YleTV1.fi" }] }] }) };
      }
      return { ok: true, status: 200, url, headers: { get: () => null }, text: async () => "<tv><programme/></tv>" };
    };
    try {
      const parseXmltv = (xml) => new Map([["parsed", xml.length]]);
      const loaded = await userPrefsLoadInitialDatasets({ parseXmltv, remoteSyncUrl: "", fetchRemote: async () => [] });
      assert.equal(loaded.authActive, true);
      assert.deepEqual(loaded.coreChannels.map((c) => c.id), ["RudawTV.iq", "NRTTV.iq"]);
      assert.equal(loaded.starterPacks.length, 1);
      assert.equal(loaded.epgByChannel.get("parsed"), 21);

      delete globalThis.__KTV_INLINE_DATA__;
      globalThis.fetch = async () => { throw new Error("offline"); };
      const offline = await userPrefsLoadInitialDatasets({ parseXmltv, remoteSyncUrl: "", fetchRemote: async () => [] });
      assert.deepEqual(offline.coreChannels.map((c) => c.id), ["RudawTV.iq", "NRTTV.iq"]);
      const refreshed = await userPrefsRefreshDatasets({ ...offline, parseXmltv, remoteSyncUrl: "", fetchRemote: async () => [] });
      assert.equal(refreshed.updated, false);
    } finally {
      globalThis.fetch = prevFetch;
      if (prevInline === undefined) { delete globalThis.__KTV_INLINE_DATA__; } else { globalThis.__KTV_INLINE_DATA__ = prevInline; }
    }
  });

  it("defaults All feed to Kurdish + Arabic + Iranian + Turkish + Nordic, hides others until filtered, and drives structured Filter Panel & Settings Home Regions", () => {
    // 1. Default Home Regions persistence + one-time returning-user upgrade + backup round-trip
    assert.deepEqual([...userPrefsLoadHomeRegions()], ["kurdish", "arabic", "iran", "turkish", "nordic"]);
    // Simulate legacy pre-v2 saved storage without homeRegionsV2 flag -> adds iran & turkish once
    globalThis.localStorage.setItem(USER_PREF_KEYS.homeRegions, JSON.stringify(["kurdish", "arabic", "nordic"]));
    globalThis.localStorage.setItem(USER_PREF_KEYS.homeRegionsV2, "");
    assert.deepEqual([...userPrefsLoadHomeRegions()], ["kurdish", "arabic", "nordic", "iran", "turkish"]);
    const savedHome = userPrefsSaveHomeRegions(["kurdish", "nordic", "usa"]);
    assert.deepEqual([...savedHome], ["kurdish", "nordic", "usa"]);
    assert.deepEqual([...userPrefsLoadHomeRegions()], ["kurdish", "nordic", "usa"]);
    const backup = parseCustomBackup(exportCustomBackup({
      enabledPacks: ["arabic_mbc_iraq", "nordic_fta"], customChannels: [], remoteSyncUrl: "",
      homeRegions: ["kurdish", "arabic", "nordic", "eu"],
    }));
    assert.deepEqual(backup.homeRegions, ["kurdish", "arabic", "nordic", "eu"]);

    // 2. "All" shows ONLY configured Home regions (Kurdish, Arabic, Nordic); USA & India stay out of "All"
    const catalog = [
      { id: "RudawTV.iq", name_en: "Rudaw TV", category: "news", dialect: "multi", browser_ok: true },
      { id: "AlJazeeraArabic.qa", name_en: "Al Jazeera Arabic", category: "news", dialect: "multi", pack_id: "arabic_mbc_iraq", browser_ok: true },
      { id: "YleTV1.fi", name_en: "Yle TV1", category: "general", dialect: "multi", pack_id: "nordic_fta", browser_ok: true },
      { id: "wl:countries:in::DDNews.in", name_en: "DD News", category: "news", dialect: "multi", pack_id: "wl:countries:in", group_label: "India", browser_ok: true },
    ];
    const starterPacks = [
      { id: "usa_fta", channels: [{ id: "CNN.us", name_en: "CNN", category: "news", dialect: "multi", pack_id: "usa_fta", browser_ok: true }] },
    ];
    const home = new Set(["kurdish", "arabic", "nordic"]);
    const baseOpts = { favorites: new Set(), favoritesOnly: false, browserReadyOnly: false, dialect: "all", category: "all", query: "", homeRegions: home, canPlayHls: () => true };

    assert.deepEqual(filterChannelList(catalog, { ...baseOpts, region: "all", topic: "all" }).map((c) => c.id), ["RudawTV.iq", "AlJazeeraArabic.qa", "YleTV1.fi"]);
    // Filtering by an Other Region (USA Starter Pack not in All) loads on demand without polluting All
    const usaPool = filterPanelCollectPool(catalog, starterPacks, "usa", () => true);
    assert.deepEqual(filterChannelList(usaPool, { ...baseOpts, region: "usa", topic: "all" }).map((c) => c.id), ["CNN.us"]);
    // Filtering by imported India shows ONLY India
    assert.deepEqual(filterChannelList(catalog, { ...baseOpts, region: "wl:countries:in", topic: "all" }).map((c) => c.id), ["wl:countries:in::DDNews.in"]);
    // Combining Region + Topic (Arabic + News) works cleanly
    assert.deepEqual(filterChannelList(catalog, { ...baseOpts, region: "arabic", topic: "news" }).map((c) => c.id), ["AlJazeeraArabic.qa"]);

    // 3. Sidebar Home quick strip shows only All + Home regions + removable active filter pill + Filters badge count
    const chipsEl = createEl("div");
    const filterBtn = createEl("button");
    const filterBadge = createEl("span");
    discoveryRenderCategoryChips(chipsEl, catalog, {
      lang: "en", region: "usa", topic: "news", dialect: "all", browserReadyOnly: false,
      homeRegions: home, starterPacks, mainRegion: "kurdish", favoritesOnly: false, favoritesCount: 0,
      filterBtn, filterBadge, onSelectRegion: () => {}, onSelectTopic: () => {},
    });
    assert.deepEqual(chipsEl.children.map((b) => b.textContent), ["All", "Kurdish", "Arabic", "Nordic", "USA ×", "News ×"]);
    assert.equal(filterBadge.hidden, false);
    assert.equal(filterBadge.textContent, "2");

    // 4. Floating Filter Panel separates Home vs Other Regions, triggers onSelectRegion, and stops propagation
    const docListeners = new Map();
    globalThis.document.addEventListener = (t, fn) => { if (!docListeners.has(t)) { docListeners.set(t, new Set()); } docListeners.get(t).add(fn); };
    globalThis.document.removeEventListener = (t, fn) => { docListeners.get(t)?.delete(fn); };
    const popoverEl = createEl("aside");
    popoverEl.hidden = true;
    const pickedRegions = [];
    const panel = filterPanelCreateController({
      popoverEl, triggerEl: filterBtn, getLang: () => "en", getChannels: () => catalog,
      getStarterPacks: () => starterPacks, getHomeRegions: () => home, getMainRegion: () => "kurdish",
      getFilteredCount: () => 3, isPlayable: () => true,
      getFilterState: () => ({ region: "all", topic: "all", dialect: "all", favoritesOnly: false, browserReadyOnly: false, favoritesCount: 0 }),
      onSelectRegion: (rid) => pickedRegions.push(rid),
    });
    panel.open();
    assert.equal(panel.isOpen(), true);
    assert.equal(popoverEl.hidden, false);
    const regionButtons = popoverEl.querySelectorAll("button").filter((b) => b.dataset?.filterRegion);
    assert.ok(regionButtons.some((b) => b.dataset.filterRegion === "usa"), "Filter Panel must expose USA under Other Regions");
    assert.ok(regionButtons.some((b) => b.dataset.filterRegion === "wl:countries:in"), "Filter Panel must expose imported India");
    let stopped = 0;
    regionButtons.find((b) => b.dataset.filterRegion === "usa").dispatch("click", { stopPropagation() { stopped += 1; } });
    assert.equal(stopped, 1);
    assert.deepEqual(pickedRegions, ["usa"]);
    panel.close();
    assert.equal(panel.isOpen(), false);

    // 5. Settings "Show in All" grid checks Home regions, toggles cleanly, and locks last remaining region
    const settingsBox = createEl("div");
    const toggled = [];
    filterPanelRenderHomeRegionsSettings(settingsBox, {
      lang: "en", homeRegions: new Set(["kurdish"]), mainRegion: "kurdish",
      channels: catalog, starterPacks, isPlayable: () => true,
      onToggleHomeRegion: (rid, en) => toggled.push([rid, en]),
    });
    const checkboxes = settingsBox.children[1].children.filter((b) => b.dataset?.homeRegion);
    const kurdishBox = checkboxes.find((b) => b.dataset.homeRegion === "kurdish");
    const usaBox = checkboxes.find((b) => b.dataset.homeRegion === "usa");
    assert.equal(kurdishBox.disabled, true, "Cannot uncheck the last remaining Home region");
    assert.equal(usaBox.getAttribute("aria-checked"), "false");
    usaBox.dispatch("click", { stopPropagation() {} });
    assert.deepEqual(toggled, [["usa", true]]);
  });
});
