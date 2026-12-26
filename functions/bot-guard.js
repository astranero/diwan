/**
 * Zero-billing ($0) bot brute-force guard and "hackable" honeypot detectors
 * for Diwan Cloudflare Pages Functions (no onRequest export — helper module only).
 */

export const DEFAULT_RICKROLL_URL = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";
export const HONEYPOT_FIELD_NAME = "diwan_fax_ext";
export const FAIL_COOKIE_NAME = "ktv_fail";
export const ROLE_COOKIE_NAME = "ktv_role";

const RICKROLL_URL_RE = /^https:\/\/(?:www\.youtube\.com\/watch\?v=|youtu\.be\/)([A-Za-z0-9_-]{11})$/;
const MAX_TRACKED_IPS = 2048;
const MAX_INSPECT_LEN = 512;
const BURST_WINDOW_MS = 3_000;
const BURST_LIMIT = 3;
const SUSTAINED_WINDOW_MS = 10 * 60 * 1000;
const SUSTAINED_LIMIT = 5;
const TV_SYNC_LIMIT = 8;
const COOLDOWN_MS = 10 * 60 * 1000;
const COOLDOWN_SECONDS = 600;
const FAIL_COOKIE_RE = /^(\d{1,3})\.(\d{9,12})\.([A-Za-z0-9_-]{20,64})$/;
const SQL_BOOLEAN_RE = /(?:^|[\s'"`])(?:or|and)\s+['"]?\d+['"]?\s*=\s*['"]?\d+/i;

const BYPASS_QUERY_RULES = new Map([
  ["admin", new Set(["1", "true", "yes"])],
  ["debug", new Set(["1", "true", "yes"])],
  ["bypass", new Set(["1", "true", "yes"])],
  ["auth", new Set(["0", "false", "off"])],
  ["role", new Set(["admin", "root", "superuser"])],
]);

const SCANNER_EXACT_PATHS = new Set([
  "/.env", "/.env.local", "/.env.production", "/.git/config", "/.git/head",
  "/wp-admin", "/wp-login.php", "/phpmyadmin", "/pma", "/xmlrpc.php",
  "/config.php", "/server-status", "/api/v1/debug", "/backup/db-dump.sql",
  "/secret-tv-backdoor", "/shell", "/console",
]);

const SCANNER_PREFIXES = ["/wp-admin/", "/.git/", "/phpmyadmin/"];

const EXPLOIT_LITERALS = [
  "' or ", "\" or ", "1=1", "union select", "drop table", "sleep(",
  "benchmark(", "$ne", "$gt", "<script", "javascript:", "onerror=",
  "../", "etc/passwd", "; cat", "$(", "`id`", "'--", "\"--",
];

const encoder = new TextEncoder();
const ipTracker = new Map();

export function isHoneypotEnabled(env) {
  return Boolean(env?.ACCESS_PASSPHRASE) && String(env?.HONEYPOT_ENABLED ?? "1").trim() !== "0";
}

export function resolveRickrollUrl(env) {
  const raw = String(env?.RICKROLL_URL || "").trim();
  return RICKROLL_URL_RE.test(raw) ? raw : DEFAULT_RICKROLL_URL;
}

export function extractYoutubeVideoId(url) {
  const match = RICKROLL_URL_RE.exec(String(url || "").trim());
  return match ? match[1] : "dQw4w9WgXcQ";
}

export function extractCookieValue(cookieHeader, name) {
  if (!cookieHeader) { return ""; }
  for (const part of cookieHeader.split(";")) {
    const [k, ...rest] = part.trim().split("=");
    if (k === name) { return rest.join("="); }
  }
  return "";
}

export function getClientIp(request) {
  const cfIp = request.headers.get("CF-Connecting-IP");
  if (cfIp) { return cfIp.trim().slice(0, 64); }
  const xff = request.headers.get("X-Forwarded-For") || "";
  const first = xff.split(",")[0].trim();
  return first ? first.slice(0, 64) : "unknown";
}

export function bytesToBase64Url(bytes) {
  let binary = "";
  for (const b of bytes) { binary += String.fromCharCode(b); }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export function base64UrlToBytes(str) {
  const padded = str.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (str.length % 4)) % 4);
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) { out[i] = binary.charCodeAt(i); }
  return out;
}

