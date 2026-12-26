/**
 * Live TV channel guide list, quick dropdown channel picker, filter controls,
 * and keyboard/D-pad listbox navigation.
 */

import { matchesChannelQuery, normalizeSoraniDisplay } from "./normalize.js";
import { categoryLabel, channelDisplayName, channelSecondaryName, t } from "./i18n.js";
import {
  CHANNEL_REGION_SET, classifyChannelRegion, isRegionOrGroupId, listPresentChannelRegions, normalizeMainRegion,
} from "./regions.js";

/** Format 0-based channel index as 1-based zero-padded TV channel number ("01"). */
export function formatChannelNumber(index) {
  const num = index + 1;
  return num < 10 ? `0${num}` : String(num);
}

function extractChannelInitials(name, fallbackId) {
  const clean = String(name || fallbackId || "TV").replace(/\s+/g, "").trim();
  const chars = [...clean];
  return (chars.slice(0, 2).join("") || "TV").toUpperCase();
}

function createMonogramSpan(text) {
  const span = document.createElement("span");
  span.className = "channel-logo-fallback";
  span.setAttribute("aria-hidden", "true");
  span.textContent = text;
  return span;
}

/** Populate a crest container in-place so `img` error fallbacks mutate the live node. */
export function populateChannelCrest(wrap, ch, primaryName, extraClass = "") {
  wrap.className = extraClass ? `channel-logo ${extraClass}` : "channel-logo";
  wrap.dataset.cat = String(ch?.category || "general").toLowerCase();
  const initials = extractChannelInitials(primaryName, ch?.id);
  const logoUrl = typeof ch?.logo === "string" ? ch.logo.trim() : "";

  if (!logoUrl.startsWith("https://")) {
    wrap.classList.add("is-monogram");
    wrap.replaceChildren(createMonogramSpan(initials));
    return wrap;
  }

  const img = document.createElement("img");
  img.className = "channel-logo-img";
  img.alt = "";
  img.loading = "lazy";
  img.decoding = "async";
  img.referrerPolicy = "no-referrer";
  img.src = logoUrl;
  img.addEventListener("error", () => {
    wrap.classList.add("is-monogram");
    wrap.replaceChildren(createMonogramSpan(initials));
  });
  wrap.replaceChildren(img);
  return wrap;
}

/** Create a dark-logo-safe frosted channel crest or category-coded gradient monogram. */
export function createChannelCrest(ch, primaryName, extraClass = "") {
  return populateChannelCrest(document.createElement("span"), ch, primaryName, extraClass);
}

function createRowBadge(ch, ctx) {
  if (ctx.canPlayHls(ch)) {
    return null;
  }
  const badge = document.createElement("span");
  badge.className = "row-badge";
  if (ch.youtube?.channel_id && ch.youtube.live_now === true) {
    badge.classList.add("badge-yt");
    badge.textContent = t(ctx.lang, "youtubeBadge");
  } else {
    badge.classList.add("badge-native");
    badge.textContent = t(ctx.lang, "nativeOnlyBadge");
  }
  return badge;
}

function fillRowSubContent(sub, ch, ctx) {
  const epgLine = ctx.formatNowEpg(ch.id);
  if (epgLine) {
    const bdi = document.createElement("bdi");
    bdi.textContent = epgLine;
    sub.replaceChildren(bdi);
  } else {
    sub.textContent = `${categoryLabel(ctx.lang, ch.category)} · ${String(ch.dialect || "multi").toUpperCase()}`;
  }
}

function syncRowProgressBar(body, pct) {
  let bar = body.querySelector?.(".row-epg-progress");
  if (typeof pct !== "number") {
    if (bar) {
      bar.hidden = true;
    }
    return;
  }
  if (!bar) {
    bar = document.createElement("progress");
    bar.className = "row-epg-progress";
    bar.max = 100;
    body.appendChild(bar);
  }
  bar.value = pct;
  bar.hidden = false;
}

function createRowBody(ch, primaryName, ctx) {
  const body = document.createElement("div");
  body.className = "channel-row-body";

  const top = document.createElement("div");
  top.className = "channel-row-top";
  const primary = document.createElement("bdi");
  primary.className = "channel-row-name";
  primary.textContent = primaryName;
  top.appendChild(primary);

  const secRaw = channelSecondaryName(ch, ctx.lang);
  const secText = secRaw ? normalizeSoraniDisplay(secRaw) : "";
  if (secText && secText !== primaryName) {
    const secondary = document.createElement("bdi");
    secondary.className = "channel-row-secondary";
    secondary.textContent = secText;
    top.appendChild(secondary);
  }
  body.appendChild(top);

  const sub = document.createElement("div");
  sub.className = "channel-row-sub";
  fillRowSubContent(sub, ch, ctx);
  body.appendChild(sub);

  const pct = ctx.getEpgProgress?.(ch.id);
  if (typeof pct === "number") {
    syncRowProgressBar(body, pct);
  }
  return body;
}

