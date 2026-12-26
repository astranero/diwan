/**
 * Floating Structured Filter Panel (`#filter-popover`) and Settings "Show in All"
 * Home Feed editor (`#settings-home-regions`).
 * Unique top-level prefix (`filterPanel*` / `FILTER_PANEL_*`) for single-IIFE Tizen 5.0 bundling.
 * Strictly DOM-only (zero innerHTML, zero .style mutations, ES2018-safe).
 */

import { categoryLabel, t } from "./i18n.js";
import { normalizeForSearch } from "./normalize.js";
import {
  CHANNEL_REGION_ORDER, DEFAULT_HOME_REGIONS, classifyChannelRegion,
  collectChannelsForRegionFilter, isDynamicWorldGroupId, isNonKurdishRegion, isRegionOrGroupId,
  listAllAvailableRegionIds, normalizeHomeRegions, normalizeMainRegion,
  packIdForRegion, regionForPackId,
} from "./regions.js";
import { userPrefsSaveHomeRegions } from "./user-prefs.js";
import { createIconSvg, ktvIconSetButton } from "./icons.js";
import { modalA11yCreateFocusManager, modalA11yGetFocusable, modalA11yTrapFocus } from "./modal-a11y.js";

const FILTER_PANEL_REGION_SET = new Set(CHANNEL_REGION_ORDER);
const FILTER_PANEL_TOPIC_ORDER = [
  "news", "general", "sports", "kids", "movies", "entertainment",
  "music", "documentary", "culture", "religious",
];
const FILTER_PANEL_DIALECTS = [
  ["all", "allDialects"], ["ckb", "dialectCkb"], ["kmr", "dialectKmr"],
  ["zza", "dialectZza"], ["multi", "dialectMulti"],
];

export function filterPanelCollectPool(channels, starterPacks, region, isPlayable) {
  return collectChannelsForRegionFilter(channels, starterPacks, region, isPlayable);
}

export function filterPanelIsRegion(val) {
  return isRegionOrGroupId(val);
}

export function filterPanelDefaultHomeRegions() {
  return [...DEFAULT_HOME_REGIONS];
}

export function filterPanelFindChannelById(id, channels, starterPacks, isPlayable) {
  if (!id) { return null; }
  const direct = (channels || []).find((c) => c?.id === id);
  if (direct) { return direct; }
  for (const pack of starterPacks || []) {
    const hit = pack?.channels?.find?.((c) => c?.id === id);
    if (hit && (!isPlayable || isPlayable(hit))) { return hit; }
  }
  return null;
}

export function filterPanelResetState(state, dom, syncFav) {
  state.query = ""; state.dialect = "all"; state.category = "all"; state.region = "all"; state.topic = "all";
  state.favoritesOnly = false; state.browserReadyOnly = false;
  if (dom.searchInput) { dom.searchInput.value = ""; }
  if (dom.dialectSelect) { dom.dialectSelect.value = "all"; }
  if (dom.categorySelect) { dom.categorySelect.value = "all"; }
  dom.webOnlyToggle?.classList?.remove("active");
  dom.webOnlyToggle?.setAttribute?.("aria-pressed", "false");
  syncFav();
}

export function filterPanelApplyRegion(state, dom, rid, clearFavs, syncFav) {
  state.region = rid || "all";
  state.category = state.region !== "all" ? state.region : state.topic;
  if (clearFavs && state.favoritesOnly) { state.favoritesOnly = false; syncFav(); }
  if (isNonKurdishRegion(state.region) && state.dialect !== "all" && state.dialect !== "multi") {
    state.dialect = "all";
    if (dom.dialectSelect) { dom.dialectSelect.value = "all"; }
  }
  if (dom.categorySelect) { dom.categorySelect.value = state.category; }
}

export function filterPanelApplyTopic(state, dom, top, syncFav) {
  state.topic = top || "all";
  state.category = state.region !== "all" ? state.region : state.topic;
  if (state.favoritesOnly) { state.favoritesOnly = false; syncFav(); }
  if (dom.categorySelect) { dom.categorySelect.value = state.category; }
}

