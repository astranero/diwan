"""Stateless HLS playlist parsing, codec inspection, and blocklist helpers.

Pure Python stdlib utilities with zero network I/O, imported and re-exported
by scripts/hls_probe.py.
"""

from __future__ import annotations

from dataclasses import dataclass, field
import re
import sys
from typing import Any
from urllib.parse import urljoin, urlsplit, urlunsplit

sys.dont_write_bytecode = True

HLS_ATTR_RE = re.compile(r'([A-Z0-9-]+)=("([^"]*)"|([^,]*))')


@dataclass(frozen=True)
class MasterVariant:
    """Parsed #EXT-X-STREAM-INF entry from an HLS master playlist."""

    bandwidth: int
    url: str
    codecs: tuple[str, ...] = ()
    audio_group: str = ""


@dataclass
class Blocklist:
    """Blocklist and HTTPS-upgrade rules loaded from config/overrides.json."""

    channel_ids: set[str] = field(default_factory=set)
    channel_id_suffixes: tuple[str, ...] = ()
    host_suffixes: tuple[str, ...] = ()
    url_substrings: tuple[str, ...] = ()
    https_upgrade_hosts: set[str] = field(default_factory=set)


def load_blocklist(overrides: dict[str, Any]) -> Blocklist:
    """Parse blocklist and HTTPS upgrade rules from overrides config."""
    raw = overrides.get("blocklist", {})
    return Blocklist(
        channel_ids={item.lower() for item in raw.get("channel_ids", [])},
        channel_id_suffixes=tuple(s.lower() for s in raw.get("channel_id_suffixes", [])),
        host_suffixes=tuple(s.lower() for s in raw.get("host_suffixes", [])),
        url_substrings=tuple(s.lower() for s in raw.get("url_substrings", [])),
        https_upgrade_hosts={h.lower() for h in overrides.get("https_upgrade_hosts", [])},
    )


def is_channel_blocked(channel_id: str, blocklist: Blocklist) -> bool:
    """Return True if a channel ID matches the IRIB/Persian blocklist."""
    lowered = channel_id.strip().lower()
    if not lowered or lowered in blocklist.channel_ids:
        return True
    return any(lowered.endswith(suffix) for suffix in blocklist.channel_id_suffixes)


def is_url_blocked(url: str, blocklist: Blocklist) -> bool:
    """Return True if URL has a disallowed scheme or matches blocklist rules."""
    if not url or not isinstance(url, str):
        return True
    parsed = urlsplit(url.strip())
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        return True
    host = parsed.hostname.lower()
    for suffix in blocklist.host_suffixes:
        clean = suffix.lstrip(".")
        if clean and (host == clean or host.endswith(f".{clean}")):
            return True
    lowered_url = url.lower()
    return any(token in lowered_url for token in blocklist.url_substrings)


def upgrade_https(url: str, blocklist: Blocklist) -> str:
    """Upgrade known HTTP stream hosts (such as Akamai) to HTTPS."""
    parsed = urlsplit(url.strip())
    host = (parsed.hostname or "").lower()
    if parsed.scheme == "http" and host in blocklist.https_upgrade_hosts:
        return urlunsplit(parsed._replace(scheme="https"))
    return url.strip()


def clean_candidate_urls(raw_urls: list[Any], blocklist: Blocklist) -> list[str]:
    """Upgrade supported hosts to HTTPS, enforce blocklist, and deduplicate URLs."""
    cleaned: list[str] = []
    for item in raw_urls:
        if not item:
            continue
        upgraded = upgrade_https(str(item), blocklist)
        if not is_url_blocked(upgraded, blocklist) and upgraded not in cleaned:
            cleaned.append(upgraded)
    return cleaned


def cors_allows_origin(headers: dict[str, str], origin: str) -> bool:
    """Check whether Access-Control-Allow-Origin permits the requested Origin."""
    acao = headers.get("access-control-allow-origin", "").strip()
    return acao == "*" or acao.lower() == origin.lower()


def is_wildcard_cors(headers: dict[str, str]) -> bool:
    """Return True if Access-Control-Allow-Origin is '*'."""
    return headers.get("access-control-allow-origin", "").strip() == "*"


def parse_hls_attrs(attr_str: str) -> dict[str, str]:
    """Parse HLS attribute list key=value pairs."""
    attrs: dict[str, str] = {}
    for match in HLS_ATTR_RE.finditer(attr_str):
        key = match.group(1)
        value = match.group(3) if match.group(3) is not None else (match.group(4) or "")
        attrs[key] = value.strip()
    return attrs


