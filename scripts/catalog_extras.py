"""Starter-pack evaluation and extra M3U/JSON source ingestion helpers.

Pure Python stdlib module used by scripts/build_catalog.py to:
- Parse external M3U/M3U8 playlists (local files or HTTPS URLs).
- Build verified zero-dead-entry starter packs (starter-packs.json).
- Render the combined core + starter-packs M3U playlist.
"""

from __future__ import annotations

from datetime import datetime, timezone
from pathlib import Path
import re
import sys
from typing import Any, Callable
from urllib.parse import urlsplit

sys.dont_write_bytecode = True

SCRIPT_DIR = Path(__file__).resolve().parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

from hls_parse import Blocklist, clean_candidate_urls, is_channel_blocked, is_url_blocked, upgrade_https  # noqa: E402
from http_transport import Fetcher, USER_AGENT, http_fetch  # noqa: E402

EXTINF_ATTR_RE = re.compile(r'([a-zA-Z0-9_-]+)="([^"]*)"')
SLUG_RE = re.compile(r"[^A-Za-z0-9]+")
MAX_EXTRA_M3U_BYTES = 4 * 1024 * 1024

ChannelEvaluator = Callable[[list[dict[str, Any]]], list[dict[str, Any]]]


def _slug_id(name: str, index: int) -> str:
    """Create a deterministic channel ID slug for M3U entries lacking tvg-id."""
    cleaned = SLUG_RE.sub("", name.title())[:32]
    return f"{cleaned or f'Custom{index}'}.extra"


def _first_nonempty(mapping: dict[str, Any], keys: tuple[str, ...], fallback: str) -> str:
    """Return the first non-empty string value for keys in mapping, else fallback."""
    for key in keys:
        val = str(mapping.get(key) or "").strip()
        if val:
            return val
    return fallback


def _build_m3u_candidate(url: str, meta: dict[str, str], index: int, blocklist: Blocklist) -> dict[str, Any] | None:
    """Convert one parsed M3U stream line + EXTINF metadata into a candidate dict."""
    upgraded = upgrade_https(url, blocklist)
    if is_url_blocked(upgraded, blocklist):
        return None
    name = _first_nonempty(meta, ("_display", "tvg-name"), f"Stream {index}")
    cid = _first_nonempty(meta, ("tvg-id",), _slug_id(name, index))
    if is_channel_blocked(cid, blocklist):
        return None
    raw_group = meta.get("group-title", "general").split(";")[0].strip().lower()
    logo = meta.get("tvg-logo", "")
    return {
        "id": cid,
        "name_ckb": name,
        "name_kmr": name,
        "name_en": name,
        "dialect": meta.get("tvg-language") or "multi",
        "category": raw_group or "general",
        "country": meta.get("tvg-country", ""),
        "logo": logo if logo.startswith("https://") else "",
        "candidate_hls": [upgraded],
        "youtube": None,
        "dispatcharr_profile": "Proxy",
        "curated": False,
        "source": "extra",
    }


HEADER_LOCK_OPT_RE = re.compile(r"^#EXTVLCOPT:\s*http-(?:referrer|user-agent)\s*=", re.IGNORECASE)


def _parse_extinf_attrs(line: str) -> dict[str, str]:
    attrs = dict(EXTINF_ATTR_RE.findall(line))
    attrs["_display"] = line.rsplit(",", 1)[-1].strip() if "," in line else ""
    return attrs


def parse_m3u_entries(m3u_text: str, blocklist: Blocklist) -> list[dict[str, Any]]:
    """Parse #EXTINF entries from an M3U/M3U8 string (skipping header-locked #EXTVLCOPT streams)."""
    entries: list[dict[str, Any]] = []
    pending_meta: dict[str, str] = {}
    header_locked = False
    for raw_line in m3u_text.splitlines():
        line = raw_line.strip()
        if not line:
            continue
        if line.startswith("#EXTINF:"):
            pending_meta, header_locked = _parse_extinf_attrs(line), False
        elif HEADER_LOCK_OPT_RE.match(line):
            header_locked = True
        elif not line.startswith("#"):
            if not header_locked:
                entry = _build_m3u_candidate(line, pending_meta, len(entries) + 1, blocklist)
                if entry is not None:
                    entries.append(entry)
            pending_meta, header_locked = {}, False
    return entries