export function filterPanelApplyHomeToggle(state, rid, enabled, saveEnabledPacks) {
  const next = new Set(state.homeRegions);
  if (enabled) {
    next.add(rid);
    const pid = packIdForRegion(rid);
    if (pid && !state.enabledPacks.has(pid)) { state.enabledPacks.add(pid); saveEnabledPacks(state.enabledPacks); }
  } else if (next.size > 1) { next.delete(rid); }
  state.homeRegions = userPrefsSaveHomeRegions(next);
}

export function filterPanelResetHomeDefault(state, saveEnabledPacks) {
  state.homeRegions = userPrefsSaveHomeRegions(DEFAULT_HOME_REGIONS);
  for (const r of state.homeRegions) { const p = packIdForRegion(r); if (p) { state.enabledPacks.add(p); } }
  saveEnabledPacks(state.enabledPacks);
}

function filterPanelNode(tag, cls = "", text = undefined) {
  const node = document.createElement(tag);
  if (cls) { node.className = cls; }
  if (typeof text === "string") { node.textContent = text; }
  if (tag === "button") { node.type = "button"; }
  return node;
}

function filterPanelChip(label, isActive, onClick, extraClass = "", key = "") {
  const btn = filterPanelNode("button", extraClass ? `chip-btn ${extraClass}` : "chip-btn", label);
  if (isActive) { btn.classList.add("active"); }
  btn.setAttribute("aria-pressed", String(Boolean(isActive)));
  if (key) { btn.dataset.filterChip = key; }
  btn.addEventListener("click", (evt) => { evt?.stopPropagation?.(); onClick(); });
  return btn;
}

function filterPanelCountPackPlayable(pack, isPlayable) {
  const items = Array.isArray(pack?.channels) ? pack.channels : [];
  return typeof isPlayable === "function" ? items.filter(isPlayable).length : items.length;
}

function filterPanelCountByRegion(channels, starterPacks, isPlayable) {
  const counts = new Map();
  for (const ch of channels || []) {
    const rid = classifyChannelRegion(ch);
    counts.set(rid, (counts.get(rid) || 0) + 1);
  }
  for (const pack of starterPacks || []) {
    const rid = pack?.id ? regionForPackId(pack.id) : null;
    if (rid && !counts.has(rid)) {
      const n = filterPanelCountPackPlayable(pack, isPlayable);
      if (n > 0) { counts.set(rid, n); }
    }
  }
  return counts;
}

function filterPanelScopedChannels(opts, activeRegion) {
  const all = opts.getChannels ? opts.getChannels() : [];
  const packs = opts.getStarterPacks ? opts.getStarterPacks() : [];
  const home = opts.getHomeRegions ? opts.getHomeRegions() : new Set(DEFAULT_HOME_REGIONS);
  if (activeRegion === "all") {
    return all.filter((ch) => home.has(classifyChannelRegion(ch)));
  }
  const direct = all.filter((ch) => classifyChannelRegion(ch) === activeRegion);
  if (direct.length) { return direct; }
  const pid = packIdForRegion(activeRegion);
  const pack = pid ? packs.find((p) => p.id === pid) : null;
  if (!pack || !Array.isArray(pack.channels)) { return []; }
  return typeof opts.isPlayable === "function" ? pack.channels.filter(opts.isPlayable) : pack.channels;
}

