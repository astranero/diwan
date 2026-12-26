/**
 * Full-100vh Apple TV / Netflix-style Visual Channel Wall (`#channel-wall-view`).
 * Groups channels into scannable visual sections (Recently Watched, Favorites,
 * Kurdish News, Kurdish General/Kids, MBC & Arabic, Turkish, World News) with
 * 4-6 column frosted logo cards, live EPG snippets, and RTL-aware D-pad navigation.
 * Unique top-level prefix (`channelWall*`) for single-IIFE Tizen 5.0 bundling.
 */

import { matchesChannelQuery, normalizeSoraniDisplay } from "./normalize.js";
import { categoryLabel, channelDisplayName, channelSecondaryName, t } from "./i18n.js";
import { epgFormatNowSnippet, epgGetNowProgress } from "./epg.js";
import { createChannelCrest, formatChannelNumber } from "./channel-grid.js";
import {
  CHANNEL_REGION_ORDER, classifyChannelRegion, getDynamicGroupLabel, getRegionWallTitle,
  isDynamicWorldGroupId, normalizeMainRegion,
} from "./regions.js";
import { createIconSvg } from "./icons.js";

const CHANNEL_WALL_BUCKETS = [
  { id: "kurdishNews", region: "kurdish", titleKey: "wallSectionKurdishNews" },
  { id: "kurdishGeneral", region: "kurdish", titleKey: "wallSectionKurdishGeneral" },
  { id: "arabicNews", region: "arabic", titleKey: "wallSectionArabicNews" },
  { id: "arabic", region: "arabic", titleKey: "wallSectionArabic" },
  ...CHANNEL_REGION_ORDER.filter((r) => r !== "kurdish" && r !== "arabic").map((r) => ({ id: r, region: r, titleKey: "" })),
  { id: "other", region: "other", titleKey: "wallSectionOther" },
];

function channelWallSectionTitle(sec, lang) {
  if (sec.titleKey) {
    return t(lang, sec.titleKey);
  }
  return getRegionWallTitle(sec.id, lang) || sec.id;
}

const CHANNEL_WALL_KURDISH_GENERAL_CATS = new Set([
  "general", "kids", "culture", "entertainment", "music", "sports", "religious", "movies", "documentary",
]);

function channelWallClassifyBucket(ch) {
  const region = classifyChannelRegion(ch);
  const cat = String(ch?.category || "").toLowerCase();
  if (region === "arabic") { return cat === "news" ? "arabicNews" : "arabic"; }
  if (region !== "kurdish") { return region; }
  if (cat === "news") { return "kurdishNews"; }
  return CHANNEL_WALL_KURDISH_GENERAL_CATS.has(cat) ? "kurdishGeneral" : "other";
}

function channelWallPushSpecialSections(sections, filtered, opts) {
  const byId = new Map(filtered.map((ch) => [ch.id, ch]));
  const favSet = opts.favorites instanceof Set ? opts.favorites : new Set();
  const recent = (opts.recentIds || []).map((id) => byId.get(id)).filter(Boolean);
  if (recent.length) { sections.push({ id: "recent", titleKey: "wallSectionRecent", channels: recent }); }
  const favs = filtered.filter((ch) => favSet.has(ch.id));
  if (favs.length) { sections.push({ id: "favorites", titleKey: "wallSectionFavorites", channels: favs }); }
}

function channelWallDynamicBuckets(filtered) {
  const dynamicIds = new Set();
  let hasCustom = false;
  for (const ch of filtered) {
    const bucket = channelWallClassifyBucket(ch);
    if (isDynamicWorldGroupId(bucket)) { dynamicIds.add(bucket); }
    else if (bucket === "custom") { hasCustom = true; }
  }
  const list = [...dynamicIds]
    .sort((a, b) => getDynamicGroupLabel(a).localeCompare(getDynamicGroupLabel(b)))
    .map((id) => ({ id, region: id, titleKey: "" }));
  if (hasCustom) { list.push({ id: "custom", region: "custom", titleKey: "" }); }
  return list;
}

/**
 * Group visible channels into ordered visual wall sections (Recent, Favorites, and regional/topic buckets).
 */
export function channelWallGroupChannels(channels, opts = {}) {
  const list = Array.isArray(channels) ? channels : [];
  const query = String(opts.query || "").trim();
  const filtered = query ? list.filter((ch) => matchesChannelQuery(ch, query)) : list;
  const sections = [];
  if (!query) { channelWallPushSpecialSections(sections, filtered, opts); }

  const allBuckets = [...CHANNEL_WALL_BUCKETS, ...channelWallDynamicBuckets(filtered)];
  const main = normalizeMainRegion(opts.mainRegion);
  const orderedBuckets = [
    ...allBuckets.filter((b) => b.region === main),
    ...allBuckets.filter((b) => b.region !== main),
  ];
  const map = new Map(orderedBuckets.map((b) => [b.id, []]));
  for (const ch of filtered) {
    const target = map.get(channelWallClassifyBucket(ch)) || map.get("other");
    target.push(ch);
  }
  for (const def of orderedBuckets) {
    const items = map.get(def.id);
    if (items.length) { sections.push({ id: def.id, titleKey: def.titleKey, channels: items }); }
  }
  return sections;
}

