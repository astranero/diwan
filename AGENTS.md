# AGENTS.md — Diwan (Live TV Platform)

Personal-use, $0/month Kurdish Live TV platform (Hybrid Track A PWA + Track B Dispatcharr/Jellyfin Docker stack).

## Repository Layout
- `config/overrides.json`: Curated Kurdish channel registry, Akamai/first-party priority, IRIB/Persian blocklist, and official YouTube `UC...` channel IDs.
- `config/schedule.json`: Editable bilingual (`ckb` / `kmr` / `en`) recurring EPG slots for Kurdish stations without live DVB EIT.
- `scripts/build_catalog.py`: Pure Python stdlib 3-hop HLS validator (`master -> child -> segs[-1]`) emitting `dist/kurdish.m3u` and `dist/catalog.json`.
- `scripts/build_epg.py`: Pure Python stdlib XMLTV builder fetching live `TRT Kurdî` (`tv.blue.ch` `site_id=619`) and merging `config/schedule.json` into `dist/epg.xml` and `dist/epg.xml.gz`.
- `web/`: Zero-build dual-script (`ckb` RTL / `kmr` LTR / `en`) PWA (`index.html`, `app.js`, `normalize.js`, `i18n.js`, `epg.js`, `player.js`, `styles.css`, `manifest.webmanifest`, `sw.js`, `_headers`, `assets/fonts/`).
- `functions/_middleware.js`: Card-free Cloudflare Pages HMAC-SHA256 Signed `HttpOnly` Cookie gate.
- `docker-compose.yml`: Track B home-server stack (`ghcr.io/dispatcharr/dispatcharr:0.35.1` + `jellyfin/jellyfin`).
- `tests/`: Automated Python (`unittest`) and Node (`node --test`) verification suites.

## Hard Constraints
1. **Zero Google Drive bloat:** Never install `node_modules/`, `.venv/`, or generate `__pycache__/`. Always run Python with `PYTHONDONTWRITEBYTECODE=1`.
2. **Zero external Python deps:** Scripts use Python 3 stdlib only.
3. **Strict security & hygiene:**
   - Never commit secrets or passphrases; read `ACCESS_PASSPHRASE` exclusively from environment variables.
   - Never use `shell=True` in subprocess calls.
   - Always keep IRIB/Persian blocklist (`*.ir`, `ncdn.telewebion.ir`, `AVAFamily.ir`, `AVASeries.ir`, `ava002.xyz`, `andam.uk`) enforced.
   - Always preserve `Referrer-Policy: strict-origin-when-cross-origin` (required to prevent YouTube iframe `Error 153`).
4. **Code quality budgets (`repo-guard`):** Keep functions `<= 60` lines, cyclomatic complexity `<= 12`, cognitive complexity `<= 15`, and modules `<= 600` lines.

## Verification Command
Run `./scripts/verify.sh` before finishing any change.
