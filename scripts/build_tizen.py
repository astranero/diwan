#!/usr/bin/env python3
"""Build and verify a Samsung Tizen 5.0+ standalone .wgt package.

Pure Python stdlib bundler that:
- Copies web assets, fonts, icons, tizen/config.xml, and tizen/tv-adapter.js.
- Vendors hls.min.js with SHA-384 SRI verification (cached outside Google Drive).
- Inlines verified live catalog.json, starter-packs.json, and epg.xml for file://.
- Bundles ES modules into a single Tizen 5.0 (Chromium 63)-safe script.
- Adds physical CSS fallbacks before logical CSS properties.
- Packages an unsigned .wgt into /tmp/kurdish-tv-tizen-build/ (never Google Drive).
"""

from __future__ import annotations

import argparse
import base64
import hashlib
import json
from pathlib import Path
import re
import shutil
import subprocess
import sys
from typing import Any
import xml.etree.ElementTree as ET
import zipfile

sys.dont_write_bytecode = True

SCRIPT_DIR = Path(__file__).resolve().parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

from http_transport import USER_AGENT, http_fetch  # noqa: E402
from tizen_transform import add_physical_css_fallbacks, bundle_modules_for_tizen, find_code_token  # noqa: E402

HLS_JS_URL = "https://cdn.jsdelivr.net/npm/hls.js@1.5.18/dist/hls.min.js"
HLS_JS_SHA384 = "R2JqybiEexSXz60H6Zz28MdsqWWnMQlP+NDb7nIhDHWxx6sM7Otw7OWCq9EBCPsz"
DEFAULT_WORK_DIR = Path("/tmp/kurdish-tv-tizen-build")
DEFAULT_OUT_WGT = DEFAULT_WORK_DIR / "kurdish-tv.wgt"
ORDERED_WEB_MODULES = (
    "regions.js",
    "normalize.js",
    "icons.js",
    "i18n.js",
    "error-log.js",
    "epg.js",
    "user-prefs.js",
    "modal-a11y.js",
    "player-recovery.js",
    "player.js",
    "channel-grid.js",
    "channel-wall.js",
    "multiview.js",
    "discovery-bar.js",
    "filter-panel.js",
    "epg-guide.js",
    "ambient-glow.js",
    "cinema-controls.js",
    "cinema-stage.js",
    "settings-view.js",
    "cinema-hud.js",
    "quick-tune.js",
    "stream-probe.js",
    "world-directory.js",
    "custom-channels.js",
    "tv-remote.js",
    "app.js",
)
FORBIDDEN_TIZEN_JS_PATTERNS = (
    ("optional-catch", re.compile(r"\bcatch\s*\{")),
    ("globalThis", re.compile(r"\bglobalThis\b")),
    ("numeric-separator", re.compile(r"\b\d+_\d+\b")),
)
FORBIDDEN_TIZEN_CODE_TOKENS = (
    ("optional-chaining", "?."),
    ("nullish-coalescing", "??"),
)
FORBIDDEN_TIZEN_RUNTIME_PATTERNS = (
    ("Object.fromEntries", re.compile(r"\bObject\.fromEntries\s*\(")),
    ("Array.prototype.flat", re.compile(r"\.(?:flat|flatMap)\s*\(")),
    ("String.prototype.replaceAll", re.compile(r"\.replaceAll\s*\(")),
    ("Promise.allSettled", re.compile(r"\bPromise\.allSettled\s*\(")),
    ("structuredClone", re.compile(r"\bstructuredClone\s*\(")),
)
CSS_COMMENT_RE = re.compile(r"/\*[\s\S]*?\*/")
CSS_FLEX_RE = re.compile(r"\bdisplay\s*:\s*(?:inline-)?flex\b", re.IGNORECASE)
CSS_GRID_RE = re.compile(r"\bdisplay\s*:\s*(?:inline-)?grid\b", re.IGNORECASE)
CSS_UNPREFIXED_GAP_RE = re.compile(r"(?<![a-zA-Z-])(?:row-|column-)?gap\s*:", re.IGNORECASE)
CSS_GRID_GAP_RE = re.compile(r"\bgrid-(?:row-|column-)?gap\s*:", re.IGNORECASE)
CSS_SUPPORTS_FV_RE = re.compile(r"@supports\b[^{]*selector\(\s*:focus-visible\s*\)", re.IGNORECASE)
CSS_MATH_FN_RE = re.compile(r"(?<![a-zA-Z-])(?:min|max|clamp)\s*\(", re.IGNORECASE)
CSS_SHORTHAND_FALLBACKS = {
    "padding-top": ("padding", "padding-block"),
    "padding-bottom": ("padding", "padding-block"),
    "padding-left": ("padding", "padding-inline"),
    "padding-right": ("padding", "padding-inline"),
    "margin-top": ("margin", "margin-block"),
    "margin-bottom": ("margin", "margin-block"),
    "margin-left": ("margin", "margin-inline"),
    "margin-right": ("margin", "margin-inline"),
}


