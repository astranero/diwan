/**
 * Instant Discovery Bar: compact Home Region quick strip + Filters button badge,
 * Recently Watched pill strip, and Last Channel trigger.
 * Unique top-level prefix (`discovery*`) for single-IIFE Tizen 5.0 bundling.
 */

import { normalizeSoraniDisplay } from "./normalize.js";
import { categoryLabel, channelDisplayName, t } from "./i18n.js";
import {
  CHANNEL_REGION_ORDER, listAllAvailableRegionIds, listPresentChannelRegions,
  normalizeHomeRegions, normalizeMainRegion,
} from "./regions.js";
import { ktvIconSetButton } from "./icons.js";

const DISCOVERY_REGION_SET = new Set(CHANNEL_REGION_ORDER);
const DISCOVERY_CATEGORY_ORDER = [
  "news", "general", "kids", "culture", "entertainment",
  "music", "sports", "movies", "documentary", "religious",
  "arabic", "turkish", "world",
];

function discoveryOrderedCategories(channels) {
  const present = new Set();
  for (const ch of channels || []) {
    if (ch?.category) { present.add(ch.category); }
  }
  const ordered = DISCOVERY_CATEGORY_ORDER.filter((cat) => present.has(cat));
  const extras = [...present].filter((cat) => !DISCOVERY_CATEGORY_ORDER.includes(cat)).sort();
  return [...ordered, ...extras];
}

function discoveryCreateChip(label, isActive, onClick, extraClass = "", filterKey = "") {
  const btn = document.createElement("button");
  btn.type = "button";
  const base = extraClass ? `chip-btn ${extraClass}` : "chip-btn";
  btn.className = isActive ? `${base} active` : base;
  btn.setAttribute("aria-pressed", String(Boolean(isActive)));
  if (filterKey) { btn.dataset.filterChip = filterKey; }
  btn.textContent = label;
  btn.addEventListener("click", onClick);
  return btn;
}

function discoveryCountActiveFilters(opts) {
  const home = opts.homeRegions instanceof Set ? opts.homeRegions : new Set(normalizeHomeRegions(opts.homeRegions));
  const region = opts.region || "all";
  const topic = opts.topic || "all";
  let n = 0;
  if (region !== "all" && !home.has(region)) { n += 1; }
  if (topic !== "all") { n += 1; }
  if (opts.dialect && opts.dialect !== "all") { n += 1; }
  if (opts.browserReadyOnly) { n += 1; }
  return n;
}

function discoverySyncFilterButton(opts, lang) {
  const btn = opts.filterBtn || (typeof document !== "undefined" ? document.getElementById?.("filters-open-btn") : null);
  if (!btn) { return; }
  const count = discoveryCountActiveFilters(opts);
  ktvIconSetButton(btn, "filter", t(lang, "filtersBtn"), { title: t(lang, "filtersTitle"), ariaLabel: t(lang, "filtersTitle") });
  btn.classList?.toggle?.("has-active-filters", count > 0);
  const badge = opts.filterBadge || (typeof document !== "undefined" ? document.getElementById?.("filters-active-badge") : null);
  if (badge) {
    badge.textContent = String(count);
    badge.hidden = count <= 0;
  }
}

function discoveryPickRegion(opts, rid, clearFavs) {
  if (opts.onSelectRegion) { opts.onSelectRegion(rid, clearFavs); return; }
  opts.onSelectCategory?.(rid, clearFavs);
}

function discoveryPickTopic(opts, topic) {
  if (opts.onSelectTopic) { opts.onSelectTopic(topic); return; }
  opts.onSelectCategory?.(topic, false);
}

function discoveryAppendActiveFilterTags(fragment, home, opts, lang) {
  if (opts.favoritesOnly) { return; }
  const activeRegion = opts.region || "all";
  const activeTopic = opts.topic || "all";
  if (activeRegion !== "all" && !home.has(activeRegion)) {
    fragment.appendChild(discoveryCreateChip(
      `${categoryLabel(lang, activeRegion)} ×`, true,
      () => discoveryPickRegion(opts, "all", false), "chip-active-filter", activeRegion
    ));
  }
  if (activeTopic !== "all") {
    fragment.appendChild(discoveryCreateChip(
      `${categoryLabel(lang, activeTopic)} ×`, true,
      () => discoveryPickTopic(opts, "all"), "chip-active-filter", activeTopic
    ));
  }
}

function discoveryAppendHomeQuickPills(fragment, opts, lang) {
  const home = opts.homeRegions instanceof Set ? opts.homeRegions : new Set(normalizeHomeRegions(opts.homeRegions));
  const mainRegion = normalizeMainRegion(opts.mainRegion);
  const activeRegion = opts.region || "all";
  const isAllActive = activeRegion === "all" && (opts.topic || "all") === "all" && !opts.favoritesOnly;

  fragment.appendChild(discoveryCreateChip(
    t(lang, "allChip"), isAllActive, () => discoveryPickRegion(opts, "all", true), "chip-group", "all"
  ));
  const available = listAllAvailableRegionIds(opts.allChannels || [], opts.starterPacks || [], mainRegion);
  for (const r of available.filter((id) => home.has(id))) {
    const cls = r === mainRegion ? "chip-group chip-main" : "chip-group";
    fragment.appendChild(discoveryCreateChip(
      categoryLabel(lang, r), activeRegion === r && !opts.favoritesOnly,
      () => discoveryPickRegion(opts, r, true), cls, r
    ));
  }
  discoveryAppendActiveFilterTags(fragment, home, opts, lang);
}

