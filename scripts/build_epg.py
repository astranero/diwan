#!/usr/bin/env python3
"""Build bilingual XMLTV EPG (dist/epg.xml and dist/epg.xml.gz).

Pure Python stdlib implementation:
- Fetches live Kurmanji schedule for TRT Kurdi from tv.blue.ch (site_id=619).
- Explicitly rejects dummy tv.blue.ch IDs (235, 236).
- Merges recurring bilingual (ckb / kmr / en) slots from config/schedule.json
  into a rolling 48-hour XMLTV schedule.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
import gzip
import json
from pathlib import Path
import sys
from typing import Any, Callable
import xml.etree.ElementTree as ET

sys.dont_write_bytecode = True

SCRIPT_DIR = Path(__file__).resolve().parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

from cli_common import BuilderCliSpec, FlagSpec, mirror_outputs, positive_int  # noqa: E402
from http_transport import USER_AGENT, http_fetch  # noqa: E402

BLUE_API_TEMPLATE = (
    "https://services.sg1.prd.sctv.ch/catalog/tv/channels/list/"
    "(ids={site_id};start={start};end={end};level=normal)"
)
TRT_KURDI_CHANNEL_ID = "TRTKurdi.tr"
TRT_KURDI_BLUE_SITE_ID = "619"
BLOCKED_BLUE_SITE_IDS = frozenset({"235", "236"})
MAX_EPG_BYTES = 8 * 1024 * 1024


@dataclass(frozen=True)
class Programme:
    """Normalized XMLTV programme entry."""

    channel_id: str
    start_utc: datetime
    stop_utc: datetime
    titles: dict[str, str]
    descriptions: dict[str, str]
    category: str = ""


JsonFetcher = Callable[[str, float], dict[str, Any]]


def format_xmltv_time(dt: datetime) -> str:
    """Format a UTC datetime as XMLTV timestamp YYYYMMDDHHMMSS +0000."""
    return dt.astimezone(timezone.utc).strftime("%Y%m%d%H%M%S +0000")


def parse_iso_utc(raw: str) -> datetime | None:
    """Parse an ISO-8601 UTC timestamp string safely."""
    if not raw or not isinstance(raw, str):
        return None
    try:
        dt = datetime.fromisoformat(raw.strip().replace("Z", "+00:00"))
    except ValueError:
        return None
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def default_json_fetcher(url: str, timeout: float) -> dict[str, Any]:
    """Fetch a JSON document over HTTPS using http.client (no file:// support)."""
    if not url.startswith("https://"):
        raise ValueError(f"Only HTTPS EPG endpoints are permitted: {url}")
    headers = {"User-Agent": USER_AGENT, "Accept": "application/json"}
    resp = http_fetch(url, headers, timeout, MAX_EPG_BYTES)
    if resp.status != 200:
        raise RuntimeError(f"EPG endpoint returned HTTP {resp.status}")
    return json.loads(resp.body.decode("utf-8"))


def fetch_blue_ch_programmes(
    site_id: str,
    channel_id: str,
    *,
    now_utc: datetime,
    hours: int = 48,
    timeout: float = 12.0,
    fetcher: JsonFetcher = default_json_fetcher,
) -> list[Programme]:
    """Fetch and parse live schedule items from tv.blue.ch for a non-blocked site ID."""
    if str(site_id) in BLOCKED_BLUE_SITE_IDS:
        raise ValueError(f"Blocked dummy tv.blue.ch site_id: {site_id}")
    if hours < 1:
        raise ValueError(f"hours must be >= 1, got {hours}")

    window_start = now_utc.astimezone(timezone.utc).replace(minute=0, second=0, microsecond=0)
    window_end = window_start + timedelta(hours=hours)
    url = BLUE_API_TEMPLATE.format(
        site_id=site_id,
        start=window_start.strftime("%Y%m%d%H%M"),
        end=window_end.strftime("%Y%m%d%H%M"),
    )
    payload = fetcher(url, timeout)
    return parse_blue_ch_payload(payload, channel_id)


def parse_blue_ch_payload(payload: dict[str, Any], channel_id: str) -> list[Programme]:
    """Extract Programme records from a tv.blue.ch catalog API payload."""
    channel_nodes = payload.get("Nodes", {}).get("Items", [])
    if not channel_nodes:
        return []
    broadcasts = channel_nodes[0].get("Content", {}).get("Nodes", {}).get("Items", [])
    programmes = [
        prog
        for item in broadcasts
        if (prog := _parse_blue_broadcast(item, channel_id)) is not None
    ]
    programmes.sort(key=lambda p: p.start_utc)
    return programmes


def _extract_broadcast_window(item: dict[str, Any]) -> tuple[datetime, datetime] | None:
    """Extract valid (start_utc, stop_utc) from a broadcast item's Availabilities."""
    avails = item.get("Availabilities") or []
    if not avails:
        return None
    start_dt = parse_iso_utc(avails[0].get("AvailabilityStart", ""))
    stop_dt = parse_iso_utc(avails[0].get("AvailabilityEnd", ""))
    if start_dt is None or stop_dt is None or stop_dt <= start_dt:
        return None
    return start_dt, stop_dt


def _parse_blue_broadcast(item: dict[str, Any], channel_id: str) -> Programme | None:
    """Convert one tv.blue.ch broadcast node into a Programme."""
    window = _extract_broadcast_window(item)
    if window is None:
        return None
    desc_obj = item.get("Content", {}).get("Description") or {}
    title = str(desc_obj.get("Title") or "").strip()
    if not title:
        return None
    lang = str(desc_obj.get("Language") or "kmr").strip() or "kmr"
    summary = str(desc_obj.get("Summary") or desc_obj.get("Subtitle") or "").strip()
    return Programme(
        channel_id=channel_id,
        start_utc=window[0],
        stop_utc=window[1],
        titles={lang: title},
        descriptions={lang: summary} if summary else {},
        category="General",
    )


def _parse_hhmm(raw: str) -> tuple[int, int]:
    """Parse HH:MM time string into (hour, minute)."""
    parts = raw.strip().split(":")
    if len(parts) != 2:
        raise ValueError(f"Invalid HH:MM slot time: {raw}")
    hour, minute = int(parts[0]), int(parts[1])
    if not (0 <= hour <= 23 and 0 <= minute <= 59):
        raise ValueError(f"Out-of-range HH:MM slot time: {raw}")
    return hour, minute


def expand_schedule_slots(
    schedule_cfg: dict[str, Any],
    *,
    now_utc: datetime,
    hours: int = 48,
) -> tuple[dict[str, dict[str, str]], list[Programme]]:
    """Expand recurring local-time slots from schedule.json into rolling UTC Programmes."""
    if hours < 1:
        raise ValueError(f"hours must be >= 1, got {hours}")
    offset_mins = int(schedule_cfg.get("utc_offset_minutes", 180))
    local_tz = timezone(timedelta(minutes=offset_mins))
    window_start = now_utc.astimezone(timezone.utc) - timedelta(hours=12)
    window_end = now_utc.astimezone(timezone.utc) + timedelta(hours=hours)

    local_now = now_utc.astimezone(local_tz)
    base_day = local_now.replace(hour=0, minute=0, second=0, microsecond=0) - timedelta(days=1)
    day_count = (hours // 24) + 3

    channel_names: dict[str, dict[str, str]] = {}
    programmes: list[Programme] = []

    for cid, ch_cfg in schedule_cfg.get("channels", {}).items():
        channel_names[cid] = dict(ch_cfg.get("display_names", {"en": cid}))
        for day_idx in range(day_count):
            day_origin = base_day + timedelta(days=day_idx)
            for slot in ch_cfg.get("slots", []):
                prog = _build_slot_programme(cid, day_origin, slot)
                if prog.stop_utc > window_start and prog.start_utc < window_end:
                    programmes.append(prog)

    programmes.sort(key=lambda p: (p.channel_id, p.start_utc))
    return channel_names, programmes


def _build_slot_programme(cid: str, day_origin: datetime, slot: dict[str, Any]) -> Programme:
    """Build a single Programme instance from a local day origin and HH:MM slot."""
    sh, sm = _parse_hhmm(slot["start"])
    eh, em = _parse_hhmm(slot["end"])
    start_local = day_origin.replace(hour=sh, minute=sm)
    stop_local = day_origin.replace(hour=eh, minute=em)
    if stop_local <= start_local:
        stop_local += timedelta(days=1)
    return Programme(
        channel_id=cid,
        start_utc=start_local.astimezone(timezone.utc),
        stop_utc=stop_local.astimezone(timezone.utc),
        titles={k: str(v) for k, v in (slot.get("title") or {}).items() if v},
        descriptions={k: str(v) for k, v in (slot.get("desc") or {}).items() if v},
        category=str(slot.get("category") or ""),
    )


def _append_programme_element(tv_el: ET.Element, prog: Programme) -> None:
    """Append one <programme> element with multilingual titles and descriptions."""
    prog_el = ET.SubElement(
        tv_el,
        "programme",
        {
            "channel": prog.channel_id,
            "start": format_xmltv_time(prog.start_utc),
            "stop": format_xmltv_time(prog.stop_utc),
        },
    )
    for lang, title in prog.titles.items():
        ET.SubElement(prog_el, "title", {"lang": lang}).text = title
    for lang, desc in prog.descriptions.items():
        ET.SubElement(prog_el, "desc", {"lang": lang}).text = desc
    if prog.category:
        ET.SubElement(prog_el, "category", {"lang": "en"}).text = prog.category


def build_xmltv_document(
    channel_names: dict[str, dict[str, str]],
    programmes: list[Programme],
) -> bytes:
    """Serialize channels and programmes into UTF-8 XMLTV bytes."""
    tv_el = ET.Element(
        "tv",
        {
            "generator-info-name": "kurdish-tv-personal",
            "source-info-name": "tv.blue.ch + personal schedule.json",
        },
    )
    for cid in sorted(channel_names.keys()):
        ch_el = ET.SubElement(tv_el, "channel", {"id": cid})
        for lang, name in channel_names[cid].items():
            ET.SubElement(ch_el, "display-name", {"lang": lang}).text = name
    for prog in sorted(programmes, key=lambda p: (p.channel_id, p.start_utc)):
        _append_programme_element(tv_el, prog)

    ET.indent(tv_el, space="  ")
    return ET.tostring(tv_el, encoding="utf-8", xml_declaration=True) + b"\n"


def write_epg_outputs(xml_bytes: bytes, out_dir: Path, web_data_dir: Path | None = None) -> None:
    """Write dist/epg.xml and dist/epg.xml.gz (and optionally sync to web/data)."""
    out_dir.mkdir(parents=True, exist_ok=True)
    xml_path = out_dir / "epg.xml"
    gz_path = out_dir / "epg.xml.gz"

    xml_path.write_bytes(xml_bytes)
    with gzip.open(gz_path, "wb", compresslevel=6) as gz_file:
        gz_file.write(xml_bytes)
    mirror_outputs((xml_path, gz_path), web_data_dir)


EPG_CLI_SPEC = BuilderCliSpec(
    description="Build Kurdish XMLTV EPG (epg.xml and epg.xml.gz).",
    config_flag="--schedule",
    default_config=Path("config/schedule.json"),
    default_timeout=12.0,
    extra_flags=(
        FlagSpec("--hours", help="Rolling EPG horizon in hours", arg_type=positive_int, default=48),
        FlagSpec("--skip-live-fetch", help="Skip live tv.blue.ch fetch", action="store_true"),
    ),
)
parse_epg_args = EPG_CLI_SPEC.parse


def main(argv: list[str] | None = None) -> int:
    """CLI entrypoint."""
    args = parse_epg_args(argv)
    now_utc = datetime.now(timezone.utc)
    schedule_cfg = json.loads(args.schedule.read_text(encoding="utf-8"))
    channel_names, programmes = expand_schedule_slots(schedule_cfg, now_utc=now_utc, hours=args.hours)

    channel_names.setdefault(
        TRT_KURDI_CHANNEL_ID,
        {"ckb": "تی ئاڕ تی کوردی", "kmr": "TRT Kurdî", "en": "TRT Kurdi"},
    )
    live_count = 0
    if not args.skip_live_fetch:
        try:
            live_progs = fetch_blue_ch_programmes(
                TRT_KURDI_BLUE_SITE_ID,
                TRT_KURDI_CHANNEL_ID,
                now_utc=now_utc,
                hours=args.hours,
                timeout=args.timeout,
            )
            programmes.extend(live_progs)
            live_count = len(live_progs)
        except Exception as exc:
            print(f"[warn] tv.blue.ch fetch failed, continuing with schedule.json: {exc}", file=sys.stderr)

    xml_bytes = build_xmltv_document(channel_names, programmes)
    write_epg_outputs(xml_bytes, args.out_dir, args.sync_web_dir)
    print(f"Built EPG: channels={len(channel_names)} programmes={len(programmes)} live_trt={live_count}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
