/**
 * Live 2x2 News Multi-View ("Quad Screen", `#multiview-stage`).
 * Streams 4 simultaneous live HLS channels capped at <= 720p with 1-click sole
 * audio focus, channel swapping, double-click solo expand, and strict hls.js
 * teardown on exit. Automatically disabled on single-decoder Samsung avplay.
 * Unique top-level prefix (`multiview*`) for single-IIFE Tizen 5.0 bundling.
 */

import { matchesChannelQuery, normalizeSoraniDisplay } from "./normalize.js";
import { channelDisplayName, t } from "./i18n.js";
import { errLogRecord } from "./error-log.js";
import { createChannelCrest, populateChannelCrest } from "./channel-grid.js";
import { classifyChannelRegion, getRegionFlagshipIds, normalizeMainRegion } from "./regions.js";
import { ktvIconSetButton } from "./icons.js";
import { modalA11yCreateFocusManager, modalA11yTrapFocus } from "./modal-a11y.js";
import { userPrefsLoadMultiviewSlots, userPrefsSaveMultiviewSlots } from "./user-prefs.js";

export const MULTIVIEW_DEFAULT_IDS = [
  "RudawTV.iq",
  "Kurdistan24.iq",
  "AlJazeeraArabic.qa",
  "KurdistanTV.iq",
];

/** Return false on single-decoder Samsung Tizen hardware where 4 decoders are unsupported. */
export function multiviewIsSupported() {
  if (globalThis.webapis?.avplay) {
    return false;
  }
  return !Boolean(globalThis.__KTV_TV_ADAPTER__);
}

function multiviewIsHlsCandidate(ch) {
  return Boolean(ch?.id && ch.hls_url && ch.native_ok && ch.browser_ok !== false);
}

function multiviewBuildPriorityLists(byId, savedIds, prefs, mainRegion) {
  if (mainRegion === "kurdish") {
    return [savedIds, prefs?.topViewedIds, prefs?.favoriteIds, prefs?.recentIds, MULTIVIEW_DEFAULT_IDS];
  }
  const inMain = (ids) => (ids || []).filter((id) => {
    const ch = byId.get(id);
    return ch && classifyChannelRegion(ch) === mainRegion;
  });
  return [
    savedIds,
    inMain(prefs?.topViewedIds),
    inMain(prefs?.favoriteIds),
    inMain(prefs?.recentIds),
    getRegionFlagshipIds(mainRegion),
  ];
}

/**
 * Resolve 4 playable HLS channels by priority:
 * manual pinned slots -> most-viewed -> favorites -> recently watched -> flagships -> catalog.
 */
export function multiviewResolveSlots(channels, savedIds = [], prefs = {}) {
  const playable = (Array.isArray(channels) ? channels : []).filter(multiviewIsHlsCandidate);
  const byId = new Map(playable.map((c) => [c.id, c]));
  const mainRegion = normalizeMainRegion(prefs?.mainRegion);
  const picked = [];
  const seen = new Set();
  const push = (ch) => {
    if (ch && !seen.has(ch.id) && picked.length < 4) {
      seen.add(ch.id);
      picked.push(ch);
    }
  };
  for (const list of multiviewBuildPriorityLists(byId, savedIds, prefs, mainRegion)) {
    for (const id of list || []) { push(byId.get(id)); }
  }
  for (const ch of playable) { push(ch); }
  return picked;
}

/** Pick up to 4 random live playable HLS channels, preferring fresh ones not currently shown. */
export function multiviewPickRandomSlots(channels, currentIds = [], count = 4, rng = Math.random) {
  const playable = (Array.isArray(channels) ? channels : []).filter(multiviewIsHlsCandidate);
  if (playable.length <= count) {
    return [...playable];
  }
  const currentSet = new Set(Array.isArray(currentIds) ? currentIds : []);
  const fresh = playable.filter((c) => !currentSet.has(c.id));
  const pool = fresh.length >= count ? [...fresh] : [...playable];
  for (let i = pool.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = pool[i];
    pool[i] = pool[j];
    pool[j] = tmp;
  }
  return pool.slice(0, count);
}

function multiviewCap720p(hls) {
  const levels = hls?.levels;
  if (!Array.isArray(levels) || !levels.length) { return; }
  let bestIdx = -1;
  let bestHeight = -1;
  let lowestIdx = 0;
  let lowestHeight = Infinity;
  for (let i = 0; i < levels.length; i += 1) {
    const h = Number(levels[i]?.height || 0);
    if (h > 0 && h <= 720 && h >= bestHeight) {
      bestHeight = h;
      bestIdx = i;
    }
    if (h > 0 && h < lowestHeight) {
      lowestHeight = h;
      lowestIdx = i;
    }
  }
  hls.autoLevelCapping = bestIdx >= 0 ? bestIdx : lowestIdx;
}

