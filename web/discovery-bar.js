/**
 * Instant Discovery Bar: scrollable one-tap Category Chips bidirectionally
 * synced with filter dropdowns, Recently Watched pill strip, and Last Channel trigger.
 * Unique top-level prefix (`discovery*`) for single-IIFE Tizen 5.0 bundling.
 */

import { normalizeSoraniDisplay } from "./normalize.js";
import { categoryLabel, channelDisplayName, t } from "./i18n.js";
import { CHANNEL_REGION_ORDER, listPresentChannelRegions, normalizeMainRegion } from "./regions.js";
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
    if (ch?.category) {
      present.add(ch.category);
    }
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
  if (filterKey) {
    btn.dataset.filterChip = filterKey;
  }
  btn.textContent = label;
  btn.addEventListener("click", onClick);
  return btn;
}

function discoveryAppendRegionChips(fragment, regions, opts, lang) {
  const mainRegion = normalizeMainRegion(opts.mainRegion);
  for (const region of regions) {
    const active = opts.category === region && !opts.favoritesOnly;
    const isMain = region === mainRegion;
    const baseLabel = categoryLabel(lang, region);
    const label = isMain ? `★ ${baseLabel}` : baseLabel;
    const cls = isMain ? "chip-group chip-main" : "chip-group";
    fragment.appendChild(
      discoveryCreateChip(label, active, () => opts.onSelectCategory(region, true), cls, region)
    );
  }
  const sep = document.createElement("span");
  sep.className = "chip-sep";
  sep.setAttribute("aria-hidden", "true");
  fragment.appendChild(sep);
}

const DISCOVERY_BOUND_CONTAINERS = new WeakSet();
const DISCOVERY_EXPAND_LABELS = {
  en: { more: "More ▾", less: "Less ▴", ariaMore: "Show all region and category filters", ariaLess: "Collapse filters" },
  kmr: { more: "Zêdetir ▾", less: "Kêmtir ▴", ariaMore: "Hemû parzûnên herêm û kategoriyan nîşan bide", ariaLess: "Parzûnan bicivîne" },
  ckb: { more: "زیاتر ▾", less: "کەمتر ▴", ariaMore: "پیشاندانی هەموو پاڵێوەرەکان", ariaLess: "کۆکردنەوەی پاڵێوەرەکان" },
};

function discoveryBindExpandEvents(containerEl, btn) {
  if (DISCOVERY_BOUND_CONTAINERS.has(containerEl)) { return; }
  DISCOVERY_BOUND_CONTAINERS.add(containerEl);
  btn.addEventListener("click", () => {
    containerEl.classList?.toggle?.("is-expanded");
    const lang = containerEl.dataset?.chipLang || "en";
    const count = Number(containerEl.dataset?.chipCount || 0);
    discoverySyncExpandButton(containerEl, lang, count);
  });
  containerEl.addEventListener?.("wheel", (evt) => {
    if (containerEl.classList?.contains("is-expanded") || containerEl.scrollWidth <= containerEl.clientWidth) { return; }
    if (Math.abs(evt.deltaY) > Math.abs(evt.deltaX)) {
      evt.preventDefault?.();
      containerEl.scrollLeft += evt.deltaY;
    }
  }, { passive: false });
}

function discoverySyncExpandButton(containerEl, lang, chipCount) {
  const btn = containerEl.parentElement?.querySelector?.(".chips-expand-btn")
    || (typeof document !== "undefined" ? document.getElementById?.("category-chips-expand") : null);
  if (!btn) { return; }
  const copy = DISCOVERY_EXPAND_LABELS[lang] || DISCOVERY_EXPAND_LABELS.en;
  const expanded = Boolean(containerEl.classList?.contains("is-expanded"));
  btn.hidden = chipCount <= 4;
  btn.textContent = expanded ? copy.less : copy.more;
  btn.setAttribute("aria-expanded", String(expanded));
  btn.setAttribute("aria-label", expanded ? copy.ariaLess : copy.ariaMore);
  btn.title = expanded ? copy.ariaLess : copy.ariaMore;
  btn.classList?.toggle?.("active", expanded);
  discoveryBindExpandEvents(containerEl, btn);
}

function discoveryFinalizeChipStrip(containerEl, fragment, lang, totalChips) {
  if (containerEl.dataset) {
    containerEl.dataset.chipLang = lang;
    containerEl.dataset.chipCount = String(totalChips);
  }
  containerEl.replaceChildren(fragment);
  discoverySyncExpandButton(containerEl, lang, totalChips);
  if (!containerEl.classList?.contains("is-expanded")) {
    containerEl.querySelector?.(".chip-btn.active")?.scrollIntoView?.({ inline: "nearest", block: "nearest" });
  }
}

/**
 * Render one-tap Category Chips synchronized with `#category-filter` & `#favorites-toggle`.
 */
export function discoveryRenderCategoryChips(containerEl, channels, opts) {
  if (!containerEl) {
    return;
  }
  const lang = opts.lang || "ckb";
  const fragment = document.createDocumentFragment();
  const isAllActive = opts.category === "all" && !opts.favoritesOnly;
  const regions = listPresentChannelRegions(channels, opts.mainRegion);
  const showRegions = regions.length > 1;

  fragment.appendChild(
    discoveryCreateChip(
      t(lang, "allChip"),
      isAllActive,
      () => opts.onSelectCategory("all", true),
      showRegions ? "chip-group" : "",
      "all"
    )
  );
  if (showRegions) {
    discoveryAppendRegionChips(fragment, regions, opts, lang);
  }

  const favCount = typeof opts.favoritesCount === "number" ? opts.favoritesCount : 0;
  const favLabel = favCount > 0 ? `★ ${t(lang, "favoritesOnly")} (${favCount})` : `★ ${t(lang, "favoritesOnly")}`;
  fragment.appendChild(
    discoveryCreateChip(favLabel, Boolean(opts.favoritesOnly), () => opts.onToggleFavorites(), "", "favorites")
  );

  const rawCategories = discoveryOrderedCategories(channels);
  const categories = showRegions ? rawCategories.filter((cat) => !DISCOVERY_REGION_SET.has(cat)) : rawCategories;
  for (const cat of categories) {
    const active = opts.category === cat && !opts.favoritesOnly;
    fragment.appendChild(
      discoveryCreateChip(categoryLabel(lang, cat), active, () => opts.onSelectCategory(cat, true), "", cat)
    );
  }
  const totalChips = 2 + (showRegions ? regions.length : 0) + categories.length;
  discoveryFinalizeChipStrip(containerEl, fragment, lang, totalChips);
}

/**
 * Render Recently Watched quick-switch pills (up to last 6 channels).
 */
export function discoveryRenderRecentStrip(containerEl, recentIds, channels, opts) {
  if (!containerEl) {
    return;
  }
  const byId = new Map();
  for (const ch of channels || []) {
    if (ch?.id) {
      byId.set(ch.id, ch);
    }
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
  if (!btnEl) {
    return;
  }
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