function createRowEnd(ch, isPlaying, ctx) {
  const end = document.createElement("div");
  end.className = "channel-row-end";
  if (ctx.favorites.has(ch.id)) {
    const star = document.createElement("span");
    star.className = "channel-fav-mark";
    star.setAttribute("aria-hidden", "true");
    star.textContent = "★";
    end.appendChild(star);
  }
  if (isPlaying) {
    const dot = document.createElement("span");
    dot.className = "live-dot";
    dot.setAttribute("aria-hidden", "true");
    end.appendChild(dot);
  }
  const badge = createRowBadge(ch, ctx);
  if (badge) {
    end.appendChild(badge);
  }
  return end;
}

/**
 * Maintain WAI-ARIA roving tabindex so only one option inside the listbox is tabbable.
 */
export function setRovingTabIndex(listEl, targetRow) {
  if (!listEl?.querySelectorAll || !targetRow) {
    return;
  }
  for (const row of listEl.querySelectorAll(".channel-row")) {
    row.setAttribute("tabindex", row === targetRow ? "0" : "-1");
  }
}

/**
 * Create a sleek selectable TV channel guide row (`role="option"`).
 */
export function createChannelRow(ch, index, ctx) {
  const isPlaying = Boolean(ctx.activeChannelId && ctx.activeChannelId === ch.id);
  const row = document.createElement("div");
  row.className = isPlaying ? "channel-row is-playing" : "channel-row";
  row.setAttribute("role", "option");
  row.setAttribute("tabindex", ctx.isTabStop === false ? "-1" : "0");
  row.setAttribute("aria-selected", String(isPlaying));
  row.dataset.channelId = ch.id;
  row.dataset.gridIndex = String(index);

  const numEl = document.createElement("span");
  numEl.className = "channel-num";
  numEl.setAttribute("dir", "ltr");
  numEl.textContent = formatChannelNumber(index);

  const primaryName = normalizeSoraniDisplay(channelDisplayName(ch, ctx.lang));
  row.append(
    numEl,
    createChannelCrest(ch, primaryName),
    createRowBody(ch, primaryName, ctx),
    createRowEnd(ch, isPlaying, ctx)
  );

  row.addEventListener("click", () => {
    setRovingTabIndex(row.parentNode, row);
    ctx.onSelect(ch);
  });
  row.addEventListener("keydown", (event) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      ctx.onSelect(ch);
    }
  });
  return row;
}

/**
 * Scroll a channel row into view inside its own list container without yanking outer page scroll.
 */
export function scrollRowIntoView(el, container = el?.parentNode) {
  if (!el) {
    return;
  }
  if (
    container &&
    typeof container.getBoundingClientRect === "function" &&
    typeof el.getBoundingClientRect === "function" &&
    typeof container.scrollTop === "number"
  ) {
    const cRect = container.getBoundingClientRect();
    const rRect = el.getBoundingClientRect();
    if (rRect.top < cRect.top) {
      container.scrollTop -= cRect.top - rRect.top;
    } else if (rRect.bottom > cRect.bottom) {
      container.scrollTop += rRect.bottom - cRect.bottom;
    }
    return;
  }
  if (typeof el.scrollIntoView !== "function") {
    return;
  }
  try {
    el.scrollIntoView({ block: "nearest" });
  } catch {
    el.scrollIntoView();
  }
}

function resolveTabStopIndex(channels, focusedId, activeChannelId) {
  const focusedIdx = focusedId ? channels.findIndex((c) => c.id === focusedId) : -1;
  if (focusedIdx >= 0) {
    return focusedIdx;
  }
  const activeIdx = activeChannelId ? channels.findIndex((c) => c.id === activeChannelId) : -1;
  return activeIdx >= 0 ? activeIdx : 0;
}

