#!/usr/bin/env python3
"""Build compact web/data/world-index.json for the on-demand World Lists directory.

Pure Python stdlib generator that summarizes browser-eligible HTTPS stream counts
across iptv-org countries, regions, categories (excluding xxx), and languages
without bundling thousands of stream URLs into starter-packs.json or Tizen .wgt.
"""

from __future__ import annotations

from datetime import datetime, timezone
import json
from pathlib import Path
import re
import sys
from typing import Any
from urllib.parse import urlsplit

sys.dont_write_bytecode = True

SCRIPT_DIR = Path(__file__).resolve().parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

from hls_parse import Blocklist, is_channel_blocked, is_url_blocked  # noqa: E402
from http_transport import Fetcher, USER_AGENT, http_fetch  # noqa: E402

IPTV_ORG_API = "https://iptv-org.github.io/api"
IPTV_ORG_M3U_BASE = "https://iptv-org.github.io/iptv"
MAX_META_BYTES = 16 * 1024 * 1024
IPV4_HOST_RE = re.compile(r"^\d{1,3}(?:\.\d{1,3}){3}$")
BLOCKED_COUNTRIES = frozenset({"IR"})
BLOCKED_CATEGORIES = frozenset({"xxx"})
BLOCKED_REGIONS = frozenset({"INT"})
MAX_LANGUAGES = 150


def fetch_world_meta(timeout: float = 15.0, fetcher: Fetcher = http_fetch) -> dict[str, list[dict[str, Any]]]:
    """Fetch iptv-org countries, regions, categories, and languages metadata JSON."""
    headers = {"User-Agent": USER_AGENT, "Accept": "application/json"}
    meta: dict[str, list[dict[str, Any]]] = {}
    for name in ("countries", "regions", "categories", "languages"):
        resp = fetcher(f"{IPTV_ORG_API}/{name}.json", headers, timeout, MAX_META_BYTES)
        meta[name] = json.loads(resp.body.decode("utf-8")) if resp.status == 200 else []
    return meta


def _is_clean_browser_stream(stream: dict[str, Any], blocklist: Blocklist) -> bool:
    """Return True if a stream entry is HTTPS, header-free, non-IPv4, non-DASH, and non-blocked."""
    if stream.get("referrer") or stream.get("user_agent"):
        return False
    url = str(stream.get("url") or "").strip()
    if not url.startswith("https://") or ".mpd" in url.lower():
        return False
    host = (urlsplit(url).hostname or "").lower()
    if not host or IPV4_HOST_RE.match(host):
        return False
    return not is_url_blocked(url, blocklist)


def _playable_channel_ids(streams: list[dict[str, Any]], blocklist: Blocklist) -> set[str]:
    """Return channel IDs with at least one clean browser-eligible HTTPS stream."""
    out: set[str] = set()
    for stream in streams:
        cid = str(stream.get("channel") or "").strip()
        if cid and not is_channel_blocked(cid, blocklist) and _is_clean_browser_stream(stream, blocklist):
            out.add(cid)
    return out


def _is_eligible_channel(ch: dict[str, Any], playable_ids: set[str]) -> bool:
    """Return True when channel is open, non-NSFW, non-blocked country, and playable."""
    cid = str(ch.get("id") or "").strip()
    cc = str(ch.get("country") or "").upper()
    return bool(cid and cid in playable_ids and not ch.get("closed") and not ch.get("is_nsfw") and cc not in BLOCKED_COUNTRIES)


def _eligible_channel_map(
    channels: list[dict[str, Any]],
    streams: list[dict[str, Any]],
    blocklist: Blocklist,
) -> dict[str, dict[str, Any]]:
    """Index open, safe channels with >= 1 clean HTTPS stream."""
    playable_ids = _playable_channel_ids(streams, blocklist)
    return {str(ch["id"]).strip(): ch for ch in channels if _is_eligible_channel(ch, playable_ids)}


def _count_countries_and_categories(eligible: dict[str, dict[str, Any]]) -> tuple[dict[str, int], dict[str, int]]:
    """Count unique eligible channels per country code and safe category."""
    cc_counts: dict[str, int] = {}
    cat_counts: dict[str, int] = {}
    for ch in eligible.values():
        cc = str(ch.get("country") or "").upper()
        if cc:
            cc_counts[cc] = cc_counts.get(cc, 0) + 1
        for cat in ch.get("categories") or []:
            ckey = str(cat).strip().lower()
            if ckey and ckey not in BLOCKED_CATEGORIES:
                cat_counts[ckey] = cat_counts.get(ckey, 0) + 1
    return cc_counts, cat_counts


