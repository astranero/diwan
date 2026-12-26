"""Behavioral unit tests for scripts/build_catalog.py and scripts/build_epg.py."""

from __future__ import annotations

from contextlib import redirect_stderr
from datetime import datetime, timezone
import gzip
import io
import json
from pathlib import Path
import ssl
import sys
import tempfile
import unittest
import xml.etree.ElementTree as ET

sys.dont_write_bytecode = True

PROJECT_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(PROJECT_ROOT / "scripts"))

import build_catalog as bc  # noqa: E402
import build_epg as be  # noqa: E402
import cli_common  # noqa: E402


class TestCatalogBlocklistAndUpgrades(unittest.TestCase):
    """Verify IRIB/Persian blocklist enforcement and HTTPS upgrades."""

    def setUp(self) -> None:
        self.overrides = json.loads((PROJECT_ROOT / "config/overrides.json").read_text(encoding="utf-8"))
        self.blocklist = bc.load_blocklist(self.overrides)

    def test_irib_and_persian_channels_are_blocked(self) -> None:
        for cid in ("AVAFamily.ir", "AVASeries.ir", "ShamsTV.iq", "IRIBKurdistan.ir", "PressTV.IR"):
            self.assertTrue(bc.is_channel_blocked(cid, self.blocklist), f"Expected blocked: {cid}")

    def test_kurdish_curated_channels_are_allowed(self) -> None:
        for cid in ("RudawTV.iq", "Kurdistan24.iq", "AVAMedia.iq", "ZagrosTV.iq", "TRTKurdi.tr"):
            self.assertFalse(bc.is_channel_blocked(cid, self.blocklist), f"Expected allowed: {cid}")

    def test_blocked_urls_and_disallowed_schemes_rejected(self) -> None:
        bad_urls = [
            "https://ncdn.telewebion.ir/irib/live.m3u8",
            "https://stream.irib.ir/kurdistan/master.m3u8",
            "https://ava002.xyz/live/index.m3u8",
            "https://andam.uk/ytlive/nrtsport/index.m3u8",
            "file:///etc/passwd",
            "javascript:alert(1)",
            "",
        ]
        for url in bad_urls:
            self.assertTrue(bc.is_url_blocked(url, self.blocklist), f"Expected blocked URL: {url}")

    def test_ava_media_http_akamai_url_upgrades_to_https(self) -> None:
        http_url = "http://hlspackager.akamaized.net/live/DB/AVA_TV/HLS/AVA_TV.m3u8"
        upgraded = bc.upgrade_https(http_url, self.blocklist)
        self.assertEqual(upgraded, "https://hlspackager.akamaized.net/live/DB/AVA_TV/HLS/AVA_TV.m3u8")
        med_url = "http://54.36.110.140/live3/live3.m3u8"
        self.assertEqual(bc.upgrade_https(med_url, self.blocklist), med_url)

    def test_merge_prioritizes_overrides_and_excludes_blocked_iptv_org_entries(self) -> None:
        fake_iptv = {
            "channels": [
                {"id": "AVAFamily.ir", "name": "AVA Family", "categories": ["entertainment"], "country": "IR"},
                {"id": "ZagrosTV.iq", "name": "Zagros TV", "categories": ["general"], "country": "IQ"},
                {"id": "NewKurdish.iq", "name": "New Kurdish TV", "categories": ["news"], "country": "IQ"},
            ],
            "feeds": [
                {"channel": "AVAFamily.ir", "languages": ["ckb"]},
                {"channel": "ZagrosTV.iq", "languages": ["ara"]},
                {"channel": "NewKurdish.iq", "languages": ["ckb"]},
            ],
            "streams": [
                {"channel": "AVAFamily.ir", "url": "https://ncdn.telewebion.ir/ava/index.m3u8"},
                {"channel": "AVAMedia.iq", "url": "https://ava002.xyz/live/stream.m3u8"},
                {"channel": "AVAMedia.iq", "url": "http://hlspackager.akamaized.net/live/DB/AVA_TV/HLS/AVA_TV.m3u8"},
                {"channel": "NRTSport.iq", "url": "https://andam.uk/ytlive/nrtsport/index.m3u8"},
                {"channel": "NewKurdish.iq", "url": "https://example.org/newkurdish/master.m3u8"},
            ],
            "logos": [
                {"channel": "RudawTV.iq", "url": "https://cdn.example.org/rudaw.png", "in_use": True},
            ],
        }
        merged = bc.merge_channel_candidates(self.overrides, fake_iptv)
        ids = {c["id"] for c in merged}
        self.assertNotIn("AVAFamily.ir", ids)
        self.assertIn("ZagrosTV.iq", ids)
        self.assertIn("NewKurdish.iq", ids)

        by_id = {c["id"]: c for c in merged}
        self.assertEqual(by_id["RudawTV.iq"]["logo"], "https://cdn.example.org/rudaw.png")
        self.assertEqual(
            by_id["AVAMedia.iq"]["candidate_hls"],
            [
                "https://hlspackager.akamaized.net/live/DB/AVA_TV/HLS/AVA_TV.m3u8",
                "https://familyhls.avatv.live/hls/stream.m3u8",
            ],
        )
        self.assertEqual(by_id["NRTSport.iq"]["candidate_hls"], [])

    def test_build_catalog_failover_promotes_working_backup_hls(self) -> None:
        mini_overrides = {
            "blocklist": self.overrides["blocklist"],
            "https_upgrade_hosts": self.overrides["https_upgrade_hosts"],
            "channels": [
                {
                    "id": "PayamTV.iq",
                    "name_ckb": "کەناڵی پەیام",
                    "name_kmr": "Payam TV",
                    "name_en": "Payam TV",
                    "dialect": "ckb",
                    "category": "news",
                    "primary_hls": "https://primary-down.example.org/live.m3u8",
                    "backup_hls": ["https://backup-up.example.org/live.m3u8"],
                }
            ],
        }

        def fake_fetch(url: str, headers: dict[str, str], timeout: float, max_bytes: int) -> bc.HttpResponse:
            if "primary-down" in url:
                return bc.HttpResponse(503, {}, b"unavailable", url)
            if url.endswith("live.m3u8"):
                return bc.HttpResponse(200, {"access-control-allow-origin": "*"}, b"#EXTM3U\n#EXTINF:4,\nseg.ts\n", url)
            return bc.HttpResponse(206, {"access-control-allow-origin": "*"}, b"\x47\x40\x11\x10", url)

        cat = bc.build_catalog(mini_overrides, max_workers=1, fetcher=fake_fetch)
        self.assertEqual(cat["stats"]["hls_browser_ok"], 1)
        self.assertEqual(cat["channels"][0]["hls_url"], "https://backup-up.example.org/live.m3u8")