def _ensure_hls_js(
    cache_path: Path,
    override_path: Path | None = None,
    vendor_path: Path | None = None,
) -> bytes:
    """Return verified hls.min.js bytes from override, self-hosted web/vendor, /tmp cache, or CDN."""
    if override_path is not None:
        return override_path.read_bytes()
    for candidate in (vendor_path, cache_path):
        if candidate is not None and candidate.exists():
            cached = candidate.read_bytes()
            digest = base64.b64encode(hashlib.sha384(cached).digest()).decode("ascii")
            if digest == HLS_JS_SHA384:
                return cached
    resp = http_fetch(HLS_JS_URL, {"User-Agent": USER_AGENT}, 15.0, 2 * 1024 * 1024)
    if resp.status != 200:
        raise RuntimeError(f"Failed to download hls.min.js: HTTP {resp.status}")
    digest = base64.b64encode(hashlib.sha384(resp.body).digest()).decode("ascii")
    if digest != HLS_JS_SHA384:
        raise ValueError(f"hls.min.js SHA-384 mismatch: got {digest}")
    cache_path.parent.mkdir(parents=True, exist_ok=True)
    cache_path.write_bytes(resp.body)
    return resp.body


def _build_inline_data_js(
    data_dir: Path,
    *,
    remote_origin: str = "",
    sync_token: str = "",
) -> str:
    """Inline verified catalog, starter packs, EPG, and optional remote auto-sync origin."""
    catalog = json.loads((data_dir / "catalog.json").read_text(encoding="utf-8"))
    packs_path = data_dir / "starter-packs.json"
    starter_packs = json.loads(packs_path.read_text(encoding="utf-8")) if packs_path.exists() else {"packs": []}
    epg_path = data_dir / "epg.xml"
    epg_xml = epg_path.read_text(encoding="utf-8") if epg_path.exists() else ""
    payload: dict[str, Any] = {"catalog": catalog, "starterPacks": starter_packs, "epgXml": epg_xml}
    origin = remote_origin.strip().rstrip("/")
    if origin:
        if not origin.startswith("https://"):
            raise ValueError(f"--remote-origin must be an https:// origin: {origin}")
        payload["remoteOrigin"] = origin
        if sync_token.strip():
            payload["remoteSyncToken"] = sync_token.strip()
    encoded = json.dumps(payload, ensure_ascii=False).replace("</", "<\\/")
    return f"window.__KTV_INLINE_DATA__ = {encoded};\n"


