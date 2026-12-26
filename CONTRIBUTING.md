# Contributing to Diwan

Thanks for helping keep **Diwan** clean, fast, and dead-channel-free!

## Core Principles

1. **Zero Dead Entries & HTTPS Only:** Every stream added to `config/overrides.json` or `config/starter_packs.json` must be a publicly accessible HTTPS HLS (`.m3u8`) or official 24/7 YouTube Live feed that passes 3-hop probing (`native_ok` and `browser_ok`). Never submit raw-IP HTTP relays, pirated/Xtream portals, header-locked (`#EXTVLCOPT:`) feeds, or blocklisted/NSFW streams.
2. **Samsung Tizen 5.0 (Chromium 63) Compatibility:**
   - Avoid ES2019+ runtime APIs (`Object.fromEntries`, `.flat()`, `.replaceAll()`, `Promise.allSettled`, `structuredClone`) and unguarded CSS flexbox `gap` / `clamp()` in `web/`.
   - Register any new `web/*.js` module in both `scripts/build_tizen.py` (`ORDERED_WEB_MODULES`) and `web/sw.js` (`SHELL_ASSETS`).
3. **Security & Code Budgets:**
   - Never use `innerHTML` with untrusted/dynamic content; use DOM APIs and `textContent`.
   - Keep modules `<= 600` lines and functions `<= 60` lines.

## Local Verification Before Opening a PR

```bash
./scripts/verify.sh
```

This runs the full Node.js & Python test suites, builds & validates the Samsung Tizen 5.0+ `.wgt` package, checks Docker Compose syntax, and verifies zero sync-bloat files.
