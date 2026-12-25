/**
 * Bilingual Schedule & "On Now" EPG Drawer (`#epg-drawer`, direct child of `<body>`,
 * z-index: 56 so it renders cleanly above Samsung Tizen #av-player z-index: 45).
 * Surfaces all 89 trilingual `<desc>` descriptions across EPG-equipped channels.
 * Unique top-level prefix (`epgGuide*`) for single-IIFE Tizen 5.0 bundling.
 */

import { normalizeSoraniDisplay } from "./normalize.js";
import { channelDisplayName, t } from "./i18n.js";
import {
  buildEpgTimeGridData,
  computeProgrammeProgress,
  epgFormatNowSnippet,
  epgGetNowProgress,
  formatLocalTime,
  getChannelUpcoming,
  getOnNowSnapshot,
  parseXmltvDocument,
  pickLocalizedField,
} from "./epg.js";
import { createChannelCrest } from "./channel-grid.js";
import { ktvIconSetButton } from "./icons.js";

/** Thin EPG helpers exposed for orchestrator import-budget cleanliness. */
export function epgGuideParseXmltv(xml) { return parseXmltvDocument(xml); }
export function epgGuideFormatNow(map, id, lang) { return epgFormatNowSnippet(map, id, lang); }
export function epgGuideGetProgress(map, id) { return epgGetNowProgress(map, id); }
import {
  modalA11yBindTablist,
  modalA11yCreateFocusManager,
  modalA11yGetFocusable,
  modalA11yTrapFocus,
} from "./modal-a11y.js";

function epgGuideTimeBdi(startMs, stopMs) {
  const bdi = document.createElement("bdi");
  bdi.className = "epg-card-time";
  bdi.setAttribute("dir", "ltr");
  bdi.textContent = `${formatLocalTime(startMs)}–${formatLocalTime(stopMs)}`;
  return bdi;
}

function epgGuideProgressBar(pct) {
  const bar = document.createElement("progress");
  bar.className = "epg-progress";
  bar.max = 100;
  bar.value = pct;
  return bar;
}

function epgGuideBuildScheduleCard(item, lang, nowMs) {
  const isNow = item.startMs <= nowMs && nowMs < item.stopMs;
  const card = document.createElement("article");
  card.className = isNow ? "epg-card is-now" : "epg-card";

  const head = document.createElement("div");
  head.className = "epg-card-head";
  head.appendChild(epgGuideTimeBdi(item.startMs, item.stopMs));
  if (isNow) {
    const liveBadge = document.createElement("span");
    liveBadge.className = "row-badge badge-yt";
    liveBadge.textContent = t(lang, "liveBadge");
    head.appendChild(liveBadge);
  }
  card.appendChild(head);

  const titleEl = document.createElement("div");
  titleEl.className = "epg-card-title";
  titleEl.textContent = normalizeSoraniDisplay(pickLocalizedField(item.titles, lang));
  card.appendChild(titleEl);

  const desc = pickLocalizedField(item.descs, lang);
  if (desc) {
    const descEl = document.createElement("p");
    descEl.className = "epg-card-desc";
    descEl.textContent = normalizeSoraniDisplay(desc);
    card.appendChild(descEl);
  }
  if (isNow) {
    const pct = computeProgrammeProgress(item, nowMs);
    if (pct !== null) {
      card.appendChild(epgGuideProgressBar(pct));
    }
  }
  return card;
}

function epgGuideBuildOnNowCard(entry, lang, onSelect) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "epg-card epg-card-btn is-now";
  btn.dataset.channelId = entry.channel.id;

  const head = document.createElement("div");
  head.className = "epg-card-head";
  const chName = document.createElement("strong");
  chName.textContent = normalizeSoraniDisplay(channelDisplayName(entry.channel, lang));
  head.append(chName, epgGuideTimeBdi(entry.now.startMs, entry.now.stopMs));
  btn.appendChild(head);

  const titleEl = document.createElement("div");
  titleEl.className = "epg-card-title";
  titleEl.textContent = normalizeSoraniDisplay(pickLocalizedField(entry.now.titles, lang));
  btn.appendChild(titleEl);

  const desc = pickLocalizedField(entry.now.descs, lang);
  if (desc) {
    const descEl = document.createElement("p");
    descEl.className = "epg-card-desc";
    descEl.textContent = normalizeSoraniDisplay(desc);
    btn.appendChild(descEl);
  }
  if (entry.progress !== null) {
    btn.appendChild(epgGuideProgressBar(entry.progress));
  }
  btn.addEventListener("click", () => onSelect(entry.channel));
  return btn;
}

