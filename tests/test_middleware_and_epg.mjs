import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  COOKIE_MAX_AGE_SECONDS,
  isPublicPath,
  signSessionToken,
  verifySessionToken,
  verifyPassphraseConstantTime,
  onRequest,
} from "../functions/_middleware.js";
import { parseXmltvTimestamp, findNowAndNext, pickLocalizedField } from "../web/epg.js";

describe("Cloudflare Pages Signed HttpOnly Cookie Middleware", () => {
  const SECRET = "test-household-passphrase-2026";

  it("passes through when ACCESS_PASSPHRASE is not configured", async () => {
    let nextCalled = false;
    const resp = await onRequest({
      request: new Request("https://kurd.example.pages.dev/"),
      env: {},
      next: async () => {
        nextCalled = true;
        return new Response("ok", { status: 200 });
      },
    });
    assert.equal(nextCalled, true);
    assert.equal(resp.status, 200);
  });

  it("keeps manifest, sw.js, icons, styles, and fonts accessible for PWA install and updates", async () => {
    for (const path of ["/manifest.webmanifest", "/sw.js", "/icons/icon-192.png", "/styles.css", "/assets/fonts/Vazirmatn-Regular.woff2"]) {
      assert.equal(isPublicPath(path), true, `Expected public path: ${path}`);
      const resp = await onRequest({
        request: new Request(`https://kurd.example.pages.dev${path}`),
        env: { ACCESS_PASSPHRASE: SECRET },
        next: async () => new Response("public-asset", { status: 200 }),
      });
      assert.equal(resp.status, 200);
    }
  });

  it("hardens login/logout endpoints against malformed POST bodies and GET logout", async () => {
    const loginGet = await onRequest({
      request: new Request("https://kurd.example.pages.dev/_auth/login"),
      env: { ACCESS_PASSPHRASE: SECRET },
      next: async () => new Response("unreachable", { status: 500 }),
    });
    assert.equal(loginGet.status, 200);
    assert.equal(loginGet.headers.get("X-Content-Type-Options"), "nosniff");
    assert.equal(loginGet.headers.get("X-Frame-Options"), "DENY");

    const badJsonPost = await onRequest({
      request: new Request("https://kurd.example.pages.dev/_auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: '{"passphrase":"test"}',
      }),
      env: { ACCESS_PASSPHRASE: SECRET },
      next: async () => new Response("unreachable", { status: 500 }),
    });
    assert.equal(badJsonPost.status, 400);

    const logoutGet = await onRequest({
      request: new Request("https://kurd.example.pages.dev/_auth/logout", { method: "GET" }),
      env: { ACCESS_PASSPHRASE: SECRET },
      next: async () => new Response("should-not-fall-through", { status: 404 }),
    });
    assert.equal(logoutGet.status, 405);
    assert.equal(logoutGet.headers.get("Allow"), "POST");

    const logoutPost = await onRequest({
      request: new Request("https://kurd.example.pages.dev/_auth/logout", { method: "POST" }),
      env: { ACCESS_PASSPHRASE: SECRET },
      next: async () => new Response("unreachable", { status: 500 }),
    });
    assert.equal(logoutPost.status, 303);
    assert.ok((logoutPost.headers.get("Set-Cookie") || "").includes("Max-Age=0"));
  });

  it("redirects unauthenticated root requests to /_auth/login", async () => {
    const resp = await onRequest({
      request: new Request("https://kurd.example.pages.dev/"),
      env: { ACCESS_PASSPHRASE: SECRET },
      next: async () => new Response("secret-app", { status: 200 }),
    });
    assert.equal(resp.status, 302);
    assert.equal(resp.headers.get("Location"), "/_auth/login");
  });

  it("rejects wrong passphrases and accepts valid passphrase with HttpOnly Secure cookie", async () => {
    assert.equal(await verifyPassphraseConstantTime("wrong", SECRET), false);
    assert.equal(await verifyPassphraseConstantTime(SECRET, SECRET), true);

    const badForm = new URLSearchParams({ passphrase: "wrong" });
    const badResp = await onRequest({
      request: new Request("https://kurd.example.pages.dev/_auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: badForm,
      }),
      env: { ACCESS_PASSPHRASE: SECRET },
      next: async () => new Response("unreachable", { status: 500 }),
    });
    assert.equal(badResp.status, 303);
    assert.equal(badResp.headers.get("Location"), "/_auth/login?err=1");

    const goodForm = new URLSearchParams({ passphrase: SECRET });
    const goodResp = await onRequest({
      request: new Request("https://kurd.example.pages.dev/_auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: goodForm,
      }),
      env: { ACCESS_PASSPHRASE: SECRET },
      next: async () => new Response("unreachable", { status: 500 }),
    });
    assert.equal(goodResp.status, 303);
    assert.equal(goodResp.headers.get("Location"), "/");
    const cookie = goodResp.headers.get("Set-Cookie") || "";
    assert.ok(cookie.includes("HttpOnly"));
    assert.ok(cookie.includes("Secure"));
    assert.ok(cookie.includes("SameSite=Lax"));

    const cookiePair = cookie.split(";")[0];
    const authedResp = await onRequest({
      request: new Request("https://kurd.example.pages.dev/", {
        headers: { Cookie: cookiePair },
      }),
      env: { ACCESS_PASSPHRASE: SECRET },
      next: async () => new Response("app-shell", { status: 200 }),
    });
    assert.equal(authedResp.status, 200);
    assert.equal(await authedResp.text(), "app-shell");
  });

  it("rejects tampered and expired session tokens", async () => {
    const nowSec = 1_800_000_000;
    const token = await signSessionToken(SECRET, nowSec);
    assert.equal(await verifySessionToken(token, SECRET, nowSec + 10), true);
    assert.equal(await verifySessionToken(`${token}tampered`, SECRET, nowSec + 10), false);
    assert.equal(await verifySessionToken(token, "other-secret", nowSec + 10), false);
    assert.equal(await verifySessionToken(token, SECRET, nowSec + 31 * 24 * 3600), false);
  });

  it("mints indefinite persistent TV tokens (0.<nonce>.<sig>) valid 10+ years later while rejecting tampering, forgery, and expired finite tokens", async () => {
    const nowSec = 1_800_000_000;
    const persistent = await signSessionToken(SECRET);
    const persistentZeroTtl = await signSessionToken(SECRET, nowSec, 0);
    assert.ok(persistent.startsWith("0."));
    assert.ok(persistentZeroTtl.startsWith("0."));

    // Valid immediately and 10+ years later (no server-side expiry)
    assert.equal(await verifySessionToken(persistent, SECRET, nowSec), true);
    assert.equal(await verifySessionToken(persistent, SECRET, nowSec + 10 * 365 * 86400), true);
    assert.equal(await verifySessionToken(persistentZeroTtl, SECRET, nowSec + 10 * 365 * 86400), true);

    // Tampered signature/nonce, rotated secret, malformed expStr, and finite->persistent downgrade fail
    const [, pNonce, pSig] = persistent.split(".");
    assert.equal(await verifySessionToken(`0.${pNonce}x.${pSig}`, SECRET, nowSec), false);
    assert.equal(await verifySessionToken(`${persistent}x`, SECRET, nowSec), false);
    assert.equal(await verifySessionToken(persistent, "rotated-secret", nowSec), false);
    for (const badExp of ["", "-0", "00", " 0", "-1"]) {
      assert.equal(await verifySessionToken(`${badExp}.${pNonce}.${pSig}`, SECRET, nowSec), false);
    }

    const finite = await signSessionToken(SECRET, nowSec, 3600);
    assert.equal(await verifySessionToken(finite, SECRET, nowSec + 100), true);
    assert.equal(await verifySessionToken(finite, SECRET, nowSec + 3600), false);
    const [, fNonce, fSig] = finite.split(".");
    assert.equal(await verifySessionToken(`0.${fNonce}.${fSig}`, SECRET, nowSec), false);

    await assert.rejects(() => signSessionToken(SECRET, nowSec, -60), RangeError);
  });

  it("sets 400-day Max-Age + Expires persistent TV cookies on login and renews them automatically on GET / and /index.html", async () => {
    assert.equal(COOKIE_MAX_AGE_SECONDS, 34560000);
    const beforeMs = Date.now();
    const loginResp = await onRequest({
      request: new Request("https://kurd.example.pages.dev/_auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ passphrase: SECRET }),
      }),
      env: { ACCESS_PASSPHRASE: SECRET },
      next: async () => new Response("unreachable", { status: 500 }),
    });
    assert.equal(loginResp.status, 303);
    const setCookie = loginResp.headers.get("Set-Cookie") || "";
    const cookiePair = setCookie.split(";")[0];
    const tokenVal = cookiePair.slice("ktv_session=".length);
    assert.ok(tokenVal.startsWith("0."), "Login must mint an indefinite persistent TV token");
    assert.ok(setCookie.includes("Path=/"));
    assert.ok(setCookie.includes("Max-Age=34560000"));
    assert.ok(setCookie.includes("HttpOnly"));
    assert.ok(setCookie.includes("SameSite=Lax"));
    assert.ok(setCookie.includes("Secure"));
    const expiresMatch = /Expires=([^;]+)/.exec(setCookie);
    assert.ok(expiresMatch, "Set-Cookie must include explicit Expires attribute for older TV browsers");
    const expiresMs = Date.parse(expiresMatch[1]);
    const expectedMs = beforeMs + COOKIE_MAX_AGE_SECONDS * 1000;
    assert.ok(Math.abs(expiresMs - expectedMs) < 60_000, "Expires must be ~400 days ahead");

    // Local HTTP login omits Secure so LAN/local testing persists cookies cleanly
    const httpLogin = await onRequest({
      request: new Request("http://127.0.0.1:8080/_auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ passphrase: SECRET }),
      }),
      env: { ACCESS_PASSPHRASE: SECRET },
      next: async () => new Response("unreachable", { status: 500 }),
    });
    const httpCookie = httpLogin.headers.get("Set-Cookie") || "";
    assert.ok(httpCookie.includes("Max-Age=34560000"));
    assert.ok(httpCookie.includes("Expires="));
    assert.ok(httpCookie.includes("HttpOnly"));
    assert.ok(httpCookie.includes("SameSite=Lax"));
    assert.ok(!httpCookie.includes("Secure"));

    // Authenticated GET / and GET /index.html perform sliding 400-day renewal even with immutable headers
    for (const entryPath of ["/", "/index.html"]) {
      const authed = await onRequest({
        request: new Request(`https://kurd.example.pages.dev${entryPath}`, {
          headers: { Cookie: cookiePair },
        }),
        env: { ACCESS_PASSPHRASE: SECRET },
        next: async () => Response.json({ ok: true }),
      });
      assert.equal(authed.status, 200);
      const renewed = authed.headers.get("Set-Cookie") || "";
      assert.ok(renewed.startsWith(`${cookiePair};`), `Expected sliding renewal on ${entryPath}`);
      assert.ok(renewed.includes("Max-Age=34560000"));
      assert.ok(renewed.includes("Expires="));
      assert.ok(renewed.includes("HttpOnly"));
      assert.ok(renewed.includes("SameSite=Lax"));
      assert.ok(renewed.includes("Secure"));
      assert.equal(authed.headers.get("Cache-Control"), "private, no-cache");
    }

    // Subresource requests (e.g. /app.js) do not spam redundant Set-Cookie headers
    const assetResp = await onRequest({
      request: new Request("https://kurd.example.pages.dev/app.js", {
        headers: { Cookie: cookiePair },
      }),
      env: { ACCESS_PASSPHRASE: SECRET },
      next: async () => new Response("console.log('ok')", { status: 200 }),
    });
    assert.equal(assetResp.status, 200);
    assert.equal(assetResp.headers.get("Set-Cookie"), null);

    // Unexpired legacy finite-TTL cookie seamlessly upgrades to a persistent 0.<nonce>.<sig> token on GET /
    const legacyToken = await signSessionToken(SECRET, Math.floor(Date.now() / 1000), 3600);
    assert.ok(!legacyToken.startsWith("0."));
    const upgraded = await onRequest({
      request: new Request("https://kurd.example.pages.dev/", {
        headers: { Cookie: `ktv_session=${legacyToken}` },
      }),
      env: { ACCESS_PASSPHRASE: SECRET },
      next: async () => new Response("app-shell", { status: 200 }),
    });
    const upgradedCookie = upgraded.headers.get("Set-Cookie") || "";
    assert.ok(upgradedCookie.startsWith("ktv_session=0."), "Legacy finite cookie must upgrade to persistent 0.<nonce>.<sig>");
    assert.ok(upgradedCookie.includes("Max-Age=34560000"));

    // Cookie-authenticated /data/catalog.json emits X-KTV-Auth: active so Settings can show Sign Out cleanly
    const dataCookieResp = await onRequest({
      request: new Request("https://kurd.example.pages.dev/data/catalog.json", {
        headers: { Cookie: cookiePair },
      }),
      env: { ACCESS_PASSPHRASE: SECRET },
      next: async () => new Response('{"channels":[]}', { status: 200 }),
    });
    assert.equal(dataCookieResp.status, 200);
    assert.equal(dataCookieResp.headers.get("X-KTV-Auth"), "active");
    assert.equal(dataCookieResp.headers.get("Cache-Control"), "private, no-cache");
  });

  it("renders Cinema v2 trilingual TV-friendly login HTML and handles logout cleanly with or without ACCESS_PASSPHRASE", async () => {
    const loginPage = await onRequest({
      request: new Request("https://kurd.example.pages.dev/_auth/login?err=1"),
      env: { ACCESS_PASSPHRASE: SECRET },
      next: async () => new Response("unreachable", { status: 500 }),
    });
    assert.equal(loginPage.status, 200);
    const csp = loginPage.headers.get("Content-Security-Policy") || "";
    assert.ok(csp.includes("img-src 'self'"));
    assert.ok(csp.includes("form-action 'self'"));
    const html = await loginPage.text();
    assert.ok(html.includes('/icons/icon.svg'), "Login page must render Kurdish Sun crest");
    assert.ok(html.includes('action="/_auth/login"'));
    assert.ok(html.includes('href="/_auth/login?lang=en'));
    assert.ok(html.includes('href="/_auth/login?lang=ckb'));
    assert.ok(html.includes('href="/_auth/login?lang=kmr'));
    assert.ok(html.includes("Incorrect passphrase"));
    assert.ok(html.includes("Stays signed in on this TV across stops"));
    assert.ok(html.includes("Non-commercial personal viewer"));
    assert.ok(!/<script\b/i.test(html), "Login HTML must have zero scripts");
    assert.ok(!/\bstyle\s*=/i.test(html), "Login HTML must have zero inline style= attributes");

    // Switching to Sorani (?lang=ckb) and Kurmanji (?lang=kmr) renders localized RTL / LTR views
    const ckbPage = await onRequest({
      request: new Request("https://kurd.example.pages.dev/_auth/login?lang=ckb&err=1"),
      env: { ACCESS_PASSPHRASE: SECRET },
      next: async () => new Response("unreachable", { status: 500 }),
    });
    const ckbHtml = await ckbPage.text();
    assert.ok(ckbHtml.includes('<html lang="ckb" dir="rtl">'));
    assert.ok(ckbHtml.includes("وشەی نهێنی هەڵەیە"));

    const kmrPage = await onRequest({
      request: new Request("https://kurd.example.pages.dev/_auth/login?lang=kmr&err=1"),
      env: { ACCESS_PASSPHRASE: SECRET },
      next: async () => new Response("unreachable", { status: 500 }),
    });
    const kmrHtml = await kmrPage.text();
    assert.ok(kmrHtml.includes('<html lang="kmr" dir="ltr">'));
    assert.ok(kmrHtml.includes("Şîfre çewt e"));

    // Logout sets both Max-Age=0 and Expires=Thu, 01 Jan 1970 00:00:00 GMT
    const logoutWithAuth = await onRequest({
      request: new Request("https://kurd.example.pages.dev/_auth/logout", { method: "POST" }),
      env: { ACCESS_PASSPHRASE: SECRET },
      next: async () => new Response("unreachable", { status: 500 }),
    });
    assert.equal(logoutWithAuth.status, 303);
    assert.equal(logoutWithAuth.headers.get("Location"), "/_auth/login");
    const clearedCookie = logoutWithAuth.headers.get("Set-Cookie") || "";
    assert.ok(clearedCookie.includes("Max-Age=0"));
    assert.ok(clearedCookie.includes("Expires=Thu, 01 Jan 1970 00:00:00 GMT"));

    // Harmless redirect to / if POST /_auth/logout is invoked when ACCESS_PASSPHRASE is unset
    const logoutNoAuth = await onRequest({
      request: new Request("https://kurd.example.pages.dev/_auth/logout", { method: "POST" }),
      env: {},
      next: async () => new Response("unreachable", { status: 404 }),
    });
    assert.equal(logoutNoAuth.status, 303);
    assert.equal(logoutNoAuth.headers.get("Location"), "/");
    assert.ok((logoutNoAuth.headers.get("Set-Cookie") || "").includes("Max-Age=0"));
  });

  it("supports TV_SYNC_TOKEN CORS unlocking on /msx/* and /data/* without 302 redirects", async () => {
    const TV_TOKEN = "tv-sync-secret-2026";
    const env = { ACCESS_PASSPHRASE: SECRET, TV_SYNC_TOKEN: TV_TOKEN };

    const preflight = await onRequest({
      request: new Request("https://kurd.example.pages.dev/data/catalog.json", { method: "OPTIONS" }),
      env,
      next: async () => new Response("unreachable", { status: 500 }),
    });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get("Access-Control-Allow-Origin"), "*");

    const denied = await onRequest({
      request: new Request("https://kurd.example.pages.dev/msx/start.json?token=wrong"),
      env,
      next: async () => new Response("unreachable", { status: 500 }),
    });
    assert.equal(denied.status, 401);
    assert.equal(denied.headers.get("Access-Control-Allow-Origin"), "*");

    const msxOk = await onRequest({
      request: new Request(`https://kurd.example.pages.dev/msx/start.json?token=${TV_TOKEN}`),
      env,
      next: async () => {
        const raw = JSON.stringify({ parameter: "menu:https://{SERVER}/msx/menu.json" });
        return new Response(raw, {
          status: 200,
          headers: {
            "Content-Type": "application/json",
            "Content-Length": String(Buffer.byteLength(raw)),
            ETag: '"stale-etag"',
          },
        });
      },
    });
    assert.equal(msxOk.status, 200);
    assert.equal(msxOk.headers.get("Access-Control-Allow-Origin"), "*");
    assert.equal(msxOk.headers.get("Content-Length"), null, "Stale Content-Length must be deleted on rewrite");
    assert.equal(msxOk.headers.get("ETag"), null, "Stale ETag must be deleted on rewrite");
    const rewrittenBody = await msxOk.text();
    assert.ok(rewrittenBody.includes(`https://kurd.example.pages.dev/msx/menu.json?token=${TV_TOKEN}`));

    const jsonNext = (payload) => async () =>
      new Response(JSON.stringify(payload), { status: 200, headers: { "Content-Type": "application/json" } });

    // Custom base URL in menu.json rewrites cleanly across all regional slugs without double-prefixing.
    const menuCustom = await onRequest({
      request: new Request(`https://kurd.example.pages.dev/msx/menu.json?token=${TV_TOKEN}`),
      env,
      next: jsonNext({
        menu: [
          { label: "Kurdish", data: "https://other.example/msx/kurdish.json" },
          { label: "Nordic", data: "https://{SERVER}/msx/nordic.json" },
          { label: "EU", data: "https://{SERVER}/msx/eu.json" },
          { label: "World Regions", data: "https://{SERVER}/msx/world-regions.json" },
        ],
      }),
    });
    const menuJson = await menuCustom.json();
    assert.equal(menuJson.menu[0].data, `https://kurd.example.pages.dev/msx/kurdish.json?token=${TV_TOKEN}`);
    assert.equal(menuJson.menu[1].data, `https://kurd.example.pages.dev/msx/nordic.json?token=${TV_TOKEN}`);
    assert.equal(menuJson.menu[2].data, `https://kurd.example.pages.dev/msx/eu.json?token=${TV_TOKEN}`);
    assert.equal(menuJson.menu[3].data, `https://kurd.example.pages.dev/msx/world-regions.json?token=${TV_TOKEN}`);

    // World Regions hub rewrites content: actions with active origin + TV_SYNC_TOKEN.
    const regionsHub = await onRequest({
      request: new Request(`https://kurd.example.pages.dev/msx/world-regions.json?token=${TV_TOKEN}`),
      env,
      next: jsonNext({
        pages: [{ items: [{ title: "Canada", action: "content:https://{SERVER}/msx/canada.json" }] }],
      }),
    });
    const regionsHubJson = await regionsHub.json();
    assert.equal(
      regionsHubJson.pages[0].items[0].action,
      `content:https://kurd.example.pages.dev/msx/canada.json?token=${TV_TOKEN}`
    );

    // Content pages (e.g. world.json) are never rewritten, preserving item stream URLs verbatim.
    const worldPage = await onRequest({
      request: new Request(`https://kurd.example.pages.dev/msx/world.json?token=${TV_TOKEN}`),
      env,
      next: jsonNext({ items: [{ title: "News", action: "video:https://cdn.example/world.json" }] }),
    });
    const worldJson = await worldPage.json();
    assert.equal(worldJson.items[0].action, "video:https://cdn.example/world.json");

    const headerOk = await onRequest({
      request: new Request("https://kurd.example.pages.dev/data/starter-packs.json", {
        headers: { "X-TV-Sync-Token": TV_TOKEN },
      }),
      env,
      next: async () => new Response('{"packs":[]}', { status: 200 }),
    });
    assert.equal(headerOk.status, 200);
    assert.equal(headerOk.headers.get("Access-Control-Allow-Origin"), "*");
  });

  it("supports zero-JS Show/Hide password toggle, TV_SYNC_TOKEN on /_logs/error, and optional deduped ERROR_WEBHOOK_URL", async () => {
    const shownPage = await onRequest({
      request: new Request("https://kurd.example.pages.dev/_auth/login?lang=en&show=1"),
      env: { ACCESS_PASSPHRASE: SECRET },
      next: async () => new Response("unreachable", { status: 500 }),
    });
    const shownHtml = await shownPage.text();
    assert.ok(shownHtml.includes('type="text"'));
    assert.ok(shownHtml.includes("Hide password"));
    assert.ok(!/<script\b/i.test(shownHtml), "Show/Hide login toggle must remain zero-JS");

    const origFetch = globalThis.fetch;
    const webhookCalls = [];
    globalThis.fetch = async (url, init) => {
      webhookCalls.push({ url, init });
      return new Response("ok", { status: 200 });
    };
    try {
      const env = {
        ACCESS_PASSPHRASE: SECRET,
        TV_SYNC_TOKEN: "tv-sync-secret",
        ERROR_WEBHOOK_URL: "https://ntfy.sh/diwan-family-alerts",
      };
      const payload = JSON.stringify({
        kind: "hls_stall_failover",
        channelId: "Kurdistan24.iq",
        channelName: "Kurdistan 24",
        detail: "Playback stalled permanently",
        meta: { fatal: true, httpStatus: 503 },
      });
      const r1 = await onRequest({
        request: new Request("https://kurd.example.pages.dev/_logs/error?token=tv-sync-secret", {
          method: "POST", headers: { "Content-Type": "application/json" }, body: payload,
        }),
        env,
        next: async () => new Response("unused"),
      });
      assert.equal(r1.status, 204);
      assert.equal(r1.headers.get("Access-Control-Allow-Origin"), "*");
      assert.equal(webhookCalls.length, 1);
      assert.ok(webhookCalls[0].init.body.includes("Kurdistan 24"));

      // Second identical error within 5 minutes is deduped cleanly
      const r2 = await onRequest({
        request: new Request("https://kurd.example.pages.dev/_logs/error?token=tv-sync-secret", {
          method: "POST", headers: { "Content-Type": "application/json" }, body: payload,
        }),
        env,
        next: async () => new Response("unused"),
      });
      assert.equal(r2.status, 204);
      assert.equal(webhookCalls.length, 1, "Duplicate error webhook must be suppressed within cooldown");

      // Explicit manual user_report always bypasses dedupe
      const r3 = await onRequest({
        request: new Request("https://kurd.example.pages.dev/_logs/error?token=tv-sync-secret", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ kind: "user_report", channelId: "Kurdistan24.iq", channelName: "Kurdistan 24", detail: "Manual report" }),
        }),
        env,
        next: async () => new Response("unused"),
      });
      assert.equal(r3.status, 204);
      assert.equal(webhookCalls.length, 2);
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});

describe("XMLTV EPG time & Now/Next lookup helpers", () => {
  it("parses UTC and timezone-offset XMLTV timestamps accurately", () => {
    const utcMs = parseXmltvTimestamp("20261225170000 +0000");
    const baghdadMs = parseXmltvTimestamp("20261225200000 +0300");
    assert.equal(utcMs, Date.UTC(2026, 11, 25, 17, 0, 0));
    assert.equal(baghdadMs, utcMs);
    assert.equal(parseXmltvTimestamp("not-a-timestamp"), null);
  });

  it("finds active Now and upcoming Next programmes and localizes ku -> kmr", () => {
    const list = [
      { startMs: 1000, stopMs: 2000, titles: { ckb: "بەیانی", ku: "Rojbaş" }, descs: {} },
      { startMs: 2000, stopMs: 3000, titles: { ckb: "هەواڵ", kmr: "Nûçe" }, descs: {} },
    ];
    const { now, next } = findNowAndNext(list, 1500);
    assert.equal(pickLocalizedField(now.titles, "ckb"), "بەیانی");
    assert.equal(pickLocalizedField(now.titles, "kmr"), "Rojbaş");
    assert.equal(pickLocalizedField(next.titles, "kmr"), "Nûçe");
  });
});