/** Render the full scrollable TV channel list, preserving scroll, focus, and roving tabindex. */
export function renderChannelList(listEl, channels, ctx) {
  const activeEl = typeof document !== "undefined" ? document.activeElement : null;
  const focusedId = listEl.contains?.(activeEl) ? activeEl?.dataset?.channelId : null;
  const prevScrollTop = typeof listEl.scrollTop === "number" ? listEl.scrollTop : null;

  if (!channels.length) {
    const empty = document.createElement("div");
    empty.className = "channel-empty";
    if (typeof ctx.onResetFilters === "function") {
      const msg = document.createElement("p");
      msg.className = "channel-empty-msg";
      msg.textContent = t(ctx.lang, "noMatchingChannels");
      const resetBtn = document.createElement("button");
      resetBtn.type = "button";
      resetBtn.className = "pill-btn active channel-empty-reset";
      resetBtn.textContent = t(ctx.lang, "showAllChannelsBtn");
      resetBtn.addEventListener("click", () => ctx.onResetFilters());
      empty.append(msg, resetBtn);
    } else {
      empty.textContent = t(ctx.lang, "noMatchingChannels");
    }
    listEl.replaceChildren(empty);
    return;
  }

  const tabStopIdx = resolveTabStopIndex(channels, focusedId, ctx.activeChannelId);
  const fragment = document.createDocumentFragment();
  channels.forEach((ch, idx) =>
    fragment.appendChild(createChannelRow(ch, idx, { ...ctx, isTabStop: idx === tabStopIdx }))
  );
  listEl.replaceChildren(fragment);
  if (prevScrollTop !== null) {
    listEl.scrollTop = prevScrollTop;
  }

  if (focusedId) {
    const match = [...listEl.querySelectorAll(".channel-row")].find(
      (el) => el.dataset.channelId === focusedId
    );
    match?.focus({ preventScroll: true });
  }
}

function syncRowLiveDot(endEl, playing) {
  if (!endEl) {
    return;
  }
  const existingDot = endEl.querySelector(".live-dot");
  if (playing && !existingDot) {
    const dot = document.createElement("span");
    dot.className = "live-dot";
    dot.setAttribute("aria-hidden", "true");
    const badge = endEl.querySelector(".row-badge");
    if (badge) {
      endEl.insertBefore(dot, badge);
    } else {
      endEl.appendChild(dot);
    }
  } else if (!playing && existingDot) {
    existingDot.remove();
  }
}

/** Update `.is-playing` class, `aria-selected`, roving tabindex, and live dot on existing rows. */
export function syncListActiveRow(listEl, activeChannelId, shouldScroll = false) {
  const rows = listEl.querySelectorAll(".channel-row");
  let activeRow = null;
  for (const row of rows) {
    const playing = Boolean(activeChannelId && row.dataset.channelId === activeChannelId);
    row.classList.toggle("is-playing", playing);
    row.setAttribute("aria-selected", String(playing));
    syncRowLiveDot(row.querySelector(".channel-row-end"), playing);
    if (playing) {
      activeRow = row;
    }
  }
  const activeEl = typeof document !== "undefined" ? document.activeElement : null;
  if (activeRow && !listEl.contains?.(activeEl)) {
    setRovingTabIndex(listEl, activeRow);
  }
  if (shouldScroll && activeRow) {
    scrollRowIntoView(activeRow, listEl);
  }
}

/** Zero-flicker 60s in-place EPG snippet & progress refresh without tearing down rows. */
export function refreshChannelListEpg(listEl, channels, ctx) {
  if (!listEl?.querySelectorAll) {
    return 0;
  }
  const byId = new Map();
  for (const ch of channels || []) {
    if (ch?.id) {
      byId.set(ch.id, ch);
    }
  }
  let updated = 0;
  for (const row of listEl.querySelectorAll(".channel-row")) {
    const ch = byId.get(row.dataset?.channelId);
    const body = row.querySelector?.(".channel-row-body");
    const sub = row.querySelector?.(".channel-row-sub");
    if (!ch || !body || !sub) {
      continue;
    }
    fillRowSubContent(sub, ch, ctx);
    syncRowProgressBar(body, ctx.getEpgProgress?.(ch.id));
    updated += 1;
  }
  return updated;
}

function formatPickerOptionLabel(ch, index, ctx) {
  const num = formatChannelNumber(index);
  const fav = ctx.favorites.has(ch.id) ? "★ " : "";
  const primary = normalizeSoraniDisplay(channelDisplayName(ch, ctx.lang));
  const secRaw = channelSecondaryName(ch, ctx.lang);
  const sec = secRaw ? normalizeSoraniDisplay(secRaw) : "";
  const secPart = sec && sec !== primary ? ` — ${sec}` : "";
  return `${num} · ${fav}${primary}${secPart}`;
}

