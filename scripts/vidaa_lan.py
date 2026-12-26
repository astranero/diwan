#!/usr/bin/env python3
"""Read-only Hisense VIDAA DIAL discovery & same-Wi-Fi LAN preview server.

Pure Python stdlib helper (zero external packages, zero undocumented ports):
- Sends standard read-only SSDP M-SEARCH for urn:dial-multiscreen-org:service:dial:1
  and fetches dd.xml from verified RFC1918 LAN devices to identify Hisense VIDAA TVs.
- Serves web/ on the local Wi-Fi with CORS '*' on /data/* and /msx/*,
  Referrer-Policy: strict-origin-when-cross-origin, and dynamic {SERVER} rewriting
  on /msx/start.json and /msx/menu.json.
"""

from __future__ import annotations

import argparse
from dataclasses import asdict, dataclass
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import ipaddress
import json
import math
import os
from pathlib import Path
import posixpath
import re
import socket
import sys
import time
from typing import Any, Callable
from urllib.parse import unquote, urlsplit
import xml.etree.ElementTree as ET

sys.dont_write_bytecode = True

SCRIPT_DIR = Path(__file__).resolve().parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

from http_transport import Fetcher, HttpResponse, USER_AGENT, http_fetch  # noqa: E402
from lan_auth import handle_lan_auth_get, handle_lan_auth_post, should_bypass_hidden_for_honeypot  # noqa: E402
from lan_honeypot import LanBotGuard  # noqa: E402

SSDP_MULTICAST_ADDR = ("239.255.255.250", 1900)
DIAL_SEARCH_TARGET = "urn:dial-multiscreen-org:service:dial:1"
FORBIDDEN_VIDAA_PORTS = frozenset({36669, 38400})
MAX_DIAL_XML_BYTES = 128 * 1024
RFC1918_NETWORKS = (
    ipaddress.IPv4Network("10.0.0.0/8"),
    ipaddress.IPv4Network("172.16.0.0/12"),
    ipaddress.IPv4Network("192.168.0.0/16"),
)
MSX_NAV_PATHS = frozenset({"/msx/start.json", "/msx/menu.json", "/msx/world-regions.json"})
MSX_NAV_URL_RE = re.compile(
    r"^(menu:|content:)?https?://[^/\s]+/msx/([a-z0-9][a-z0-9_-]*)\.json(?:\?.*)?$",
    re.IGNORECASE,
)
SAFE_HOST_RE = re.compile(
    r"^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)*(?::(\d{1,5}))?$"
)
XML_ENTITY_RE = re.compile(r"<!(?:DOCTYPE|ENTITY)\b", re.IGNORECASE)
DIAL_XML_FIELDS = ("friendlyName", "manufacturer", "modelName", "modelNumber", "modelDescription")
CUSTOM_MIME_TYPES = {
    ".js": "application/javascript; charset=utf-8", ".mjs": "application/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8",
    ".webmanifest": "application/manifest+json; charset=utf-8", ".svg": "image/svg+xml",
    ".m3u": "application/vnd.apple.mpegurl; charset=utf-8", ".m3u8": "application/vnd.apple.mpegurl; charset=utf-8",
    ".xml": "application/xml; charset=utf-8", ".woff2": "font/woff2",
}


@dataclass(frozen=True)
class DiscoveredDevice:
    """Normalized read-only DIAL discovery entry."""

    ip: str
    location: str
    friendly_name: str
    manufacturer: str
    model_name: str
    model_number: str
    server_header: str
    is_hisense_vidaa: bool


def _is_private_lan_ip(raw_ip: str) -> bool:
    """Return True when raw_ip is a usable RFC1918 private LAN IPv4 address."""
    try:
        addr = ipaddress.ip_address(raw_ip)
    except ValueError:
        return False
    return isinstance(addr, ipaddress.IPv4Address) and any(addr in net for net in RFC1918_NETWORKS)


def detect_lan_ip(probe_targets: tuple[tuple[str, int], ...] = (SSDP_MULTICAST_ADDR, ("192.0.2.1", 80))) -> str:
    """Detect the Mac's primary LAN IPv4 address via OS route lookup (zero packets sent)."""
    for target in probe_targets:
        sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        try:
            sock.settimeout(0.5)
            sock.connect(target)
            candidate = sock.getsockname()[0]
            if _is_private_lan_ip(candidate):
                return candidate
        except OSError:
            continue
        finally:
            sock.close()
    try:
        fallback = socket.gethostbyname(socket.gethostname())
        if _is_private_lan_ip(fallback):
            return fallback
    except OSError:
        pass
    return "127.0.0.1"


