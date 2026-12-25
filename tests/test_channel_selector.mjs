import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import {
  createChannelRow,
  filterChannelList,
  formatChannelNumber,
  handleListKeydown,
  handleSearchInputKeydown,
  renderChannelList,
  renderChannelPicker,
  renderFilterControls,
  scrollRowIntoView,
  syncListActiveRow,
} from "../web/channel-grid.js";
import {
  computeZapTarget,
  createQuickTuneController,
  formatChannelOsdLabel,
  hideQuickOsd,
  showQuickOsd,
} from "../web/quick-tune.js";

function createFakeElement(tag) {
  const listeners = new Map();
  const attrs = new Map();
  const classes = new Set();
  const el = {
    tagName: tag.toUpperCase(),
    children: [],
    parentNode: null,
    dataset: {},
    textContent: "",
    value: "",
    disabled: false,
    selected: false,
    focused: false,
    scrolled: 0,
    get className() {
      return [...classes].join(" ");
    },
    set className(val) {
      classes.clear();
      for (const token of String(val || "").split(/\s+/).filter(Boolean)) {
        classes.add(token);
      }
    },
    classList: {
      add: (c) => classes.add(c),
      remove: (c) => classes.delete(c),
      contains: (c) => classes.has(c),
      toggle(c, force) {
        if (force === undefined) {
          if (classes.has(c)) {
            classes.delete(c);
            return false;
          }
          classes.add(c);
          return true;
        }
        if (force) {
          classes.add(c);
        } else {
          classes.delete(c);
        }
        return force;
      },
    },
    setAttribute(name, val) {
      attrs.set(name, String(val));
    },
    getAttribute(name) {
      return attrs.has(name) ? attrs.get(name) : null;
    },
    appendChild(child) {
      if (child && child.isFragment) {
        for (const item of child.children) {
          el.appendChild(item);
        }
        return child;
      }
      child.parentNode = el;
      el.children.push(child);
      return child;
    },
    append(...nodes) {
      for (const node of nodes) {
        el.appendChild(node);
      }
    },
    insertBefore(child, ref) {
      child.parentNode = el;
      const idx = ref ? el.children.indexOf(ref) : -1;
      if (idx === -1) {
        el.children.push(child);
      } else {
        el.children.splice(idx, 0, child);
      }
      return child;
    },
    get firstChild() {
      return el.children[0] || null;
    },
    remove() {
      if (el.parentNode) {
        const idx = el.parentNode.children.indexOf(el);
        if (idx !== -1) {
          el.parentNode.children.splice(idx, 1);
        }
        el.parentNode = null;
      }
    },
    replaceChildren(...nodes) {
      el.children = [];
      for (const node of nodes) {
        el.appendChild(node);
      }
    },
    contains(target) {
      if (target === el) {
        return true;
      }
      return el.children.some((c) => c.contains?.(target));
    },
    closest(selector) {
      const cls = selector.startsWith(".") ? selector.slice(1) : "";
      let cur = el;
      while (cur) {
        if (cls && cur.classList.contains(cls)) {
          return cur;
        }
        cur = cur.parentNode;
      }
      return null;
    },
    querySelectorAll(selector) {
      const cls = selector.startsWith(".") ? selector.slice(1) : "";
      const out = [];
      const walk = (node) => {
        for (const child of node.children) {
          if (cls && child.classList.contains(cls)) {
            out.push(child);
          }
          walk(child);
        }
      };
      walk(el);
      return out;
    },
    querySelector(selector) {
      return el.querySelectorAll(selector)[0] || null;
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) {
        listeners.set(type, []);
      }
      listeners.get(type).push(fn);
    },
    dispatch(type, event = {}) {
      for (const fn of listeners.get(type) || []) {
        fn(event);
      }
    },
    focus() {
      el.focused = true;
    },
    scrollIntoView() {
      el.scrolled += 1;
    },
  };
  return el;
}