function multiviewSafePlay(videoEl) {
  if (typeof videoEl?.play !== "function") { return; }
  try {
    Promise.resolve(videoEl.play()).catch(() => {});
  } catch {
    // Ignore autoplay errors on muted/unmuted tile.
  }
}

function multiviewDestroySlotMedia(slot) {
  if (!slot) { return; }
  if (slot.hls) {
    try { slot.hls.destroy(); } catch { /* ignore */ }
    slot.hls = null;
  }
  if (slot.video) {
    slot.video.pause?.();
    slot.video.removeAttribute?.("src");
    slot.video.load?.();
  }
}

function multiviewLogFatalHlsError(data, channel) {
  errLogRecord("multiview_hls_error", `${data.type || "unknown"}/${data.details || "error"}`, {
    fatal: true,
    channelId: channel?.id || "",
    channelName: channel?.name_en || channel?.id || "",
    httpStatus: data.response?.code,
    url: data.frag?.url || data.url || channel?.hls_url || "",
  });
}

function multiviewHandleHlsError(HlsCtor, hls, data, slot, channel, restUrls) {
  if (slot.hls !== hls || !data?.fatal) { return; }
  multiviewLogFatalHlsError(data, channel);
  const mediaType = HlsCtor.ErrorTypes?.MEDIA_ERROR || "mediaError";
  const netType = HlsCtor.ErrorTypes?.NETWORK_ERROR || "networkError";
  if (data.type === mediaType && slot.mediaRecoveries < 1 && typeof hls.recoverMediaError === "function") {
    slot.mediaRecoveries += 1;
    hls.recoverMediaError();
    return;
  }
  if (data.type === netType && slot.netRecoveries < 1 && typeof hls.startLoad === "function") {
    slot.netRecoveries += 1;
    hls.startLoad();
    return;
  }
  if (restUrls.length > 0) {
    multiviewAttachUrlQueue(slot, channel, restUrls);
  }
}

function multiviewBuildHlsConfig() {
  return {
    enableWorker: true,
    lowLatencyMode: false,
    startFragPrefetch: false,
    capLevelToPlayerSize: true,
    backBufferLength: 15,
    xhrSetup: (xhr, reqUrl) => {
      if (typeof reqUrl === "string" && /^https:\/\/hlspackager\.akamaized\.net\//i.test(reqUrl) && !reqUrl.includes("?") && /\.m3u8$/i.test(reqUrl)) {
        xhr.open("GET", `${reqUrl}?_ktv=${Date.now()}`, true);
      }
    },
  };
}

function multiviewAttachUrlQueue(slot, channel, urls) {
  multiviewDestroySlotMedia(slot);
  const [url, ...restUrls] = urls;
  if (!slot?.video || !url) { return; }
  slot.mediaRecoveries = 0;
  slot.netRecoveries = 0;
  const HlsCtor = globalThis.Hls;
  if (HlsCtor && typeof HlsCtor.isSupported === "function" && HlsCtor.isSupported()) {
    const hls = new HlsCtor(multiviewBuildHlsConfig());
    slot.hls = hls;
    const maEvt = HlsCtor.Events?.MEDIA_ATTACHED;
    if (maEvt) { hls.on(maEvt, () => hls.loadSource(url)); }
    if (HlsCtor.Events?.MANIFEST_PARSED) {
      hls.on(HlsCtor.Events.MANIFEST_PARSED, () => {
        multiviewCap720p(hls);
        multiviewSafePlay(slot.video);
      });
    }
    if (HlsCtor.Events?.ERROR) {
      hls.on(HlsCtor.Events.ERROR, (_evt, data) => multiviewHandleHlsError(HlsCtor, hls, data, slot, channel, restUrls));
    }
    hls.attachMedia(slot.video);
    if (!maEvt) { hls.loadSource(url); }
    return;
  }
  if (typeof slot.video.canPlayType === "function" && slot.video.canPlayType("application/vnd.apple.mpegurl")) {
    slot.video.src = url;
    multiviewSafePlay(slot.video);
  }
}

function multiviewAttachStream(slot, channel) {
  const urls = [channel?.hls_url, ...(channel?.backup_hls || [])].filter(Boolean);
  multiviewAttachUrlQueue(slot, channel, urls);
}

