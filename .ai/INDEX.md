# AI Index — kurdish-tv-personal

LLM agents: read this first alongside `AGENTS.md`.

## Project
- **Stack:** Python 3 stdlib (catalog/EPG scripts) + Vanilla ES Modules (dual-script Kurdish PWA + Cloudflare Pages Function) + Docker Compose (Dispatcharr 0.35.1 + Jellyfin)
- **Entry points:** `scripts/build_catalog.py`, `scripts/build_epg.py`, `web/app.js`, `functions/_middleware.js`, `docker-compose.yml`
- **Verification:** `./scripts/verify.sh`
- **Max file size:** <600 lines; functions <= 60 lines; cyclomatic <= 12; cognitive <= 15

## Conventions
- Python: `PYTHONDONTWRITEBYTECODE=1`, pure stdlib, explicit timeouts, strict URL/blocklist filtering
- JavaScript: native ES modules, zero build step, CSS logical properties for `ckb` RTL / `kmr` LTR symmetry
- Security: no hardcoded secrets, HMAC-SHA256 signed cookies via Web Crypto, `Referrer-Policy: strict-origin-when-cross-origin`

## AI entry points (read in order)
1. `AGENTS.md` <- project constraints & verification
2. `.ai/INDEX.md` <- this file
3. `.ai/rules/conventions.md` <- coding conventions
4. `.ai/context/project.md` <- project context