def build_ssdp_msearch_payload(mx: int = 2) -> bytes:
    """Build a standard read-only SSDP M-SEARCH datagram for DIAL discovery."""
    wait_sec = max(1, min(int(mx), 5))
    lines = (
        "M-SEARCH * HTTP/1.1",
        f"HOST: {SSDP_MULTICAST_ADDR[0]}:{SSDP_MULTICAST_ADDR[1]}",
        'MAN: "ssdp:discover"',
        f"MX: {wait_sec}",
        f"ST: {DIAL_SEARCH_TARGET}",
        "",
        "",
    )
    return "\r\n".join(lines).encode("ascii")


def parse_ssdp_response(raw_bytes: bytes) -> dict[str, str]:
    """Parse an SSDP M-SEARCH response packet into lowercased HTTP headers."""
    text = raw_bytes.decode("utf-8", errors="replace")
    lines = [line.strip() for line in text.splitlines() if line.strip()]
    if not lines or not lines[0].upper().startswith("HTTP/1."):
        return {}
    headers: dict[str, str] = {}
    for line in lines[1:]:
        if ":" not in line:
            continue
        name, val = line.split(":", 1)
        headers[name.strip().lower()] = val.strip()
    return headers


def is_safe_lan_dial_url(url: str) -> bool:
    """Allow only HTTP(S) RFC1918 LAN IPv4 URLs without userinfo or undocumented ports."""
    parsed = urlsplit(str(url or "").strip())
    if parsed.scheme.lower() not in {"http", "https"} or not parsed.hostname:
        return False
    if parsed.username is not None or parsed.password is not None:
        return False
    if not _is_private_lan_ip(parsed.hostname):
        return False
    try:
        port = parsed.port
    except ValueError:
        return False
    return port not in FORBIDDEN_VIDAA_PORTS


def fetch_lan_dial_http(url: str, headers: dict[str, str], timeout: float, max_bytes: int) -> HttpResponse:
    """Perform a bounded HTTP(S) GET restricted to safe RFC1918 LAN DIAL URLs across redirects."""
    return http_fetch(url, headers, timeout, max_bytes, url_validator=is_safe_lan_dial_url)


def parse_dial_device_xml(xml_text: str) -> dict[str, str]:
    """Safely parse DIAL dd.xml fields while rejecting DOCTYPE/ENTITY declarations."""
    if not xml_text or XML_ENTITY_RE.search(xml_text):
        return {}
    try:
        root = ET.fromstring(xml_text)
    except ET.ParseError:
        return {}
    wanted = set(DIAL_XML_FIELDS)
    extracted: dict[str, str] = {}
    for elem in root.iter():
        local_name = elem.tag.rsplit("}", 1)[-1]
        if local_name in wanted and local_name not in extracted and elem.text:
            cleaned = elem.text.strip()
            if cleaned:
                extracted[local_name] = cleaned
    return extracted


def _is_hisense_vidaa(meta: dict[str, str], server_header: str) -> bool:
    """Return True when DIAL metadata or SSDP server header identifies Hisense/VIDAA."""
    combined = " ".join([server_header, *meta.values()]).lower()
    return "hisense" in combined or "vidaa" in combined


def fetch_dial_device_info(
    ip: str,
    location: str,
    server_header: str,
    *,
    timeout: float = 2.0,
    fetcher: Fetcher = fetch_lan_dial_http,
) -> DiscoveredDevice | None:
    """Fetch dd.xml from a verified RFC1918 LAN DIAL LOCATION URL."""
    if not is_safe_lan_dial_url(location):
        return None
    meta: dict[str, str] = {}
    try:
        resp = fetcher(location, {"User-Agent": USER_AGENT, "Accept": "application/xml, text/xml"}, timeout, MAX_DIAL_XML_BYTES)
        if resp.status == 200 and is_safe_lan_dial_url(resp.final_url):
            meta = parse_dial_device_xml(resp.body.decode("utf-8", errors="replace"))
    except (OSError, ValueError):
        meta = {}
    return DiscoveredDevice(
        ip=ip,
        location=location,
        friendly_name=meta.get("friendlyName", ""),
        manufacturer=meta.get("manufacturer", ""),
        model_name=meta.get("modelName", ""),
        model_number=meta.get("modelNumber", ""),
        server_header=server_header,
        is_hisense_vidaa=_is_hisense_vidaa(meta, server_header),
    )