class TestThreeHopHlsProbe(unittest.TestCase):
    """Verify 3-hop master -> child -> segs[-1] probing and error handling."""

    def setUp(self) -> None:
        overrides = json.loads((PROJECT_ROOT / "config/overrides.json").read_text(encoding="utf-8"))
        self.blocklist = bc.load_blocklist(overrides)

    def test_three_hop_probes_latest_segment_and_ignores_stale_seg0(self) -> None:
        master = (
            "#EXTM3U\n"
            "#EXT-X-STREAM-INF:BANDWIDTH=1500000\n"
            "low/index.m3u8\n"
            "#EXT-X-STREAM-INF:BANDWIDTH=3500000\n"
            "hd/index.m3u8\n"
        ).encode()
        child = b"#EXTM3U\n#EXTINF:4.0,\nseg0_expired.ts\n#EXTINF:4.0,\nseg1_live.ts\n"
        visited: list[str] = []

        def fake_fetch(url: str, headers: dict[str, str], timeout: float, max_bytes: int) -> bc.HttpResponse:
            visited.append(url)
            self.assertEqual(headers.get("Origin"), bc.DEFAULT_ORIGIN)
            if url.endswith("master.m3u8"):
                return bc.HttpResponse(200, {"access-control-allow-origin": "*"}, master, url)
            if url.endswith("hd/index.m3u8"):
                return bc.HttpResponse(200, {"access-control-allow-origin": "*"}, child, url)
            if url.endswith("seg0_expired.ts"):
                return bc.HttpResponse(404, {}, b"", url)
            if url.endswith("seg1_live.ts"):
                return bc.HttpResponse(206, {"access-control-allow-origin": "*"}, b"\x47\x40\x11\x10" * 16, url)
            raise AssertionError(f"Unexpected URL: {url}")

        res = bc.probe_hls_stream("https://cdn.example.org/live/master.m3u8", self.blocklist, fetcher=fake_fetch)
        self.assertTrue(res.native_ok)
        self.assertTrue(res.browser_ok)
        self.assertTrue(res.cors_ok)
        self.assertEqual(res.variant_count, 2)
        self.assertEqual(res.segment_url, "https://cdn.example.org/live/hd/seg1_live.ts")
        self.assertNotIn("https://cdn.example.org/live/hd/seg0_expired.ts", visited)

    def test_403_segment_fails_probe(self) -> None:
        media = b"#EXTM3U\n#EXTINF:4.0,\nseg_live.ts\n"

        def fake_fetch(url: str, headers: dict[str, str], timeout: float, max_bytes: int) -> bc.HttpResponse:
            if url.endswith(".m3u8"):
                return bc.HttpResponse(200, {"access-control-allow-origin": "*"}, media, url)
            return bc.HttpResponse(403, {}, b"Forbidden", url)

        res = bc.probe_hls_stream("https://cdn.example.org/live/index.m3u8", self.blocklist, fetcher=fake_fetch)
        self.assertFalse(res.native_ok)
        self.assertFalse(res.browser_ok)
        self.assertEqual(res.status, "segment_http_403")

    def test_css_disguised_segment_is_rejected(self) -> None:
        media = b"#EXTM3U\n#EXTINF:4.0,\nchunk_01.css\n"

        def fake_fetch(url: str, headers: dict[str, str], timeout: float, max_bytes: int) -> bc.HttpResponse:
            return bc.HttpResponse(200, {"access-control-allow-origin": "*"}, media, url)

        res = bc.probe_hls_stream("https://cdn.example.org/live/index.m3u8", self.blocklist, fetcher=fake_fetch)
        self.assertFalse(res.native_ok)
        self.assertTrue(res.status.startswith("rejected_segment_extension"))

    def test_http_only_stream_is_native_ok_but_browser_false(self) -> None:
        media = b"#EXTM3U\n#EXTINF:4.0,\nseg99.ts\n"

        def fake_fetch(url: str, headers: dict[str, str], timeout: float, max_bytes: int) -> bc.HttpResponse:
            if url.endswith(".m3u8"):
                return bc.HttpResponse(200, {"access-control-allow-origin": "*"}, media, url)
            return bc.HttpResponse(200, {"access-control-allow-origin": "*"}, b"\x47\x40\x11", url)

        res = bc.probe_hls_stream("http://54.36.110.140/live3/live3.m3u8", self.blocklist, fetcher=fake_fetch)
        self.assertTrue(res.native_ok)
        self.assertFalse(res.browser_ok)

    def test_expired_tls_with_allow_flag_marks_native_only(self) -> None:
        def fake_fetch(url: str, headers: dict[str, str], timeout: float, max_bytes: int) -> bc.HttpResponse:
            raise ssl.SSLCertVerificationError(1, "certificate has expired")

        res_allowed = bc.probe_hls_stream(
            "https://5dcabf026b188.streamlock.net/afarinTV/livestream/playlist.m3u8",
            self.blocklist,
            options=bc.ProbeOptions(allow_expired_tls=True),
            fetcher=fake_fetch,
        )
        self.assertTrue(res_allowed.native_ok)
        self.assertFalse(res_allowed.browser_ok)
        self.assertEqual(res_allowed.status, "expired_tls_native_only")

        res_strict = bc.probe_hls_stream(
            "https://expired.example.org/live/index.m3u8",
            self.blocklist,
            options=bc.ProbeOptions(allow_expired_tls=False),
            fetcher=fake_fetch,
        )
        self.assertFalse(res_strict.native_ok)
        self.assertFalse(res_strict.browser_ok)

    def test_render_m3u_outputs_valid_extinf_entries(self) -> None:
        channels = [
            {
                "id": "RudawTV.iq",
                "name_ckb": "ڕووداو",
                "name_kmr": "Rûdaw TV",
                "name_en": "Rudaw TV",
                "dialect": "multi",
                "category": "news",
                "country": "IQ",
                "logo": "https://cdn.example.org/rudaw.png",
                "hls_url": "https://live.rudaw.net/hls/rudaw-tv/master.m3u8",
                "native_ok": True,
                "youtube": {"channel_id": "UCAUHoE2Ykw0sguyi5AjhrjQ", "mode": "backup"},
            },
            {
                "id": "Channel8.iq",
                "name_ckb": "کەناڵ ٨",
                "name_kmr": "Channel 8",
                "name_en": "Channel 8",
                "dialect": "ckb",
                "category": "news",
                "country": "IQ",
                "logo": "",
                "hls_url": None,
                "native_ok": False,
                "youtube": {"channel_id": "UCyiCoV4uQyjfhdu3EmQpJEg", "mode": "primary"},
            },
        ]
        hls_m3u = bc.render_m3u(channels, include_youtube_only=False)
        self.assertIn('#EXTM3U url-tvg="epg.xml"', hls_m3u)
        self.assertIn('tvg-id="RudawTV.iq"', hls_m3u)
        self.assertIn("https://live.rudaw.net/hls/rudaw-tv/master.m3u8", hls_m3u)
        self.assertNotIn("Channel8.iq", hls_m3u)

        yt_m3u = bc.render_m3u(channels, include_youtube_only=True)
        self.assertIn('tvg-id="Channel8.iq"', yt_m3u)
        self.assertIn("https://www.youtube.com/channel/UCyiCoV4uQyjfhdu3EmQpJEg/live", yt_m3u)


