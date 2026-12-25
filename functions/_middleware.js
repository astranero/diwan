/**
 * Card-free Cloudflare Pages Function: Signed HttpOnly Cookie Gate + TV_SYNC_TOKEN CORS.
 *
 * Replaces Cloudflare Access (requires credit card) and HTTP Basic Auth
 * (breaks iOS/Chrome PWA installs & Service Worker updates).
 *
 * Configuration (Cloudflare Pages -> Settings -> Environment Variables):
 * - `ACCESS_PASSPHRASE`: enables household cookie gate for PWA routes.
 * - `SESSION_SIGNING_SECRET`: optional separate HMAC secret for session cookies.
 * - `TV_SYNC_TOKEN`: optional token unlocking `/msx/*` and `/data/*` with CORS `*`
 *   for Samsung Media Station X and Tizen Remote Auto-Sync without 302 redirects.
 */

const COOKIE_NAME = "ktv_session";
const SESSION_TTL_SECONDS = 30 * 24 * 60 * 60; // 30 days
const PUBLIC_EXACT_PATHS = new Set([
  "/manifest.webmanifest",
  "/sw.js",
  "/favicon.ico",
  "/styles.css",
  "/_auth/login",
]);
const PUBLIC_PREFIXES = ["/icons/", "/assets/fonts/"];
const TV_DATA_PATHS = new Set([
  "/data/catalog.json",
  "/data/starter-packs.json",
  "/data/kurdish.m3u",
  "/data/kurdish-plus-free-packs.m3u",
  "/data/epg.xml",
  "/data/epg.xml.gz",
]);
const MSX_NAV_PATHS = new Set(["/msx/start.json", "/msx/menu.json"]);
const MSX_NAV_URL_RE = /^(menu:)?https?:\/\/[^/\s]+\/msx\/(start|menu|kurdish|arabic|turkish|world|extras)\.json(?:\?.*)?$/i;

const encoder = new TextEncoder();

/**
 * Determine whether a path must bypass the cookie gate (PWA manifest, icons, login).
 *
 * @param {string} pathname
 * @returns {boolean}
 */
export function isPublicPath(pathname) {
  if (PUBLIC_EXACT_PATHS.has(pathname)) {
    return true;
  }
  return PUBLIC_PREFIXES.some((prefix) => pathname.startsWith(prefix));
}

/**
 * Determine whether a path is a Media Station X or TV Auto-Sync endpoint.
 *
 * @param {string} pathname
 * @returns {boolean}
 */
export function isTvSyncPath(pathname) {
  return pathname.startsWith("/msx/") || TV_DATA_PATHS.has(pathname);
}

