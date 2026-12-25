import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  SUPPORTED_LANGS,
  t,
  categoryLabel,
  channelDisplayName,
  channelSecondaryName,
} from "../web/i18n.js";

describe("Dual-script Kurdish i18n helpers", () => {
  it("defines RTL for Sorani (ckb) and LTR for Kurmanji (kmr) and English (en)", () => {
    assert.equal(SUPPORTED_LANGS.ckb.dir, "rtl");
    assert.equal(SUPPORTED_LANGS.kmr.dir, "ltr");
    assert.equal(SUPPORTED_LANGS.en.dir, "ltr");
  });

  it("localizes categories and falls back cleanly for unknown keys", () => {
    assert.equal(categoryLabel("ckb", "news"), "هەواڵ");
    assert.equal(categoryLabel("kmr", "news"), "Nûçe");
    assert.equal(categoryLabel("en", "kids"), "Kids");
    assert.equal(t("en", "unknownKeyFallback"), "unknownKeyFallback");
  });

  it("selects matching primary and secondary script channel names", () => {
    const ch = { id: "RudawTV.iq", name_ckb: "ڕووداو", name_kmr: "Rûdaw TV", name_en: "Rudaw TV" };
    assert.equal(channelDisplayName(ch, "ckb"), "ڕووداو");
    assert.equal(channelSecondaryName(ch, "ckb"), "Rûdaw TV");
    assert.equal(channelDisplayName(ch, "kmr"), "Rûdaw TV");
    assert.equal(channelSecondaryName(ch, "kmr"), "ڕووداو");
    assert.equal(channelDisplayName(ch, "en"), "Rudaw TV");
  });

  it("localizes dialectZza, starter-pack categories, Unmute, and Add Channels labels", () => {
    assert.ok(t("ckb", "dialectZza").includes("زازاکی"));
    assert.equal(t("kmr", "dialectZza"), "Kirmanckî / Zazakî");
    assert.equal(categoryLabel("ckb", "documentary"), "دۆکیومێنتاری");
    assert.equal(categoryLabel("kmr", "movies"), "Fîlm û Drama");
    assert.equal(categoryLabel("en", "arabic"), "Arabic");
    assert.equal(categoryLabel("en", "turkish"), "Turkish");
    assert.equal(categoryLabel("en", "world"), "World");
    assert.ok(t("ckb", "unmuteBtn").includes("دەنگ"));
    assert.ok(t("en", "addChannelsBtn").includes("Add Channels"));
    assert.equal(t("ckb", "channelListHeading"), "کەناڵەکان");
    assert.equal(t("kmr", "channelListHeading"), "Qenal");
    assert.equal(t("en", "channelListHeading"), "Channels");
    assert.ok(t("ckb", "prevChannel").length > 0);
    assert.ok(t("kmr", "nextChannel").length > 0);
    assert.ok(t("en", "selectChannelOption").includes("Select"));
    assert.ok(t("ckb", "fullscreenEnter").includes("شاشە"));
    assert.ok(t("ckb", "fullscreenExit").includes("شاشە"));
    assert.ok(t("kmr", "fullscreenEnter").includes("Dîmendera"));
    assert.ok(t("kmr", "fullscreenExit").includes("Dîmendera"));
    assert.ok(t("en", "fullscreenEnter").includes("Fullscreen"));
    assert.ok(t("en", "fullscreenExit").includes("Exit"));
    assert.ok(t("ckb", "signOutBtn").length > 0);
    assert.equal(t("kmr", "signOutBtn"), "Derkeve");
    assert.equal(t("en", "signOutBtn"), "Sign Out");
    assert.ok(t("en", "settingsSessionNote").includes("restarts"));
  });
});