const SAMPLE_CHANNELS = [
  {
    id: "RudawTV.iq",
    name_ckb: "ڕووداو",
    name_kmr: "Rûdaw TV",
    name_en: "Rudaw TV",
    category: "news",
    dialect: "multi",
    logo: "https://cdn.example.org/rudaw.png",
    hls_url: "https://live.rudaw.net/hls/rudaw-tv/master.m3u8",
    native_ok: true,
    browser_ok: true,
  },
  {
    id: "Kurdistan24.iq",
    name_ckb: "کوردستان ٢٤",
    name_kmr: "Kurdistan 24",
    name_en: "Kurdistan 24",
    category: "news",
    dialect: "ckb",
    logo: "javascript:alert(1)",
    hls_url: "https://hlspackager.akamaized.net/live/DB/K24/HLS/K24.m3u8",
    native_ok: true,
    browser_ok: true,
  },
  {
    id: "YTOnly.iq",
    name_ckb: "کەناڵی یوتیوب",
    name_kmr: "YT Live",
    name_en: "YT Live",
    category: "kids",
    dialect: "kmr",
    logo: "http://insecure.example.org/logo.png",
    hls_url: null,
    native_ok: false,
    browser_ok: false,
    youtube: { channel_id: "UC3RHl2mbrQbHeXdY15NmXZw", live_now: true },
  },
];