function filterPanelBuildHeader(lang, filteredCount, hasActive, onReset, onClose) {
  const head = filterPanelNode("div", "filter-pop-head");
  const titleWrap = filterPanelNode("div", "filter-pop-title-wrap");
  const ico = createIconSvg("filter", "ktv-ico filter-pop-ico");
  const h2 = filterPanelNode("h2", "", t(lang, "filtersTitle"));
  const badge = filterPanelNode("span", "filter-pop-total", `${filteredCount} ${t(lang, "channelsCount")}`);
  if (ico) { titleWrap.appendChild(ico); }
  titleWrap.append(h2, badge);

  const actions = filterPanelNode("div", "filter-pop-head-actions");
  if (hasActive) {
    const resetBtn = filterPanelNode("button", "action-btn filter-pop-reset", t(lang, "filtersReset"));
    resetBtn.type = "button";
    resetBtn.addEventListener("click", (evt) => { evt?.stopPropagation?.(); onReset(); });
    actions.appendChild(resetBtn);
  }
  const closeBtn = filterPanelNode("button", "icon-pill-btn compact-icon-btn");
  closeBtn.type = "button";
  ktvIconSetButton(closeBtn, "close", "", { iconOnly: true, title: t(lang, "closeBtn"), ariaLabel: t(lang, "closeBtn") });
  closeBtn.addEventListener("click", (evt) => { evt?.stopPropagation?.(); onClose(); });
  actions.appendChild(closeBtn);
  head.append(titleWrap, actions);
  return head;
}

function filterPanelBuildHomeHero(lang, st, homeRegions, counts, opts) {
  const box = filterPanelNode("div", "filter-home-hero");
  const homeTotal = homeRegions.reduce((sum, r) => sum + (counts.get(r) || 0), 0);
  const isAllHome = st.region === "all" && st.topic === "all" && !st.favoritesOnly;
  const heroBtn = filterPanelNode("button", isAllHome ? "filter-home-all-btn active" : "filter-home-all-btn");
  heroBtn.type = "button";
  heroBtn.dataset.filterRegion = "all";
  heroBtn.setAttribute("aria-pressed", String(isAllHome));
  const copy = filterPanelNode("span", "filter-home-all-copy");
  copy.append(
    filterPanelNode("strong", "filter-home-all-title", t(lang, "filtersAllHome")),
    filterPanelNode("span", "filter-home-all-sub", homeRegions.map((r) => categoryLabel(lang, r)).join(" · "))
  );
  const cnt = filterPanelNode("span", "filter-card-count", String(homeTotal));
  cnt.setAttribute("dir", "ltr");
  heroBtn.append(copy, cnt);
  heroBtn.addEventListener("click", (evt) => { evt?.stopPropagation?.(); opts.onResetFilters?.(); });

  const quickRow = filterPanelNode("div", "filter-quick-actions");
  const favLabel = st.favoritesCount > 0 ? `★ ${t(lang, "favoritesOnly")} (${st.favoritesCount})` : `★ ${t(lang, "favoritesOnly")}`;
  quickRow.appendChild(filterPanelChip(favLabel, st.favoritesOnly, () => opts.onToggleFavorites?.(), "filter-quick-btn", "favorites"));

  const custBtn = filterPanelNode("button", "filter-link-btn", t(lang, "filtersCustomizeHome"));
  custBtn.type = "button";
  custBtn.addEventListener("click", (evt) => { evt?.stopPropagation?.(); opts.onCustomizeHome?.(); });
  const worldBtn = filterPanelNode("button", "filter-link-btn", t(lang, "filtersExploreWorld"));
  worldBtn.type = "button";
  worldBtn.addEventListener("click", (evt) => { evt?.stopPropagation?.(); opts.onExploreWorld?.(); });
  quickRow.append(custBtn, worldBtn);
  box.append(heroBtn, quickRow);
  return box;
}