def _read_m3u_source(source: str, timeout: float, fetcher: Fetcher) -> str:
    """Read an M3U playlist from an HTTPS URL or an existing local file path."""
    cleaned = source.strip()
    scheme = urlsplit(cleaned).scheme.lower()
    if scheme in ("http", "https"):
        if scheme != "https":
            raise ValueError(f"Only HTTPS extra M3U URLs are permitted: {cleaned}")
        resp = fetcher(cleaned, {"User-Agent": USER_AGENT}, timeout, MAX_EXTRA_M3U_BYTES)
        if resp.status != 200:
            raise RuntimeError(f"Extra M3U returned HTTP {resp.status}: {cleaned}")
        return resp.body.decode("utf-8", errors="replace")
    return Path(cleaned).read_text(encoding="utf-8")


def _normalize_extra_channel(raw: dict[str, Any], blocklist: Blocklist) -> dict[str, Any] | None:
    """Validate and normalize a custom channel object from extra_sources.json."""
    cid = str(raw.get("id") or "").strip()
    if not cid or is_channel_blocked(cid, blocklist):
        return None
    raw_urls = [raw.get("primary_hls"), *list(raw.get("backup_hls", []))]
    candidates = clean_candidate_urls(raw_urls, blocklist)
    if not candidates:
        return None
    fallback = _first_nonempty(raw, ("name_en", "name_kmr", "name_ckb"), cid)
    return {
        "id": cid,
        "name_ckb": _first_nonempty(raw, ("name_ckb",), fallback),
        "name_kmr": _first_nonempty(raw, ("name_kmr",), fallback),
        "name_en": _first_nonempty(raw, ("name_en",), fallback),
        "dialect": _first_nonempty(raw, ("dialect",), "multi"),
        "category": _first_nonempty(raw, ("category",), "general"),
        "country": str(raw.get("country") or ""),
        "logo": str(raw.get("logo") or ""),
        "candidate_hls": candidates,
        "youtube": raw.get("youtube"),
        "dispatcharr_profile": _first_nonempty(raw, ("dispatcharr_profile",), "Proxy"),
        "curated": False,
        "source": "extra",
    }


def _append_unique(items: list[dict[str, Any]], entry: dict[str, Any] | None, seen: set[str]) -> None:
    """Append candidate entry if non-None and its channel ID has not been seen."""
    if entry is not None and entry["id"] not in seen:
        seen.add(entry["id"])
        items.append(entry)


def _ingest_m3u_list(
    sources: list[str],
    blocklist: Blocklist,
    timeout: float,
    fetcher: Fetcher,
) -> list[dict[str, Any]]:
    """Read and parse a list of extra M3U URLs/files, skipping unreadable sources."""
    parsed: list[dict[str, Any]] = []
    for src in sources:
        if not src:
            continue
        try:
            text = _read_m3u_source(src, timeout, fetcher)
        except Exception as exc:
            print(f"[warn] extra M3U skipped ({src}): {exc}", file=sys.stderr)
            continue
        parsed.extend(parse_m3u_entries(text, blocklist))
    return parsed


def load_extra_source_candidates(
    extra_cfg: dict[str, Any] | None,
    extra_m3u_sources: list[str],
    blocklist: Blocklist,
    *,
    seen_ids: set[str],
    timeout: float = 8.0,
    fetcher: Fetcher = http_fetch,
) -> list[dict[str, Any]]:
    """Collect deduplicated candidate channels from extra_sources.json and --extra-m3u."""
    candidates: list[dict[str, Any]] = []
    local_seen = set(seen_ids)
    for raw in (extra_cfg or {}).get("channels", []):
        _append_unique(candidates, _normalize_extra_channel(raw, blocklist), local_seen)

    all_m3u = list((extra_cfg or {}).get("m3u_urls", [])) + list(extra_m3u_sources)
    for entry in _ingest_m3u_list(all_m3u, blocklist, timeout, fetcher):
        _append_unique(candidates, entry, local_seen)
    return candidates


def _build_pack_candidate(
    raw: dict[str, Any],
    pack_id: str,
    blocklist: Blocklist,
    logos: dict[str, str],
) -> dict[str, Any] | None:
    """Validate and normalize one channel inside a starter pack."""
    cid = str(raw.get("id") or "").strip()
    if not cid or is_channel_blocked(cid, blocklist):
        return None
    raw_urls = [raw.get("primary_hls"), *list(raw.get("backup_hls", []))]
    clean_urls = clean_candidate_urls(raw_urls, blocklist)
    if not clean_urls:
        return None
    return {
        **raw,
        "logo": raw.get("logo") or logos.get(cid, ""),
        "candidate_hls": clean_urls,
        "pack_id": pack_id,
        "curated": True,
        "dispatcharr_profile": raw.get("dispatcharr_profile", "Proxy"),
    }