async function importFailKey(secret) {
  const material = encoder.encode(`kurdish-tv-fail-v1:${secret}`);
  return crypto.subtle.importKey("raw", material, { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

export async function signFailCookieValue(count, windowStartSec, secret) {
  const payload = `${count}.${windowStartSec}`;
  const key = await importFailKey(secret);
  const sig = await crypto.subtle.sign("HMAC", key, encoder.encode(payload));
  return `${payload}.${bytesToBase64Url(new Uint8Array(sig))}`;
}

export async function verifyFailCookieValue(raw, secret, nowSec) {
  const match = FAIL_COOKIE_RE.exec(String(raw || "").trim());
  if (!match || !secret) { return null; }
  const count = Number(match[1]);
  const windowStartSec = Number(match[2]);
  if (nowSec - windowStartSec > COOLDOWN_SECONDS || windowStartSec > nowSec + 60) { return null; }
  let sigBytes;
  try { sigBytes = base64UrlToBytes(match[3]); } catch { return null; }
  const key = await importFailKey(secret);
  const ok = await crypto.subtle.verify("HMAC", key, sigBytes, encoder.encode(`${count}.${windowStartSec}`));
  return ok ? { count, windowStartSec } : null;
}

export function buildAuxiliaryCookieHeader(name, value, maxAge, isHttps, httpOnly) {
  const safeMax = Math.max(0, Math.floor(maxAge));
  const expires = safeMax === 0
    ? new Date(0).toUTCString()
    : new Date(Date.now() + safeMax * 1000).toUTCString();
  const attrs = [`${name}=${value}`, "Path=/", `Max-Age=${safeMax}`, `Expires=${expires}`, "SameSite=Lax"];
  if (httpOnly) { attrs.push("HttpOnly"); }
  if (isHttps) { attrs.push("Secure"); }
  return attrs.join("; ");
}

function getPopCache() {
  try { return globalThis.caches?.default || null; } catch { return null; }
}

async function buildPopCacheKey(ip) {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(`ktv-ip-v1:${ip}`));
  const hex = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
  return new Request(`https://ktv-ratelimit.internal/fail/${hex}`);
}

async function readPopCooldown(ip, nowMs) {
  const cache = getPopCache();
  if (!cache || ip === "unknown") { return 0; }
  try {
    const hit = await cache.match(await buildPopCacheKey(ip));
    if (!hit) { return 0; }
    const until = Number(await hit.text());
    return Number.isFinite(until) && until > nowMs ? until : 0;
  } catch { return 0; }
}

function writePopCooldown(ip, untilMs, context) {
  const cache = getPopCache();
  if (!cache || ip === "unknown") { return; }
  const task = (async () => {
    try {
      const key = await buildPopCacheKey(ip);
      const resp = new Response(String(untilMs), { headers: { "Cache-Control": `public, s-maxage=${COOLDOWN_SECONDS}` } });
      await cache.put(key, resp);
    } catch { /* best-effort edge cache */ }
  })();
  if (typeof context?.waitUntil === "function") { context.waitUntil(task); }
}

function evictStaleEntries(nowMs) {
  if (ipTracker.size < MAX_TRACKED_IPS) { return; }
  for (const [key, entry] of ipTracker) {
    const inactive = entry.cooldownUntil <= nowMs && entry.loginTimes.length === 0 && entry.tvSyncTimes.length === 0;
    if (inactive || ipTracker.size >= MAX_TRACKED_IPS) {
      ipTracker.delete(key);
      if (ipTracker.size < MAX_TRACKED_IPS - 128) { break; }
    }
  }
}

function getOrCreateEntry(ip, nowMs) {
  let entry = ipTracker.get(ip);
  if (!entry) {
    evictStaleEntries(nowMs);
    entry = { loginTimes: [], tvSyncTimes: [], cooldownUntil: 0 };
    ipTracker.set(ip, entry);
  }
  const cutoff = nowMs - SUSTAINED_WINDOW_MS;
  entry.loginTimes = entry.loginTimes.filter((t) => t >= cutoff);
  entry.tvSyncTimes = entry.tvSyncTimes.filter((t) => t >= cutoff);
  return entry;
}

export async function isBotInCooldown(request, secret, nowMs = Date.now()) {
  const ip = getClientIp(request);
  const mem = ipTracker.get(ip);
  if (mem && mem.cooldownUntil > nowMs) { return true; }
  const rawCookie = extractCookieValue(request.headers.get("Cookie"), FAIL_COOKIE_NAME);
  if (rawCookie) {
    const parsed = await verifyFailCookieValue(rawCookie, secret, Math.floor(nowMs / 1000));
    if (parsed && parsed.count >= SUSTAINED_LIMIT) { return true; }
  }
  const popUntil = await readPopCooldown(ip, nowMs);
  if (popUntil > nowMs) {
    getOrCreateEntry(ip, nowMs).cooldownUntil = popUntil;
    return true;
  }
  return false;
}

export function tripBotCooldown(request, context, nowMs = Date.now()) {
  const ip = getClientIp(request);
  const entry = getOrCreateEntry(ip, nowMs);
  entry.cooldownUntil = nowMs + COOLDOWN_MS;
  writePopCooldown(ip, entry.cooldownUntil, context);
}

export async function recordLoginFailure(request, secret, isHttps, context, nowMs = Date.now()) {
  const ip = getClientIp(request);
  const entry = getOrCreateEntry(ip, nowMs);
  entry.loginTimes.push(nowMs);
  const nowSec = Math.floor(nowMs / 1000);
  const prevCookie = await verifyFailCookieValue(extractCookieValue(request.headers.get("Cookie"), FAIL_COOKIE_NAME), secret, nowSec);
  const cookieCount = (prevCookie ? prevCookie.count : 0) + 1;
  const windowStartSec = prevCookie ? prevCookie.windowStartSec : nowSec;
  const burstCount = entry.loginTimes.filter((t) => nowMs - t <= BURST_WINDOW_MS).length;
  const sustainedCount = Math.max(entry.loginTimes.length, cookieCount);
  const tripped = burstCount >= BURST_LIMIT || sustainedCount >= SUSTAINED_LIMIT;
  if (tripped) {
    entry.cooldownUntil = nowMs + COOLDOWN_MS;
    writePopCooldown(ip, entry.cooldownUntil, context);
  }
  const signedVal = await signFailCookieValue(sustainedCount, windowStartSec, secret);
  const setFailCookie = buildAuxiliaryCookieHeader(FAIL_COOKIE_NAME, signedVal, COOLDOWN_SECONDS, isHttps, true);
  return { tripped, burstCount, sustainedCount, setFailCookie };
}

export function recordTvSyncFailure(request, context, nowMs = Date.now()) {
  const ip = getClientIp(request);
  const entry = getOrCreateEntry(ip, nowMs);
  entry.tvSyncTimes.push(nowMs);
  const tripped = entry.cooldownUntil > nowMs || entry.tvSyncTimes.length >= TV_SYNC_LIMIT;
  if (tripped) {
    entry.cooldownUntil = nowMs + COOLDOWN_MS;
    writePopCooldown(ip, entry.cooldownUntil, context);
  }
  return tripped;
}

export function clearIpFailures(request) {
  ipTracker.delete(getClientIp(request));
}

export function detectHoneypotField(form) {
  return String(form.get(HONEYPOT_FIELD_NAME) || "").trim().length > 0;
}

export function detectCookieEscalation(request) {
  const role = extractCookieValue(request.headers.get("Cookie"), ROLE_COOKIE_NAME).trim().toLowerCase();
  return role && role !== "guest" ? "cookie" : "";
}

function looksLikeForgedJwtToken(raw) {
  const token = String(raw || "").trim().slice(0, MAX_INSPECT_LEN);
  if (!token.startsWith("eyJ")) { return false; }
  const parts = token.split(".");
  if (parts.length !== 3 || !parts[0] || !parts[1]) { return false; }
  try {
    const header = JSON.parse(new TextDecoder().decode(base64UrlToBytes(parts[0])));
    return Boolean(header && typeof header === "object" && typeof header.alg === "string");
  } catch { return false; }
}

export function detectForgedJwt(request) {
  const auth = String(request.headers.get("Authorization") || "").trim();
  if (auth.toLowerCase().startsWith("bearer ") && looksLikeForgedJwtToken(auth.slice(7))) {
    return "jwt";
  }
  const sessionCookie = extractCookieValue(request.headers.get("Cookie"), "ktv_session");
  return looksLikeForgedJwtToken(sessionCookie) ? "jwt" : "";
}

export function detectBypassQuery(url) {
  for (const [param, allowedVals] of BYPASS_QUERY_RULES) {
    const val = url.searchParams.get(param);
    if (val !== null && allowedVals.has(val.trim().toLowerCase())) { return "bypass"; }
  }
  return "";
}

export function isScannerReconPath(pathname) {
  const lower = String(pathname || "").toLowerCase().slice(0, MAX_INSPECT_LEN);
  if (SCANNER_EXACT_PATHS.has(lower)) { return "recon"; }
  return SCANNER_PREFIXES.some((prefix) => lower.startsWith(prefix)) ? "recon" : "";
}

export function detectPassphraseExploit(raw) {
  const text = String(raw || "").slice(0, MAX_INSPECT_LEN).toLowerCase();
  if (!text) { return ""; }
  if (EXPLOIT_LITERALS.some((needle) => text.includes(needle))) { return "sqli"; }
  return SQL_BOOLEAN_RE.test(text) ? "sqli" : "";
}

export function detectUnauthRequestTrap(request, url) {
  return (
    detectCookieEscalation(request)
    || detectForgedJwt(request)
    || detectBypassQuery(url)
    || isScannerReconPath(url.pathname)
  );
}

export function buildRickrollYouTubeRedirect(env, status = 303, extraCookies = []) {
  const headers = new Headers({ Location: resolveRickrollUrl(env), "Cache-Control": "no-store" });
  for (const c of extraCookies) { if (c) { headers.append("Set-Cookie", c); } }
  return new Response(null, { status, headers });
}

export function clearBotGuardForTests() {
  ipTracker.clear();
}
