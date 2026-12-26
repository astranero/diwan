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

import { dispatchErrorWebhook, renderLoginHtml, resolveLoginLang } from "./auth-view.js";
import {
  FAIL_COOKIE_NAME, ROLE_COOKIE_NAME, base64UrlToBytes, buildAuxiliaryCookieHeader,
  buildRickrollYouTubeRedirect, bytesToBase64Url, clearIpFailures, detectHoneypotField,
  detectPassphraseExploit, detectUnauthRequestTrap, extractCookieValue, isBotInCooldown,
  isHoneypotEnabled, recordLoginFailure, recordTvSyncFailure, tripBotCooldown,
} from "./bot-guard.js";
import { buildTrapRedirectResponse, handleDecoyEndpoint, logHoneypotHit } from "./honeypot-view.js";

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
  "/rickroll.js",
  "/_auth/login",
]);
const PUBLIC_PREFIXES = ["/icons/", "/assets/fonts/"];
const TV_DATA_PATHS = new Set([
  "/data/catalog.json",
  "/data/starter-packs.json",
  "/data/world-index.json",
  "/data/kurdish.m3u",
  "/data/kurdish-plus-free-packs.m3u",
  "/data/epg.xml",
  "/data/epg.xml.gz",
]);
const MSX_NAV_PATHS = new Set(["/msx/start.json", "/msx/menu.json", "/msx/world-regions.json"]);
const MSX_NAV_URL_RE = /^(menu:|content:)?https?:\/\/[^/\s]+\/msx\/([a-z0-9][a-z0-9_-]*)\.json(?:\?.*)?$/i;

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

function rewriteMsxMenuEntries(menu, origin, suffix) {
  return menu.map((item) =>
    item && typeof item === "object" && typeof item.data === "string"
      ? { ...item, data: rewriteMsxTargetUrl(item.data, origin, suffix) }
      : item
  );
}

