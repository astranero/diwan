/**
 * Minimal PWA Service Worker: caches static UI shell while keeping auth routes,
 * live catalog/EPG/MSX feeds, and HLS media streams strictly network-first/live.
 */

const SHELL_CACHE = "kurdish-tv-shell-v28";
const SHELL_ASSETS = [
  "./",
  "./index.html",
  "./styles.css",
  "./vendor/hls.min.js",
  "./app.js",
  "./normalize.js",
  "./icons.js",
  "./i18n.js",
  "./regions.js",
  "./error-log.js",
  "./epg.js",
  "./user-prefs.js",
  "./modal-a11y.js",
  "./player-recovery.js",
  "./player.js",
  "./ambient-glow.js",
  "./cinema-controls.js",
  "./channel-grid.js",
  "./channel-wall.js",
  "./multiview.js",
  "./discovery-bar.js",
  "./filter-panel.js",
  "./epg-guide.js",
  "./cinema-stage.js",
  "./settings-view.js",
  "./cinema-hud.js",
  "./quick-tune.js",
  "./tv-remote.js",
  "./stream-probe.js",
  "./world-directory.js",
  "./custom-channels.js",
  "./manifest.webmanifest",
  "./icons/icon.svg",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./assets/fonts/Vazirmatn-Regular.woff2",
  "./assets/fonts/Vazirmatn-Bold.woff2",
  "./assets/fonts/NotoSansArabic-Regular.woff2",
  "./assets/fonts/NotoSansArabic-Bold.woff2",
];

function isAuthPath(respUrl, origin) {
  if (!respUrl) {
    return false;
  }
  try {
    const parsed = new URL(respUrl);
    return parsed.origin === origin && parsed.pathname.startsWith("/_auth/");
  } catch {
    return false;
  }
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE).then((cache) => cache.addAll(SHELL_ASSETS)).catch(() => {})
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((key) => key !== SHELL_CACHE).map((key) => caches.delete(key)))
    )
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") {
    return;
  }
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) {
    return;
  }
  if (url.pathname.startsWith("/_auth/") || url.pathname.startsWith("/data/") || url.pathname.startsWith("/msx/")) {
    return;
  }
  event.respondWith(
    fetch(req)
      .then((resp) => {
        if (resp.redirected || isAuthPath(resp.url, self.location.origin)) {
          return req.mode === "navigate" ? Response.redirect(resp.url, 302) : resp;
        }
        if (resp.ok && resp.type === "basic") {
          const clone = resp.clone();
          caches.open(SHELL_CACHE).then((cache) => cache.put(req, clone)).catch(() => {});
        }
        return resp;
      })
      .catch(() => caches.match(req))
  );
});
