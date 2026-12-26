"""Behavioral unit & HTTP integration tests for scripts/vidaa_lan.py."""

from __future__ import annotations

import contextlib
import http.client
import io
import json
from pathlib import Path
import socket
import sys
import threading
import unittest

sys.dont_write_bytecode = True

PROJECT_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(PROJECT_ROOT / "scripts"))

from http_transport import HttpResponse  # noqa: E402
import vidaa_lan  # noqa: E402

SAMPLE_DIAL_XML = """<?xml version="1.0" encoding="utf-8"?>
<root xmlns="urn:schemas-upnp-org:device-1-0">
  <device>
    <friendlyName>Living Room TV</friendlyName>
    <manufacturer>Hisense</manufacturer>
    <modelName>VIDAA-TEST-TV</modelName>
    <modelNumber>VIDAA-TEST-TV</modelNumber>
  </device>
</root>
"""


class _FakeSsdpSocket:
    """Deterministic fake UDP socket returning scripted SSDP responses."""

    def __init__(self, packets: list[tuple[bytes, tuple[str, int]]]) -> None:
        self._packets = list(packets)
        self.sent: list[tuple[bytes, tuple[str, int]]] = []
        self.closed = False

    def settimeout(self, _timeout: float) -> None:
        return None

    def sendto(self, payload: bytes, addr: tuple[str, int]) -> int:
        self.sent.append((payload, addr))
        return len(payload)

    def recvfrom(self, _bufsize: int) -> tuple[bytes, tuple[str, int]]:
        if self._packets:
            return self._packets.pop(0)
        raise socket.timeout()

    def close(self) -> None:
        self.closed = True


