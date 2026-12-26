/**
 * Dual-script Kurdish UI localization (Sorani RTL, Kurmanji LTR, English LTR).
 */

import { createIconSvg, ktvIconSetButton } from "./icons.js";
import { getRegionLabel } from "./regions.js";

export const SUPPORTED_LANGS = {
  ckb: { code: "ckb", dir: "rtl", label: "سۆرانی" },
  kmr: { code: "kmr", dir: "ltr", label: "Kurmancî" },
  en: { code: "en", dir: "ltr", label: "English" },
};

const MESSAGES = {
  ckb: {
    appTitle: "دیوان — پەخشی ڕاستەوخۆ",
    appSubtitle: "تەلەڤیزیۆنی تایبەتی خێزانی — کوردی، عەرەبی و جیهانی",
    searchPlaceholder: "گەڕان... (ڕووداو، الجزيرة، العربية)",
    allDialects: "هەموو زاراوەکان", dialectCkb: "سۆرانی", dialectKmr: "کرمانجی",
    dialectZza: "کرمانجکی / زازاکی", dialectMulti: "فرەزاراوە",
    allCategories: "هەموو پۆلەکان", favoritesOnly: "دڵخوازەکان", browserReadyOnly: "تەنها وێبگەڕ",
    catNews: "هەواڵ", catGeneral: "گشتی", catKids: "منداڵان", catCulture: "کلتوور",
    catEntertainment: "کات بەسەربردن", catMusic: "میوزیک", catSports: "وەرزش",
    catReligious: "ئایینی", catDocumentary: "دۆکیومێنتاری", catMovies: "فیلم و دراما",
    catKurdish: "کوردی", catArabic: "عەرەبی", catIran: "ئێرانی", catTurkish: "تورکی", catNordic: "نۆردیک", catEu: "ئەورووپا",
    catUsa: "ئەمریکا", catBritish: "بەریتانیا", catWorld: "جیهانی",
    mainRegionLabel: "پاکێجی سەرەکی (#01)", mainPackBadge: "★ سەرەکی", setAsMainBtn: "بیکە بە سەرەکی",
    settingsHomeRegionsLabel: "پیشاندان لە «هەموو» (سەرەکی)",
    settingsHomeRegionsHint: "پاکێجەکانی تر تەنها لە پاڵێوەردا پیشان دەدرێن",
    settingsHomeRegionsReset: "گەڕاندنەوە بۆ بنەڕەت",
    filtersBtn: "پاڵێوەر", filtersTitle: "پاڵاوتنی کەناڵەکان", filtersReset: "پاککردنەوە",
    filtersDone: "تەواو", filtersAllHome: "هەموو (سەرەکی)", filtersAllTopics: "هەموو بابەتەکان",
    filtersHomeTitle: "لە «هەموو»دا چالاکە", filtersOtherTitle: "هەرێم و پاکێجەکانی تر",
    filtersTopicsTitle: "بابەتەکان", filtersDialectTitle: "زاراوە و پەخش",
    filtersCustomizeHome: "دەستکاریکردنی «هەموو»", filtersExploreWorld: "+ ٢٤٩ لیستی جیهان",
    coreKurdishPackName: "کوردی (سەرەکی)", coreKurdishPackDesc: "کەناڵە سەرەکییە کوردییەکان — هەمیشە چالاکە",
    nowPlaying: "ئێستا لە پەخشدا", upNext: "دواتر", noEpg: "خشتەی بەرنامە بەردەست نییە",
    liveBadge: "ڕاستەوخۆ", hlsBadge: "HLS", youtubeBadge: "YouTube", nativeOnlyBadge: "تەنها ئەپ",
    switchToYoutube: "گۆڕین بۆ یوتیوب", switchToHls: "گۆڕین بۆ HLS", openYoutube: "کردنەوە لە یوتیوب",
    castBtn: "Cast", fullscreenEnter: "شاشەی تەواو", fullscreenExit: "دەرچوون لە شاشەی تەواو",
    unmuteBtn: "دەنگ بکەرەوە", addChannelsBtn: "زیادکردنی کەناڵ",
    favoriteAdd: "زیادکردن بۆ دڵخوازەکان", favoriteRemove: "لابردن لە دڵخوازەکان",
    selectChannelPrompt: "کەناڵێک هەڵبژێرە بۆ سەیرکردنی پەخشی ڕاستەوخۆ",
    channelListHeading: "کەناڵەکان", channelPickerLabel: "گۆڕینی کەناڵ",
    selectChannelOption: "کەناڵێک هەڵبژێرە...", prevChannel: "کەناڵی پێشوو", nextChannel: "کەناڵی داهاتوو",
    noMatchingChannels: "هیچ کەناڵێک نەدۆزرایەوە", channelsCount: "کەناڵ",
    streamError: "کێشە لە پەخشەکەدا هەیە. تکایە دووبارە هەوڵبدەرەوە.",
    youtubeOffline: "پەخشی ڕاستەوخۆی یوتیوب لەم ساتەدا ناچالاکە.",
    nativeOnlyNote: "ئەم کەناڵە تەنها لە Dispatcharr/Jellyfin/VLC کاردەکات.",
    keyboardHint: "↑↓ هەڵبژاردن • ←→ گۆڕین • W دیوار • Q ٤ شاشە • L پێشوو • G خشتە",
    m3uLink: "M3U8", epgLink: "XMLTV",
    footerNote: "بۆ سەیرکردنی کەسی و نابازرگانی · پەخشی ڕاستەوخۆی HLS و FAST و یوتیوبی گشتی",
    settingsDisclaimerTitle: "ئاگاداریی نابازرگانی",
    settingsDisclaimerText: "دیوان پڕۆژەیەکی خۆڕایی و نابازرگانیی سەرچاوەکراوەیە (بێ ڕیکلام و بێ هیچ پارەدانێک). هیچ ڤیدیۆیەک هەڵناگرێت، تۆمار ناکات و دووبارە پەخشی ناکاتەوە؛ هەموو کەناڵەکان ڕاستەوخۆ بەستراون بە لینکە گشتییەکانی HLS و FAST و YouTube Live و هەموو ماف و لۆگۆکان هی خاوەنەکانیانن.",
    footerAllPacksM3u: "هەموو پاکێجەکان M3U8",
    modalTitle: "زیادکردنی کەناڵ و پاکێجە خۆڕاییەکان", closeBtn: "داخستن",
    tabPacks: "پاکێجە پشتڕاستکراوەکان", tabWorldLists: "لیستەکانی جیهان", tabAddUrl: "لینکی .m3u8",
    tabImportM3u: "هاوردەکردنی M3U", tabSync: "هاوکاتکردنی دوور",
    testAndAddBtn: "تاقیکردنەوە و زیادکردن", importLiveOnlyBtn: "تاقیکردنەوە و هاوردەکردنی زیندووەکان",
    syncNowBtn: "هاوکاتکردن ئێستا", exportJsonBtn: "هەناردەکردنی JSON",
    importJsonBtn: "هاوردەکردنی JSON", deleteBtn: "سڕینەوە",
    packEmptyNote: "هیچ پاکێجێکی بەردەست نەدۆزرایەوە.", probingMsg: "تاقیکردنەوەی پەخشی ڕاستەوخۆ...",
    allChip: "هەموو", recentWatched: "دوایینەکان", lastChannel: "کەناڵی پێشوو",
    epgGuideBtn: "خشتە", epgGuideTitle: "خشتەی بەرنامەکان",
    epgTabChannel: "خشتەی ئەم کەناڵە", epgTabOnNow: "ئێستا لە پەخشدا", epgGridTab: "خشتەی کات",
    epgNoChannelGuide: "خشتەی بەرنامە بۆ ئەم کەناڵە بەردەست نییە.",
    epgViewOnNow: "بینیینی بەرنامەکانی ئێستا", epgNoOnNow: "هیچ بەرنامەیەکی چالاک نەدۆزرایەوە.",
    epgNowLabel: "ئێستا", epgWatchBtn: "سەیرکردنی کەناڵ",
    tvModeBtn: "دۆخی تیڤی", resumeWatching: "بەردەوامبوون: {name}",
    quickLaunchTitle: "پەخشی خێرا", tuningChannel: "ئامادەکردنی {name}...",
    bufferingStream: "بارکردنی پەخش...", retryBtn: "دووبارە هەوڵدان",
    tryYoutubeBtn: "یوتیوب تاقیبکەرەوە", nextChannelShort: "CH+ داهاتوو",
    reportBrokenBtn: "ڕاپۆرتی پەخشی شکاو", reportSentBtn: "ڕاپۆرت نێردرا ✓",
    showAllChannelsBtn: "پیشاندانی هەموو کەناڵەکان",
    autoPlayTvBtn: "پەخشی خۆکار لە تیڤی", pinFavoritesBtn: "دڵخوازەکان لە سەرەوە",
    signOutConfirmBtn: "دڵنیایت؟ دووبارە کلیک بکە",
    qualityBtn: "کوالێتی", qualityAuto: "خۆکار (Auto)", airplayBtn: "AirPlay",
    pipBtn: "وێنە لە وێنە", sleepBtn: "کاتژمێری خەو", sleepOff: "کوژاوە",
    sleepMinutes: "{mins} خولەک", theaterBtn: "سینەما",
    guideDrawerBtn: "کەناڵەکان", guideDrawerTitle: "لیستی کەناڵەکان",
    muteBtn: "بێدەنگ", unmuteShort: "دەنگ", infoHudBtn: "زانیاری",
    modeWatch: "سەیرکردن", modeWall: "دیواری کەناڵ", modeQuad: "٢×٢ چوار شاشە",
    settingsBtn: "ڕێکخستنەکان", settingsTitle: "ڕێکخستنەکان و ئامرازەکان",
    settingsPlayback: "پەخش و دۆخ", settingsFilters: "پاڵێوەر و کەناڵ",
    settingsExports: "هەناردەکردنی M3U / XMLTV", settingsShortcuts: "کورتکراوەکان",
    settingsSession: "دانیشتنی ئەم ئامێرە",
    settingsSessionNote: "ئەم تیڤی و ئامێرە دوای کوژاندنەوە و داگیرساندنەوەش هەر لە ژوورەوە دەمێنێتەوە تا چوونەدەرەوە بکەیت یان بیرگەی وێبگەڕ بسڕیتەوە.",
    signOutBtn: "چوونەدەرەوە",
    settingsDiagTitle: "تۆماری هەڵەکان و پشکنین", settingsDiagCount: "{count} هەڵە",
    settingsDiagEmpty: "هیچ هەڵەیەک تۆمار نەکراوە.",
    settingsDiagCopy: "کۆپیکردنی تۆمار", settingsDiagDownload: "داگرتنی JSON", settingsDiagClear: "سڕینەوە",
    settingsDiagCopied: "تۆماری هەڵەکان کۆپیکرا.", settingsDiagDownloaded: "فایلی تۆمار داگیرا.", settingsDiagCleared: "تۆمار سڕایەوە.",
    volumeLabel: "دەنگ", playBtn: "پەخش", pauseBtn: "وەستان",
    quadAudioHint: "کلیک لەسەر هەر شاشەیەک بکە بۆ دەنگ · دوو کلیک بۆ گەورەکردن",
    quadTopBtn: "باشترین ٤", quadShuffleBtn: "٤ هەڕەمەکی",
    quadSwapBtn: "گۆڕینی کەناڵ", quadExpandBtn: "کردنەوە بە تەنها", quadPickTitle: "کەناڵێک هەڵبژێرە بۆ ئەم چوارگۆشەیە",
    wallSearchPlaceholder: "گەڕان لە هەموو کەناڵەکان...", wallEmpty: "هیچ کەناڵێک نەدۆزرایەوە",
    wallSectionRecent: "دوایینەکان", wallSectionFavorites: "دڵخوازەکان",
    wallSectionKurdishNews: "هەواڵی کوردی", wallSectionKurdishGeneral: "کوردی گشتی و منداڵان و کلتوور",
    wallSectionArabicNews: "هەواڵی عەرەبی", wallSectionArabic: "عەرەبی، عێراقی و MBC",
    wallSectionNordic: "نۆردیک (فینلاند، دانیمارک، سوید، ئایسلەند)", wallSectionEu: "ئەورووپا (EU)",
    wallSectionUsa: "ئەمریکا (USA)", wallSectionBritish: "بەریتانیا (UK)",
    wallSectionIran: "ئێرانی و فارسی", wallSectionTurkish: "تورکی",
    wallSectionWorld: "هەواڵی جیهانی و دۆکیومێنتاری", wallSectionOther: "کەناڵەکانی تر",
    modalNamePlaceholder: "ناوی کەناڵ (نموونە: کوردستان ٢٤)",
    modalUrlPlaceholder: "https://example.org/live/index.m3u8",
    modalM3uUrlPlaceholder: "لینکی HTTPS M3U/M3U8 (ئارەزوومەندانە)",
    modalM3uTextPlaceholder: "#EXTM3U\n#EXTINF:-1,ناوی کەناڵ\nhttps://example.org/live.m3u8",
    modalSyncUrlPlaceholder: "https://your-site.pages.dev/data/catalog.json?token=...",
    modalUrlRejected: "لینکی بلۆککراو یان نائارام (نا-HTTPS) ڕەتکرایەوە.",
    modalStreamDead: "پەخشەکە ناچالاکە یان CORS ڕێگری لێدەکات ({status}). پاشەکەوت نەکرا.",
    modalAddedLive: "پشتڕاستکرایەوە و زیادکرا: {name}",
    modalProbeError: "هەڵەی پشکنین: {error}",
    modalM3uUrlInvalid: "لینکی M3U دەبێت HTTPS بێت و بلۆککراو نەبێت.",
    modalM3uNoEntries: "هیچ لینکی HTTPSی دروست لە M3Uدا نەدۆزرایەوە.",
    modalM3uProgress: "پشکنرا {done}/{total} · زیندوو: {live} · مردوو: {dead}",
    modalM3uImported: "{live} کەناڵی زیندوو هاوردەکرا ({dead} مردوو تێپەڕێنرا).",
    modalM3uError: "هەڵەی هاوردەکردنی M3U: {error}",
    modalExportedBackup: "پاشەکەوتی ڕێکخستنەکان بە JSON هەناردەکرا.",
    modalRestoredBackup: "{packs} پاکێج و {channels} کەناڵ گەڕێندرایەوە.",
    modalBackupFailed: "گەڕاندنەوەی پاشەکەوت سەرکەوتوو نەبوو: {error}",
    modalSyncInvalidUrl: "هاوکاتکردنی دوور پێویستی بە لینکی HTTPSی دروست هەیە.",
    modalSyncedCount: "{count} کەناڵی زیندوو هاوکاتکرا.",
    modalSyncCleared: "هاوکاتکردنی دوور سڕایەوە.",
    modalSyncFailed: "هاوکاتکردنی دوور سەرکەوتوو نەبوو: {error}",
  },
  kmr: {
    appTitle: "Dîwan — Weşana Zindî",
    appSubtitle: "Televîzyona zindî ya malbatê — Kurdî, Erebî û Cîhanî",
    searchPlaceholder: "Bigere... (Rûdaw, Al Jazeera, Al Arabiya)",
    allDialects: "Hemû Zarava", dialectCkb: "Soranî", dialectKmr: "Kurmancî",
    dialectZza: "Kirmanckî / Zazakî", dialectMulti: "Pirzarava",
    allCategories: "Hemû Kategorî", favoritesOnly: "Bijarte", browserReadyOnly: "Tenê Gerok",
    catNews: "Nûçe", catGeneral: "Giştî", catKids: "Zarok", catCulture: "Çand",
    catEntertainment: "Şahî", catMusic: "Muzîk", catSports: "Werzîş",
    catReligious: "Olî", catDocumentary: "Belgefîlm", catMovies: "Fîlm û Drama",
    catKurdish: "Kurdî", catArabic: "Erebî", catIran: "Îranî", catTurkish: "Tirkî", catNordic: "Nordîk", catEu: "Ewropa",
    catUsa: "DYA / USA", catBritish: "Brîtanya", catWorld: "Cîhanî",
    mainRegionLabel: "Pakêta Sereke (#01)", mainPackBadge: "★ Sereke", setAsMainBtn: "Bike Sereke",
    settingsHomeRegionsLabel: "Di «Hemû» de nîşan bide",
    settingsHomeRegionsHint: "Pakêtên din tenê bi parzûnê tên nîşandan",
    settingsHomeRegionsReset: "Vegere ser standardê",
    filtersBtn: "Parzûn", filtersTitle: "Parzûna Qenalan", filtersReset: "Paqij bike",
    filtersDone: "Temam", filtersAllHome: "Hemû (Sereke)", filtersAllTopics: "Hemû Mijar",
    filtersHomeTitle: "Di «Hemû» de çalak e", filtersOtherTitle: "Herêm û Pakêtên Din",
    filtersTopicsTitle: "Mijar", filtersDialectTitle: "Zarava û Weşan",
    filtersCustomizeHome: "«Hemû» biguherîne", filtersExploreWorld: "+ 249 Lîsteyên Cîhanê",
    coreKurdishPackName: "Kurdî (Bingehîn)", coreKurdishPackDesc: "Qenalên sereke yên Kurdî — her tim çalak e",
    nowPlaying: "Niha li ser weşanê", upNext: "Piştre", noEpg: "Bernameya EPG tune ye",
    liveBadge: "ZINDÎ", hlsBadge: "HLS", youtubeBadge: "YouTube", nativeOnlyBadge: "Tenê App",
    switchToYoutube: "Derbasî YouTube bibe", switchToHls: "Derbasî HLS bibe", openYoutube: "Li ser YouTube veke",
    castBtn: "Cast", fullscreenEnter: "Dîmendera Tam", fullscreenExit: "Ji Dîmendera Tam Derkeve",
    unmuteBtn: "Deng Veke", addChannelsBtn: "Qenal Zêde Bike",
    favoriteAdd: "Tevlî bijarteyan bike", favoriteRemove: "Ji bijarteyan rake",
    selectChannelPrompt: "Ji bo temaşekirina zindî qenalekê hilbijêre",
    channelListHeading: "Qenal", channelPickerLabel: "Qenalê biguherîne",
    selectChannelOption: "Qenalekê hilbijêre...", prevChannel: "Qenala berê", nextChannel: "Qenala din",
    noMatchingChannels: "Tu qenal nehat dîtin", channelsCount: "qenal",
    streamError: "Di weşanê de çewtî çêbû. Ji kerema xwe dîsa biceribîne.",
    youtubeOffline: "Weşana zindî ya YouTube niha neçalak e.",
    nativeOnlyNote: "Ev qenal tenê di Dispatcharr/Jellyfin/VLC de dixebite.",
    keyboardHint: "↑↓ hilbijêre • ←→ biguherîne • W dîwar • Q 4 dîmen • L berê • G bername",
    m3uLink: "M3U8", epgLink: "XMLTV",
    footerNote: "Ji bo temaşekirina kesane û ne-bazirganî · HLS, FAST û YouTube Live yên giştî",
    settingsDisclaimerTitle: "Daxuyaniya Ne-Bazirganî",
    settingsDisclaimerText: "Dîwan projeyeke vekirî ya belaş û ne-bazirganî ye (bê reklam û bê abonetî). Tu vîdyoyê tomar nake, mêvandarî nake an ji nû ve naweşîne; hemû qenal rasterast bi lînkên giştî yên HLS, FAST û YouTube Live ve girêdayî ne û hemû maf û logo yên xwediyên wan in.",
    footerAllPacksM3u: "Hemû Pakêt M3U8",
    modalTitle: "Qenalan & Pakêtên Belaş Zêde Bike", closeBtn: "Bigire",
    tabPacks: "Pakêtên Verastkirî", tabWorldLists: "Lîsteyên Cîhanê", tabAddUrl: "Lînka .m3u8",
    tabImportM3u: "M3U Têxe", tabSync: "Hevdemkirina Dûr",
    testAndAddBtn: "Biceribîne & Zêde Bike", importLiveOnlyBtn: "Biceribîne & Tenê Zindiyan Têxe",
    syncNowBtn: "Niha Hevdem Bike", exportJsonBtn: "JSON Derxe",
    importJsonBtn: "JSON Têxe", deleteBtn: "Jê bibe",
    packEmptyNote: "Tu pakêt nehat dîtin.", probingMsg: "Weşan tê kontrolkirin...",
    allChip: "Hemû", recentWatched: "Yên Dawî", lastChannel: "Qenala Berê",
    epgGuideBtn: "Bername", epgGuideTitle: "Rêbera Bernameyan",
    epgTabChannel: "Bernameya Qenalê", epgTabOnNow: "Niha Li Weşanê", epgGridTab: "Xişteya Demê",
    epgNoChannelGuide: "Ji bo vê qenalê rêbera bernameyan tune ye.",
    epgViewOnNow: "Bernameyên Niha Bibîne", epgNoOnNow: "Tu bernameya çalak nehat dîtin.",
    epgNowLabel: "Niha", epgWatchBtn: "Li qenalê temaşe bike",
    tvModeBtn: "Moda TV", resumeWatching: "Bidomîne: {name}",
    quickLaunchTitle: "Vekirina Bilez", tuningChannel: "{name} tê amadekirin...",
    bufferingStream: "Weşan tê barkirin...", retryBtn: "Dîsa Biceribîne",
    tryYoutubeBtn: "YouTube Biceribîne", nextChannelShort: "CH+ Pêş",
    reportBrokenBtn: "Weşana xirab ragihîne", reportSentBtn: "Hat ragihandin ✓",
    showAllChannelsBtn: "Hemû Qenalan Nîşan Bide",
    autoPlayTvBtn: "Lêdana xweber li ser TV", pinFavoritesBtn: "Bijarte li jor",
    signOutConfirmBtn: "Piştrast î? Dîsa bitikîne",
    qualityBtn: "Kalîte", qualityAuto: "Otomatîk (Auto)", airplayBtn: "AirPlay",
    pipBtn: "PiP", sleepBtn: "Demjimêra Xewê", sleepOff: "Girtî",
    sleepMinutes: "{mins} dq", theaterBtn: "Sînema",
    guideDrawerBtn: "Qenal", guideDrawerTitle: "Lîsteya Qenalan",
    muteBtn: "Bêdeng", unmuteShort: "Deng", infoHudBtn: "Agahî",
    modeWatch: "Temaşe", modeWall: "Dîwarê Qenalan", modeQuad: "2×2 Çar Dîmen",
    settingsBtn: "Mîheng", settingsTitle: "Mîheng & Amûr",
    settingsPlayback: "Weşan & Mod", settingsFilters: "Parzûn & Qenal",
    settingsExports: "Derketina M3U / XMLTV", settingsShortcuts: "Kurterê",
    settingsSession: "Rûniştina Amûrê",
    settingsSessionNote: "Ev TV û amûr piştî rawestandin û ji nû ve vekirinê jî têketî dimîne heta ku tu derkevî an çerezan paqij bikî.",
    signOutBtn: "Derkeve",
    settingsDiagTitle: "Tomara Çewtiyan", settingsDiagCount: "{count} çewtî",
    settingsDiagEmpty: "Tu çewtî nehatiye tomarkirin.",
    settingsDiagCopy: "Tomarê Kopî Bike", settingsDiagDownload: "JSON Daxe", settingsDiagClear: "Paqij Bike",
    settingsDiagCopied: "Tomara çewtiyan hat kopîkirin.", settingsDiagDownloaded: "Pelê tomarê hat daxistin.", settingsDiagCleared: "Tomar hat paqijkirin.",
    volumeLabel: "Deng", playBtn: "Lêde", pauseBtn: "Rawestîne",
    quadAudioHint: "Ji bo dengî li dîmenekê bitikîne · Du caran ji bo tam-dîmen",
    quadTopBtn: "4 Yên Herî Zêde", quadShuffleBtn: "4 Tevlihev",
    quadSwapBtn: "Qenalê biguherîne", quadExpandBtn: "Bi tenê veke", quadPickTitle: "Qenalekê ji bo vê çargoşeyê hilbijêre",
    wallSearchPlaceholder: "Li hemû qenalan bigere...", wallEmpty: "Tu qenal nehat dîtin",
    wallSectionRecent: "Yên Dawî", wallSectionFavorites: "Bijarte",
    wallSectionKurdishNews: "Nûçeyên Kurdî", wallSectionKurdishGeneral: "Kurdî Giştî, Zarok & Çand",
    wallSectionArabicNews: "Nûçeyên Erebî", wallSectionArabic: "Erebî, Iraqî & MBC",
    wallSectionNordic: "Nordîk (FI, DK, SE, IS, NO)", wallSectionEu: "Ewropa (EU)",
    wallSectionUsa: "DYA / USA", wallSectionBritish: "Brîtanya / UK",
    wallSectionIran: "Îranî û Farisî", wallSectionTurkish: "Tirkî",
    wallSectionWorld: "Nûçeyên Cîhanî & Belgefîlm", wallSectionOther: "Qenalên Din",
    modalNamePlaceholder: "Navê qenalê (mînak: Rûdaw TV)",
    modalUrlPlaceholder: "https://example.org/live/index.m3u8",
    modalM3uUrlPlaceholder: "Lînka HTTPS M3U/M3U8 (bijarte)",
    modalM3uTextPlaceholder: "#EXTM3U\n#EXTINF:-1,Navê Qenalê\nhttps://example.org/live.m3u8",
    modalSyncUrlPlaceholder: "https://your-site.pages.dev/data/catalog.json?token=...",
    modalUrlRejected: "Lînka blokkirî an ne-HTTPS hat redkirin.",
    modalStreamDead: "Weşan mirî ye an CORS asteng dike ({status}). Nehat tomarkirin.",
    modalAddedLive: "ZINDÎ hat verastkirin û zêdekirin: {name}",
    modalProbeError: "Çewtiya kontrolê: {error}",
    modalM3uUrlInvalid: "Lînka M3U divê HTTPS be û ne blokkirî be.",
    modalM3uNoEntries: "Di M3U de tu lînka HTTPS ya derbasdar nehat dîtin.",
    modalM3uProgress: "Hat kontrolkirin {done}/{total} · ZINDÎ: {live} · MIRÎ: {dead}",
    modalM3uImported: "{live} qenalên ZINDÎ hatin têxistin ({dead} mirî hatin derbaskirin).",
    modalM3uError: "Çewtiya têxistina M3U: {error}",
    modalExportedBackup: "Paşvegera mîhengan wekî JSON hat derxistin.",
    modalRestoredBackup: "{packs} pakêt û {channels} qenal hatin vegerandin.",
    modalBackupFailed: "Vegerandina paşvegerê têk çû: {error}",
    modalSyncInvalidUrl: "Hevdemkirina dûr pêdivî bi lînkeke HTTPS ya derbasdar heye.",
    modalSyncedCount: "{count} qenalên zindî hatin hevdemkirin.",
    modalSyncCleared: "Hevdemkirina dûr hat paqijkirin.",
    modalSyncFailed: "Hevdemkirina dûr têk çû: {error}",
  },
  en: {
    appTitle: "Diwan — Live TV",
    appSubtitle: "Private family live television — Kurdish, Arabic & World",
    searchPlaceholder: "Search... (Rudaw, Al Jazeera, Al Arabiya)",
    allDialects: "All Dialects", dialectCkb: "Sorani", dialectKmr: "Kurmanji",
    dialectZza: "Kirmanckî / Zazakî", dialectMulti: "Multi-dialect",
    allCategories: "All Categories", favoritesOnly: "Favorites", browserReadyOnly: "Web Playable",
    catNews: "News", catGeneral: "General", catKids: "Kids", catCulture: "Culture",
    catEntertainment: "Entertainment", catMusic: "Music", catSports: "Sports",
    catReligious: "Religious", catDocumentary: "Documentary", catMovies: "Movies & Drama",
    catKurdish: "Kurdish", catArabic: "Arabic", catIran: "Iranian", catTurkish: "Turkish", catNordic: "Nordic", catEu: "Europe (EU)",
    catUsa: "USA", catBritish: "British (UK)", catWorld: "World",
    mainRegionLabel: "Main Pack (#01)", mainPackBadge: "★ Main", setAsMainBtn: "Set as Main",
    settingsHomeRegionsLabel: "Show in \"All\" View",
    settingsHomeRegionsHint: "Other packs stay out of \"All\" and open via Filters",
    settingsHomeRegionsReset: "Reset Default",
    filtersBtn: "Filters", filtersTitle: "Filter Channels", filtersReset: "Reset",
    filtersDone: "Done", filtersAllHome: "All Home", filtersAllTopics: "All Topics",
    filtersHomeTitle: "Included in \"All\"", filtersOtherTitle: "Other Regions & World Lists",
    filtersTopicsTitle: "Topics", filtersDialectTitle: "Dialect & Stream",
    filtersCustomizeHome: "Customize \"All\"", filtersExploreWorld: "+ 249 World Lists",
    coreKurdishPackName: "Kurdish (Core)", coreKurdishPackDesc: "Core Kurdish live channels — always enabled",
    nowPlaying: "Now Playing", upNext: "Up Next", noEpg: "Program guide unavailable",
    liveBadge: "LIVE", hlsBadge: "HLS", youtubeBadge: "YouTube", nativeOnlyBadge: "App Only",
    switchToYoutube: "Switch to YouTube", switchToHls: "Switch to HLS", openYoutube: "Open on YouTube",
    castBtn: "Cast", fullscreenEnter: "Fullscreen", fullscreenExit: "Exit Fullscreen",
    unmuteBtn: "Unmute", addChannelsBtn: "Add Channels",
    favoriteAdd: "Add to favorites", favoriteRemove: "Remove from favorites",
    selectChannelPrompt: "Choose a channel to start watching live",
    channelListHeading: "Channels", channelPickerLabel: "Switch channel",
    selectChannelOption: "Select a channel...", prevChannel: "Previous channel", nextChannel: "Next channel",
    noMatchingChannels: "No matching channels", channelsCount: "channels",
    streamError: "Stream playback failed. Please try another channel or backup.",
    youtubeOffline: "YouTube Live stream is currently offline.",
    nativeOnlyNote: "This stream requires Dispatcharr, Jellyfin, or VLC (HTTP/expired TLS).",
    keyboardHint: "↑↓ browse • ←→ zap • W wall • Q 2×2 • L last • G guide • 1–9 tune",
    m3uLink: "M3U8", epgLink: "XMLTV",
    footerNote: "Non-commercial personal viewing · Direct public HLS, FAST & YouTube Live links",
    settingsDisclaimerTitle: "Non-Commercial Disclaimer",
    settingsDisclaimerText: "Diwan is a free, ad-free, non-commercial open-source viewer for personal use. It does not host, store, transcode, or restream any video; channels connect directly to publicly accessible HLS, syndicated FAST, and YouTube Live streams aggregated from public sources. All trademarks, logos, and broadcasts belong to their respective owners.",
    footerAllPacksM3u: "All Packs M3U8",
    modalTitle: "Add Channels & Free Starter Packs", closeBtn: "Close",
    tabPacks: "Verified Starter Packs", tabWorldLists: "World Lists (249)", tabAddUrl: "Add .m3u8 URL",
    tabImportM3u: "Import M3U / M3U8", tabSync: "Remote Auto-Sync",
    testAndAddBtn: "Test & Add Live URL", importLiveOnlyBtn: "Probe & Import Live Only",
    syncNowBtn: "Sync Now", exportJsonBtn: "Export JSON",
    importJsonBtn: "Import JSON", deleteBtn: "Remove",
    packEmptyNote: "No starter packs available.", probingMsg: "Probing live stream...",
    allChip: "All", recentWatched: "Recent", lastChannel: "Last channel",
    epgGuideBtn: "Guide", epgGuideTitle: "Program Guide",
    epgTabChannel: "Channel Schedule", epgTabOnNow: "On Now", epgGridTab: "Time Grid",
    epgNoChannelGuide: "No schedule available for this channel.",
    epgViewOnNow: "Browse On Now", epgNoOnNow: "No active schedule entries right now.",
    epgNowLabel: "Now", epgWatchBtn: "Watch Channel",
    tvModeBtn: "TV Mode", resumeWatching: "Resume {name}",
    quickLaunchTitle: "Quick Launch", tuningChannel: "Tuning {name}...",
    bufferingStream: "Buffering stream...", retryBtn: "Retry",
    tryYoutubeBtn: "Try YouTube", nextChannelShort: "CH+ Next",
    reportBrokenBtn: "Report Broken", reportSentBtn: "Reported ✓",
    showAllChannelsBtn: "Show All Channels",
    autoPlayTvBtn: "Auto-play on TV", pinFavoritesBtn: "Pin Favorites Top",
    signOutConfirmBtn: "Tap again to sign out",
    qualityBtn: "Quality", qualityAuto: "Auto", airplayBtn: "AirPlay",
    pipBtn: "PiP", sleepBtn: "Sleep", sleepOff: "Off",
    sleepMinutes: "{mins}m", theaterBtn: "Theater",
    guideDrawerBtn: "Guide", guideDrawerTitle: "Channel Guide",
    muteBtn: "Mute", unmuteShort: "Unmute", infoHudBtn: "Info",
    modeWatch: "Watch", modeWall: "Browse Wall", modeQuad: "2×2 Multi-View",
    settingsBtn: "Settings", settingsTitle: "Settings & Tools",
    settingsPlayback: "Playback & Modes", settingsFilters: "Filters & Channels",
    settingsExports: "M3U / XMLTV Exports", settingsShortcuts: "Shortcuts",
    settingsSession: "Device Session",
    settingsSessionNote: "This TV stays signed in across stops and restarts until you sign out or clear browser memory.",
    signOutBtn: "Sign Out",
    settingsDiagTitle: "Diagnostics & Error Log", settingsDiagCount: "{count} logged",
    settingsDiagEmpty: "No playback or runtime errors recorded.",
    settingsDiagCopy: "Copy Log", settingsDiagDownload: "Download JSON", settingsDiagClear: "Clear",
    settingsDiagCopied: "Diagnostics report copied.", settingsDiagDownloaded: "Diagnostics JSON downloaded.", settingsDiagCleared: "Error log cleared.",
    volumeLabel: "Volume", playBtn: "Play", pauseBtn: "Pause",
    quadAudioHint: "Click any tile for audio · Double-click to expand solo",
    quadTopBtn: "Top 4", quadShuffleBtn: "Shuffle 4",
    quadSwapBtn: "Swap channel", quadExpandBtn: "Expand solo", quadPickTitle: "Pick a channel for this slot",
    wallSearchPlaceholder: "Search all channels...", wallEmpty: "No matching channels",
    wallSectionRecent: "Recently Watched", wallSectionFavorites: "Favorites",
    wallSectionKurdishNews: "Kurdish News", wallSectionKurdishGeneral: "Kurdish General, Kids & Culture",
    wallSectionArabicNews: "Arabic News", wallSectionArabic: "Arabic, Iraqi & MBC",
    wallSectionNordic: "Nordic (FI, DK, SE, IS, NO)", wallSectionEu: "European / EU",
    wallSectionUsa: "USA", wallSectionBritish: "British / UK",
    wallSectionIran: "Iranian / Persian", wallSectionTurkish: "Turkish",
    wallSectionWorld: "World News & Docs", wallSectionOther: "More Channels",
    modalNamePlaceholder: "Channel name (e.g. Kurdistan 24)",
    modalUrlPlaceholder: "https://example.org/live/index.m3u8",
    modalM3uUrlPlaceholder: "Optional HTTPS M3U/M3U8 playlist URL",
    modalM3uTextPlaceholder: "#EXTM3U\n#EXTINF:-1,Channel Name\nhttps://example.org/live.m3u8",
    modalSyncUrlPlaceholder: "https://your-site.pages.dev/data/catalog.json?token=...",
    modalUrlRejected: "Blocked or non-HTTPS URL rejected.",
    modalStreamDead: "Stream dead or CORS-blocked ({status}). Not saved.",
    modalAddedLive: "Verified LIVE and added: {name}",
    modalProbeError: "Probe error: {error}",
    modalM3uUrlInvalid: "M3U URL must be HTTPS and not blocklisted.",
    modalM3uNoEntries: "No valid HTTPS entries found in M3U.",
    modalM3uProgress: "Probed {done}/{total} · LIVE: {live} · DEAD: {dead}",
    modalM3uImported: "Imported {live} LIVE channels ({dead} dead skipped).",
    modalM3uError: "M3U import error: {error}",
    modalExportedBackup: "Exported settings backup JSON.",
    modalRestoredBackup: "Restored {packs} packs and {channels} channels.",
    modalBackupFailed: "Backup restore failed: {error}",
    modalSyncInvalidUrl: "Remote Auto-Sync requires a valid HTTPS URL.",
    modalSyncedCount: "Synced {count} live channels from remote URL.",
    modalSyncCleared: "Remote Auto-Sync cleared.",
    modalSyncFailed: "Remote sync failed: {error}",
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
  kurdish: "catKurdish",
  arabic: "catArabic",
  iran: "catIran",
  turkish: "catTurkish",
  nordic: "catNordic",
  eu: "catEu",
  usa: "catUsa",
  british: "catBritish",
  world: "catWorld",
};

/**
 * Translate a UI key for the active language.
 */
export function t(lang, key) {
  const table = MESSAGES[lang] || MESSAGES.ckb;
  return table[key] || MESSAGES.en[key] || key;
}

/**
 * Translate a parameterized message template (`{token}`) safely without replaceAll().
 */
export function tFormat(lang, key, vars = {}) {
  const raw = t(lang, key);
  return raw.replace(/\{(\w+)\}/g, (_match, name) => (
    vars[name] !== undefined && vars[name] !== null ? String(vars[name]) : ""
  ));
}

/**
 * Return localized category label.
 */
export function categoryLabel(lang, category) {
  const key = String(category || "").toLowerCase();
  const mapped = CATEGORY_KEY_MAP[key];
  if (mapped) {
    return t(lang, mapped);
  }
  return getRegionLabel(key, lang) || String(category || "");
}

/**
 * Return localized channel display name matching active UI script.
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
 */
export function channelSecondaryName(channel, lang) {
  if (lang === "ckb") {
    return channel.name_kmr || channel.name_en || "";
  }
  return channel.name_ckb || "";
}

export function syncFavToggleChrome(btn, active, lang) {
  if (!btn) { return; }
  btn.classList?.toggle?.("active", Boolean(active));
  btn.setAttribute?.("aria-pressed", String(Boolean(active)));
  ktvIconSetButton(btn, active ? "starFilled" : "star", "", {
    iconOnly: true, title: t(lang, "favoritesOnly"), ariaLabel: t(lang, "favoritesOnly"),
  });
}

function syncSettingsChrome(dom, code) {
  const textMap = [
    [dom.settingsTitle, "settingsTitle"], [dom.settingsPlaybackTitle, "settingsPlayback"],
    [dom.settingsFiltersTitle, "settingsFilters"], [dom.settingsMainRegionLabel, "mainRegionLabel"],
    [dom.settingsHomeRegionsLabel, "settingsHomeRegionsLabel"],
    [dom.settingsExportsTitle, "settingsExports"],
    [dom.settingsShortcutsTitle, "settingsShortcuts"], [dom.settingsSessionTitle, "settingsSession"],
    [dom.settingsSessionNote, "settingsSessionNote"], [dom.settingsDiagTitle, "settingsDiagTitle"],
    [dom.settingsDisclaimerTitle, "settingsDisclaimerTitle"], [dom.settingsDisclaimerText, "settingsDisclaimerText"],
    [dom.diagCopyBtn, "settingsDiagCopy"], [dom.diagDownloadBtn, "settingsDiagDownload"],
    [dom.diagClearBtn, "settingsDiagClear"],
    [dom.autoPlayTvBtn, "autoPlayTvBtn"], [dom.pinFavoritesBtn, "pinFavoritesBtn"],
  ];
  for (const [el, key] of textMap) {
    if (el) { el.textContent = t(code, key); }
  }
  ktvIconSetButton(dom.signOutBtn, "logout", t(code, "signOutBtn"), { title: t(code, "signOutBtn") });
}

function syncCinemaV2Chrome(dom, code) {
  const searchIco = createIconSvg("search", "ktv-ico search-ico");
  if (dom.searchIconSlot && searchIco && typeof dom.searchIconSlot.replaceChildren === "function") {
    dom.searchIconSlot.replaceChildren(searchIco);
  }
  ktvIconSetButton(dom.modeWatchBtn, "tv", t(code, "modeWatch"));
  ktvIconSetButton(dom.modeWallBtn, "wall", t(code, "modeWall"));
  ktvIconSetButton(dom.modeQuadBtn, "quad", t(code, "modeQuad"));
  ktvIconSetButton(dom.settingsBtn, "settings", "", { iconOnly: true, title: t(code, "settingsBtn"), ariaLabel: t(code, "settingsBtn") });
  ktvIconSetButton(dom.settingsCloseBtn, "close", "", { iconOnly: true, title: t(code, "closeBtn"), ariaLabel: t(code, "closeBtn") });
  ktvIconSetButton(dom.wallShortcutBtn, "wall", "", { iconOnly: true, title: t(code, "modeWall"), ariaLabel: t(code, "modeWall") });
  syncSettingsChrome(dom, code);
}

function syncOptionalChromeButtons(dom, code) {
  ktvIconSetButton(dom.tvModeBtn, "tv", t(code, "tvModeBtn"));
  ktvIconSetButton(dom.epgGuideBtn, "guide", t(code, "epgGuideBtn"), { title: t(code, "epgGuideTitle") });
  ktvIconSetButton(dom.airplayBtn, "airplay", t(code, "airplayBtn"));
  ktvIconSetButton(dom.pipBtn, "pip", t(code, "pipBtn"));
  ktvIconSetButton(dom.theaterBtn, "theater", t(code, "theaterBtn"), { title: t(code, "theaterBtn") });
  if (dom.footerNote) { dom.footerNote.textContent = t(code, "footerNote"); }
  if (dom.footerAllM3u) { dom.footerAllM3u.textContent = t(code, "footerAllPacksM3u"); }
  if (dom.footerM3u) { dom.footerM3u.textContent = t(code, "m3uLink"); }
  if (dom.footerEpg) { dom.footerEpg.textContent = t(code, "epgLink"); }
  syncCinemaV2Chrome(dom, code);
}

function syncFullscreenChromeButton(btn, code) {
  if (!btn) {
    return;
  }
  const isFs = Boolean(
    document.fullscreenElement ||
    document.webkitFullscreenElement ||
    document.body?.classList?.contains("tv-fullscreen")
  );
  const fsLabel = t(code, isFs ? "fullscreenExit" : "fullscreenEnter");
  ktvIconSetButton(btn, isFs ? "exitFullscreen" : "fullscreen", fsLabel, { title: fsLabel, ariaLabel: fsLabel });
  btn.setAttribute("aria-pressed", String(isFs));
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
  ktvIconSetButton(dom.addChannelsBtn, "plus", t(cfg.code, "addChannelsBtn"));
  ktvIconSetButton(dom.unmuteBtn, "volumeOn", t(cfg.code, "unmuteBtn"));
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
  const favActive = Boolean(dom.favToggle?.classList?.contains?.("active"));
  ktvIconSetButton(dom.favToggle, favActive ? "starFilled" : "star", "", {
    iconOnly: true, title: t(cfg.code, "favoritesOnly"), ariaLabel: t(cfg.code, "favoritesOnly"),
  });
  dom.webOnlyToggle.textContent = t(cfg.code, "browserReadyOnly");
  dom.keyboardHint.textContent = t(cfg.code, "keyboardHint");
  ktvIconSetButton(dom.castBtn, "cast", t(cfg.code, "castBtn"));
  syncFullscreenChromeButton(dom.fullscreenBtn, cfg.code);
  syncOptionalChromeButtons(dom, cfg.code);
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
