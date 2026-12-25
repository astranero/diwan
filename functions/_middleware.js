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
export const COOKIE_MAX_AGE_SECONDS = 400 * 24 * 60 * 60; // 34,560,000s (400 days — RFC 6265bis / Chromium 111 / Safari max)
const LEGACY_SESSION_TTL_SECONDS = 30 * 24 * 60 * 60; // 30 days for explicit finite-TTL tokens
const EXP_STR_RE = /^(?:0|[1-9]\d*)$/;
const NONCE_RE = /^[A-Za-z0-9_-]{16,64}$/;
const SESSION_RENEW_PATHS = new Set(["/", "/index.html"]);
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

function resolveTokenExpiry(nowSec, ttlSeconds) {
  if (ttlSeconds !== null && ttlSeconds !== undefined) {
    if (typeof ttlSeconds !== "number" || !Number.isFinite(ttlSeconds) || ttlSeconds < 0) {
      throw new RangeError("ttlSeconds must be 0 or a positive finite number");
    }
    if (ttlSeconds === 0) {
      return 0;
    }
    const baseSec = typeof nowSec === "number" && Number.isFinite(nowSec)
      ? nowSec
      : Math.floor(Date.now() / 1000);
    return Math.floor(baseSec + ttlSeconds);
  }
  if (typeof nowSec === "number" && Number.isFinite(nowSec)) {
    return Math.floor(nowSec + LEGACY_SESSION_TTL_SECONDS);
  }
  return 0;
}

/**
 * Mint an HMAC-SHA256 signed session cookie token.
 *
 * Defaults to an indefinite persistent TV token (`0.<nonce>.<sig>`) when called
 * without a finite timestamp/TTL so Smart TVs stay signed in across stops and
 * restarts until cookies are cleared, logout is called, or secrets are rotated.
 * Passing `nowSec` (with optional `ttlSeconds`, defaulting to 30 days) mints a
 * finite-TTL token (`<exp>.<nonce>.<sig>`).
 *
 * @param {string} secret
 * @param {number | null} [nowSec]
 * @param {number | null} [ttlSeconds]
 * @returns {Promise<string>}
 */
