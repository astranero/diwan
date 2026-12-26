#!/usr/bin/env python3
"""Build verified Kurdish Live TV M3U8 playlists, catalog.json, and starter-packs.json.

Pure Python stdlib implementation (no third-party dependencies).
Merges iptv-org API metadata with config/overrides.json, config/starter_packs.json,
and config/extra_sources.json, enforces the IRIB/Persian/broken-relay blocklist,
upgrades supported HTTP origins to HTTPS, runs 3-hop + demuxed audio + H.264/AAC
+ Origin: web/null probing, and strictly omits dead/offline channels.
"""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
import json
from pathlib import Path
import sys
from typing import Any
from urllib.parse import urlparse

sys.dont_write_bytecode = True

SCRIPT_DIR = Path(__file__).resolve().parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

from build_world_index import build_world_index, fetch_world_meta, write_world_index  # noqa: E402
from catalog_extras import (  # noqa: E402
    build_starter_packs,
    load_extra_source_candidates,
    parse_m3u_entries,
    render_combined_m3u,
)
from cli_common import BuilderCliSpec, FlagSpec, mirror_outputs, positive_int  # noqa: E402
from hls_parse import clean_candidate_urls  # noqa: E402
from hls_probe import (  # noqa: E402
    Blocklist,
    DEFAULT_ORIGIN,
    Fetcher,
    HttpResponse,
    ProbeOptions,
    ProbeResult,
    USER_AGENT,
    http_fetch,
    is_channel_blocked,
    is_url_blocked,
    load_blocklist,
    probe_hls_stream,
    probe_youtube_live,
    upgrade_https,
)

IPTV_ORG_BASE = "https://iptv-org.github.io/api"
MAX_IPTV_DATASET_BYTES = 32 * 1024 * 1024

__all__ = [
    "Blocklist",
    "DEFAULT_ORIGIN",
    "HttpResponse",
    "ProbeOptions",
    "ProbeResult",
    "build_catalog",
    "build_starter_packs",
    "fetch_iptv_org_data",
    "is_channel_blocked",
    "is_url_blocked",
    "load_blocklist",
    "merge_channel_candidates",
    "parse_m3u_entries",
    "probe_hls_stream",
    "probe_youtube_live",
    "render_combined_m3u",
    "render_m3u",
    "upgrade_https",
    "write_catalog_outputs",
]


def fetch_iptv_org_data(timeout: float = 15.0, fetcher: Fetcher = http_fetch) -> dict[str, list[dict[str, Any]]]:
    """Download channels, feeds, streams, logos, and optional DMCA/NSFW blocklist from iptv-org."""
    datasets: dict[str, list[dict[str, Any]]] = {}
    headers = {"User-Agent": USER_AGENT, "Accept": "application/json"}
    for name in ("channels", "feeds", "streams", "logos"):
        url = f"{IPTV_ORG_BASE}/{name}.json"
        resp = fetcher(url, headers, timeout, MAX_IPTV_DATASET_BYTES)
        if resp.status != 200:
            raise RuntimeError(f"iptv-org {name}.json returned HTTP {resp.status}")
        datasets[name] = json.loads(resp.body.decode("utf-8"))
    bl_resp = fetcher(f"{IPTV_ORG_BASE}/blocklist.json", headers, timeout, MAX_IPTV_DATASET_BYTES)
    datasets["blocklist"] = json.loads(bl_resp.body.decode("utf-8")) if bl_resp.status == 200 else []
    return datasets


def _apply_iptv_blocklist(blocklist: Blocklist, iptv_data: dict[str, list[dict[str, Any]]] | None) -> Blocklist:
    """Extend local blocklist with iptv-org DMCA/NSFW blocklist and is_nsfw channels."""
    if not iptv_data:
        return blocklist
    for entry in iptv_data.get("blocklist", []):
        cid = str(entry.get("channel") or "").strip().lower()
        if cid:
            blocklist.channel_ids.add(cid)
    for ch in iptv_data.get("channels", []):
        if ch.get("is_nsfw") and ch.get("id"):
            blocklist.channel_ids.add(str(ch["id"]).strip().lower())
    return blocklist


