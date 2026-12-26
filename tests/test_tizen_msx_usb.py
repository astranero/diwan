"""Behavioral unit tests for Tizen 5.0+ .wgt bundling, MSX portal, and USB kit."""

from __future__ import annotations

import json
from pathlib import Path
import sys
import tempfile
import unittest
import zipfile

sys.dont_write_bytecode = True

PROJECT_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(PROJECT_ROOT / "scripts"))

import build_msx  # noqa: E402
import build_tizen  # noqa: E402
import prepare_usb_kit  # noqa: E402
import tizen_transform  # noqa: E402


class TestTizenTransformAndWgtBundle(unittest.TestCase):
    """Verify Tizen 5.0 transpilation, physical CSS fallbacks, and .wgt validation."""

    def test_transpiler_lowers_es2020_syntax_and_preserves_quoted_regex_literals(self) -> None:
        sample = (
            'import { x } from "./x.js";\n'
            'export const RE = /[()\'"]+/g;\n'
            'export function demo(a, arr) {\n'
            '  const v = a?.b?.c ?? "fallback";\n'
            '  const first = arr?.[0];\n'
            '  const hit = a?.run?.(60_000);\n'
            '  try { globalThis.foo?.bar(); } catch { return v; }\n'
            '  return first || hit;\n'
            '}\n'
        )
        out = tizen_transform.transpile_js_for_tizen(sample)
        self.assertNotIn("import ", out)
        self.assertNotIn("export ", out)
        self.assertNotIn("?.", out)
        self.assertNotIn("??", out)
        self.assertNotIn("globalThis", out)
        self.assertNotIn("60_000", out)
        self.assertIn("60000", out)
        self.assertIn("catch (_e) {", out)
        self.assertIn("__oc(", out)
        self.assertIn("__of(", out)
        self.assertIn("__nc(", out)

    def test_transpiler_handles_complex_nullish_templates_short_circuit_and_docker_script(self) -> None:
        tricky = (
            'const r1 = a ?? (b || c);\n'
            'const r2 = a ?? fn(1, 2);\n'
            'const r3 = a ?? { k: 1 };\n'
            'const r4 = a ?? [];\n'
            'const r5 = `hi ${a?.b ?? "none"}`;\n'
            'const r6 = foo(")")?.bar;\n'
            'const r7 = a?.b.c;\n'
            'const literal = "keep ?? and ?. inside strings";\n'
        )
        out = tizen_transform.transpile_js_for_tizen(tricky)
        self.assertEqual(tizen_transform.find_code_token(out, "?."), -1)
        self.assertEqual(tizen_transform.find_code_token(out, "??"), -1)
        self.assertIn("__nc(a, (b || c))", out)
        self.assertIn("__nc(a, fn(1, 2))", out)
        self.assertIn("__nc(a, { k: 1 })", out)
        self.assertIn("__nc(a, [])", out)
        self.assertIn('`hi ${__nc(__oc(a, "b"), "none")}`', out)
        self.assertIn('__oc(foo(")"), "bar")', out)
        self.assertIn('__oc(__oc(a, "b"), "c")', out)
        self.assertIn('"keep ?? and ?. inside strings"', out)
        self.assertIn("window.AbortController", tizen_transform.TIZEN_POLYFILLS)
        self.assertIn("Blob.prototype.text", tizen_transform.TIZEN_POLYFILLS)

        installer = (PROJECT_ROOT / "scripts/install_tizen_docker.sh").read_text(encoding="utf-8")
        self.assertIn('default.profiles.path=/certs/profiles.xml', installer)
        self.assertIn('-o /work -- /tmp/pkg', installer)

    def test_physical_css_fallbacks_added_before_logical_properties(self) -> None:
        css = ".box {\n  padding-inline: 1rem;\n  margin-inline: auto;\n  aspect-ratio: 16 / 9;\n}\n"
        out = tizen_transform.add_physical_css_fallbacks(css)
        self.assertIn("padding-left: 1rem;", out)
        self.assertIn("padding-right: 1rem;", out)
        self.assertIn("margin-left: auto;", out)
        self.assertIn("height: 56.25vw;", out)

    def test_validate_tizen_css_rejects_chromium63_regressions_and_accepts_web_styles(self) -> None:
        real_css = (PROJECT_ROOT / "web" / "styles.css").read_text(encoding="utf-8")
        build_tizen.validate_tizen_css(real_css)

        good_css = (
            ".row { display: grid; grid-gap: 0.5rem; }\n"
            ".drawer { width: 420px; max-width: 92vw; width: min(420px, 92vw); }\n"
            ".bar { padding: 0.7rem 1rem; padding-top: max(0.7rem, env(safe-area-inset-top)); }\n"
            "button:focus { outline: 3px solid #f5b818; }\n"
            "@supports selector(:focus-visible) {\n"
            "  button:focus:not(:focus-visible) { outline: none; }\n"
            "  button:focus-visible { outline: 3px solid #f5b818; }\n"
            "}\n"
            ".bar::-webkit-progress-value { background: #f5b818; }\n"
            ".bar::-moz-progress-bar { background: #f5b818; }\n"
        )
        build_tizen.validate_tizen_css(good_css)

        bad_cases = [
            ".bar { display: flex; gap: 0.5rem; }",
            ".bar { display: inline-flex; column-gap: 8px; }",
            ".override { gap: 0; }",
            "button:focus, button:focus-visible { outline: 2px solid gold; }",
            "button:focus-visible { outline: 2px solid gold; }",
            ".p::-webkit-progress-value, .p::-moz-progress-bar { background: gold; }",
            ".drawer { width: min(420px, 92vw); }",
            ".bar { padding-top: max(0.7rem, env(safe-area-inset-top)); }",
        ]
        for snippet in bad_cases:
            with self.subTest(snippet=snippet):
                with self.assertRaises(ValueError):
                    build_tizen.validate_tizen_css(snippet)

    def test_build_and_verify_tizen_wgt_end_to_end(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            fake_hls = root / "hls.min.js"
            fake_hls.write_text("window.Hls = function Hls() {};\n", encoding="utf-8")
            out_wgt = root / "kurdish-tv.wgt"

            build_tizen.build_tizen_widget(
                PROJECT_ROOT,
                out_wgt,
                work_dir=root / "work",
                hls_js_override=fake_hls,
                remote_origin="https://example.pages.dev",
                sync_token="demo-token",
            )
            summary = build_tizen.verify_tizen_widget(out_wgt)
            self.assertGreaterEqual(summary["core_channels"], 30)
            self.assertGreaterEqual(summary["starter_pack_channels"], 40)
            with zipfile.ZipFile(out_wgt, "r") as zf:
                inline_js = zf.read("inline-data.js").decode("utf-8")
                self.assertIn('"remoteOrigin": "https://example.pages.dev"', inline_js)
                self.assertIn('"remoteSyncToken": "demo-token"', inline_js)

    def test_check_forbidden_js_rejects_chromium63_runtime_apis(self) -> None:
        bad_snippets = [
            "var x = Object.fromEntries([['a', 1]]);",
            "var y = arr.flat(1);",
            "var z = s.replaceAll('a', 'b');",
            "Promise.allSettled([p]);",
            "var c = structuredClone(obj);",
        ]
        for snippet in bad_snippets:
            with self.subTest(snippet=snippet):
                with self.assertRaises(ValueError):
                    build_tizen._check_forbidden_js("bundle.js", f"/* END_TIZEN_POLYFILLS */\n{snippet}")


class TestMsxMultiTabGenerator(unittest.TestCase):
    """Verify multi-tab Media Station X JSON structure and zero-dead-entry guarantee."""

    def test_build_msx_documents_emits_valid_tabs_and_drops_dead_entries(self) -> None:
        catalog = {
            "channels": [
                {
                    "id": "RudawTV.iq",
                    "name_ckb": "ڕووداو",
                    "name_kmr": "Rûdaw TV",
                    "category": "news",
                    "dialect": "multi",
                    "logo": "https://cdn.example.org/rudaw.png",
                    "hls_url": "https://live.rudaw.net/hls/rudaw-tv/master.m3u8",
                    "native_ok": True,
                    "browser_ok": True,
                },
                {
                    "id": "DeadStream.iq",
                    "name_ckb": "مردوو",
                    "name_kmr": "Dead Stream",
                    "hls_url": "https://dead.example.org/index.m3u8",
                    "native_ok": False,
                    "browser_ok": False,
                },
            ]
        }
        packs = {
            "packs": [
                {
                    "id": "arabic_mbc_iraq",
                    "channels": [
                        {
                            "id": "MBC1.ae",
                            "name_ckb": "ئێم بی سی ١",
                            "name_kmr": "MBC 1",
                            "category": "arabic",
                            "dialect": "multi",
                            "hls_url": "https://shd-gcp-live.edgenextcdn.net/live/bitmovin-mbc-1/index.m3u8",
                            "native_ok": True,
                            "browser_ok": True,
                        }
                    ],
                },
                {
                    "id": "kurdistan_regional",
                    "channels": [
                        {
                            "id": "IshtarTV.iq",
                            "name_ckb": "عەشتار تیڤی",
                            "name_kmr": "Ishtar TV",
                            "category": "culture",
                            "dialect": "multi",
                            "hls_url": "https://stream.ishtartv.com/live/iShtarHD/playlist.m3u8",
                            "native_ok": True,
                            "browser_ok": True,
                        }
                    ],
                },
            ]
        }
        docs = build_msx.build_msx_documents(catalog, packs)
        expected_files = {"start.json", "menu.json", "top.json", "kurdish.json", "arabic.json", "turkish.json", "world.json", "extras.json"}
        self.assertEqual(set(docs.keys()), expected_files)
        self.assertIn("menu.json", docs["start.json"]["parameter"])
        self.assertEqual(len(docs["menu.json"]["menu"]), 6)
        self.assertEqual(len(docs["top.json"]["items"]), 2)
        self.assertEqual(len(docs["kurdish.json"]["items"]), 1)
        self.assertEqual(docs["kurdish.json"]["items"][0]["action"], "video:https://live.rudaw.net/hls/rudaw-tv/master.m3u8")
        self.assertEqual(len(docs["arabic.json"]["items"]), 1)
        self.assertEqual(len(docs["extras.json"]["items"]), 1)

    def test_build_msx_documents_includes_regional_tabs_when_packs_present(self) -> None:
        catalog = {"channels": []}
        sample_ch = lambda cid, url: {
            "id": cid, "name_kmr": cid, "name_ckb": cid, "category": "news",
            "dialect": "multi", "hls_url": url, "native_ok": True, "browser_ok": True,
        }
        packs = {
            "packs": [
                {"id": "iran_persian_fta", "channels": [sample_ch("IranInternational.uk", "https://example.org/iranintl.m3u8")]},
                {"id": "nordic_fta", "channels": [sample_ch("YleTV1.fi", "https://yletvworld.akamaized.net/hls/live/622540/yletv1w/index.m3u8")]},
                {"id": "eu_fta", "channels": [sample_ch("ZDF.de", "https://example.org/zdf.m3u8")]},
                {"id": "usa_fta", "channels": [sample_ch("ABCNewsLive1.us", "https://example.org/abc.m3u8")]},
                {"id": "uk_british_fta", "channels": [sample_ch("BBCNews.uk", "https://example.org/bbc.m3u8")]},
                {"id": "canada_fta", "channels": [sample_ch("CBCNewsNetwork.ca", "https://example.org/cbc.m3u8")]},
                {"id": "oceania_fta", "channels": [sample_ch("ABCTV.au", "https://example.org/abcau.m3u8")]},
            ]
        }
        docs = build_msx.build_msx_documents(catalog, packs)
        for tab in ("iran.json", "nordic.json", "eu.json", "usa.json", "british.json", "canada.json", "oceania.json"):
            self.assertIn(tab, docs)
            self.assertEqual(len(docs[tab]["items"]), 1)
        self.assertIn("world-regions.json", docs)
        hub_actions = [it["action"] for it in docs["world-regions.json"]["pages"][0]["items"]]
        self.assertIn("content:https://{SERVER}/msx/canada.json", hub_actions)
        self.assertIn("content:https://{SERVER}/msx/oceania.json", hub_actions)
        self.assertEqual(len(docs["menu.json"]["menu"]), 12)

    def test_tizen_module_manifest_matches_service_worker_shell_assets(self) -> None:
        sw_text = (PROJECT_ROOT / "web" / "sw.js").read_text(encoding="utf-8")
        for mod in build_tizen.ORDERED_WEB_MODULES:
            self.assertIn(f'"./{mod}"', sw_text, f"Module {mod} missing from web/sw.js SHELL_ASSETS")


class TestNonDestructiveUsbParentsKit(unittest.TestCase):
    """Verify USB kit creates KurdishTV-Parents-Kit/ without touching sibling backups."""

    def test_prepare_usb_kit_preserves_existing_backups_and_writes_all_files(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            fake_usb = root / "MY_USB"
            fake_usb.mkdir()
            existing_file = fake_usb / "important_thesis_backup.pdf"
            existing_file.write_bytes(b"%PDF-1.7 personal backup content")
            existing_dir = fake_usb / "Personal"
            existing_dir.mkdir()
            nested_file = existing_dir / "notes.txt"
            nested_file.write_text("do not touch", encoding="utf-8")

            fake_hls = root / "hls.min.js"
            fake_hls.write_text("window.Hls = function Hls() {};\n", encoding="utf-8")
            prebuilt_wgt = root / "pre.wgt"
            build_tizen.build_tizen_widget(
                PROJECT_ROOT,
                prebuilt_wgt,
                work_dir=root / "work",
                hls_js_override=fake_hls,
            )

            kit_dir = prepare_usb_kit.prepare_usb_kit(PROJECT_ROOT, fake_usb, wgt_path=prebuilt_wgt)
            self.assertEqual(kit_dir, (fake_usb / "KurdishTV-Parents-Kit").resolve())
            expected_kit = {
                "kurdish-tv.wgt",
                "install_tizen_docker.sh",
                "kurdish.m3u",
                "kurdish-plus-free-packs.m3u",
                "epg.xml",
                "PARENTS_TV_SETUP.txt",
            }
            self.assertEqual({p.name for p in kit_dir.iterdir()}, expected_kit)
            self.assertEqual(existing_file.read_bytes(), b"%PDF-1.7 personal backup content")
            self.assertEqual(nested_file.read_text(encoding="utf-8"), "do not touch")
            guide = (kit_dir / "PARENTS_TV_SETUP.txt").read_text(encoding="utf-8")
            self.assertIn("Media Station X", guide)
            self.assertIn("12345", guide)

    def test_prepare_usb_kit_rejects_root_or_missing_mount(self) -> None:
        with self.assertRaises(ValueError):
            prepare_usb_kit.prepare_usb_kit(PROJECT_ROOT, Path("/"))
        with self.assertRaises(FileNotFoundError):
            prepare_usb_kit.prepare_usb_kit(PROJECT_ROOT, Path("/tmp/nonexistent-kurdish-usb-mount-xyz"))


if __name__ == "__main__":
    unittest.main()
