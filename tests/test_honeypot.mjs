import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { onRequest, signSessionToken } from "../functions/_middleware.js";
import {
  DEFAULT_RICKROLL_URL,
  clearBotGuardForTests,
  recordLoginFailure,
  resolveRickrollUrl,
} from "../functions/bot-guard.js";

const SECRET = "family-diwan-pass-2026";
const UNREACHABLE = async () => new Response("unreachable", { status: 500 });

function postLogin(fields, { ip = "198.51.100.10", cookie = "" } = {}) {
  const headers = {
    "Content-Type": "application/x-www-form-urlencoded",
    "CF-Connecting-IP": ip,
  };
  if (cookie) { headers.Cookie = cookie; }
  return new Request("https://kurd.example.pages.dev/_auth/login", {
    method: "POST",
    headers,
    body: new URLSearchParams(fields),
  });
}

describe("Diwan Bot Rickroll & Hackable Honeypot Traps (Cloudflare Pages)", () => {
  beforeEach(() => clearBotGuardForTests());

  it("redirects burst password-cracking bots (3 fails in 3s) and honeypot-field bots straight to YouTube Rickroll", async () => {
    const env = { ACCESS_PASSPHRASE: SECRET };
    const r1 = await onRequest({ request: postLogin({ passphrase: "bad1" }, { ip: "203.0.113.1" }), env, next: UNREACHABLE });
    const r2 = await onRequest({ request: postLogin({ passphrase: "bad2" }, { ip: "203.0.113.1" }), env, next: UNREACHABLE });
    assert.equal(r1.status, 303);
    assert.equal(r1.headers.get("Location"), "/_auth/login?err=1");
    assert.equal(r2.status, 303);
    assert.equal(r2.headers.get("Location"), "/_auth/login?err=1");

    const r3 = await onRequest({ request: postLogin({ passphrase: "bad3" }, { ip: "203.0.113.1" }), env, next: UNREACHABLE });
    assert.equal(r3.status, 303);
    assert.equal(r3.headers.get("Location"), DEFAULT_RICKROLL_URL);
    assert.equal(r3.headers.get("Cache-Control"), "no-store");

    // Once in cooldown, even subsequent requests from that IP get redirected before passphrase verification
    const r4 = await onRequest({ request: postLogin({ passphrase: SECRET }, { ip: "203.0.113.1" }), env, next: UNREACHABLE });
    assert.equal(r4.status, 303);
    assert.equal(r4.headers.get("Location"), DEFAULT_RICKROLL_URL);

    // Hidden non-autofill form honeypot trips immediately on attempt 1
    const hpResp = await onRequest({
      request: postLogin({ passphrase: "guess", diwan_fax_ext: "404" }, { ip: "203.0.113.2" }),
      env,
      next: UNREACHABLE,
    });
    assert.equal(hpResp.status, 303);
    assert.equal(hpResp.headers.get("Location"), DEFAULT_RICKROLL_URL);
  });

  it("allows 1-4 spaced family typos cleanly, trips on 5th sustained failure, and clears fail/role cookies on valid login", async () => {
    const baseMs = 1_800_000_000_000;
    let failCookiePair = "";
    for (let i = 0; i < 4; i += 1) {
      const req = postLogin({ passphrase: "typo" }, { ip: "203.0.113.5", cookie: failCookiePair });
      const res = await recordLoginFailure(req, SECRET, true, {}, baseMs + i * 15_000);
      assert.equal(res.tripped, false, `Typo #${i + 1} spaced 15s apart must not trip bot guard`);
      failCookiePair = res.setFailCookie.split(";")[0];
    }
    const fifth = await recordLoginFailure(
      postLogin({ passphrase: "typo" }, { ip: "203.0.113.5", cookie: failCookiePair }),
      SECRET, true, {}, baseMs + 60_000
    );
    assert.equal(fifth.tripped, true, "5th failure within 10m must trip bot cooldown");

    // Different family IP with 1 typo + ktv_role=guest logs in smoothly and clears ktv_fail & ktv_role
    const env = { ACCESS_PASSPHRASE: SECRET };
    const typoResp = await onRequest({ request: postLogin({ passphrase: "oops" }, { ip: "203.0.113.9" }), env, next: UNREACHABLE });
    assert.equal(typoResp.headers.get("Location"), "/_auth/login?err=1");
    const typoFailPair = (typoResp.headers.get("Set-Cookie") || "").split(";")[0];
    assert.ok(typoFailPair.startsWith("ktv_fail="));

    const okResp = await onRequest({
      request: postLogin({ passphrase: SECRET }, { ip: "203.0.113.9", cookie: `${typoFailPair}; ktv_role=guest` }),
      env,
      next: UNREACHABLE,
    });
    assert.equal(okResp.status, 303);
    assert.equal(okResp.headers.get("Location"), "/");
    const allCookies = okResp.headers.get("Set-Cookie") || "";
    assert.ok(allCookies.startsWith("ktv_session=0."), "ktv_session must stay the first Set-Cookie");
    assert.ok(allCookies.includes("ktv_fail=;"), "Successful login must clear ktv_fail");
    assert.ok(allCookies.includes("ktv_role=;"), "Successful login must clear ktv_role");
  });

  it("redirects TV_SYNC_TOKEN brute-forcers to YouTube after 8 bad attempts", async () => {
    const env = { ACCESS_PASSPHRASE: SECRET, TV_SYNC_TOKEN: "real-tv-token" };
    for (let i = 0; i < 7; i += 1) {
      const r = await onRequest({
        request: new Request(`https://kurd.example.pages.dev/msx/start.json?token=bad${i}`, {
          headers: { "CF-Connecting-IP": "203.0.113.44" },
        }),
        env,
        next: UNREACHABLE,
      });
      assert.equal(r.status, 401);
    }
    const eighth = await onRequest({
      request: new Request("https://kurd.example.pages.dev/msx/start.json?token=bad7", {
        headers: { "CF-Connecting-IP": "203.0.113.44" },
      }),
      env,
      next: UNREACHABLE,
    });
    assert.equal(eighth.status, 302);
    assert.equal(eighth.headers.get("Location"), DEFAULT_RICKROLL_URL);
  });

  it("triggers all 5 hackable traps cleanly and never loops when returning to /_auth/login", async () => {
    const env = { ACCESS_PASSPHRASE: SECRET };

    // 1. GET /_auth/login sets decoy ktv_role=guest & includes hidden honeypot field
    const loginGet = await onRequest({
      request: new Request("https://kurd.example.pages.dev/_auth/login"),
      env,
      next: UNREACHABLE,
    });
    assert.equal(loginGet.status, 200);
    assert.ok((loginGet.headers.get("Set-Cookie") || "").includes("ktv_role=guest"));
    const loginHtml = await loginGet.text();
    assert.ok(loginHtml.includes('name="diwan_fax_ext"'));
    assert.ok(loginHtml.includes("legacy /admin console"));

    // DevTools cookie escalation (ktv_role=admin) redirects to /_auth/rickroll?via=cookie and resets ktv_role=guest
    for (const path of ["/", "/_auth/login"]) {
      const cookTrap = await onRequest({
        request: new Request(`https://kurd.example.pages.dev${path}`, {
          headers: { Cookie: "ktv_role=admin" },
        }),
        env,
        next: UNREACHABLE,
      });
      assert.equal(cookTrap.status, 302);
      assert.equal(cookTrap.headers.get("Location"), "/_auth/rickroll?via=cookie");
      assert.ok((cookTrap.headers.get("Set-Cookie") || "").includes("ktv_role=guest"), "Must reset ktv_role so Back to Login does not loop");
    }

    // 2. SQLi / XSS payload in passphrase redirects to /_auth/rickroll?via=sqli, while real passphrase with '--' still wins
    for (const payload of ["' OR 1=1--", "<script>alert(1)</script>", '{"$ne": null}']) {
      const sqliResp = await onRequest({
        request: postLogin({ passphrase: payload }, { ip: "203.0.113.70" }),
        env,
        next: UNREACHABLE,
      });
      assert.equal(sqliResp.status, 303);
      assert.equal(sqliResp.headers.get("Location"), "/_auth/rickroll?via=sqli");
    }
    const weirdPassEnv = { ACCESS_PASSPHRASE: "my--pass--1=1" };
    const realWins = await onRequest({
      request: postLogin({ passphrase: "my--pass--1=1" }, { ip: "203.0.113.71" }),
      env: weirdPassEnv,
      next: UNREACHABLE,
    });
    assert.equal(realWins.status, 303);
    assert.equal(realWins.headers.get("Location"), "/");

    // 3. Forged JWT alg:none in Authorization or ktv_session cookie
    const fakeJwt = [
      Buffer.from(JSON.stringify({ alg: "none", typ: "JWT" })).toString("base64url"),
      Buffer.from(JSON.stringify({ role: "admin" })).toString("base64url"),
      "",
    ].join(".");
    const jwtBearer = await onRequest({
      request: new Request("https://kurd.example.pages.dev/", {
        headers: { Authorization: `Bearer ${fakeJwt}` },
      }),
      env,
      next: UNREACHABLE,
    });
    assert.equal(jwtBearer.status, 302);
    assert.equal(jwtBearer.headers.get("Location"), "/_auth/rickroll?via=jwt");

    const jwtCookie = await onRequest({
      request: new Request("https://kurd.example.pages.dev/", {
        headers: { Cookie: `ktv_session=${fakeJwt}` },
      }),
      env,
      next: UNREACHABLE,
    });
    assert.equal(jwtCookie.status, 302);
    assert.equal(jwtCookie.headers.get("Location"), "/_auth/rickroll?via=jwt");
    assert.ok((jwtCookie.headers.get("Set-Cookie") || "").includes("ktv_session=;"));

    // 4. Query-parameter auth bypasses
    for (const q of ["/?admin=1", "/?debug=true", "/?bypass=1", "/?auth=0", "/?role=root"]) {
      const bypassResp = await onRequest({
        request: new Request(`https://kurd.example.pages.dev${q}`),
        env,
        next: UNREACHABLE,
      });
      assert.equal(bypassResp.status, 302);
      assert.equal(bypassResp.headers.get("Location"), "/_auth/rickroll?via=bypass");
    }

    // 5. /robots.txt, fake /admin console, and scanner recon paths
    const robots = await onRequest({
      request: new Request("https://kurd.example.pages.dev/robots.txt"),
      env,
      next: UNREACHABLE,
    });
    assert.equal(robots.status, 200);
    const robotsTxt = await robots.text();
    assert.ok(robotsTxt.includes("Disallow: /admin"));
    assert.ok(robotsTxt.includes("Disallow: /secret-tv-backdoor"));

    const adminGet = await onRequest({
      request: new Request("https://kurd.example.pages.dev/admin"),
      env,
      next: UNREACHABLE,
    });
    assert.equal(adminGet.status, 200);
    const adminHtml = await adminGet.text();
    assert.ok(adminHtml.includes('name="access_level" value="guest"'));
    assert.ok(!/<script\b/i.test(adminHtml));

    const adminPost = await onRequest({
      request: new Request("https://kurd.example.pages.dev/admin", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ access_level: "root", operator: "admin", override_key: "1234" }),
      }),
      env,
      next: UNREACHABLE,
    });
    assert.equal(adminPost.status, 303);
    assert.equal(adminPost.headers.get("Location"), "/_auth/rickroll?via=admin");

    for (const recon of ["/.env", "/.git/config", "/wp-admin", "/backup/db-dump.sql", "/secret-tv-backdoor"]) {
      const reconResp = await onRequest({
        request: new Request(`https://kurd.example.pages.dev${recon}`),
        env,
        next: UNREACHABLE,
      });
      assert.equal(reconResp.status, 302);
      assert.equal(reconResp.headers.get("Location"), "/_auth/rickroll?via=recon");
    }
  });

  it("hardens /_auth/rickroll against XSS and open redirects, leaves authenticated users untouched, and obeys kill-switches", async () => {
    const env = { ACCESS_PASSPHRASE: SECRET };
    const xssResp = await onRequest({
      request: new Request("https://kurd.example.pages.dev/_auth/rickroll?via=%3Cscript%3Ealert(1)%3C/script%3E"),
      env,
      next: UNREACHABLE,
    });
    assert.equal(xssResp.status, 200);
    assert.equal(xssResp.headers.get("Cache-Control"), "no-store");
    assert.equal(xssResp.headers.get("Referrer-Policy"), "strict-origin-when-cross-origin");
    const csp = xssResp.headers.get("Content-Security-Policy") || "";
    assert.ok(csp.includes("script-src 'self' https://www.youtube.com"));
    assert.ok(!csp.includes("unsafe-inline"), "CSP must never allow inline scripts");
    assert.ok(csp.includes("frame-src https://www.youtube.com https://www.youtube-nocookie.com"));
    const html = await xssResp.text();
    assert.ok(!html.includes("alert(1)"), "Must never reflect raw query input");
    assert.ok(html.includes('<script type="module" src="/rickroll.js"></script>'), "Must load external /rickroll.js controller");
    assert.equal((html.match(/<script\b/gi) || []).length, 1, "Only external /rickroll.js script tag allowed");
    assert.ok(!/\bstyle\s*=/i.test(html), "Must have zero inline style= attributes");
    assert.ok(html.includes("ACCESS GRANTED"));
    assert.ok(html.includes('id="rickroll-player"'));
    assert.ok(html.includes('id="rickroll-unmute-btn"'));
    assert.ok(html.includes('id="rickroll-fallback-note"'));
    assert.ok(!html.includes("\n        allowfullscreen\n"), "Must not duplicate deprecated allowfullscreen alongside allow='... fullscreen'");
    assert.ok(html.includes("https://www.youtube.com/embed/dQw4w9WgXcQ?autoplay=1&amp;mute=1&amp;playsinline=1&amp;loop=1&amp;playlist=dQw4w9WgXcQ&amp;enablejsapi=1&amp;origin=https%3A%2F%2Fkurd.example.pages.dev&amp;rel=0"));

    // HEAD /_auth/rickroll and HEAD /robots.txt return 200 with empty body
    const headRr = await onRequest({
      request: new Request("https://kurd.example.pages.dev/_auth/rickroll?via=admin", { method: "HEAD" }),
      env,
      next: UNREACHABLE,
    });
    assert.equal(headRr.status, 200);
    assert.equal(await headRr.text(), "");
    const headRobots = await onRequest({
      request: new Request("https://kurd.example.pages.dev/robots.txt", { method: "HEAD" }),
      env,
      next: UNREACHABLE,
    });
    assert.equal(headRobots.status, 200);
    assert.equal(await headRobots.text(), "");

    // /rickroll.js must stay publicly accessible so unauthenticated /_auth/rickroll can load it
    const rrJsResp = await onRequest({
      request: new Request("https://kurd.example.pages.dev/rickroll.js"),
      env,
      next: async () => new Response("/* rickroll */", { status: 200 }),
    });
    assert.equal(rrJsResp.status, 200);

    // Open-redirect guard on optional RICKROLL_URL override
    assert.equal(resolveRickrollUrl({ RICKROLL_URL: "https://evil.example/phish" }), DEFAULT_RICKROLL_URL);
    assert.equal(resolveRickrollUrl({ RICKROLL_URL: "https://youtu.be/dQw4w9WgXcQ" }), "https://youtu.be/dQw4w9WgXcQ");

    // Valid authenticated session is untouched even with decoy cookies or query params
    const validSession = await signSessionToken(SECRET);
    const authed = await onRequest({
      request: new Request("https://kurd.example.pages.dev/?admin=1", {
        headers: { Cookie: `ktv_session=${validSession}; ktv_role=admin` },
      }),
      env,
      next: async () => new Response("live-diwan-app", { status: 200 }),
    });
    assert.equal(authed.status, 200);
    assert.equal(await authed.text(), "live-diwan-app");

    // HONEYPOT_ENABLED=0 disables traps cleanly while keeping auth enforced
    const disabledEnv = { ACCESS_PASSPHRASE: SECRET, HONEYPOT_ENABLED: "0" };
    const noTrap = await onRequest({
      request: new Request("https://kurd.example.pages.dev/?admin=1"),
      env: disabledEnv,
      next: UNREACHABLE,
    });
    assert.equal(noTrap.status, 302);
    assert.equal(noTrap.headers.get("Location"), "/_auth/login");

    // Unset ACCESS_PASSPHRASE keeps everything inactive
    const noAuth = await onRequest({
      request: new Request("https://kurd.example.pages.dev/admin"),
      env: {},
      next: async () => new Response("passthrough", { status: 200 }),
    });
    assert.equal(noAuth.status, 200);
    assert.equal(await noAuth.text(), "passthrough");
  });
});