class TestBilingualXmltvEpg(unittest.TestCase):
    """Verify tv.blue.ch parsing, dummy ID guard, schedule expansion, and XMLTV output."""

    def test_blocked_dummy_blue_site_ids_raise(self) -> None:
        now = datetime(2026, 12, 25, 12, 0, tzinfo=timezone.utc)
        for bad_id in ("235", "236"):
            with self.assertRaises(ValueError):
                be.fetch_blue_ch_programmes(bad_id, "Test.iq", now_utc=now)

    def test_parse_blue_ch_payload_extracts_sorted_kurmanji_programmes(self) -> None:
        sample = {
            "Nodes": {
                "Items": [
                    {
                        "Content": {
                            "Nodes": {
                                "Items": [
                                    {
                                        "Content": {"Description": {"Title": "Nûçeyên Êvarê", "Language": "ku"}},
                                        "Availabilities": [
                                            {
                                                "AvailabilityStart": "2026-12-25T17:00:00Z",
                                                "AvailabilityEnd": "2026-12-25T18:00:00Z",
                                            }
                                        ],
                                    },
                                    {
                                        "Content": {"Description": {"Title": "Rojbaş Kurdistan", "Language": "ku"}},
                                        "Availabilities": [
                                            {
                                                "AvailabilityStart": "2026-12-25T05:00:00Z",
                                                "AvailabilityEnd": "2026-12-25T07:00:00Z",
                                            }
                                        ],
                                    },
                                ]
                            }
                        }
                    }
                ]
            }
        }
        progs = be.parse_blue_ch_payload(sample, "TRTKurdi.tr")
        self.assertEqual(len(progs), 2)
        self.assertEqual(progs[0].titles["ku"], "Rojbaş Kurdistan")
        self.assertEqual(progs[1].titles["ku"], "Nûçeyên Êvarê")

    def test_schedule_expansion_and_xmltv_gzip_roundtrip(self) -> None:
        schedule = json.loads((PROJECT_ROOT / "config/schedule.json").read_text(encoding="utf-8"))
        now = datetime(2026, 12, 25, 12, 0, tzinfo=timezone.utc)
        names, progs = be.expand_schedule_slots(schedule, now_utc=now, hours=48)
        self.assertIn("RudawTV.iq", names)
        self.assertIn("ZarokTVSorani.tr", names)
        self.assertGreater(len(progs), 40)

        rudaw_overnight = [
            p for p in progs
            if p.channel_id == "RudawTV.iq" and "Overnight" in p.titles.get("en", "")
        ]
        self.assertTrue(rudaw_overnight)
        duration_hours = (rudaw_overnight[0].stop_utc - rudaw_overnight[0].start_utc).total_seconds() / 3600
        self.assertEqual(duration_hours, 9.0)

        xml_bytes = be.build_xmltv_document(names, progs)
        root = ET.fromstring(xml_bytes)
        self.assertEqual(root.tag, "tv")
        self.assertGreaterEqual(len(root.findall("channel")), 8)
        self.assertEqual(len(root.findall("programme")), len(progs))

        first_prog = root.find("programme")
        assert first_prog is not None
        langs = {el.attrib.get("lang") for el in first_prog.findall("title")}
        self.assertEqual(langs, {"ckb", "kmr", "en"})

        with tempfile.TemporaryDirectory() as tmp:
            out_dir = Path(tmp)
            be.write_epg_outputs(xml_bytes, out_dir)
            self.assertEqual((out_dir / "epg.xml").read_bytes(), xml_bytes)
            with gzip.open(out_dir / "epg.xml.gz", "rb") as gz:
                self.assertEqual(gz.read(), xml_bytes)