def _create_ssdp_socket(lan_ip: str | None) -> socket.socket:
    """Create a UDP socket configured for read-only SSDP multicast discovery."""
    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM, socket.IPPROTO_UDP)
    sock.setsockopt(socket.IPPROTO_IP, socket.IP_MULTICAST_TTL, 2)
    if lan_ip and _is_private_lan_ip(lan_ip):
        try:
            sock.setsockopt(socket.IPPROTO_IP, socket.IP_MULTICAST_IF, socket.inet_aton(lan_ip))
        except OSError:
            pass
    return sock


def _collect_ssdp_responses(sock: Any, payload: bytes, timeout: float) -> list[tuple[str, dict[str, str]]]:
    """Send SSDP M-SEARCH and collect unique (ip, headers) responses within timeout."""
    sock.settimeout(min(max(timeout, 0.2), 0.5))
    sock.sendto(payload, SSDP_MULTICAST_ADDR)
    sock.sendto(payload, SSDP_MULTICAST_ADDR)

    seen_locations: set[str] = set()
    hits: list[tuple[str, dict[str, str]]] = []
    deadline = time.monotonic() + max(timeout, 0.2)
    while time.monotonic() < deadline:
        try:
            raw, addr = sock.recvfrom(4096)
        except socket.timeout:
            continue
        except OSError:
            break
        headers = parse_ssdp_response(raw)
        location = headers.get("location", "")
        if location and location not in seen_locations:
            seen_locations.add(location)
            hits.append((str(addr[0]), headers))
    return hits


def discover_dial_devices(
    *,
    timeout: float = 2.5,
    lan_ip: str | None = None,
    socket_factory: Callable[[str | None], Any] = _create_ssdp_socket,
    fetcher: Fetcher = fetch_lan_dial_http,
) -> list[DiscoveredDevice]:
    """Discover LAN DIAL devices via read-only SSDP M-SEARCH and dd.xml inspection."""
    safe_timeout = min(max(float(timeout), 0.2), 15.0)
    payload = build_ssdp_msearch_payload(mx=max(1, min(int(safe_timeout), 3)))
    sock = socket_factory(lan_ip)
    try:
        hits = _collect_ssdp_responses(sock, payload, safe_timeout)
    except OSError:
        return []
    finally:
        sock.close()

    devices: list[DiscoveredDevice] = []
    for sender_ip, headers in hits:
        dev = fetch_dial_device_info(
            sender_ip,
            headers.get("location", ""),
            headers.get("server", ""),
            timeout=min(safe_timeout, 2.0),
            fetcher=fetcher,
        )
        if dev is not None:
            devices.append(dev)
    return sorted(devices, key=lambda d: (not d.is_hisense_vidaa, d.ip, d.friendly_name))


def sanitize_request_origin(host_header: str | None, fallback_origin: str) -> str:
    """Build a safe http://<host> origin from a validated Host header."""
    raw = str(host_header or "").strip()
    match = SAFE_HOST_RE.match(raw)
    if not match:
        return fallback_origin
    port_str = match.group(1)
    if port_str and not (1 <= int(port_str) <= 65535):
        return fallback_origin
    return f"http://{raw}"


def _rewrite_msx_url(raw_url: str, origin: str) -> str:
    """Rewrite a single MSX navigation URL to the active LAN preview origin."""
    match = MSX_NAV_URL_RE.match(raw_url.strip())
    if not match:
        return raw_url
    prefix = match.group(1) or ""
    page = match.group(2)
    return f"{prefix}{origin}/msx/{page}.json"


def _rewrite_msx_list_field(items: list[Any], field: str, origin: str) -> list[Any]:
    return [
        {**item, field: _rewrite_msx_url(item[field], origin)}
        if isinstance(item, dict) and isinstance(item.get(field), str) else item
        for item in items
    ]