function multiviewSyncTileAudio(slot, isFocused, isAudible, isMuted, lang) {
  if (slot.video) {
    slot.video.muted = !isAudible;
    if (isAudible && slot.video.paused) { multiviewSafePlay(slot.video); }
  }
  slot.cell?.classList?.toggle("is-audio-focus", isFocused);
  slot.cell?.classList?.toggle("is-muted", isFocused && isMuted);
  slot.cell?.setAttribute?.("aria-pressed", String(isAudible));
  if (!slot.audioBadge) { return; }
  const label = t(lang, isAudible ? "muteBtn" : "unmuteShort");
  slot.audioBadge.classList?.toggle("is-muted", !isAudible);
  slot.audioBadge.setAttribute?.("aria-pressed", String(!isAudible));
  ktvIconSetButton(slot.audioBadge, isAudible ? "volumeOn" : "volumeMute", "", { iconOnly: true, title: label, ariaLabel: label });
}

function multiviewSyncAudioState(state, lang) {
  state.slots.forEach((slot, idx) => {
    const isFocused = idx === state.audioIndex;
    multiviewSyncTileAudio(slot, isFocused, isFocused && !state.muted, Boolean(state.muted), lang);
  });
  if (!state.muteBtn) { return; }
  const label = t(lang, state.muted ? "unmuteShort" : "muteBtn");
  state.muteBtn.classList?.toggle("active", Boolean(state.muted));
  state.muteBtn.setAttribute?.("aria-pressed", String(Boolean(state.muted)));
  ktvIconSetButton(state.muteBtn, state.muted ? "volumeMute" : "volumeOn", label, { title: label, ariaLabel: label });
}

function multiviewRenderPickerList(listEl, playable, query, lang, onChoose) {
  const frag = document.createDocumentFragment();
  const matches = query ? playable.filter((ch) => matchesChannelQuery(ch, query)) : playable;
  for (const ch of matches) {
    const primary = normalizeSoraniDisplay(channelDisplayName(ch, lang));
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "guide-drawer-row";
    const name = document.createElement("bdi");
    name.className = "channel-row-name";
    name.textContent = primary;
    btn.append(createChannelCrest(ch, primary), name);
    btn.addEventListener("click", () => onChoose(ch));
    frag.appendChild(btn);
  }
  listEl.replaceChildren(frag);
}

function multiviewBuildPicker(rootEl, state, slotIndex, opts, onPick) {
  multiviewClosePickerState(state);
  const lang = opts.getLang ? opts.getLang() : "ckb";
  const playable = (opts.getChannels ? opts.getChannels() : []).filter(multiviewIsHlsCandidate);
  const focusMgr = modalA11yCreateFocusManager();
  focusMgr.capture();
  const backdrop = document.createElement("div");
  backdrop.className = "multiview-picker-backdrop";
  const card = document.createElement("div");
  card.className = "multiview-picker";
  card.setAttribute("role", "dialog");
  card.setAttribute("aria-modal", "true");

  const close = () => multiviewClosePickerState(state);
  const onKeydown = (evt) => {
    if (evt.key === "Escape") { evt.preventDefault?.(); close(); return; }
    modalA11yTrapFocus(evt, card);
  };
  const head = document.createElement("div");
  head.className = "drawer-head";
  const h2 = document.createElement("h2");
  h2.textContent = t(lang, "quadPickTitle");
  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.className = "icon-pill-btn";
  ktvIconSetButton(closeBtn, "close", "", { iconOnly: true, title: t(lang, "closeBtn"), ariaLabel: t(lang, "closeBtn") });
  closeBtn.addEventListener("click", close);
  head.append(h2, closeBtn);

  const search = document.createElement("input");
  search.type = "search";
  search.className = "search-input multiview-picker-search";
  search.placeholder = t(lang, "wallSearchPlaceholder");
  const list = document.createElement("div");
  list.className = "multiview-picker-list";
  const choose = (ch) => { close(); onPick(slotIndex, ch); };

  search.addEventListener("input", () => multiviewRenderPickerList(list, playable, search.value, lang, choose));
  backdrop.addEventListener("click", (evt) => { if (evt.target === backdrop) { close(); } });
  multiviewRenderPickerList(list, playable, "", lang, choose);
  card.append(head, search, list);
  backdrop.appendChild(card);
  rootEl.appendChild(backdrop);
  document.addEventListener("keydown", onKeydown);
  state.pickerEl = backdrop;
  state.pickerCleanup = () => {
    document.removeEventListener("keydown", onKeydown);
    focusMgr.restore(state.slots[slotIndex]?.swapBtn || state.slots[slotIndex]?.cell);
  };
  search.focus?.();
}

