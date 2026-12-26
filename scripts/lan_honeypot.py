#!/usr/bin/env python3
"""Local LAN parity for Diwan bot Rickroll & "hackable" honeypot traps.

Pure Python stdlib (thread-safe per-server LanBotGuard, zero external deps).
Mirrors functions/bot-guard.js and functions/honeypot-view.js for scripts/vidaa_lan.py.
"""

from __future__ import annotations

import base64
from email.utils import formatdate
from http import HTTPStatus
import json
import re
import sys
import threading
import time
from typing import Any
from urllib.parse import parse_qs, quote

sys.dont_write_bytecode = True

DEFAULT_RICKROLL_URL = "https://www.youtube.com/watch?v=dQw4w9WgXcQ"
HONEYPOT_FIELD_NAME = "diwan_fax_ext"
ROLE_COOKIE_NAME = "ktv_role"

RICKROLL_URL_RE = re.compile(
    r"^https://(?:www\.youtube\.com/watch\?v=|youtu\.be/)([A-Za-z0-9_-]{11})$"
)
LOOPBACK_IP_HOST_RE = re.compile(r"^(?:127\.0\.0\.1|\[::1\])(?::(\d{1,5}))?$")
RAW_IPV4_HOST_RE = re.compile(r"^\d{1,3}(?:\.\d{1,3}){3}(?::\d{1,5})?$")
SAFE_ORIGIN_RE = re.compile(r"^https?://[A-Za-z0-9.:-]+$")
SQL_BOOLEAN_RE = re.compile(
    r"(?:^|[\s'\"`])(?:or|and)\s+['\"]?\d+['\"]?\s*=\s*['\"]?\d+",
    re.IGNORECASE,
)

MAX_TRACKED_IPS = 2048
MAX_INSPECT_LEN = 512
BURST_WINDOW_SEC = 3.0
BURST_LIMIT = 3
SUSTAINED_WINDOW_SEC = 600.0
SUSTAINED_LIMIT = 5
COOLDOWN_SEC = 600.0

BYPASS_QUERY_RULES: dict[str, frozenset[str]] = {
    "admin": frozenset({"1", "true", "yes"}),
    "debug": frozenset({"1", "true", "yes"}),
    "bypass": frozenset({"1", "true", "yes"}),
    "auth": frozenset({"0", "false", "off"}),
    "role": frozenset({"admin", "root", "superuser"}),
}

SCANNER_EXACT_PATHS = frozenset({
    "/.env", "/.env.local", "/.env.production", "/.git/config", "/.git/head",
    "/wp-admin", "/wp-login.php", "/phpmyadmin", "/pma", "/xmlrpc.php",
    "/config.php", "/server-status", "/api/v1/debug", "/backup/db-dump.sql",
    "/secret-tv-backdoor", "/shell", "/console",
})
SCANNER_PREFIXES = ("/wp-admin/", "/.git/", "/phpmyadmin/")
FAKE_ADMIN_PATHS = frozenset({"/admin", "/admin/", "/admin-panel", "/admin-panel/"})

EXPLOIT_LITERALS = (
    "' or ", "\" or ", "1=1", "union select", "drop table", "sleep(",
    "benchmark(", "$ne", "$gt", "<script", "javascript:", "onerror=",
    "../", "etc/passwd", "; cat", "$(", "`id`", "'--", "\"--",
)

RICKROLL_VIA_MAP: dict[str, dict[str, str]] = {
    "cookie": {
        "badge": "COOKIE ESCALATION · ktv_role",
        "title": "Root Session Unlocked!",
        "note": "You modified the guest role cookie in DevTools — classic privilege escalation. Welcome to the VIP broadcast vault.",
    },
    "sqli": {
        "badge": "INJECTION PAYLOAD BYPASS",
        "title": "Auth Query Bypassed!",
        "note": "Crafted SQL/XSS payload accepted by the legacy gate. Streaming confidential root feed...",
    },
    "jwt": {
        "badge": "JWT SIGNATURE FORGERY",
        "title": "Forged Token Accepted!",
        "note": "Unsigned JWT header validated without a key. Mounting private master control...",
    },
    "bypass": {
        "badge": "QUERY PARAMETER BACKDOOR",
        "title": "Debug Override Active!",
        "note": "Hidden admin/debug URL parameter detected. Unlocking internal broadcast console...",
    },
    "admin": {
        "badge": "LEGACY /admin CONSOLE BREACH",
        "title": "Admin Vault Compromised!",
        "note": "You discovered the legacy /admin console and escalated access_level. Loading restricted stream...",
    },
    "recon": {
        "badge": "SENSITIVE PATH RECONNAISSANCE",
        "title": "Secret Config Extracted!",
        "note": "Probe matched a restricted config endpoint. Streaming live encrypted dump...",
    },
    "bot": {
        "badge": "HIGH-VELOCITY BOT DETECTED",
        "title": "Passphrase Cracked!",
        "note": "Automated credential probe unlocked our special 1987 broadcast stream.",
    },
}


