/**
 * Safe localStorage preference store for language, favorites, MRU recent
 * channels, last/previous channel recall, 10-foot TV Mode, and Theater Mode.
 * Unique top-level prefix (`userPrefs*`) for single-IIFE Tizen 5.0 bundling.
 */

import { SUPPORTED_LANGS } from "./i18n.js";

export const USER_PREF_KEYS = {
  lang: "kurdish_tv_lang",
  favorites: "kurdish_tv_favorites",
  lastChannel: "kurdish_tv_last_channel",
  previousChannel: "kurdish_tv_prev_channel",
  recent: "kurdish_tv_recent_channels",
  tvMode: "kurdish_tv_mode",
  theaterMode: "kurdish_tv_theater_mode",
};

const USER_PREFS_MAX_RECENT = 6;

export function userPrefsRead(key) {
  try {
    return typeof localStorage !== "undefined" ? localStorage.getItem(key) : null;
  } catch {
    return null;
  }
}

export function userPrefsWrite(key, value) {
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(key, String(value));
    }
  } catch {
    // Ignore restricted WebView / Private Mode storage errors.
  }
}

export function userPrefsLoadLang() {
  const saved = userPrefsRead(USER_PREF_KEYS.lang);
  return saved && SUPPORTED_LANGS[saved] ? saved : "ckb";
}

export function userPrefsSaveLang(lang) {
  if (SUPPORTED_LANGS[lang]) {
    userPrefsWrite(USER_PREF_KEYS.lang, lang);
  }
}

export function userPrefsLoadFavorites() {
  const raw = userPrefsRead(USER_PREF_KEYS.favorites);
  if (!raw) {
    return new Set();
  }
  try {
    const parsed = JSON.parse(raw);
    const out = new Set();
    if (Array.isArray(parsed)) {
      for (const item of parsed) {
        if (typeof item === "string" && item.trim()) {
          out.add(item);
        }
      }
    }
    return out;
  } catch {
    return new Set();
  }
}

export function userPrefsSaveFavorites(favSet) {
  userPrefsWrite(USER_PREF_KEYS.favorites, JSON.stringify([...favSet]));
}

function userPrefsReadId(key) {
  const raw = userPrefsRead(key);
  return typeof raw === "string" ? raw.trim() : "";
}

export function userPrefsLoadLastChannel() {
  return userPrefsReadId(USER_PREF_KEYS.lastChannel);
}

export function userPrefsSaveLastChannel(channelId) {
  const clean = typeof channelId === "string" ? channelId.trim() : "";
  if (clean) {
    userPrefsWrite(USER_PREF_KEYS.lastChannel, clean);
  }
}

export function userPrefsLoadPreviousChannel() {
  return userPrefsReadId(USER_PREF_KEYS.previousChannel);
}

export function userPrefsSavePreviousChannel(channelId) {
  userPrefsWrite(USER_PREF_KEYS.previousChannel, typeof channelId === "string" ? channelId.trim() : "");
}

export function userPrefsLoadRecent(maxItems = USER_PREFS_MAX_RECENT) {
  try {
    const parsed = JSON.parse(userPrefsRead(USER_PREF_KEYS.recent) || "[]");
    if (!Array.isArray(parsed)) {
      return [];
    }
    const clean = [];
    for (const item of parsed) {
      if (typeof item === "string" && item.trim() && !clean.includes(item.trim())) {
        clean.push(item.trim());
      }
      if (clean.length >= maxItems) {
        break;
      }
    }
    return clean;
  } catch {
    return [];
  }
}

export function userPrefsRecordRecent(currentRecent, channelId, maxItems = USER_PREFS_MAX_RECENT) {
  const id = typeof channelId === "string" ? channelId.trim() : "";
  if (!id) {
    return Array.isArray(currentRecent) ? [...currentRecent] : [];
  }
  const base = Array.isArray(currentRecent) ? currentRecent : [];
  const next = [id, ...base.filter((item) => item !== id)].slice(0, maxItems);
  userPrefsWrite(USER_PREF_KEYS.recent, JSON.stringify(next));
  return next;
}

/**
 * Compute updated last/previous channel IDs when tuning from currentActiveId to nextId.
 */
export function userPrefsRecordSwitch(currentActiveId, nextId, currentPrevId) {
  const nextClean = typeof nextId === "string" ? nextId.trim() : "";
  const activeClean = typeof currentActiveId === "string" ? currentActiveId.trim() : "";
  let prevOut = typeof currentPrevId === "string" ? currentPrevId.trim() : "";
  if (activeClean && nextClean && activeClean !== nextClean) {
    prevOut = activeClean;
  } else if (prevOut === nextClean) {
    prevOut = "";
  }
  if (nextClean) {
    userPrefsSaveLastChannel(nextClean);
  }
  userPrefsSavePreviousChannel(prevOut);
  return { lastChannelId: nextClean, previousChannelId: prevOut };
}

export function userPrefsLoadFlag(key) {
  const raw = userPrefsRead(key);
  if (raw === "1" || raw === "true") {
    return true;
  }
  if (raw === "0" || raw === "false") {
    return false;
  }
  return null;
}

export function userPrefsSaveFlag(key, enabled) {
  userPrefsWrite(key, enabled ? "1" : "0");
}