function multiviewHandleCellArrows(evt, idx, slots) {
  const key = evt.key;
  if (key !== "ArrowLeft" && key !== "ArrowRight" && key !== "ArrowUp" && key !== "ArrowDown") {
    return false;
  }
  const nextIdx = key === "ArrowLeft" || key === "ArrowRight" ? (idx ^ 1) : (idx ^ 2);
  if (nextIdx >= 0 && nextIdx < slots.length) {
    evt.preventDefault?.();
    slots[nextIdx].cell?.focus?.();
    return true;
  }
  return false;
}

function multiviewBuildCell(ch, idx, ctx) {
  const { lang, getSlots, onFocusAudio, onToggleTileMute, onSwapClick, onExpandClick } = ctx;
  const primary = normalizeSoraniDisplay(channelDisplayName(ch, lang));
  const cell = document.createElement("div");
  cell.className = "multiview-cell";
  cell.dataset.slotIndex = String(idx);
  cell.dataset.channelId = ch.id;
  cell.setAttribute("tabindex", "0");
  cell.setAttribute("role", "button");

  const video = document.createElement("video");
  video.className = "multiview-video";
  video.playsInline = true;
  video.muted = true;
  video.autoplay = true;

  const overlay = document.createElement("div");
  overlay.className = "multiview-overlay";
  const labelWrap = document.createElement("div");
  labelWrap.className = "multiview-label";
  const crestEl = createChannelCrest(ch, primary, "scrim-crest");
  const audioBadge = document.createElement("button");
  audioBadge.type = "button";
  audioBadge.className = "multiview-audio-badge";
  audioBadge.addEventListener("click", (evt) => { evt?.stopPropagation?.(); onToggleTileMute(idx); });
  const nameEl = document.createElement("bdi");
  nameEl.className = "multiview-ch-name";
  nameEl.textContent = primary;
  labelWrap.append(crestEl, nameEl, audioBadge);

  const actions = document.createElement("div");
  actions.className = "multiview-cell-actions";
  const swapBtn = document.createElement("button");
  swapBtn.type = "button";
  swapBtn.className = "scrim-btn multiview-swap-btn";
  ktvIconSetButton(swapBtn, "swap", t(lang, "quadSwapBtn"), { title: t(lang, "quadSwapBtn"), ariaLabel: t(lang, "quadSwapBtn") });
  swapBtn.addEventListener("click", (evt) => { evt?.stopPropagation?.(); onSwapClick(idx); });

  const expandBtn = document.createElement("button");
  expandBtn.type = "button";
  expandBtn.className = "scrim-btn";
  ktvIconSetButton(expandBtn, "expand", "", { iconOnly: true, title: t(lang, "quadExpandBtn"), ariaLabel: t(lang, "quadExpandBtn") });
  expandBtn.addEventListener("click", (evt) => { evt?.stopPropagation?.(); onExpandClick(idx); });

  actions.append(swapBtn, expandBtn);
  overlay.append(labelWrap, actions);
  cell.append(video, overlay);
  cell.addEventListener("click", () => onFocusAudio(idx));
  cell.addEventListener("dblclick", () => onExpandClick(idx));
  cell.addEventListener("keydown", (evt) => {
    if (evt.target !== cell) { return; }
    if (evt.key === "Enter" || evt.key === " ") { evt.preventDefault?.(); onFocusAudio(idx); return; }
    multiviewHandleCellArrows(evt, idx, getSlots());
  });
  return { cell, video, crestEl, audioBadge, nameEl, swapBtn, channel: ch, hls: null, mediaRecoveries: 0, netRecoveries: 0 };
}

function multiviewCollectPrefs(opts) {
  return {
    topViewedIds: opts.getTopViewedIds ? opts.getTopViewedIds() : [],
    favoriteIds: opts.getFavoriteIds ? opts.getFavoriteIds() : [],
    recentIds: opts.getRecentIds ? opts.getRecentIds() : [],
    mainRegion: opts.getMainRegion ? opts.getMainRegion() : "kurdish",
  };
}

