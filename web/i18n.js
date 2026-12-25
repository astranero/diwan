/**
 * Dual-script Kurdish UI localization (Sorani RTL, Kurmanji LTR, English LTR).
 */

export const SUPPORTED_LANGS = {
  ckb: { code: "ckb", dir: "rtl", label: "سۆرانی" },
  kmr: { code: "kmr", dir: "ltr", label: "Kurmancî" },
  en: { code: "en", dir: "ltr", label: "English" },
};

const MESSAGES = {
  ckb: {
    appTitle: "کورد تیڤی — پەخشی ڕاستەوخۆ",
    appSubtitle: "پلاتفۆرمی تایبەتی خێزانی بەبێ بەشداریکردن",
    searchPlaceholder: "گەڕان بۆ کەناڵ... (کوردستان ٢٤، ڕووداو، Channel 8)",
    allDialects: "هەموو زاراوەکان",
    dialectCkb: "سۆرانی",
    dialectKmr: "کرمانجی",
    dialectZza: "کرمانجکی / زازاکی",
    dialectMulti: "فرەزاراوە",
    allCategories: "هەموو پۆلەکان",
    favoritesOnly: "دڵخوازەکان",
    browserReadyOnly: "تەنها وێبگەڕ",
    catNews: "هەواڵ",
    catGeneral: "گشتی",
    catKids: "منداڵان",
    catCulture: "کلتوور",
    catEntertainment: "کات بەسەربردن",
    catMusic: "میوزیک",
    catSports: "وەرزش",
    catReligious: "ئایینی",
    catDocumentary: "دۆکیومێنتاری",
    catMovies: "فیلم و دراما",
    catArabic: "عەرەبی",
    catTurkish: "تورکی",
    catWorld: "جیهانی",
    nowPlaying: "ئێستا لە پەخشدا",
    upNext: "دواتر",
    noEpg: "خشتەی بەرنامە بەردەست نییە",
    liveBadge: "ڕاستەوخۆ",
    hlsBadge: "HLS",
    youtubeBadge: "YouTube",
    nativeOnlyBadge: "تەنها ئەپ",
    switchToYoutube: "گۆڕین بۆ یوتیوب",
    switchToHls: "گۆڕین بۆ HLS",
    openYoutube: "کردنەوە لە یوتیوب",
    castBtn: "Cast",
    fullscreenEnter: "⛶ شاشەی تەواو",
    fullscreenExit: "✕ دەرچوون لە شاشەی تەواو",
    unmuteBtn: "🔊 دەنگ بکەرەوە",
    addChannelsBtn: "+ زیادکردنی کەناڵ",
    favoriteAdd: "زیادکردن بۆ دڵخوازەکان",
    favoriteRemove: "لابردن لە دڵخوازەکان",
    selectChannelPrompt: "کەناڵێک هەڵبژێرە بۆ سەیرکردنی پەخشی ڕاستەوخۆ",
    channelListHeading: "کەناڵەکان",
    channelPickerLabel: "گۆڕینی کەناڵ",
    selectChannelOption: "کەناڵێک هەڵبژێرە...",
    prevChannel: "کەناڵی پێشوو",
    nextChannel: "کەناڵی داهاتوو",
    noMatchingChannels: "هیچ کەناڵێک نەدۆزرایەوە",
    channelsCount: "کەناڵ",
    streamError: "کێشە لە پەخشەکەدا هەیە. تکایە دووبارە هەوڵبدەرەوە.",
    youtubeOffline: "پەخشی ڕاستەوخۆی یوتیوب لەم ساتەدا ناچالاکە.",
    nativeOnlyNote: "ئەم کەناڵە تەنها لە Dispatcharr/Jellyfin/VLC کاردەکات.",
    keyboardHint: "↑↓ هەڵبژاردن • Enter پەخش • [ ] یان ١–٩ گۆڕین",
    m3uLink: "M3U8",
    epgLink: "XMLTV",
    modalTitle: "زیادکردنی کەناڵ و پاکێجە خۆڕاییەکان",
    closeBtn: "داخستن",
    tabPacks: "پاکێجە پشتڕاستکراوەکان",
    tabAddUrl: "لینکی .m3u8",
    tabImportM3u: "هاوردەکردنی M3U",
    tabSync: "هاوکاتکردنی دوور",
    testAndAddBtn: "تاقیکردنەوە و زیادکردن",
    importLiveOnlyBtn: "تاقیکردنەوە و هاوردەکردنی زیندووەکان",
    syncNowBtn: "هاوکاتکردن ئێستا",
    exportJsonBtn: "هەناردەکردنی JSON",
    importJsonBtn: "هاوردەکردنی JSON",
    deleteBtn: "سڕینەوە",
    packEmptyNote: "هیچ پاکێجێکی بەردەست نەدۆزرایەوە.",
    probingMsg: "تاقیکردنەوەی پەخشی ڕاستەوخۆ...",
  },
  kmr: {
    appTitle: "Kurd TV — Weşana Zindî",
    appSubtitle: "Platforma şexsî ya bêpere ji bo malbatê",
    searchPlaceholder: "Li qenalan bigere... (Rûdaw, Stêrk, کوردستان ٢٤)",
    allDialects: "Hemû Zarava",
    dialectCkb: "Soranî",
    dialectKmr: "Kurmancî",
    dialectZza: "Kirmanckî / Zazakî",
    dialectMulti: "Pirzarava",
    allCategories: "Hemû Kategorî",
    favoritesOnly: "Bijarte",
    browserReadyOnly: "Tenê Gerok",
    catNews: "Nûçe",
    catGeneral: "Giştî",
    catKids: "Zarok",
    catCulture: "Çand",
    catEntertainment: "Şahî",
    catMusic: "Muzîk",
    catSports: "Werzîş",
    catReligious: "Olî",
    catDocumentary: "Belgefîlm",
    catMovies: "Fîlm û Drama",
    catArabic: "Erebî",
    catTurkish: "Tirkî",
    catWorld: "Cîhanî",
    nowPlaying: "Niha li ser weşanê",
    upNext: "Piştre",
    noEpg: "Bernameya EPG tune ye",
    liveBadge: "ZINDÎ",
    hlsBadge: "HLS",
    youtubeBadge: "YouTube",
    nativeOnlyBadge: "Tenê App",
    switchToYoutube: "Derbasî YouTube bibe",
    switchToHls: "Derbasî HLS bibe",
    openYoutube: "Li ser YouTube veke",
    castBtn: "Cast",
    fullscreenEnter: "⛶ Dîmendera Tam",
    fullscreenExit: "✕ Ji Dîmendera Tam Derkeve",
    unmuteBtn: "🔊 Deng Veke",
    addChannelsBtn: "+ Qenal Zêde Bike",
    favoriteAdd: "Tevlî bijarteyan bike",
    favoriteRemove: "Ji bijarteyan rake",
    selectChannelPrompt: "Ji bo temaşekirina zindî qenalekê hilbijêre",
    channelListHeading: "Qenal",
    channelPickerLabel: "Qenalê biguherîne",
    selectChannelOption: "Qenalekê hilbijêre...",
    prevChannel: "Qenala berê",
    nextChannel: "Qenala din",
    noMatchingChannels: "Tu qenal nehat dîtin",
    channelsCount: "qenal",
    streamError: "Di weşanê de çewtî çêbû. Ji kerema xwe dîsa biceribîne.",
    youtubeOffline: "Weşana zindî ya YouTube niha neçalak e.",
    nativeOnlyNote: "Ev qenal tenê di Dispatcharr/Jellyfin/VLC de dixebite.",
    keyboardHint: "↑↓ hilbijêre • Enter lêde • [ ] an 1–9 biguherîne",
    m3uLink: "M3U8",
    epgLink: "XMLTV",
    modalTitle: "Qenalan & Pakêtên Belaş Zêde Bike",
    closeBtn: "Bigire",
    tabPacks: "Pakêtên Verastkirî",
    tabAddUrl: "Lînka .m3u8",
    tabImportM3u: "M3U Têxe",
    tabSync: "Hevdemkirina Dûr",
    testAndAddBtn: "Biceribîne & Zêde Bike",
    importLiveOnlyBtn: "Biceribîne & Tenê Zindiyan Têxe",
    syncNowBtn: "Niha Hevdem Bike",
    exportJsonBtn: "JSON Derxe",
    importJsonBtn: "JSON Têxe",
    deleteBtn: "Jê bibe",
    packEmptyNote: "Tu pakêt nehat dîtin.",
    probingMsg: "Weşan tê kontrolkirin...",
  },
  en: {
    appTitle: "Kurd TV — Personal Live TV",
    appSubtitle: "Zero-billing household Kurdish TV portal",
    searchPlaceholder: "Search channels... (Rudaw, Kurdistan 24, ڕۆناهی)",
    allDialects: "All Dialects",
    dialectCkb: "Sorani",
    dialectKmr: "Kurmanji",
    dialectZza: "Kirmanckî / Zazakî",
    dialectMulti: "Multi-dialect",
    allCategories: "All Categories",
    favoritesOnly: "Favorites",
    browserReadyOnly: "Web Playable",
    catNews: "News",
    catGeneral: "General",
    catKids: "Kids",
    catCulture: "Culture",
    catEntertainment: "Entertainment",
    catMusic: "Music",
    catSports: "Sports",
    catReligious: "Religious",
    catDocumentary: "Documentary",
    catMovies: "Movies & Drama",
    catArabic: "Arabic",
    catTurkish: "Turkish",
    catWorld: "World",
    nowPlaying: "Now Playing",
    upNext: "Up Next",
    noEpg: "Program guide unavailable",
    liveBadge: "LIVE",
    hlsBadge: "HLS",
    youtubeBadge: "YouTube",
    nativeOnlyBadge: "App Only",
    switchToYoutube: "Switch to YouTube",
    switchToHls: "Switch to HLS",
    openYoutube: "Open on YouTube",
    castBtn: "Cast",
    fullscreenEnter: "⛶ Fullscreen",
    fullscreenExit: "✕ Exit Fullscreen",
    unmuteBtn: "🔊 Unmute",
    addChannelsBtn: "+ Add Channels",
    favoriteAdd: "Add to favorites",
    favoriteRemove: "Remove from favorites",
    selectChannelPrompt: "Choose a channel to start watching live",
    channelListHeading: "Channels",
    channelPickerLabel: "Switch channel",
    selectChannelOption: "Select a channel...",
    prevChannel: "Previous channel",
    nextChannel: "Next channel",
    noMatchingChannels: "No matching channels",
    channelsCount: "channels",
    streamError: "Stream playback failed. Please try another channel or backup.",
    youtubeOffline: "YouTube Live stream is currently offline.",
    nativeOnlyNote: "This stream requires Dispatcharr, Jellyfin, or VLC (HTTP/expired TLS).",
    keyboardHint: "↑↓ browse • Enter play • [ ] or 1–9 switch",
    m3uLink: "M3U8",
    epgLink: "XMLTV",
    modalTitle: "Add Channels & Free Starter Packs",
    closeBtn: "Close",
    tabPacks: "Verified Starter Packs",
    tabAddUrl: "Add .m3u8 URL",
    tabImportM3u: "Import M3U / M3U8",
    tabSync: "Remote Auto-Sync",
    testAndAddBtn: "Test & Add Live URL",
    importLiveOnlyBtn: "Probe & Import Live Only",
    syncNowBtn: "Sync Now",
    exportJsonBtn: "Export JSON",
    importJsonBtn: "Import JSON",
    deleteBtn: "Remove",
    packEmptyNote: "No starter packs available.",
    probingMsg: "Probing live stream...",
  },
};

