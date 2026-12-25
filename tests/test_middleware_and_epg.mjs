import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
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

    // Custom base URL in menu.json rewrites cleanly without double-prefixing.
    const menuCustom = await onRequest({
      request: new Request(`https://kurd.example.pages.dev/msx/menu.json?token=${TV_TOKEN}`),
      env,
      next: jsonNext({ menu: [{ label: "Kurdish", data: "https://other.example/msx/kurdish.json" }] }),
    });
    const menuJson = await menuCustom.json();
    assert.equal(menuJson.menu[0].data, `https://kurd.example.pages.dev/msx/kurdish.json?token=${TV_TOKEN}`);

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