function filterPanelBuildRegionCard(rid, ctx) {
  const active = ctx.activeRegion === rid && !ctx.favoritesOnly;
  const btn = filterPanelNode("button", `filter-region-card${ctx.isHome ? " is-home" : ""}${active ? " active" : ""}`);
  btn.dataset.filterRegion = rid;
  btn.setAttribute("aria-pressed", String(active));
  const nameWrap = filterPanelNode("span", "filter-region-name");
  if (ctx.isHome) {
    const dot = filterPanelNode("span", "filter-home-dot");
    dot.setAttribute("aria-hidden", "true");
    nameWrap.appendChild(dot);
  }
  const label = rid === ctx.mainRegion ? `★ ${categoryLabel(ctx.lang, rid)}` : categoryLabel(ctx.lang, rid);
  btn.dataset.regionSearch = normalizeForSearch(`${rid} ${categoryLabel(ctx.lang, rid)}`);
  nameWrap.appendChild(filterPanelNode("bdi", "", label));
  const cnt = filterPanelNode("span", "filter-card-count", String(ctx.counts.get(rid) || 0));
  cnt.setAttribute("dir", "ltr");
  btn.append(nameWrap, cnt);
  btn.addEventListener("click", (evt) => { evt?.stopPropagation?.(); ctx.onSelectRegion(active ? "all" : rid); });
  return btn;
}

function filterPanelBuildRegionSection(title, regions, ctx) {
  if (!regions.length) { return null; }
  const sec = filterPanelNode("section", "filter-sec");
  sec.dataset.filterRegionSec = "1";
  sec.appendChild(filterPanelNode("h3", "filter-sec-title", title));
  const grid = filterPanelNode("div", ctx.isHome ? "filter-region-grid" : "filter-region-grid is-other-grid");
  for (const rid of regions) { grid.appendChild(filterPanelBuildRegionCard(rid, ctx)); }
  sec.appendChild(grid);
  return sec;
}

function filterPanelBuildTopicsSection(lang, scopedChannels, activeTopic, onSelectTopic) {
  const counts = new Map();
  for (const ch of scopedChannels) {
    if (ch?.category && !FILTER_PANEL_REGION_SET.has(ch.category)) {
      counts.set(ch.category, (counts.get(ch.category) || 0) + 1);
    }
  }
  const ordered = FILTER_PANEL_TOPIC_ORDER.filter((c) => counts.has(c));
  const extras = [...counts.keys()].filter((c) => !FILTER_PANEL_TOPIC_ORDER.includes(c)).sort();
  const topics = [...ordered, ...extras];
  if (!topics.length) { return null; }
  const sec = filterPanelNode("section", "filter-sec");
  sec.appendChild(filterPanelNode("h3", "filter-sec-title", t(lang, "filtersTopicsTitle")));
  const wrap = filterPanelNode("div", "filter-topic-grid");
  wrap.appendChild(filterPanelChip(t(lang, "filtersAllTopics"), activeTopic === "all", () => onSelectTopic("all"), "filter-topic-pill", "topic-all"));
  for (const topic of topics) {
    const label = `${categoryLabel(lang, topic)} (${counts.get(topic)})`;
    wrap.appendChild(filterPanelChip(label, activeTopic === topic, () => onSelectTopic(activeTopic === topic ? "all" : topic), "filter-topic-pill", `topic-${topic}`));
  }
  sec.appendChild(wrap);
  return sec;
}

function filterPanelBuildDialectSection(lang, st, opts) {
  const sec = filterPanelNode("section", "filter-sec");
  sec.appendChild(filterPanelNode("h3", "filter-sec-title", t(lang, "filtersDialectTitle")));
  const wrap = filterPanelNode("div", "filter-topic-grid");
  if (!isNonKurdishRegion(st.region)) {
    for (const [val, key] of FILTER_PANEL_DIALECTS) {
      wrap.appendChild(filterPanelChip(t(lang, key), st.dialect === val, () => opts.onSelectDialect?.(val), "filter-topic-pill", `dialect-${val}`));
    }
  }
  wrap.appendChild(filterPanelChip(t(lang, "browserReadyOnly"), st.browserReadyOnly, () => opts.onToggleWebOnly?.(), "filter-topic-pill", "web-only"));
  sec.appendChild(wrap);
  return sec;
}

function filterPanelHasActiveFilters(st) {
  return st.region !== "all" || st.topic !== "all" || st.dialect !== "all" || st.favoritesOnly || st.browserReadyOnly;
}