function channelWallBuildTileMeta(ch, index, ctx) {
  const top = document.createElement("div");
  top.className = "wall-tile-top";
  const num = document.createElement("span");
  num.className = "wall-tile-num";
  num.setAttribute("dir", "ltr");
  num.textContent = formatChannelNumber(index);
  top.appendChild(num);

  const badges = document.createElement("span");
  badges.className = "wall-tile-badges";
  if (ctx.favorites.has(ch.id)) {
    const star = document.createElement("span");
    star.className = "channel-fav-mark";
    star.setAttribute("aria-hidden", "true");
    star.textContent = "★";
    badges.appendChild(star);
  }
  if (ctx.activeChannelId === ch.id) {
    const dot = document.createElement("span");
    dot.className = "live-dot";
    dot.setAttribute("aria-hidden", "true");
    badges.appendChild(dot);
  }
  top.appendChild(badges);
  return top;
}

function channelWallBuildTile(ch, index, ctx) {
  const primary = normalizeSoraniDisplay(channelDisplayName(ch, ctx.lang));
  const secondary = normalizeSoraniDisplay(channelSecondaryName(ch, ctx.lang));
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = ctx.activeChannelId === ch.id ? "wall-tile is-playing" : "wall-tile";
  btn.dataset.channelId = ch.id;

  const head = channelWallBuildTileMeta(ch, index, ctx);
  const crest = createChannelCrest(ch, primary, "wall-crest");
  const titleEl = document.createElement("bdi");
  titleEl.className = "wall-tile-name";
  titleEl.textContent = primary;

  const subEl = document.createElement("span");
  subEl.className = "wall-tile-sub";
  const epgLine = epgFormatNowSnippet(ctx.epgByChannel, ch.id, ctx.lang);
  subEl.textContent = epgLine || (secondary && secondary !== primary ? secondary : categoryLabel(ctx.lang, ch.category));

  btn.append(head, crest, titleEl, subEl);
  const pct = epgGetNowProgress(ctx.epgByChannel, ch.id);
  if (typeof pct === "number") {
    const bar = document.createElement("progress");
    bar.className = "row-epg-progress";
    bar.max = 100;
    bar.value = pct;
    btn.appendChild(bar);
  }
  btn.addEventListener("click", () => ctx.onSelectChannel(ch));
  return btn;
}

function channelWallMoveFocus(tiles, currentIdx, delta) {
  if (!tiles.length) { return false; }
  const next = Math.max(0, Math.min(tiles.length - 1, currentIdx + delta));
  tiles[next]?.focus?.();
  return true;
}

function channelWallEstimateCols(gridEl) {
  const tiles = [...(gridEl?.querySelectorAll?.(".wall-tile") || [])];
  if (tiles.length < 2 || typeof tiles[0].getBoundingClientRect !== "function") { return 4; }
  const firstTop = Math.round(tiles[0].getBoundingClientRect().top);
  let cols = 0;
  for (const tile of tiles) {
    if (Math.round(tile.getBoundingClientRect().top) === firstTop) { cols += 1; } else { break; }
  }
  return Math.max(1, cols);
}

function channelWallStepVertical(tile, rootEl, dir) {
  const grids = [...(rootEl.querySelectorAll?.(".wall-grid") || [])];
  const grid = tile.parentNode;
  const gIdx = grids.indexOf(grid);
  if (gIdx === -1) { return false; }
  const curTiles = [...grid.querySelectorAll(".wall-tile")];
  const localIdx = curTiles.indexOf(tile);
  const cols = channelWallEstimateCols(grid);
  const targetLocal = localIdx + dir * cols;
  if (targetLocal >= 0 && targetLocal < curTiles.length) {
    curTiles[targetLocal]?.focus?.();
    return true;
  }
  const nextGrid = grids[gIdx + dir];
  if (!nextGrid) { return false; }
  const nextTiles = [...nextGrid.querySelectorAll(".wall-tile")];
  if (!nextTiles.length) { return false; }
  const col = localIdx % cols;
  const nextIdx = dir > 0
    ? Math.min(col, nextTiles.length - 1)
    : Math.max(0, nextTiles.length - 1 - Math.max(0, (channelWallEstimateCols(nextGrid) - 1) - col));
  nextTiles[nextIdx]?.focus?.();
  return true;
}

function channelWallHandleGridKeydown(event, rootEl) {
  const tile = event?.target?.closest?.(".wall-tile");
  if (!tile) { return false; }
  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault?.();
    return channelWallStepVertical(tile, rootEl, event.key === "ArrowDown" ? 1 : -1);
  }
  const tiles = [...rootEl.querySelectorAll(".wall-tile")];
  const idx = tiles.indexOf(tile);
  if (idx === -1) { return false; }
  const isRtl = typeof document !== "undefined" && document.documentElement?.dir === "rtl";
  const deltas = {
    ArrowRight: isRtl ? -1 : 1,
    ArrowLeft: isRtl ? 1 : -1,
    Home: -idx,
    End: tiles.length - 1 - idx,
  };
  const delta = deltas[event.key];
  if (typeof delta !== "number") { return false; }
  event.preventDefault?.();
  return channelWallMoveFocus(tiles, idx, delta);
}

