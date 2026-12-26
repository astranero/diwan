"""Behavioral HTTP integration & unit tests for scripts/lan_honeypot.py & LAN parity."""

from __future__ import annotations

import base64
import http.client
import json
from pathlib import Path
import sys
import threading
import unittest
from urllib.parse import urlencode

sys.dont_write_bytecode = True

PROJECT_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(PROJECT_ROOT / "scripts"))

import lan_honeypot  # noqa: E402
import vidaa_lan  # noqa: E402


def _make_fake_jwt() -> str:
    """Dynamically construct an unsigned alg:none JWT test fixture (no static secret literal)."""
    hdr = base64.urlsafe_b64encode(json.dumps({"alg": "none", "typ": "JWT"}).encode("utf-8")).rstrip(b"=").decode("ascii")
    body = base64.urlsafe_b64encode(json.dumps({"role": "admin"}).encode("utf-8")).rstrip(b"=").decode("ascii")
    return f"{hdr}.{body}."


def _start_server(passphrase: str = "family-pass-2026", *, honeypot_enabled: bool = True):
    opts = vidaa_lan.LanServerOptions(
        lan_ip="127.0.0.1", quiet=True, passphrase=passphrase, honeypot_enabled=honeypot_enabled,
    )
    server = vidaa_lan.create_lan_server("127.0.0.1", 0, PROJECT_ROOT / "web", options=opts)
    port = int(server.server_address[1])
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    return server, port, thread


def _post_form(conn: http.client.HTTPConnection, path: str, fields: dict[str, str], headers: dict[str, str] | None = None):
    body = urlencode(fields)
    hdrs = {"Content-Type": "application/x-www-form-urlencoded", "Content-Length": str(len(body))}
    if headers:
        hdrs.update(headers)
    conn.request("POST", path, body=body, headers=hdrs)
    resp = conn.getresponse()
    resp.read()
    return resp