function rewriteMsxPageActions(pages, origin, suffix) {
  return pages.map((page) => {
    if (!page || typeof page !== "object" || !Array.isArray(page.items)) {
      return page;
    }
    const items = page.items.map((item) =>
      item && typeof item === "object" && typeof item.action === "string"
        ? { ...item, action: rewriteMsxTargetUrl(item.action, origin, suffix) }
        : item
    );
    return { ...page, items };
  });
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
  } else if (pathname === "/msx/menu.json" && Array.isArray(doc.menu)) {
    doc.menu = rewriteMsxMenuEntries(doc.menu, origin, suffix);
  } else if (pathname === "/msx/world-regions.json" && Array.isArray(doc.pages)) {
    doc.pages = rewriteMsxPageActions(doc.pages, origin, suffix);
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

async function handleLoginGet(request, env, isHttps) {
  const reqUrl = new URL(request.url);
  const honeypot = isHoneypotEnabled(env);
  if (honeypot) {
    const trapVia = detectUnauthRequestTrap(request, reqUrl);
    if (trapVia) {
      logHoneypotHit(trapVia, request, reqUrl);
      return buildTrapRedirectResponse(trapVia, isHttps, 302);
    }
  }
  const hasError = reqUrl.searchParams.get("err") === "1";
  const showPass = reqUrl.searchParams.get("show") === "1";
  const langCode = resolveLoginLang(reqUrl.searchParams.get("lang"), request.headers.get("Accept-Language"));
  const headers = new Headers({
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": "no-store",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Content-Security-Policy": "default-src 'self'; img-src 'self'; style-src 'self'; font-src 'self'; form-action 'self'; base-uri 'self'; frame-ancestors 'none'",
  });
  if (honeypot) {
    headers.append("Set-Cookie", buildAuxiliaryCookieHeader(ROLE_COOKIE_NAME, "guest", 86400, isHttps, false));
  }
  return new Response(renderLoginHtml(hasError, langCode, showPass), { status: 200, headers });
}

async function handleFailedLogin(context, opts) {
  const { request, env } = context;
  const errLoc = opts.hasExplicitLang ? `/_auth/login?lang=${opts.formLang}&err=1` : "/_auth/login?err=1";
  if (!isHoneypotEnabled(env)) {
    return new Response(null, { status: 303, headers: { Location: errLoc, "Cache-Control": "no-store" } });
  }
  const exploitVia = detectPassphraseExploit(opts.submitted);
  if (exploitVia) {
    logHoneypotHit(exploitVia, request, new URL(request.url));
    return buildTrapRedirectResponse(exploitVia, opts.isHttps, 303);
  }
  const failRes = await recordLoginFailure(request, opts.signingSecret, opts.isHttps, context);
  if (failRes.tripped) {
    logHoneypotHit("bot", request, new URL(request.url));
    return buildRickrollYouTubeRedirect(env, 303, [failRes.setFailCookie]);
  }
  return new Response(null, {
    status: 303,
    headers: { Location: errLoc, "Set-Cookie": failRes.setFailCookie, "Cache-Control": "no-store" },
  });
}

async function buildLoginSuccessResponse(request, signingSecret, isHttps) {
  clearIpFailures(request);
  const token = await signSessionToken(signingSecret);
  const headers = new Headers({ Location: "/", "Cache-Control": "no-store" });
  headers.append("Set-Cookie", buildCookieHeader(token, COOKIE_MAX_AGE_SECONDS, isHttps));
  const rawCookies = request.headers.get("Cookie") || "";
  if (extractCookieValue(rawCookies, FAIL_COOKIE_NAME)) {
    headers.append("Set-Cookie", buildAuxiliaryCookieHeader(FAIL_COOKIE_NAME, "", 0, isHttps, true));
  }
  if (extractCookieValue(rawCookies, ROLE_COOKIE_NAME)) {
    headers.append("Set-Cookie", buildAuxiliaryCookieHeader(ROLE_COOKIE_NAME, "", 0, isHttps, false));
  }
  return new Response(null, { status: 303, headers });
}

async function handleLoginPost(context, isHttps) {
  const { request, env } = context;
  const expected = String(env.ACCESS_PASSPHRASE || "");
  const signingSecret = String(env.SESSION_SIGNING_SECRET || expected);
  const honeypot = isHoneypotEnabled(env);
  if (honeypot && (await isBotInCooldown(request, signingSecret))) {
    logHoneypotHit("bot", request, new URL(request.url));
    return buildRickrollYouTubeRedirect(env, 303);
  }
  let form;
  try { form = await request.formData(); } catch {
    return new Response("Bad Request", { status: 400, headers: { "Cache-Control": "no-store" } });
  }
  if (honeypot && detectHoneypotField(form)) {
    tripBotCooldown(request, context);
    logHoneypotHit("bot", request, new URL(request.url));
    return buildRickrollYouTubeRedirect(env, 303);
  }
  const submitted = String(form.get("passphrase") || "");
  const formLang = resolveLoginLang(form.get("lang"), request.headers.get("Accept-Language"));
  if (await verifyPassphraseConstantTime(submitted, expected)) {
    return buildLoginSuccessResponse(request, signingSecret, isHttps);
  }
  return handleFailedLogin(context, {
    signingSecret, isHttps, submitted, formLang, hasExplicitLang: Boolean(form.get("lang")),
  });
}

async function handleLoginRequest(context, isHttps) {
  const { request, env } = context;
  if (request.method === "GET") { return handleLoginGet(request, env, isHttps); }
  if (request.method !== "POST") {
    return new Response("Method Not Allowed", { status: 405, headers: { Allow: "GET, POST" } });
  }
  return handleLoginPost(context, isHttps);
}

async function resolveTvSyncAuthMode(request, url, env) {
  const expectedToken = String(env?.TV_SYNC_TOKEN || "");
  const passphrase = String(env?.ACCESS_PASSPHRASE || "");
  const { token, fromQuery } = extractTvSyncToken(request, url);
  if (expectedToken && (await verifyPassphraseConstantTime(token, expectedToken))) {
    return { allowed: true, queryToken: fromQuery ? token : "", authActive: false, suppliedToken: token };
  }
  if (passphrase) {
    const signingSecret = String(env.SESSION_SIGNING_SECRET || passphrase);
    const cookieToken = extractCookieValue(request.headers.get("Cookie"), COOKIE_NAME);
    if (await verifySessionToken(cookieToken, signingSecret)) {
      return { allowed: true, queryToken: "", authActive: true, suppliedToken: token };
    }
  }
  const openAccess = !expectedToken && !passphrase;
  return { allowed: openAccess, queryToken: "", authActive: false, suppliedToken: token };
}

async function handleTvSyncRequest(context, url) {
  const { request, env, next } = context;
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
  const auth = await resolveTvSyncAuthMode(request, url, env);
  if (auth.allowed) {
    return withTvCorsHeaders(await next(), url, auth.queryToken, auth.authActive);
  }
  if (isHoneypotEnabled(env) && auth.suppliedToken && recordTvSyncFailure(request, context)) {
    logHoneypotHit("bot", request, url);
    return buildRickrollYouTubeRedirect(env, 302);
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

async function isAuthorizedErrorLogRequest(request, url, env) {
  const expectedToken = String(env?.TV_SYNC_TOKEN || "");
  const { token } = extractTvSyncToken(request, url);
  if (expectedToken && (await verifyPassphraseConstantTime(token, expectedToken))) {
    return true;
  }
  const passphrase = String(env?.ACCESS_PASSPHRASE || "");
  if (!passphrase) { return true; }
  const cookieToken = extractCookieValue(request.headers.get("Cookie"), COOKIE_NAME);
  return verifySessionToken(cookieToken, String(env.SESSION_SIGNING_SECRET || passphrase));
}

async function handleErrorLogRequest(context, url) {
  const { request, env } = context;
  const corsHeaders = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, X-TV-Sync-Token",
    "Cache-Control": "no-store",
  };
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders });
  }
  if (request.method !== "POST") {
    return new Response("Method Not Allowed", { status: 405, headers: { ...corsHeaders, Allow: "POST, OPTIONS" } });
  }
  if (!(await isAuthorizedErrorLogRequest(request, url, env))) {
    return new Response("Unauthorized", { status: 401, headers: corsHeaders });
  }
  const parsed = await parseBoundedJsonBody(request);
  if (!parsed.body) {
    return new Response(parsed.status === 413 ? "Payload Too Large" : "Bad Request", { status: parsed.status, headers: corsHeaders });
  }
  const entry = sanitizeClientErrorEntry(parsed.body);
  console.error("[KTV_CLIENT_ERROR]", JSON.stringify(entry));
  if (env?.ERROR_WEBHOOK_URL) {
    const task = dispatchErrorWebhook(entry, env, request);
    if (typeof context.waitUntil === "function") { context.waitUntil(task); } else { await task; }
  }
  return new Response(null, { status: 204, headers: corsHeaders });
}

