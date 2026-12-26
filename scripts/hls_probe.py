"""3-hop HLS stream prober and zero-API-key YouTube Live detector.

Probes HLS streams across 3 hops (master playlist -> HD variant playlist ->
newest live edge segment segs[-1]), verifies demuxed #EXT-X-MEDIA:TYPE=AUDIO
renditions, checks H.264/HEVC codec compatibility, and evaluates both web
Origin and Tizen file:// Origin: null CORS headers.
"""

from __future__ import annotations

from dataclasses import dataclass
import os
from pathlib import Path
import re
import ssl
import sys
import time
from urllib.error import URLError
from urllib.parse import urlsplit

sys.dont_write_bytecode = True

SCRIPT_DIR = Path(__file__).resolve().parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

from hls_parse import (  # noqa: E402
    Blocklist,
    MasterVariant,
    cors_allows_origin,
    is_channel_blocked,
    is_hevc_only_codecs,
    is_url_blocked,
    is_wildcard_cors,
    load_blocklist,
    parse_audio_renditions,
    parse_master_variant_entries,
    parse_master_variants,
    parse_media_segments,
    select_audio_uri,
    select_variant,
    select_variant_entry,
    upgrade_https,
)
from http_transport import Fetcher, HttpResponse, USER_AGENT, http_fetch  # noqa: E402

DEFAULT_ORIGIN = os.environ.get("PROBE_ORIGIN", "https://example.pages.dev")
MAX_PLAYLIST_BYTES = 2 * 1024 * 1024
MAX_SEGMENT_BYTES = 2048
HTML_PREFIXES = (b"<!doctype", b"<html", b"<?xml")
BAD_SEGMENT_EXTS = (".css", ".html", ".htm", ".txt")
BAD_SEGMENT_CONTENT_TYPES = frozenset({
    "text/html",
    "text/css",
    "application/json",
    "text/plain",
    "application/xml",
    "text/xml",
})
YT_CHANNEL_ID_RE = re.compile(r"^UC[A-Za-z0-9_-]{18,32}$")
YT_VIDEO_ID_RE = re.compile(r'"video_id"\s*:\s*"([^"]+)"')
YT_REAL_VID_RE = re.compile(r"^[A-Za-z0-9_-]{11}$")
YT_BOT_MARKERS = ("consent.youtube.com", "unusual traffic", "g-recaptcha")
YT_OFFLINE_MARKERS = ("LIVE_STREAM_OFFLINE", '"status":"UNPLAYABLE"', '"status":"ERROR"')

__all__ = [
    "Blocklist",
    "DEFAULT_ORIGIN",
    "Fetcher",
    "HttpResponse",
    "MasterVariant",
    "ProbeOptions",
    "ProbeResult",
    "USER_AGENT",
    "cors_allows_origin",
    "http_fetch",
    "is_channel_blocked",
    "is_hevc_only_codecs",
    "is_url_blocked",
    "load_blocklist",
    "parse_audio_renditions",
    "parse_master_variant_entries",
    "parse_master_variants",
    "parse_media_segments",
    "probe_hls_stream",
    "probe_youtube_live",
    "select_variant",
    "upgrade_https",
]


@dataclass(frozen=True)
class ProbeResult:
    """Outcome of a 3-hop HLS probe."""

    url: str
    native_ok: bool
    browser_ok: bool
    cors_ok: bool
    status: str
    variant_count: int = 1
    segment_url: str = ""
    detail: str = ""
    tizen_cors_ok: bool = False
    audio_ok: bool = True
    hevc_only: bool = False


@dataclass(frozen=True)
class ProbeOptions:
    """Configuration options for HLS stream probing."""

    origin: str = DEFAULT_ORIGIN
    timeout: float = 8.0
    allow_expired_tls: bool = False
    retries: int = 0
    retry_delay: float = 1.5


@dataclass(frozen=True)
class _ProbeContext:
    """Internal bundled state passed across HLS probe stages."""

    root_url: str
    blocklist: Blocklist
    options: ProbeOptions
    headers: dict[str, str]
    fetcher: Fetcher