function epgGuideRenderChannelTab(bodyEl, state, opts, nowMs, switchToOnNow) {
  const lang = opts.getLang();
  const active = opts.getActiveChannel();
  const upcoming = active ? getChannelUpcoming(opts.getEpgByChannel().get(active.id), nowMs, 16) : [];
  if (!upcoming.length) {
    const msg = document.createElement("p");
    msg.className = "ktv-muted";
    msg.textContent = t(lang, "epgNoChannelGuide");
    const cta = document.createElement("button");
    cta.type = "button";
    cta.className = "pill-btn active";
    cta.textContent = t(lang, "epgViewOnNow");
    cta.addEventListener("click", switchToOnNow);
    bodyEl.append(msg, cta);
    return;
  }
  for (const item of upcoming) {
    bodyEl.appendChild(epgGuideBuildScheduleCard(item, lang, nowMs));
  }
}

function epgGuideRenderOnNowTab(bodyEl, opts, nowMs, closeAndSelect) {
  const lang = opts.getLang();
  const snapshot = getOnNowSnapshot(opts.getEpgByChannel(), opts.getChannels(), nowMs);
  if (!snapshot.length) {
    const msg = document.createElement("p");
    msg.className = "ktv-muted";
    msg.textContent = t(lang, "epgNoOnNow");
    bodyEl.appendChild(msg);
    return;
  }
  for (const entry of snapshot) {
    bodyEl.appendChild(epgGuideBuildOnNowCard(entry, lang, closeAndSelect));
  }
}

function epgGuideRenderGridDetail(detailEl, selected, lang, onWatch) {
  if (!selected) {
    detailEl.hidden = true;
    detailEl.replaceChildren();
    return;
  }
  const { channel, prog } = selected;
  detailEl.hidden = false;
  const info = document.createElement("div");
  info.className = "epg-grid-detail-copy";
  const top = document.createElement("div");
  top.className = "epg-grid-detail-top";
  const chTitle = document.createElement("strong");
  chTitle.textContent = normalizeSoraniDisplay(channelDisplayName(channel, lang));
  top.append(chTitle, epgGuideTimeBdi(prog.startMs, prog.stopMs));

  const showTitle = document.createElement("div");
  showTitle.className = "epg-card-title";
  showTitle.textContent = normalizeSoraniDisplay(pickLocalizedField(prog.titles, lang));
  info.append(top, showTitle);

  const desc = pickLocalizedField(prog.descs, lang);
  if (desc) {
    const p = document.createElement("p");
    p.className = "epg-card-desc";
    p.textContent = normalizeSoraniDisplay(desc);
    info.appendChild(p);
  }
  const watchBtn = document.createElement("button");
  watchBtn.type = "button";
  watchBtn.className = "pill-btn active";
  ktvIconSetButton(watchBtn, "play", t(lang, "epgWatchBtn"));
  watchBtn.addEventListener("click", () => onWatch(channel));
  detailEl.replaceChildren(info, watchBtn);
}

function epgGuideBuildTimeHeader(gridData, lang) {
  const headRow = document.createElement("div");
  headRow.className = "epg-grid-row epg-grid-header-row";
  const corner = document.createElement("div");
  corner.className = "epg-grid-ch-cell epg-grid-corner";
  corner.textContent = t(lang, "epgNowLabel");

  const track = document.createElement("div");
  track.className = "epg-grid-track epg-grid-time-axis";
  for (const h of gridData.hourHeaders) {
    const slot = document.createElement("span");
    slot.className = "epg-time-slot";
    slot.dataset.gs = String(h.col);
    slot.dataset.gw = String(h.span);
    slot.setAttribute("dir", "ltr");
    slot.textContent = h.label;
    track.appendChild(slot);
  }
  const needle = document.createElement("span");
  needle.className = "epg-now-needle";
  needle.dataset.gs = String(gridData.nowCol);
  needle.setAttribute("aria-hidden", "true");
  track.appendChild(needle);
  headRow.append(corner, track);
  return headRow;
}

function epgGuideIsSameProg(selected, channelId, prog) {
  return Boolean(selected && selected.channel?.id === channelId && selected.prog?.startMs === prog?.startMs);
}

