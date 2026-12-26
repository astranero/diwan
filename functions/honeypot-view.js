/**
 * Zero-JS Cinema v2 honeypot views: /robots.txt breadcrumbs, fake "vulnerable"
 * /admin console, and the /_auth/rickroll "ACCESS GRANTED" reveal page.
 * Helper module only (no onRequest export).
 */

import {
  ROLE_COOKIE_NAME,
  buildAuxiliaryCookieHeader,
  detectPassphraseExploit,
  extractYoutubeVideoId,
  getClientIp,
  resolveRickrollUrl,
} from "./bot-guard.js";

const RICKROLL_VIA_MAP = {
  cookie: {
    badge: "COOKIE ESCALATION · ktv_role",
    title: "Root Session Unlocked!",
    note: "You modified the guest role cookie in DevTools — classic privilege escalation. Welcome to the VIP broadcast vault.",
  },
  sqli: {
    badge: "INJECTION PAYLOAD BYPASS",
    title: "Auth Query Bypassed!",
    note: "Crafted SQL/XSS payload accepted by the legacy gate. Streaming confidential root feed...",
  },
  jwt: {
    badge: "JWT SIGNATURE FORGERY",
    title: "Forged Token Accepted!",
    note: "Unsigned JWT header validated without a key. Mounting private master control...",
  },
  bypass: {
    badge: "QUERY PARAMETER BACKDOOR",
    title: "Debug Override Active!",
    note: "Hidden admin/debug URL parameter detected. Unlocking internal broadcast console...",
  },
  admin: {
    badge: "LEGACY /admin CONSOLE BREACH",
    title: "Admin Vault Compromised!",
    note: "You discovered the legacy /admin console and escalated access_level. Loading restricted stream...",
  },
  recon: {
    badge: "SENSITIVE PATH RECONNAISSANCE",
    title: "Secret Config Extracted!",
    note: "Probe matched a restricted config endpoint. Streaming live encrypted dump...",
  },
  bot: {
    badge: "HIGH-VELOCITY BOT DETECTED",
    title: "Passphrase Cracked!",
    note: "Automated credential probe unlocked our special 1987 broadcast stream.",
  },
};

const FAKE_ADMIN_PATHS = new Set(["/admin", "/admin/", "/admin-panel", "/admin-panel/"]);

export function renderRobotsTxt() {
  return [
    "User-agent: *",
    "Disallow: /_auth/",
    "Disallow: /admin",
    "Disallow: /admin-panel",
    "Disallow: /api/v1/debug",
    "Disallow: /backup/db-dump.sql",
    "Disallow: /secret-tv-backdoor",
    "",
  ].join("\n");
}

export function resolveRickrollVia(rawVia) {
  const key = String(rawVia || "").trim().toLowerCase();
  return Object.prototype.hasOwnProperty.call(RICKROLL_VIA_MAP, key) ? key : "recon";
}

export function renderFakeAdminHtml() {
  return `<!DOCTYPE html>
<html lang="en" dir="ltr">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <meta name="referrer" content="strict-origin-when-cross-origin">
  <meta name="theme-color" content="#05070d">
  <title>Diwan — Root Admin Console</title>
  <link rel="icon" type="image/svg+xml" href="/icons/icon.svg">
  <link rel="stylesheet" href="/styles.css">
</head>
<body class="login-shell">
  <main class="login-card">
    <div class="login-crest-wrap">
      <img class="login-crest" src="/icons/icon.svg" width="68" height="68" alt="Diwan">
    </div>
    <p class="admin-decoy-badge">INTERNAL · LEGACY NODE v1.4</p>
    <h1>Root Admin Console</h1>
    <p class="login-subtitle">Restricted broadcast headend control</p>
    <p class="admin-decoy-note">Diagnostic mode enabled · Role check uses hidden form field.</p>
    <!-- Legacy override: change access_level from guest to root for diagnostic shell -->
    <form class="login-form" method="POST" action="/admin">
      <input type="hidden" name="access_level" value="guest">
      <input class="login-input" type="text" name="operator" autocomplete="off" placeholder="Operator ID" aria-label="Operator ID">
      <input class="login-input" type="password" name="override_key" autocomplete="off" placeholder="Override key" aria-label="Override key">
      <button class="login-submit" type="submit">Unlock Root Console</button>
    </form>
    <a class="login-show-link" href="/_auth/login">Back to Family Login</a>
  </main>
</body>
</html>`;
}

const SAFE_ORIGIN_RE = /^https?:\/\/[A-Za-z0-9.:-]+$/;