def is_hevc_only_codecs(codecs: tuple[str, ...]) -> bool:
    """Return True when codec list declares HEVC (hvc1/hev1) without H.264 (avc1)."""
    lowered = [c.strip().lower() for c in codecs if c.strip()]
    has_hevc = any(c.startswith(("hvc1", "hev1")) for c in lowered)
    has_avc = any(c.startswith("avc1") for c in lowered)
    return has_hevc and not has_avc


def parse_master_variant_entries(playlist_text: str, base_url: str) -> list[MasterVariant]:
    """Extract MasterVariant entries including bandwidth, codecs, and audio group."""
    variants: list[MasterVariant] = []
    pending: dict[str, str] | None = None
    for raw_line in playlist_text.splitlines():
        line = raw_line.strip()
        if not line:
            continue
        if line.startswith("#EXT-X-STREAM-INF:"):
            pending = parse_hls_attrs(line.split(":", 1)[1])
        elif not line.startswith("#") and pending is not None:
            bw = int(pending["BANDWIDTH"]) if pending.get("BANDWIDTH", "").isdigit() else 0
            codecs = tuple(tok.strip() for tok in pending.get("CODECS", "").split(",") if tok.strip())
            variants.append(MasterVariant(bw, urljoin(base_url, line), codecs, pending.get("AUDIO", "")))
            pending = None
    return variants


def parse_master_variants(playlist_text: str, base_url: str) -> list[tuple[int, str]]:
    """Extract (bandwidth, resolved_url) pairs from an HLS master playlist."""
    return [(item.bandwidth, item.url) for item in parse_master_variant_entries(playlist_text, base_url)]


def parse_audio_renditions(playlist_text: str, base_url: str) -> list[tuple[str, bool, str]]:
    """Extract (group_id, is_default, resolved_uri) for demuxed TYPE=AUDIO renditions."""
    renditions: list[tuple[str, bool, str]] = []
    for raw_line in playlist_text.splitlines():
        line = raw_line.strip()
        if not line.startswith("#EXT-X-MEDIA:"):
            continue
        attrs = parse_hls_attrs(line.split(":", 1)[1])
        if attrs.get("TYPE", "").upper() == "AUDIO" and attrs.get("URI"):
            is_default = attrs.get("DEFAULT", "").upper() == "YES"
            renditions.append((attrs.get("GROUP-ID", ""), is_default, urljoin(base_url, attrs["URI"])))
    return renditions


def parse_media_segments(playlist_text: str, base_url: str) -> list[str]:
    """Extract resolved segment URLs from an HLS media playlist."""
    return [
        urljoin(base_url, raw_line.strip())
        for raw_line in playlist_text.splitlines()
        if raw_line.strip() and not raw_line.strip().startswith("#")
    ]


def select_variant(variants: list[tuple[int, str]]) -> str:
    """Pick a representative HD variant (prefer <= 6 Mbps, else lowest)."""
    under_cap = [item for item in variants if item[0] <= 6_000_000]
    chosen = max(under_cap, key=lambda item: item[0]) if under_cap else min(variants, key=lambda item: item[0])
    return chosen[1]


def select_variant_entry(entries: list[MasterVariant]) -> tuple[MasterVariant, bool]:
    """Prefer H.264-compatible variants; return (chosen_variant, hevc_only)."""
    browser_entries = [item for item in entries if not is_hevc_only_codecs(item.codecs)]
    hevc_only = not browser_entries
    pool = browser_entries if browser_entries else entries
    under_cap = [item for item in pool if item.bandwidth <= 6_000_000]
    chosen = max(under_cap, key=lambda item: item.bandwidth) if under_cap else min(pool, key=lambda item: item.bandwidth)
    return chosen, hevc_only


def select_audio_uri(renditions: list[tuple[str, bool, str]], audio_group: str) -> str | None:
    """Select the matching demuxed audio playlist URI for a video variant."""
    if not renditions:
        return None
    if audio_group:
        matching = [item for item in renditions if item[0] == audio_group]
        if matching:
            defaults = [item for item in matching if item[1]]
            return (defaults[0] if defaults else matching[0])[2]
    defaults = [item for item in renditions if item[1]]
    return defaults[0][2] if defaults else None