class TestLanHoneypot(unittest.TestCase):
    """Verify LAN bot Rickroll, hackable traps, XSS safety, and 404 preservation."""

    def test_lan_bot_guard_burst_sustained_and_honeypot_field(self) -> None:
        guard = lan_honeypot.LanBotGuard(enabled=True)
        base = 1_800_000_000.0
        for i in range(4):
            self.assertFalse(guard.record_login_failure("10.0.0.5", now=base + i * 20.0))
        self.assertTrue(guard.record_login_failure("10.0.0.5", now=base + 90.0))
        self.assertTrue(guard.is_in_cooldown("10.0.0.5", now=base + 120.0))
        guard.clear_ip("10.0.0.5")
        self.assertFalse(guard.is_in_cooldown("10.0.0.5", now=base + 120.0))

        # Open-redirect validation on RICKROLL_URL
        self.assertEqual(lan_honeypot.resolve_rickroll_url("https://evil.example/x"), lan_honeypot.DEFAULT_RICKROLL_URL)
        self.assertEqual(lan_honeypot.resolve_rickroll_url("https://youtu.be/dQw4w9WgXcQ"), "https://youtu.be/dQw4w9WgXcQ")

        server, port, thread = _start_server()
        try:
            conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
            r1 = _post_form(conn, "/_auth/login", {"passphrase": "bad1"})
            r2 = _post_form(conn, "/_auth/login", {"passphrase": "bad2"})
            r3 = _post_form(conn, "/_auth/login", {"passphrase": "bad3"})
            self.assertEqual(r1.getheader("Location"), "/_auth/login?err=1")
            self.assertEqual(r2.getheader("Location"), "/_auth/login?err=1")
            self.assertEqual(r3.status, 303)
            self.assertEqual(r3.getheader("Location"), lan_honeypot.DEFAULT_RICKROLL_URL)

            # Cooldown stays enforced even if valid passphrase is sent immediately
            r4 = _post_form(conn, "/_auth/login", {"passphrase": "family-pass-2026"})
            self.assertEqual(r4.status, 303)
            self.assertEqual(r4.getheader("Location"), lan_honeypot.DEFAULT_RICKROLL_URL)
            conn.close()
        finally:
            server.shutdown()
            server.server_close()
            thread.join(timeout=3)

        # Hidden form honeypot field trips on attempt 1 in a fresh server instance
        s2, p2, t2 = _start_server()
        try:
            conn2 = http.client.HTTPConnection("127.0.0.1", p2, timeout=5)
            rh = _post_form(conn2, "/_auth/login", {"passphrase": "guess", "diwan_fax_ext": "999"})
            self.assertEqual(rh.status, 303)
            self.assertEqual(rh.getheader("Location"), lan_honeypot.DEFAULT_RICKROLL_URL)
            conn2.close()
        finally:
            s2.shutdown()
            s2.server_close()
            t2.join(timeout=3)

    def test_lan_hackable_traps_rickroll_page_and_404_preservation(self) -> None:
        server, port, thread = _start_server()
        try:
            conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
            # /robots.txt breadcrumbs
            conn.request("GET", "/robots.txt")
            r_rob = conn.getresponse()
            rob_txt = r_rob.read().decode("utf-8")
            self.assertEqual(r_rob.status, 200)
            self.assertIn("Disallow: /admin", rob_txt)

            # /admin decoy GET + POST
            conn.request("GET", "/admin")
            r_adm = conn.getresponse()
            adm_html = r_adm.read().decode("utf-8")
            self.assertEqual(r_adm.status, 200)
            self.assertIn('name="access_level" value="guest"', adm_html)

            r_adm_post = _post_form(conn, "/admin", {"access_level": "root", "operator": "root", "override_key": "1234"})
            self.assertEqual(r_adm_post.status, 303)
            self.assertEqual(r_adm_post.getheader("Location"), "/_auth/rickroll?via=admin")

            # ktv_role=admin DevTools cookie escalation resets ktv_role=guest so login never loops
            conn.request("GET", "/", headers={"Cookie": "ktv_role=admin"})
            r_cook = conn.getresponse()
            r_cook.read()
            self.assertEqual(r_cook.status, 302)
            self.assertEqual(r_cook.getheader("Location"), "/_auth/rickroll?via=cookie")
            self.assertIn("ktv_role=guest", r_cook.getheader("Set-Cookie") or "")

            # SQLi payload in login
            r_sql = _post_form(conn, "/_auth/login", {"passphrase": "' OR 1=1--"})
            self.assertEqual(r_sql.status, 303)
            self.assertEqual(r_sql.getheader("Location"), "/_auth/rickroll?via=sqli")

            # Forged JWT alg:none
            conn.request("GET", "/", headers={"Authorization": f"Bearer {_make_fake_jwt()}"})
            r_jwt = conn.getresponse()
            r_jwt.read()
            self.assertEqual(r_jwt.status, 302)
            self.assertEqual(r_jwt.getheader("Location"), "/_auth/rickroll?via=jwt")

            # Query param bypass & recon dotfiles (/.env, /.git/config)
            conn.request("GET", "/?admin=1")
            r_byp = conn.getresponse()
            r_byp.read()
            self.assertEqual(r_byp.status, 302)
            self.assertEqual(r_byp.getheader("Location"), "/_auth/rickroll?via=bypass")

            for recon in ("/.env", "/.git/config", "/wp-admin"):
                conn.request("GET", recon)
                r_rec = conn.getresponse()
                r_rec.read()
                self.assertEqual(r_rec.status, 302, f"Expected trap redirect on {recon}")
                self.assertEqual(r_rec.getheader("Location"), "/_auth/rickroll?via=recon")

            # /_headers stays strictly 404 even when passphrase + honeypot are active
            conn.request("GET", "/_headers")
            r_hdr = conn.getresponse()
            r_hdr.read()
            self.assertEqual(r_hdr.status, 404)

            # /_auth/rickroll upgrades raw loopback IP (127.0.0.1) to localhost so YouTube embeds stay playable
            conn.request("GET", "/_auth/rickroll?via=admin")
            r_rr_ip = conn.getresponse()
            r_rr_ip.read()
            self.assertEqual(r_rr_ip.status, 302)
            self.assertEqual(r_rr_ip.getheader("Location"), f"http://localhost:{port}/_auth/rickroll?via=admin")

            # On localhost, /_auth/rickroll hardens ?via= against XSS and loads muted autoplay + gesture unmute YouTube embed
            conn.request("GET", "/_auth/rickroll?via=%3Cscript%3Ealert(1)%3C/script%3E", headers={"Host": f"localhost:{port}"})
            r_rr = conn.getresponse()
            rr_html = r_rr.read().decode("utf-8")
            self.assertEqual(r_rr.status, 200)
            self.assertEqual(r_rr.getheader("Referrer-Policy"), "strict-origin-when-cross-origin")
            self.assertNotIn("alert(1)", rr_html)
            self.assertIn('<script type="module" src="/rickroll.js"></script>', rr_html)
            self.assertIn("ACCESS GRANTED", rr_html)
            self.assertIn('id="rickroll-unmute-btn"', rr_html)
            self.assertIn('id="rickroll-fallback-note"', rr_html)
            self.assertNotIn("allowfullscreen", rr_html)
            self.assertIn(
                f"https://www.youtube.com/embed/dQw4w9WgXcQ?autoplay=1&amp;mute=1&amp;playsinline=1&amp;loop=1&amp;playlist=dQw4w9WgXcQ&amp;enablejsapi=1&amp;origin=http%3A%2F%2Flocalhost%3A{port}&amp;rel=0",
                rr_html,
            )

            # /rickroll.js is publicly served for unauthenticated visitors on /_auth/rickroll
            conn.request("GET", "/rickroll.js", headers={"Host": f"localhost:{port}"})
            r_js = conn.getresponse()
            js_body = r_js.read().decode("utf-8")
            self.assertEqual(r_js.status, 200)
            self.assertIn("initRickrollController", js_body)

            # On non-loopback raw LAN IP (where YouTube blocks iframe embeds), add 2s meta refresh fallback to YouTube
            conn.request("GET", "/_auth/rickroll?via=admin", headers={"Host": f"10.0.0.5:{port}"})
            r_rr_lan = conn.getresponse()
            lan_html = r_rr_lan.read().decode("utf-8")
            self.assertEqual(r_rr_lan.status, 200)
            self.assertIn('http-equiv="refresh" content="2;url=https://www.youtube.com/watch?v=dQw4w9WgXcQ"', lan_html)

            # Valid login works cleanly & clears ktv_role while leaving authenticated user untouched
            r_ok = _post_form(conn, "/_auth/login", {"passphrase": "family-pass-2026"}, {"Cookie": "ktv_role=guest"})
            self.assertEqual(r_ok.status, 303)
            self.assertEqual(r_ok.getheader("Location"), "/")
            set_cookies = r_ok.headers.get_all("Set-Cookie") or []
            self.assertTrue(set_cookies and set_cookies[0].startswith("ktv_session=0."))
            session_pair = set_cookies[0].split(";", 1)[0]

            conn.request("GET", "/?admin=1", headers={"Cookie": f"{session_pair}; ktv_role=admin"})
            r_app = conn.getresponse()
            r_app.read()
            self.assertEqual(r_app.status, 200)

            # /data/ and /msx/ directory listings remain 404 even when authenticated
            for blocked_dir in ("/data/", "/msx/"):
                conn.request("GET", blocked_dir, headers={"Cookie": session_pair})
                r_dir = conn.getresponse()
                r_dir.read()
                self.assertEqual(r_dir.status, 404)
            conn.close()
        finally:
            server.shutdown()
            server.server_close()
            thread.join(timeout=3)

    def test_lan_honeypot_kill_switch(self) -> None:
        server, port, thread = _start_server(honeypot_enabled=False)
        try:
            conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
            conn.request("GET", "/?admin=1")
            r = conn.getresponse()
            r.read()
            self.assertEqual(r.status, 302)
            self.assertEqual(r.getheader("Location"), "/_auth/login")
            conn.close()
        finally:
            server.shutdown()
            server.server_close()
            thread.join(timeout=3)


if __name__ == "__main__":
    unittest.main()