function channelWallRenderSections(bodyEl, sections, indexById, ctx) {
  if (!sections.length) {
    const empty = document.createElement("div");
    empty.className = "channel-empty";
    empty.textContent = t(ctx.lang, "wallEmpty");
    bodyEl.replaceChildren(empty);
    return;
  }
  const frag = document.createDocumentFragment();
  for (const sec of sections) {
    const wrap = document.createElement("section");
    wrap.className = "wall-section";
    wrap.dataset.sectionId = sec.id;
    const h2 = document.createElement("h2");
    h2.className = "wall-section-title";
    const label = document.createElement("span");
    label.textContent = channelWallSectionTitle(sec, ctx.lang);
    const count = document.createElement("span");
    count.className = "wall-section-count";
    count.textContent = String(sec.channels.length);
    h2.append(label, count);

    const grid = document.createElement("div");
    grid.className = "wall-grid";
    for (const ch of sec.channels) {
      grid.appendChild(channelWallBuildTile(ch, indexById.get(ch.id) || 0, ctx));
    }
    wrap.append(h2, grid);
    frag.appendChild(wrap);
  }
  bodyEl.replaceChildren(frag);
}

function channelWallRenderJumpBar(jumpBarEl, sections, bodyEl, lang) {
  const frag = document.createDocumentFragment();
  for (const sec of sections) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "chip-btn";
    btn.textContent = `${channelWallSectionTitle(sec, lang)} (${sec.channels.length})`;
    btn.addEventListener("click", () => {
      const target = bodyEl.querySelector?.(`[data-section-id="${sec.id}"]`);
      target?.scrollIntoView?.({ behavior: "smooth", block: "start" });
    });
    frag.appendChild(btn);
  }
  jumpBarEl.replaceChildren(frag);
}

function channelWallBuildShell(rootEl, onQueryInput) {
  const head = document.createElement("div");
  head.className = "wall-head";
  const searchWrap = document.createElement("div");
  searchWrap.className = "wall-search-field";
  const ico = createIconSvg("search", "ktv-ico search-ico");
  const input = document.createElement("input");
  input.type = "search";
  input.className = "wall-search-input";
  input.autocomplete = "off";
  input.spellcheck = false;
  input.addEventListener("input", () => onQueryInput(input.value));
  if (ico) { searchWrap.appendChild(ico); }
  searchWrap.appendChild(input);

  const jumpBar = document.createElement("div");
  jumpBar.className = "wall-jump-bar";
  head.append(searchWrap, jumpBar);

  const body = document.createElement("div");
  body.className = "wall-body";
  rootEl.replaceChildren(head, body);
  return { input, jumpBar, body };
}

function channelWallRenderView(shell, wallQuery, opts) {
  const lang = opts.getLang ? opts.getLang() : "ckb";
  const channels = opts.getChannels ? opts.getChannels() : [];
  const favorites = opts.getFavorites ? opts.getFavorites() : new Set();
  const recentIds = opts.getRecentIds ? opts.getRecentIds() : [];
  const indexById = new Map(channels.map((ch, idx) => [ch.id, idx]));

  shell.input.placeholder = t(lang, "wallSearchPlaceholder");
  shell.input.setAttribute("aria-label", t(lang, "wallSearchPlaceholder"));
  if (shell.input.value !== wallQuery) { shell.input.value = wallQuery; }

  const sections = channelWallGroupChannels(channels, {
    query: wallQuery,
    favorites,
    recentIds,
    mainRegion: opts.getMainRegion ? opts.getMainRegion() : "kurdish",
  });
  channelWallRenderJumpBar(shell.jumpBar, sections, shell.body, lang);
  channelWallRenderSections(shell.body, sections, indexById, {
    lang,
    favorites,
    activeChannelId: opts.getActiveChannel?.()?.id || "",
    epgByChannel: opts.getEpgByChannel ? opts.getEpgByChannel() : new Map(),
    onSelectChannel: (ch) => opts.onSelectChannel?.(ch),
  });
}

/**
 * Create the full-viewport Apple TV-style Visual Channel Wall controller.
 */
export function channelWallCreateController(opts = {}) {
  const rootEl = opts.rootEl || null;
  if (!rootEl) {
    return { render() {}, focusFirst() {}, focusSearch() {}, setQuery() {} };
  }
  const state = { query: "", shell: null };
  const render = () => {
    if (!state.shell) {
      state.shell = channelWallBuildShell(rootEl, (val) => { state.query = val; render(); });
      rootEl.addEventListener("keydown", (evt) => channelWallHandleGridKeydown(evt, rootEl));
    }
    channelWallRenderView(state.shell, state.query, opts);
  };
  return {
    render,
    setQuery: (q) => { state.query = String(q || ""); render(); },
    focusFirst: () => { rootEl.querySelector?.(".wall-tile")?.focus?.(); },
    focusSearch: () => { state.shell?.input?.focus?.(); state.shell?.input?.select?.(); },
  };
}
