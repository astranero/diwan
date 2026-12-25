"""Strict HTTP(S)-only stdlib transport with bounded reads and safe redirects.

Constructs a dedicated OpenerDirector containing only HTTP/HTTPS handlers
(no FileHandler, FTPHandler, or DataHandler), plus explicit scheme validation
before every request and redirect hop.
"""

from __future__ import annotations

from dataclasses import dataclass
import ssl
import sys
from typing import Any, Callable
from urllib.parse import urlsplit
from urllib.request import (
    HTTPHandler,
    HTTPRedirectHandler,
    HTTPSHandler,
    HTTPErrorProcessor,
    OpenerDirector,
    Request,
    UnknownHandler,
)

sys.dont_write_bytecode = True

USER_AGENT = "Mozilla/5.0 (compatible; KurdishTVPersonal/1.0)"
ALLOWED_SCHEMES = frozenset({"http", "https"})
REDIRECT_STATUSES = frozenset({301, 302, 303, 307, 308})


@dataclass(frozen=True)
class HttpResponse:
    """Minimal HTTP response envelope for testable probing and API fetches."""

    status: int
    headers: dict[str, str]
    body: bytes
    final_url: str


Fetcher = Callable[[str, dict[str, str], float, int], HttpResponse]


class _SafeRedirectHandler(HTTPRedirectHandler):
    """Allow redirects only to http:// or https:// targets passing optional url_validator."""

    def __init__(self, url_validator: Callable[[str], bool] | None = None) -> None:
        super().__init__()
        self._url_validator = url_validator

    def redirect_request(self, *args: Any, **kwargs: Any) -> Request | None:
        newurl = str(args[5] if len(args) > 5 else kwargs.get("newurl", ""))
        if urlsplit(newurl).scheme.lower() not in ALLOWED_SCHEMES:
            raise ValueError(f"Blocked redirect to disallowed scheme: {newurl}")
        if self._url_validator is not None and not self._url_validator(newurl):
            raise ValueError(f"Blocked redirect to disallowed target: {newurl}")
        return super().redirect_request(*args, **kwargs)


class _NonRaisingErrorProcessor(HTTPErrorProcessor):
    """Return 4xx/5xx responses directly while letting 3xx redirects delegate safely."""

    def http_response(self, request: Request, response: Any) -> Any:
        if getattr(response, "code", None) in REDIRECT_STATUSES:
            return super().http_response(request, response)
        return response

    https_response = http_response


def _build_http_only_opener(url_validator: Callable[[str], bool] | None = None) -> OpenerDirector:
    """Build an OpenerDirector strictly restricted to HTTP and HTTPS."""
    opener = OpenerDirector()
    tls_context = ssl.create_default_context()
    for handler in (
        HTTPHandler(),
        HTTPSHandler(context=tls_context),
        _SafeRedirectHandler(url_validator=url_validator),
        UnknownHandler(),
        _NonRaisingErrorProcessor(),
    ):
        opener.add_handler(handler)
    return opener


def http_fetch(
    url: str,
    headers: dict[str, str],
    timeout: float,
    max_bytes: int,
    *,
    url_validator: Callable[[str], bool] | None = None,
) -> HttpResponse:
    """Perform a bounded HTTP(S) GET request using strict TLS."""
    parsed = urlsplit(url)
    if parsed.scheme.lower() not in ALLOWED_SCHEMES or not parsed.hostname:
        raise ValueError(f"Disallowed or invalid HTTP(S) URL: {url}")
    if url_validator is not None and not url_validator(url):
        raise ValueError(f"Blocked disallowed URL: {url}")

    req = Request(url, headers=headers)
    opener = _build_http_only_opener(url_validator=url_validator)
    with opener.open(req, timeout=timeout) as resp:
        final_url = resp.geturl()
        if url_validator is not None and not url_validator(final_url):
            raise ValueError(f"Blocked disallowed final URL: {final_url}")
        raw_headers = {k.lower(): v for k, v in resp.headers.items()}
        body = resp.read(max_bytes)
        return HttpResponse(
            status=int(resp.status),
            headers=raw_headers,
            body=body,
            final_url=final_url,
        )