def rewrite_msx_navigation_json(raw_text: str, pathname: str, origin: str) -> str:
    """Dynamically rewrite {SERVER} origins inside MSX navigation JSON documents."""
    try:
        doc = json.loads(raw_text)
    except json.JSONDecodeError:
        return raw_text
    if not isinstance(doc, dict):
        return raw_text
    if pathname == "/msx/start.json" and isinstance(doc.get("parameter"), str):
        doc["parameter"] = _rewrite_msx_url(doc["parameter"], origin)
    elif pathname == "/msx/menu.json" and isinstance(doc.get("menu"), list):
        doc["menu"] = _rewrite_msx_list_field(doc["menu"], "data", origin)
    elif pathname == "/msx/world-regions.json" and isinstance(doc.get("pages"), list):
        for page in doc["pages"]:
            if isinstance(page, dict) and isinstance(page.get("items"), list):
                page["items"] = _rewrite_msx_list_field(page["items"], "action", origin)
    return json.dumps(doc, ensure_ascii=False, indent=2) + "\n"


def normalize_request_path(raw_path: str) -> str:
    """Decode percent-encoding and collapse dot segments/slashes into a canonical POSIX path."""
    decoded = unquote(urlsplit(raw_path).path)
    if "\x00" in decoded:
        return "/_blocked"
    trailing = decoded.endswith("/")
    norm = posixpath.normpath(decoded or "/")
    norm = "/" + norm.lstrip("/")
    if trailing and norm != "/":
        norm += "/"
    return norm


def _is_hidden_path(pathname: str) -> bool:
    """Block dotfiles and Cloudflare Pages internal _headers config from static serving."""
    segments = [seg for seg in pathname.split("/") if seg]
    return any(seg.startswith(".") or seg in {"_headers", "_blocked"} for seg in segments)


def _is_cors_path(pathname: str) -> bool:
    """Return True for canonical /data/* and /msx/* routes requiring CORS '*'."""
    return (pathname.startswith("/data/") or pathname.startswith("/msx/")) and not _is_hidden_path(pathname)


class VidaaLanHandler(SimpleHTTPRequestHandler):
    """Static web/ HTTP handler with VIDAA CORS, Referrer-Policy, and MSX rewrite."""

    extensions_map = {**SimpleHTTPRequestHandler.extensions_map, **CUSTOM_MIME_TYPES}
    web_root: Path = Path(".")
    default_origin: str = "http://127.0.0.1:8080"
    quiet_logs: bool = False
    auth_passphrase: str = ""
    auth_signing_secret: str = ""
    honeypot_guard: LanBotGuard | None = None

    def __init__(self, *args: Any, **kwargs: Any) -> None:
        self._pending_renewal_cookie: str | None = None
        super().__init__(*args, directory=str(self.web_root), **kwargs)

    def _clean_path(self) -> str:
        return normalize_request_path(self.path)

    def end_headers(self) -> None:
        pathname = self._clean_path()
        self.send_header("Referrer-Policy", "strict-origin-when-cross-origin")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        if self._pending_renewal_cookie:
            self.send_header("Set-Cookie", self._pending_renewal_cookie)
            self._pending_renewal_cookie = None
        if self.auth_passphrase and pathname.startswith("/data/"):
            self.send_header("X-KTV-Auth", "active")
        if _is_cors_path(pathname):
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Authorization, X-TV-Sync-Token")
            self.send_header("Cache-Control", "no-cache")
        elif not pathname.startswith(("/assets/fonts/", "/_auth/", "/admin")) and pathname != "/robots.txt":
            self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def list_directory(self, _path: Any) -> None:
        """Disable HTML directory listings on subdirectories without index.html."""
        self.send_error(HTTPStatus.NOT_FOUND, "Directory listing disabled")
        return None

    def _serve_msx_nav(self, head_only: bool) -> bool:
        pathname = self._clean_path()
        if pathname not in MSX_NAV_PATHS:
            return False
        target = (self.web_root / pathname.lstrip("/")).resolve()
        if not target.is_relative_to(self.web_root) or not target.is_file():
            self.send_error(HTTPStatus.NOT_FOUND, "MSX navigation file not found")
            return True
        origin = sanitize_request_origin(self.headers.get("Host"), self.default_origin)
        payload = rewrite_msx_navigation_json(target.read_text(encoding="utf-8"), pathname, origin).encode("utf-8")
        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        if not head_only:
            self.wfile.write(payload)
        return True

    def do_OPTIONS(self) -> None:  # noqa: N802
        if _is_cors_path(self._clean_path()):
            self.send_response(HTTPStatus.NO_CONTENT)
            self.end_headers()
            return
        self.send_response(HTTPStatus.METHOD_NOT_ALLOWED)
        self.send_header("Allow", "GET, HEAD")
        self.end_headers()

    def _serve_get_or_head(self, head_only: bool) -> None:
        pathname = self._clean_path()
        if _is_hidden_path(pathname) and not should_bypass_hidden_for_honeypot(
            pathname, self.auth_passphrase, self.honeypot_guard
        ):
            self.send_error(HTTPStatus.NOT_FOUND, "File not found")
            return
        handled, renewal = handle_lan_auth_get(
            self, pathname, self.auth_passphrase, self.auth_signing_secret, guard=self.honeypot_guard,
        )
        if handled:
            return
        if not head_only:
            self._pending_renewal_cookie = renewal
        if not self._serve_msx_nav(head_only=head_only):
            (super().do_HEAD if head_only else super().do_GET)()

    def do_GET(self) -> None:  # noqa: N802
        self._serve_get_or_head(head_only=False)

    def do_HEAD(self) -> None:  # noqa: N802
        self._serve_get_or_head(head_only=True)

    def do_POST(self) -> None:  # noqa: N802
        pathname = self._clean_path()
        if handle_lan_auth_post(self, pathname, self.auth_passphrase, self.auth_signing_secret, guard=self.honeypot_guard):
            return
        self.send_error(HTTPStatus.METHOD_NOT_ALLOWED, "Method Not Allowed")

    def log_message(self, fmt: str, *args: Any) -> None:
        if not self.quiet_logs:
            super().log_message(fmt, *args)