@dataclass(frozen=True)
class _MediaPlaylistStage:
    """Resolved media playlist metadata before segment and audio probing."""

    text: str
    url: str
    cors_ok: bool
    https_ok: bool
    variant_count: int
    hevc_only: bool = False
    audio_url: str | None = None
    non_wildcard_urls: tuple[tuple[str, bool], ...] = ()


@dataclass(frozen=True)
class _SegmentOutcome:
    """Outcome of probing a single media segment."""

    ok: bool
    cors_ok: bool
    https_ok: bool
    wildcard_cors: bool
    status: str


@dataclass(frozen=True)
class _AudioOutcome:
    """Outcome of probing an optional demuxed audio rendition."""

    ok: bool
    cors_ok: bool
    https_ok: bool
    non_wildcard_urls: tuple[tuple[str, bool], ...]
    status: str


def _is_expired_tls_error(exc: BaseException) -> bool:
    """Return True if an exception chain indicates an expired/unverified TLS cert."""
    current: BaseException | None = exc
    while current is not None:
        if isinstance(current, ssl.SSLCertVerificationError):
            return True
        if isinstance(current, URLError) and isinstance(current.reason, ssl.SSLCertVerificationError):
            return True
        current = current.__cause__ or current.__context__
    return False


def _fail_probe(
    url: str,
    status: str,
    detail: str = "",
    variant_count: int = 1,
    *,
    audio_ok: bool = True,
    hevc_only: bool = False,
) -> ProbeResult:
    """Create a failing ProbeResult with consistent defaults."""
    return ProbeResult(
        url=url,
        native_ok=False,
        browser_ok=False,
        cors_ok=False,
        status=status,
        variant_count=variant_count,
        detail=detail,
        tizen_cors_ok=False,
        audio_ok=audio_ok,
        hevc_only=hevc_only,
    )


def _fetch_root_playlist(ctx: _ProbeContext) -> tuple[HttpResponse | None, ProbeResult | None]:
    """Fetch initial playlist and classify expired TLS or invalid responses."""
    try:
        resp = ctx.fetcher(ctx.root_url, ctx.headers, ctx.options.timeout, MAX_PLAYLIST_BYTES)
    except Exception as exc:
        if ctx.options.allow_expired_tls and _is_expired_tls_error(exc):
            return None, ProbeResult(
                url=ctx.root_url,
                native_ok=True,
                browser_ok=False,
                cors_ok=False,
                status="expired_tls_native_only",
                detail="Expired TLS cert; use Streamlink --http-no-ssl-verification or VLC",
            )
        return None, _fail_probe(ctx.root_url, "hop1_error", str(exc))
    if is_url_blocked(resp.final_url, ctx.blocklist):
        return None, _fail_probe(ctx.root_url, "hop1_redirect_blocked")
    if resp.status != 200 or b"#EXTM3U" not in resp.body:
        return None, _fail_probe(ctx.root_url, f"hop1_invalid_{resp.status}")
    return resp, None


def _fetch_child_playlist(ctx: _ProbeContext, child_url: str, prefix: str) -> tuple[HttpResponse | None, str]:
    """Fetch a variant or audio media playlist and validate status + #EXTM3U."""
    if is_url_blocked(child_url, ctx.blocklist):
        return None, f"{prefix}_blocked"
    try:
        resp = ctx.fetcher(child_url, ctx.headers, ctx.options.timeout, MAX_PLAYLIST_BYTES)
    except Exception as exc:
        return None, f"{prefix}_error:{exc}"
    if is_url_blocked(resp.final_url, ctx.blocklist):
        return None, f"{prefix}_redirect_blocked"
    if resp.status != 200 or b"#EXTM3U" not in resp.body:
        return None, f"{prefix}_invalid_{resp.status}"
    return resp, "ok"