describe("Live TV channel list, dropdown picker & quick-tune controller", () => {
  beforeEach(() => {
    globalThis.document = {
      activeElement: null,
      createElement: createFakeElement,
      createDocumentFragment: () => ({ isFragment: true, children: [], appendChild(c) { this.children.push(c); } }),
    };
  });

  afterEach(() => {
    delete globalThis.document;
  });

  it("formats 1-based zero-padded channel numbers cleanly", () => {
    assert.equal(formatChannelNumber(0), "01");
    assert.equal(formatChannelNumber(8), "09");
    assert.equal(formatChannelNumber(9), "10");
    assert.equal(formatChannelNumber(99), "100");
  });

  it("renders accessible TV channel rows with safe HTTPS logos, monogram fallbacks, and click/Enter/Space selection", () => {
    const selected = [];
    const ctx = {
      lang: "ckb",
      favorites: new Set(["RudawTV.iq"]),
      activeChannelId: "RudawTV.iq",
      canPlayHls: (ch) => Boolean(ch.browser_ok),
      formatNowEpg: (id) => (id === "RudawTV.iq" ? "14:00 هەواڵەکان" : ""),
      onSelect: (ch) => selected.push(ch.id),
    };

    const row1 = createChannelRow(SAMPLE_CHANNELS[0], 0, ctx);
    assert.equal(row1.getAttribute("role"), "option");
    assert.equal(row1.getAttribute("aria-selected"), "true");
    assert.equal(row1.classList.contains("is-playing"), true);
    assert.equal(row1.querySelector(".channel-num").textContent, "01");
    assert.equal(row1.querySelector(".channel-row-name").textContent, "ڕووداو");
    assert.equal(row1.querySelector(".channel-fav-mark").textContent, "★");
    assert.ok(row1.querySelector(".live-dot"));
    assert.equal(row1.querySelector(".row-badge"), null, "Standard HLS row should stay visually clean");

    const img = row1.querySelector(".channel-logo-img");
    assert.equal(img.src, "https://cdn.example.org/rudaw.png");
    assert.equal(img.referrerPolicy, "no-referrer");
    img.dispatch("error");
    assert.equal(row1.querySelector(".channel-logo-img"), null);
    assert.ok(row1.querySelector(".channel-logo-fallback"));

    // Unsafe javascript: and http:// logos must fall back to monogram without creating <img>
    const row2 = createChannelRow(SAMPLE_CHANNELS[1], 1, ctx);
    assert.equal(row2.querySelector(".channel-logo-img"), null);
    assert.ok(row2.querySelector(".channel-logo-fallback"));

    const row3 = createChannelRow(SAMPLE_CHANNELS[2], 2, ctx);
    assert.equal(row3.querySelector(".channel-logo-img"), null);
    assert.equal(row3.querySelector(".badge-yt").textContent, "YouTube");

    row2.dispatch("click");
    let prevented = false;
    row2.dispatch("keydown", { key: "Enter", preventDefault: () => { prevented = true; } });
    row3.dispatch("keydown", { key: " ", preventDefault: () => {} });
    row3.dispatch("keydown", { key: "Tab", preventDefault: () => {} });
    assert.equal(prevented, true);
    assert.deepEqual(selected, ["Kurdistan24.iq", "Kurdistan24.iq", "YTOnly.iq"]);
  });

  it("populates the quick channel picker safely across idle, active, filtered-out, and empty states", () => {
    const picker = createFakeElement("select");
    const favs = new Set(["RudawTV.iq"]);

    // 1. Not yet playing -> disabled placeholder selected so picking channel #1 fires change
    renderChannelPicker(picker, SAMPLE_CHANNELS, {
      lang: "ckb",
      favorites: favs,
      activeChannel: SAMPLE_CHANNELS[0],
      isPlaying: false,
    });
    assert.equal(picker.disabled, false);
    assert.equal(picker.children.length, 4);
    assert.equal(picker.children[0].value, "");
    assert.equal(picker.children[0].disabled, true);
    assert.equal(picker.children[0].selected, true);
    assert.ok(picker.children[1].textContent.startsWith("01 · ★ ڕووداو"));

    // 2. Actively playing channel present in list -> exact option selected, no placeholder
    renderChannelPicker(picker, SAMPLE_CHANNELS, {
      lang: "en",
      favorites: favs,
      activeChannel: SAMPLE_CHANNELS[1],
      isPlaying: true,
    });
    assert.equal(picker.children.length, 3);
    assert.equal(picker.children[1].selected, true);
    assert.equal(picker.children[1].value, "Kurdistan24.iq");

    // 3. Actively playing channel filtered OUT of list -> shows ▶ Active header so clicking item 0 fires change
    renderChannelPicker(picker, [SAMPLE_CHANNELS[0]], {
      lang: "en",
      favorites: favs,
      activeChannel: SAMPLE_CHANNELS[1],
      isPlaying: true,
    });
    assert.equal(picker.children.length, 2);
    assert.equal(picker.children[0].disabled, true);
    assert.equal(picker.children[0].selected, true);
    assert.equal(picker.children[0].textContent, "▶ Kurdistan 24");
    assert.equal(picker.children[1].value, "RudawTV.iq");
    assert.equal(picker.children[1].selected, false);

    // 4. Empty list -> disabled with localized empty text
    renderChannelPicker(picker, [], {
      lang: "kmr",
      favorites: favs,
      activeChannel: null,
      isPlaying: false,
    });
    assert.equal(picker.disabled, true);
    assert.equal(picker.children[0].textContent, "Tu qenal nehat dîtin");
  });

  it("handles list empty state, active-row syncing, Arrow/Home/End navigation, filtering, and wrapping zap", () => {
    const listEl = createFakeElement("div");
    const ctx = {
      lang: "en",
      favorites: new Set(),
      activeChannelId: "RudawTV.iq",
      canPlayHls: (ch) => Boolean(ch.browser_ok),
      formatNowEpg: () => "",
      onSelect: () => {},
    };

    renderChannelList(listEl, [], ctx);
    assert.equal(listEl.querySelector(".channel-empty").textContent, "No matching channels");

    renderChannelList(listEl, SAMPLE_CHANNELS, ctx);
    const rows = listEl.querySelectorAll(".channel-row");
    assert.equal(rows.length, 3);

    syncListActiveRow(listEl, "Kurdistan24.iq", true);
    assert.equal(rows[0].classList.contains("is-playing"), false);
    assert.equal(rows[0].getAttribute("aria-selected"), "false");
    assert.equal(rows[1].classList.contains("is-playing"), true);
    assert.equal(rows[1].getAttribute("aria-selected"), "true");
    assert.equal(rows[1].scrolled, 1);

    let prevented = 0;
    handleListKeydown({ key: "ArrowDown", target: rows[0], preventDefault: () => { prevented += 1; } }, listEl);
    assert.equal(rows[1].focused, true);
    handleListKeydown({ key: "End", target: rows[0], preventDefault: () => { prevented += 1; } }, listEl);
    assert.equal(rows[2].focused, true);
    handleListKeydown({ key: "Home", target: rows[2], preventDefault: () => { prevented += 1; } }, listEl);
    assert.equal(rows[0].focused, true);
    assert.equal(prevented, 3);

    assert.equal(computeZapTarget(SAMPLE_CHANNELS, SAMPLE_CHANNELS[2], 1).id, "RudawTV.iq");
    assert.equal(computeZapTarget(SAMPLE_CHANNELS, SAMPLE_CHANNELS[0], -1).id, "YTOnly.iq");
    assert.equal(computeZapTarget(SAMPLE_CHANNELS, null, -1).id, "YTOnly.iq");
    assert.equal(computeZapTarget([], null, 1), null);
    assert.equal(formatChannelOsdLabel(SAMPLE_CHANNELS, SAMPLE_CHANNELS[1], "ckb"), "02 · کوردستان ٢٤");

    const filtered = filterChannelList(SAMPLE_CHANNELS, {
      favorites: new Set(["RudawTV.iq"]),
      favoritesOnly: false,
      browserReadyOnly: true,
      dialect: "all",
      category: "news",
      query: "کوردستان 24",
      canPlayHls: (ch) => Boolean(ch.browser_ok),
    });
    assert.deepEqual(filtered.map((c) => c.id), ["Kurdistan24.iq"]);
  });

  it("supports PageUp/Down, [ ], /, and multi-digit number tuning while ignoring editable inputs and modals", async () => {
    const zaps = [];
    const tuned = [];
    const notices = [];
    let hiddenCount = 0;
    let searchFocused = 0;
    let modalOpen = false;

    const twelveChannels = Array.from({ length: 12 }, (_, idx) => ({
      id: `Ch${idx + 1}.iq`,
      name_en: `Channel ${idx + 1}`,
    }));

    const ctrl = createQuickTuneController({
      getChannels: () => twelveChannels,
      isBlocked: () => modalOpen,
      focusSearch: () => { searchFocused += 1; },
      showNotice: (txt) => notices.push(txt),
      hideNotice: () => { hiddenCount += 1; },
      onZap: (d) => zaps.push(d),
      onSelectChannel: (ch) => tuned.push(ch.id),
      commitDelayMs: 25,
    });

    const mkEvt = (key, extra = {}) => ({
      key,
      target: { tagName: "BODY" },
      preventDefault() {},
      stopPropagation() { this.stopped = true; },
      ...extra,
    });

    ctrl.handleKeydown(mkEvt("PageUp"));
    ctrl.handleKeydown(mkEvt("]"));
    ctrl.handleKeydown(mkEvt("PageDown"));
    ctrl.handleKeydown(mkEvt("["));
    ctrl.handleKeydown(mkEvt("/"));
    assert.deepEqual(zaps, [1, 1, -1, -1]);
    assert.equal(searchFocused, 1);

    // Must ignore keys inside input/select, when modal is open, or with Ctrl/Meta
    ctrl.handleKeydown(mkEvt("]", { target: { tagName: "INPUT" } }));
    ctrl.handleKeydown(mkEvt("1", { target: { tagName: "SELECT" } }));
    ctrl.handleKeydown(mkEvt("]", { ctrlKey: true }));
    modalOpen = true;
    ctrl.handleKeydown(mkEvt("PageUp"));
    modalOpen = false;
    assert.equal(zaps.length, 4);
    assert.equal(tuned.length, 0);

    // Multi-digit "12" + Enter tunes immediately to Ch12 and stops propagation
    ctrl.handleKeydown(mkEvt("1"));
    ctrl.handleKeydown(mkEvt("2"));
    const enterEvt = mkEvt("Enter");
    ctrl.handleKeydown(enterEvt);
    assert.equal(enterEvt.stopped, true);
    assert.deepEqual(tuned, ["Ch12.iq"]);
    assert.deepEqual(notices, ["CH 1", "CH 12"]);

    // Escape cancels digit entry cleanly
    ctrl.handleKeydown(mkEvt("5"));
    ctrl.handleKeydown(mkEvt("Escape"));
    assert.equal(hiddenCount, 1);
    assert.equal(tuned.length, 1);

    // Auto-commit timer tunes after delayMs and ignores out-of-range channel numbers
    ctrl.handleKeydown(mkEvt("3"));
    await new Promise((r) => setTimeout(r, 45));
    assert.deepEqual(tuned, ["Ch12.iq", "Ch3.iq"]);

    // Sorani Eastern Arabic digits (١١ -> 11) and Persian digits (۴ -> 4) also tune cleanly
    ctrl.handleKeydown(mkEvt("١"));
    ctrl.handleKeydown(mkEvt("١"));
    ctrl.handleKeydown(mkEvt("Enter"));
    ctrl.handleKeydown(mkEvt("۴"));
    ctrl.handleKeydown(mkEvt("Enter"));
    assert.deepEqual(tuned, ["Ch12.iq", "Ch3.iq", "Ch11.iq", "Ch4.iq"]);

    ctrl.handleKeydown(mkEvt("9"));
    ctrl.handleKeydown(mkEvt("9"));
    await new Promise((r) => setTimeout(r, 45));
    assert.deepEqual(tuned, ["Ch12.iq", "Ch3.iq", "Ch11.iq", "Ch4.iq"]);
    assert.ok(hiddenCount >= 2, "Out-of-range digit entry must hide the pending OSD");

    // Backspace edits buffered digits cleanly and clears OSD when emptied
    ctrl.handleKeydown(mkEvt("1"));
    ctrl.handleKeydown(mkEvt("5"));
    ctrl.handleKeydown(mkEvt("Backspace"));
    ctrl.handleKeydown(mkEvt("2"));
    ctrl.handleKeydown(mkEvt("Enter"));
    assert.deepEqual(tuned, ["Ch12.iq", "Ch3.iq", "Ch11.iq", "Ch4.iq", "Ch12.iq"]);

    const hiddenBeforeBackspaceClear = hiddenCount;
    ctrl.handleKeydown(mkEvt("4"));
    ctrl.handleKeydown(mkEvt("Backspace"));
    assert.equal(hiddenCount, hiddenBeforeBackspaceClear + 1);

    // Opening a modal while a digit timer is pending must cancel tuning instead of firing behind modal
    const countBeforeModalRace = tuned.length;
    ctrl.handleKeydown(mkEvt("2"));
    modalOpen = true;
    await new Promise((r) => setTimeout(r, 45));
    modalOpen = false;
    assert.equal(tuned.length, countBeforeModalRace, "Pending digit commit must not fire while modal is open");
  });

  it("enforces roving tabindex, container-only scroll, consistent dot/star order, filter reset, search Enter/Down, and unified #tv-osd", () => {
    const listEl = createFakeElement("div");
    listEl.scrollTop = 180;
    const ctx = {
      lang: "en",
      favorites: new Set(["Kurdistan24.iq", "YTOnly.iq"]),
      activeChannelId: "Kurdistan24.iq",
      canPlayHls: (ch) => Boolean(ch.browser_ok),
      formatNowEpg: () => "",
      onSelect: () => {},
    };

    renderChannelList(listEl, SAMPLE_CHANNELS, ctx);
    assert.equal(listEl.scrollTop, 180, "Re-render must preserve list scrollTop");
    const rows = listEl.querySelectorAll(".channel-row");
    assert.deepEqual(
      rows.map((r) => r.getAttribute("tabindex")),
      ["-1", "0", "-1"],
      "Only active row should be tabbable in role=listbox"
    );

    // ArrowDown moves roving tabindex cleanly
    handleListKeydown({ key: "ArrowDown", target: rows[1], preventDefault() {} }, listEl);
    assert.deepEqual(
      rows.map((r) => r.getAttribute("tabindex")),
      ["-1", "-1", "0"]
    );

    // syncListActiveRow preserves [star, live-dot, badge] order matching createChannelRow
    syncListActiveRow(listEl, "YTOnly.iq", false);
    const endClasses = rows[2].querySelector(".channel-row-end").children.map((c) => c.className);
    assert.deepEqual(endClasses, ["channel-fav-mark", "live-dot", "row-badge badge-yt"]);

    // Container-only scroll adjusts container.scrollTop without calling el.scrollIntoView
    const box = { scrollTop: 50, getBoundingClientRect: () => ({ top: 100, bottom: 300 }) };
    const belowRow = { scrolled: 0, getBoundingClientRect: () => ({ top: 320, bottom: 380 }), scrollIntoView() { this.scrolled += 1; } };
    const aboveRow = { scrolled: 0, getBoundingClientRect: () => ({ top: 60, bottom: 110 }), scrollIntoView() { this.scrolled += 1; } };
    scrollRowIntoView(belowRow, box);
    assert.equal(box.scrollTop, 130);
    assert.equal(belowRow.scrolled, 0, "Must not call native scrollIntoView when container geometry is available");
    scrollRowIntoView(aboveRow, box);
    assert.equal(box.scrollTop, 90);

    // Disappearing category filter resets cleanly to 'all'
    const dialectEl = createFakeElement("select");
    const catEl = createFakeElement("select");
    const synced = renderFilterControls(dialectEl, catEl, SAMPLE_CHANNELS, {
      lang: "en",
      dialect: "all",
      category: "arabic",
    });
    assert.equal(synced.category, "all");
    assert.equal(catEl.children[0].selected, true);

    // Search Enter plays first match and ArrowDown jumps focus into list
    let searchPicked = null;
    let blurred = 0;
    const searchInput = { blur() { blurred += 1; } };
    handleSearchInputKeydown({ key: "Enter", preventDefault() {} }, {
      inputEl: searchInput,
      listEl,
      getQuery: () => "rudaw",
      clearQuery() {},
      getChannels: () => [SAMPLE_CHANNELS[0]],
      onSelectChannel: (ch) => { searchPicked = ch.id; },
    });
    assert.equal(searchPicked, "RudawTV.iq");
    assert.equal(blurred, 1);

    handleSearchInputKeydown({ key: "ArrowDown", preventDefault() {} }, {
      inputEl: searchInput,
      listEl,
      getQuery: () => "",
      clearQuery() {},
      getChannels: () => SAMPLE_CHANNELS,
      onSelectChannel() {},
    });
    assert.equal(rows[0].focused, true);
    assert.equal(rows[0].getAttribute("tabindex"), "0");

    // Unified #tv-osd node shared with Tizen adapter
    const body = createFakeElement("body");
    globalThis.document.body = body;
    globalThis.document.getElementById = (id) => body.children.find((c) => c.id === id) || null;
    showQuickOsd("01 · Rudaw TV");
    const osd = globalThis.document.getElementById("tv-osd");
    assert.ok(osd);
    assert.equal(osd.textContent, "01 · Rudaw TV");
    assert.equal(osd.hidden, false);
    hideQuickOsd();
    assert.equal(osd.hidden, true);
  });
});