def _index_logos(logos: list[dict[str, Any]]) -> dict[str, str]:
    """Map channel_id -> preferred HTTPS logo URL from iptv-org logos."""
    best: dict[str, str] = {}
    for entry in logos:
        cid = entry.get("channel") or ""
        url = entry.get("url") or ""
        if cid and url.startswith("https://") and entry.get("in_use", True) and cid not in best:
            best[cid] = url
    return best


def _collect_iptv_streams(streams: list[dict[str, Any]], blocklist: Blocklist) -> dict[str, list[str]]:
    """Group non-blocked, HTTPS-upgraded stream URLs by channel ID."""
    grouped: dict[str, list[str]] = {}
    for item in streams:
        cid = item.get("channel") or ""
        raw_url = item.get("url") or ""
        if not cid or is_channel_blocked(cid, blocklist):
            continue
        upgraded = upgrade_https(raw_url, blocklist)
        if is_url_blocked(upgraded, blocklist):
            continue
        bucket = grouped.setdefault(cid, [])
        if upgraded not in bucket:
            bucket.append(upgraded)
    return grouped


def _merge_curated_entries(
    overrides: dict[str, Any],
    blocklist: Blocklist,
    logos: dict[str, str],
    iptv_streams: dict[str, list[str]],
) -> tuple[list[dict[str, Any]], set[str]]:
    """Build candidate channel records from config/overrides.json."""
    merged: list[dict[str, Any]] = []
    seen_ids: set[str] = set()
    for entry in overrides.get("channels", []):
        cid = entry["id"]
        if is_channel_blocked(cid, blocklist):
            continue
        seen_ids.add(cid)
        raw_urls = [entry["primary_hls"]] if entry.get("primary_hls") else []
        raw_urls.extend(entry.get("backup_hls", []))
        if entry.get("primary_hls"):
            raw_urls.extend(iptv_streams.get(cid, []))
        merged.append({
            **entry,
            "logo": entry.get("logo") or logos.get(cid, ""),
            "candidate_hls": clean_candidate_urls(raw_urls, blocklist),
            "curated": True,
        })
    return merged, seen_ids


def _discover_iptv_extras(
    iptv_data: dict[str, list[dict[str, Any]]],
    kurdish_langs: set[str],
    seen_ids: set[str],
    blocklist: Blocklist,
    logos: dict[str, str],
    iptv_streams: dict[str, list[str]],
) -> list[dict[str, Any]]:
    """Find additional non-blocked Kurdish channels from iptv-org feeds."""
    kurdish_ids = {
        feed.get("channel", "")
        for feed in iptv_data.get("feeds", [])
        if {lang.lower() for lang in feed.get("languages", [])} & kurdish_langs
    }
    extras: list[dict[str, Any]] = []
    for ch in iptv_data.get("channels", []):
        cid = ch.get("id", "")
        candidates = iptv_streams.get(cid, [])
        if not cid or cid in seen_ids or cid not in kurdish_ids or not candidates:
            continue
        if is_channel_blocked(cid, blocklist):
            continue
        categories = ch.get("categories") or ["general"]
        extras.append({
            "id": cid,
            "name_ckb": ch.get("name", cid),
            "name_kmr": ch.get("name", cid),
            "name_en": ch.get("name", cid),
            "dialect": "multi",
            "category": categories[0],
            "country": ch.get("country", ""),
            "logo": logos.get(cid, ""),
            "candidate_hls": candidates,
            "youtube": None,
            "dispatcharr_profile": "Proxy",
            "curated": False,
        })
    return extras


def merge_channel_candidates(
    overrides: dict[str, Any],
    iptv_data: dict[str, list[dict[str, Any]]] | None,
) -> list[dict[str, Any]]:
    """Merge curated overrides with non-blocked Kurdish channels from iptv-org."""
    blocklist = load_blocklist(overrides)
    logos = _index_logos((iptv_data or {}).get("logos", []))
    iptv_streams = _collect_iptv_streams((iptv_data or {}).get("streams", []), blocklist)
    curated, seen_ids = _merge_curated_entries(overrides, blocklist, logos, iptv_streams)
    if not iptv_data:
        return curated
    kurdish_langs = {code.lower() for code in overrides.get("kurdish_language_codes", ["ckb", "kmr", "kur"])}
    extras = _discover_iptv_extras(iptv_data, kurdish_langs, seen_ids, blocklist, logos, iptv_streams)
    return curated + extras