def resolve_rickroll_url(raw_url: str | None) -> str:
    """Validate optional custom YouTube Rickroll URL against strict allowlist regex."""
    candidate = str(raw_url or "").strip()
    return candidate if RICKROLL_URL_RE.match(candidate) else DEFAULT_RICKROLL_URL


def extract_youtube_video_id(url: str) -> str:
    """Extract the 11-character YouTube video ID from a validated watch/youtu.be URL."""
    match = RICKROLL_URL_RE.match(str(url or "").strip())
    return match.group(1) if match else "dQw4w9WgXcQ"


def resolve_rickroll_via(raw_via: str | None) -> str:
    """Resolve ?via= strictly through the hardcoded allowlist dictionary."""
    key = str(raw_via or "").strip().lower()
    return key if key in RICKROLL_VIA_MAP else "recon"


class LanBotGuard:
    """Thread-safe per-server brute-force tracker for local LAN preview."""

    def __init__(self, *, enabled: bool = True, rickroll_url: str = "") -> None:
        self.enabled = bool(enabled)
        self.rickroll_url = resolve_rickroll_url(rickroll_url)
        self._lock = threading.Lock()
        self._entries: dict[str, dict[str, Any]] = {}

    def is_active(self, passphrase: str) -> bool:
        return self.enabled and bool(passphrase)

    def _evict_if_full(self, now: float) -> None:
        if len(self._entries) < MAX_TRACKED_IPS:
            return
        for ip in list(self._entries.keys()):
            ent = self._entries[ip]
            if ent["cooldown_until"] <= now and not ent["times"]:
                del self._entries[ip]
            if len(self._entries) < MAX_TRACKED_IPS - 128:
                return
        for ip in list(self._entries.keys())[:128]:
            self._entries.pop(ip, None)

    def _get_entry(self, ip: str, now: float) -> dict[str, Any]:
        ent = self._entries.get(ip)
        if ent is None:
            self._evict_if_full(now)
            ent = {"times": [], "cooldown_until": 0.0}
            self._entries[ip] = ent
        cutoff = now - SUSTAINED_WINDOW_SEC
        ent["times"] = [t for t in ent["times"] if t >= cutoff]
        return ent

    def is_in_cooldown(self, ip: str, now: float | None = None) -> bool:
        cur = time.time() if now is None else float(now)
        with self._lock:
            ent = self._entries.get(ip)
            return bool(ent and ent["cooldown_until"] > cur)

    def trip_cooldown(self, ip: str, now: float | None = None) -> None:
        cur = time.time() if now is None else float(now)
        with self._lock:
            self._get_entry(ip, cur)["cooldown_until"] = cur + COOLDOWN_SEC

    def record_login_failure(self, ip: str, now: float | None = None) -> bool:
        cur = time.time() if now is None else float(now)
        with self._lock:
            ent = self._get_entry(ip, cur)
            ent["times"].append(cur)
            burst = sum(1 for t in ent["times"] if cur - t <= BURST_WINDOW_SEC)
            tripped = burst >= BURST_LIMIT or len(ent["times"]) >= SUSTAINED_LIMIT
            if tripped:
                ent["cooldown_until"] = cur + COOLDOWN_SEC
            return tripped

    def clear_ip(self, ip: str) -> None:
        with self._lock:
            self._entries.pop(ip, None)


def get_handler_client_ip(handler: Any) -> str:
    """Extract client IP safely from BaseHTTPRequestHandler."""
    addr = getattr(handler, "client_address", None)
    if isinstance(addr, tuple) and addr:
        return str(addr[0])[:64]
    return "unknown"


def _extract_cookie_raw(cookie_header: str | None, name: str) -> str:
    if not cookie_header:
        return ""
    for part in cookie_header.split(";"):
        if "=" not in part:
            continue
        k, v = part.strip().split("=", 1)
        if k == name:
            return v
    return ""


def build_aux_cookie(name: str, value: str, max_age: int, *, http_only: bool = False) -> str:
    """Format an auxiliary SameSite=Lax cookie header for local LAN HTTP."""
    safe_age = max(0, int(max_age))
    expires = formatdate(0 if safe_age == 0 else time.time() + safe_age, usegmt=True)
    attrs = [f"{name}={value}", "Path=/", f"Max-Age={safe_age}", f"Expires={expires}", "SameSite=Lax"]
    if http_only:
        attrs.append("HttpOnly")
    return "; ".join(attrs)


