/**
 * Custom 1.75px-stroke broadcast SVG icon factory ("Studio Air").
 * Strictly uses `document.createElementNS` (zero `innerHTML`, 100% CSP/XSS safe).
 * Unique top-level prefix (`ktvIcon*`) for single-IIFE Tizen 5.0 bundling.
 */

const KTV_ICON_NS = "http://www.w3.org/2000/svg";

const KTV_ICON_SHAPES = {
  play: [["polygon", { points: "6 4 20 12 6 20 6 4" }]],
  pause: [
    ["rect", { x: "6", y: "4", width: "4", height: "16", rx: "1" }],
    ["rect", { x: "14", y: "4", width: "4", height: "16", rx: "1" }],
  ],
  volumeOn: [
    ["polygon", { points: "11 5 6 9 2 9 2 15 6 15 11 19 11 5" }],
    ["path", { d: "M15.5 8.5a5 5 0 0 1 0 7" }],
    ["path", { d: "M19 5a9.5 9.5 0 0 1 0 14" }],
  ],
  volumeLow: [
    ["polygon", { points: "11 5 6 9 2 9 2 15 6 15 11 19 11 5" }],
    ["path", { d: "M15.5 8.5a5 5 0 0 1 0 7" }],
  ],
  volumeMute: [
    ["polygon", { points: "11 5 6 9 2 9 2 15 6 15 11 19 11 5" }],
    ["line", { x1: "22", y1: "9", x2: "16", y2: "15" }],
    ["line", { x1: "16", y1: "9", x2: "22", y2: "15" }],
  ],
  star: [
    ["polygon", { points: "12 3 14.8 8.7 21 9.6 16.5 14 17.6 20.2 12 17.3 6.4 20.2 7.5 14 3 9.6 9.2 8.7 12 3" }],
  ],
  starFilled: [
    ["polygon", { points: "12 3 14.8 8.7 21 9.6 16.5 14 17.6 20.2 12 17.3 6.4 20.2 7.5 14 3 9.6 9.2 8.7 12 3", fill: "currentColor" }],
  ],
  guide: [
    ["rect", { x: "3", y: "4", width: "18", height: "16", rx: "2" }],
    ["line", { x1: "3", y1: "9", x2: "21", y2: "9" }],
    ["line", { x1: "9", y1: "9", x2: "9", y2: "20" }],
    ["line", { x1: "13", y1: "13", x2: "18", y2: "13" }],
    ["line", { x1: "13", y1: "16.5", x2: "17", y2: "16.5" }],
  ],
  sleep: [
    ["path", { d: "M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z" }],
  ],
  theater: [
    ["rect", { x: "2.5", y: "5.5", width: "19", height: "13", rx: "2" }],
    ["line", { x1: "7", y1: "18.5", x2: "17", y2: "18.5" }],
  ],
  fullscreen: [
    ["polyline", { points: "15 3 21 3 21 9" }],
    ["polyline", { points: "9 21 3 21 3 15" }],
    ["line", { x1: "21", y1: "3", x2: "14", y2: "10" }],
    ["line", { x1: "3", y1: "21", x2: "10", y2: "14" }],
  ],
  exitFullscreen: [
    ["polyline", { points: "4 14 10 14 10 20" }],
    ["polyline", { points: "20 10 14 10 14 4" }],
    ["line", { x1: "14", y1: "10", x2: "21", y2: "3" }],
    ["line", { x1: "3", y1: "21", x2: "10", y2: "14" }],
  ],
  settings: [
    ["circle", { cx: "12", cy: "12", r: "3" }],
    ["path", { d: "M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.08a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.08a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" }],
  ],
  wall: [
    ["rect", { x: "3", y: "3", width: "7", height: "7", rx: "1.5" }],
    ["rect", { x: "14", y: "3", width: "7", height: "7", rx: "1.5" }],
    ["rect", { x: "3", y: "14", width: "7", height: "7", rx: "1.5" }],
    ["rect", { x: "14", y: "14", width: "7", height: "7", rx: "1.5" }],
  ],
  quad: [
    ["rect", { x: "3", y: "4", width: "18", height: "16", rx: "2" }],
    ["line", { x1: "12", y1: "4", x2: "12", y2: "20" }],
    ["line", { x1: "3", y1: "12", x2: "21", y2: "12" }],
  ],
  tv: [
    ["rect", { x: "2.5", y: "4.5", width: "19", height: "13", rx: "2" }],
    ["line", { x1: "8", y1: "20.5", x2: "16", y2: "20.5" }],
    ["line", { x1: "12", y1: "17.5", x2: "12", y2: "20.5" }],
  ],
  search: [
    ["circle", { cx: "11", cy: "11", r: "7" }],
    ["line", { x1: "20", y1: "20", x2: "16.2", y2: "16.2" }],
  ],
  plus: [
    ["line", { x1: "12", y1: "5", x2: "12", y2: "19" }],
    ["line", { x1: "5", y1: "12", x2: "19", y2: "12" }],
  ],
  close: [
    ["line", { x1: "18", y1: "6", x2: "6", y2: "18" }],
    ["line", { x1: "6", y1: "6", x2: "18", y2: "18" }],
  ],
  chevronLeft: [["polyline", { points: "15 6 9 12 15 18" }]],
  chevronRight: [["polyline", { points: "9 6 15 12 9 18" }]],
  history: [
    ["polyline", { points: "9 14 4 9 9 4" }],
    ["path", { d: "M20 20v-7a4 4 0 0 0-4-4H4" }],
  ],
  quality: [
    ["line", { x1: "4", y1: "6", x2: "20", y2: "6" }],
    ["line", { x1: "4", y1: "12", x2: "20", y2: "12" }],
    ["line", { x1: "4", y1: "18", x2: "20", y2: "18" }],
    ["circle", { cx: "9", cy: "6", r: "2", fill: "currentColor" }],
    ["circle", { cx: "15", cy: "12", r: "2", fill: "currentColor" }],
    ["circle", { cx: "11", cy: "18", r: "2", fill: "currentColor" }],
  ],
  airplay: [
    ["path", { d: "M5 17H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-1" }],
    ["polygon", { points: "12 15 17 21 7 21 12 15" }],
  ],
  cast: [
    ["path", { d: "M2 16.1A5 5 0 0 1 5.9 20" }],
    ["path", { d: "M2 12.05A9 9 0 0 1 9.95 20" }],
    ["path", { d: "M2 8V6a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-6" }],
    ["line", { x1: "2", y1: "20", x2: "2.01", y2: "20" }],
  ],
  pip: [
    ["rect", { x: "2.5", y: "4", width: "19", height: "16", rx: "2" }],
    ["rect", { x: "12", y: "12", width: "7", height: "5", rx: "1", fill: "currentColor" }],
  ],
  swap: [
    ["polyline", { points: "17 2 21 6 17 10" }],
    ["path", { d: "M3 11V9a4 4 0 0 1 4-4h14" }],
    ["polyline", { points: "7 22 3 18 7 14" }],
    ["path", { d: "M21 13v2a4 4 0 0 1-4 4H3" }],
  ],
  expand: [
    ["polyline", { points: "15 3 21 3 21 9" }],
    ["line", { x1: "14", y1: "10", x2: "21", y2: "3" }],
    ["polyline", { points: "9 21 3 21 3 15" }],
    ["line", { x1: "10", y1: "14", x2: "3", y2: "21" }],
  ],
  retry: [
    ["polyline", { points: "1 4 1 10 7 10" }],
    ["path", { d: "M3.51 15a9 9 0 1 0 2.13-9.36L1 10" }],
  ],
  menu: [
    ["line", { x1: "4", y1: "7", x2: "20", y2: "7" }],
    ["line", { x1: "4", y1: "12", x2: "20", y2: "12" }],
    ["line", { x1: "4", y1: "17", x2: "20", y2: "17" }],
  ],
  external: [
    ["path", { d: "M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" }],
    ["polyline", { points: "15 3 21 3 21 9" }],
    ["line", { x1: "10", y1: "14", x2: "21", y2: "3" }],
  ],
  logout: [
    ["path", { d: "M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" }],
    ["polyline", { points: "16 17 21 12 16 7" }],
    ["line", { x1: "21", y1: "12", x2: "9", y2: "12" }],
  ],
  shuffle: [
    ["polyline", { points: "16 3 21 3 21 8" }],
    ["line", { x1: "4", y1: "20", x2: "21", y2: "3" }],
    ["polyline", { points: "21 16 21 21 16 21" }],
    ["line", { x1: "15", y1: "15", x2: "21", y2: "21" }],
    ["line", { x1: "4", y1: "4", x2: "9", y2: "9" }],
  ],
  trending: [
    ["polyline", { points: "23 6 13.5 15.5 8.5 10.5 1 18" }],
    ["polyline", { points: "17 6 23 6 23 12" }],
  ],
  filter: [
    ["polygon", { points: "22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3" }],
  ],
  check: [
    ["polyline", { points: "20 6 9 17 4 12" }],
  ],
};