class TestVidaaSsdpDiscovery(unittest.TestCase):
    """Verify read-only SSDP DIAL discovery, XML parsing, and port safety."""

    def test_msearch_payload_targets_sanctioned_dial_only(self) -> None:
        payload = vidaa_lan.build_ssdp_msearch_payload(mx=2).decode("ascii")
        self.assertIn("M-SEARCH * HTTP/1.1", payload)
        self.assertIn("HOST: 239.255.255.250:1900", payload)
        self.assertIn("ST: urn:dial-multiscreen-org:service:dial:1", payload)
        self.assertNotIn("36669", payload)
        self.assertNotIn("38400", payload)

    def test_ssdp_response_parser_and_safe_url_filter(self) -> None:
        raw = (
            b"HTTP/1.1 200 OK\r\n"
            b"LOCATION: http://192.168.1.162:3366/dd.xml\r\n"
            b"SERVER: Linux/4.19.79+ UPnP/1.1 Hisense/VIDAA\r\n"
            b"ST: urn:dial-multiscreen-org:service:dial:1\r\n\r\n"
        )
        headers = vidaa_lan.parse_ssdp_response(raw)
        self.assertEqual(headers["location"], "http://192.168.1.162:3366/dd.xml")
        self.assertIn("Hisense/VIDAA", headers["server"])
        self.assertEqual(vidaa_lan.parse_ssdp_response(b"NOTIFY * HTTP/1.1\r\n"), {})

        self.assertTrue(vidaa_lan.is_safe_lan_dial_url("http://192.168.1.162:3366/dd.xml"))
        self.assertTrue(vidaa_lan.is_safe_lan_dial_url("http://10.0.0.25:8008/ssdp/device-desc.xml"))
        self.assertFalse(vidaa_lan.is_safe_lan_dial_url("http://192.168.1.162:36669/"))
        self.assertFalse(vidaa_lan.is_safe_lan_dial_url("http://192.168.1.162:38400/description.xml"))
        self.assertFalse(vidaa_lan.is_safe_lan_dial_url("http://8.8.8.8:3366/dd.xml"))
        self.assertFalse(vidaa_lan.is_safe_lan_dial_url("http://127.0.0.1:3366/dd.xml"))
        self.assertFalse(vidaa_lan.is_safe_lan_dial_url("http://169.254.169.254/latest/meta-data/"))
        self.assertFalse(vidaa_lan.is_safe_lan_dial_url("http://192.0.2.1:3366/dd.xml"))
        self.assertFalse(vidaa_lan.is_safe_lan_dial_url("http://user:pass@192.168.1.162:3366/dd.xml"))
        self.assertFalse(vidaa_lan.is_safe_lan_dial_url("file:///etc/passwd"))
        self.assertFalse(vidaa_lan.is_safe_lan_dial_url("http://192.168.1.162:99999/dd.xml"))

    def test_dial_xml_parser_extracts_device_fields_and_blocks_entities(self) -> None:
        parsed = vidaa_lan.parse_dial_device_xml(SAMPLE_DIAL_XML)
        self.assertEqual(parsed["friendlyName"], "Living Room TV")
        self.assertEqual(parsed["manufacturer"], "Hisense")
        self.assertEqual(parsed["modelName"], "VIDAA-TEST-TV")

        xxe = '<?xml version="1.0"?><!DOCTYPE foo [<!ENTITY x "boom">]><root><friendlyName>&x;</friendlyName></root>'
        self.assertEqual(vidaa_lan.parse_dial_device_xml(xxe), {})
        self.assertEqual(vidaa_lan.parse_dial_device_xml("<broken"), {})

    def test_discover_dial_devices_deduplicates_and_prioritizes_hisense(self) -> None:
        hisense_pkt = (
            b"HTTP/1.1 200 OK\r\n"
            b"LOCATION: http://192.168.1.162:3366/dd.xml\r\n"
            b"SERVER: Linux/4.19 UPnP/1.1 Hisense\r\n\r\n"
        )
        other_pkt = (
            b"HTTP/1.1 200 OK\r\n"
            b"LOCATION: http://192.168.1.50:52235/dd.xml\r\n"
            b"SERVER: Linux UPnP/1.0 Speaker\r\n\r\n"
        )
        unsafe_pkt = (
            b"HTTP/1.1 200 OK\r\n"
            b"LOCATION: http://192.168.1.162:38400/dd.xml\r\n"
            b"SERVER: ShouldSkip\r\n\r\n"
        )
        fake_sock = _FakeSsdpSocket([
            (other_pkt, ("192.168.1.50", 1900)),
            (hisense_pkt, ("192.168.1.162", 1900)),
            (hisense_pkt, ("192.168.1.162", 1900)),
            (unsafe_pkt, ("192.168.1.162", 1900)),
        ])
        fetched_urls: list[str] = []

        def fake_fetcher(url: str, _headers: dict[str, str], _timeout: float, _max_bytes: int) -> HttpResponse:
            fetched_urls.append(url)
            if "192.168.1.162" in url:
                return HttpResponse(200, {}, SAMPLE_DIAL_XML.encode("utf-8"), url)
            return HttpResponse(200, {}, b"<root><device><friendlyName>Speaker</friendlyName></device></root>", url)

        devices = vidaa_lan.discover_dial_devices(
            timeout=0.25,
            lan_ip="192.168.1.105",
            socket_factory=lambda _ip: fake_sock,
            fetcher=fake_fetcher,
        )
        self.assertTrue(fake_sock.closed)
        self.assertEqual(len(fake_sock.sent), 2)
        self.assertEqual(len(devices), 2)
        self.assertNotIn("http://192.168.1.162:38400/dd.xml", fetched_urls)
        self.assertEqual(devices[0].friendly_name, "Living Room TV")
        self.assertTrue(devices[0].is_hisense_vidaa)
        self.assertEqual(devices[1].friendly_name, "Speaker")
        self.assertFalse(devices[1].is_hisense_vidaa)

        banner = vidaa_lan.format_banner("192.168.1.105", 8080, devices)
        self.assertIn("http://192.168.1.105:8080/", banner)
        self.assertIn("http://192.168.1.105:8080/data/kurdish.m3u", banner)
        self.assertIn("Safari AirPlay 2", banner)
        self.assertIn("macOS Firewall Note", banner)
        self.assertIn("Living Room TV", banner)

    def test_fetch_dial_blocks_redirect_to_localhost_or_forbidden_ports(self) -> None:
        from http.server import BaseHTTPRequestHandler, HTTPServer

        hit_localhost: list[str] = []

        class _TargetHandler(BaseHTTPRequestHandler):
            def do_GET(self) -> None:  # noqa: N802
                hit_localhost.append(self.path)
                self.send_response(200)
                self.end_headers()
                self.wfile.write(SAMPLE_DIAL_XML.encode("utf-8"))

            def log_message(self, *_args: object) -> None:
                return None

        target_srv = HTTPServer(("127.0.0.1", 0), _TargetHandler)
        target_port = int(target_srv.server_address[1])

        class _RedirectHandler(BaseHTTPRequestHandler):
            def do_GET(self) -> None:  # noqa: N802
                self.send_response(302)
                self.send_header("Location", f"http://127.0.0.1:{target_port}/leaked")
                self.end_headers()

            def log_message(self, *_args: object) -> None:
                return None

        lan_ip = vidaa_lan.detect_lan_ip()
        t_target = threading.Thread(target=target_srv.serve_forever, daemon=True)
        t_target.start()
        try:
            if lan_ip != "127.0.0.1":
                redir_srv = HTTPServer((lan_ip, 0), _RedirectHandler)
                redir_port = int(redir_srv.server_address[1])
                t_redir = threading.Thread(target=redir_srv.serve_forever, daemon=True)
                t_redir.start()
                try:
                    dev = vidaa_lan.fetch_dial_device_info(lan_ip, f"http://{lan_ip}:{redir_port}/dd.xml", "Hisense/VIDAA", timeout=2.0)
                    self.assertIsNotNone(dev)
                    self.assertEqual(dev.friendly_name, "")
                    self.assertEqual(hit_localhost, [])
                finally:
                    redir_srv.shutdown()
                    redir_srv.server_close()
                    t_redir.join(timeout=2)

            # Custom fetcher returning disallowed final_url (e.g., forbidden port 36669) must also be ignored
            dev_bad_final = vidaa_lan.fetch_dial_device_info(
                "192.168.1.162",
                "http://192.168.1.162:3366/dd.xml",
                "Hisense/VIDAA",
                fetcher=lambda *_a: HttpResponse(200, {}, SAMPLE_DIAL_XML.encode("utf-8"), "http://192.168.1.162:36669/"),
            )
            self.assertIsNotNone(dev_bad_final)
            self.assertEqual(dev_bad_final.friendly_name, "")
        finally:
            target_srv.shutdown()
            target_srv.server_close()
            t_target.join(timeout=2)