def _probe_segment(ctx: _ProbeContext, seg_url: str) -> _SegmentOutcome:
    """Fetch the newest media segment (segs[-1]) and verify non-HTML/non-error bytes."""
    path_lower = urlsplit(seg_url).path.lower()
    if any(path_lower.endswith(ext) for ext in BAD_SEGMENT_EXTS):
        return _SegmentOutcome(False, False, False, False, f"rejected_segment_extension:{path_lower}")

    headers = {
        "User-Agent": USER_AGENT,
        "Origin": ctx.options.origin,
        "Range": f"bytes=0-{MAX_SEGMENT_BYTES - 1}",
    }
    resp = ctx.fetcher(seg_url, headers, ctx.options.timeout, MAX_SEGMENT_BYTES)
    if resp.status in (405, 416):
        headers.pop("Range", None)
        resp = ctx.fetcher(seg_url, headers, ctx.options.timeout, MAX_SEGMENT_BYTES)
    if is_url_blocked(resp.final_url, ctx.blocklist):
        return _SegmentOutcome(False, False, False, False, "hop3_redirect_blocked")
    if resp.status not in (200, 206):
        return _SegmentOutcome(False, False, False, False, f"segment_http_{resp.status}")
    ctype = resp.headers.get("content-type", "").split(";")[0].strip().lower()
    if ctype in BAD_SEGMENT_CONTENT_TYPES:
        return _SegmentOutcome(False, False, False, False, f"segment_bad_content_type:{ctype}")
    if not resp.body:
        return _SegmentOutcome(False, False, False, False, "segment_empty")
    head_bytes = resp.body.lstrip()[:16].lower()
    if any(head_bytes.startswith(prefix) for prefix in HTML_PREFIXES):
        return _SegmentOutcome(False, False, False, False, "segment_html_payload")
    seg_https = urlsplit(seg_url).scheme == "https" and urlsplit(resp.final_url).scheme == "https"
    return _SegmentOutcome(
        ok=True,
        cors_ok=cors_allows_origin(resp.headers, ctx.options.origin),
        https_ok=seg_https,
        wildcard_cors=is_wildcard_cors(resp.headers),
        status="ok",
    )


def _decode_playlist_text(body: bytes) -> str:
    """Decode playlist bytes, discarding a partial trailing line if read hit cap."""
    text = body.decode("utf-8", errors="replace")
    if len(body) >= MAX_PLAYLIST_BYTES and not body.endswith((b"\n", b"\r")):
        last_nl = text.rfind("\n")
        return text[:last_nl] if last_nl != -1 else ""
    return text


def _resolve_media_playlist(ctx: _ProbeContext) -> tuple[_MediaPlaylistStage | None, ProbeResult | None]:
    """Resolve root playlist (and variant playlist if master) into media playlist metadata."""
    root_resp, root_err = _fetch_root_playlist(ctx)
    if root_err is not None or root_resp is None:
        return None, root_err

    root_text = _decode_playlist_text(root_resp.body)
    root_cors = cors_allows_origin(root_resp.headers, ctx.options.origin)
    root_https = urlsplit(ctx.root_url).scheme == "https" and urlsplit(root_resp.final_url).scheme == "https"
    non_wild: list[tuple[str, bool]] = [] if is_wildcard_cors(root_resp.headers) else [(ctx.root_url, False)]

    entries = parse_master_variant_entries(root_text, root_resp.final_url)
    if not entries:
        return _MediaPlaylistStage(
            root_text, root_resp.final_url, root_cors, root_https, 1, False, None, tuple(non_wild)
        ), None

    chosen, hevc_only = select_variant_entry(entries)
    audio_url = select_audio_uri(parse_audio_renditions(root_text, root_resp.final_url), chosen.audio_group)
    child_resp, child_status = _fetch_child_playlist(ctx, chosen.url, "hop2")
    if child_resp is None:
        err_code, _, err_detail = child_status.partition(":")
        return None, _fail_probe(ctx.root_url, err_code, err_detail, len(entries), hevc_only=hevc_only)

    child_text = _decode_playlist_text(child_resp.body)
    child_cors = cors_allows_origin(child_resp.headers, ctx.options.origin)
    child_https = urlsplit(chosen.url).scheme == "https" and urlsplit(child_resp.final_url).scheme == "https"
    if not is_wildcard_cors(child_resp.headers):
        non_wild.append((chosen.url, False))
    stage = _MediaPlaylistStage(
        text=child_text,
        url=child_resp.final_url,
        cors_ok=root_cors and child_cors,
        https_ok=root_https and child_https,
        variant_count=len(entries),
        hevc_only=hevc_only,
        audio_url=audio_url,
        non_wildcard_urls=tuple(non_wild),
    )
    return stage, None