def _rewrite_tizen_index_html(html_text: str) -> str:
    """Rewrite web/index.html for offline Tizen file:// execution and avplay object."""
    out = re.sub(r"<link[^>]*rel=\"manifest\"[^>]*>\s*", "", html_text)
    out = re.sub(r"<script[^>]*cdn\.jsdelivr\.net[^>]*></script>\s*", "", out, flags=re.DOTALL)
    out = re.sub(r"<script[^>]*vendor/hls\.min\.js[^>]*></script>\s*", "", out, flags=re.DOTALL)
    out = re.sub(r"<script[^>]*gstatic\.com[^>]*></script>\s*", "", out, flags=re.DOTALL)
    out = re.sub(r"<script[^>]*type=\"module\"[^>]*app\.js[^>]*></script>", "", out)
    av_tag = (
        '<object id="av-player" type="application/avplayer" '
        'style="display:none;position:fixed;top:0;left:0;width:0;height:0;z-index:5;"></object>\n'
    )
    out = out.replace("<body>", f"<body>\n  {av_tag}", 1)
    tizen_scripts = (
        '  <script src="$WEBAPIS/webapis/webapis.js"></script>\n'
        '  <script src="./vendor/hls.min.js" defer></script>\n'
        '  <script src="./inline-data.js" defer></script>\n'
        '  <script src="./tv-adapter.js" defer></script>\n'
        '  <script src="./app.bundle.js" defer></script>\n'
        "</body>"
    )
    return out.replace("</body>", tizen_scripts, 1)


def _copy_static_web_assets(web_dir: Path, stage_dir: Path) -> None:
    """Copy fonts and icons needed by the offline Tizen widget."""
    for rel in ("assets/fonts", "icons"):
        src = web_dir / rel
        if src.exists():
            shutil.copytree(src, stage_dir / rel, dirs_exist_ok=True)
    icon_512 = web_dir / "icons" / "icon-512.png"
    if not icon_512.exists():
        raise FileNotFoundError(f"Missing 512x512 icon: {icon_512}")
    shutil.copy2(icon_512, stage_dir / "icon.png")


