# Coding Conventions (Diwan — Vanilla ES Modules + Stdlib Python)

## Naming & Module Isolation
- JS: `camelCase` functions/variables, `UPPER_SNAKE_CASE` constants, `kebab-case` filenames.
- Because `scripts/build_tizen.py` bundles `web/*.js` into a single IIFE for Samsung Tizen 5.0 (Chromium 63), every module must use unique top-level symbol prefixes (e.g. `worldDir*`, `userPrefs*`, `cinemaStage*`).
- Python: `snake_case` functions/variables, stdlib only (`PYTHONDONTWRITEBYTECODE=1`), zero external runtime dependencies.

## Size, Security & Tizen 5.0 Compatibility
- Keep every source file `<= 600` lines, functions `<= 60` lines, Cyclomatic Complexity `<= 12`, Cognitive Complexity `<= 15`.
- Never use `innerHTML` with dynamic data — build DOM nodes with `document.createElement` and `textContent`.
- Avoid ES2019+ runtime APIs (`Object.fromEntries`, `.flat()`, `.replaceAll()`, `Promise.allSettled`, `structuredClone`) and unguarded CSS flexbox `gap` / `clamp()` in `web/`.
- Register every new `web/*.js` module in both `scripts/build_tizen.py` (`ORDERED_WEB_MODULES`) and `web/sw.js` (`SHELL_ASSETS`).

## Testing & Git
- Mirror features with behavioral tests in `tests/test_*.mjs` and `tests/test_*.py`.
- Run `./scripts/verify.sh` and `repo-guard check . --no-sca` before every handoff.
- Use small, conventional commits (`feat:`, `fix:`, `chore:`, `docs:`, `refactor:`).