def _is_geo_blocked_primary(first_res: ProbeResult, preserve_geo_primary: bool) -> bool:
    return preserve_geo_primary and not first_res.browser_ok and "403" in str(first_res.status)


def _select_probed_winner(probed: list[tuple[str, ProbeResult]], *, preserve_geo_primary: bool = False) -> tuple[str, list[str], ProbeResult]:
    """Pick best browser_ok URL (with browser-safe backups), else best native_ok."""
    browser_hits = [pair for pair in probed if pair[1].browser_ok]
    if browser_hits:
        if _is_geo_blocked_primary(probed[0][1], preserve_geo_primary):
            return probed[0][0], [url for url, _ in browser_hits], browser_hits[0][1]
        return browser_hits[0][0], [url for url, _ in browser_hits[1:]], browser_hits[0][1]
    native_hits = [pair for pair in probed if pair[1].native_ok]
    if native_hits:
        return native_hits[0][0], [url for url, _ in native_hits[1:]], native_hits[0][1]
    return probed[0][0], [], probed[0][1]


def _probe_candidates(
    candidates: list[str],
    blocklist: Blocklist,
    opts: ProbeOptions,
    skip_probe: bool,
    fetcher: Fetcher,
    preserve_geo_primary: bool = False,
) -> tuple[str | None, list[str], ProbeResult]:
    """Prefer browser_ok candidates over native-only ones and keep backup_hls browser-safe."""
    if not candidates:
        return None, [], ProbeResult("", False, False, False, "youtube_only")
    if skip_probe:
        chosen = candidates[0]
        ok_web = urlparse(chosen).scheme == "https" and not opts.allow_expired_tls
        backups = [u for u in candidates[1:] if not ok_web or urlparse(u).scheme == "https"]
        return chosen, backups, ProbeResult(chosen, True, ok_web, ok_web, "unprobed", tizen_cors_ok=ok_web)

    probed = [(url, probe_hls_stream(url, blocklist, options=opts, fetcher=fetcher)) for url in candidates]
    return _select_probed_winner(probed, preserve_geo_primary=preserve_geo_primary)


def _evaluate_youtube(
    raw_yt: dict[str, Any] | None,
    *,
    skip_probe: bool,
    timeout: float,
    fetcher: Fetcher,
) -> dict[str, Any] | None:
    """Attach live_status and live_now flags to a channel's YouTube metadata."""
    if not raw_yt or not raw_yt.get("channel_id"):
        return raw_yt
    yt = dict(raw_yt)
    if skip_probe:
        is_live = bool(yt.get("live_24x7", False))
        yt["live_status"] = "live" if is_live else "offline"
        yt["live_now"] = is_live
        return yt
    status = probe_youtube_live(str(yt["channel_id"]), timeout=timeout, fetcher=fetcher)
    yt["live_status"] = status
    yt["live_now"] = status == "live" or (status == "unknown" and bool(yt.get("live_24x7", False)))
    return yt


def _evaluate_channel(
    channel: dict[str, Any],
    blocklist: Blocklist,
    *,
    skip_probe: bool,
    timeout: float,
    fetcher: Fetcher,
) -> dict[str, Any]:
    """Evaluate candidate HLS URLs and YouTube live state for one channel."""
    opts = ProbeOptions(
        timeout=timeout,
        allow_expired_tls=bool(channel.get("allow_expired_tls", False)),
        retries=1 if (not skip_probe and fetcher is http_fetch) else 0,
    )
    chosen_hls, backup_hls, probe = _probe_candidates(
        channel.get("candidate_hls", []), blocklist, opts, skip_probe, fetcher,
        preserve_geo_primary=bool(channel.get("preserve_geo_primary", False)),
    )
    youtube = _evaluate_youtube(channel.get("youtube"), skip_probe=skip_probe, timeout=timeout, fetcher=fetcher)
    raw_aliases = channel.get("aliases")
    aliases = [a.strip() for a in raw_aliases if isinstance(a, str) and a.strip()] if isinstance(raw_aliases, list) else []
    item = {
        "id": channel["id"],
        "name_ckb": channel["name_ckb"],
        "name_kmr": channel["name_kmr"],
        "name_en": channel["name_en"],
        "dialect": channel.get("dialect", "multi"),
        "category": channel.get("category", "general"),
        "country": channel.get("country", ""),
        "logo": channel.get("logo", ""),
        "hls_url": chosen_hls,
        "backup_hls": backup_hls,
        "browser_ok": probe.browser_ok,
        "native_ok": probe.native_ok,
        "cors_ok": probe.cors_ok,
        "tizen_cors_ok": probe.tizen_cors_ok,
        "audio_ok": probe.audio_ok,
        "hevc_only": probe.hevc_only,
        "variant_count": probe.variant_count,
        "probe_status": probe.status,
        "probe_detail": probe.detail,
        "youtube": youtube,
        "dispatcharr_profile": channel.get("dispatcharr_profile", "Proxy"),
        "epg_source": channel.get("epg_source", "schedule.json"),
        "notes": channel.get("notes", ""),
        "curated": bool(channel.get("curated", False)),
    }
    if aliases:
        item["aliases"] = aliases
    return item