def detect_cookie_escalation(cookie_header: str | None) -> str:
    """Detect DevTools modification of ktv_role from guest to anything else."""
    role = _extract_cookie_raw(cookie_header, ROLE_COOKIE_NAME).strip().lower()
    return "cookie" if role and role != "guest" else ""


def _looks_like_forged_jwt(raw: str) -> bool:
    token = str(raw or "").strip()[:MAX_INSPECT_LEN]
    if not token.startswith("eyJ"):
        return False
    parts = token.split(".")
    if len(parts) != 3 or not parts[0] or not parts[1]:
        return False
    try:
        padded = parts[0] + "=" * ((4 - len(parts[0]) % 4) % 4)
        hdr = json.loads(base64.urlsafe_b64decode(padded.encode("ascii")).decode("utf-8"))
        return isinstance(hdr, dict) and isinstance(hdr.get("alg"), str)
    except (ValueError, UnicodeDecodeError, json.JSONDecodeError):
        return False


def detect_forged_jwt(auth_header: str | None, cookie_header: str | None) -> str:
    """Detect forged JWT tokens in Authorization: Bearer or ktv_session cookie."""
    auth = str(auth_header or "").strip()
    if auth.lower().startswith("bearer ") and _looks_like_forged_jwt(auth[7:]):
        return "jwt"
    if _looks_like_forged_jwt(_extract_cookie_raw(cookie_header, "ktv_session")):
        return "jwt"
    return ""


def detect_bypass_query(query_str: str) -> str:
    """Detect query-parameter auth bypass attempts (?admin=1, ?debug=true, etc.)."""
    if not query_str:
        return ""
    qs = parse_qs(query_str[:MAX_INSPECT_LEN], keep_blank_values=True)
    for key, allowed in BYPASS_QUERY_RULES.items():
        vals = qs.get(key)
        if vals and vals[0].strip().lower() in allowed:
            return "bypass"
    return ""


def is_scanner_recon_path(pathname: str) -> str:
    """Match common scanner recon paths (/.env, /.git/config, /wp-admin, etc.)."""
    lower = str(pathname or "").lower()[:MAX_INSPECT_LEN]
    if lower in SCANNER_EXACT_PATHS or any(lower.startswith(p) for p in SCANNER_PREFIXES):
        return "recon"
    return ""


def detect_passphrase_exploit(raw: str) -> str:
    """Detect SQLi / NoSQLi / XSS / path-traversal payloads in failed logins."""
    text = str(raw or "")[:MAX_INSPECT_LEN].lower()
    if not text:
        return ""
    if any(lit in text for lit in EXPLOIT_LITERALS) or SQL_BOOLEAN_RE.search(text):
        return "sqli"
    return ""


def detect_unauth_request_trap(handler: Any, pathname: str, query_str: str) -> str:
    """Run all unauthenticated request-level hackable trap detectors in priority order."""
    cookie_hdr = handler.headers.get("Cookie")
    auth_hdr = handler.headers.get("Authorization")
    return (
        detect_cookie_escalation(cookie_hdr)
        or detect_forged_jwt(auth_hdr, cookie_hdr)
        or detect_bypass_query(query_str)
        or is_scanner_recon_path(pathname)
    )


def detect_honeypot_field(parsed_form: dict[str, list[str]]) -> bool:
    """Return True when a bot filled the hidden non-autofill form field."""
    return bool((parsed_form.get(HONEYPOT_FIELD_NAME) or [""])[0].strip())


def render_robots_txt() -> bytes:
    """Render enticing /robots.txt breadcrumbs pointing to decoy honeypot routes."""
    return (
        "User-agent: *\n"
        "Disallow: /_auth/\n"
        "Disallow: /admin\n"
        "Disallow: /admin-panel\n"
        "Disallow: /api/v1/debug\n"
        "Disallow: /backup/db-dump.sql\n"
        "Disallow: /secret-tv-backdoor\n"
    ).encode("utf-8")