const CATEGORY_KEY_MAP = {
  news: "catNews",
  general: "catGeneral",
  kids: "catKids",
  culture: "catCulture",
  entertainment: "catEntertainment",
  music: "catMusic",
  sports: "catSports",
  religious: "catReligious",
  documentary: "catDocumentary",
  movies: "catMovies",
  arabic: "catArabic",
  turkish: "catTurkish",
  world: "catWorld",
};

/**
 * Translate a UI key for the active language.
 *
 * @param {string} lang
 * @param {string} key
 * @returns {string}
 */
export function t(lang, key) {
  const table = MESSAGES[lang] || MESSAGES.ckb;
  return table[key] || MESSAGES.en[key] || key;
}

/**
 * Return localized category label.
 *
 * @param {string} lang
 * @param {string} category
 * @returns {string}
 */
export function categoryLabel(lang, category) {
  const mapped = CATEGORY_KEY_MAP[String(category || "").toLowerCase()];
  return mapped ? t(lang, mapped) : String(category || "");
}

/**
 * Return localized channel display name matching active UI script.
 *
 * @param {Record<string, any>} channel
 * @param {string} lang
 * @returns {string}
 */
export function channelDisplayName(channel, lang) {
  if (lang === "ckb") {
    return channel.name_ckb || channel.name_kmr || channel.name_en || channel.id;
  }
  if (lang === "kmr") {
    return channel.name_kmr || channel.name_en || channel.name_ckb || channel.id;
  }
  return channel.name_en || channel.name_kmr || channel.name_ckb || channel.id;
}