def build_tizen_widget(
    project_root: Path,
    out_wgt: Path,
    *,
    work_dir: Path = DEFAULT_WORK_DIR,
    hls_js_override: Path | None = None,
    remote_origin: str = "",
    sync_token: str = "",
) -> Path:
    """Assemble and zip the Samsung Tizen 5.0+ .wgt package."""
    web_dir = project_root / "web"
    tizen_dir = project_root / "tizen"
    data_dir = project_root / "dist"
    stage_dir = work_dir / "stage"
    if stage_dir.exists():
        shutil.rmtree(stage_dir)
    stage_dir.mkdir(parents=True, exist_ok=True)

    shutil.copy2(tizen_dir / "config.xml", stage_dir / "config.xml")
    shutil.copy2(tizen_dir / "tv-adapter.js", stage_dir / "tv-adapter.js")
    _copy_static_web_assets(web_dir, stage_dir)

    hls_bytes = _ensure_hls_js(
        work_dir / "vendor" / "hls.min.js",
        hls_js_override,
        vendor_path=web_dir / "vendor" / "hls.min.js",
    )
    (stage_dir / "vendor").mkdir(parents=True, exist_ok=True)
    (stage_dir / "vendor" / "hls.min.js").write_bytes(hls_bytes)

    module_sources = [(name, (web_dir / name).read_text(encoding="utf-8")) for name in ORDERED_WEB_MODULES]
    (stage_dir / "app.bundle.js").write_text(bundle_modules_for_tizen(module_sources), encoding="utf-8")
    (stage_dir / "inline-data.js").write_text(
        _build_inline_data_js(data_dir, remote_origin=remote_origin, sync_token=sync_token),
        encoding="utf-8",
    )

    css_text = (web_dir / "styles.css").read_text(encoding="utf-8")
    (stage_dir / "styles.css").write_text(add_physical_css_fallbacks(css_text), encoding="utf-8")

    html_text = (web_dir / "index.html").read_text(encoding="utf-8")
    (stage_dir / "index.html").write_text(_rewrite_tizen_index_html(html_text), encoding="utf-8")

    out_wgt.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(out_wgt, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for file_path in sorted(stage_dir.rglob("*")):
            if file_path.is_file():
                zf.write(file_path, file_path.relative_to(stage_dir).as_posix())
    return out_wgt


def _verify_config_xml(xml_text: str) -> None:
    """Validate Samsung Tizen config.xml structure and required privileges."""
    root = ET.fromstring(xml_text)
    tizen_ns = "{http://tizen.org/ns/widgets}"
    app = root.find(f"{tizen_ns}application")
    profile = root.find(f"{tizen_ns}profile")
    if app is None or app.attrib.get("required_version") != "5.0":
        raise ValueError("config.xml missing required_version='5.0'")
    if profile is None or profile.attrib.get("name") != "tv-samsung":
        raise ValueError("config.xml missing tv-samsung profile")
    privileges = {el.attrib.get("name") for el in root.findall(f"{tizen_ns}privilege")}
    required = {
        "http://tizen.org/privilege/internet",
        "http://tizen.org/privilege/tv.inputdevice",
        "http://tizen.org/privilege/application.launch",
    }
    missing = required - privileges
    if missing:
        raise ValueError(f"config.xml missing privileges: {sorted(missing)}")


def _check_forbidden_js(label: str, js_code: str) -> None:
    """Assert js_code contains no Tizen 5.0-incompatible syntax, tokens, or ES2019+ runtime APIs."""
    for name, pat in FORBIDDEN_TIZEN_JS_PATTERNS:
        if pat.search(js_code):
            raise ValueError(f"{label} contains Tizen 5.0 incompatible syntax: {name}")
    for name, token in FORBIDDEN_TIZEN_CODE_TOKENS:
        if find_code_token(js_code, token) != -1:
            raise ValueError(f"{label} contains Tizen 5.0 incompatible token: {name}")
    marker = "/* END_TIZEN_POLYFILLS */"
    body = js_code.split(marker, 1)[1] if marker in js_code else js_code
    for name, pat in FORBIDDEN_TIZEN_RUNTIME_PATTERNS:
        if pat.search(body):
            raise ValueError(f"{label} calls Tizen 5.0 (Chromium 63) unsupported runtime API: {name}")


def _check_node_parse(node_bin: str, label: str, js_code: str) -> None:
    """Validate JS parseability via Node vm.Script."""
    proc = subprocess.run(
        [node_bin, "-e", "const vm=require('vm');let s='';process.stdin.on('data',d=>s+=d);process.stdin.on('end',()=>new vm.Script(s));"],
        input=js_code.encode("utf-8"),
        capture_output=True,
        check=False,
    )
    if proc.returncode != 0:
        raise ValueError(f"JS parse failure in {label}: {proc.stderr.decode('utf-8', 'replace')}")


def _verify_js_syntax_and_compat(bundle_js: str, adapter_js: str) -> None:
    """Verify ES5/Tizen 5.0 syntax compatibility and Node vm.Script parse validity."""
    pairs = (("app.bundle.js", bundle_js), ("tv-adapter.js", adapter_js))
    for label, js_code in pairs:
        _check_forbidden_js(label, js_code)
    for polyfill in ("Element.prototype.replaceChildren", "window.AbortController", "Blob.prototype.text"):
        if polyfill not in bundle_js:
            raise ValueError(f"app.bundle.js missing Tizen 5.0 polyfill: {polyfill}")
    node_bin = shutil.which("node")
    if node_bin:
        for label, js_code in pairs:
            _check_node_parse(node_bin, label, js_code)


def _verify_inline_data(inline_js: str) -> dict[str, int]:
    """Verify inlined catalog has live streams and strictly zero dead/blocklisted entries."""
    prefix = "window.__KTV_INLINE_DATA__ = "
    if not inline_js.startswith(prefix):
        raise ValueError("inline-data.js missing window.__KTV_INLINE_DATA__ assignment")
    raw_json = inline_js[len(prefix):].rstrip(";\n ").replace("<\\/", "</")
    payload: dict[str, Any] = json.loads(raw_json)
    channels = payload.get("catalog", {}).get("channels", [])
    if not channels:
        raise ValueError("inline-data.js contains zero core channels")
    for ch in channels:
        if ch.get("id") in ("MedMuzik.tr", "AfarinBaxcha.iq"):
            raise ValueError(f"Blocked channel leaked into .wgt: {ch['id']}")
        if not ch.get("native_ok") and not (ch.get("youtube") or {}).get("live_now"):
            raise ValueError(f"Dead channel leaked into .wgt: {ch.get('id')}")
    packs = payload.get("starterPacks", {}).get("packs", [])
    pack_total = sum(len(p.get("channels", [])) for p in packs)
    return {"core_channels": len(channels), "starter_pack_channels": pack_total}


def _consume_css_block(
    cleaned: str,
    idx: int,
    prelude: str,
    at_stack: list[bool],
    rules: list[tuple[str, str, bool]],
) -> int:
    """Handle '{' at idx; update at_stack or append a leaf style rule, returning next cursor."""
    if prelude.startswith("@"):
        at_stack.append(bool(CSS_SUPPORTS_FV_RE.search(prelude)))
        return idx + 1
    end = cleaned.find("}", idx + 1)
    if end == -1:
        return len(cleaned)
    rules.append((prelude, cleaned[idx + 1:end], any(at_stack)))
    return end + 1


def _iter_css_style_rules(css_text: str) -> list[tuple[str, str, bool]]:
    """Yield (selector_list, declarations, inside_focus_visible_supports) for CSS rules."""
    cleaned = CSS_COMMENT_RE.sub("", css_text)
    rules: list[tuple[str, str, bool]] = []
    at_stack: list[bool] = []
    idx = 0
    buf_start = 0
    n = len(cleaned)
    while idx < n:
        ch = cleaned[idx]
        if ch == "{":
            idx = _consume_css_block(cleaned, idx, cleaned[buf_start:idx].strip(), at_stack, rules)
            buf_start = idx
            continue
        if ch == "}":
            at_stack.pop() if at_stack else None
            buf_start = idx + 1
        elif ch == ";" and not at_stack:
            buf_start = idx + 1
        idx += 1
    return rules


def _check_tizen_css_selector(selector_list: str, in_fv_supports: bool) -> None:
    """Reject combined :focus/:focus-visible or combined vendor progress pseudo-elements."""
    if ":focus-visible" in selector_list:
        parts = [part.strip() for part in selector_list.split(",") if part.strip()]
        if any(":focus-visible" not in part for part in parts):
            raise ValueError(f"Chromium 63 drops combined :focus-visible selector list: {selector_list}")
        if not in_fv_supports:
            raise ValueError(f"Chromium 63 requires :focus-visible inside @supports selector(:focus-visible): {selector_list}")
    if "::-webkit-progress-" in selector_list and "::-moz-progress-" in selector_list:
        raise ValueError(f"Combined vendor progress pseudo-elements invalidate CSS rule: {selector_list}")


def _check_tizen_css_declarations(selector_list: str, declarations: str) -> None:
    """Reject flexbox gap and unprefixed gap rules unsupported by Chromium 63."""
    if not CSS_UNPREFIXED_GAP_RE.search(declarations):
        return
    if CSS_FLEX_RE.search(declarations):
        raise ValueError(f"Flex container uses Chromium-63-unsupported gap property: {selector_list}")
    if not (CSS_GRID_RE.search(declarations) and CSS_GRID_GAP_RE.search(declarations)):
        raise ValueError(f"CSS rule uses unprefixed gap without grid-gap fallback: {selector_list}")


def _check_tizen_css_math_fallbacks(selector_list: str, declarations: str) -> None:
    """Reject CSS min()/max()/clamp() values lacking an earlier Chromium-63 fallback."""
    seen_fallbacks: set[str] = set()
    for raw_decl in declarations.split(";"):
        if ":" not in raw_decl:
            continue
        prop, val = raw_decl.split(":", 1)
        prop_name = prop.strip().lower()
        if not CSS_MATH_FN_RE.search(val):
            seen_fallbacks.add(prop_name)
            continue
        allowed = (prop_name,) + CSS_SHORTHAND_FALLBACKS.get(prop_name, ())
        if not any(name in seen_fallbacks for name in allowed):
            raise ValueError(
                f"CSS rule uses Chromium-63-unsupported min()/max()/clamp() on '{prop_name}' without fallback: {selector_list}"
            )


def validate_tizen_css(css_text: str) -> None:
    """Validate CSS compatibility with Samsung Tizen 5.0 (Chromium 63)."""
    for selector_list, declarations, in_fv_supports in _iter_css_style_rules(css_text):
        _check_tizen_css_selector(selector_list, in_fv_supports)
        _check_tizen_css_declarations(selector_list, declarations)
        _check_tizen_css_math_fallbacks(selector_list, declarations)


def verify_tizen_widget(wgt_path: Path) -> dict[str, int]:
    """Run comprehensive verification on a built .wgt archive."""
    with zipfile.ZipFile(wgt_path, "r") as zf:
        names = set(zf.namelist())
        required_files = {
            "config.xml", "index.html", "styles.css", "icon.png",
            "tv-adapter.js", "app.bundle.js", "inline-data.js", "vendor/hls.min.js",
        }
        missing = required_files - names
        if missing:
            raise ValueError(f".wgt missing required files: {sorted(missing)}")

        _verify_config_xml(zf.read("config.xml").decode("utf-8"))
        index_html = zf.read("index.html").decode("utf-8")
        if 'type="module"' in index_html or 'type="application/avplayer"' not in index_html:
            raise ValueError("index.html invalid for Tizen file:// execution")
        css_text = zf.read("styles.css").decode("utf-8")
        if "height: 56.25vw" not in css_text or "padding-left:" not in css_text:
            raise ValueError("styles.css missing physical CSS fallbacks for Tizen 5.0")
        validate_tizen_css(css_text)
        _verify_js_syntax_and_compat(
            zf.read("app.bundle.js").decode("utf-8"),
            zf.read("tv-adapter.js").decode("utf-8"),
        )
        return _verify_inline_data(zf.read("inline-data.js").decode("utf-8"))


def parse_tizen_args(argv: list[str] | None = None) -> argparse.Namespace:
    """Parse CLI arguments for build_tizen.py."""
    parser = argparse.ArgumentParser(description="Build Samsung Tizen 5.0+ .wgt package.")
    parser.add_argument("--project-root", type=Path, default=Path(__file__).resolve().parent.parent)
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT_WGT)
    parser.add_argument("--work-dir", type=Path, default=DEFAULT_WORK_DIR)
    parser.add_argument("--hls-js", type=Path, default=None, help="Optional local hls.min.js path")
    parser.add_argument("--remote-origin", type=str, default="", help="Optional HTTPS origin for automatic TV dataset sync (e.g. https://example.pages.dev)")
    parser.add_argument("--sync-token", type=str, default="", help="Optional TV_SYNC_TOKEN for --remote-origin")
    parser.add_argument("--verify", action="store_true", help="Verify built .wgt structure, JS, CSS, and data")
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    """CLI entrypoint."""
    args = parse_tizen_args(argv)
    wgt_path = build_tizen_widget(
        args.project_root.resolve(),
        args.out,
        work_dir=args.work_dir,
        hls_js_override=args.hls_js,
        remote_origin=args.remote_origin,
        sync_token=args.sync_token,
    )
    if args.verify:
        summary = verify_tizen_widget(wgt_path)
        print(
            f"Built & verified Tizen .wgt: {wgt_path} "
            f"(size={wgt_path.stat().st_size} bytes, core={summary['core_channels']}, "
            f"packs={summary['starter_pack_channels']})"
        )
    else:
        print(f"Built Tizen .wgt: {wgt_path} ({wgt_path.stat().st_size} bytes)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
