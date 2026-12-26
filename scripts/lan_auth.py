#!/usr/bin/env python3
"""Optional household login-gate helpers for scripts/vidaa_lan.py.

Mirrors functions/_middleware.js when ACCESS_PASSPHRASE (or --passphrase) is set:
- Cinema v2 trilingual login screen at /_auth/login
- POST /_auth/logout cookie clear
- Indefinite persistent HMAC-SHA256 TV session token (`0.<nonce>.<sig>`) stored
  with 400-day sliding Max-Age + Expires so TV restarts never reset login until
  cookies are cleared or Sign Out is clicked.
"""

from __future__ import annotations

import base64
from email.utils import formatdate
import hashlib
import hmac
from http import HTTPStatus
import json
from pathlib import Path
import re
import secrets
import sys
import time
from typing import Any
from urllib.parse import parse_qs, urlsplit

from lan_honeypot import (
    LanBotGuard,
    ROLE_COOKIE_NAME,
    build_aux_cookie,
    detect_honeypot_field,
    detect_passphrase_exploit,
    detect_unauth_request_trap,
    get_handler_client_ip,
    handle_lan_decoy_get,
    handle_lan_decoy_post,
    is_scanner_recon_path,
    send_trap_redirect,
    send_youtube_rickroll,
)

sys.dont_write_bytecode = True

COOKIE_NAME = "ktv_session"
COOKIE_MAX_AGE_SECONDS = 400 * 24 * 60 * 60
EXP_STR_RE = re.compile(r"^(?:0|[1-9]\d*)$")
NONCE_RE = re.compile(r"^[A-Za-z0-9_-]{16,64}$")
PUBLIC_EXACT_PATHS = frozenset({
    "/manifest.webmanifest",
    "/sw.js",
    "/favicon.ico",
    "/styles.css",
    "/rickroll.js",
    "/_auth/login",
})
PUBLIC_PREFIXES = ("/icons/", "/assets/fonts/")
SESSION_RENEW_PATHS = frozenset({"/", "/index.html"})
MAX_AUTH_POST_BYTES = 4096
LOCAL_ERROR_LOG_PATH = Path("/tmp/kurdish-tv-errors.jsonl")
MAX_LOCAL_LOG_LINES = 500


def is_public_auth_path(pathname: str) -> bool:
    """Return True when pathname must bypass the optional LAN login gate."""
    if pathname in PUBLIC_EXACT_PATHS:
        return True
    return any(pathname.startswith(prefix) for prefix in PUBLIC_PREFIXES)


def _b64url(data: bytes) -> str:
    """Encode raw bytes into unpadded URL-safe Base64."""
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _hmac_digest(secret: str, domain: str, message: str) -> bytes:
    """Compute a domain-separated HMAC-SHA256 digest."""
    key = f"{domain}:{secret}".encode("utf-8")
    return hmac.new(key, message.encode("utf-8"), hashlib.sha256).digest()


def verify_passphrase(submitted: str, expected: str) -> bool:
    """Compare a submitted passphrase against expected using constant-time HMAC."""
    if not isinstance(submitted, str) or not isinstance(expected, str) or not expected:
        return False
    a = _hmac_digest(expected, "kurdish-tv-passphrase-v1", submitted)
    b = _hmac_digest(expected, "kurdish-tv-passphrase-v1", expected)
    return hmac.compare_digest(a, b)


def sign_indefinite_token(secret: str) -> str:
    """Mint an indefinite persistent TV session token (`0.<nonce>.<sig>`)."""
    nonce = _b64url(secrets.token_bytes(16))
    payload = f"0.{nonce}"
    sig = _b64url(_hmac_digest(secret, "kurdish-tv-session-v1", payload))
    return f"{payload}.{sig}"


def verify_session_token(token: str, secret: str, now_sec: int | None = None) -> bool:
    """Verify an HMAC-SHA256 session cookie token (indefinite `0.` or finite TTL)."""
    if not token or not secret:
        return False
    parts = token.split(".")
    if len(parts) != 3:
        return False
    exp_str, nonce, sig_b64 = parts
    if not EXP_STR_RE.match(exp_str) or not NONCE_RE.match(nonce) or not sig_b64:
        return False
    exp = int(exp_str)
    current = int(time.time()) if now_sec is None else int(now_sec)
    if exp > 0 and (exp <= current or exp > current + COOKIE_MAX_AGE_SECONDS + 300):
        return False
    expected_sig = _b64url(_hmac_digest(secret, "kurdish-tv-session-v1", f"{exp_str}.{nonce}"))
    return hmac.compare_digest(sig_b64, expected_sig)