class ReusableLanServer(ThreadingHTTPServer):
    """ThreadingHTTPServer allowing immediate port reuse across restarts."""
    allow_reuse_address = True


def make_lan_handler(
    web_dir: Path, default_origin: str, *, quiet: bool = False, passphrase: str = "",
    signing_secret: str = "", guard: LanBotGuard | None = None,
) -> type[VidaaLanHandler]:
    """Create a configured VidaaLanHandler bound to web_dir and default_origin."""
    attrs = {
        "web_root": web_dir.resolve(), "default_origin": default_origin, "quiet_logs": quiet,
        "auth_passphrase": passphrase, "auth_signing_secret": signing_secret or passphrase,
        "honeypot_guard": guard if guard is not None else LanBotGuard(),
    }
    return type("ConfiguredVidaaLanHandler", (VidaaLanHandler,), attrs)


@dataclass(frozen=True)
class LanServerOptions:
    """Optional configuration for create_lan_server."""
    lan_ip: str | None = None
    quiet: bool = False
    passphrase: str = ""
    signing_secret: str = ""
    honeypot_enabled: bool = True
    rickroll_url: str = ""


def create_lan_server(
    host: str, port: int, web_dir: Path, *, options: LanServerOptions | None = None,
) -> ReusableLanServer:
    """Create a ReusableLanServer serving web_dir with VIDAA LAN headers."""
    opts = options or LanServerOptions()
    resolved_ip = opts.lan_ip or detect_lan_ip()
    guard = LanBotGuard(enabled=opts.honeypot_enabled, rickroll_url=opts.rickroll_url)
    handler_cls = make_lan_handler(
        web_dir, f"http://{resolved_ip}:{port}", quiet=opts.quiet,
        passphrase=opts.passphrase, signing_secret=opts.signing_secret, guard=guard,
    )
    server = ReusableLanServer((host, port), handler_cls)
    handler_cls.default_origin = f"http://{resolved_ip}:{int(server.server_address[1])}"
    return server


