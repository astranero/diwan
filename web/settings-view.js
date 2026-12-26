/**
 * Modern 4-Tab Settings & Diagnostics Studio controller (`#settings-popover`).
 * Handles ARIA tab switching, backdrop scrim, trilingual studio copy (`ckb`/`kmr`/`en`),
 * segmented Sleep Timer pills, clickable toggle cards, and `<kbd>` shortcut grid.
 * Unique top-level prefix (`settingsView*` / `SETTINGS_VIEW_*`) for single-IIFE Tizen 5.0 bundling.
 */

import { modalA11yBindTablist } from "./modal-a11y.js";

const SETTINGS_VIEW_TABS = ["general", "channels", "diagnostics", "about"];

const SETTINGS_VIEW_COPY = {
  en: {
    subtitle: "Diwan Preferences",
    tabGeneral: "General",
    tabChannels: "Channels & Feed",
    tabDiagnostics: "Diagnostics",
    tabAbout: "Exports & About",
    langHeading: "Interface Language",
    switchesHeading: "Display & Playback",
    tvModeTitle: "10-Foot TV Mode",
    tvModeDesc: "Larger rows, high-contrast D-pad focus rings, and lighter rendering for Smart TVs.",
    autoPlayTitle: "Auto-Play on TV Startup",
    autoPlayDesc: "Automatically tune your last channel whenever Diwan opens in TV Mode.",
    pinFavsTitle: "Pin Favorites to Top",
    pinFavsDesc: "Keep starred channels at the top (#01–#10) of your channel list.",
    webOnlyTitle: "Web-Playable Streams Only",
    webOnlyDesc: "Hide channels that require a native player or YouTube fallback.",
    sleepHeading: "Sleep Timer",
    sleepDesc: "Automatically stop playback and exit fullscreen when the timer ends.",
    sleepOff: "Off",
    recentHeading: "Quick Switch & Recent",
    worldHeroTitle: "Add Channels & 249 World Lists",
    worldHeroDesc: "Enable regional packs, probe any country live, or paste M3U / HLS streams.",
    worldBrowseBtn: "Browse 249 Countries",
    mainRegionHint: "Appears first (#01) in Watch, Browse Wall, and 2×2 Multi-View.",
    summaryFmt: "{channels} live channels · {packs} packs active",
    shortcuts: [
      ["← / →", "Previous / Next channel"],
      ["↑ / ↓", "Navigate channel list"],
      ["0 – 9", "Direct channel number tune"],
      ["0 / L", "Recall last channel"],
      ["F", "Toggle Fullscreen"],
      ["M", "Mute / Unmute audio"],
      ["G", "Open EPG TV Guide"],
      ["W / Q", "Browse Wall / 2×2 Multi-View"],
      ["/", "Focus channel search"],
      ["I / Esc", "Broadcast info / Close overlay"],
    ],
  },
  kmr: {
    subtitle: "Rêkxistinên Dîwanê",
    tabGeneral: "Giştî",
    tabChannels: "Qenal & Rûpel",
    tabDiagnostics: "Teşxîs",
    tabAbout: "Derxistin & Derbarê",
    langHeading: "Zimanê Rûkarê",
    switchesHeading: "Dîmender & Lêdan",
    tvModeTitle: "Moda TV ya 10-Pê",
    tvModeDesc: "Rêzên mezin, nîşana D-pad a zelal û performansa sivik ji bo Smart TV.",
    autoPlayTitle: "Lêdana Xweser li ser TV",
    autoPlayDesc: "Dema Dîwan di moda TV de vebe, qenala dawî bixweber lêde.",
    pinFavsTitle: "Bijarteyan li Jor Bigire",
    pinFavsDesc: "Qenalên stêrkirî her tim li serê lîsteyê (#01–#10) bihêle.",
    webOnlyTitle: "Tenê Weşanên Gerokê",
    webOnlyDesc: "Qenalên ku hewceyî lîstikvanekî din in veşêre.",
    sleepHeading: "Demjimêra Xewê",
    sleepDesc: "Piştî qedandina demê weşanê bixweber rawestîne.",
    sleepOff: "Girtî",
    recentHeading: "Guhertina Lez & Dawî",
    worldHeroTitle: "Qenal Zêde Bike & 249 Welat",
    worldHeroDesc: "Pakêtên herêmî çalak bike, her welatî zindî lêkolîn bike an M3U lê zêde bike.",
    worldBrowseBtn: "249 Welatan Bigere",
    mainRegionHint: "Li Watch, Dîwar û 2×2 de yekem (#01) xuya dike.",
    summaryFmt: "{channels} qenalên zindî · {packs} pakêt çalak",
    shortcuts: [
      ["← / →", "Qenala berê / paşê"],
      ["↑ / ↓", "Di lîsteyê de bigere"],
      ["0 – 9", "Bi hejmarê qenal hilbijêre"],
      ["0 / L", "Vegere qenala dawî"],
      ["F", "Dîmendera tije"],
      ["M", "Deng bigire / veke"],
      ["G", "Rêbera EPG veke"],
      ["W / Q", "Dîwar / 2×2 Çar-Dîmender"],
      ["/", "Lêgerîna qenalan"],
      ["I / Esc", "Agahî / Pencereyê bigire"],
    ],
  },
  ckb: {
    subtitle: "ڕێکخستنەکانی دیوان",
    tabGeneral: "گشتی",
    tabChannels: "کەناڵ و پەڕە",
    tabDiagnostics: "پشکنین و تۆمار",
    tabAbout: "هەناردە و دەربارە",
    langHeading: "زمانی ڕووکار",
    switchesHeading: "پیشاندان و پەخش",
    tvModeTitle: "دۆخی تیڤی (١٠ پێ)",
    tvModeDesc: "ڕیزی گەورەتر، چوارچێوەی ڕوون بۆ ڕیمۆت و کارکردنی سووکتر لەسەر سمارت تیڤی.",
    autoPlayTitle: "پەخشی خۆکار لەسەر تیڤی",
    autoPlayDesc: "لەگەڵ کردنەوەی دیوان لە دۆخی تیڤیدا، دوا کەناڵ خۆکارانە لێدەدات.",
    pinFavsTitle: "جێگیرکردنی دڵخوازەکان لە سەرەوە",
    pinFavsDesc: "کەناڵە ئەستێرەکراوەکان هەمیشە لە سەرەوەی لیست (#01–#10) دەمێننەوە.",
    webOnlyTitle: "تەنها کەناڵە کاراکانی وێبگەڕ",
    webOnlyDesc: "ئەو کەناڵانە بشارەوە کە پێویستیان بە پلەیەری دەرەکی هەیە.",
    sleepHeading: "کاتژمێری خەوتن",
    sleepDesc: "دوای تەواوبوونی کاتەکە پەخش خۆکارانە دەوەستێت.",
    sleepOff: "کوژاوە",
    recentHeading: "گۆڕینی خێرا و دواییەکان",
    worldHeroTitle: "زیادکردنی کەناڵ و ٢٤٩ وڵات",
    worldHeroDesc: "پاکێجی هەرێمی چالاک بکە، هەر وڵاتێک بپشکنە یان لینکی M3U/HLS زیاد بکە.",
    worldBrowseBtn: "گەڕان لە ٢٤٩ وڵات",
    mainRegionHint: "لە سەیرکردن و دیوار و چوار شاشەدا یەکەم (#01) دەردەکەوێت.",
    summaryFmt: "{channels} کەناڵی ڕاستەوخۆ · {packs} پاکێج چالاکە",
    shortcuts: [
      ["← / →", "کەناڵی پێشوو / داهاتوو"],
      ["↑ / ↓", "گەڕان لە لیستی کەناڵەکان"],
      ["0 – 9", "هەڵبژاردنی کەناڵ بە ژمارە"],
      ["0 / L", "گەڕانەوە بۆ دوا کەناڵ"],
      ["F", "شاشەی تەواو"],
      ["M", "کپکردن / کردنەوەی دەنگ"],
      ["G", "کردنەوەی خشتەی پەخش (EPG)"],
      ["W / Q", "دیواری کەناڵ / ٢×٢ چوار شاشە"],
      ["/", "گەڕان بۆ کەناڵ"],
      ["I / Esc", "زانیاری / داخستنی پەنجەرە"],
    ],
  },
};