def extract_cookie(cookie_header: str | None, name: str = COOKIE_NAME) -> str:
    """Extract a single cookie value from an HTTP Cookie header."""
    if not cookie_header:
        return ""
    for part in cookie_header.split(";"):
        if "=" not in part:
            continue
        k, v = part.strip().split("=", 1)
        if k == name:
            return v
    return ""


def build_cookie_header(value: str, max_age: int, *, secure: bool = False, now_sec: float | None = None) -> str:
    """Format a persistent HttpOnly SameSite=Lax cookie with both Max-Age and Expires."""
    safe_age = max(0, int(max_age))
    now_val = time.time() if now_sec is None else float(now_sec)
    expires_utc = formatdate(0 if safe_age == 0 else now_val + safe_age, usegmt=True)
    attrs = [
        f"{COOKIE_NAME}={value}",
        "Path=/",
        f"Max-Age={safe_age}",
        f"Expires={expires_utc}",
        "HttpOnly",
        "SameSite=Lax",
    ]
    if secure:
        attrs.append("Secure")
    return "; ".join(attrs)


LOGIN_COPY: dict[str, dict[str, str]] = {
    "en": {
        "lang": "en",
        "dir": "ltr",
        "title": "Diwan — Family Access",
        "badge": "LIVE TV · KURDISH & ARABIC",
        "heading": "Diwan",
        "subtitle": "Private family live television",
        "placeholder": "Enter household passphrase",
        "submit": "Sign In",
        "show_pass": "Show password",
        "hide_pass": "Hide password",
        "error": "Incorrect passphrase. Please try again.",
        "persist": "Stays signed in on this TV across stops &amp; restarts until browser memory is cleared.",
        "disclaimer": "Non-commercial private household viewer · No video is hosted or restreamed; all channels link directly to broadcasters' official public streams.",
    },
    "ckb": {
        "lang": "ckb",
        "dir": "rtl",
        "title": "دیوان — چوونەژوورەوە",
        "badge": "پەخشی ڕاستەوخۆ · کوردی و عەرەبی",
        "heading": "دیوان",
        "subtitle": "تەلەڤیزیۆنی تایبەتی خێزانی",
        "placeholder": "وشەی نهێنی بنووسە",
        "submit": "چوونەژوورەوە",
        "show_pass": "پیشاندانی وشەی نهێنی",
        "hide_pass": "شاردنەوەی وشەی نهێنی",
        "error": "وشەی نهێنی هەڵەیە. تکایە دووبارە هەوڵ بدەوە.",
        "persist": "ئەم تیڤی و ئامێرە دوای کوژاندنەوە و داگیرساندنەوەش هەر لە ژوورەوە دەمێنێتەوە تا بیرگەی وێبگەڕ بسڕیتەوە.",
        "disclaimer": "تەنها بۆ بەکارهێنانی تایبەتی و نابازرگانیی خێزان · هیچ ڤیدیۆیەک هەڵناگیرێت و دووبارە پەخش ناکرێتەوە؛ هەموو کەناڵەکان ڕاستەوخۆ لە سەرچاوە فەرمییەکانی خۆیانەوە کاردەکەن.",
    },
    "kmr": {
        "lang": "kmr",
        "dir": "ltr",
        "title": "Dîwan — Têketina Malbatî",
        "badge": "WEŞANA ZINDÎ · KURDÎ Û EREBÎ",
        "heading": "Dîwan",
        "subtitle": "Televîzyona zindî ya taybet ji bo malbatê",
        "placeholder": "Şîfreya malbatê binivîse",
        "submit": "Têkeve",
        "show_pass": "Şîfreyê nîşan bide",
        "hide_pass": "Şîfreyê veşêre",
        "error": "Şîfre çewt e. Ji kerema xwe dîsa biceribîne.",
        "persist": "Piştî têketinê, TV di rawestandin û ji nû ve vekirinê de jî têketî dimîne heta ku çerez bên paqijkirin.",
        "disclaimer": "Tenê ji bo bikaranîna taybet û ne-bazirganî ya malbatê · Tu vîdyo nayê mêvandarkirin an ji nû ve weşandin; hemû qenal rasterast ji weşanên fermî tên lîstin.",
    },
}
LOGIN_LANG_TABS = (("en", "English"), ("ckb", "سۆرانی"), ("kmr", "Kurmancî"))