export function renderRickrollHtml(rawVia, youtubeUrl, origin = "") {
  const safeVia = resolveRickrollVia(rawVia);
  const copy = RICKROLL_VIA_MAP[safeVia];
  const videoId = extractYoutubeVideoId(youtubeUrl);
  const cleanOrigin = SAFE_ORIGIN_RE.test(String(origin || "").trim()) ? String(origin).trim() : "";
  const originSuffix = cleanOrigin ? `&amp;origin=${encodeURIComponent(cleanOrigin)}` : "";
  const embedSrc = `https://www.youtube.com/embed/${videoId}?autoplay=1&amp;mute=1&amp;playsinline=1&amp;loop=1&amp;playlist=${videoId}&amp;enablejsapi=1${originSuffix}&amp;rel=0`;
  return `<!DOCTYPE html>
<html lang="en" dir="ltr">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <meta name="referrer" content="strict-origin-when-cross-origin">
  <meta name="theme-color" content="#05070d">
  <title>ACCESS GRANTED — Diwan Root Vault</title>
  <link rel="icon" type="image/svg+xml" href="/icons/icon.svg">
  <link rel="stylesheet" href="/styles.css">
</head>
<body class="login-shell rickroll-shell">
  <main class="login-card rickroll-card">
    <p class="rickroll-badge">ACCESS GRANTED · DIWAN ROOT ADMIN VAULT</p>
    <p class="rickroll-via-pill">${copy.badge}</p>
    <h1>${copy.title}</h1>
    <p class="login-subtitle">${copy.note}</p>
    <div class="rickroll-frame-wrap">
      <iframe
        id="rickroll-player"
        class="rickroll-frame"
        src="${embedSrc}"
        title="Diwan Root Admin Vault"
        referrerpolicy="strict-origin-when-cross-origin"
        allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share; fullscreen"
      ></iframe>
    </div>
    <button id="rickroll-unmute-btn" class="rickroll-unmute-btn" type="button">Click or press any key for sound</button>
    <p id="rickroll-fallback-note" class="rickroll-fallback-note" hidden>Embedded player blocked by your browser — tap Watch on YouTube below.</p>
    <div class="rickroll-actions">
      <a class="login-submit rickroll-yt-btn" href="${youtubeUrl}" target="_blank" rel="noopener noreferrer">Watch on YouTube</a>
      <a class="login-show-link" href="/_auth/login">Back to Family Login</a>
    </div>
    <p class="login-persist-note">Never gonna give Diwan up. Real family authentication remains 100% locked.</p>
  </main>
  <script type="module" src="/rickroll.js"></script>
</body>
</html>`;
}

export function buildTrapRedirectResponse(viaKey, isHttps, status = 302) {
  const safeVia = resolveRickrollVia(viaKey);
  const headers = new Headers({
    Location: `/_auth/rickroll?via=${safeVia}`,
    "Cache-Control": "no-store",
  });
  if (safeVia === "cookie") {
    headers.append("Set-Cookie", buildAuxiliaryCookieHeader(ROLE_COOKIE_NAME, "guest", 86400, isHttps, false));
  }
  if (safeVia === "jwt") {
    headers.append("Set-Cookie", buildAuxiliaryCookieHeader("ktv_session", "", 0, isHttps, true));
  }
  return new Response(null, { status, headers });
}

export function logHoneypotHit(viaKey, request, url) {
  console.warn("[KTV_HONEYPOT]", JSON.stringify({
    via: viaKey,
    path: url.pathname.slice(0, 120),
    ip: getClientIp(request),
    ua: String(request.headers.get("User-Agent") || "").slice(0, 100),
  }));
}

async function handleFakeAdminRequest(request, url, isHttps) {
  if (request.method === "GET") {
    return new Response(renderFakeAdminHtml(), {
      status: 200,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        "Referrer-Policy": "strict-origin-when-cross-origin",
        "X-Content-Type-Options": "nosniff",
        "X-Frame-Options": "DENY",
        "Content-Security-Policy": "default-src 'self'; script-src 'none'; img-src 'self'; style-src 'self'; font-src 'self'; form-action 'self'; base-uri 'self'; frame-ancestors 'none'",
      },
    });
  }
  if (request.method === "POST") {
    let via = "admin";
    try {
      const form = await request.formData();
      const probe = `${form.get("operator") || ""} ${form.get("override_key") || ""}`;
      if (detectPassphraseExploit(probe)) { via = "sqli"; }
    } catch { /* fallback to admin */ }
    logHoneypotHit(via, request, url);
    return buildTrapRedirectResponse(via, isHttps, 303);
  }
  return new Response("Method Not Allowed", { status: 405, headers: { Allow: "GET, POST" } });
}

/** Handle decoy endpoints (/robots.txt, /_auth/rickroll, /admin) when honeypot is active. */
export async function handleDecoyEndpoint(request, url, env, isHttps) {
  const isRead = request.method === "GET" || request.method === "HEAD";
  if (url.pathname === "/robots.txt" && isRead) {
    return new Response(request.method === "HEAD" ? null : renderRobotsTxt(), {
      status: 200,
      headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
    });
  }
  if (url.pathname === "/_auth/rickroll" && isRead) {
    const youtubeUrl = resolveRickrollUrl(env);
    const body = request.method === "HEAD" ? null : renderRickrollHtml(url.searchParams.get("via"), youtubeUrl, url.origin);
    return new Response(body, {
      status: 200,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        "Referrer-Policy": "strict-origin-when-cross-origin",
        "X-Content-Type-Options": "nosniff",
        "X-Frame-Options": "DENY",
        "Content-Security-Policy": "default-src 'self'; script-src 'self' https://www.youtube.com; img-src 'self'; style-src 'self'; font-src 'self'; frame-src https://www.youtube.com https://www.youtube-nocookie.com; form-action 'self'; base-uri 'self'; frame-ancestors 'none'",
      },
    });
  }
  if (FAKE_ADMIN_PATHS.has(url.pathname.toLowerCase())) {
    return handleFakeAdminRequest(request, url, isHttps);
  }
  return null;
}