def _prepare_pack_candidates(
    packs_cfg: dict[str, Any],
    blocklist: Blocklist,
    logos: dict[str, str],
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Flatten starter pack channels into evaluable candidate dicts."""
    pack_meta: list[dict[str, Any]] = []
    flat_candidates: list[dict[str, Any]] = []
    for pack in packs_cfg.get("packs", []):
        pack_id = str(pack["id"])
        pack_meta.append({
            "id": pack_id,
            "name_ckb": pack.get("name_ckb", pack_id),
            "name_kmr": pack.get("name_kmr", pack_id),
            "name_en": pack.get("name_en", pack_id),
            "description_ckb": pack.get("description_ckb", ""),
            "description_kmr": pack.get("description_kmr", ""),
            "description_en": pack.get("description_en", ""),
        })
        for raw in pack.get("channels", []):
            cand = _build_pack_candidate(raw, pack_id, blocklist, logos)
            if cand is not None:
                flat_candidates.append(cand)
    return pack_meta, flat_candidates


def build_starter_packs(
    packs_cfg: dict[str, Any],
    blocklist: Blocklist,
    logos: dict[str, str],
    evaluate_batch: ChannelEvaluator,
) -> dict[str, Any]:
    """Probe starter-pack channels and emit strictly live browser-playable packs."""
    pack_meta, flat_candidates = _prepare_pack_candidates(packs_cfg, blocklist, logos)
    evaluated = evaluate_batch(flat_candidates)
    by_pack: dict[str, list[dict[str, Any]]] = {meta["id"]: [] for meta in pack_meta}
    for cand, result in zip(flat_candidates, evaluated):
        if result.get("native_ok") and result.get("browser_ok"):
            result["pack_id"] = cand["pack_id"]
            by_pack[cand["pack_id"]].append(result)

    live_packs: list[dict[str, Any]] = []
    total_live = 0
    for meta in pack_meta:
        live_channels = by_pack.get(meta["id"], [])
        if not live_channels:
            continue
        total_live += len(live_channels)
        live_packs.append({**meta, "channel_count": len(live_channels), "channels": live_channels})

    return {
        "schema_version": 1,
        "generated_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "stats": {
            "total_packs": len(live_packs),
            "total_channels": total_live,
            "dropped_dead": len(flat_candidates) - total_live,
        },
        "packs": live_packs,
    }


def _m3u_attr(value: str) -> str:
    """Escape double quotes and newlines inside EXTINF attribute values."""
    return value.replace('"', "'").replace("\r", " ").replace("\n", " ").strip()


def render_combined_m3u(
    core_channels: list[dict[str, Any]],
    starter_packs: dict[str, Any] | None,
) -> str:
    """Render a unified zero-dead-entry M3U8 combining core Kurdish + live starter packs."""
    lines = ['#EXTM3U url-tvg="epg.xml"']
    seen_ids: set[str] = set()

    def append_channel(ch: dict[str, Any], group: str) -> None:
        if not ch.get("native_ok") or not ch.get("hls_url") or ch["id"] in seen_ids:
            return
        seen_ids.add(ch["id"])
        display = f"{ch['name_kmr']} | {ch['name_ckb']}"
        attrs = (
            f'tvg-id="{_m3u_attr(ch["id"])}" '
            f'tvg-name="{_m3u_attr(display)}" '
            f'tvg-logo="{_m3u_attr(ch.get("logo", ""))}" '
            f'tvg-language="{_m3u_attr(ch.get("dialect", "multi"))}" '
            f'tvg-country="{_m3u_attr(ch.get("country", ""))}" '
            f'group-title="{_m3u_attr(group)}"'
        )
        lines.append(f"#EXTINF:-1 {attrs},{display}")
        lines.append(ch["hls_url"])

    for ch in core_channels:
        append_channel(ch, f"Kurdish - {ch.get('category', 'general').title()}")

    for pack in (starter_packs or {}).get("packs", []):
        group_name = f"Free Pack - {pack.get('name_en', pack['id'])}"
        for ch in pack.get("channels", []):
            append_channel(ch, group_name)

    return "\n".join(lines) + "\n"