def resolve_login_lang(query_lang: str | None, accept_lang: str | None) -> str:
    """Resolve login UI language (en, ckb, or kmr) from query param or Accept-Language."""
    clean = str(query_lang or "").strip().lower()
    if clean in LOGIN_COPY:
        return clean
    accept = str(accept_lang or "").lower()
    if "ckb" in accept:
        return "ckb"
    if "kmr" in accept or re.search(r"\bku\b", accept):
        return "kmr"
    return "en"


def _build_login_href(lang_code: str, has_error: bool, show_pass: bool) -> str:
    """Build relative /_auth/login href preserving lang, err, and show flags."""
    parts = [f"lang={lang_code}"]
    if has_error:
        parts.append("err=1")
    if show_pass:
        parts.append("show=1")
    return "/_auth/login?" + "&amp;".join(parts)


def _render_login_head(title: str) -> str:
    """Render shared HTML <head> for the zero-JS Cinema v2 LAN login page."""
    return (
        "<head>\n"
        '  <meta charset="utf-8">\n'
        '  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">\n'
        '  <meta name="referrer" content="strict-origin-when-cross-origin">\n'
        '  <meta name="theme-color" content="#05070d">\n'
        f"  <title>{title}</title>\n"
        '  <link rel="preload" href="/assets/fonts/Vazirmatn-Regular.woff2" as="font" type="font/woff2" crossorigin>\n'
        '  <link rel="preload" href="/assets/fonts/Vazirmatn-Bold.woff2" as="font" type="font/woff2" crossorigin>\n'
        '  <link rel="manifest" href="/manifest.webmanifest">\n'
        '  <link rel="icon" type="image/svg+xml" href="/icons/icon.svg">\n'
        '  <link rel="apple-touch-icon" href="/icons/icon-192.png">\n'
        '  <link rel="stylesheet" href="/styles.css">\n'
        "</head>"
    )


def render_login_html(has_error: bool, lang_code: str = "en", show_pass: bool = False) -> bytes:
    """Render the clean Cinema v2 login HTML with EN / Sorani / Kurmanji & Show/Hide switcher."""
    copy = LOGIN_COPY.get(lang_code, LOGIN_COPY["en"])
    err_block = f'<p class="login-error" role="alert">{copy["error"]}</p>' if has_error else ""
    tabs_html = "".join(
        f'<a class="login-lang-link{" active\" aria-current=\"page" if code == copy["lang"] else ""}" '
        f'href="{_build_login_href(code, has_error, show_pass)}">{label}</a>'
        for code, label in LOGIN_LANG_TABS
    )
    input_type = "text" if show_pass else "password"
    toggle_href = _build_login_href(copy["lang"], has_error, not show_pass)
    toggle_label = copy["hide_pass"] if show_pass else copy["show_pass"]
    html = f"""<!DOCTYPE html>
<html lang="{copy['lang']}" dir="{copy['dir']}">
{_render_login_head(copy['title'])}
<body class="login-shell">
  <main class="login-card">
    <nav class="login-lang-nav" aria-label="Language">{tabs_html}</nav>
    <div class="login-crest-wrap">
      <img class="login-crest" src="/icons/icon.svg" width="68" height="68" alt="Diwan">
    </div>
    <p class="login-badge">{copy['badge']}</p>
    <h1>{copy['heading']}</h1>
    <p class="login-subtitle">{copy['subtitle']}</p>
    {err_block}
    <!-- TODO: retire legacy /admin console before next migration -->
    <form class="login-form" method="POST" action="/_auth/login">
      <input type="hidden" name="lang" value="{copy['lang']}">
      <div class="login-hp-wrap" aria-hidden="true">
        <label for="diwan-fax-ext">Fax Extension</label>
        <input id="diwan-fax-ext" type="text" name="diwan_fax_ext" value="" tabindex="-1" autocomplete="off">
      </div>
      <input id="login-passphrase" class="login-input" type="{input_type}" name="passphrase" autocomplete="current-password" enterkeyhint="go" aria-label="{copy['placeholder']}" placeholder="{copy['placeholder']}" required autofocus>
      <a class="login-show-link" href="{toggle_href}">{toggle_label}</a>
      <button class="login-submit" type="submit">{copy['submit']}</button>
    </form>
    <p class="login-persist-note">{copy['persist']}</p>
    <p class="login-disclaimer">{copy['disclaimer']}</p>
  </main>
</body>
</html>"""
    return html.encode("utf-8")