def _is_playable_channel(item: dict[str, Any]) -> bool:
    """Return True only when a channel has a live HLS stream or verified live YouTube."""
    if item.get("native_ok") and item.get("hls_url"):
        return True
    yt = item.get("youtube") or {}
    return bool(yt.get("channel_id") and yt.get("live_now") is True)


def _m3u_attr(value: str) -> str:
    """Escape double quotes and newlines inside EXTINF attribute values."""
    return value.replace('"', "'").replace("\r", " ").replace("\n", " ").strip()


def _resolve_m3u_entry(ch: dict[str, Any], include_youtube_only: bool) -> tuple[str, str] | None:
    """Return (stream_url, group_title) for a live channel or None if excluded."""
    if include_youtube_only:
        yt = ch.get("youtube") or {}
        cid = yt.get("channel_id")
        if not cid or yt.get("mode") != "primary" or yt.get("live_now") is False:
            return None
        return f"https://www.youtube.com/channel/{cid}/live", "Kurdish - YouTube Live"
    if not ch.get("native_ok") or not ch.get("hls_url"):
        return None
    return ch["hls_url"], f"Kurdish - {ch.get('category', 'general').title()}"


def render_m3u(channels: list[dict[str, Any]], *, include_youtube_only: bool = False) -> str:
    """Render an EXTINF M3U8 playlist for native players and Dispatcharr."""
    lines = ['#EXTM3U url-tvg="epg.xml"']
    for ch in channels:
        resolved = _resolve_m3u_entry(ch, include_youtube_only)
        if resolved is None:
            continue
        stream_url, group = resolved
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
        lines.append(stream_url)
    return "\n".join(lines) + "\n"


def _evaluate_all(
    candidates: list[dict[str, Any]],
    blocklist: Blocklist,
    *,
    skip_probe: bool,
    timeout: float,
    max_workers: int,
    fetcher: Fetcher,
) -> list[dict[str, Any]]:
    """Evaluate all channel candidates sequentially or with a thread pool."""
    if skip_probe or max_workers <= 1:
        return [
            _evaluate_channel(ch, blocklist, skip_probe=skip_probe, timeout=timeout, fetcher=fetcher)
            for ch in candidates
        ]
    evaluated: dict[int, dict[str, Any]] = {}
    with ThreadPoolExecutor(max_workers=max_workers) as pool:
        futures = {
            pool.submit(_evaluate_channel, ch, blocklist, skip_probe=False, timeout=timeout, fetcher=fetcher): idx
            for idx, ch in enumerate(candidates)
        }
        for future in as_completed(futures):
            evaluated[futures[future]] = future.result()
    return [evaluated[i] for i in range(len(candidates))]


def _compute_catalog_stats(channels: list[dict[str, Any]], dropped_dead: int = 0) -> dict[str, int]:
    """Summarize verified native/browser/Tizen HLS and live YouTube counts."""
    counts = {
        "total_channels": len(channels),
        "hls_native_ok": 0,
        "hls_browser_ok": 0,
        "hls_tizen_ok": 0,
        "youtube_primary": 0,
        "youtube_backup": 0,
        "youtube_live_now": 0,
        "dropped_dead": dropped_dead,
    }
    for ch in channels:
        counts["hls_native_ok"] += int(bool(ch["native_ok"]))
        counts["hls_browser_ok"] += int(bool(ch["browser_ok"]))
        counts["hls_tizen_ok"] += int(bool(ch.get("tizen_cors_ok")))
        yt = ch.get("youtube") or {}
        counts["youtube_primary"] += int(yt.get("mode") == "primary")
        counts["youtube_backup"] += int(yt.get("mode") == "backup")
        counts["youtube_live_now"] += int(yt.get("live_now") is True)
    return counts


