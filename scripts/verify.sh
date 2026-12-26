#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

export PYTHONDONTWRITEBYTECODE=1

echo "==> 1/8 Node.js dual-script normalization tests (24+ cases)"
node --test tests/test_normalize.mjs

echo "==> 2/8 Node.js middleware, EPG, player, SW, i18n, selector, TV remote, prefs, guide, HUD, Cinema v2, regions & custom-channels tests"
node --test tests/test_middleware_and_epg.mjs tests/test_i18n.test.js tests/test_player_and_sw.mjs tests/test_custom_channels.mjs tests/test_channel_selector.mjs tests/test_tv_remote.mjs tests/test_user_prefs.mjs tests/test_epg_guide.mjs tests/test_cinema_hud.mjs tests/test_cinema_v2.mjs tests/test_regions_main.mjs

echo "==> 3/8 Python catalog, blocklist, 3-hop probe, EPG, Tizen, MSX, USB & VIDAA LAN tests"
python3 -m unittest discover -s tests -v

echo "==> 4/8 Verify MSX JSON & Tizen 5.0+ .wgt build in /tmp"
python3 scripts/build_msx.py --out-dir web/msx
python3 scripts/build_tizen.py --out /tmp/kurdish-tv-tizen-build/kurdish-tv.wgt --verify

echo "==> 5/8 Docker Compose schema validation"
docker compose config -q

echo "==> 6/8 Google Drive sync-bloat & secret-cert hygiene check"
BLOAT="$(find . -not -path "./.git/*" \( -name "__pycache__" -o -name "*.pyc" -o -name "dvr" -o -name "node_modules" -o -name ".venv" -o -name "venv" -o -name ".pytest_cache" -o -name "*.wgt" -o -name "*.p12" -o -name "tizen-certs" \) -print)"
if [ -n "$BLOAT" ]; then
  echo "Unexpected sync-bloat or secret/cert artifacts found in workspace:" >&2
  echo "$BLOAT" >&2
  exit 1
fi

echo "==> 7/8 repo-guard IaC audit"
repo-guard iac .

echo "==> 8/8 repo-guard quality, security & architecture gate"
repo-guard check .

echo "ALL CHECKS PASSED."