function bytesToBase64Url(bytes) {
  let binary = "";
  for (const b of bytes) {
    binary += String.fromCharCode(b);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64UrlToBytes(str) {
  const padded = str.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (str.length % 4)) % 4);
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

async function importHmacKey(secret, domain) {
  const material = encoder.encode(`${domain}:${secret}`);
  return crypto.subtle.importKey(
    "raw",
    material,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"]
  );
}

/**
 * Constant-time passphrase/token comparison using Web Crypto HMAC verification.
 *
 * @param {string} submitted
 * @param {string} expected
 * @returns {Promise<boolean>}
 */
export async function verifyPassphraseConstantTime(submitted, expected) {
  if (typeof submitted !== "string" || typeof expected !== "string" || !expected) {
    return false;
  }
  const key = await importHmacKey(expected, "kurdish-tv-passphrase-v1");
  const expectedMac = await crypto.subtle.sign("HMAC", key, encoder.encode(expected));
  return crypto.subtle.verify("HMAC", key, expectedMac, encoder.encode(submitted));
}

/**
 * Mint an HMAC-SHA256 signed session cookie token.
 *
 * @param {string} secret
 * @param {number} [nowSec]
 * @returns {Promise<string>}
 */
export async function signSessionToken(secret, nowSec = Math.floor(Date.now() / 1000)) {
  const exp = nowSec + SESSION_TTL_SECONDS;
  const nonceBytes = new Uint8Array(16);
  crypto.getRandomValues(nonceBytes);
  const payload = `${exp}.${bytesToBase64Url(nonceBytes)}`;
  const key = await importHmacKey(secret, "kurdish-tv-session-v1");
  const sigBuffer = await crypto.subtle.sign("HMAC", key, encoder.encode(payload));
  return `${payload}.${bytesToBase64Url(new Uint8Array(sigBuffer))}`;
}

/**
 * Verify an HMAC-SHA256 signed session cookie token and its expiration timestamp.
 *
 * @param {string} token
 * @param {string} secret
 * @param {number} [nowSec]
 * @returns {Promise<boolean>}
 */
export async function verifySessionToken(token, secret, nowSec = Math.floor(Date.now() / 1000)) {
  if (typeof token !== "string" || !secret) {
    return false;
  }
  const parts = token.split(".");
  if (parts.length !== 3) {
    return false;
  }
  const [expStr, nonce, sigB64] = parts;
  const exp = Number(expStr);
  if (!Number.isInteger(exp) || exp <= nowSec || exp > nowSec + SESSION_TTL_SECONDS + 300) {
    return false;
  }
  let sigBytes;
  try {
    sigBytes = base64UrlToBytes(sigB64);
  } catch {
    return false;
  }
  const key = await importHmacKey(secret, "kurdish-tv-session-v1");
  return crypto.subtle.verify("HMAC", key, sigBytes, encoder.encode(`${expStr}.${nonce}`));
}

function extractCookie(cookieHeader, name) {
  if (!cookieHeader) {
    return "";
  }
  for (const part of cookieHeader.split(";")) {
    const [k, ...rest] = part.trim().split("=");
    if (k === name) {
      return rest.join("=");
    }
  }
  return "";
}

function extractTvSyncToken(request, url) {
  const queryToken = url.searchParams.get("token");
  if (queryToken) {
    return { token: queryToken, fromQuery: true };
  }
  const headerToken = request.headers.get("X-TV-Sync-Token");
  if (headerToken) {
    return { token: headerToken.trim(), fromQuery: false };
  }
  const auth = request.headers.get("Authorization") || "";
  if (auth.toLowerCase().startsWith("bearer ")) {
    return { token: auth.slice(7).trim(), fromQuery: false };
  }
  return { token: "", fromQuery: false };
}

function rewriteMsxTargetUrl(rawUrl, origin, suffix) {
  if (typeof rawUrl !== "string") {
    return rawUrl;
  }
  const match = MSX_NAV_URL_RE.exec(rawUrl.trim());
  if (!match) {
    return rawUrl;
  }
  return `${match[1] || ""}${origin}/msx/${match[2]}.json${suffix}`;
}

function rewriteMsxNavigationPayload(text, pathname, origin, queryToken) {
  let doc;
  try {
    doc = JSON.parse(text);
  } catch {
    return text;
  }
  if (!doc || typeof doc !== "object") {
    return text;
  }
  const suffix = queryToken ? `?token=${encodeURIComponent(queryToken)}` : "";
  if (pathname === "/msx/start.json" && typeof doc.parameter === "string") {
    doc.parameter = rewriteMsxTargetUrl(doc.parameter, origin, suffix);
  }
  if (pathname === "/msx/menu.json" && Array.isArray(doc.menu)) {
    doc.menu = doc.menu.map((item) =>
      item && typeof item === "object" && typeof item.data === "string"
        ? { ...item, data: rewriteMsxTargetUrl(item.data, origin, suffix) }
        : item
    );
  }
  return JSON.stringify(doc, null, 2);
}

async function withTvCorsHeaders(resp, url, queryToken) {
  const headers = new Headers(resp.headers);
  headers.set("Access-Control-Allow-Origin", "*");
  headers.set("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS");
  headers.set("Access-Control-Allow-Headers", "Authorization, X-TV-Sync-Token");
  headers.set("Cache-Control", "no-cache");
  if (resp.ok && MSX_NAV_PATHS.has(url.pathname)) {
    const text = await resp.text();
    const rewritten = rewriteMsxNavigationPayload(text, url.pathname, url.origin, queryToken);
    headers.delete("Content-Length");
    headers.delete("ETag");
    return new Response(rewritten, { status: resp.status, statusText: resp.statusText, headers });
  }
  return new Response(resp.body, { status: resp.status, statusText: resp.statusText, headers });
}

function buildCookieHeader(value, maxAge, isHttps) {
  const attrs = [
    `${COOKIE_NAME}=${value}`,
    "Path=/",
    `Max-Age=${maxAge}`,
    "HttpOnly",
    "SameSite=Lax",
  ];
  if (isHttps) {
    attrs.push("Secure");
  }
  return attrs.join("; ");
}

function renderLoginHtml(hasError) {
  const errBlock = hasError
    ? '<p class="login-error" role="alert">Passphrase incorrect · وشەی نهێنی هەڵەیە</p>'
    : "";
  return `<!DOCTYPE html>
<html lang="ckb" dir="rtl">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="referrer" content="strict-origin-when-cross-origin">
  <title>Kurd TV — Household Access</title>
  <link rel="manifest" href="/manifest.webmanifest">
  <link rel="stylesheet" href="/styles.css">
</head>
<body class="login-shell">
  <main class="login-card">
    <h1>کورد تیڤی · Kurd TV</h1>
    <p>Personal household login · چوونەژوورەوەی تایبەتی خێزانی</p>
    ${errBlock}
    <form method="POST" action="/_auth/login">
      <input class="login-input" type="password" name="passphrase" autocomplete="current-password" placeholder="Passphrase" required autofocus>
      <button class="login-submit" type="submit">Unlock · کردنەوە</button>
    </form>
  </main>
</body>
</html>`;
}

async function handleLoginRequest(request, env, isHttps) {
  if (request.method === "GET") {
    const hasError = new URL(request.url).searchParams.get("err") === "1";
    return new Response(renderLoginHtml(hasError), {
      status: 200,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        "Referrer-Policy": "strict-origin-when-cross-origin",
        "X-Content-Type-Options": "nosniff",
        "X-Frame-Options": "DENY",
        "Content-Security-Policy": "default-src 'self'; style-src 'self'; font-src 'self'; form-action 'self'; frame-ancestors 'none'",
      },
    });
  }
  if (request.method !== "POST") {
    return new Response("Method Not Allowed", { status: 405, headers: { Allow: "GET, POST" } });
  }
  let form;
  try {
    form = await request.formData();
  } catch {
    return new Response("Bad Request", { status: 400, headers: { "Cache-Control": "no-store" } });
  }
  const submitted = String(form.get("passphrase") || "");
  const expected = String(env.ACCESS_PASSPHRASE || "");
  const valid = await verifyPassphraseConstantTime(submitted, expected);
  if (!valid) {
    return new Response(null, { status: 303, headers: { Location: "/_auth/login?err=1" } });
  }
  const signingSecret = String(env.SESSION_SIGNING_SECRET || expected);
  const token = await signSessionToken(signingSecret);
  return new Response(null, {
    status: 303,
    headers: {
      Location: "/",
      "Set-Cookie": buildCookieHeader(token, SESSION_TTL_SECONDS, isHttps),
      "Cache-Control": "no-store",
    },
  });
}