/** Populate the instant quick-switch `<select id="channel-picker">` dropdown. */
export function renderChannelPicker(selectEl, channels, ctx) {
  selectEl.replaceChildren();
  if (!channels.length) {
    const emptyOpt = document.createElement("option");
    emptyOpt.value = "";
    emptyOpt.disabled = true;
    emptyOpt.selected = true;
    emptyOpt.textContent = t(ctx.lang, "noMatchingChannels");
    selectEl.appendChild(emptyOpt);
    selectEl.disabled = true;
    return;
  }

  selectEl.disabled = false;
  const activeId = ctx.isPlaying ? ctx.activeChannel?.id : null;
  const hasActiveInList = Boolean(activeId && channels.some((c) => c.id === activeId));

  if (!hasActiveInList) {
    const placeholder = document.createElement("option");
    placeholder.value = "";
    placeholder.disabled = true;
    placeholder.selected = true;
    if (ctx.isPlaying && ctx.activeChannel) {
      const activeName = normalizeSoraniDisplay(channelDisplayName(ctx.activeChannel, ctx.lang));
      placeholder.textContent = `▶ ${activeName}`;
    } else {
      placeholder.textContent = t(ctx.lang, "selectChannelOption");
    }
    selectEl.appendChild(placeholder);
  }

  channels.forEach((ch, idx) => {
    const opt = document.createElement("option");
    opt.value = ch.id;
    opt.textContent = formatPickerOptionLabel(ch, idx, ctx);
    opt.selected = Boolean(hasActiveInList && ch.id === activeId);
    selectEl.appendChild(opt);
  });
}

/** Populate a `<select>` element from `[value, label]` pairs. */
export function populateFilterSelect(selectEl, options, selectedValue) {
  selectEl.replaceChildren();
  for (const [value, label] of options) {
    const opt = document.createElement("option");
    opt.value = value;
    opt.textContent = label;
    opt.selected = value === selectedValue;
    selectEl.appendChild(opt);
  }
}

/** Render dialect and category filter dropdowns for the active catalog and language. */
export function renderFilterControls(dialectSelect, categorySelect, channels, ctx) {
  const dialectOptions = [
    ["all", t(ctx.lang, "allDialects")],
    ["ckb", t(ctx.lang, "dialectCkb")],
    ["kmr", t(ctx.lang, "dialectKmr")],
    ["zza", t(ctx.lang, "dialectZza")],
    ["multi", t(ctx.lang, "dialectMulti")],
  ];
  populateFilterSelect(dialectSelect, dialectOptions, ctx.dialect);

  const regions = listPresentChannelRegions(channels, ctx.mainRegion);
  const showRegions = regions.length > 1;
  const rawCats = [...new Set(channels.map((c) => c.category).filter(Boolean))].sort();
  const cats = showRegions ? rawCats.filter((c) => !CHANNEL_REGION_SET.has(c)) : rawCats;
  const orderedKeys = showRegions ? [...regions, ...cats] : cats;
  const catOptions = [["all", t(ctx.lang, "allCategories")]].concat(
    orderedKeys.map((cat) => [cat, categoryLabel(ctx.lang, cat)])
  );
  const validCategory = ctx.category === "all" || orderedKeys.includes(ctx.category) ? ctx.category : "all";
  populateFilterSelect(categorySelect, catOptions, validCategory);
  return { dialect: ctx.dialect, category: validCategory };
}

function pinFavoriteChannels(filtered, favorites, mainRegion = "kurdish") {
  const main = normalizeMainRegion(mainRegion);
  if (main === "kurdish") {
    const pinned = [];
    const rest = [];
    for (const ch of filtered) {
      if (favorites.has(ch.id)) { pinned.push(ch); } else { rest.push(ch); }
    }
    return [...pinned, ...rest];
  }
  const mainFavs = [];
  const mainRest = [];
  const otherFavs = [];
  const otherRest = [];
  for (const ch of filtered) {
    const isMain = classifyChannelRegion(ch) === main;
    const isFav = favorites.has(ch.id);
    if (isMain && isFav) { mainFavs.push(ch); }
    else if (isMain) { mainRest.push(ch); }
    else if (isFav) { otherFavs.push(ch); }
    else { otherRest.push(ch); }
  }
  return [...mainFavs, ...mainRest, ...otherFavs, ...otherRest];
}

function resolveRegionFilter(opts) {
  if (opts.region && opts.region !== "all") { return opts.region; }
  const cat = opts.category || "all";
  return cat !== "all" && isRegionOrGroupId(cat) ? cat : "all";
}

