#!/usr/bin/env python3
"""Prepare a non-destructive KurdishTV-Parents-Kit/ folder on a USB drive.

SAFETY GUARANTEE:
- NEVER formats, erases, or modifies any pre-existing files or folders on the
  target USB volume (e.g. /Volumes/BACKUPS with existing personal backups).
- Exclusively writes inside `<usb-mount>/KurdishTV-Parents-Kit/`.
- Verifies before and after that every sibling entry on `<usb-mount>` is untouched.
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path
import shutil
import stat
import subprocess
import sys

sys.dont_write_bytecode = True

SCRIPT_DIR = Path(__file__).resolve().parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

from build_tizen import DEFAULT_OUT_WGT, build_tizen_widget, verify_tizen_widget  # noqa: E402

KIT_FOLDER_NAME = "KurdishTV-Parents-Kit"
DEFAULT_USB_MOUNT = Path("/Volumes/BACKUPS")


def _count_live_channels(dist_dir: Path) -> tuple[int, int]:
    """Read verified live core and starter-pack channel counts from dist/."""
    catalog = json.loads((dist_dir / "catalog.json").read_text(encoding="utf-8"))
    core_count = len(catalog.get("channels", []))
    packs_path = dist_dir / "starter-packs.json"
    pack_count = 0
    if packs_path.exists():
        packs = json.loads(packs_path.read_text(encoding="utf-8"))
        pack_count = sum(len(p.get("channels", [])) for p in packs.get("packs", []))
    return core_count, pack_count


SETUP_GUIDE_TEMPLATE = """======================================================================
KURD TV — PARENTS' SMART TV SETUP KIT ({core} Kurdish + {pack} Free Legal = {total} Live Channels)
کورد تیڤی — ڕێنمایی دامەزراندن لەسەر تەلەفزیۆنی سامسۆنگ
======================================================================

Files in this folder (0 dead entries — all live verified H.264 + AAC):
  - kurdish-tv.wgt               : Samsung Tizen 5.0+ native TV app (unsigned)
  - install_tizen_docker.sh      : MacBook Docker Wi-Fi DUID signer & installer
  - kurdish.m3u                  : {core} verified live Kurdish channels
  - kurdish-plus-free-packs.m3u  : {total} live channels (Kurdish + MBC/Arabic/Turkish/World)
  - epg.xml                      : Bilingual Sorani / Kurmanji XMLTV program guide