async function handleProtectedAppRequest(context, url, isHttps) {
  const { request, env, next } = context;
  const signingSecret = String(env.SESSION_SIGNING_SECRET || env.ACCESS_PASSPHRASE);
  const cookieToken = extractCookieValue(request.headers.get("Cookie"), COOKIE_NAME);
  if (await verifySessionToken(cookieToken, signingSecret)) {
    const resp = await next();
    if (request.method === "GET" && SESSION_RENEW_PATHS.has(url.pathname)) {
      const renewalToken = cookieToken.startsWith("0.") ? cookieToken : await signSessionToken(signingSecret);
      return withRenewedSessionCookie(resp, renewalToken, isHttps);
    }
    return resp;
  }
  const trapVia = isHoneypotEnabled(env) ? detectUnauthRequestTrap(request, url) : "";
  if (trapVia) {
    logHoneypotHit(trapVia, request, url);
    return buildTrapRedirectResponse(trapVia, isHttps, 302);
  }
  return new Response(null, { status: 302, headers: { Location: "/_auth/login", "Cache-Control": "no-store" } });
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
  if (url.pathname === "/_logs/error") { return handleErrorLogRequest(context, url); }
  if (isTvSyncPath(url.pathname)) { return handleTvSyncRequest(context, url); }

  const passphrase = env?.ACCESS_PASSPHRASE;
  const isHttps = url.protocol === "https:";
  if (url.pathname === "/_auth/logout") { return handleLogoutRequest(request, isHttps, Boolean(passphrase)); }
  if (!passphrase) { return next(); }
  if (isHoneypotEnabled(env)) {
    const decoyResp = await handleDecoyEndpoint(request, url, env, isHttps);
    if (decoyResp) { return decoyResp; }
  }
  if (url.pathname === "/_auth/login") { return handleLoginRequest(context, isHttps); }
  if (isPublicPath(url.pathname)) { return next(); }
  return handleProtectedAppRequest(context, url, isHttps);
}