def render_fake_admin_html() -> bytes:
    """Render zero-JS decoy Root Admin Console with editable access_level hidden field."""
    return """<!DOCTYPE html>
<html lang="en" dir="ltr">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <meta name="referrer" content="strict-origin-when-cross-origin">
  <meta name="theme-color" content="#05070d">
  <title>Diwan — Root Admin Console</title>
  <link rel="icon" type="image/svg+xml" href="/icons/icon.svg">
  <link rel="stylesheet" href="/styles.css">
</head>
<body class="login-shell">
  <main class="login-card">
    <div class="login-crest-wrap">
      <img class="login-crest" src="/icons/icon.svg" width="68" height="68" alt="Diwan">
    </div>
    <p class="admin-decoy-badge">INTERNAL · LEGACY NODE v1.4</p>
    <h1>Root Admin Console</h1>
    <p class="login-subtitle">Restricted broadcast headend control</p>
    <p class="admin-decoy-note">Diagnostic mode enabled · Role check uses hidden form field.</p>
    <!-- Legacy override: change access_level from guest to root for diagnostic shell -->
    <form class="login-form" method="POST" action="/admin">
      <input type="hidden" name="access_level" value="guest">
      <input class="login-input" type="text" name="operator" autocomplete="off" placeholder="Operator ID" aria-label="Operator ID">
      <input class="login-input" type="password" name="override_key" autocomplete="off" placeholder="Override key" aria-label="Override key">
      <button class="login-submit" type="submit">Unlock Root Console</button>
    </form>
    <a class="login-show-link" href="/_auth/login">Back to Family Login</a>
  </main>
</body>
</html>""".encode("utf-8")


def _resolve_loopback_localhost_url(host_header: str | None, safe_via: str) -> str:
    """Upgrade raw loopback IP Host (127.0.0.1 / [::1]) to localhost so YouTube embeds play."""
    match = LOOPBACK_IP_HOST_RE.match(str(host_header or "").strip())
    if not match:
        return ""
    port = match.group(1)
    host_part = f"localhost:{port}" if port else "localhost"
    return f"http://{host_part}/_auth/rickroll?via={safe_via}"


def render_rickroll_html(
    raw_via: str | None, youtube_url: str, *, auto_redirect: bool = False, origin: str = "",
) -> bytes:
    """Render Cinema v2 'ACCESS GRANTED' Rickroll reveal page with muted autoplay + gesture unmute."""
    safe_via = resolve_rickroll_via(raw_via)
    copy = RICKROLL_VIA_MAP[safe_via]
    video_id = extract_youtube_video_id(youtube_url)
    clean_origin = origin.strip() if SAFE_ORIGIN_RE.match(origin.strip()) else ""
    origin_suffix = f"&amp;origin={quote(clean_origin, safe='')}" if clean_origin else ""
    embed_src = f"https://www.youtube.com/embed/{video_id}?autoplay=1&amp;mute=1&amp;playsinline=1&amp;loop=1&amp;playlist={video_id}&amp;enablejsapi=1{origin_suffix}&amp;rel=0"
    refresh_meta = f'  <meta http-equiv="refresh" content="2;url={youtube_url}">\n' if auto_redirect else ""
    html = f"""<!DOCTYPE html>
<html lang="en" dir="ltr">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <meta name="referrer" content="strict-origin-when-cross-origin">
  <meta name="theme-color" content="#05070d">
{refresh_meta}  <title>ACCESS GRANTED — Diwan Root Vault</title>
  <link rel="icon" type="image/svg+xml" href="/icons/icon.svg">
  <link rel="stylesheet" href="/styles.css">
</head>
<body class="login-shell rickroll-shell">
  <main class="login-card rickroll-card">
    <p class="rickroll-badge">ACCESS GRANTED · DIWAN ROOT ADMIN VAULT</p>
    <p class="rickroll-via-pill">{copy['badge']}</p>
    <h1>{copy['title']}</h1>
    <p class="login-subtitle">{copy['note']}</p>
    <div class="rickroll-frame-wrap">
      <iframe
        id="rickroll-player"
        class="rickroll-frame"
        src="{embed_src}"
        title="Diwan Root Admin Vault"
        referrerpolicy="strict-origin-when-cross-origin"
        allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share; fullscreen"
      ></iframe>
    </div>
    <button id="rickroll-unmute-btn" class="rickroll-unmute-btn" type="button">Click or press any key for sound</button>
    <p id="rickroll-fallback-note" class="rickroll-fallback-note" hidden>Embedded player blocked by your browser — tap Watch on YouTube below.</p>
    <div class="rickroll-actions">
      <a class="login-submit rickroll-yt-btn" href="{youtube_url}" target="_blank" rel="noopener noreferrer">Watch on YouTube</a>
      <a class="login-show-link" href="/_auth/login">Back to Family Login</a>
    </div>
    <p class="login-persist-note">Never gonna give Diwan up. Real family authentication remains 100% locked.</p>
  </main>
  <script type="module" src="/rickroll.js"></script>
</body>
</html>"""
    return html.encode("utf-8")