def build_catalog(
    overrides: dict[str, Any],
    *,
    iptv_data: dict[str, list[dict[str, Any]]] | None = None,
    skip_probe: bool = False,
    timeout: float = 8.0,
    max_workers: int = 12,
    fetcher: Fetcher = http_fetch,
) -> dict[str, Any]:
    """Merge, probe, and assemble the zero-dead-entry Kurdish TV catalog."""
    blocklist = _apply_iptv_blocklist(load_blocklist(overrides), iptv_data)
    candidates = merge_channel_candidates(overrides, iptv_data)
    extra_cfg = overrides.get("_extra_cfg")
    extra_m3u = overrides.get("_extra_m3u") or []
    if extra_cfg or extra_m3u:
        seen = {c["id"] for c in candidates}
        candidates.extend(
            load_extra_source_candidates(
                extra_cfg, extra_m3u, blocklist, seen_ids=seen, timeout=timeout, fetcher=fetcher
            )
        )
    evaluated = _evaluate_all(
        candidates, blocklist, skip_probe=skip_probe, timeout=timeout, max_workers=max_workers, fetcher=fetcher
    )
    channels = [item for item in evaluated if _is_playable_channel(item)]
    return {
        "schema_version": 2,
        "generated_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "stats": _compute_catalog_stats(channels, dropped_dead=len(evaluated) - len(channels)),
        "channels": channels,
    }


