"""Unit tests for expanded Kurdish catalog, anti-reimport blocklist, and starter packs."""

from __future__ import annotations

import json
from pathlib import Path
import sys
import unittest

sys.dont_write_bytecode = True

PROJECT_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(PROJECT_ROOT / "scripts"))

import build_catalog as bc  # noqa: E402


class TestCatalogExpansionAndZeroDeadEntries(unittest.TestCase):
    """Verify MedMuzik/AfarinBaxcha blocklisting, browser_ok preference, and starter packs."""

    def setUp(self) -> None:
        self.overrides = json.loads((PROJECT_ROOT / "config/overrides.json").read_text(encoding="utf-8"))
        self.blocklist = bc.load_blocklist(self.overrides)

    def test_medmuzik_and_afarinbaxcha_are_blocklisted_and_never_reimported(self) -> None:
        self.assertTrue(bc.is_channel_blocked("MedMuzik.tr", self.blocklist))
        self.assertTrue(bc.is_channel_blocked("AfarinBaxcha.iq", self.blocklist))
        self.assertTrue(bc.is_url_blocked("https://dash4.antik.sk/live/test_euronews/playlist.m3u8", self.blocklist))
        curated_ids = {ch["id"] for ch in self.overrides["channels"]}
        self.assertNotIn("MedMuzik.tr", curated_ids)
        self.assertNotIn("AfarinBaxcha.iq", curated_ids)
        self.assertIn("KurdistanTV.iq", curated_ids)
        self.assertIn("GaliKurdistan.iq", curated_ids)
        self.assertIn("ZarokTVZazaki.tr", curated_ids)

        fake_iptv = {
            "channels": [
                {"id": "MedMuzik.tr", "name": "Med Muzik", "categories": ["music"], "country": "TR"},
                {"id": "AfarinBaxcha.iq", "name": "Afarin Baxcha", "categories": ["kids"], "country": "IQ"},
            ],
            "feeds": [
                {"channel": "MedMuzik.tr", "languages": ["kmr"]},
                {"channel": "AfarinBaxcha.iq", "languages": ["ckb"]},
            ],
            "streams": [
                {"channel": "MedMuzik.tr", "url": "http://54.36.110.140/live3/live3.m3u8"},
                {"channel": "AfarinBaxcha.iq", "url": "https://5dcabf026b188.streamlock.net/afarinTV/livestream/playlist.m3u8"},
            ],
            "logos": [],
        }
        merged_ids = {c["id"] for c in bc.merge_channel_candidates(self.overrides, fake_iptv)}
        self.assertNotIn("MedMuzik.tr", merged_ids)
        self.assertNotIn("AfarinBaxcha.iq", merged_ids)

    def test_build_catalog_prefers_browser_ok_and_omits_dead_and_offline_entries(self) -> None:
        mini = {
            "blocklist": self.overrides["blocklist"],
            "https_upgrade_hosts": self.overrides["https_upgrade_hosts"],
            "channels": [
                {
                    "id": "PrefBrowser.iq",
                    "name_ckb": "کەناڵ",
                    "name_kmr": "Pref Browser",
                    "name_en": "Pref Browser",
                    "primary_hls": "https://nocors.example.org/live.m3u8",
                    "backup_hls": ["https://cors-ok.example.org/live.m3u8", "https://cors-ok2.example.org/live.m3u8"],
                },
                {
                    "id": "DeadChannel.iq",
                    "name_ckb": "مردوو",
                    "name_kmr": "Dead",
                    "name_en": "Dead",
                    "primary_hls": "https://dead.example.org/live.m3u8",
                    "backup_hls": [],
                },
                {
                    "id": "OfflineYT.iq",
                    "name_ckb": "یوتیوب",
                    "name_kmr": "Offline YT",
                    "name_en": "Offline YT",
                    "primary_hls": None,
                    "backup_hls": [],
                    "youtube": {"channel_id": "UCQFfYvOF9OXBKGWGp1SK4AA", "mode": "primary", "live_24x7": False},
                },
            ],
        }

        def fake_fetch(url: str, headers: dict[str, str], timeout: float, max_bytes: int) -> bc.HttpResponse:
            if "youtube.com" in url:
                return bc.HttpResponse(200, {}, b'{"video_id":"live_stream"}', url)
            if "dead.example.org" in url:
                return bc.HttpResponse(404, {}, b"404", url)
            acao = "*" if "cors-ok" in url else ""
            hdrs = {"access-control-allow-origin": acao} if acao else {}
            if url.endswith(".m3u8"):
                return bc.HttpResponse(200, hdrs, b"#EXTM3U\n#EXTINF:4,\nseg.ts\n", url)
            return bc.HttpResponse(206, hdrs, b"\x47\x40\x11", url)

        cat = bc.build_catalog(mini, max_workers=1, fetcher=fake_fetch)
        self.assertEqual([c["id"] for c in cat["channels"]], ["PrefBrowser.iq"])
        self.assertEqual(cat["channels"][0]["hls_url"], "https://cors-ok.example.org/live.m3u8")
        self.assertEqual(cat["channels"][0]["backup_hls"], ["https://cors-ok2.example.org/live.m3u8"])
        self.assertEqual(cat["stats"]["dropped_dead"], 2)

    def test_starter_packs_and_extra_m3u_strictly_exclude_dead_and_blocked(self) -> None:
        m3u_text = (
            "#EXTM3U\n"
            '#EXTINF:-1 tvg-id="GoodExtra.iq" group-title="News",Good Extra\n'
            "https://good.example.org/live.m3u8\n"
            '#EXTINF:-1 tvg-id="BadIrib.ir" group-title="News",Bad IRIB\n'
            "https://ncdn.telewebion.ir/live.m3u8\n"
        )
        parsed = bc.parse_m3u_entries(m3u_text, self.blocklist)
        self.assertEqual([e["id"] for e in parsed], ["GoodExtra.iq"])

        packs_cfg = {
            "packs": [
                {
                    "id": "demo_pack",
                    "name_en": "Demo Pack",
                    "channels": [
                        {"id": "LiveOne.ae", "name_ckb": "١", "name_kmr": "Live One", "name_en": "Live One", "primary_hls": "https://live.example.org/1.m3u8"},
                        {"id": "DeadOne.ae", "name_ckb": "٢", "name_kmr": "Dead One", "name_en": "Dead One", "primary_hls": "https://dead.example.org/2.m3u8"},
                    ],
                }
            ]
        }

        def eval_batch(batch):
            return [
                {
                    **c,
                    "hls_url": c["candidate_hls"][0],
                    "native_ok": "live.example.org" in c["candidate_hls"][0],
                    "browser_ok": "live.example.org" in c["candidate_hls"][0],
                }
                for c in batch
            ]

        built = bc.build_starter_packs(packs_cfg, self.blocklist, {}, eval_batch)
        self.assertEqual(built["stats"]["total_channels"], 1)
        self.assertEqual(built["stats"]["dropped_dead"], 1)
        combined = bc.render_combined_m3u([], built)
        self.assertIn("LiveOne.ae", combined)
        self.assertNotIn("DeadOne.ae", combined)

    def test_arabic_starter_pack_includes_dw_france24_aliases_and_zero_duplicates(self) -> None:
        packs_cfg = json.loads((PROJECT_ROOT / "config/starter_packs.json").read_text(encoding="utf-8"))
        all_ids = [ch["id"] for p in packs_cfg["packs"] for ch in p["channels"]]
        self.assertEqual(len(all_ids), len(set(all_ids)), "starter_packs.json must have zero duplicate IDs")

        by_pack = {p["id"]: {ch["id"]: ch for ch in p["channels"]} for p in packs_cfg["packs"]}
        arabic_pack = by_pack["arabic_mbc_iraq"]
        world_pack = by_pack["world_news_kids_docs"]
        for req in ("AlJazeeraArabic.qa", "AlArabiya.ae", "AlHadath.sa", "DWArabic.de", "France24AR.fr"):
            self.assertIn(req, arabic_pack)
            self.assertNotIn(req, world_pack)
        self.assertIn("Aljazeera", arabic_pack["AlJazeeraArabic.qa"]["aliases"])
        self.assertIn("Al-Arabia", arabic_pack["AlArabiya.ae"]["aliases"])
        self.assertIn("Hadass", arabic_pack["AlHadath.sa"]["aliases"])

        # _evaluate_channel must forward non-empty aliases into built output
        built = bc.build_starter_packs(
            {"packs": [{"id": "arabic_mbc_iraq", "name_en": "Arabic", "channels": [arabic_pack["AlHadath.sa"]]}]},
            self.blocklist,
            {},
            lambda batch: bc._evaluate_all(batch, self.blocklist, skip_probe=True, timeout=2.0, max_workers=1, fetcher=bc.http_fetch),
        )
        self.assertIn("Hadass", built["packs"][0]["channels"][0].get("aliases", []))

        # Built web/data/starter-packs.json matches dist/starter-packs.json with zero dead entries
        dist_packs = json.loads((PROJECT_ROOT / "dist/starter-packs.json").read_text(encoding="utf-8"))
        web_packs = json.loads((PROJECT_ROOT / "web/data/starter-packs.json").read_text(encoding="utf-8"))
        self.assertEqual(dist_packs, web_packs)
        built_arabic = next(p for p in web_packs["packs"] if p["id"] == "arabic_mbc_iraq")
        built_ids = [c["id"] for c in built_arabic["channels"]]
        self.assertIn("AlJazeeraArabic.qa", built_ids)
        self.assertIn("AlArabiya.ae", built_ids)
        self.assertIn("AlHadath.sa", built_ids)
        self.assertIn("DWArabic.de", built_ids)
        self.assertIn("France24AR.fr", built_ids)
        self.assertIn("BBCArabic.uk", built_ids)
        built_pack_ids = {p["id"]: len(p["channels"]) for p in web_packs["packs"]}
        for regional_id in (
            "nordic_fta", "eu_fta", "usa_fta", "uk_british_fta",
            "canada_fta", "latam_fta", "eastern_eu_fta", "east_asia_fta",
            "south_asia_fta", "southeast_asia_fta", "africa_fta", "oceania_fta",
        ):
            self.assertGreaterEqual(built_pack_ids.get(regional_id, 0), 15)
        for p in web_packs["packs"]:
            for ch in p["channels"]:
                self.assertTrue(ch["native_ok"] and ch["browser_ok"])

    def test_iptv_dmca_nsfw_blocklist_extvlcopt_and_world_index_builder(self) -> None:
        import build_world_index as bwi

        bl = bc.load_blocklist(self.overrides)
        iptv_sample = {
            "channels": [
                {"id": "SafeJP.jp", "name": "Safe JP", "country": "JP", "categories": ["news"], "is_nsfw": False},
                {"id": "DmcaBlocked.us", "name": "DMCA", "country": "US", "categories": ["movies"], "is_nsfw": False},
                {"id": "AdultCh.us", "name": "Adult", "country": "US", "categories": ["xxx"], "is_nsfw": True},
                {"id": "IranCh.ir", "name": "Iran", "country": "IR", "categories": ["news"], "is_nsfw": False},
            ],
            "feeds": [{"channel": "SafeJP.jp", "languages": ["jpn"]}],
            "streams": [
                {"channel": "SafeJP.jp", "url": "https://safe.example.jp/live.m3u8"},
                {"channel": "DmcaBlocked.us", "url": "https://dmca.example.us/live.m3u8"},
                {"channel": "AdultCh.us", "url": "https://adult.example.us/live.m3u8"},
                {"channel": "IranCh.ir", "url": "https://iran.example.ir/live.m3u8"},
            ],
            "blocklist": [{"channel": "DmcaBlocked.us", "reason": "dmca"}],
        }
        bc._apply_iptv_blocklist(bl, iptv_sample)
        self.assertTrue(bc.is_channel_blocked("DmcaBlocked.us", bl))
        self.assertTrue(bc.is_channel_blocked("AdultCh.us", bl))

        m3u_locked = (
            "#EXTM3U\n"
            '#EXTINF:-1 tvg-id="Locked.jp",Locked\n'
            "#EXTVLCOPT:http-referrer=https://ref.example/\n"
            "https://locked.example.jp/live.m3u8\n"
            '#EXTINF:-1 tvg-id="Clean.jp",Clean\n'
            "https://clean.example.jp/live.m3u8\n"
        )
        self.assertEqual([e["id"] for e in bc.parse_m3u_entries(m3u_locked, bl)], ["Clean.jp"])

        world_meta = {
            "countries": [
                {"code": "JP", "name": "Japan"},
                {"code": "EE", "name": "Estonia"},
                {"code": "IR", "name": "Iran"},
            ],
            "regions": [{"code": "EAS", "name": "East Asia", "countries": ["JP"]}],
            "categories": [{"id": "news", "name": "News"}, {"id": "xxx", "name": "Adult"}],
            "languages": [{"code": "jpn", "name": "Japanese"}],
        }
        idx = bwi.build_world_index(iptv_sample, world_meta, bl)
        self.assertEqual([c["id"] for c in idx["countries"]], ["jp", "ee"])
        self.assertEqual(idx["countries"][1]["count"], 0)
        self.assertEqual([c["id"] for c in idx["categories"]], ["news"])
        self.assertEqual([r["id"] for r in idx["regions"]], ["eas"])
        self.assertEqual([l["id"] for l in idx["languages"]], ["jpn"])

    def test_preserve_geo_primary_keeps_domestic_finland_yle_primary_on_us_403_with_world_backup(self) -> None:
        fin_url = "https://yletv.akamaized.net/hls/live/622365/yletv1fin/index.m3u8"
        world_url = "https://yletvworld.akamaized.net/hls/live/622540/yletv1w/index.m3u8"
        packs_cfg = {
            "packs": [{
                "id": "nordic_fta",
                "name_en": "Nordic",
                "channels": [{
                    "id": "YleTV1.fi", "name_ckb": "Yle TV1", "name_kmr": "Yle TV1", "name_en": "Yle TV1",
                    "primary_hls": fin_url, "backup_hls": [world_url], "preserve_geo_primary": True,
                }],
            }]
        }

        def fake_us_runner_fetch(url: str, headers: dict[str, str], timeout: float, max_bytes: int) -> bc.HttpResponse:
            if "yletv1fin" in url:
                return bc.HttpResponse(403, {}, b"Geo-blocked outside Finland", url)
            hdrs = {"access-control-allow-origin": "*"}
            if url.endswith(".m3u8"):
                return bc.HttpResponse(200, hdrs, b"#EXTM3U\n#EXTINF:4,\nseg.ts\n", url)
            return bc.HttpResponse(206, hdrs, b"\x47\x40\x11", url)

        built = bc.build_starter_packs(
            packs_cfg, self.blocklist, {},
            lambda batch: bc._evaluate_all(batch, self.blocklist, skip_probe=False, timeout=2.0, max_workers=1, fetcher=fake_us_runner_fetch),
        )
        ch = built["packs"][0]["channels"][0]
        self.assertEqual(ch["hls_url"], fin_url, "Domestic Finland stream must remain primary even when US CI sees 403")
        self.assertEqual(ch["backup_hls"], [world_url], "World stream must remain backup_hls for viewers abroad")
        self.assertTrue(ch["native_ok"] and ch["browser_ok"])


if __name__ == "__main__":
    unittest.main()