def format_banner(lan_ip: str, port: int, devices: list[DiscoveredDevice], *, discover_only: bool = False) -> str:
    """Format startup discovery summary and ready-to-open TV URLs."""
    lines = [
        "=== Diwan — Hisense VIDAA OS 9.0 Same-Wi-Fi Helper ===",
        f"Local Mac LAN IPv4 : {lan_ip}",
    ]
    if devices:
        lines.append(f"DIAL TVs Found     : {len(devices)}")
        for dev in devices:
            tag = "[Hisense/VIDAA]" if dev.is_hisense_vidaa else "[DIAL]"
            label = dev.friendly_name or dev.model_name or "Unknown TV"
            model = " ".join(p for p in (dev.manufacturer, dev.model_name) if p)
            details = f" ({model})" if model else ""
            lines.append(f"  - {tag} {label}{details} @ {dev.ip}")
    else:
        lines.append("DIAL TVs Found     : none replied (verify TV is powered on & on the same Wi-Fi)")
    if not discover_only:
        base = f"http://{lan_ip}:{port}"
        lines.extend([
            "", f"VIDAA TV Browser   : {base}/", f"Kurdish M3U8       : {base}/data/kurdish.m3u",
            f"All Packs M3U8     : {base}/data/kurdish-plus-free-packs.m3u",
            f"XMLTV EPG          : {base}/data/epg.xml", f"MSX Start JSON     : {base}/msx/start.json",
            f"Safari AirPlay 2   : http://127.0.0.1:{port}/", "",
            "macOS Firewall Note: Allow incoming Python connections so your TV reaches this Mac over Wi-Fi.",
        ])
    return "\n".join(lines)


def _valid_port(raw: str) -> int:
    port = int(raw)
    if not (0 <= port <= 65535):
        raise argparse.ArgumentTypeError(f"port must be 0..65535, got {port}")
    return port


def _valid_timeout(raw: str) -> float:
    val = float(raw)
    if not math.isfinite(val) or not (0.1 <= val <= 15.0):
        raise argparse.ArgumentTypeError(f"timeout must be 0.1..15.0 seconds, got {raw}")
    return val


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    """Parse CLI arguments for scripts/vidaa_lan.py."""
    default_web = Path(__file__).resolve().parent.parent / "web"
    parser = argparse.ArgumentParser(description="Hisense VIDAA read-only SSDP discovery & same-Wi-Fi preview server.")
    parser.add_argument("--discover-only", action="store_true", help="Run read-only SSDP DIAL discovery and exit")
    parser.add_argument("--skip-discover", action="store_true", help="Skip startup SSDP discovery")
    parser.add_argument("--host", default="0.0.0.0", help="Bind address (default: 0.0.0.0 for same-Wi-Fi preview)")
    parser.add_argument("--port", type=_valid_port, default=8080, help="TCP port to listen on (default: 8080)")
    parser.add_argument("--web-dir", type=Path, default=default_web, help="Directory to serve (default: web/)")
    parser.add_argument("--discover-timeout", type=_valid_timeout, default=2.5, help="SSDP wait timeout in seconds")
    parser.add_argument("--passphrase", default="", help="Optional household passphrase (or set ACCESS_PASSPHRASE)")
    parser.add_argument("--json", action="store_true", help="Emit JSON output when used with --discover-only")
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    """CLI entrypoint."""
    args = parse_args(argv)
    lan_ip = detect_lan_ip()
    devices = [] if args.skip_discover else discover_dial_devices(timeout=args.discover_timeout, lan_ip=lan_ip)
    if args.discover_only:
        out = json.dumps({"lan_ip": lan_ip, "devices": [asdict(d) for d in devices]}, ensure_ascii=False, indent=2) if args.json else format_banner(lan_ip, args.port, devices, discover_only=True)
        print(out)
        return 0
    web_dir = args.web_dir.resolve()
    if not web_dir.is_dir():
        raise FileNotFoundError(f"web directory does not exist: {web_dir}")
    advertised_host = lan_ip if args.host in {"0.0.0.0", "", "::"} else args.host
    passphrase = args.passphrase or os.environ.get("ACCESS_PASSPHRASE", "")
    signing_secret = os.environ.get("SESSION_SIGNING_SECRET", "") or passphrase
    opts = LanServerOptions(
        lan_ip=advertised_host, passphrase=passphrase, signing_secret=signing_secret,
        honeypot_enabled=os.environ.get("HONEYPOT_ENABLED", "1").strip() != "0",
        rickroll_url=os.environ.get("RICKROLL_URL", ""),
    )
    server = create_lan_server(args.host, args.port, web_dir, options=opts)
    print(format_banner(advertised_host, int(server.server_address[1]), devices, discover_only=False), flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nStopped VIDAA LAN preview server.")
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