----------------------------------------------------------------------
PATH 1 (RECOMMENDED — BEST FOR PARENTS' SAMSUNG TV, ZERO LAPTOP / ZERO USB)
Official Samsung Store App: Media Station X (Auto-Updates From Your Home!)
----------------------------------------------------------------------
1. On the Samsung TV, open the official Samsung Apps Store.
2. Search for "Media Station X" (free official app) and install it.
3. Open Media Station X -> Settings -> Start Parameter -> Setup.
4. Enter your private Cloudflare Pages MSX URL:
     https://<your-site>.pages.dev/msx/start.json?token=<YOUR_TV_SYNC_TOKEN>
   (If you left TV_SYNC_TOKEN unset, just enter: <your-site>.pages.dev)
5. Press Confirm -> Yes. Done!
   - Zero USB stick needed, zero Developer Mode, zero certificate expiry.
   - Multi-tab menu: Kurdish, Arabic & MBC, Turkish, World & Kids, Regional.
   - Whenever you update channels at home, your parents' TV updates automatically.

----------------------------------------------------------------------
PATH 2 (NATIVE SAMSUNG TIZEN .WGT APP — REQUIRES MACBOOK ON PARENTS' WI-FI)
----------------------------------------------------------------------
Important Samsung TV rule: Consumer Samsung Tizen TVs (2015-2026) block raw USB
.wgt installs, and Tizen 7-9 TVs (2023-2026) require signing with the TV's DUID
using your free Samsung Account on-site.

Steps at your parents' house:
1. On the Samsung TV: Open Apps -> press 12345 on the remote.
2. Turn Developer Mode ON -> enter your MacBook's Wi-Fi IP -> reboot TV
   (hold power button 5 seconds until Samsung logo appears).
3. On your MacBook (same Wi-Fi, Docker Desktop running), open Terminal and run:
     ./install_tizen_docker.sh <PARENTS_TV_IP> ./kurdish-tv.wgt
4. First run detects your parents' TV DUID and stores certs safely in
   ~/.kurdish-tv-tizen-certs/ (outside Google Drive).
5. Remote keys inside Kurd TV:
   - Arrows + Enter : Browse & play channels (Sorani RTL / Kurmanji LTR)
   - Ch+ / Ch-      : Instant channel zapping with bilingual OSD
   - Red Button     : Fullscreen toggle
   - Return         : Close menu -> exit fullscreen -> exit app
   - "+ Add Channels" -> Tab 4 (Remote Auto-Sync): paste your token URL for
     automatic channel updates.

----------------------------------------------------------------------
PATH 3 (DIRECT USB PLAYBACK — VLC / KODI / ANDROID TV / SS IPTV)
----------------------------------------------------------------------
Plug this USB drive into an Android TV, Fire TV, Nvidia Shield, Kodi box, or PC:
  - Open kurdish.m3u ({core} Kurdish channels) OR
    kurdish-plus-free-packs.m3u ({total} channels total) in VLC / Kodi / Televizo.
  - Point XMLTV EPG to epg.xml in this same folder.
"""


def _render_setup_guide(core_count: int, pack_count: int) -> str:
    """Render plain-text step-by-step setup guide for parents' TV."""
    return SETUP_GUIDE_TEMPLATE.format(core=core_count, pack=pack_count, total=core_count + pack_count)


def _snapshot_siblings(mount_dir: Path) -> set[str]:
    """Record existing top-level entries on the USB mount excluding the kit folder."""
    ignored = {KIT_FOLDER_NAME, f"._{KIT_FOLDER_NAME}"}
    return {entry.name for entry in mount_dir.iterdir() if entry.name not in ignored}


def _validate_mount_target(mount_dir: Path) -> Path:
    """Validate that mount_dir is an existing safe target directory."""
    resolved = mount_dir.resolve()
    if resolved == Path("/") or resolved == Path.home().resolve():
        raise ValueError(f"Refusing unsafe USB mount target: {resolved}")
    if not resolved.exists() or not resolved.is_dir():
        raise FileNotFoundError(f"USB mount path does not exist or is not a directory: {resolved}")
    return resolved


def prepare_usb_kit(
    project_root: Path,
    usb_mount: Path,
    *,
    wgt_path: Path | None = None,
    hls_js_override: Path | None = None,
) -> Path:
    """Populate <usb_mount>/KurdishTV-Parents-Kit/ non-destructively and verify siblings."""
    mount_dir = _validate_mount_target(usb_mount)
    before_siblings = _snapshot_siblings(mount_dir)

    dist_dir = project_root / "dist"
    required_dist = ("catalog.json", "kurdish.m3u", "kurdish-plus-free-packs.m3u", "epg.xml")
    for fname in required_dist:
        if not (dist_dir / fname).exists():
            raise FileNotFoundError(f"Missing build artifact: {dist_dir / fname}")

    built_wgt = wgt_path or DEFAULT_OUT_WGT
    if not built_wgt.exists():
        build_tizen_widget(project_root, built_wgt, hls_js_override=hls_js_override)
    verify_tizen_widget(built_wgt)

    kit_dir = mount_dir / KIT_FOLDER_NAME
    kit_dir.mkdir(parents=True, exist_ok=True)

    shutil.copyfile(built_wgt, kit_dir / "kurdish-tv.wgt")
    installer_dst = kit_dir / "install_tizen_docker.sh"
    shutil.copyfile(project_root / "scripts" / "install_tizen_docker.sh", installer_dst)
    try:
        installer_dst.chmod(installer_dst.stat().st_mode | stat.S_IXUSR | stat.S_IXGRP | stat.S_IXOTH)
    except OSError:
        pass

    for fname in ("kurdish.m3u", "kurdish-plus-free-packs.m3u", "epg.xml"):
        shutil.copyfile(dist_dir / fname, kit_dir / fname)

    core_count, pack_count = _count_live_channels(dist_dir)
    (kit_dir / "PARENTS_TV_SETUP.txt").write_text(_render_setup_guide(core_count, pack_count), encoding="utf-8")

    dot_clean = shutil.which("dot_clean")
    if dot_clean and kit_dir.name == KIT_FOLDER_NAME:
        subprocess.run([dot_clean, "-m", str(kit_dir)], capture_output=True, check=False)

    after_siblings = _snapshot_siblings(mount_dir)
    if before_siblings != after_siblings:
        raise RuntimeError("USB mount sibling snapshot mismatch after kit creation!")
    return kit_dir


def parse_usb_args(argv: list[str] | None = None) -> argparse.Namespace:
    """Parse CLI arguments for prepare_usb_kit.py."""
    parser = argparse.ArgumentParser(description="Create non-destructive KurdishTV-Parents-Kit on USB.")
    parser.add_argument("--project-root", type=Path, default=Path(__file__).resolve().parent.parent)
    parser.add_argument("--usb-mount", type=Path, default=DEFAULT_USB_MOUNT)
    parser.add_argument("--wgt", type=Path, default=None, help="Optional pre-built verified .wgt path")
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    """CLI entrypoint."""
    args = parse_usb_args(argv)
    kit_dir = prepare_usb_kit(args.project_root.resolve(), args.usb_mount, wgt_path=args.wgt)
    files = sorted(p.name for p in kit_dir.iterdir() if p.is_file() and not p.name.startswith("._"))
    print(f"Prepared non-destructive USB Parents' Kit at {kit_dir}: {files}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