function filterPanelAppendOptional(parent, node) {
  if (node) { parent.appendChild(node); }
}

const FILTER_PANEL_IMPORTED_LABELS = {
  en: "Imported Countries & Lists",
  kmr: "Welat & Lîsteyên Têxistî",
  ckb: "وڵات و لیستە هاوردەکراوەکان",
};

const FILTER_PANEL_SEARCH_PLACEHOLDER = {
  en: "Filter regions & countries (e.g. Estonia, Pakistan, USA)…",
  kmr: "Herêm û welatan fîltre bike (mînak: Estonia, Pakistan)…",
  ckb: "فلتەری هەرێم و وڵاتان (نموونە: Estonia, Pakistan)…",
};

function filterPanelApplyRegionSearch(bodyEl, rawQuery) {
  const q = normalizeForSearch(rawQuery || "");
  const secs = bodyEl?.querySelectorAll ? bodyEl.querySelectorAll('[data-filter-region-sec="1"]') : [];
  for (const sec of secs) {
    let visible = 0;
    const cards = sec.querySelectorAll ? sec.querySelectorAll("[data-region-search]") : [];
    for (const card of cards) {
      const hit = !q || String(card.dataset.regionSearch || "").includes(q);
      card.hidden = !hit;
      if (hit) { visible += 1; }
    }
    sec.hidden = visible === 0;
  }
}

function filterPanelBuildQuickSearch(lang, bodyEl, ctrl) {
  const wrap = filterPanelNode("div", "filter-pop-search-wrap");
  const input = filterPanelNode("input", "search-input filter-pop-search-input");
  input.type = "search";
  input.autocomplete = "off";
  input.value = ctrl.regionQuery || "";
  input.placeholder = FILTER_PANEL_SEARCH_PLACEHOLDER[lang] || FILTER_PANEL_SEARCH_PLACEHOLDER.en;
  input.setAttribute("aria-label", input.placeholder);
  input.addEventListener("input", () => {
    ctrl.regionQuery = input.value;
    filterPanelApplyRegionSearch(bodyEl, ctrl.regionQuery);
  });
  wrap.appendChild(input);
  return wrap;
}

function filterPanelBuildBody(lang, st, opts, ctrl) {
  const channels = opts.getChannels ? opts.getChannels() : [];
  const packs = opts.getStarterPacks ? opts.getStarterPacks() : [];
  const homeSet = opts.getHomeRegions ? opts.getHomeRegions() : new Set(DEFAULT_HOME_REGIONS);
  const mainRegion = normalizeMainRegion(opts.getMainRegion ? opts.getMainRegion() : "kurdish");
  const allRegions = listAllAvailableRegionIds(channels, packs, mainRegion);
  const homeRegions = allRegions.filter((r) => homeSet.has(r));
  const importedOther = allRegions.filter((r) => !homeSet.has(r) && isDynamicWorldGroupId(r));
  const builtinOther = allRegions.filter((r) => !homeSet.has(r) && !isDynamicWorldGroupId(r));
  const counts = filterPanelCountByRegion(channels, packs, opts.isPlayable);

  const body = filterPanelNode("div", "filter-pop-body");
  body.appendChild(filterPanelBuildHomeHero(lang, st, homeRegions, counts, opts));
  if (allRegions.length > 8) {
    body.appendChild(filterPanelBuildQuickSearch(lang, body, ctrl));
  }
  const rCtx = { lang, activeRegion: st.region, favoritesOnly: st.favoritesOnly, mainRegion, counts, onSelectRegion: (r) => opts.onSelectRegion?.(r, true) };
  filterPanelAppendOptional(body, filterPanelBuildRegionSection(t(lang, "filtersHomeTitle"), homeRegions, { ...rCtx, isHome: true }));
  filterPanelAppendOptional(body, filterPanelBuildRegionSection(FILTER_PANEL_IMPORTED_LABELS[lang] || FILTER_PANEL_IMPORTED_LABELS.en, importedOther, { ...rCtx, isHome: true }));
  filterPanelAppendOptional(body, filterPanelBuildRegionSection(t(lang, "filtersOtherTitle"), builtinOther, { ...rCtx, isHome: false }));
  filterPanelAppendOptional(body, filterPanelBuildTopicsSection(lang, filterPanelScopedChannels(opts, st.region), st.topic, (top) => opts.onSelectTopic?.(top)));
  body.appendChild(filterPanelBuildDialectSection(lang, st, opts));
  if (ctrl.regionQuery) { filterPanelApplyRegionSearch(body, ctrl.regionQuery); }
  return body;
}