def _count_languages(eligible: dict[str, dict[str, Any]], feeds: list[dict[str, Any]]) -> dict[str, int]:
    """Count unique eligible channels per ISO 639-3 feed language."""
    lang_seen: dict[str, set[str]] = {}
    for feed in feeds:
        cid = str(feed.get("channel") or "").strip()
        if cid not in eligible:
            continue
        for lang in feed.get("languages") or []:
            lkey = str(lang).strip().lower()
            if lkey:
                lang_seen.setdefault(lkey, set()).add(cid)
    return {k: len(v) for k, v in lang_seen.items()}


def _build_region_entries(regions: list[dict[str, Any]], cc_counts: dict[str, int]) -> list[dict[str, Any]]:
    """Aggregate clean channel counts across iptv-org region definitions."""
    out: list[dict[str, Any]] = []
    for reg in regions:
        code = str(reg.get("code") or "").upper()
        name = str(reg.get("name") or "").strip()
        if not code or not name or code in BLOCKED_REGIONS:
            continue
        total = sum(cc_counts.get(str(cc).upper(), 0) for cc in (reg.get("countries") or []) if str(cc).upper() not in BLOCKED_COUNTRIES)
        if total > 0:
            out.append({"id": code.lower(), "code": code, "name": name, "count": total})
    return sorted(out, key=lambda item: (-item["count"], item["name"]))


def _rank_named_entries(
    rows: list[dict[str, Any]],
    counts: dict[str, int],
    *,
    key_field: str,
    include_code: bool = False,
    include_zero: bool = False,
    blocked: frozenset[str] = frozenset(),
) -> list[dict[str, Any]]:
    """Filter metadata rows (optionally retaining 0-count entries) and sort descending by count."""
    out: list[dict[str, Any]] = []
    for row in rows:
        raw = str(row.get(key_field) or "").strip()
        lookup = raw.upper() if include_code else raw.lower()
        name = str(row.get("name") or "").strip()
        if not lookup or not name or lookup in blocked:
            continue
        if not include_zero and lookup not in counts:
            continue
        item: dict[str, Any] = {"id": raw.lower(), "name": name, "count": counts.get(lookup, 0)}
        if include_code:
            item["code"] = raw.upper()
        out.append(item)
    return sorted(out, key=lambda item: (-item["count"], item["name"]))


def build_world_index(
    iptv_data: dict[str, list[dict[str, Any]]],
    world_meta: dict[str, list[dict[str, Any]]],
    blocklist: Blocklist,
) -> dict[str, Any]:
    """Assemble compact world-index.json payload from iptv-org API datasets."""
    eligible = _eligible_channel_map(iptv_data.get("channels", []), iptv_data.get("streams", []), blocklist)
    cc_counts, cat_counts = _count_countries_and_categories(eligible)
    lang_counts = _count_languages(eligible, iptv_data.get("feeds", []))

    countries = _rank_named_entries(
        world_meta.get("countries", []),
        cc_counts,
        key_field="code",
        include_code=True,
        include_zero=True,
        blocked=BLOCKED_COUNTRIES,
    )
    regions = _build_region_entries(world_meta.get("regions", []), cc_counts)
    categories = _rank_named_entries(world_meta.get("categories", []), cat_counts, key_field="id", blocked=BLOCKED_CATEGORIES)
    languages = _rank_named_entries(world_meta.get("languages", []), lang_counts, key_field="code")[:MAX_LANGUAGES]

    return {
        "schema_version": 1,
        "generated_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "base_m3u": IPTV_ORG_M3U_BASE,
        "counts": {
            "channels": len(eligible),
            "countries": len(countries),
            "regions": len(regions),
            "categories": len(categories),
            "languages": len(languages),
        },
        "countries": countries,
        "regions": regions,
        "categories": categories,
        "languages": languages,
    }


def write_world_index(payload: dict[str, Any], out_dir: Path, web_data_dir: Path | None = None) -> Path:
    """Write world-index.json to out_dir and optionally mirror to web/data/."""
    out_dir.mkdir(parents=True, exist_ok=True)
    text = json.dumps(payload, ensure_ascii=False, separators=(",", ":")) + "\n"
    target = out_dir / "world-index.json"
    target.write_text(text, encoding="utf-8")
    if web_data_dir is not None:
        web_data_dir.mkdir(parents=True, exist_ok=True)
        (web_data_dir / "world-index.json").write_text(text, encoding="utf-8")
    return target
