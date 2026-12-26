import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  normalizeSoraniDisplay,
  normalizeForSearch,
  toCompactSearchKey,
  matchesChannelQuery,
  resolveCountrySearchName,
} from "../web/normalize.js";

describe("Dual-script Kurdish Sorani / Kurmanji normalization (24 cases)", () => {
  it("01. display cleanup preserves hamza-on-yeh ئ (U+0626)", () => {
    assert.equal(normalizeSoraniDisplay("ئاڤا میدیا"), "ئاڤا میدیا");
    assert.equal(normalizeSoraniDisplay("ئێن ئاڕ تی"), "ئێن ئاڕ تی");
  });

  it("02. display cleanup converts Arabic ك -> ک and ي/ى -> ی", () => {
    assert.equal(normalizeSoraniDisplay("كوردسات ي ى"), "کوردسات ی ی");
  });

  it("03. display cleanup converts ه + ZWNJ to Kurdish ae ە (U+06D5)", () => {
    assert.equal(normalizeSoraniDisplay("که\u200Cناڵی پە\u200Cیام"), "کەناڵی پە\u200Cیام");
    assert.equal(normalizeSoraniDisplay("سه\u200Cرچه\u200Cم"), "سەرچەم");
  });

  it("04. display cleanup does not destructively flatten ە or ھ into ه", () => {
    assert.equal(normalizeSoraniDisplay("ڕۆناھی"), "ڕۆناھی");
    assert.equal(normalizeSoraniDisplay("سەرچەم تیڤی"), "سەرچەم تیڤی");
  });

  it("05. search normalization protects ئ (U+0626) from NFD decomposition", () => {
    const norm = normalizeForSearch("ئاڤا میدیا");
    assert.ok(norm.includes("\u0626"), `Expected ئ (U+0626) to remain intact, got: ${norm}`);
    assert.equal(norm, "ئاڤا میدیا");
  });

  it("06. search normalization unifies ھ (U+06BE), ه (U+0647), and ە (U+06D5) -> ه", () => {
    assert.equal(normalizeForSearch("ڕۆناھی"), normalizeForSearch("ڕۆناهی"));
    assert.equal(normalizeForSearch("ڕۆناەى"), normalizeForSearch("ڕۆناهی"));
  });

  it("07. search normalization matches missing-ZWNJ mobile Sorani typing (سهرچهم <-> سەرچەم)", () => {
    assert.equal(normalizeForSearch("سهرچهم"), normalizeForSearch("سەرچەم"));
    assert.ok(normalizeForSearch("سەرچەم تیڤی").includes(normalizeForSearch("سهرچهم")));
  });

  it("08. search normalization matches کهناڵ ٨ against کەناڵ ٨", () => {
    assert.equal(normalizeForSearch("کهناڵ ٨"), "کهناڵ 8");
    assert.equal(normalizeForSearch("کەناڵ ٨"), "کهناڵ 8");
  });

  it("09. search normalization folds Arabic ك -> ک and ي/ى/ۍ/ې -> ی", () => {
    assert.equal(normalizeForSearch("كوردستان ي ى"), "کوردستان ی ی");
  });

  it("10. search normalization strips ZWNJ, ZWJ, tatweel, and Arabic tashkeel", () => {
    assert.equal(normalizeForSearch("كُورْدِسْتَان\u0640\u200C"), "کوردستان");
  });

  it("11. search normalization maps Eastern Arabic digits ٠-٩ -> ASCII 0-9", () => {
    assert.equal(normalizeForSearch("کوردستان ٢٤"), "کوردستان 24");
    assert.equal(normalizeForSearch("٠١٢٣٤٥٦٧٨٩"), "0123456789");
  });

  it("12. search normalization maps Persian digits ۰-۹ -> ASCII 0-9", () => {
    assert.equal(normalizeForSearch("کوردستان ۲۴"), "کوردستان 24");
    assert.equal(normalizeForSearch("۰۱۲۳۴۵۶۷۸۹"), "0123456789");
  });

  it("13. search normalization folds Turkish dotted capital İ before lowercase without combining dot", () => {
    const folded = normalizeForSearch("İlke TV");
    assert.equal(folded, "ilke tv");
    assert.equal(normalizeForSearch("İLKE TV"), "ilke tv");
    assert.ok(!folded.includes("\u0307"));
  });

  it("14. search normalization folds Turkish dotless ı and capital I before lowercase", () => {
    assert.equal(normalizeForSearch("Dıyarbakır"), "diyarbakir");
    assert.equal(normalizeForSearch("ISTANBUL"), "istanbul");
  });

  it("15. search normalization strips Kurmanji circumflexes ê î û", () => {
    assert.equal(normalizeForSearch("Rûdaw"), "rudaw");
    assert.equal(normalizeForSearch("Stêrk TV"), "sterk tv");
    assert.equal(normalizeForSearch("TRT Kurdî"), "trt kurdi");
    assert.equal(normalizeForSearch("Ronahî TV"), "ronahi tv");
    assert.equal(normalizeForSearch("Med Muzîk"), "med muzik");
  });

  it("16. search normalization strips cedillas and Romanian comma-below ç ş ș", () => {
    assert.equal(normalizeForSearch("Çira TV"), "cira tv");
    assert.equal(normalizeForSearch("Şoreş"), "sores");
    assert.equal(normalizeForSearch("Șoreș"), "sores");
  });

  it("17. search normalization strips Turkish and European diacritics ğ ö ü ë", () => {
    assert.equal(normalizeForSearch("Ağrı Göl Kürt Noël"), "agri gol kurt noel");
  });

  it("18. search normalization strips Kurmanji Hawar Extended Latin ḧ ẍ", () => {
    assert.equal(normalizeForSearch("Ḧesen Ẍerîb"), "hesen xerib");
  });

  it("19. mixed Sorani + Latin + Eastern digits normalizes Latin & digits while protecting ئ and ڕ", () => {
    const out = normalizeForSearch("ڕووداو ئاڤا Rûdaw ٢٤");
    assert.equal(out, "ڕووداو ئاڤا rudaw 24");
    assert.ok(out.includes("ئ"));
    assert.ok(out.includes("ڕ"));
  });

  it("20. compact space-collapsed key matches کەناڵ ٨ <-> کەناڵ٨ <-> کهناڵ8", () => {
    assert.equal(toCompactSearchKey("کەناڵ ٨"), "کهناڵ8");
    assert.equal(toCompactSearchKey("کەناڵ٨"), "کهناڵ8");
    assert.equal(toCompactSearchKey("کهناڵ8"), "کهناڵ8");
  });

  it("21. compact space-collapsed key matches Kurdistan 24 <-> kurdistan24 and 4 Kurd <-> 4Kurd", () => {
    assert.equal(toCompactSearchKey("Kurdistan 24"), "kurdistan24");
    assert.equal(toCompactSearchKey("4 Kurd"), toCompactSearchKey("4Kurd"));
  });

  it("22. punctuation and extra whitespace collapse cleanly", () => {
    assert.equal(normalizeForSearch("  Zarok TV (Kurmancî)  "), "zarok tv kurmanci");
    assert.equal(normalizeForSearch("Mix-kurdy"), "mix kurdy");
  });

  it("23. empty, whitespace-only, null, and undefined inputs safely return empty string", () => {
    assert.equal(normalizeSoraniDisplay(""), "");
    assert.equal(normalizeSoraniDisplay(null), "");
    assert.equal(normalizeForSearch("   "), "");
    assert.equal(normalizeForSearch(undefined), "");
    assert.equal(toCompactSearchKey(null), "");
  });

  it("24. matchesChannelQuery matches across Sorani, Kurmanji, English, and YouTube handles", () => {
    const ch8 = {
      id: "Channel8.iq",
      name_ckb: "کەناڵ ٨",
      name_kmr: "Channel 8",
      name_en: "Channel 8",
      youtube: { handle: "@channel8corp" },
    };
    const sterk = {
      id: "SterkTV.be",
      name_ckb: "ستێرک تیڤی",
      name_kmr: "Stêrk TV",
      name_en: "Sterk TV",
    };
    const ilke = {
      id: "IlkeTV.tr",
      name_ckb: "ئیلکە تیڤی",
      name_kmr: "İlke TV",
      name_en: "Ilke TV",
    };

    assert.equal(matchesChannelQuery(ch8, "کهناڵ٨"), true);
    assert.equal(matchesChannelQuery(ch8, "channel8"), true);
    assert.equal(matchesChannelQuery(ch8, "channel8corp"), true);
    assert.equal(matchesChannelQuery(sterk, "Sterk"), true);
    assert.equal(matchesChannelQuery(ilke, "ilke"), true);
    assert.equal(matchesChannelQuery(sterk, "Rudaw"), false);
  });
});

