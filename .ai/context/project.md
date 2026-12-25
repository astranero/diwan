# Project Context

## What
Zero-billing ($0/month, no credit card) personal/household Kurdish Live TV platform combining:
1. Pure Python stdlib 3-hop HLS validator + bilingual XMLTV EPG pipeline (`scripts/`).
2. Track A Dual-Script (`ckb` RTL / `kmr` LTR / `en` LTR) static PWA (`web/`) + Cloudflare Pages Signed `HttpOnly` Cookie gate (`functions/_middleware.js`).
3. Track B Home-Server Docker Compose stack (`Dispatcharr 0.35.1` + `Jellyfin`).

## Stack
- Python 3 stdlib (`scripts/cli_common.py`, `scripts/http_transport.py`, `scripts/hls_probe.py`, `scripts/build_catalog.py`, `scripts/build_epg.py`)
- Vanilla ES Modules + CSS logical properties + OFL WOFF2 fonts (`web/`)
- Cloudflare Pages Functions Web Crypto HMAC-SHA256 (`functions/_middleware.js`)
- Docker Compose (`docker-compose.yml`)
- Verify command: `./scripts/verify.sh`

## Environment
See `.env.example` for optional local/Cloudflare configuration variables.