def _probe_demuxed_audio(ctx: _ProbeContext, audio_url: str | None) -> _AudioOutcome:
    """Verify demuxed #EXT-X-MEDIA:TYPE=AUDIO playlist and latest audio segment."""
    if not audio_url:
        return _AudioOutcome(True, True, True, (), "ok")
    resp, status = _fetch_child_playlist(ctx, audio_url, "audio_hop2")
    if resp is None:
        return _AudioOutcome(False, False, False, (), status)
    non_wild: list[tuple[str, bool]] = [] if is_wildcard_cors(resp.headers) else [(audio_url, False)]
    audio_segs = parse_media_segments(_decode_playlist_text(resp.body), resp.final_url)
    if not audio_segs:
        return _AudioOutcome(False, False, False, tuple(non_wild), "audio_no_segments")
    latest_audio = audio_segs[-1]
    if is_url_blocked(latest_audio, ctx.blocklist):
        return _AudioOutcome(False, False, False, tuple(non_wild), "audio_hop3_blocked")
    try:
        seg_res = _probe_segment(ctx, latest_audio)
    except Exception as exc:
        return _AudioOutcome(False, False, False, tuple(non_wild), f"audio_hop3_error:{exc}")
    if not seg_res.ok:
        return _AudioOutcome(False, False, False, tuple(non_wild), f"audio_{seg_res.status}")
    if not seg_res.wildcard_cors:
        non_wild.append((latest_audio, True))
    pl_cors = cors_allows_origin(resp.headers, ctx.options.origin)
    pl_https = urlsplit(audio_url).scheme == "https" and urlsplit(resp.final_url).scheme == "https"
    return _AudioOutcome(True, pl_cors and seg_res.cors_ok, pl_https and seg_res.https_ok, tuple(non_wild), "ok")


def _probe_origin_null(ctx: _ProbeContext, targets: list[tuple[str, bool]]) -> bool:
    """Confirm Origin: null CORS compatibility for Tizen file:// WebViews."""
    for target_url, is_segment in targets:
        headers = {"User-Agent": USER_AGENT, "Origin": "null"}
        limit = MAX_SEGMENT_BYTES if is_segment else MAX_PLAYLIST_BYTES
        if is_segment:
            headers["Range"] = f"bytes=0-{MAX_SEGMENT_BYTES - 1}"
        try:
            resp = ctx.fetcher(target_url, headers, ctx.options.timeout, limit)
            if is_segment and resp.status in (405, 416):
                headers.pop("Range", None)
                resp = ctx.fetcher(target_url, headers, ctx.options.timeout, limit)
        except Exception:
            return False
        if resp.status not in (200, 206) or not cors_allows_origin(resp.headers, "null"):
            return False
    return True


def _finalize_segment_probe(
    ctx: _ProbeContext,
    stage: _MediaPlaylistStage,
    latest_seg: str,
    seg_res: _SegmentOutcome,
) -> ProbeResult:
    """Combine video segment, demuxed audio, and Tizen Origin: null results."""
    audio_res = _probe_demuxed_audio(ctx, stage.audio_url)
    if not audio_res.ok:
        err_code, _, err_detail = audio_res.status.partition(":")
        return _fail_probe(
            ctx.root_url,
            err_code,
            err_detail or err_code,
            stage.variant_count,
            audio_ok=False,
            hevc_only=stage.hevc_only,
        )

    all_cors = all((stage.cors_ok, seg_res.cors_ok, audio_res.cors_ok))
    all_https = all((stage.https_ok, seg_res.https_ok, audio_res.https_ok))
    browser_ok = all((all_cors, all_https, not stage.hevc_only))
    non_wild = [*stage.non_wildcard_urls, *audio_res.non_wildcard_urls]
    if not seg_res.wildcard_cors:
        non_wild.append((latest_seg, True))
    tizen_cors_ok = browser_ok and (not non_wild or _probe_origin_null(ctx, non_wild))

    return ProbeResult(
        url=ctx.root_url,
        native_ok=True,
        browser_ok=browser_ok,
        cors_ok=all_cors,
        status="ok",
        variant_count=stage.variant_count,
        segment_url=latest_seg,
        detail="hevc_only_codec" if stage.hevc_only else "",
        tizen_cors_ok=tizen_cors_ok,
        audio_ok=True,
        hevc_only=stage.hevc_only,
    )