function settingsViewCopy(lang) {
  return SETTINGS_VIEW_COPY[lang] || SETTINGS_VIEW_COPY.en;
}

function settingsViewEl(tag, cls = "", text = undefined) {
  const node = document.createElement(tag);
  if (cls) { node.className = cls; }
  if (text !== undefined) { node.textContent = String(text); }
  return node;
}

function settingsViewRenderShortcuts(gridEl, lang) {
  if (!gridEl) { return; }
  const rows = settingsViewCopy(lang).shortcuts || SETTINGS_VIEW_COPY.en.shortcuts;
  const frag = document.createDocumentFragment();
  for (const [keys, label] of rows) {
    const item = settingsViewEl("div", "settings-kbd-item");
    const kbd = settingsViewEl("kbd", "settings-kbd", keys);
    kbd.setAttribute("dir", "ltr");
    item.append(kbd, settingsViewEl("span", "settings-kbd-label", label));
    frag.appendChild(item);
  }
  gridEl.replaceChildren(frag);
}

function settingsViewSyncSleepSteps(popoverEl, activeStep, lang) {
  const copy = settingsViewCopy(lang);
  const btns = popoverEl.querySelectorAll ? popoverEl.querySelectorAll("[data-sleep-step]") : [];
  for (const btn of btns) {
    const step = Number(btn.dataset.sleepStep || 0);
    const active = step === Number(activeStep || 0);
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-pressed", String(active));
    btn.textContent = step === 0 ? copy.sleepOff : `${step}m`;
  }
}