class TestSharedCliAndMirroring(unittest.TestCase):
    """Verify shared CLI parser specs, error handling, and output mirroring."""

    def test_catalog_cli_defaults_and_custom_flags(self) -> None:
        defaults = bc.parse_catalog_args([])
        self.assertEqual(defaults.overrides, Path("config/overrides.json"))
        self.assertEqual(defaults.out_dir, Path("dist"))
        self.assertIsNone(defaults.sync_web_dir)
        self.assertEqual(defaults.timeout, 8.0)
        self.assertEqual(defaults.workers, 12)
        self.assertFalse(defaults.skip_iptv_org)
        self.assertFalse(defaults.skip_probe)

        custom = bc.parse_catalog_args([
            "--overrides", "alt/overrides.json",
            "--out-dir", "tmp-out",
            "--sync-web-dir", "web/data",
            "--skip-iptv-org",
            "--skip-probe",
            "--timeout", "3.5",
            "--workers", "4",
        ])
        self.assertEqual(custom.overrides, Path("alt/overrides.json"))
        self.assertEqual(custom.out_dir, Path("tmp-out"))
        self.assertEqual(custom.sync_web_dir, Path("web/data"))
        self.assertTrue(custom.skip_iptv_org)
        self.assertTrue(custom.skip_probe)
        self.assertEqual(custom.timeout, 3.5)
        self.assertEqual(custom.workers, 4)

    def test_epg_cli_defaults_and_custom_flags(self) -> None:
        defaults = be.parse_epg_args([])
        self.assertEqual(defaults.schedule, Path("config/schedule.json"))
        self.assertEqual(defaults.out_dir, Path("dist"))
        self.assertIsNone(defaults.sync_web_dir)
        self.assertEqual(defaults.timeout, 12.0)
        self.assertEqual(defaults.hours, 48)
        self.assertFalse(defaults.skip_live_fetch)

        custom = be.parse_epg_args([
            "--schedule", "alt/schedule.json",
            "--out-dir", "tmp-epg",
            "--sync-web-dir", "web/data",
            "--hours", "72",
            "--skip-live-fetch",
            "--timeout", "5.5",
        ])
        self.assertEqual(custom.schedule, Path("alt/schedule.json"))
        self.assertEqual(custom.out_dir, Path("tmp-epg"))
        self.assertEqual(custom.sync_web_dir, Path("web/data"))
        self.assertEqual(custom.hours, 72)
        self.assertTrue(custom.skip_live_fetch)
        self.assertEqual(custom.timeout, 5.5)

    def test_invalid_cli_arguments_exit_nonzero(self) -> None:
        buf = io.StringIO()
        invalid_catalog = [
            ["--workers", "not-an-int"],
            ["--workers", "0"],
            ["--workers", "-3"],
            ["--timeout", "0"],
            ["--timeout", "-1.5"],
            ["--timeout", "nan"],
            ["--timeout", "inf"],
        ]
        invalid_epg = [
            ["--unknown-flag"],
            ["--hours", "0"],
            ["--hours", "-5"],
            ["--timeout", "0"],
            ["--timeout", "-2"],
        ]
        with redirect_stderr(buf):
            for argv in invalid_catalog:
                with self.assertRaises(SystemExit, msg=f"catalog argv={argv}") as ctx:
                    bc.parse_catalog_args(argv)
                self.assertNotEqual(ctx.exception.code, 0)
            for argv in invalid_epg:
                with self.assertRaises(SystemExit, msg=f"epg argv={argv}") as ctx:
                    be.parse_epg_args(argv)
                self.assertNotEqual(ctx.exception.code, 0)

    def test_flag_spec_preserves_default_and_type_with_action(self) -> None:
        spec = cli_common.BuilderCliSpec(
            description="custom action flags",
            config_flag="--cfg",
            default_config=Path("cfg.json"),
            default_timeout=4.0,
            extra_flags=(
                cli_common.FlagSpec(
                    "--port",
                    help="Repeatable positive port",
                    action="append",
                    arg_type=cli_common.positive_int,
                    default=[9191],
                ),
                cli_common.FlagSpec("--enabled", help="Default true flag", action="store_true", default=True),
            ),
        )
        defaults = spec.parse([])
        self.assertEqual(defaults.port, [9191])
        self.assertTrue(defaults.enabled)
        defaults.port.append(9999)

        appended = spec.parse(["--port", "8096"])
        self.assertEqual(appended.port, [9191, 8096])
        self.assertEqual(spec.parse([]).port, [9191])

    def test_mirror_outputs_handles_none_nested_and_same_directory(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            out_dir = root / "dist"
            web_dir = root / "web" / "data"
            alias_dir = root / "dist-link"
            sample_catalog = {
                "schema_version": 1,
                "generated_at": "2026-12-25T00:00:00Z",
                "stats": {"total_channels": 0},
                "channels": [],
            }
            cli_common.mirror_outputs([], None)
            bc.write_catalog_outputs(sample_catalog, out_dir, web_dir)
            for name in ("catalog.json", "kurdish.m3u", "kurdish-youtube.m3u"):
                self.assertEqual((web_dir / name).read_bytes(), (out_dir / name).read_bytes())

            # Mirroring into the same directory (directly or via symlink) must not raise SameFileError.
            expected_json = (out_dir / "catalog.json").read_bytes()
            alias_dir.symlink_to(out_dir, target_is_directory=True)
            bc.write_catalog_outputs(sample_catalog, out_dir, out_dir)
            bc.write_catalog_outputs(sample_catalog, out_dir, alias_dir)
            self.assertEqual((out_dir / "catalog.json").read_bytes(), expected_json)

            xml_bytes = b'<?xml version="1.0" encoding="utf-8"?>\n<tv/>\n'
            be.write_epg_outputs(xml_bytes, out_dir, web_dir)
            be.write_epg_outputs(xml_bytes, out_dir, out_dir)
            for name in ("epg.xml", "epg.xml.gz"):
                self.assertEqual((web_dir / name).read_bytes(), (out_dir / name).read_bytes())

    def test_docker_compose_prevents_gdrive_dvr_bloat_and_sets_aio_env(self) -> None:
        compose = (PROJECT_ROOT / "docker-compose.yml").read_text(encoding="utf-8")
        self.assertNotIn("DVR_DIR", compose)
        self.assertNotIn("./dvr", compose)
        self.assertIn("- jellyfin_dvr:/media/dvr", compose)
        self.assertIn("\n  jellyfin_dvr:", compose)
        self.assertIn("REDIS_HOST: localhost", compose)
        self.assertIn("CELERY_BROKER_URL: redis://localhost:6379/0", compose)
        self.assertIn('CELERY_MIN_WORKERS: "1"', compose)
        self.assertIn("# DISPATCHARR_SETUP_ALLOWED_IP: <your-tailscale-client-ip>", compose)


if __name__ == "__main__":
    unittest.main()
