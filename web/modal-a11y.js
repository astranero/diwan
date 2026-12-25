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

/**
 * Trap Tab / Shift+Tab navigation inside an open modal or drawer.
 */
export function modalA11yTrapFocus(event, container) {
  if (!event || event.key !== "Tab" || !container) {
    return false;
  }
  const focusables = modalA11yGetFocusable(container);
  if (!focusables.length) {
    return false;
  }
  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  const active = typeof document !== "undefined" ? document.activeElement : null;
  if (event.shiftKey) {
    if (active === first || !container.contains?.(active)) {
      event.preventDefault?.();
      last.focus();
      return true;
    }
    return false;
  }
  if (active === last || !container.contains?.(active)) {
    event.preventDefault?.();
    first.focus();
    return true;
  }
  return false;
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