describe("Dual-script normalization regressions (decomposed NFD Latin & Arabic punctuation)", () => {
  it("normalizes decomposed NFD Latin runs (macOS/iOS copy-paste) while preserving ئ", () => {
    assert.equal(normalizeForSearch("Ru\u0302daw"), "rudaw");
    assert.equal(normalizeForSearch("I\u0307lke TV"), "ilke tv");
    assert.equal(normalizeForSearch("S\u0327ores\u0327"), "sores");
    assert.equal(normalizeForSearch("ئاڤا Ru\u0302daw"), "ئاڤا rudaw");
  });

  it("strips Arabic/Kurdish punctuation marks cleanly in search", () => {
    assert.equal(normalizeForSearch("کوردستان، ٢٤؟ «ڕووداو»"), "کوردستان 24 ڕووداو");
  });

  it("matches Arabic channel search aliases across Latin transliterations and Arabic script", () => {
    const alArabiya = {
      id: "AlArabiya.ae",
      name_ckb: "ئەلعەرەبییە",
      name_kmr: "Al Arabiya",
      name_en: "Al Arabiya",
      aliases: ["Al-Arabiya", "Alarabiya", "Al-Arabia", "العربية"],
    };
    const alHadath = {
      id: "AlHadath.sa",
      name_ckb: "ئەلحەدەس",
      name_kmr: "Al Hadath",
      name_en: "Al Hadath",
      aliases: ["Hadath", "Hadass", "الحدث"],
    };
    assert.equal(matchesChannelQuery(alArabiya, "al-arabia"), true);
    assert.equal(matchesChannelQuery(alArabiya, "Alarabiya"), true);
    assert.equal(matchesChannelQuery(alArabiya, "العربية"), true);
    assert.equal(matchesChannelQuery(alArabiya, "العربيه"), true);
    assert.equal(matchesChannelQuery(alHadath, "hadass"), true);
    assert.equal(matchesChannelQuery(alHadath, "الحدث"), true);
    assert.equal(matchesChannelQuery(alHadath, "al-arabia"), false);

    // Regional search indexing ensures Arabic news & MBC channels match 'arabic', 'عەرەبی', 'عربي'
    const arabicNewsCh = { ...alHadath, category: "news", pack_id: "arabic_mbc_iraq" };
    assert.equal(matchesChannelQuery(arabicNewsCh, "arabic"), true);
    assert.equal(matchesChannelQuery(arabicNewsCh, "عەرەبی"), true);
    assert.equal(matchesChannelQuery(arabicNewsCh, "عربي"), true);
  });

  it("resolves ISO-2 country codes to full country names in sidebar/wall channel search", () => {
    assert.equal(resolveCountrySearchName("EE"), "Estonia");
    assert.equal(resolveCountrySearchName("pk"), "Pakistan");
    assert.equal(resolveCountrySearchName("FI"), "Finland");
    assert.equal(resolveCountrySearchName("invalid"), "");

    const estonianCh = { id: "ETV.ee", name_en: "ETV", country: "EE", category: "general" };
    const pakistaniCh = { id: "GeoNews.pk", name_en: "Geo News", country: "PK", category: "news" };
    assert.equal(matchesChannelQuery(estonianCh, "Estonia"), true);
    assert.equal(matchesChannelQuery(pakistaniCh, "Pakistan"), true);
    assert.equal(matchesChannelQuery(estonianCh, "Pakistan"), false);
  });
});