function multiviewBuildBar(lang, handlers) {
  const bar = document.createElement("div");
  bar.className = "multiview-bar";
  const hint = document.createElement("span");
  hint.className = "multiview-hint";
  hint.textContent = t(lang, "quadAudioHint");

  const actions = document.createElement("div");
  actions.className = "multiview-bar-actions";
  const muteBtn = document.createElement("button");
  muteBtn.type = "button";
  muteBtn.className = "action-btn multiview-mute-btn";
  ktvIconSetButton(muteBtn, "volumeOn", t(lang, "muteBtn"), { title: t(lang, "muteBtn"), ariaLabel: t(lang, "muteBtn") });
  muteBtn.addEventListener("click", () => handlers.onToggleMute?.());

  const topBtn = document.createElement("button");
  topBtn.type = "button";
  topBtn.className = "action-btn multiview-top-btn";
  ktvIconSetButton(topBtn, "trending", t(lang, "quadTopBtn"), { title: t(lang, "quadTopBtn"), ariaLabel: t(lang, "quadTopBtn") });
  topBtn.addEventListener("click", () => handlers.onLoadTop4?.());

  const shuffleBtn = document.createElement("button");
  shuffleBtn.type = "button";
  shuffleBtn.className = "action-btn multiview-shuffle-btn";
  ktvIconSetButton(shuffleBtn, "shuffle", t(lang, "quadShuffleBtn"), { title: t(lang, "quadShuffleBtn"), ariaLabel: t(lang, "quadShuffleBtn") });
  shuffleBtn.addEventListener("click", () => handlers.onShuffle?.());

  actions.append(muteBtn, topBtn, shuffleBtn);
  bar.append(hint, actions);
  return { bar, muteBtn };
}

function multiviewMountGrid(rootEl, state, opts, handlers) {
  const lang = opts.getLang ? opts.getLang() : "ckb";
  const channels = opts.getChannels ? opts.getChannels() : [];
  const pinned = state.manualPin ? state.slotIds : [];
  const resolved = multiviewResolveSlots(channels, pinned, multiviewCollectPrefs(opts));
  state.slotIds = resolved.map((c) => c.id);
  const { bar, muteBtn } = multiviewBuildBar(lang, handlers);
  state.muteBtn = muteBtn;

  const grid = document.createElement("div");
  grid.className = "multiview-grid";
  state.slots = resolved.map((ch, idx) => {
    const slot = multiviewBuildCell(ch, idx, { lang, getSlots: () => state.slots, ...handlers });
    grid.appendChild(slot.cell);
    return slot;
  });
  rootEl.replaceChildren(bar, grid);
  state.audioIndex = Math.min(state.audioIndex, Math.max(0, state.slots.length - 1));
  multiviewSyncAudioState(state, lang);
  for (const slot of state.slots) {
    multiviewAttachStream(slot, slot.channel);
  }
}

function multiviewClosePickerState(state) {
  if (!state.pickerEl) { return false; }
  state.pickerEl.remove?.();
  state.pickerEl = null;
  const cleanup = state.pickerCleanup;
  state.pickerCleanup = null;
  cleanup?.();
  return true;
}

function multiviewUnmountState(rootEl, state) {
  multiviewClosePickerState(state);
  for (const slot of state.slots) { multiviewDestroySlotMedia(slot); }
  state.slots = [];
  state.muteBtn = null;
  state.mounted = false;
  rootEl?.replaceChildren?.();
}

function multiviewApplySlotChannel(slot, channel, lang) {
  const primary = normalizeSoraniDisplay(channelDisplayName(channel, lang));
  slot.channel = channel;
  slot.cell.dataset.channelId = channel.id;
  slot.nameEl.textContent = primary;
  if (slot.crestEl) { populateChannelCrest(slot.crestEl, channel, primary, "scrim-crest"); }
  multiviewAttachStream(slot, channel);
}

function multiviewReplaceAllSlots(state, nextChannels, lang) {
  if (!nextChannels.length || !state.slots.length) { return; }
  state.slotIds = nextChannels.map((c) => c.id);
  for (let i = 0; i < state.slots.length && i < nextChannels.length; i += 1) {
    if (state.slots[i].channel?.id !== nextChannels[i].id) {
      multiviewApplySlotChannel(state.slots[i], nextChannels[i], lang);
    }
  }
  multiviewSyncAudioState(state, lang);
}