def _send_redirect(handler: Any, location: str, status: int, *, set_cookies: tuple[str, ...] = ()) -> None:
    """Write a no-store redirect response with optional Set-Cookie headers."""
    handler.send_response(status)
    handler.send_header("Location", location)
    handler.send_header("Cache-Control", "no-store")
    for cookie_val in set_cookies:
        if cookie_val:
            handler.send_header("Set-Cookie", cookie_val)
    handler.end_headers()


def _read_bounded_post_body(handler: Any) -> str | None:
    """Read a bounded UTF-8 POST body or write 400/413 and return None."""
    raw_len = (handler.headers.get("Content-Length") or "0").strip()
    if not raw_len.isdigit():
        handler.send_error(HTTPStatus.BAD_REQUEST, "Invalid Content-Length")
        return None
    length = int(raw_len)
    if length < 0 or length > MAX_AUTH_POST_BYTES:
        handler.send_error(HTTPStatus.REQUEST_ENTITY_TOO_LARGE, "Payload too large")
        return None
    return handler.rfile.read(length).decode("utf-8", errors="replace")


def _append_local_error_log(raw_json: str, log_path: Path = LOCAL_ERROR_LOG_PATH) -> bool:
    """Validate and append a sanitized client error JSON line to /tmp (outside Google Drive)."""
    try:
        parsed = json.loads(raw_json)
    except json.JSONDecodeError:
        return False
    if not isinstance(parsed, dict):
        return False
    record = {
        "ts": str(parsed.get("ts") or "")[:40],
        "kind": str(parsed.get("kind") or "runtime_error")[:40],
        "channelId": str(parsed.get("channelId") or "")[:64],
        "channelName": str(parsed.get("channelName") or "")[:80],
        "detail": str(parsed.get("detail") or "")[:260],
        "meta": parsed.get("meta") if isinstance(parsed.get("meta"), dict) else {},
    }
    try:
        existing = log_path.read_text(encoding="utf-8", errors="replace").splitlines() if log_path.is_file() else []
        existing.append(json.dumps(record, ensure_ascii=False))
        log_path.write_text("\n".join(existing[-MAX_LOCAL_LOG_LINES:]) + "\n", encoding="utf-8")
        return True
    except OSError:
        return False


def _serve_local_error_log(handler: Any, log_path: Path = LOCAL_ERROR_LOG_PATH) -> None:
    """Serve stored client diagnostics JSON array from /tmp."""
    entries: list[Any] = []
    if log_path.is_file():
        for line in log_path.read_text(encoding="utf-8", errors="replace").splitlines()[-150:]:
            try:
                entries.append(json.loads(line))
            except json.JSONDecodeError:
                continue
    payload = json.dumps({"count": len(entries), "entries": entries}, ensure_ascii=False, indent=2).encode("utf-8")
    handler.send_response(HTTPStatus.OK)
    handler.send_header("Content-Type", "application/json; charset=utf-8")
    handler.send_header("Content-Length", str(len(payload)))
    handler.send_header("Cache-Control", "no-store")
    handler.end_headers()
    if handler.command != "HEAD":
        handler.wfile.write(payload)


def _is_authenticated_request(handler: Any, passphrase: str, signing_secret: str) -> tuple[bool, str]:
    """Check whether request carries a valid session cookie (or no passphrase is enabled)."""
    if not passphrase:
        return True, ""
    token = extract_cookie(handler.headers.get("Cookie"))
    return verify_session_token(token, signing_secret), token