function settingsViewSyncLocale(popoverEl, lang, summary) {
  const copy = settingsViewCopy(lang);
  const keyNodes = popoverEl.querySelectorAll ? popoverEl.querySelectorAll("[data-sv-key]") : [];
  for (const node of keyNodes) {
    const key = node.dataset.svKey;
    if (key && typeof copy[key] === "string") { node.textContent = copy[key]; }
  }
  const statEl = popoverEl.querySelector?.('[data-sv-stat="catalog"]');
  if (statEl && summary) {
    statEl.textContent = copy.summaryFmt
      .replace("{channels}", String(summary.channelCount || 0))
      .replace("{packs}", String(summary.packCount || 0));
  }
  settingsViewRenderShortcuts(popoverEl.querySelector?.("#settings-kbd-grid"), lang);
}

function settingsViewBindToggleCards(popoverEl) {
  const rows = popoverEl.querySelectorAll ? popoverEl.querySelectorAll(".settings-toggle-row") : [];
  for (const row of rows) {
    row.addEventListener("click", (evt) => {
      const btn = row.querySelector?.("button");
      if (!btn || evt?.target === btn || btn.contains?.(evt?.target)) { return; }
      btn.click?.();
    });
  }
}

function settingsViewBindInteractiveControls(popoverEl, opts) {
  const sleepBtns = popoverEl.querySelectorAll ? popoverEl.querySelectorAll("[data-sleep-step]") : [];
  for (const btn of sleepBtns) {
    btn.addEventListener("click", (evt) => {
      evt?.stopPropagation?.();
      opts.onSetSleep?.(Number(btn.dataset.sleepStep || 0));
    });
  }
  const worldBtn = popoverEl.querySelector?.("#settings-world-browse-btn");
  worldBtn?.addEventListener("click", (evt) => {
    evt?.stopPropagation?.();
    opts.onOpenWorldLists?.();
  });
  settingsViewBindToggleCards(popoverEl);
}

function settingsViewApplyTab(popoverEl, state, tabId) {
  const next = SETTINGS_VIEW_TABS.includes(tabId) ? tabId : "general";
  state.activeTab = next;
  const tabBtns = popoverEl.querySelectorAll ? popoverEl.querySelectorAll('[role="tab"][data-settings-tab]') : [];
  for (const btn of tabBtns) {
    const active = btn.dataset.settingsTab === next;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-selected", String(active));
    btn.setAttribute("tabindex", active ? "0" : "-1");
  }
  const panels = popoverEl.querySelectorAll ? popoverEl.querySelectorAll("[data-settings-panel]") : [];
  for (const panel of panels) {
    panel.hidden = panel.dataset.settingsPanel !== next;
  }
  const body = popoverEl.querySelector?.(".settings-body");
  if (body) { body.scrollTop = 0; }
  return next;
}

/**
 * Create the 4-Tab Settings & Diagnostics Studio controller bound to `#settings-popover`.
 */
export function settingsViewCreateController(opts = {}) {
  const popoverEl = opts.popoverEl || null;
  const backdropEl = opts.backdropEl || (typeof document !== "undefined" && typeof document.getElementById === "function" ? document.getElementById("settings-backdrop") : null);
  const state = { activeTab: "general" };
  if (!popoverEl) {
    return { setTab: () => "general", getTab: () => "general", setBackdrop: () => {}, sync: () => {} };
  }

  const tablist = popoverEl.querySelector?.("#settings-tabs");
  const selectTab = (tabId) => {
    const active = settingsViewApplyTab(popoverEl, state, tabId);
    opts.onTabChange?.(active);
    return active;
  };
  if (tablist) {
    const tabBtns = tablist.querySelectorAll ? tablist.querySelectorAll('[role="tab"][data-settings-tab]') : [];
    for (const btn of tabBtns) {
      btn.dataset.tabId = btn.dataset.settingsTab;
      btn.addEventListener("click", (evt) => { evt?.stopPropagation?.(); selectTab(btn.dataset.settingsTab); });
    }
    modalA11yBindTablist(tablist, selectTab);
  }
  backdropEl?.addEventListener("click", () => opts.onRequestClose?.());
  settingsViewBindInteractiveControls(popoverEl, opts);
  settingsViewApplyTab(popoverEl, state, state.activeTab);

  return {
    setTab: selectTab,
    getTab: () => state.activeTab,
    setBackdrop: (visible) => { if (backdropEl) { backdropEl.hidden = !visible; } },
    sync: (lang, sleepStep, summary) => {
      settingsViewSyncLocale(popoverEl, lang, summary);
      settingsViewSyncSleepSteps(popoverEl, sleepStep, lang);
    },
  };
}
