/**
 * Shared accessible dialog focus trap, focus restoration, and RTL-aware
 * WAI-ARIA tablist keyboard navigation.
 * Unique top-level prefix (`modalA11y*`) for single-IIFE Tizen 5.0 bundling.
 */

const MODAL_A11Y_FOCUSABLE_SELECTOR = [
  "button",
  "[href]",
  "input",
  "select",
  "textarea",
  "[tabindex]",
].join(",");

function modalA11yIsVisibleFocusable(el) {
  if (!el || el.disabled || el.hidden || el.closest?.("[hidden]")) {
    return false;
  }
  const tabIndex = el.getAttribute?.("tabindex");
  if (tabIndex === "-1") {
    return false;
  }
  return typeof el.focus === "function";
}

/**
 * Collect keyboard-focusable elements inside a dialog or drawer container.
 */
export function modalA11yGetFocusable(container) {
  if (!container?.querySelectorAll) {
    return [];
  }
  return [...container.querySelectorAll(MODAL_A11Y_FOCUSABLE_SELECTOR)].filter(modalA11yIsVisibleFocusable);
}

const MODAL_A11Y_NATIVE_ARROW_TAGS = new Set(["INPUT", "SELECT", "TEXTAREA"]);

function modalA11yStepVertical(event, container) {
  if (event.key !== "ArrowDown" && event.key !== "ArrowUp") {
    return false;
  }
  const active = typeof document !== "undefined" ? document.activeElement : null;
  if (active && MODAL_A11Y_NATIVE_ARROW_TAGS.has(String(active.tagName || "").toUpperCase())) {
    return false;
  }
  const focusables = modalA11yGetFocusable(container);
  if (!focusables.length) {
    return false;
  }
  const curIdx = focusables.indexOf(active);
  const delta = event.key === "ArrowDown" ? 1 : -1;
  const nextIdx = curIdx === -1 ? (delta > 0 ? 0 : focusables.length - 1) : (curIdx + delta + focusables.length) % focusables.length;
  event.preventDefault?.();
  focusables[nextIdx].focus();
  focusables[nextIdx].scrollIntoView?.({ block: "nearest" });
  return true;
}

function modalA11yStepTab(event, container) {
  const focusables = modalA11yGetFocusable(container);
  if (!focusables.length) { return false; }
  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  const active = typeof document !== "undefined" ? document.activeElement : null;
  const outside = !container.contains?.(active);
  if (event.shiftKey && (active === first || outside)) {
    event.preventDefault?.();
    last.focus();
    return true;
  }
  if (!event.shiftKey && (active === last || outside)) {
    event.preventDefault?.();
    first.focus();
    return true;
  }
  return false;
}

/**
 * Trap Tab / Shift+Tab and Smart TV D-pad ArrowUp/ArrowDown navigation inside an open modal or drawer.
 */
export function modalA11yTrapFocus(event, container) {
  if (!event || !container) { return false; }
  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    return modalA11yStepVertical(event, container);
  }
  return event.key === "Tab" ? modalA11yStepTab(event, container) : false;
}

/**
 * Capture and restore keyboard focus across dialog open/close transitions.
 */
export function modalA11yCreateFocusManager() {
  let savedEl = null;
  return {
    capture() {
      savedEl = typeof document !== "undefined" ? document.activeElement : null;
    },
    restore(fallbackEl) {
      const target = savedEl && savedEl.isConnected !== false ? savedEl : fallbackEl;
      savedEl = null;
      target?.focus?.();
    },
  };
}

function modalA11yResolveTabDelta(key, isRtl) {
  if (key === "ArrowRight") {
    return isRtl ? -1 : 1;
  }
  if (key === "ArrowLeft") {
    return isRtl ? 1 : -1;
  }
  return 0;
}

function modalA11yNextTabIndex(key, currentIdx, count, isRtl) {
  const delta = modalA11yResolveTabDelta(key, isRtl);
  if (delta !== 0) {
    return (currentIdx + delta + count) % count;
  }
  if (key === "Home") {
    return 0;
  }
  if (key === "End") {
    return count - 1;
  }
  return -1;
}

/**
 * Bind RTL-aware Left/Right/Home/End keyboard navigation to a WAI-ARIA tablist.
 */
export function modalA11yBindTablist(tablistEl, onActivateTab) {
  if (!tablistEl?.addEventListener) {
    return;
  }
  tablistEl.setAttribute?.("role", "tablist");
  tablistEl.addEventListener("keydown", (event) => {
    const tabs = [...(tablistEl.querySelectorAll?.('[role="tab"]') || [])];
    const currentIdx = tabs.indexOf(event.target);
    if (currentIdx === -1) {
      return;
    }
    const isRtl = typeof document !== "undefined" && document.documentElement?.dir === "rtl";
    const nextIdx = modalA11yNextTabIndex(event.key, currentIdx, tabs.length, isRtl);
    if (nextIdx === -1) {
      return;
    }
    event.preventDefault?.();
    const targetTab = tabs[nextIdx];
    targetTab?.focus?.();
    const tabId = targetTab?.dataset?.tabId || "";
    if (tabId && typeof onActivateTab === "function") {
      onActivateTab(tabId);
    }
  });
}
