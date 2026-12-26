#!/usr/bin/env python3
"""Generate multi-tab Media Station X (MSX) portal JSON files for Smart TVs.

Pure Python stdlib builder emitting:
- start.json (MSX bootstrap pointing to menu.json)
- menu.json (multi-tab sidebar navigation)
- kurdish.json (verified live Kurdish HLS channels)
- arabic.json (Official MBC, Iraqi & Arabic FTA pack)
- turkish.json (Turkish FTA pack)
- world.json (World News, Kids & Docs pack)
- extras.json (Kurdistan Regional Syriac/Assyrian pack + any custom extras)

Strictly includes only live verified HTTPS HLS streams (zero dead entries).
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path
import sys
from typing import Any

sys.dont_write_bytecode = True

MSX_TEMPLATE = {
    "type": "separate",
    "layout": "0,0,3,3",
    "color": "msx-glass",
    "imageFiller": "default",
    "icon": "msx-white-soft:live-tv",
}

TOP_FAMILY_IDS = (
    "RudawTV.iq",
    "Kurdistan24.iq",
    "KurdistanTV.iq",
    "Kurdsat.iq",
    "Channel8.iq",
    "AlJazeeraArabic.qa",
    "AlArabiya.ae",
    "AlHadath.sa",
    "SkyNewsArabia.ae",
    "AVAMedia.iq",
    "MBC1.ae",
    "MBCDrama.ae",
)

MENU_TABS = (
    ("top.json", "favorite", "Top & Family · سەرەکی"),
    ("kurdish.json", "live-tv", "Kurdish · کوردی"),
    ("arabic.json", "public", "Arabic & MBC · عەرەبی"),
    ("iran.json", "tv", "Iranian / Persian · ئێرانی"),
    ("turkish.json", "tv", "Turkish · تورکی"),
    ("nordic.json", "ac-unit", "Nordic · نۆردیک"),
    ("eu.json", "public", "Europe / EU · ئەورووپا"),
    ("usa.json", "tv", "USA · ئەمریکا"),
    ("british.json", "live-tv", "British / UK · بەریتانیا"),
    ("world-regions.json", "explore", "World Regions · هەرێمەکان"),
    ("world.json", "language", "World & Kids · جیهانی"),
    ("extras.json", "star", "Regional & Extras · ناوچەیی"),
)

WORLD_REGION_TABS = (
    ("canada.json", "canada_fta", "Canada · کەنەدا", "public"),
    ("latam.json", "latam_fta", "Latin America · ئەمریکای لاتین", "public"),
    ("eastern-eu.json", "eastern_eu_fta", "Eastern Europe · ئەورووپای ڕۆژهەڵات", "public"),
    ("east-asia.json", "east_asia_fta", "East Asia · ڕۆژهەڵاتی ئاسیا", "public"),
    ("south-asia.json", "south_asia_fta", "South Asia · باشووری ئاسیا", "public"),
    ("southeast-asia.json", "southeast_asia_fta", "SE Asia · باشووری ڕۆژهەڵاتی ئاسیا", "public"),
    ("africa.json", "africa_fta", "Africa · ئەفریقا", "public"),
    ("oceania.json", "oceania_fta", "Oceania · ئۆقیانووسیا", "public"),
)


def _is_msx_playable(channel: dict[str, Any]) -> bool:
    """Return True only for live verified HTTPS HLS channels."""
    url = str(channel.get("hls_url") or "")
    return bool(channel.get("native_ok") and channel.get("browser_ok") and url.startswith("https://"))


def _build_msx_item(channel: dict[str, Any]) -> dict[str, Any]:
    """Convert one verified catalog channel into a Media Station X tile."""
    kmr = str(channel.get("name_kmr") or channel.get("name_en") or channel["id"])
    ckb = str(channel.get("name_ckb") or "")
    title = f"{kmr} · {ckb}" if ckb and ckb != kmr else kmr
    category = str(channel.get("category") or "general").upper()
    dialect = str(channel.get("dialect") or "multi").upper()
    item: dict[str, Any] = {
        "title": title,
        "playerLabel": kmr,
        "label": f"{category} · {dialect}",
        "action": f"video:{channel['hls_url']}",
    }
    logo = str(channel.get("logo") or "")
    if logo.startswith("https://"):
        item["image"] = logo
    return item


def _build_content_page(headline: str, channels: list[dict[str, Any]]) -> dict[str, Any]:
    """Build an MSX type='pages' content grid for a tab."""
    live_items = [_build_msx_item(ch) for ch in channels if _is_msx_playable(ch)]
    return {
        "type": "pages",
        "headline": headline,
        "template": dict(MSX_TEMPLATE),
        "items": live_items,
    }


def _pack_channels_by_id(starter_packs: dict[str, Any] | None) -> dict[str, list[dict[str, Any]]]:
    """Index starter pack channel arrays by pack ID."""
    mapping: dict[str, list[dict[str, Any]]] = {}
    for pack in (starter_packs or {}).get("packs", []):
        mapping[str(pack.get("id") or "")] = list(pack.get("channels") or [])
    return mapping


def _select_top_family_channels(
    kurdish_channels: list[dict[str, Any]],
    arabic_channels: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    """Select curated top Kurdish + Arabic household channels for the MSX home tab."""
    playable = [ch for ch in (*kurdish_channels, *arabic_channels) if ch.get("id") and _is_msx_playable(ch)]
    by_id = {str(ch["id"]): ch for ch in reversed(playable)}
    selected = [by_id[cid] for cid in TOP_FAMILY_IDS if cid in by_id]
    seen = {str(ch["id"]) for ch in selected}
    extras = [ch for ch in playable if str(ch["id"]) not in seen]
    return (selected + extras)[:12]


def _build_world_regions_hub(
    packs: dict[str, list[dict[str, Any]]],
    prefix: str,
) -> tuple[dict[str, dict[str, Any]], dict[str, Any] | None]:
    """Build per-region MSX content pages and a hub grid page linking to them."""
    sub_pages: dict[str, dict[str, Any]] = {}
    hub_items: list[dict[str, Any]] = []
    for fname, pack_id, label, icon in WORLD_REGION_TABS:
        page = _build_content_page(label, packs.get(pack_id, []))
        if not page["items"]:
            continue
        sub_pages[fname] = page
        hub_items.append({
            "title": label,
            "label": f"{len(page['items'])} LIVE",
            "icon": f"msx-white-soft:{icon}",
            "action": f"content:{prefix}/{fname}",
        })
    if not hub_items:
        return {}, None
    hub_doc = {
        "type": "pages",
        "headline": "Diwan · World Regions · هەرێمەکانی جیهان",
        "pages": [{"items": hub_items}],
        "template": {
            "type": "separate",
            "layout": "0,0,4,2",
            "color": "msx-glass",
            "icon": "msx-white-soft:public",
        },
    }
    return sub_pages, hub_doc


CORE_MSX_TABS = frozenset({"top.json", "kurdish.json", "arabic.json", "turkish.json", "world.json", "extras.json"})


def _msx_doc_item_count(doc: dict[str, Any]) -> int:
    """Return total tile count for either a flat items page or nested pages doc."""
    if "items" in doc:
        return len(doc["items"])
    return sum(len(p.get("items") or []) for p in doc.get("pages") or [])


def _build_primary_pages(
    core_channels: list[dict[str, Any]],
    packs: dict[str, list[dict[str, Any]]],
) -> dict[str, dict[str, Any]]:
    """Build primary regional and household MSX content pages."""
    kurdish_channels = [ch for ch in core_channels if ch.get("source") != "extra"]
    extra_core = [ch for ch in core_channels if ch.get("source") == "extra"]
    arabic_channels = packs.get("arabic_mbc_iraq", [])
    pages = {
        "top.json": _build_content_page("Diwan · Top & Family · سەرەکی", _select_top_family_channels(kurdish_channels, arabic_channels)),
        "kurdish.json": _build_content_page("Diwan · Kurdish · دیوان", kurdish_channels),
        "arabic.json": _build_content_page("Arabic News, Iraqi & Official MBC", arabic_channels),
        "iran.json": _build_content_page("Iranian / Persian FTA (Independent & Diaspora)", packs.get("iran_persian_fta", [])),
        "nordic.json": _build_content_page("Nordic FTA (FI / DK / SE / IS / NO)", packs.get("nordic_fta", [])),
        "eu.json": _build_content_page("European / EU Public & News", packs.get("eu_fta", [])),
        "usa.json": _build_content_page("USA News, Docs, Movies & Sports", packs.get("usa_fta", [])),
        "british.json": _build_content_page("British / UK (BBC, News & Sports)", packs.get("uk_british_fta", [])),
        "turkish.json": _build_content_page("Turkish FTA", packs.get("turkish_fta", [])),
        "world.json": _build_content_page("World News, Kids & Docs", packs.get("world_news_kids_docs", [])),
        "extras.json": _build_content_page("Kurdistan Regional & Extras", packs.get("kurdistan_regional", []) + extra_core),
    }
    return {f: doc for f, doc in pages.items() if f in CORE_MSX_TABS or len(doc["items"]) > 0}


def build_msx_documents(
    catalog: dict[str, Any],
    starter_packs: dict[str, Any] | None,
    *,
    base_url: str = "https://{SERVER}/msx",
) -> dict[str, dict[str, Any]]:
    """Generate the complete dictionary of filename -> MSX JSON payload."""
    prefix = base_url.rstrip("/")
    packs = _pack_channels_by_id(starter_packs)
    active_pages = _build_primary_pages(list(catalog.get("channels") or []), packs)
    world_sub_pages, world_hub = _build_world_regions_hub(packs, prefix)
    if world_hub is not None:
        active_pages["world-regions.json"] = world_hub

    menu_entries = [
        {"icon": icon, "label": f"{label} ({_msx_doc_item_count(active_pages[fname])})", "data": f"{prefix}/{fname}"}
        for fname, icon, label in MENU_TABS
        if fname in active_pages
    ]
    return {
        "start.json": {"name": "Diwan — دیوان", "version": "2.0.0", "parameter": f"menu:{prefix}/menu.json", "welcome": "none"},
        "menu.json": {"headline": "Diwan · دیوان", "menu": menu_entries},
        **active_pages,
        **world_sub_pages,
    }


def write_msx_outputs(documents: dict[str, dict[str, Any]], out_dir: Path) -> None:
    """Write all generated MSX JSON files to out_dir."""
    out_dir.mkdir(parents=True, exist_ok=True)
    for filename, payload in documents.items():
        (out_dir / filename).write_text(
            json.dumps(payload, ensure_ascii=False, indent=2) + "\n",
            encoding="utf-8",
        )


def parse_msx_args(argv: list[str] | None = None) -> argparse.Namespace:
    """Parse CLI arguments for MSX portal generation."""
    parser = argparse.ArgumentParser(description="Build multi-tab Media Station X JSON files.")
    parser.add_argument("--catalog", type=Path, default=Path("dist/catalog.json"))
    parser.add_argument("--starter-packs", type=Path, default=Path("dist/starter-packs.json"))
    parser.add_argument("--out-dir", type=Path, default=Path("web/msx"))
    parser.add_argument("--base-url", default="https://{SERVER}/msx", help="MSX portal URL prefix")
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    """CLI entrypoint."""
    args = parse_msx_args(argv)
    catalog = json.loads(args.catalog.read_text(encoding="utf-8"))
    starter_packs = (
        json.loads(args.starter_packs.read_text(encoding="utf-8"))
        if args.starter_packs.exists()
        else None
    )
    docs = build_msx_documents(catalog, starter_packs, base_url=args.base_url)
    write_msx_outputs(docs, args.out_dir)
    counts = {name: len(doc["items"]) for name, doc in docs.items() if "items" in doc}
    print(f"Built MSX portal ({args.out_dir}): {counts}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