export async function signSessionToken(secret, nowSec = null, ttlSeconds = null) {
  const exp = resolveTokenExpiry(nowSec, ttlSeconds);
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
 * Tokens with `exp === 0` (`0.<nonce>.<sig>`) are indefinite persistent TV tokens
 * and remain valid until signed out, cleared from TV storage, or secrets rotate.
 * Finite tokens (`exp > 0`) are enforced strictly against `nowSec`.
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
  if (!EXP_STR_RE.test(expStr) || !NONCE_RE.test(nonce) || !sigB64) {
    return false;
  }
  const exp = Number(expStr);
  if (!Number.isSafeInteger(exp)) {
    return false;
  }
  if (exp > 0 && (exp <= nowSec || exp > nowSec + COOKIE_MAX_AGE_SECONDS + 300)) {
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

async function withTvCorsHeaders(resp, url, queryToken, authActive = false) {
  const headers = new Headers(resp.headers);
  headers.set("Access-Control-Allow-Origin", "*");
  headers.set("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS");
  headers.set("Access-Control-Allow-Headers", "Authorization, X-TV-Sync-Token");
  headers.set("Cache-Control", authActive ? "private, no-cache" : "no-cache");
  if (authActive) {
    headers.set("X-KTV-Auth", "active");
  }
  if (resp.ok && MSX_NAV_PATHS.has(url.pathname)) {
    const text = await resp.text();
    const rewritten = rewriteMsxNavigationPayload(text, url.pathname, url.origin, queryToken);
    headers.delete("Content-Length");
    headers.delete("ETag");
    return new Response(rewritten, { status: resp.status, statusText: resp.statusText, headers });
  }
  return new Response(resp.body, { status: resp.status, statusText: resp.statusText, headers });
}

function buildCookieHeader(value, maxAge, isHttps, nowMs = Date.now()) {
  const safeMaxAge = Math.max(0, Math.floor(maxAge));
  const expiresUtc = safeMaxAge === 0
    ? new Date(0).toUTCString()
    : new Date(nowMs + safeMaxAge * 1000).toUTCString();
  const attrs = [
    `${COOKIE_NAME}=${value}`,
    "Path=/",
    `Max-Age=${safeMaxAge}`,
    `Expires=${expiresUtc}`,
    "HttpOnly",
    "SameSite=Lax",
  ];
  if (isHttps) {
    attrs.push("Secure");
  }
  return attrs.join("; ");
}

function withRenewedSessionCookie(resp, token, isHttps) {
  if (!resp.ok && resp.status !== 304) {
    return resp;
  }
  const headers = new Headers(resp.headers);
  headers.append("Set-Cookie", buildCookieHeader(token, COOKIE_MAX_AGE_SECONDS, isHttps));
  headers.set("Cache-Control", "private, no-cache");
  return new Response(resp.body, {
    status: resp.status,
    statusText: resp.statusText,
    headers,
  });
}

function handleLogoutRequest(request, isHttps, hasPassphrase) {
  if (request.method !== "POST") {
    return new Response("Method Not Allowed", { status: 405, headers: { Allow: "POST" } });
  }
  return new Response(null, {
    status: 303,
    headers: {
      Location: hasPassphrase ? "/_auth/login" : "/",
      "Set-Cookie": buildCookieHeader("", 0, isHttps),
      "Cache-Control": "no-store",
    },
  });
}

const LOGIN_COPY = {
  en: {
    lang: "en", dir: "ltr", title: "Kurd TV — Family Access", badge: "LIVE TV · KURDISH & ARABIC",
    heading: "Kurd TV", subtitle: "Private family live television",
    placeholder: "Enter household passphrase", submit: "Sign In",
    error: "Incorrect passphrase. Please try again.",
    persist: "Stays signed in on this TV across stops & restarts until browser memory is cleared.",
  },
  ckb: {
    lang: "ckb", dir: "rtl", title: "کورد تیڤی — چوونەژوورەوە", badge: "پەخشی ڕاستەوخۆ · کوردی و عەرەبی",
    heading: "کورد تیڤی", subtitle: "تەلەڤیزیۆنی تایبەتی خێزانی",
    placeholder: "وشەی نهێنی بنووسە", submit: "چوونەژوورەوە",
    error: "وشەی نهێنی هەڵەیە. تکایە دووبارە هەوڵ بدەوە.",
    persist: "ئەم تیڤی و ئامێرە دوای کوژاندنەوە و داگیرساندنەوەش هەر لە ژوورەوە دەمێنێتەوە تا بیرگەی وێبگەڕ بسڕیتەوە.",
  },
  kmr: {
    lang: "kmr", dir: "ltr", title: "Kurd TV — Têketina Malbatî", badge: "WEŞANA ZINDÎ · KURDÎ Û EREBÎ",
    heading: "Kurd TV", subtitle: "Televîzyona zindî ya taybet ji bo malbatê",
    placeholder: "Şîfreya malbatê binivîse", submit: "Têkeve",
    error: "Şîfre çewt e. Ji kerema xwe dîsa biceribîne.",
    persist: "Piştî têketinê, TV di rawestandin û ji nû ve vekirinê de jî têketî dimîne heta ku çerez bên paqijkirin.",
  },
};

const LOGIN_LANG_TABS = [
  ["en", "English"],
  ["ckb", "سۆرانی"],
  ["kmr", "Kurmancî"],
];

function resolveLoginLang(queryLang, acceptLangHeader) {
  const q = String(queryLang || "").trim().toLowerCase();
  if (q === "en" || q === "ckb" || q === "kmr") {
    return q;
  }
  const accept = String(acceptLangHeader || "").toLowerCase();
  if (accept.includes("ckb")) {
    return "ckb";
  }
  if (accept.includes("kmr") || /\bku\b/.test(accept)) {
    return "kmr";
  }
  return "en";
}

function renderLoginHtml(hasError, langCode = "en") {
  const copy = LOGIN_COPY[langCode] || LOGIN_COPY.en;
  const errBlock = hasError
    ? `<p class="login-error" role="alert">${copy.error}</p>`
    : "";
  const langLinks = LOGIN_LANG_TABS.map(([code, label]) => {
    const active = code === copy.lang ? ' active" aria-current="page' : "";
    const href = hasError ? `/_auth/login?lang=${code}&amp;err=1` : `/_auth/login?lang=${code}`;
    return `<a class="login-lang-link${active}" href="${href}">${label}</a>`;
  }).join("");
  return `<!DOCTYPE html>
<html lang="${copy.lang}" dir="${copy.dir}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <meta name="referrer" content="strict-origin-when-cross-origin">
  <meta name="theme-color" content="#05070d">
  <title>${copy.title}</title>
  <link rel="preload" href="/assets/fonts/Vazirmatn-Regular.woff2" as="font" type="font/woff2" crossorigin>
  <link rel="preload" href="/assets/fonts/Vazirmatn-Bold.woff2" as="font" type="font/woff2" crossorigin>
  <link rel="manifest" href="/manifest.webmanifest">
  <link rel="icon" type="image/svg+xml" href="/icons/icon.svg">
  <link rel="apple-touch-icon" href="/icons/icon-192.png">
  <link rel="stylesheet" href="/styles.css">
</head>
<body class="login-shell">
  <main class="login-card">
    <nav class="login-lang-nav" aria-label="Language">${langLinks}</nav>
    <div class="login-crest-wrap">
      <img class="login-crest" src="/icons/icon.svg" width="68" height="68" alt="Kurd TV">
    </div>
    <p class="login-badge">${copy.badge}</p>
    <h1>${copy.heading}</h1>
    <p class="login-subtitle">${copy.subtitle}</p>
    ${errBlock}
    <form class="login-form" method="POST" action="/_auth/login">
      <input type="hidden" name="lang" value="${copy.lang}">
      <input
        id="login-passphrase"
        class="login-input"
        type="password"
        name="passphrase"
        autocomplete="current-password"
        enterkeyhint="go"
        aria-label="${copy.placeholder}"
        placeholder="${copy.placeholder}"
        required
        autofocus
      >
      <button class="login-submit" type="submit">${copy.submit}</button>
    </form>
    <p class="login-persist-note">${copy.persist}</p>
  </main>
</body>
</html>`;
}

async function handleLoginRequest(request, env, isHttps) {
  if (request.method === "GET") {
    const reqUrl = new URL(request.url);
    const hasError = reqUrl.searchParams.get("err") === "1";
    const langCode = resolveLoginLang(reqUrl.searchParams.get("lang"), request.headers.get("Accept-Language"));
    return new Response(renderLoginHtml(hasError, langCode), {
      status: 200,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        "Referrer-Policy": "strict-origin-when-cross-origin",
        "X-Content-Type-Options": "nosniff",
        "X-Frame-Options": "DENY",
        "Content-Security-Policy": "default-src 'self'; img-src 'self'; style-src 'self'; font-src 'self'; form-action 'self'; base-uri 'self'; frame-ancestors 'none'",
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
  const formLang = resolveLoginLang(form.get("lang"), request.headers.get("Accept-Language"));
  const expected = String(env.ACCESS_PASSPHRASE || "");
  const valid = await verifyPassphraseConstantTime(submitted, expected);
  if (!valid) {
    const errLoc = form.get("lang") ? `/_auth/login?lang=${formLang}&err=1` : "/_auth/login?err=1";
    return new Response(null, { status: 303, headers: { Location: errLoc, "Cache-Control": "no-store" } });
  }
  const signingSecret = String(env.SESSION_SIGNING_SECRET || expected);
  const token = await signSessionToken(signingSecret);
  return new Response(null, {
    status: 303,
    headers: {
      Location: "/",
      "Set-Cookie": buildCookieHeader(token, COOKIE_MAX_AGE_SECONDS, isHttps),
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
    return withTvCorsHeaders(await next(), url, fromQuery ? token : "", false);
  }
  if (passphrase) {
    const signingSecret = String(env.SESSION_SIGNING_SECRET || passphrase);
    const cookieToken = extractCookie(request.headers.get("Cookie"), COOKIE_NAME);
    if (await verifySessionToken(cookieToken, signingSecret)) {
      return withTvCorsHeaders(await next(), url, "", true);
    }
  }
  if (!expectedToken && !passphrase) {
    return withTvCorsHeaders(await next(), url, "", false);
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

async function parseBoundedJsonBody(request) {
  try {
    const raw = await request.text();
    if (raw.length > 4096) { return { status: 413, body: null }; }
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? { status: 200, body: parsed } : { status: 400, body: null };
  } catch {
    return { status: 400, body: null };
  }
}

function sanitizeClientErrorEntry(body) {
  return {
    ts: String(body.ts || new Date().toISOString()).slice(0, 40),
    kind: String(body.kind || "runtime_error").slice(0, 40),
    channelId: String(body.channelId || "").slice(0, 64),
    channelName: String(body.channelName || "").slice(0, 80),
    detail: String(body.detail || "").slice(0, 260),
    meta: body.meta && typeof body.meta === "object" ? body.meta : {},
  };
}

async function handleErrorLogRequest(request, env) {
  if (request.method !== "POST") {
    return new Response("Method Not Allowed", { status: 405, headers: { Allow: "POST" } });
  }
  const passphrase = String(env?.ACCESS_PASSPHRASE || "");
  if (passphrase) {
    const cookieToken = extractCookie(request.headers.get("Cookie"), COOKIE_NAME);
    if (!(await verifySessionToken(cookieToken, String(env.SESSION_SIGNING_SECRET || passphrase)))) {
      return new Response("Unauthorized", { status: 401, headers: { "Cache-Control": "no-store" } });
    }
  }
  const parsed = await parseBoundedJsonBody(request);
  if (!parsed.body) {
    return new Response(parsed.status === 413 ? "Payload Too Large" : "Bad Request", { status: parsed.status, headers: { "Cache-Control": "no-store" } });
  }
  console.error("[KTV_CLIENT_ERROR]", JSON.stringify(sanitizeClientErrorEntry(parsed.body)));
  return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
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
  if (url.pathname === "/_logs/error") {
    return handleErrorLogRequest(request, env);
  }
  if (isTvSyncPath(url.pathname)) {
    return handleTvSyncRequest(request, url, env, next);
  }

  const passphrase = env?.ACCESS_PASSPHRASE;
  const isHttps = url.protocol === "https:";
  if (url.pathname === "/_auth/logout") {
    return handleLogoutRequest(request, isHttps, Boolean(passphrase));
  }
  if (!passphrase) {
    return next();
  }
  if (url.pathname === "/_auth/login") {
    return handleLoginRequest(request, env, isHttps);
  }
  if (isPublicPath(url.pathname)) {
    return next();
  }

  const signingSecret = String(env.SESSION_SIGNING_SECRET || passphrase);
  const cookieToken = extractCookie(request.headers.get("Cookie"), COOKIE_NAME);
  if (await verifySessionToken(cookieToken, signingSecret)) {
    const resp = await next();
    if (request.method === "GET" && SESSION_RENEW_PATHS.has(url.pathname)) {
      const renewalToken = cookieToken.startsWith("0.")
        ? cookieToken
        : await signSessionToken(signingSecret);
      return withRenewedSessionCookie(resp, renewalToken, isHttps);
    }
    return resp;
  }
  return new Response(null, {
    status: 302,
    headers: { Location: "/_auth/login", "Cache-Control": "no-store" },
  });
}