def should_bypass_hidden_for_honeypot(pathname: str, passphrase: str, guard: LanBotGuard | None) -> bool:
    """Allow recon dotfiles (/.env, /.git/config) to reach honeypot traps when auth is active."""
    return bool(guard and guard.is_active(passphrase) and is_scanner_recon_path(pathname))


def _serve_login_page(handler: Any, *, set_guest_role: bool = False) -> None:
    """Write the localized Cinema v2 login page with strict no-script CSP."""
    qs = parse_qs(urlsplit(handler.path).query or "", keep_blank_values=True)
    has_err = (qs.get("err") or [""])[0] == "1"
    show_pass = (qs.get("show") or [""])[0] == "1"
    lang_code = resolve_login_lang((qs.get("lang") or [""])[0], handler.headers.get("Accept-Language"))
    body = render_login_html(has_err, lang_code, show_pass)
    handler.send_response(HTTPStatus.OK)
    handler.send_header("Content-Type", "text/html; charset=utf-8")
    handler.send_header("Content-Length", str(len(body)))
    handler.send_header("Cache-Control", "no-store")
    if set_guest_role:
        handler.send_header("Set-Cookie", build_aux_cookie(ROLE_COOKIE_NAME, "guest", 86400))
    handler.send_header(
        "Content-Security-Policy",
        "default-src 'self'; img-src 'self'; style-src 'self'; font-src 'self'; "
        "form-action 'self'; base-uri 'self'; frame-ancestors 'none'",
    )
    handler.end_headers()
    if handler.command != "HEAD":
        handler.wfile.write(body)


def _handle_logs_get(handler: Any, passphrase: str, signing_secret: str) -> None:
    authed, _ = _is_authenticated_request(handler, passphrase, signing_secret)
    if not authed:
        handler.send_error(HTTPStatus.UNAUTHORIZED, "Unauthorized")
    else:
        _serve_local_error_log(handler)


def _handle_unauth_get(handler: Any, pathname: str, query_str: str, honeypot_on: bool) -> None:
    trap_via = detect_unauth_request_trap(handler, pathname, query_str) if honeypot_on else ""
    if trap_via:
        send_trap_redirect(handler, trap_via, HTTPStatus.FOUND)
    elif pathname == "/_auth/login":
        _serve_login_page(handler, set_guest_role=honeypot_on)
    else:
        _send_redirect(handler, "/_auth/login", HTTPStatus.FOUND)


def _build_session_renewal_cookie(pathname: str, token: str, signing_secret: str) -> str | None:
    if pathname not in SESSION_RENEW_PATHS:
        return None
    renew_tok = token if token.startswith("0.") else sign_indefinite_token(signing_secret)
    return build_cookie_header(renew_tok, COOKIE_MAX_AGE_SECONDS)


def handle_lan_auth_get(
    handler: Any,
    pathname: str,
    passphrase: str,
    signing_secret: str,
    *,
    guard: LanBotGuard | None = None,
) -> tuple[bool, str | None]:
    """Enforce optional LAN login gate, honeypot decoys, and /_logs/errors on GET/HEAD."""
    if pathname == "/_logs/errors":
        _handle_logs_get(handler, passphrase, signing_secret)
        return True, None
    if not passphrase:
        return False, None
    active_guard = guard if (guard and guard.is_active(passphrase)) else None
    query_str = urlsplit(handler.path).query or ""
    if active_guard and handle_lan_decoy_get(handler, pathname, query_str, active_guard):
        return True, None
    if is_public_auth_path(pathname) and pathname != "/_auth/login":
        return False, None
    authed, token = (False, "") if pathname == "/_auth/login" else _is_authenticated_request(handler, passphrase, signing_secret)
    if not authed:
        _handle_unauth_get(handler, pathname, query_str, active_guard is not None)
        return True, None
    return False, _build_session_renewal_cookie(pathname, token, signing_secret)