function epgGuideBuildGridRow(rowData, gridCtx) {
  const { nowCol, lang, selectedProg, onSelectBlock, onWatchChannel } = gridCtx;
  const row = document.createElement("div");
  row.className = "epg-grid-row";
  const chBtn = document.createElement("button");
  chBtn.type = "button";
  chBtn.className = "epg-grid-ch-cell epg-grid-ch-btn";
  const primary = normalizeSoraniDisplay(channelDisplayName(rowData.channel, lang));
  const chLabel = document.createElement("bdi");
  chLabel.className = "epg-grid-ch-name";
  chLabel.textContent = primary;
  chBtn.append(createChannelCrest(rowData.channel, primary, "epg-grid-crest"), chLabel);
  chBtn.addEventListener("click", () => onWatchChannel(rowData.channel));

  const track = document.createElement("div");
  track.className = "epg-grid-track";
  for (const blk of rowData.blocks) {
    const btn = document.createElement("button");
    btn.type = "button";
    const isSel = epgGuideIsSameProg(selectedProg, rowData.channel.id, blk.prog);
    btn.className = `epg-grid-block${blk.isNow ? " is-now" : ""}${isSel ? " is-selected" : ""}`;
    btn.dataset.gs = String(blk.startCol);
    btn.dataset.gw = String(blk.spanCols);
    const titleEl = document.createElement("bdi");
    titleEl.className = "epg-grid-block-title";
    titleEl.textContent = normalizeSoraniDisplay(pickLocalizedField(blk.prog.titles, lang));
    const timeEl = document.createElement("bdi");
    timeEl.className = "epg-grid-block-time";
    timeEl.setAttribute("dir", "ltr");
    timeEl.textContent = formatLocalTime(blk.prog.startMs);
    btn.append(titleEl, timeEl);
    btn.addEventListener("click", () => onSelectBlock({ channel: rowData.channel, prog: blk.prog }, btn));
    track.appendChild(btn);
  }
  const needle = document.createElement("span");
  needle.className = "epg-now-needle";
  needle.dataset.gs = String(nowCol);
  needle.setAttribute("aria-hidden", "true");
  track.appendChild(needle);
  row.append(chBtn, track);
  return row;
}

function epgGuideRenderGridTab(bodyEl, guideState, opts, nowMs, closeAndSelect) {
  const lang = opts.getLang();
  const gridData = buildEpgTimeGridData(opts.getEpgByChannel(), opts.getChannels(), nowMs, 4);
  if (!gridData.rows.length) {
    const msg = document.createElement("p");
    msg.className = "ktv-muted";
    msg.textContent = t(lang, "epgNoOnNow");
    bodyEl.appendChild(msg);
    return;
  }
  const detailEl = document.createElement("div");
  detailEl.className = "epg-grid-detail";
  epgGuideRenderGridDetail(detailEl, guideState.selectedGridProg, lang, closeAndSelect);

  const wrap = document.createElement("div");
  wrap.className = "epg-grid-wrap";
  const matrix = document.createElement("div");
  matrix.className = "epg-grid-matrix";
  matrix.appendChild(epgGuideBuildTimeHeader(gridData, lang));
  const onSelectBlock = (picked, clickedBtn) => {
    guideState.selectedGridProg = picked;
    for (const el of matrix.querySelectorAll?.(".epg-grid-block") || []) {
      el.classList?.remove("is-selected");
    }
    clickedBtn?.classList?.add("is-selected");
    epgGuideRenderGridDetail(detailEl, picked, lang, closeAndSelect);
  };
  for (const rowData of gridData.rows) {
    matrix.appendChild(
      epgGuideBuildGridRow(rowData, {
        nowCol: gridData.nowCol, lang, selectedProg: guideState.selectedGridProg,
        onSelectBlock, onWatchChannel: closeAndSelect,
      })
    );
  }
  wrap.appendChild(matrix);
  bodyEl.append(detailEl, wrap);
}

function epgGuideBuildTabs(activeTab, lang, onSwitchTab) {
  const tabs = document.createElement("div");
  tabs.className = "drawer-tabs drawer-tabs-3";
  const defs = [
    ["channel", t(lang, "epgTabChannel")],
    ["onNow", t(lang, "epgTabOnNow")],
    ["grid", t(lang, "epgGridTab")],
  ];
  for (const [id, label] of defs) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = activeTab === id ? "pill-btn active" : "pill-btn";
    btn.dataset.tabId = id;
    btn.setAttribute("role", "tab");
    btn.setAttribute("aria-selected", String(activeTab === id));
    btn.setAttribute("tabindex", activeTab === id ? "0" : "-1");
    btn.textContent = label;
    btn.addEventListener("click", () => onSwitchTab(id));
    tabs.appendChild(btn);
  }
  modalA11yBindTablist(tabs, onSwitchTab);
  return tabs;
}

