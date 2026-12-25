/**
 * Channel zapping, unified `#tv-osd` on-screen display banner, and global
 * keyboard / multi-digit (ASCII, Sorani ٠–٩, Persian ۰–۹) quick-tune controls.
 */

import { normalizeSoraniDisplay } from "./normalize.js";
import { channelDisplayName } from "./i18n.js";
import { formatChannelNumber } from "./channel-grid.js";

let quickOsdTimer = null;
const QUICK_ZAP_KEYS = { PageUp: 1, "]": 1, PageDown: -1, "[": -1 };

/**
 * Compute next/previous channel target when zapping by `delta` (+1 / -1).
 */
export function computeZapTarget(list, activeChannel, delta) {
  if (!list.length) {
    return null;
  }
  const curIdx = activeChannel ? list.findIndex((c) => c.id === activeChannel.id) : -1;
  if (curIdx === -1) {
    return list[delta < 0 ? list.length - 1 : 0];
  }
  return list[(curIdx + delta + list.length) % list.length];
}

/**
 * Format a compact channel OSD label ("02 · کوردستان ٢٤").
 */
export function formatChannelOsdLabel(list, channel, lang) {
  if (!channel) {
    return "";
  }
  const idx = list.findIndex((c) => c.id === channel.id);
  const name = normalizeSoraniDisplay(channelDisplayName(channel, lang));
  return idx >= 0 ? `${formatChannelNumber(idx)} · ${name}` : name;
}

/**
 * Display a brief on-screen channel banner using the unified `#tv-osd` node.
 */
export function showQuickOsd(text) {
  if (!text || typeof document === "undefined") {
    return;
  }
  let osd = document.getElementById("tv-osd");
  if (!osd) {
    osd = document.createElement("div");
    osd.id = "tv-osd";
    osd.className = "tv-osd";
    osd.setAttribute("role", "status");
    osd.setAttribute("aria-live", "polite");
    document.body.appendChild(osd);
  }
  osd.textContent = text;
  osd.hidden = false;
  if (quickOsdTimer) {
    clearTimeout(quickOsdTimer);
  }
  quickOsdTimer = setTimeout(() => {
    osd.hidden = true;
  }, 2400);
}

/**
 * Hide the unified `#tv-osd` banner if visible.
 */
export function hideQuickOsd() {
  if (quickOsdTimer) {
    clearTimeout(quickOsdTimer);
    quickOsdTimer = null;
  }
  if (typeof document !== "undefined") {
    const osd = document.getElementById("tv-osd");
    if (osd) {
      osd.hidden = true;
    }
  }
}

function isEditableTarget(target) {
  if (!target) {
    return false;
  }
  const tag = String(target.tagName || "").toUpperCase();
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || Boolean(target.isContentEditable);
}

function createDigitTuner(opts) {
  let buffer = "";
  let timer = null;
  const delayMs = typeof opts.commitDelayMs === "number" ? opts.commitDelayMs : 650;

  function clear() {
    buffer = "";
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
  }

  function scheduleCommit() {
    if (timer) {
      clearTimeout(timer);
    }
    timer = setTimeout(commit, delayMs);
  }

  function commit() {
    const raw = buffer;
    clear();
    if (!raw || opts.isBlocked?.()) {
      opts.hideNotice?.();
      return false;
    }
    const num = Number(raw);
    const list = opts.getChannels();
    if (num >= 1 && num <= list.length) {
      opts.onSelectChannel(list[num - 1]);
      return true;
    }
    opts.hideNotice?.();
    return false;
  }

  function pushDigit(digit) {
    buffer = (buffer + digit).slice(-3);
    opts.showNotice?.(`CH ${buffer}`);
    scheduleCommit();
  }

  function popDigit() {
    buffer = buffer.slice(0, -1);
    if (!buffer) {
      clear();
      opts.hideNotice?.();
      return;
    }
    opts.showNotice?.(`CH ${buffer}`);
    scheduleCommit();
  }

  return { hasDigits: () => Boolean(buffer), clear, commit, pushDigit, popDigit };
}

function shouldIgnoreShortcut(event, isBlocked) {
  if (isBlocked?.() || event.ctrlKey || event.metaKey || event.altKey) {
    return true;
  }
  return isEditableTarget(event.target);
}

function parseUnidentifiedKeyCodeDigit(key, keyCode) {
  if (key && key !== "Unidentified") {
    return null;
  }
  return typeof keyCode === "number" && keyCode >= 48 && keyCode <= 57 ? String(keyCode - 48) : null;
}

function parseShortcutDigit(key, keyCode) {
  if (!key || key.length !== 1) {
    return parseUnidentifiedKeyCodeDigit(key, keyCode);
  }
  const code = key.charCodeAt(0);
  if (code >= 48 && code <= 57) {
    return key;
  }
  if (code >= 0x0660 && code <= 0x0669) {
    return String(code - 0x0660);
  }
  if (code >= 0x06f0 && code <= 0x06f9) {
    return String(code - 0x06f0);
  }
  return null;
}

function isDigitCancelKey(event) {
  return (
    event.key === "Escape" ||
    event.keyCode === 27 ||
    event.keyCode === 461 ||
    event.key === "GoBack" ||
    event.key === "BrowserBack"
  );
}

function handleDigitControlKey(event, tuner, opts) {
  if (tuner.hasDigits() && isDigitCancelKey(event)) {
    event.preventDefault();
    event.stopPropagation?.();
    tuner.clear();
    opts.hideNotice?.();
    return true;
  }
  if (tuner.hasDigits() && (event.key === "Backspace" || event.keyCode === 8)) {
    event.preventDefault();
    event.stopPropagation?.();
    tuner.popDigit();
    return true;
  }
  if (tuner.hasDigits() && (event.key === "Enter" || event.keyCode === 13)) {
    event.preventDefault();
    event.stopPropagation?.();
    tuner.commit();
    return true;
  }
  const digit = parseShortcutDigit(event.key, event.keyCode);
  if (digit !== null) {
    event.preventDefault();
    tuner.pushDigit(digit);
    return true;
  }
  return false;
}

/**
 * Create a global keyboard & direct-number quick-tune controller.
 */
export function createQuickTuneController(opts) {
  const tuner = createDigitTuner(opts);

  function handleKeydown(event) {
    if (shouldIgnoreShortcut(event, opts.isBlocked)) {
      return;
    }
    const zapDelta = QUICK_ZAP_KEYS[event.key];
    if (zapDelta) {
      event.preventDefault();
      tuner.clear();
      opts.onZap(zapDelta);
      return;
    }
    if (event.key === "/") {
      event.preventDefault();
      tuner.clear();
      opts.focusSearch?.();
      return;
    }
    handleDigitControlKey(event, tuner, opts);
  }

  return {
    handleKeydown,
    clearBuffer: tuner.clear,
    commitBuffer: tuner.commit,
    hasPendingDigits: tuner.hasDigits,
  };
}