function discoveryAppendLegacyRegions(fragment, regions, mainRegion, opts, lang) {
  for (const region of regions) {
    const isMain = region === mainRegion;
    const label = isMain ? `★ ${categoryLabel(lang, region)}` : categoryLabel(lang, region);
    const cls = isMain ? "chip-group chip-main" : "chip-group";
    fragment.appendChild(discoveryCreateChip(label, opts.category === region && !opts.favoritesOnly, () => opts.onSelectCategory(region, true), cls, region));
  }
  const sep = document.createElement("span");
  sep.className = "chip-sep";
  sep.setAttribute("aria-hidden", "true");
  fragment.appendChild(sep);
}

function discoveryAppendLegacyChips(fragment, channels, opts, lang) {
  const mainRegion = normalizeMainRegion(opts.mainRegion);
  const regions = listPresentChannelRegions(channels, mainRegion);
  const showRegions = regions.length > 1;
  fragment.appendChild(discoveryCreateChip(t(lang, "allChip"), opts.category === "all" && !opts.favoritesOnly, () => opts.onSelectCategory("all", true), showRegions ? "chip-group" : "", "all"));
  if (showRegions) { discoveryAppendLegacyRegions(fragment, regions, mainRegion, opts, lang); }
  const favCount = typeof opts.favoritesCount === "number" ? opts.favoritesCount : 0;
  const favLabel = favCount > 0 ? `★ ${t(lang, "favoritesOnly")} (${favCount})` : `★ ${t(lang, "favoritesOnly")}`;
  fragment.appendChild(discoveryCreateChip(favLabel, Boolean(opts.favoritesOnly), () => opts.onToggleFavorites(), "", "favorites"));
  const rawCats = discoveryOrderedCategories(channels);
  const cats = showRegions ? rawCats.filter((cat) => !DISCOVERY_REGION_SET.has(cat)) : rawCats;
  for (const cat of cats) {
    fragment.appendChild(discoveryCreateChip(categoryLabel(lang, cat), opts.category === cat && !opts.favoritesOnly, () => opts.onSelectCategory(cat, true), "", cat));
  }
}

/**
 * Render the clean quick Home filter bar (when `opts.homeRegions` is set) or legacy chip strip.
 */
export function discoveryRenderCategoryChips(containerEl, channels, opts) {
  if (!containerEl) { return; }
  const lang = opts.lang || "ckb";
  const fragment = document.createDocumentFragment();
  if (opts.homeRegions) {
    discoveryAppendHomeQuickPills(fragment, { ...opts, allChannels: channels }, lang);
    discoverySyncFilterButton(opts, lang);
  } else {
    discoveryAppendLegacyChips(fragment, channels, opts, lang);
  }
  containerEl.replaceChildren(fragment);
  containerEl.querySelector?.(".chip-btn.active")?.scrollIntoView?.({ inline: "nearest", block: "nearest" });
}

/**
 * Render Recently Watched quick-switch pills (up to last 6 channels).
 */
export function discoveryRenderRecentStrip(containerEl, recentIds, channels, opts) {
  if (!containerEl) { return; }
  const byId = new Map();
  for (const ch of channels || []) {
    if (ch?.id) { byId.set(ch.id, ch); }
  }
  const resolved = (recentIds || []).map((id) => byId.get(id)).filter(Boolean);
  if (!resolved.length) {
    containerEl.hidden = true;
    containerEl.replaceChildren();
    return;
  }
  const lang = opts.lang || "ckb";
  const fragment = document.createDocumentFragment();
  const label = document.createElement("span");
  label.className = "recent-label";
  label.textContent = t(lang, "recentWatched");
  fragment.appendChild(label);
  for (const ch of resolved) {
    const btn = document.createElement("button");
    btn.type = "button";
    const playing = Boolean(opts.isPlaying && opts.activeChannelId === ch.id);
    btn.className = playing ? "recent-pill is-playing" : "recent-pill";
    btn.dataset.channelId = ch.id;
    const bdi = document.createElement("bdi");
    bdi.textContent = normalizeSoraniDisplay(channelDisplayName(ch, lang));
    btn.appendChild(bdi);
    btn.addEventListener("click", () => opts.onSelectChannel(ch));
    fragment.appendChild(btn);
  }
  containerEl.hidden = false;
  containerEl.replaceChildren(fragment);
}

/**
 * Sync the `↩ Last Channel` recall button visibility and localized tooltip.
 */
export function discoverySyncLastButton(btnEl, switcherEl, previousChannel, lang) {
  if (!btnEl) { return; }
  if (!previousChannel) {
    btnEl.hidden = true;
    switcherEl?.classList?.remove("has-last-btn");
    return;
  }
  const name = normalizeSoraniDisplay(channelDisplayName(previousChannel, lang));
  const label = `${t(lang, "lastChannel")}: ${name}`;
  btnEl.hidden = false;
  ktvIconSetButton(btnEl, "history", "", { iconOnly: true, title: label, ariaLabel: label });
  switcherEl?.classList?.add("has-last-btn");
}