def write_catalog_outputs(
    catalog: dict[str, Any],
    out_dir: Path,
    web_data_dir: Path | None = None,
    starter_packs: dict[str, Any] | None = None,
) -> None:
    """Write catalog.json, M3U8 playlists, and optional starter-packs outputs."""
    out_dir.mkdir(parents=True, exist_ok=True)
    catalog_path = out_dir / "catalog.json"
    m3u_path = out_dir / "kurdish.m3u"
    yt_m3u_path = out_dir / "kurdish-youtube.m3u"

    catalog_path.write_text(json.dumps(catalog, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    m3u_path.write_text(render_m3u(catalog["channels"], include_youtube_only=False), encoding="utf-8")
    yt_m3u_path.write_text(render_m3u(catalog["channels"], include_youtube_only=True), encoding="utf-8")
    mirror_list = [catalog_path, m3u_path, yt_m3u_path]

    if starter_packs is not None:
        packs_path = out_dir / "starter-packs.json"
        combined_path = out_dir / "kurdish-plus-free-packs.m3u"
        packs_path.write_text(json.dumps(starter_packs, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        combined_path.write_text(render_combined_m3u(catalog["channels"], starter_packs), encoding="utf-8")
        mirror_list.extend((packs_path, combined_path))

    mirror_outputs(mirror_list, web_data_dir)


def _read_optional_json(path: Path | None) -> dict[str, Any] | None:
    """Read a JSON file if provided and present on disk."""
    if path is None or not path.exists():
        return None
    return json.loads(path.read_text(encoding="utf-8"))


CATALOG_CLI_SPEC = BuilderCliSpec(
    description="Build verified Kurdish TV catalog, starter packs, and M3U8 playlists.",
    config_flag="--overrides",
    default_config=Path("config/overrides.json"),
    default_timeout=8.0,
    timeout_help="Per-hop HTTP timeout in seconds",
    extra_flags=(
        FlagSpec("--starter-packs", help="Path to starter_packs.json", arg_type=Path, default=Path("config/starter_packs.json")),
        FlagSpec("--extra-sources", help="Path to extra_sources.json", arg_type=Path, default=Path("config/extra_sources.json")),
        FlagSpec("--extra-m3u", help="Additional HTTPS URL or local M3U file to probe", action="append", default=[]),
        FlagSpec("--skip-iptv-org", help="Do not fetch iptv-org API datasets", action="store_true"),
        FlagSpec("--skip-probe", help="Skip live 3-hop HLS probing", action="store_true"),
        FlagSpec("--workers", help="Concurrent probe worker count", arg_type=positive_int, default=12),
        FlagSpec("--min-core", help="Abort if live core Kurdish channels fall below this floor", arg_type=int, default=0),
        FlagSpec("--min-arabic", help="Abort if live Arabic pack channels fall below this floor", arg_type=int, default=0),
    ),
)
parse_catalog_args = CATALOG_CLI_SPEC.parse


def validate_catalog_safety_floor(
    catalog: dict[str, Any],
    starter_packs: dict[str, Any] | None,
    *,
    min_core: int = 0,
    min_arabic: int = 0,
) -> list[str]:
    """Return human-readable safety-floor errors if live channel counts collapsed."""
    errors: list[str] = []
    core_live = len(catalog.get("channels") or [])
    if min_core > 0 and core_live < min_core:
        errors.append(f"Core Kurdish live count {core_live} dropped below --min-core {min_core}")
    if min_arabic > 0 and starter_packs is not None:
        arabic_pack = next((p for p in starter_packs.get("packs") or [] if p.get("id") == "arabic_mbc_iraq"), None)
        arabic_live = len((arabic_pack or {}).get("channels") or [])
        if arabic_live < min_arabic:
            errors.append(f"Arabic pack live count {arabic_live} dropped below --min-arabic {min_arabic}")
    return errors


def _maybe_write_world_index(
    iptv_data: dict[str, list[dict[str, Any]]] | None,
    overrides: dict[str, Any],
    args: argparse.Namespace,
) -> None:
    """Optionally build and write compact world-index.json alongside catalog outputs."""
    if iptv_data is None:
        return
    try:
        blocklist = _apply_iptv_blocklist(load_blocklist(overrides), iptv_data)
        world_idx = build_world_index(iptv_data, fetch_world_meta(timeout=max(args.timeout, 15.0)), blocklist)
        write_world_index(world_idx, args.out_dir, args.sync_web_dir)
    except Exception as exc:
        print(f"[warn] world-index.json generation skipped: {exc}", file=sys.stderr)


def main(argv: list[str] | None = None) -> int:
    """CLI entrypoint."""
    args = parse_catalog_args(argv)
    overrides = json.loads(args.overrides.read_text(encoding="utf-8"))
    extra_cfg = _read_optional_json(args.extra_sources)
    packs_cfg = _read_optional_json(args.starter_packs)

    iptv_data: dict[str, list[dict[str, Any]]] | None = None
    if not args.skip_iptv_org:
        try:
            iptv_data = fetch_iptv_org_data(timeout=max(args.timeout, 15.0))
        except Exception as exc:
            print(f"[warn] iptv-org fetch failed, continuing with overrides only: {exc}", file=sys.stderr)

    catalog = build_catalog(
        {**overrides, "_extra_cfg": extra_cfg, "_extra_m3u": args.extra_m3u},
        iptv_data=iptv_data, skip_probe=args.skip_probe, timeout=args.timeout, max_workers=args.workers,
    )
    starter_packs: dict[str, Any] | None = None
    if packs_cfg is not None:
        blocklist = _apply_iptv_blocklist(load_blocklist(overrides), iptv_data)
        logos = _index_logos((iptv_data or {}).get("logos", []))
        starter_packs = build_starter_packs(
            packs_cfg, blocklist, logos,
            lambda batch: _evaluate_all(batch, blocklist, skip_probe=args.skip_probe, timeout=args.timeout, max_workers=args.workers, fetcher=http_fetch),
        )

    floor_errors = validate_catalog_safety_floor(catalog, starter_packs, min_core=args.min_core, min_arabic=args.min_arabic)
    if floor_errors:
        for msg in floor_errors:
            print(f"[error] Catalog safety floor tripped: {msg}", file=sys.stderr)
        return 2

    write_catalog_outputs(catalog, args.out_dir, args.sync_web_dir, starter_packs)
    _maybe_write_world_index(iptv_data, overrides, args)
    stats = catalog["stats"]
    pack_total = starter_packs["stats"]["total_channels"] if starter_packs else 0
    print(
        f"Built catalog: total={stats['total_channels']} native_ok={stats['hls_native_ok']} "
        f"browser_ok={stats['hls_browser_ok']} tizen_ok={stats['hls_tizen_ok']} "
        f"dropped_dead={stats['dropped_dead']} starter_pack_live={pack_total}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