function filterPanelRenderDom(popoverEl, opts, closeFn, ctrl) {
  const lang = opts.getLang ? opts.getLang() : "en";
  const st = opts.getFilterState();
  const filteredCount = opts.getFilteredCount ? opts.getFilteredCount() : 0;
  const head = filterPanelBuildHeader(lang, filteredCount, filterPanelHasActiveFilters(st), () => opts.onResetFilters?.(), closeFn);
  const body = filterPanelBuildBody(lang, st, opts, ctrl);
  const foot = filterPanelNode("div", "filter-pop-foot");
  const doneBtn = filterPanelNode("button", "pill-btn active filter-pop-done", `${t(lang, "filtersDone")} · ${filteredCount} ${t(lang, "channelsCount")}`);
  doneBtn.addEventListener("click", (evt) => { evt?.stopPropagation?.(); closeFn(); });
  foot.appendChild(doneBtn);
  popoverEl.setAttribute("aria-label", t(lang, "filtersTitle"));
  popoverEl.replaceChildren(head, body, foot);
}

function filterPanelBindOutsideDismiss(popoverEl, triggerEl, isOpenFn, closeFn) {
  if (typeof document === "undefined" || !document.addEventListener) { return; }
  document.addEventListener("click", (evt) => {
    if (!isOpenFn()) { return; }
    if (!popoverEl?.contains?.(evt.target) && !triggerEl?.contains?.(evt.target)) { closeFn(); }
  });
}

function filterPanelSetOpenState(ctrl, nextOpen) {
  ctrl.isOpen = nextOpen;
  if (ctrl.popoverEl) {
    ctrl.popoverEl.hidden = !nextOpen;
    if (!nextOpen) { ctrl.popoverEl.replaceChildren(); }
  }
  ctrl.triggerEl?.setAttribute?.("aria-expanded", String(nextOpen));
  if (nextOpen) {
    ctrl.opts.onBeforeOpen?.();
    ctrl.focusMgr.capture();
    ctrl.render();
    document.addEventListener("keydown", ctrl.onKeydown);
    modalA11yGetFocusable(ctrl.popoverEl)[0]?.focus?.();
    return true;
  }
  if (!nextOpen) { ctrl.regionQuery = ""; }
  document.removeEventListener("keydown", ctrl.onKeydown);
  ctrl.focusMgr.restore(ctrl.triggerEl);
  return true;
}

function filterPanelHandleKey(ctrl, evt, closeFn) {
  if (!ctrl.isOpen) { return; }
  if (evt.key === "Escape") { evt.preventDefault?.(); closeFn(); return; }
  modalA11yTrapFocus(evt, ctrl.popoverEl);
}

/**
 * Create the floating structured Filter Panel controller (`#filter-popover`).
 */