function resolveTopicFilter(opts) {
  if (opts.topic && opts.topic !== "all") { return opts.topic; }
  const cat = opts.category || "all";
  return cat !== "all" && !isRegionOrGroupId(cat) ? cat : "all";
}

function matchesHomeRegionsFeed(ch, opts) {
  if (opts.favoritesOnly || !opts.homeRegions || String(opts.query || "").trim()) { return true; }
  const home = opts.homeRegions instanceof Set ? opts.homeRegions : new Set(opts.homeRegions);
  return home.size === 0 || home.has(classifyChannelRegion(ch));
}

function channelMatchesRegionAndTopic(ch, opts) {
  const regionFilter = resolveRegionFilter(opts);
  const topicFilter = resolveTopicFilter(opts);
  if (regionFilter !== "all") {
    if (classifyChannelRegion(ch) !== regionFilter) { return false; }
  } else if (!matchesHomeRegionsFeed(ch, opts)) {
    return false;
  }
  return topicFilter === "all" || ch.category === topicFilter;
}

function channelMatchesFilters(ch, opts) {
  if (opts.favoritesOnly && !opts.favorites.has(ch.id)) { return false; }
  if (opts.browserReadyOnly && !opts.canPlayHls(ch)) { return false; }
  if (opts.dialect !== "all" && ch.dialect !== opts.dialect) { return false; }
  if (!channelMatchesRegionAndTopic(ch, opts)) { return false; }
  return matchesChannelQuery(ch, opts.query);
}

/** Filter channels by favorites, browser HLS capability, dialect, region, topic, and search query. */
export function filterChannelList(channels, opts) {
  const filtered = channels.filter((ch) => channelMatchesFilters(ch, opts));
  return opts.pinFavorites && opts.favorites?.size
    ? pinFavoriteChannels(filtered, opts.favorites, opts.mainRegion)
    : filtered;
}

/** Handle ArrowUp / ArrowDown / Home / End navigation inside the channel listbox. */
export function handleListKeydown(event, listEl) {
  const row = event.target?.closest?.(".channel-row");
  if (!row) {
    return;
  }
  const rows = [...listEl.querySelectorAll(".channel-row")];
  const currentIdx = rows.indexOf(row);
  if (currentIdx === -1) {
    return;
  }
  let nextIdx = null;
  if (event.key === "ArrowDown") {
    nextIdx = Math.min(rows.length - 1, currentIdx + 1);
  } else if (event.key === "ArrowUp") {
    nextIdx = Math.max(0, currentIdx - 1);
  } else if (event.key === "Home") {
    nextIdx = 0;
  } else if (event.key === "End") {
    nextIdx = rows.length - 1;
  }
  if (nextIdx === null) {
    return;
  }
  event.preventDefault();
  setRovingTabIndex(listEl, rows[nextIdx]);
  rows[nextIdx]?.focus();
  scrollRowIntoView(rows[nextIdx], listEl);
}

/** Sync CH-/CH+ disabled state and `<select id="channel-picker">` options. */
export function syncQuickSwitcherControls(controls, list, ctx, forcePicker = true) {
  const onlyCurrent = list.length === 1 && ctx.isPlaying && ctx.activeChannel?.id === list[0].id;
  const zapDisabled = list.length === 0 || onlyCurrent;
  controls.prevBtn.disabled = zapDisabled;
  controls.nextBtn.disabled = zapDisabled;
  const activeEl = typeof document !== "undefined" ? document.activeElement : null;
  if (forcePicker || activeEl !== controls.picker) {
    renderChannelPicker(controls.picker, list, ctx);
  }
}

/** Handle Escape (clear/blur), Enter (play top match), and ArrowDown (jump to list) in search. */
export function handleSearchInputKeydown(event, opts) {
  if (event.key === "Escape") {
    if (opts.getQuery()) {
      opts.clearQuery();
    } else {
      opts.inputEl.blur?.();
    }
    return;
  }
  if (event.key === "Enter") {
    const first = opts.getChannels()[0];
    if (first) {
      event.preventDefault();
      opts.onSelectChannel(first);
      opts.inputEl.blur?.();
    }
    return;
  }
  if (event.key === "ArrowDown") {
    const firstRow = opts.listEl.querySelector?.(".channel-row");
    if (firstRow) {
      event.preventDefault();
      setRovingTabIndex(opts.listEl, firstRow);
      firstRow.focus?.();
    }
  }
}