/** Return all supported custom SVG icon names. */
export function ktvIconNames() {
  return Object.keys(KTV_ICON_SHAPES);
}

/**
 * Build a crisp 1.75px-stroke SVG element via `createElementNS` (zero `innerHTML`).
 */
export function createIconSvg(name, className = "ktv-ico") {
  if (typeof document === "undefined" || typeof document.createElementNS !== "function") {
    return null;
  }
  const shapes = KTV_ICON_SHAPES[name] || KTV_ICON_SHAPES.tv;
  const svg = document.createElementNS(KTV_ICON_NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.75");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  if (className) {
    svg.setAttribute("class", className);
  }
  for (const [tag, attrs] of shapes) {
    const node = document.createElementNS(KTV_ICON_NS, tag);
    for (const [k, v] of Object.entries(attrs)) {
      node.setAttribute(k, v);
    }
    svg.appendChild(node);
  }
  return svg;
}

function ktvIconApplyButtonAttrs(btn, text, opts) {
  const accessible = opts.ariaLabel || opts.title || text;
  if (opts.title) {
    btn.title = opts.title;
  }
  if (accessible && typeof btn.setAttribute === "function") {
    btn.setAttribute("aria-label", accessible);
  }
}

/**
 * Populate a button with a custom SVG icon and optional localized label text.
 * Safely degrades to plain `textContent` when running in non-SVG test DOM stubs.
 */
export function ktvIconSetButton(btn, iconName, label = "", opts = {}) {
  if (!btn) {
    return;
  }
  const text = String(label || "");
  ktvIconApplyButtonAttrs(btn, text, opts);
  const svg = iconName ? createIconSvg(iconName, opts.iconClass || "ktv-ico") : null;
  if (!svg || typeof btn.replaceChildren !== "function") {
    btn.textContent = text;
    return;
  }
  if (!text || opts.iconOnly) {
    btn.replaceChildren(svg);
    return;
  }
  const span = document.createElement("span");
  span.className = "ktv-btn-label";
  span.textContent = text;
  btn.replaceChildren(svg, span);
}