class TestVidaaLanHttpServer(unittest.TestCase):
    """Verify CORS headers, Referrer-Policy, and dynamic MSX {SERVER} rewriting."""

    def test_msx_rewrite_and_host_sanitization(self) -> None:
        self.assertEqual(vidaa_lan.sanitize_request_origin("192.168.1.105:8080", "http://fallback:8080"), "http://192.168.1.105:8080")
        self.assertEqual(vidaa_lan.sanitize_request_origin("evil.com/path", "http://fallback:8080"), "http://fallback:8080")
        self.assertEqual(vidaa_lan.sanitize_request_origin("host:99999", "http://fallback:8080"), "http://fallback:8080")
        self.assertEqual(vidaa_lan.sanitize_request_origin("..", "http://fallback:8080"), "http://fallback:8080")
        self.assertEqual(vidaa_lan.sanitize_request_origin(".", "http://fallback:8080"), "http://fallback:8080")
        with contextlib.redirect_stderr(io.StringIO()), self.assertRaises(SystemExit):
            vidaa_lan.parse_args(["--discover-timeout", "nan"])

        start_src = json.dumps({"parameter": "menu:https://{SERVER}/msx/menu.json"})
        rewritten_start = json.loads(vidaa_lan.rewrite_msx_navigation_json(start_src, "/msx/start.json", "http://192.168.1.105:8080"))
        self.assertEqual(rewritten_start["parameter"], "menu:http://192.168.1.105:8080/msx/menu.json")

        menu_src = json.dumps({"menu": [{"label": "Kurd", "data": "https://{SERVER}/msx/kurdish.json"}, {"label": "Other", "data": "https://external.example/x.json"}]})
        rewritten_menu = json.loads(vidaa_lan.rewrite_msx_navigation_json(menu_src, "/msx/menu.json", "http://192.168.1.105:8080"))
        self.assertEqual(rewritten_menu["menu"][0]["data"], "http://192.168.1.105:8080/msx/kurdish.json")
        self.assertEqual(rewritten_menu["menu"][1]["data"], "https://external.example/x.json")

    def test_ephemeral_lan_server_serves_web_cors_and_rewritten_msx(self) -> None:
        server = vidaa_lan.create_lan_server(
            "127.0.0.1", 0, PROJECT_ROOT / "web", options=vidaa_lan.LanServerOptions(lan_ip="127.0.0.1", quiet=True)
        )
        port = int(server.server_address[1])
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
            conn.request("GET", "/")
            r_home = conn.getresponse()
            home_body = r_home.read().decode("utf-8")
            self.assertEqual(r_home.status, 200)
            self.assertEqual(r_home.getheader("Referrer-Policy"), "strict-origin-when-cross-origin")
            self.assertEqual(r_home.getheader("X-Content-Type-Options"), "nosniff")
            self.assertIsNone(r_home.getheader("Access-Control-Allow-Origin"))
            self.assertIn('id="fullscreen-btn"', home_body)

            conn.request("GET", "/tv-remote.js")
            r_js = conn.getresponse()
            r_js.read()
            self.assertEqual(r_js.status, 200)
            self.assertIn("javascript", str(r_js.getheader("Content-Type")).lower())

            conn.request("GET", "/data/kurdish.m3u")
            r_m3u = conn.getresponse()
            m3u_body = r_m3u.read().decode("utf-8")
            self.assertEqual(r_m3u.status, 200)
            self.assertEqual(r_m3u.getheader("Access-Control-Allow-Origin"), "*")
            self.assertEqual(r_m3u.getheader("Referrer-Policy"), "strict-origin-when-cross-origin")
            self.assertTrue(m3u_body.startswith("#EXTM3U"))

            conn.request("OPTIONS", "/data/catalog.json")
            r_opt = conn.getresponse()
            r_opt.read()
            self.assertEqual(r_opt.status, 204)
            self.assertEqual(r_opt.getheader("Access-Control-Allow-Origin"), "*")
            self.assertIn("X-TV-Sync-Token", str(r_opt.getheader("Access-Control-Allow-Headers")))

            conn.request("OPTIONS", "/")
            r_opt_root = conn.getresponse()
            r_opt_root.read()
            self.assertEqual(r_opt_root.status, 405)
            self.assertIn("GET", str(r_opt_root.getheader("Allow")))

            # Path normalization: dot segments must not leak CORS onto index.html or bypass MSX rewrite
            conn.request("GET", "/data/../index.html")
            r_norm_home = conn.getresponse()
            r_norm_home.read()
            self.assertEqual(r_norm_home.status, 200)
            self.assertIsNone(r_norm_home.getheader("Access-Control-Allow-Origin"))

            for variant in ("/msx/./start.json", "/msx/%73tart.json", "//msx/start.json"):
                conn.request("GET", variant)
                r_var = conn.getresponse()
                var_doc = json.loads(r_var.read().decode("utf-8"))
                self.assertEqual(r_var.status, 200)
                self.assertEqual(var_doc["parameter"], f"menu:http://127.0.0.1:{port}/msx/menu.json")

            # Directory listings and internal Cloudflare _headers file must return 404
            for blocked in ("/data/", "/msx/", "/_headers", "/data/../_headers"):
                conn.request("GET", blocked)
                r_blk = conn.getresponse()
                r_blk.read()
                self.assertEqual(r_blk.status, 404, f"Expected 404 for {blocked}")

            conn.request("GET", "/msx/start.json")
            r_start = conn.getresponse()
            start_bytes = r_start.read()
            start_doc = json.loads(start_bytes.decode("utf-8"))
            self.assertEqual(r_start.status, 200)
            self.assertEqual(r_start.getheader("Access-Control-Allow-Origin"), "*")
            self.assertEqual(start_doc["parameter"], f"menu:http://127.0.0.1:{port}/msx/menu.json")

            conn.request("HEAD", "/msx/start.json")
            r_head = conn.getresponse()
            self.assertEqual(r_head.read(), b"")
            self.assertEqual(r_head.status, 200)
            self.assertEqual(int(r_head.getheader("Content-Length") or "0"), len(start_bytes))

            conn.request("GET", "/msx/menu.json", headers={"Host": "invalid/host:99999"})
            r_menu = conn.getresponse()
            menu_doc = json.loads(r_menu.read().decode("utf-8"))
            self.assertEqual(r_menu.status, 200)
            self.assertTrue(menu_doc["menu"][0]["data"].startswith(f"http://127.0.0.1:{port}/msx/"))
            conn.close()
        finally:
            server.shutdown()
            server.server_close()
            thread.join(timeout=3)

    def test_optional_lan_login_gate_and_indefinite_cookie(self) -> None:
        server = vidaa_lan.create_lan_server(
            "127.0.0.1", 0, PROJECT_ROOT / "web",
            options=vidaa_lan.LanServerOptions(lan_ip="127.0.0.1", quiet=True, passphrase="family-secret-pass"),
        )
        port = int(server.server_address[1])
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
            # Unauthenticated GET / redirects to /_auth/login
            conn.request("GET", "/")
            r1 = conn.getresponse()
            r1.read()
            self.assertEqual(r1.status, 302)
            self.assertEqual(r1.getheader("Location"), "/_auth/login")

            # GET /_auth/login defaults cleanly to English with EN / Sorani / Kurmanji switcher links
            conn.request("GET", "/_auth/login")
            r2 = conn.getresponse()
            login_html = r2.read().decode("utf-8")
            self.assertEqual(r2.status, 200)
            self.assertIn("login-shell", login_html)
            self.assertIn('<html lang="en" dir="ltr">', login_html)
            self.assertIn("Stays signed in on this TV", login_html)
            self.assertIn("/_auth/login?lang=ckb", login_html)
            self.assertIn("/_auth/login?lang=kmr", login_html)

            conn.request("GET", "/_auth/login?lang=ckb")
            r2_ckb = conn.getresponse()
            ckb_html = r2_ckb.read().decode("utf-8")
            self.assertEqual(r2_ckb.status, 200)
            self.assertIn('<html lang="ckb" dir="rtl">', ckb_html)

            # Wrong passphrase redirects to err=1 without Set-Cookie
            bad_body = "passphrase=wrong"
            conn.request(
                "POST", "/_auth/login", body=bad_body,
                headers={"Content-Type": "application/x-www-form-urlencoded", "Content-Length": str(len(bad_body))},
            )
            r3 = conn.getresponse()
            r3.read()
            self.assertEqual(r3.status, 303)
            self.assertEqual(r3.getheader("Location"), "/_auth/login?err=1")
            self.assertIsNone(r3.getheader("Set-Cookie"))

            # Valid passphrase sets indefinite 0.<nonce>.<sig> cookie with 400d Max-Age + Expires
            ok_body = "passphrase=family-secret-pass"
            conn.request(
                "POST", "/_auth/login", body=ok_body,
                headers={"Content-Type": "application/x-www-form-urlencoded", "Content-Length": str(len(ok_body))},
            )
            r4 = conn.getresponse()
            r4.read()
            self.assertEqual(r4.status, 303)
            self.assertEqual(r4.getheader("Location"), "/")
            set_cookie = r4.getheader("Set-Cookie") or ""
            self.assertIn("ktv_session=0.", set_cookie)
            self.assertIn("Max-Age=34560000", set_cookie)
            self.assertIn("Expires=", set_cookie)
            cookie_pair = set_cookie.split(";", 1)[0]

            # Authenticated GET / succeeds, renews sliding cookie, and sends Cache-Control: no-cache
            conn.request("GET", "/", headers={"Cookie": cookie_pair})
            r5 = conn.getresponse()
            r5.read()
            self.assertEqual(r5.status, 200)
            self.assertEqual(r5.getheader("Cache-Control"), "no-cache")
            self.assertIn("ktv_session=0.", r5.getheader("Set-Cookie") or "")

            # Authenticated /data/catalog.json emits X-KTV-Auth: active for Settings Sign Out button
            conn.request("GET", "/data/catalog.json", headers={"Cookie": cookie_pair})
            r6 = conn.getresponse()
            r6.read()
            self.assertEqual(r6.status, 200)
            self.assertEqual(r6.getheader("X-KTV-Auth"), "active")

            # Authenticated POST /_logs/error persists diagnostics and GET /_logs/errors reads them back
            err_payload = json.dumps({"ts": "2026-12-25T20:00:00Z", "kind": "hls_error", "channelId": "Zagros24.eu", "detail": "HTTP 500"})
            conn.request(
                "POST", "/_logs/error", body=err_payload,
                headers={"Cookie": cookie_pair, "Content-Type": "application/json", "Content-Length": str(len(err_payload))},
            )
            r_log_post = conn.getresponse()
            r_log_post.read()
            self.assertEqual(r_log_post.status, 204)

            conn.request("GET", "/_logs/errors", headers={"Cookie": cookie_pair})
            r_log_get = conn.getresponse()
            log_doc = json.loads(r_log_get.read().decode("utf-8"))
            self.assertEqual(r_log_get.status, 200)
            self.assertGreaterEqual(log_doc["count"], 1)

            # POST /_auth/logout clears cookie and redirects to login
            conn.request("POST", "/_auth/logout", headers={"Cookie": cookie_pair, "Content-Length": "0"})
            r7 = conn.getresponse()
            r7.read()
            self.assertEqual(r7.status, 303)
            self.assertEqual(r7.getheader("Location"), "/_auth/login")
            self.assertIn("Max-Age=0", r7.getheader("Set-Cookie") or "")
            conn.close()
        finally:
            server.shutdown()
            server.server_close()
            thread.join(timeout=3)


if __name__ == "__main__":
    unittest.main()