async function handleTvSyncRequest(request, url, env, next) {
  if (request.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
        "Access-Control-Allow-Headers": "Authorization, X-TV-Sync-Token",
      },
    });
  }
  const expectedToken = String(env?.TV_SYNC_TOKEN || "");
  const passphrase = String(env?.ACCESS_PASSPHRASE || "");
  const { token, fromQuery } = extractTvSyncToken(request, url);

  if (expectedToken && (await verifyPassphraseConstantTime(token, expectedToken))) {
    return withTvCorsHeaders(await next(), url, fromQuery ? token : "");
  }
  if (passphrase) {
    const signingSecret = String(env.SESSION_SIGNING_SECRET || passphrase);
    const cookieToken = extractCookie(request.headers.get("Cookie"), COOKIE_NAME);
    if (await verifySessionToken(cookieToken, signingSecret)) {
      return withTvCorsHeaders(await next(), url, "");
    }
  }
  if (!expectedToken && !passphrase) {
    return withTvCorsHeaders(await next(), url, "");
  }
  return new Response(JSON.stringify({ error: "Unauthorized TV sync token" }), {
    status: 401,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Access-Control-Allow-Origin": "*",
      "Cache-Control": "no-store",
    },
  });
}

/**
 * Cloudflare Pages Middleware entrypoint.
 *
 * @param {{ request: Request, env: Record<string, string>, next: () => Promise<Response> }} context
 * @returns {Promise<Response>}
 */
export async function onRequest(context) {
  const { request, env, next } = context;
  const url = new URL(request.url);
  if (isTvSyncPath(url.pathname)) {
    return handleTvSyncRequest(request, url, env, next);
  }

  const passphrase = env?.ACCESS_PASSPHRASE;
  if (!passphrase) {
    return next();
  }

  const isHttps = url.protocol === "https:";
  if (url.pathname === "/_auth/login") {
    return handleLoginRequest(request, env, isHttps);
  }
  if (url.pathname === "/_auth/logout") {
    if (request.method !== "POST") {
      return new Response("Method Not Allowed", { status: 405, headers: { Allow: "POST" } });
    }
    return new Response(null, {
      status: 303,
      headers: {
        Location: "/_auth/login",
        "Set-Cookie": buildCookieHeader("", 0, isHttps),
        "Cache-Control": "no-store",
      },
    });
  }
  if (isPublicPath(url.pathname)) {
    return next();
  }

  const signingSecret = String(env.SESSION_SIGNING_SECRET || passphrase);
  const cookieToken = extractCookie(request.headers.get("Cookie"), COOKIE_NAME);
  if (await verifySessionToken(cookieToken, signingSecret)) {
    return next();
  }
  return new Response(null, {
    status: 302,
    headers: { Location: "/_auth/login", "Cache-Control": "no-store" },
  });
}
