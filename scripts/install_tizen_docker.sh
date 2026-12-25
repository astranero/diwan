#!/usr/bin/env bash
# Dockerized Samsung Tizen 5.0+ Wi-Fi DUID Signing & Sideload Installer.
#
# Usage:
#   ./install_tizen_docker.sh <TV_IP> [PATH_TO_UNSIGNED_WGT]
#
# Requirements on-site at parents' home:
#   1. Samsung TV in Developer Mode: Open Apps -> type 12345 on remote ->
#      enable Developer Mode -> enter your MacBook's Wi-Fi IP -> reboot TV.
#   2. Docker Desktop running on your MacBook on the same Wi-Fi network.
#   3. Certificates are stored ONLY in "$HOME/.kurdish-tv-tizen-certs"
#      (strictly outside Google Drive, chmod 700, never committed to Git).
set -euo pipefail

if [ "$#" -lt 1 ]; then
  echo "Usage: $0 <SAMSUNG_TV_IP> [PATH_TO_UNSIGNED_WGT]" >&2
  exit 1
fi

TV_IP="$1"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DEFAULT_WGT="$SCRIPT_DIR/kurdish-tv.wgt"
if [ ! -f "$DEFAULT_WGT" ]; then
  DEFAULT_WGT="/tmp/kurdish-tv-tizen-build/kurdish-tv.wgt"
fi
WGT_PATH="${2:-$DEFAULT_WGT}"
CERT_DIR="${TIZEN_CERT_DIR:-$HOME/.kurdish-tv-tizen-certs}"
PROFILE_NAME="${TIZEN_PROFILE_NAME:-kurdishtv}"
TIZEN_IMAGE="${TIZEN_DOCKER_IMAGE:-vitalets/tizen-webos-sdk:latest}"

if [ ! -f "$WGT_PATH" ]; then
  echo "ERROR: Widget not found at $WGT_PATH" >&2
  echo "Build it first with: PYTHONDONTWRITEBYTECODE=1 python3 scripts/build_tizen.py --out /tmp/kurdish-tv.wgt --verify" >&2
  exit 1
fi

if ! command -v docker >/dev/null 2>&1; then
  echo "ERROR: Docker Desktop is required for containerized sdb/tizen CLI." >&2
  exit 1
fi

mkdir -p "$CERT_DIR"
chmod 700 "$CERT_DIR"

WORK_TMP="$(mktemp -d /tmp/kurdish-tv-install.XXXXXX)"
trap 'rm -rf "$WORK_TMP"' EXIT
cp "$WGT_PATH" "$WORK_TMP/unsigned.wgt"

echo "==> Connecting to Samsung TV at ${TV_IP}:26101 via Docker (${TIZEN_IMAGE})..."
docker run --rm --platform linux/amd64 \
  -v "$WORK_TMP:/work" \
  -v "$CERT_DIR:/certs" \
  -e "TV_IP=$TV_IP" \
  -e "PROFILE_NAME=$PROFILE_NAME" \
  "$TIZEN_IMAGE" \
  bash -c '
    set -euo pipefail
    sdb connect "${TV_IP}:26101"
    sdb devices
    DUID="$(sdb shell 0 getduid 2>/dev/null | tr -d "\r\n" || true)"
    echo "Detected Samsung TV DUID: ${DUID:-unknown}"

    if [ ! -f "/certs/author.p12" ] || [ ! -f "/certs/distributor.p12" ] || [ ! -f "/certs/profiles.xml" ]; then
      echo ""
      echo "No Samsung Developer Certificate bundle (.p12 + profiles.xml) found in $HOME/.kurdish-tv-tizen-certs/."
      echo "For Tizen 5.0-6.5 (2019-2022 TVs), you can generate a Tizen profile via:"
      echo "  tizen certificate -a kurdishtv -f author -p <PASS>"
      echo "For Tizen 7-9 (2023-2026 TVs), Samsung requires a DUID-bound Samsung Developer"
      echo "Certificate signed with your free Samsung Account for DUID: ${DUID:-<see above>}."
      echo "Place author.p12, distributor.p12, and profiles.xml into $HOME/.kurdish-tv-tizen-certs/ and re-run."
      exit 2
    fi

    tizen cli-config -g "default.profiles.path=/certs/profiles.xml"
    mkdir -p /tmp/pkg && unzip -q /work/unsigned.wgt -d /tmp/pkg
    tizen package -t wgt -s "$PROFILE_NAME" -o /work -- /tmp/pkg
    SIGNED="$(find /work -maxdepth 1 -name "*.wgt" ! -name "unsigned.wgt" | head -n 1)"
    if [ -z "$SIGNED" ]; then
      echo "ERROR: Signed .wgt output not produced." >&2
      exit 1
    fi
    TARGET_NAME="$(sdb devices | awk -v ip="${TV_IP}:26101" '\''$1 == ip && $3 != "" { print $3; exit }'\'')"
    INSTALL_TARGET="${TARGET_NAME:-${TV_IP}:26101}"
    tizen install -n "$(basename "$SIGNED")" -t "$INSTALL_TARGET" -- /work
    echo "SUCCESS: Kurd TV installed on Samsung TV (${INSTALL_TARGET})!"
  '
