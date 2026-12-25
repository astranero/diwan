"""Focused security and edge-case tests for scripts/hls_probe.py."""

from __future__ import annotations

from pathlib import Path
import sys
import unittest

sys.dont_write_bytecode = True

PROJECT_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(PROJECT_ROOT / "scripts"))

import hls_probe as hp  # noqa: E402
import http_transport as ht  # noqa: E402
import build_epg as be  # noqa: E402
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, HTTPServer
import threading


class _RedirectTestHandler(BaseHTTPRequestHandler):
    """Local HTTP handler testing 302 redirect, 404 non-raising, and file:// block."""

    def do_GET(self) -> None:
        if self.path == "/redirect-ok":
            self.send_response(302)
            self.send_header("Location", "/final-ok")
            self.end_headers()
            return
        if self.path == "/final-ok":
            self.send_response(200)
            self.send_header("Content-Type", "application/vnd.apple.mpegurl")
            self.send_header("Access-Control-Allow-Origin", "*")
            self.end_headers()
            self.wfile.write(b"#EXTM3U\n#EXTINF:4,\nseg.ts\n")
            return
        if self.path == "/redirect-file":
            self.send_response(302)
            self.send_header("Location", "file:///etc/passwd")
            self.end_headers()
            return
        self.send_response(404)
        self.end_headers()
        self.wfile.write(b"not found")

    def log_message(self, format: str, *args: object) -> None:
        return


