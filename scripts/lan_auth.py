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
import re
import secrets
import sys
import time
from typing import Any
from urllib.parse import parse_qs, urlsplit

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
    "/_auth/login",
})
PUBLIC_PREFIXES = ("/icons/", "/assets/fonts/")
SESSION_RENEW_PATHS = frozenset({"/", "/index.html"})
MAX_AUTH_POST_BYTES = 4096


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


def render_login_html(has_error: bool) -> bytes:
    """Render the Cinema v2 trilingual household login HTML matching _middleware.js."""
    err_block = (
        '<p class="login-error" role="alert">وشەی نهێنی هەڵەیە · '
        '<span dir="ltr">Şîfre çewt e · Passphrase incorrect</span></p>'
        if has_error
        else ""
    )
    html = f"""<!DOCTYPE html>
<html lang="ckb" dir="rtl">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <meta name="referrer" content="strict-origin-when-cross-origin">
  <meta name="theme-color" content="#06080e">
  <title>کورد تیڤی · Kurd TV — Household Access</title>
  <link rel="preload" href="/assets/fonts/Vazirmatn-Regular.woff2" as="font" type="font/woff2" crossorigin>
  <link rel="preload" href="/assets/fonts/Vazirmatn-Bold.woff2" as="font" type="font/woff2" crossorigin>
  <link rel="manifest" href="/manifest.webmanifest">
  <link rel="icon" type="image/svg+xml" href="/icons/icon.svg">
  <link rel="apple-touch-icon" href="/icons/icon-192.png">
  <link rel="stylesheet" href="/styles.css">
</head>
<body class="login-shell">
  <main class="login-card">
    <img class="login-crest" src="/icons/icon.svg" width="64" height="64" alt="Kurd TV">
    <h1>کورد تیڤی · Kurd TV</h1>
    <p class="login-subtitle">چوونەژوورەوەی تایبەتی خێزانی<span class="login-subtitle-ltr" dir="ltr">Têketina malbatî · Household Access</span></p>
    {err_block}
    <form class="login-form" method="POST" action="/_auth/login">
      <label class="sr-only" for="login-passphrase">وشەی نهێنی · Şîfre · Passphrase</label>
      <input
        id="login-passphrase"
        class="login-input"
        type="password"
        name="passphrase"
        autocomplete="current-password"
        enterkeyhint="go"
        placeholder="وشەی نهێنی · Şîfre · Passphrase"
        required
        autofocus
      >
      <button class="login-submit" type="submit">کردنەوە · Veke · Unlock</button>
    </form>
    <div class="login-persist-note">
      <p>ئەم تیڤی و ئامێرە دوای کوژاندنەوە و داگیرساندنەوەش هەر لە ژوورەوە دەمێنێتەوە تا بیرگەی وێبگەڕ بسڕیتەوە.</p>
      <p dir="ltr">Piştî têketinê, TV di rawestandin û ji nû ve vekirinê de jî têketî dimîne heta ku çerez bên paqijkirin.</p>
      <p dir="ltr">Stays signed in on this TV across stops &amp; restarts until browser memory is cleared.</p>
    </div>
  </main>
</body>
</html>"""
    return html.encode("utf-8")


def _send_redirect(handler: Any, location: str, status: int, *, set_cookie: str | None = None) -> None:
    """Write a no-store redirect response with an optional Set-Cookie header."""
    handler.send_response(status)
    handler.send_header("Location", location)
    handler.send_header("Cache-Control", "no-store")
    if set_cookie:
        handler.send_header("Set-Cookie", set_cookie)
    handler.end_headers()


def handle_lan_auth_get(handler: Any, pathname: str, passphrase: str, signing_secret: str) -> tuple[bool, str | None]:
    """Enforce optional LAN login gate on GET/HEAD; returns (handled, renewal_cookie)."""
    if not passphrase:
        return False, None
    if pathname == "/_auth/login":
        has_err = "err=1" in (urlsplit(handler.path).query or "")
        body = render_login_html(has_err)
        handler.send_response(HTTPStatus.OK)
        handler.send_header("Content-Type", "text/html; charset=utf-8")
        handler.send_header("Content-Length", str(len(body)))
        handler.send_header("Cache-Control", "no-store")
        handler.send_header(
            "Content-Security-Policy",
            "default-src 'self'; img-src 'self'; style-src 'self'; font-src 'self'; "
            "form-action 'self'; base-uri 'self'; frame-ancestors 'none'",
        )
        handler.end_headers()
        if handler.command != "HEAD":
            handler.wfile.write(body)
        return True, None
    if is_public_auth_path(pathname):
        return False, None
    token = extract_cookie(handler.headers.get("Cookie"))
    if verify_session_token(token, signing_secret):
        renew_tok = token if token.startswith("0.") else sign_indefinite_token(signing_secret)
        cookie = build_cookie_header(renew_tok, COOKIE_MAX_AGE_SECONDS) if pathname in SESSION_RENEW_PATHS else None
        return False, cookie
    _send_redirect(handler, "/_auth/login", HTTPStatus.FOUND)
    return True, None


def handle_lan_auth_post(handler: Any, pathname: str, passphrase: str, signing_secret: str) -> bool:
    """Handle POST /_auth/login and POST /_auth/logout for the local LAN preview server."""
    if pathname == "/_auth/logout":
        target = "/_auth/login" if passphrase else "/"
        _send_redirect(handler, target, HTTPStatus.SEE_OTHER, set_cookie=build_cookie_header("", 0))
        return True
    if pathname != "/_auth/login" or not passphrase:
        return False
    raw_len = (handler.headers.get("Content-Length") or "0").strip()
    if not raw_len.isdigit():
        handler.send_error(HTTPStatus.BAD_REQUEST, "Invalid Content-Length")
        return True
    length = int(raw_len)
    if length < 0 or length > MAX_AUTH_POST_BYTES:
        handler.send_error(HTTPStatus.REQUEST_ENTITY_TOO_LARGE, "Form payload too large")
        return True
    raw_body = handler.rfile.read(length).decode("utf-8", errors="replace")
    submitted = (parse_qs(raw_body, keep_blank_values=True).get("passphrase") or [""])[0]
    if not verify_passphrase(submitted, passphrase):
        _send_redirect(handler, "/_auth/login?err=1", HTTPStatus.SEE_OTHER)
        return True
    token = sign_indefinite_token(signing_secret)
    _send_redirect(handler, "/", HTTPStatus.SEE_OTHER, set_cookie=build_cookie_header(token, COOKIE_MAX_AGE_SECONDS))
    return True