def _handle_error_beacon_post(handler: Any, passphrase: str, signing_secret: str) -> bool:
    """Persist a bounded client error JSON beacon to /tmp/kurdish-tv-errors.jsonl."""
    authed, _ = _is_authenticated_request(handler, passphrase, signing_secret)
    if not authed:
        handler.send_error(HTTPStatus.UNAUTHORIZED, "Unauthorized")
        return True
    raw_body = _read_bounded_post_body(handler)
    if raw_body is None:
        return True
    if not _append_local_error_log(raw_body):
        handler.send_error(HTTPStatus.BAD_REQUEST, "Invalid error payload")
        return True
    handler.send_response(HTTPStatus.NO_CONTENT)
    handler.send_header("Cache-Control", "no-store")
    handler.end_headers()
    return True


def _handle_failed_lan_login(
    handler: Any, guard: LanBotGuard | None, client_ip: str, submitted: str, raw_lang: str,
) -> None:
    if guard is not None:
        if detect_passphrase_exploit(submitted):
            send_trap_redirect(handler, "sqli", HTTPStatus.SEE_OTHER)
            return
        if guard.record_login_failure(client_ip):
            send_youtube_rickroll(handler, guard, HTTPStatus.SEE_OTHER)
            return
    err_loc = f"/_auth/login?lang={resolve_login_lang(raw_lang, None)}&err=1" if raw_lang else "/_auth/login?err=1"
    _send_redirect(handler, err_loc, HTTPStatus.SEE_OTHER)


def _send_lan_login_success(
    handler: Any, signing_secret: str, guard: LanBotGuard | None, client_ip: str,
) -> None:
    if guard:
        guard.clear_ip(client_ip)
    token = sign_indefinite_token(signing_secret)
    cookies = [build_cookie_header(token, COOKIE_MAX_AGE_SECONDS)]
    if extract_cookie(handler.headers.get("Cookie"), ROLE_COOKIE_NAME):
        cookies.append(build_aux_cookie(ROLE_COOKIE_NAME, "", 0))
    _send_redirect(handler, "/", HTTPStatus.SEE_OTHER, set_cookies=tuple(cookies))


def _handle_lan_login_post(
    handler: Any, passphrase: str, signing_secret: str, guard: LanBotGuard | None,
) -> bool:
    raw_body = _read_bounded_post_body(handler)
    if raw_body is None:
        return True
    active_guard = guard if (guard and guard.is_active(passphrase)) else None
    client_ip = get_handler_client_ip(handler)
    if active_guard and active_guard.is_in_cooldown(client_ip):
        send_youtube_rickroll(handler, active_guard, HTTPStatus.SEE_OTHER)
        return True
    parsed_form = parse_qs(raw_body, keep_blank_values=True)
    if active_guard and detect_honeypot_field(parsed_form):
        active_guard.trip_cooldown(client_ip)
        send_youtube_rickroll(handler, active_guard, HTTPStatus.SEE_OTHER)
        return True
    submitted = (parsed_form.get("passphrase") or [""])[0]
    raw_lang = (parsed_form.get("lang") or [""])[0]
    if verify_passphrase(submitted, passphrase):
        _send_lan_login_success(handler, signing_secret, guard, client_ip)
    else:
        _handle_failed_lan_login(handler, active_guard, client_ip, submitted, raw_lang)
    return True


def handle_lan_auth_post(
    handler: Any,
    pathname: str,
    passphrase: str,
    signing_secret: str,
    *,
    guard: LanBotGuard | None = None,
) -> bool:
    """Handle POST /_logs/error, /_auth/logout, decoy /admin, and /_auth/login."""
    if pathname == "/_logs/error":
        return _handle_error_beacon_post(handler, passphrase, signing_secret)
    if pathname == "/_auth/logout":
        target = "/_auth/login" if passphrase else "/"
        _send_redirect(handler, target, HTTPStatus.SEE_OTHER, set_cookies=(build_cookie_header("", 0),))
        return True
    if not passphrase:
        return False
    if guard and guard.is_active(passphrase) and pathname.lower() in {"/admin", "/admin/", "/admin-panel", "/admin-panel/"}:
        raw_body = _read_bounded_post_body(handler)
        if raw_body is None:
            return True
        return handle_lan_decoy_post(handler, pathname, raw_body)
    if pathname != "/_auth/login":
        return False
    return _handle_lan_login_post(handler, passphrase, signing_secret, guard)