/**
 * Return secondary script name for bilingual badges.
 *
 * @param {Record<string, any>} channel
 * @param {string} lang
 * @returns {string}
 */
export function channelSecondaryName(channel, lang) {
  if (lang === "ckb") {
    return channel.name_kmr || channel.name_en || "";
  }
  return channel.name_ckb || "";
}

/**
 * Sync static page chrome text, document direction, and ARIA labels to `lang`.
 */
export function applyChromeLabels(dom, lang, isIdle) {
  const cfg = SUPPORTED_LANGS[lang] || SUPPORTED_LANGS.ckb;
  document.documentElement.lang = cfg.code;
  document.documentElement.dir = cfg.dir;
  document.title = t(cfg.code, "appTitle");

  dom.appTitle.textContent = t(cfg.code, "appTitle");
  dom.appSubtitle.textContent = t(cfg.code, "appSubtitle");
  dom.addChannelsBtn.textContent = t(cfg.code, "addChannelsBtn");
  dom.unmuteBtn.textContent = t(cfg.code, "unmuteBtn");
  dom.channelListHeading.textContent = t(cfg.code, "channelListHeading");
  dom.quickSwitcher?.setAttribute("aria-label", t(cfg.code, "channelPickerLabel"));
  dom.channelPicker.setAttribute("aria-label", t(cfg.code, "channelPickerLabel"));
  dom.prevChannelBtn.title = t(cfg.code, "prevChannel");
  dom.prevChannelBtn.setAttribute("aria-label", t(cfg.code, "prevChannel"));
  dom.nextChannelBtn.title = t(cfg.code, "nextChannel");
  dom.nextChannelBtn.setAttribute("aria-label", t(cfg.code, "nextChannel"));
  dom.searchInput.placeholder = t(cfg.code, "searchPlaceholder");
  dom.searchInput.setAttribute("aria-label", t(cfg.code, "searchPlaceholder"));
  dom.dialectSelect.setAttribute("aria-label", t(cfg.code, "allDialects"));
  dom.categorySelect.setAttribute("aria-label", t(cfg.code, "allCategories"));
  dom.favToggle.textContent = `★ ${t(cfg.code, "favoritesOnly")}`;
  dom.webOnlyToggle.textContent = t(cfg.code, "browserReadyOnly");
  dom.keyboardHint.textContent = t(cfg.code, "keyboardHint");
  dom.castBtn.textContent = t(cfg.code, "castBtn");
  if (dom.fullscreenBtn) {
    const isFs = Boolean(
      document.fullscreenElement ||
      document.webkitFullscreenElement ||
      document.body?.classList?.contains("tv-fullscreen")
    );
    const fsLabel = t(cfg.code, isFs ? "fullscreenExit" : "fullscreenEnter");
    dom.fullscreenBtn.textContent = fsLabel;
    dom.fullscreenBtn.title = fsLabel;
    dom.fullscreenBtn.setAttribute("aria-label", fsLabel);
    dom.fullscreenBtn.setAttribute("aria-pressed", String(isFs));
  }
  if (isIdle) {
    dom.playerPlaceholder.textContent = t(cfg.code, "selectChannelPrompt");
  }
  for (const btn of dom.langButtons) {
    const isActive = btn.dataset.langBtn === cfg.code;
    btn.classList.toggle("active", isActive);
    btn.setAttribute("aria-pressed", String(isActive));
  }
  return cfg.code;
}