def _evaluate_latest_segment(ctx: _ProbeContext, stage: _MediaPlaylistStage, latest_seg: str) -> ProbeResult:
    """Validate and fetch the newest live edge segment segs[-1]."""
    if is_url_blocked(latest_seg, ctx.blocklist):
        return _fail_probe(ctx.root_url, "hop3_blocked", variant_count=stage.variant_count, hevc_only=stage.hevc_only)
    try:
        seg_res = _probe_segment(ctx, latest_seg)
    except Exception as exc:
        return _fail_probe(ctx.root_url, "hop3_error", str(exc), stage.variant_count, hevc_only=stage.hevc_only)
    if not seg_res.ok:
        return _fail_probe(ctx.root_url, seg_res.status, seg_res.status, stage.variant_count, hevc_only=stage.hevc_only)
    return _finalize_segment_probe(ctx, stage, latest_seg, seg_res)


NON_RETRYABLE_PROBE_STATUSES = frozenset({"blocked", "hop2_blocked", "hop3_blocked", "expired_tls"})


def _run_single_hls_probe(url: str, blocklist: Blocklist, opts: ProbeOptions, fetcher: Fetcher) -> ProbeResult:
    """Execute one 3-hop HLS probe attempt."""
    ctx = _ProbeContext(
        root_url=url,
        blocklist=blocklist,
        options=opts,
        headers={"User-Agent": USER_AGENT, "Origin": opts.origin},
        fetcher=fetcher,
    )
    stage, early = _resolve_media_playlist(ctx)
    if early is not None or stage is None:
        return early or _fail_probe(url, "hop1_error")

    segments = parse_media_segments(stage.text, stage.url)
    if not segments:
        return _fail_probe(url, "no_segments", variant_count=stage.variant_count, hevc_only=stage.hevc_only)
    return _evaluate_latest_segment(ctx, stage, segments[-1])


def probe_hls_stream(
    url: str,
    blocklist: Blocklist,
    *,
    options: ProbeOptions | None = None,
    fetcher: Fetcher = http_fetch,
) -> ProbeResult:
    """Run a 3-hop HLS probe with optional bounded retries on transient failures."""
    if is_url_blocked(url, blocklist):
        return _fail_probe(url, "blocked")

    opts = options or ProbeOptions()
    attempts = max(1, 1 + int(opts.retries))
    result = _fail_probe(url, "hop1_error")
    for attempt in range(attempts):
        result = _run_single_hls_probe(url, blocklist, opts, fetcher)
        if result.native_ok or result.status in NON_RETRYABLE_PROBE_STATUSES or attempt + 1 >= attempts:
            return result
        if opts.retry_delay > 0:
            time.sleep(opts.retry_delay)
    return result


def probe_youtube_live(
    channel_id: str,
    *,
    timeout: float = 8.0,
    fetcher: Fetcher = http_fetch,
) -> str:
    """Zero-API-key YouTube live detector returning 'live', 'offline', or 'unknown'."""
    cid = (channel_id or "").strip()
    if not YT_CHANNEL_ID_RE.match(cid):
        return "offline"
    url = f"https://www.youtube.com/embed/live_stream?channel={cid}"
    headers = {
        "User-Agent": (
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
            "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36"
        ),
        "Accept-Language": "en-US,en;q=0.9",
        "Referer": f"{DEFAULT_ORIGIN}/",
    }
    try:
        resp = fetcher(url, headers, timeout, MAX_PLAYLIST_BYTES)
    except Exception:
        return "unknown"
    if resp.status != 200:
        return "unknown"
    body = resp.body.decode("utf-8", errors="replace")
    lowered = body.lower()
    if any(marker in lowered for marker in YT_BOT_MARKERS):
        return "unknown"
    match = YT_VIDEO_ID_RE.search(body)
    if not match:
        return "unknown"
    vid = match.group(1).strip()
    if vid == "live_stream" or any(marker in body for marker in YT_OFFLINE_MARKERS):
        return "offline"
    return "live" if YT_REAL_VID_RE.match(vid) else "unknown"