function epgGuideRenderDrawer(drawerEl, guideState, opts, nowMs, actions) {
  if (!drawerEl || !guideState.isOpen) {
    return;
  }
  const lang = opts.getLang();
  const active = opts.getActiveChannel();
  if (guideState.activeTab === "grid") {
    drawerEl.classList?.add("is-wide-grid");
  } else {
    drawerEl.classList?.remove("is-wide-grid");
  }
  const head = document.createElement("div");
  head.className = "drawer-head";
  const h2 = document.createElement("h2");
  h2.textContent = guideState.activeTab === "channel" && active
    ? normalizeSoraniDisplay(channelDisplayName(active, lang))
    : t(lang, "epgGuideTitle");
  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.className = "action-btn";
  ktvIconSetButton(closeBtn, "close", t(lang, "closeBtn"));
  closeBtn.addEventListener("click", actions.close);
  head.append(h2, closeBtn);

  const tabs = epgGuideBuildTabs(guideState.activeTab, lang, actions.switchTab);
  const body = document.createElement("div");
  body.className = "drawer-body";
  body.setAttribute("role", "tabpanel");
  if (guideState.activeTab === "channel") {
    epgGuideRenderChannelTab(body, guideState, opts, nowMs, () => actions.switchTab("onNow"));
  } else if (guideState.activeTab === "grid") {
    epgGuideRenderGridTab(body, guideState, opts, nowMs, actions.selectChannel);
  } else {
    epgGuideRenderOnNowTab(body, opts, nowMs, actions.selectChannel);
  }
  drawerEl.setAttribute("aria-label", t(lang, "epgGuideTitle"));
  drawerEl.replaceChildren(head, tabs, body);
}

function epgGuideDefaultTab(opts, nowMs) {
  const active = opts.getActiveChannel();
  if (!active) {
    return "onNow";
  }
  const upcoming = getChannelUpcoming(opts.getEpgByChannel().get(active.id), nowMs, 1);
  return upcoming.length > 0 ? "channel" : "onNow";
}

function epgGuideHandleKeydown(event, guideState, drawerEl, onClose) {
  if (!guideState.isOpen) {
    return;
  }
  if (event.key === "Escape") {
    event.preventDefault?.();
    onClose();
    return;
  }
  modalA11yTrapFocus(event, drawerEl);
}

/**
 * Create the Bilingual Schedule & "On Now" drawer controller.
 */
export function epgGuideCreateController(opts) {
  const drawerEl = opts.drawerEl;
  const focusMgr = modalA11yCreateFocusManager();
  const guideState = { isOpen: false, activeTab: "onNow", selectedGridProg: null };
  const getNowMs = () => (typeof opts.getNowMs === "function" ? opts.getNowMs() : Date.now());
  const onKeydown = (event) => epgGuideHandleKeydown(event, guideState, drawerEl, close);

  const close = () => {
    if (!guideState.isOpen) { return; }
    guideState.isOpen = false;
    guideState.selectedGridProg = null;
    drawerEl.hidden = true;
    drawerEl.classList?.remove("is-wide-grid");
    drawerEl.replaceChildren();
    document.removeEventListener("keydown", onKeydown);
    focusMgr.restore(opts.triggerEl);
  };
  const actions = {
    close,
    switchTab: (nextTab) => {
      guideState.activeTab = nextTab;
      render();
      drawerEl?.querySelector?.(`[data-tab-id="${nextTab}"]`)?.focus?.();
    },
    selectChannel: (ch) => { close(); opts.onSelectChannel?.(ch); },
  };
  const render = () => epgGuideRenderDrawer(drawerEl, guideState, opts, getNowMs(), actions);
  const open = (preferredTab) => {
    if (!drawerEl) { return; }
    const alreadyOpen = guideState.isOpen;
    if (!alreadyOpen) { focusMgr.capture(); }
    guideState.activeTab = preferredTab || epgGuideDefaultTab(opts, getNowMs());
    guideState.isOpen = true;
    drawerEl.hidden = false;
    render();
    if (alreadyOpen) { return; }
    document.addEventListener("keydown", onKeydown);
    modalA11yGetFocusable(drawerEl)[0]?.focus?.();
  };
  return {
    open, close, refresh: render,
    toggle: () => (guideState.isOpen ? close() : open()),
    isOpen: () => guideState.isOpen,
    getActiveTab: () => guideState.activeTab,
  };
}