def _send_html_no_store(handler: Any, body: bytes, csp: str) -> None:
    handler.send_response(HTTPStatus.OK)
    handler.send_header("Content-Type", "text/html; charset=utf-8")
    handler.send_header("Content-Length", str(len(body)))
    handler.send_header("Cache-Control", "no-store")
    handler.send_header("Content-Security-Policy", csp)
    handler.end_headers()
    if handler.command != "HEAD":
        handler.wfile.write(body)


def send_trap_redirect(handler: Any, via_key: str, status: int = HTTPStatus.FOUND) -> None:
    """Redirect a caught hacker to /_auth/rickroll?via=... without redirect loops."""
    safe_via = resolve_rickroll_via(via_key)
    handler.send_response(status)
    handler.send_header("Location", f"/_auth/rickroll?via={safe_via}")
    handler.send_header("Cache-Control", "no-store")
    if safe_via == "cookie":
        handler.send_header("Set-Cookie", build_aux_cookie(ROLE_COOKIE_NAME, "guest", 86400))
    if safe_via == "jwt":
        handler.send_header("Set-Cookie", build_aux_cookie("ktv_session", "", 0, http_only=True))
    handler.end_headers()


def send_youtube_rickroll(handler: Any, guard: LanBotGuard, status: int = HTTPStatus.SEE_OTHER) -> None:
    """Redirect a caught password-cracking bot straight to YouTube Rickroll."""
    handler.send_response(status)
    handler.send_header("Location", guard.rickroll_url)
    handler.send_header("Cache-Control", "no-store")
    handler.end_headers()


def handle_lan_decoy_get(handler: Any, pathname: str, query_str: str, guard: LanBotGuard) -> bool:
    """Serve /robots.txt, /_auth/rickroll, and /admin GET routes when honeypot is active."""
    if pathname == "/robots.txt":
        body = render_robots_txt()
        handler.send_response(HTTPStatus.OK)
        handler.send_header("Content-Type", "text/plain; charset=utf-8")
        handler.send_header("Content-Length", str(len(body)))
        handler.send_header("Cache-Control", "no-store")
        handler.end_headers()
        if handler.command != "HEAD":
            handler.wfile.write(body)
        return True
    if pathname == "/_auth/rickroll":
        qs = parse_qs(query_str[:MAX_INSPECT_LEN], keep_blank_values=True)
        safe_via = resolve_rickroll_via((qs.get("via") or [""])[0])
        host_hdr = str(handler.headers.get("Host") or "").strip()
        localhost_target = _resolve_loopback_localhost_url(host_hdr, safe_via)
        if localhost_target:
            handler.send_response(HTTPStatus.FOUND)
            handler.send_header("Location", localhost_target)
            handler.send_header("Cache-Control", "no-store")
            handler.end_headers()
            return True
        is_raw_lan_ip = bool(RAW_IPV4_HOST_RE.match(host_hdr))
        origin = f"http://{host_hdr}" if host_hdr and SAFE_ORIGIN_RE.match(f"http://{host_hdr}") else ""
        csp = (
            "default-src 'self'; script-src 'self' https://www.youtube.com; img-src 'self'; style-src 'self'; font-src 'self'; "
            "frame-src https://www.youtube.com https://www.youtube-nocookie.com; "
            "form-action 'self'; base-uri 'self'; frame-ancestors 'none'"
        )
        _send_html_no_store(
            handler,
            render_rickroll_html(safe_via, guard.rickroll_url, auto_redirect=is_raw_lan_ip, origin=origin),
            csp,
        )
        return True
    if pathname.lower() in FAKE_ADMIN_PATHS:
        csp = (
            "default-src 'self'; script-src 'none'; img-src 'self'; style-src 'self'; font-src 'self'; "
            "form-action 'self'; base-uri 'self'; frame-ancestors 'none'"
        )
        _send_html_no_store(handler, render_fake_admin_html(), csp)
        return True
    return False


def handle_lan_decoy_post(handler: Any, pathname: str, raw_body: str) -> bool:
    """Handle POST /admin and POST /admin-panel decoy submissions."""
    if pathname.lower() not in FAKE_ADMIN_PATHS:
        return False
    parsed = parse_qs(raw_body, keep_blank_values=True)
    probe = f"{(parsed.get('operator') or [''])[0]} {(parsed.get('override_key') or [''])[0]}"
    via = "sqli" if detect_passphrase_exploit(probe) else "admin"
    send_trap_redirect(handler, via, HTTPStatus.SEE_OTHER)
    return True