class TestHlsProbeEdgeCases(unittest.TestCase):
    """Verify http_fetch scheme validation, redirect guards, range retry, and payload checks."""

    def test_http_fetch_rejects_file_and_ftp_schemes(self) -> None:
        for bad_url in ("file:///etc/passwd", "ftp://example.com/a.m3u8", "data:text/plain,hi"):
            with self.assertRaises(ValueError):
                hp.http_fetch(bad_url, {}, 2.0, 1024)

    def test_safe_redirect_handler_rejects_disallowed_scheme(self) -> None:
        handler = ht._SafeRedirectHandler()
        with self.assertRaises(ValueError):
            handler.redirect_request(None, None, 302, "Found", {}, "file:///etc/passwd")

    def test_upgrade_https_preserves_semicolon_path_params(self) -> None:
        bl = hp.Blocklist(https_upgrade_hosts={"hlspackager.akamaized.net"})
        url = "http://hlspackager.akamaized.net/live/DB/(ids=1;foo=bar)/master.m3u8"
        upgraded = hp.upgrade_https(url, bl)
        self.assertEqual(upgraded, "https://hlspackager.akamaized.net/live/DB/(ids=1;foo=bar)/master.m3u8")

    def test_domain_suffix_boundary_prevents_false_positive(self) -> None:
        bl = hp.Blocklist(host_suffixes=(".ir", "andam.uk", "ava002.xyz"))
        self.assertTrue(hp.is_url_blocked("https://andam.uk/live.m3u8", bl))
        self.assertTrue(hp.is_url_blocked("https://cdn.andam.uk/live.m3u8", bl))
        self.assertTrue(hp.is_url_blocked("https://stream.irib.ir/live.m3u8", bl))
        self.assertFalse(hp.is_url_blocked("https://grandam.uk/live.m3u8", bl))
        self.assertFalse(hp.is_url_blocked("https://pair.com/live.m3u8", bl))

    def test_redirect_to_blocked_host_is_rejected_at_any_hop(self) -> None:
        bl = hp.Blocklist(host_suffixes=(".ir", "ava002.xyz"))

        def fake_hop1_redirect(url: str, headers: dict[str, str], timeout: float, max_bytes: int) -> hp.HttpResponse:
            return hp.HttpResponse(
                200,
                {"access-control-allow-origin": "*"},
                b"#EXTM3U\n#EXTINF:4,\nseg.ts\n",
                "https://ncdn.telewebion.ir/live/index.m3u8",
            )

        res1 = hp.probe_hls_stream("https://safe.example.org/live.m3u8", bl, fetcher=fake_hop1_redirect)
        self.assertFalse(res1.native_ok)
        self.assertEqual(res1.status, "hop1_redirect_blocked")

        def fake_hop3_redirect(url: str, headers: dict[str, str], timeout: float, max_bytes: int) -> hp.HttpResponse:
            if url.endswith(".m3u8"):
                return hp.HttpResponse(200, {"access-control-allow-origin": "*"}, b"#EXTM3U\n#EXTINF:4,\nseg.ts\n", url)
            return hp.HttpResponse(
                200,
                {"access-control-allow-origin": "*"},
                b"\x47\x40\x11",
                "https://ava002.xyz/seg.ts",
            )

        res3 = hp.probe_hls_stream("https://safe.example.org/live.m3u8", bl, fetcher=fake_hop3_redirect)
        self.assertFalse(res3.native_ok)
        self.assertEqual(res3.status, "hop3_redirect_blocked")

    def test_https_to_http_redirect_downgrade_marks_browser_false(self) -> None:
        media = b"#EXTM3U\n#EXTINF:4.0,\nseg_live.ts\n"

        def fake_fetch(url: str, headers: dict[str, str], timeout: float, max_bytes: int) -> hp.HttpResponse:
            if url.endswith(".m3u8"):
                return hp.HttpResponse(200, {"access-control-allow-origin": "*"}, media, url)
            return hp.HttpResponse(
                200,
                {"access-control-allow-origin": "*"},
                b"\x47\x40\x11",
                "http://insecure-edge.example.org/seg_live.ts",
            )

        res = hp.probe_hls_stream("https://cdn.example.org/live/index.m3u8", hp.Blocklist(), fetcher=fake_fetch)
        self.assertTrue(res.native_ok)
        self.assertFalse(res.browser_ok)

    def test_range_416_retries_without_range_header(self) -> None:
        media = b"#EXTM3U\n#EXTINF:4.0,\nseg_last.ts\n"
        seen_headers: list[dict[str, str]] = []

        def fake_fetch(url: str, headers: dict[str, str], timeout: float, max_bytes: int) -> hp.HttpResponse:
            if url.endswith(".m3u8"):
                return hp.HttpResponse(200, {"access-control-allow-origin": "*"}, media, url)
            seen_headers.append(dict(headers))
            if "Range" in headers:
                return hp.HttpResponse(416, {}, b"", url)
            return hp.HttpResponse(200, {"access-control-allow-origin": "*"}, b"\x47\x40\x11", url)

        res = hp.probe_hls_stream("https://cdn.example.org/live/index.m3u8", hp.Blocklist(), fetcher=fake_fetch)
        self.assertTrue(res.native_ok)
        self.assertTrue(res.browser_ok)
        self.assertEqual(len(seen_headers), 2)
        self.assertIn("Range", seen_headers[0])
        self.assertNotIn("Range", seen_headers[1])

    def test_html_and_json_error_masquerading_as_200_segment_rejected(self) -> None:
        media = b"#EXTM3U\n#EXTINF:4.0,\nseg_fake.ts\n"

        def fake_html(url: str, headers: dict[str, str], timeout: float, max_bytes: int) -> hp.HttpResponse:
            if url.endswith(".m3u8"):
                return hp.HttpResponse(200, {"access-control-allow-origin": "*"}, media, url)
            return hp.HttpResponse(200, {"access-control-allow-origin": "*"}, b"<!DOCTYPE html><html>Blocked</html>", url)

        res_html = hp.probe_hls_stream("https://cdn.example.org/live/index.m3u8", hp.Blocklist(), fetcher=fake_html)
        self.assertFalse(res_html.native_ok)
        self.assertEqual(res_html.status, "segment_html_payload")

        def fake_json(url: str, headers: dict[str, str], timeout: float, max_bytes: int) -> hp.HttpResponse:
            if url.endswith(".m3u8"):
                return hp.HttpResponse(200, {"access-control-allow-origin": "*"}, media, url)
            return hp.HttpResponse(
                200,
                {"access-control-allow-origin": "*", "content-type": "application/json; charset=utf-8"},
                b'{"error":"geo-blocked"}',
                url,
            )

        res_json = hp.probe_hls_stream("https://cdn.example.org/live/index.m3u8", hp.Blocklist(), fetcher=fake_json)
        self.assertFalse(res_json.native_ok)
        self.assertEqual(res_json.status, "segment_bad_content_type:application/json")

    def test_epg_rejects_non_positive_hours(self) -> None:
        now = datetime(2026, 12, 25, 12, 0, tzinfo=timezone.utc)
        with self.assertRaises(ValueError):
            be.expand_schedule_slots({"channels": {}}, now_utc=now, hours=0)
        with self.assertRaises(ValueError):
            be.fetch_blue_ch_programmes("619", "TRTKurdi.tr", now_utc=now, hours=-1)

    def test_http_fetch_follows_3xx_redirects_and_returns_404_without_raising(self) -> None:
        server = HTTPServer(("127.0.0.1", 0), _RedirectTestHandler)
        port = server.server_address[1]
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            ok_resp = ht.http_fetch(f"http://127.0.0.1:{port}/redirect-ok", {}, 3.0, 4096)
            self.assertEqual(ok_resp.status, 200)
            self.assertTrue(ok_resp.final_url.endswith("/final-ok"))
            self.assertIn(b"#EXTM3U", ok_resp.body)

            missing_resp = ht.http_fetch(f"http://127.0.0.1:{port}/missing", {}, 3.0, 4096)
            self.assertEqual(missing_resp.status, 404)

            from urllib.error import HTTPError
            with self.assertRaises((ValueError, HTTPError)) as ctx:
                ht.http_fetch(f"http://127.0.0.1:{port}/redirect-file", {}, 3.0, 4096)
            if hasattr(ctx.exception, "close"):
                ctx.exception.close()
        finally:
            server.shutdown()
            server.server_close()

    def test_demuxed_audio_hop2_hop3_and_cors_probing(self) -> None:
        master = (
            '#EXTM3U\n'
            '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aac",NAME="Main",DEFAULT=YES,URI="audio/index.m3u8"\n'
            '#EXT-X-STREAM-INF:BANDWIDTH=2500000,CODECS="avc1.640028,mp4a.40.2",AUDIO="aac"\n'
            'video/index.m3u8\n'
        ).encode()
        vid_pl = b"#EXTM3U\n#EXTINF:4,\nv1.ts\n"
        aud_pl = b"#EXTM3U\n#EXTINF:4,\na1.aac\n"

        def make_fetcher(audio_status: int = 200, audio_acao: str = "*"):
            def _fetch(url: str, headers: dict[str, str], timeout: float, max_bytes: int) -> hp.HttpResponse:
                if url.endswith("master.m3u8"):
                    return hp.HttpResponse(200, {"access-control-allow-origin": "*"}, master, url)
                if url.endswith("video/index.m3u8"):
                    return hp.HttpResponse(200, {"access-control-allow-origin": "*"}, vid_pl, url)
                if url.endswith("v1.ts"):
                    return hp.HttpResponse(206, {"access-control-allow-origin": "*"}, b"\x47\x40\x11", url)
                if url.endswith("audio/index.m3u8"):
                    hdr = {"access-control-allow-origin": audio_acao} if audio_acao else {}
                    return hp.HttpResponse(audio_status, hdr, aud_pl if audio_status == 200 else b"err", url)
                if url.endswith("a1.aac"):
                    hdr = {"access-control-allow-origin": audio_acao} if audio_acao else {}
                    return hp.HttpResponse(206, hdr, b"\xff\xf1\x50\x80", url)
                raise AssertionError(url)
            return _fetch

        res_ok = hp.probe_hls_stream("https://cdn.example.org/master.m3u8", hp.Blocklist(), fetcher=make_fetcher())
        self.assertTrue(res_ok.native_ok)
        self.assertTrue(res_ok.browser_ok)
        self.assertTrue(res_ok.audio_ok)
        self.assertTrue(res_ok.tizen_cors_ok)

        res_dead_aud = hp.probe_hls_stream("https://cdn.example.org/master.m3u8", hp.Blocklist(), fetcher=make_fetcher(audio_status=404))
        self.assertFalse(res_dead_aud.native_ok)
        self.assertFalse(res_dead_aud.audio_ok)
        self.assertEqual(res_dead_aud.status, "audio_hop2_invalid_404")

        res_nocors_aud = hp.probe_hls_stream("https://cdn.example.org/master.m3u8", hp.Blocklist(), fetcher=make_fetcher(audio_acao=""))
        self.assertTrue(res_nocors_aud.native_ok)
        self.assertFalse(res_nocors_aud.browser_ok)
        self.assertFalse(res_nocors_aud.tizen_cors_ok)

    def test_origin_null_tizen_cors_and_hevc_only_codec_rejection(self) -> None:
        media = b"#EXTM3U\n#EXTINF:4,\nseg.ts\n"
        seen_origins: list[str] = []

        def reflected_web_only(url: str, headers: dict[str, str], timeout: float, max_bytes: int) -> hp.HttpResponse:
            origin = headers.get("Origin", "")
            seen_origins.append(origin)
            hdrs = {"access-control-allow-origin": origin} if origin == hp.DEFAULT_ORIGIN else {}
            body = media if url.endswith(".m3u8") else b"\x47\x40\x11"
            return hp.HttpResponse(200, hdrs, body, url)

        res_ref = hp.probe_hls_stream("https://cdn.example.org/index.m3u8", hp.Blocklist(), fetcher=reflected_web_only)
        self.assertTrue(res_ref.browser_ok)
        self.assertFalse(res_ref.tizen_cors_ok)
        self.assertIn("null", seen_origins)

        hevc_master = (
            '#EXTM3U\n'
            '#EXT-X-STREAM-INF:BANDWIDTH=8000000,CODECS="hvc1.1.6.L120.90,mp4a.40.2"\n'
            'uhd/index.m3u8\n'
        ).encode()

        def hevc_fetch(url: str, headers: dict[str, str], timeout: float, max_bytes: int) -> hp.HttpResponse:
            if url.endswith("master.m3u8"):
                return hp.HttpResponse(200, {"access-control-allow-origin": "*"}, hevc_master, url)
            if url.endswith("uhd/index.m3u8"):
                return hp.HttpResponse(200, {"access-control-allow-origin": "*"}, media, url)
            return hp.HttpResponse(206, {"access-control-allow-origin": "*"}, b"\x47\x40\x11", url)

        res_hevc = hp.probe_hls_stream("https://cdn.example.org/master.m3u8", hp.Blocklist(), fetcher=hevc_fetch)
        self.assertTrue(res_hevc.native_ok)
        self.assertTrue(res_hevc.hevc_only)
        self.assertFalse(res_hevc.browser_ok)

    def test_probe_youtube_live_classifies_live_offline_and_unknown(self) -> None:
        cid = "UCAUHoE2Ykw0sguyi5AjhrjQ"
        live_fn = lambda u, h, t, m: hp.HttpResponse(200, {}, b'{"video_id":"25cDNhX8MsE"}', u)
        offline_fn = lambda u, h, t, m: hp.HttpResponse(200, {}, b'{"video_id":"live_stream"}', u)
        bot_fn = lambda u, h, t, m: hp.HttpResponse(429, {}, b"Too Many Requests", u)
        consent_fn = lambda u, h, t, m: hp.HttpResponse(200, {}, b"https://consent.youtube.com/m", u)

        self.assertEqual(hp.probe_youtube_live(cid, fetcher=live_fn), "live")
        self.assertEqual(hp.probe_youtube_live(cid, fetcher=offline_fn), "offline")
        self.assertEqual(hp.probe_youtube_live(cid, fetcher=bot_fn), "unknown")
        self.assertEqual(hp.probe_youtube_live(cid, fetcher=consent_fn), "unknown")
        self.assertEqual(hp.probe_youtube_live("not-a-channel", fetcher=live_fn), "offline")

    def test_large_dvr_playlist_over_512kb_and_cap_truncation_guard(self) -> None:
        # 900 KB DVR playlist (like TRT 1's 24h window) must not truncate under MAX_PLAYLIST_BYTES.
        filler = "".join(f"#EXTINF:6.0,\nseg_{i:06d}.ts\n" for i in range(30000))
        large_pl = ("#EXTM3U\n" + filler + "#EXTINF:6.0,\nseg_live_latest.ts\n").encode()
        self.assertGreater(len(large_pl), 512 * 1024)
        self.assertLess(len(large_pl), hp.MAX_PLAYLIST_BYTES)
        probed_urls: list[str] = []

        def fake_large(url: str, headers: dict[str, str], timeout: float, max_bytes: int) -> hp.HttpResponse:
            probed_urls.append(url)
            if url.endswith(".m3u8"):
                return hp.HttpResponse(200, {"access-control-allow-origin": "*"}, large_pl[:max_bytes], url)
            return hp.HttpResponse(206, {"access-control-allow-origin": "*"}, b"\x47\x40\x11", url)

        res = hp.probe_hls_stream("https://cdn.example.org/dvr.m3u8", hp.Blocklist(), fetcher=fake_large)
        self.assertTrue(res.native_ok)
        self.assertTrue(res.browser_ok)
        self.assertEqual(res.segment_url, "https://cdn.example.org/seg_live_latest.ts")

        # When a playlist exceeds MAX_PLAYLIST_BYTES mid-line, the truncated tail line is discarded.
        oversized = (b"#EXTM3U\n" + b"#EXTINF:6.0,\nseg_complete.ts\n" * 80000)[: hp.MAX_PLAYLIST_BYTES]
        self.assertFalse(oversized.endswith(b"\n"))
        decoded = hp._decode_playlist_text(oversized)
        segs = hp.parse_media_segments(decoded, "https://cdn.example.org/huge.m3u8")
        self.assertEqual(segs[-1], "https://cdn.example.org/seg_complete.ts")

    def test_probe_retries_transient_failure_and_catalog_safety_floor(self) -> None:
        import build_catalog as bc
        calls = 0
        media = b"#EXTM3U\n#EXTINF:4.0,\nseg1.ts\n"

        def flaky_fetch(url: str, headers: dict[str, str], timeout: float, max_bytes: int) -> hp.HttpResponse:
            nonlocal calls
            if url.endswith(".m3u8"):
                calls += 1
                if calls == 1:
                    raise TimeoutError("transient 04:00 UTC timeout")
                return hp.HttpResponse(200, {"access-control-allow-origin": "*"}, media, url)
            return hp.HttpResponse(206, {"access-control-allow-origin": "*"}, b"\x47\x40\x11", url)

        res = hp.probe_hls_stream(
            "https://cdn.example.org/flaky.m3u8",
            hp.Blocklist(),
            options=hp.ProbeOptions(retries=1, retry_delay=0.0),
            fetcher=flaky_fetch,
        )
        self.assertTrue(res.native_ok)
        self.assertEqual(calls, 2)

        errs = bc.validate_catalog_safety_floor(
            {"channels": [{"id": "A"}]},
            {"packs": [{"id": "arabic_mbc_iraq", "channels": [{"id": "B"}]}]},
            min_core=20,
            min_arabic=15,
        )
        self.assertEqual(len(errs), 2)
        self.assertEqual(
            bc.validate_catalog_safety_floor(
                {"channels": [{"id": f"C{i}"} for i in range(25)]},
                {"packs": [{"id": "arabic_mbc_iraq", "channels": [{"id": f"A{i}"} for i in range(18)]}]},
                min_core=20,
                min_arabic=15,
            ),
            [],
        )


if __name__ == "__main__":
    unittest.main()