function multiviewSwapSlotState(state, idx, channel, opts) {
  const slot = state.slots[idx];
  if (!slot || !channel || slot.channel?.id === channel.id) { return; }
  const lang = opts.getLang ? opts.getLang() : "ckb";
  const dupIdx = state.slots.findIndex((s, i) => i !== idx && s.channel?.id === channel.id);
  if (dupIdx >= 0) {
    const prevChannel = slot.channel;
    state.slotIds[dupIdx] = prevChannel.id;
    multiviewApplySlotChannel(state.slots[dupIdx], prevChannel, lang);
  }
  state.manualPin = true;
  state.slotIds[idx] = channel.id;
  userPrefsSaveMultiviewSlots(state.slotIds);
  multiviewApplySlotChannel(slot, channel, lang);
  multiviewSyncAudioState(state, lang);
}

function multiviewLoadTop4State(state, opts) {
  state.manualPin = false;
  userPrefsSaveMultiviewSlots([]);
  const channels = opts.getChannels ? opts.getChannels() : [];
  const top4 = multiviewResolveSlots(channels, [], multiviewCollectPrefs(opts));
  multiviewReplaceAllSlots(state, top4, opts.getLang ? opts.getLang() : "ckb");
}

function multiviewShuffleSlotsState(state, opts) {
  state.manualPin = false;
  const channels = opts.getChannels ? opts.getChannels() : [];
  const picked = multiviewPickRandomSlots(channels, state.slotIds, 4, opts.rng);
  multiviewReplaceAllSlots(state, picked, opts.getLang ? opts.getLang() : "ckb");
}

function multiviewSetAudioFocusState(state, idx, opts) {
  if (idx < 0 || idx >= state.slots.length) { return; }
  state.audioIndex = idx;
  state.muted = false;
  multiviewSyncAudioState(state, opts.getLang ? opts.getLang() : "ckb");
}

function multiviewToggleMuteState(state, opts) {
  state.muted = !state.muted;
  multiviewSyncAudioState(state, opts.getLang ? opts.getLang() : "ckb");
  return state.muted;
}

function multiviewToggleTileMuteState(state, idx, opts) {
  if (idx < 0 || idx >= state.slots.length) { return false; }
  if (idx === state.audioIndex) { return multiviewToggleMuteState(state, opts); }
  state.audioIndex = idx;
  state.muted = false;
  multiviewSyncAudioState(state, opts.getLang ? opts.getLang() : "ckb");
  return false;
}

function multiviewExpandSlotState(rootEl, state, idx, opts) {
  const ch = state.slots[idx]?.channel;
  if (!ch) { return; }
  multiviewUnmountState(rootEl, state);
  opts.onExpandChannel?.(ch);
}

/**
 * Create the 2x2 Live News Multi-View controller with strict hls.js lifecycle cleanup.
 */
export function multiviewCreateController(opts = {}) {
  const rootEl = opts.rootEl || null;
  const savedPins = userPrefsLoadMultiviewSlots();
  const state = {
    mounted: false, audioIndex: 0, muted: false, manualPin: savedPins.length > 0,
    slotIds: savedPins, slots: [], pickerEl: null, muteBtn: null,
  };
  const closePicker = () => multiviewClosePickerState(state);
  const unmount = () => multiviewUnmountState(rootEl, state);
  const swapSlot = (idx, channel) => multiviewSwapSlotState(state, idx, channel, opts);
  const loadTop4 = () => multiviewLoadTop4State(state, opts);
  const shuffleSlots = () => multiviewShuffleSlotsState(state, opts);
  const setAudioFocus = (idx) => multiviewSetAudioFocusState(state, idx, opts);
  const toggleMute = () => multiviewToggleMuteState(state, opts);
  const toggleTileMute = (idx) => multiviewToggleTileMuteState(state, idx, opts);
  const mount = () => {
    if (!rootEl || !multiviewIsSupported()) { return false; }
    unmount();
    state.mounted = true;
    multiviewMountGrid(rootEl, state, opts, {
      onFocusAudio: setAudioFocus, onToggleMute: toggleMute, onToggleTileMute: toggleTileMute,
      onLoadTop4: loadTop4, onShuffle: shuffleSlots,
      onSwapClick: (idx) => multiviewBuildPicker(rootEl, state, idx, opts, swapSlot),
      onExpandClick: (idx) => multiviewExpandSlotState(rootEl, state, idx, opts),
    });
    return true;
  };
  return {
    mount, unmount, setAudioFocus, toggleMute, swapSlot, loadTop4, shuffleSlots, closePicker,
    isMounted: () => state.mounted, isPickerOpen: () => Boolean(state.pickerEl),
    isMuted: () => Boolean(state.muted), getAudioIndex: () => state.audioIndex,
    getSlotIds: () => [...state.slotIds], refreshLocale: () => { if (state.mounted) { mount(); } },
  };
}