export function filterPanelCreateController(opts = {}) {
  const ctrl = { popoverEl: opts.popoverEl || null, triggerEl: opts.triggerEl || null, opts, focusMgr: modalA11yCreateFocusManager(), isOpen: false, regionQuery: "" };
  const close = () => (ctrl.isOpen ? filterPanelSetOpenState(ctrl, false) : false);
  ctrl.render = () => { if (ctrl.isOpen && ctrl.popoverEl) { filterPanelRenderDom(ctrl.popoverEl, opts, close, ctrl); } };
  ctrl.onKeydown = (evt) => filterPanelHandleKey(ctrl, evt, close);
  const open = () => { if (ctrl.popoverEl && !ctrl.isOpen) { filterPanelSetOpenState(ctrl, true); } };
  const toggle = () => (ctrl.isOpen ? close() : open());
  ctrl.popoverEl?.addEventListener("click", (evt) => evt?.stopPropagation?.());
  ctrl.triggerEl?.addEventListener("click", (evt) => { evt?.stopPropagation?.(); toggle(); });
  filterPanelBindOutsideDismiss(ctrl.popoverEl, ctrl.triggerEl, () => ctrl.isOpen, close);
  return { open, close, toggle, render: ctrl.render, isOpen: () => ctrl.isOpen };
}

function filterPanelIsDefaultHome(homeSet) {
  return homeSet.size === DEFAULT_HOME_REGIONS.length && DEFAULT_HOME_REGIONS.every((r) => homeSet.has(r));
}

function filterPanelBuildHomeToggle(rid, ctx) {
  const checked = ctx.homeSet.has(rid);
  const lockedLast = checked && ctx.homeSet.size <= 1;
  const btn = filterPanelNode("button", checked ? "home-region-toggle is-checked" : "home-region-toggle");
  btn.dataset.homeRegion = rid;
  btn.disabled = lockedLast;
  btn.setAttribute("role", "checkbox");
  btn.setAttribute("aria-checked", String(checked));

  const checkBox = filterPanelNode("span", "home-region-box");
  const checkSvg = checked ? createIconSvg("check", "ktv-ico home-check-ico") : null;
  if (checkSvg) { checkBox.appendChild(checkSvg); }
  const cntEl = filterPanelNode("span", "home-region-count", String(ctx.counts.get(rid) || 0));
  cntEl.setAttribute("dir", "ltr");
  btn.append(checkBox, filterPanelNode("bdi", "home-region-name", categoryLabel(ctx.lang, rid)), cntEl);
  btn.addEventListener("click", (evt) => {
    evt?.stopPropagation?.();
    if (!lockedLast) { ctx.onToggle?.(rid, !checked); }
  });
  return btn;
}

/**
 * Render the Settings multi-select toggle grid configuring which regions appear in "All".
 */
export function filterPanelRenderHomeRegionsSettings(containerEl, opts) {
  if (!containerEl) { return; }
  const lang = opts.lang || "en";
  const homeSet = opts.homeRegions instanceof Set ? opts.homeRegions : new Set(normalizeHomeRegions(opts.homeRegions));
  const allRegions = listAllAvailableRegionIds(opts.channels || [], opts.starterPacks || [], normalizeMainRegion(opts.mainRegion));
  const counts = filterPanelCountByRegion(opts.channels || [], opts.starterPacks || [], opts.isPlayable);

  const frag = document.createDocumentFragment();
  const noteRow = filterPanelNode("div", "home-regions-meta");
  noteRow.appendChild(filterPanelNode("span", "settings-hint", t(lang, "settingsHomeRegionsHint")));
  if (!filterPanelIsDefaultHome(homeSet)) {
    const resetBtn = filterPanelNode("button", "filter-link-btn home-regions-reset", t(lang, "settingsHomeRegionsReset"));
    resetBtn.addEventListener("click", (evt) => { evt?.stopPropagation?.(); opts.onResetDefault?.(); });
    noteRow.appendChild(resetBtn);
  }
  frag.appendChild(noteRow);

  const grid = filterPanelNode("div", "home-regions-grid");
  const ctx = { lang, homeSet, counts, onToggle: opts.onToggleHomeRegion };
  for (const rid of allRegions) { grid.appendChild(filterPanelBuildHomeToggle(rid, ctx)); }
  frag.appendChild(grid);
  containerEl.replaceChildren(frag);
}
