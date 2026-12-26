# Diwan (دیوان) — Zero-Billing Family Live TV Platform

A **$0/month, zero-credit-card, strictly personal/household** Live TV platform delivering **37 live verified Kurdish HLS channels + opt-in free legal Starter Packs** (official MBC family, Iraqi & Arabic FTA, Turkish FTA, Kurdistan Regional Syriac/Assyrian, and World News/Kids/Docs) with **strictly zero dead entries**:

- **Zero-Dead-Entry Pipeline (Pure Python stdlib):** Daily GitHub Actions 3-hop HLS probe (`master -> child + demuxed audio -> segs[-1]`) checking H.264/AAC codec compatibility, `Origin: web` + `Origin: null` (Tizen) CORS headers, zero-API-key YouTube Live status, and automatic IRIB/Persian/broken-relay blocklisting (`*.ir`, `ncdn.telewebion.ir`, `AVAFamily.ir`, `AVASeries.ir`, `MedMuzik.tr`, `AfarinBaxcha.iq`, `ava002.xyz`, `andam.uk`, `antik.sk`). Dead/offline streams are never emitted.
- **Track A — Dual-Script Kurdish PWA (`web/`):** Zero-build static PWA switching seamlessly between Sorani (`ckb`, RTL), Kurmanji (`kmr`, LTR), and English (`en`, LTR) with Kirmanckî/Zazakî (`zza`) filter support, dual-script search normalization, self-hosted OFL Kurdish WOFF2 fonts, native Safari HLS priority (AirPlay), `hls.js` audio recovery, visible **Unmute** pill on autoplay restrictions, **"+ Add Channels"** 4-tab live-verified manager, and a card-free Cloudflare Pages Signed Cookie + `TV_SYNC_TOKEN` CORS gate (`functions/_middleware.js`).
- **Parents' Samsung Smart TV Suite:** Multi-tab **Media Station X** (`web/msx/*.json`) zero-sideload Store portal, standalone **Samsung Tizen 5.0+ `.wgt`** app (`tizen/` + `webapis.avplay` + Docker Wi-Fi DUID installer), and non-destructive **USB Parents' Kit** builder (`scripts/prepare_usb_kit.py`).
- **Track B — Home-Server Docker Stack (`docker-compose.yml`):** Local `Dispatcharr 0.35.1` + `Jellyfin` remux-only Live TV + DVR stack reachable anywhere over free Tailscale Personal HTTPS.

> **Non-Commercial & Personal Use Disclaimer:** Diwan is strictly a **free, ad-free, non-commercial personal & family viewer**. It does **not** host, store, transcode, or restream any video content — every channel connects directly to the broadcaster's own publicly available official HLS or YouTube Live feed. All trademarks, logos, and broadcast copyrights remain the sole property of their respective broadcasters. Keep your GitHub repository **private**, do not monetize or distribute publicly, and never commit `ACCESS_PASSPHRASE`, `SESSION_SIGNING_SECRET`, `TV_SYNC_TOKEN`, or Samsung `.p12` certificates.

---

## Quickstart

### 1. Build Verified Catalog, Starter Packs, EPG & Media Station X Portal
Requires only Python 3 (stdlib only — no `.venv` or `pip install`):

```bash
PYTHONDONTWRITEBYTECODE=1 python3 scripts/build_catalog.py --out-dir dist --sync-web-dir web/data
PYTHONDONTWRITEBYTECODE=1 python3 scripts/build_epg.py --out-dir dist --sync-web-dir web/data
PYTHONDONTWRITEBYTECODE=1 python3 scripts/build_msx.py --out-dir web/msx
```

Generated zero-dead-entry artifacts in `dist/` (mirrored to `web/data/`):
- `dist/catalog.json` — Verified live Kurdish catalog (37 live channels including rescued 1080p `Kurdistan TV`, upgraded 1080p ABR `Channel 8`, `Gali Kurdistan`, `Kirkuk TV`, `Welat TV`, `Zarok TV Kirmanckî/Zazakî`, `Zagros 24`, `Rojhelat TV`, `Medya Haber`, `Eman TV`).
- `dist/starter-packs.json` — Verified live opt-in free legal Starter Packs (Kurdistan Regional, Official MBC/Iraqi/Arabic FTA, Turkish FTA, World News/Kids/Docs).
- `dist/kurdish.m3u` — Verified live Kurdish HLS playlist for Dispatcharr, Kodi, Televizo, UHF Free, and VLC.
- `dist/kurdish-plus-free-packs.m3u` — Combined verified live Kurdish + Free Legal Starter Packs M3U8.
- `dist/kurdish-youtube.m3u` — Strictly live-verified primary YouTube Live channels (empty whenever none are live).
- `dist/epg.xml` & `dist/epg.xml.gz` — Rolling 48-hour bilingual XMLTV guide (`TRT Kurdî` live via `tv.blue.ch:619` + `config/schedule.json`).
- `web/msx/{start,menu,kurdish,arabic,turkish,world,extras}.json` — Multi-tab Media Station X TV portal.

You can also add custom channels or extra HTTPS M3U playlists in `config/extra_sources.json` (or via `--extra-m3u`); every entry is 3-hop probed automatically and dead URLs are dropped.

---

### 2. Track A — Dual-Script Kurdish PWA & "+ Add Channels"

#### Local Preview
```bash
python3 -m http.server 8080 --directory web
# Open http://127.0.0.1:8080
```

#### In-App "+ Add Channels / زیادکردنی کەناڵ" (Zero Dead Entries)
Click **+ Add Channels** in the header:
1. **Verified Starter Packs:** Toggle any of the 4 daily-verified free legal packs on/off with one click or TV remote press.
2. **Add `.m3u8` URL:** Runs a live CORS-safe 3-hop streaming probe (plain `GET` + `AbortController`, no preflight-breaking `Range` header) and blocks saving if dead, CORS-blocked, HEVC-only, non-HTTPS, or blocklisted.
3. **Import M3U / M3U8:** Paste text, enter an HTTPS M3U URL, or choose a local `.m3u`/`.m3u8` file -> probes concurrently with live progress and imports **only LIVE verified channels**.
4. **Remote Auto-Sync & Backup:** Point to your token-gated `https://<site>.pages.dev/data/catalog.json?token=...` (or `starter-packs.json?token=...`) so parents' TVs pick up new channels automatically, plus JSON settings export/import.

#### Private Cloudflare Pages Deployment & Indefinite TV Login Page (No Credit Card)
1. Push this repo to a **private** GitHub repository and connect a Cloudflare Pages project (`Build output directory`: `web`, empty build command).
2. Under **Settings -> Environment variables**, set:
   - `ACCESS_PASSPHRASE` — **turns on the Cinema v2 trilingual login page immediately** (`/_auth/login`) with **indefinite Smart TV persistence**:
     - After entering the household passphrase once on a TV, `functions/_middleware.js` mints an HMAC-SHA256 signed persistent TV session token (`0.<nonce>.<sig>`) and stores it as a disk-persisted `HttpOnly; SameSite=Lax; Secure` cookie with **both** `Max-Age=34560000` (400 days — RFC 6265bis / Chromium 111 / Safari max) and an explicit `Expires=<UTC +400d>` attribute for older TV browsers.
     - Every authenticated visit (`GET /` or `/index.html`) automatically slides the cookie window forward by another 400 days, so TV power-offs, stops, and restarts **never** reset the login until TV browser memory/cookies are cleared, **Sign Out** (`POST /_auth/logout`) is clicked inside the **Settings (`⚙`)** popover, or `ACCESS_PASSPHRASE` / `SESSION_SIGNING_SECRET` is rotated.
   - `SESSION_SIGNING_SECRET` *(optional separate HMAC signing key; rotating this immediately signs out all devices)*
   - `TV_SYNC_TOKEN` *(optional constant-time token unlocking `/msx/*` and `/data/*` with `Access-Control-Allow-Origin: *` and zero 302 redirects for Media Station X and Tizen Remote Auto-Sync)*
3. Keep `web/_headers` deployed (`Referrer-Policy: strict-origin-when-cross-origin` prevents YouTube iframe `Error 153`).

---

### 3. Parents' Samsung Smart TV Setup (3 Ready Paths)

#### Path 1 (Recommended — Zero USB, Zero Laptop, Auto-Updating): Media Station X
1. Install the official free **Media Station X** app from the Samsung TV Apps Store.
2. Open **Settings -> Start Parameter -> Setup** and enter:
   `https://<your-site>.pages.dev/msx/start.json?token=<YOUR_TV_SYNC_TOKEN>`
3. Enjoy all 5 remote-friendly tabs (`Kurdish`, `Arabic & MBC`, `Turkish`, `World & Kids`, `Regional & Extras`) with zero certificate expiry and automatic updates whenever you refresh the catalog from home.

#### Path 2: Native Samsung Tizen 5.0+ `.wgt` App (Hardware `webapis.avplay`)
Build and verify the unsigned `.wgt` in `/tmp` (never stored inside Google Drive):

```bash
PYTHONDONTWRITEBYTECODE=1 python3 scripts/build_tizen.py --out /tmp/kurdish-tv.wgt --verify
```

At your parents' home (same Wi-Fi, Docker Desktop running on MacBook):
1. On the Samsung TV: open **Apps** -> type **`12345`** on the remote -> turn **Developer Mode ON** -> enter your MacBook's IP -> reboot TV.
2. Run:
   ```bash
   ./scripts/install_tizen_docker.sh <PARENTS_TV_IP> /tmp/kurdish-tv.wgt
   ```
   *(Samsung Tizen 7–9 TVs require DUID-bound signing on-site with a free Samsung Account; `.p12` certs stay safely in `$HOME/.kurdish-tv-tizen-certs/` outside Google Drive.)*

#### Path 3: Non-Destructive USB Parents' Kit
Creates `<usb-mount>/KurdishTV-Parents-Kit/` cleanly alongside existing files without ever formatting or touching sibling backups:

```bash
PYTHONDONTWRITEBYTECODE=1 python3 scripts/prepare_usb_kit.py --usb-mount /Volumes/BACKUPS
```

Includes `kurdish-tv.wgt`, `install_tizen_docker.sh`, `kurdish.m3u`, `kurdish-plus-free-packs.m3u`, `epg.xml`, and `PARENTS_TV_SETUP.txt`.

---

### 4. Hisense VIDAA OS 9.0 (`P0930`) Setup (3 Sanctioned $0 Paths)

Hisense TVs running Linux-based **VIDAA OS 9.0** (such as `65A5FE` / `Olohuone`, build `P0930`) include **Odin 111 / Chromium 111** with full MSE/HLS support plus **Apple AirPlay 2**. Because VIDAA OS is Linux-based (not Android TV or Tizen), `.apk` and `.wgt` packages cannot be installed, and Hisense blocks `hisense://debug` on `P0930` without a partner USB key. Also note that **Media Station X (MSX) discontinued its native VIDAA U6+ Store app in October 2026** due to VIDAA's developer fee. All **93/93 live verified channels** work cleanly on VIDAA OS 9.0 via these three strictly sanctioned paths (no unofficial mTLS tools or undocumented ports):

#### Path 1 (Instant, Zero TV Setup): Safari AirPlay 2
1. Open your private Cloudflare Pages URL (or local preview `http://127.0.0.1:8080/`) in **Safari** on Mac, iPhone, or iPad.
2. Start any Kurdish or Starter Pack channel, click the **AirPlay** icon in the video player, and select your Hisense TV (e.g., **`Olohuone`**).
   *(Note: Chrome cannot send AirPlay 2, and Chromecast port `8008` is closed on VIDAA `65A5FE`.)*

#### Path 2 (Best Standalone TV Experience): VIDAA Built-in Browser (`Odin 111`) + Home Screen Shortcut
1. **Quick Same-Wi-Fi Preview (MacBook -> Hisense TV):**
   ```bash
   # Optional: read-only SSDP DIAL discovery check
   PYTHONDONTWRITEBYTECODE=1 python3 scripts/vidaa_lan.py --discover-only

   # Start same-Wi-Fi LAN preview (serves web/ with CORS, no-cache & optional login gate via --passphrase / ACCESS_PASSPHRASE)
   PYTHONDONTWRITEBYTECODE=1 python3 scripts/vidaa_lan.py --host 0.0.0.0 --port 8080
   ```
   - On first run, click **Allow** on the one-time **macOS Application Firewall** prompt for Python so your TV can reach `http://<MAC_LAN_IP>:8080/`.
   - On your phone, install the official free **VIDAA** mobile app to type or paste URLs into the TV Browser without using the on-screen keyboard.
2. **Remote & Fullscreen Controls (`web/tv-remote.js`):**
   - Click the visible **Fullscreen** button (or press the TV remote **Red** button `403` / keyboard `F`) to toggle fullscreen on the document root while keeping the `#tv-osd` channel banner visible during zapping.
   - Use **`CH+` / `CH-`** (`427`/`428`), direct number keys (`0–9`, including `Unidentified` keyCode TV remotes), media keys (**Play** `415`, **Pause** `19`, **Play/Pause** `179`, **Stop** `413`), and **`Back`** (`461` / `Backspace` / `Escape`) to close modals or exit fullscreen cleanly without leaving the browser tab.
3. **Standalone Daily Use (No MacBook Needed):**
   - Deploy `web/` to your private **Cloudflare Pages HTTPS** URL, open it once in the VIDAA Browser (typing via the **VIDAA** phone app), and pin it via **Add to Home Screen Shortcuts** (or **Bookmarks**).

#### Path 3 (Region-Dependent): Native VIDAA App Store M3U Player
- If **SS IPTV** is available in your TV region's VIDAA App Store, install it and load your playlist URL:
  - Kurdish only: `/data/kurdish.m3u`
  - Kurdish + Free Legal Starter Packs: `/data/kurdish-plus-free-packs.m3u`
  - Optional XMLTV EPG: `/data/epg.xml`

---

### 5. Track B — Home-Server Docker Stack (Dispatcharr 0.35.1 + Jellyfin + Tailscale)

Start the stack (DVR recordings default to the named Docker volume `jellyfin_dvr` outside Google Drive):

```bash
docker compose up -d
```

- **Dispatcharr Web UI:** `http://localhost:9191` (import `/catalog/kurdish.m3u` or `/catalog/kurdish-plus-free-packs.m3u` + `epg.xml`)
- **Jellyfin Web UI:** `http://localhost:8096` (add Dispatcharr as HDHomeRun / M3U Tuner + XMLTV Guide)

#### Mandatory Post-Deploy Setup Checklist
1. **Assign `Streamlink` Profile to All 17 Multi-Bitrate Kurdish ABR Channels (Prevents `-map 0` Bloat):**
   - Assign **`Streamlink`** (`--http-header User-Agent={userAgent} --ffmpeg-fout mpegts --stdout {streamUrl} best`) to all 16 ABR channels:
     `Rûdaw TV`, `Kurdistan 24`, `Channel 8`, `AVA Media`, `Kurdsat`, `Kurdsat News`, `Payam TV`, `Waar TV`, `Zagros TV`, `Rojava TV`, `Ronahî TV`, `Stêrk TV`, `Çira TV`, `Zagros 24`, `Rojhelat TV`, and `Medya Haber`.
   - Clone a **`Streamlink (1080p,best)`** profile specifically for the 17th ABR channel, **`TRT Kurdî`**:
     - **Command:** `streamlink`
     - **Parameters:** `--http-header User-Agent={userAgent} --ffmpeg-fout mpegts --stdout {streamUrl} 1080p,best`
2. **Optional `KurdMax` Referer-Locked Recipe (Track B Only):**
   - `KurdMax` (`stream.kurdmax.tv`) requires `Referer: https://www.kurdmax.tv/` on every hop (blocked in static browsers and Samsung `webapis.avplay`, so omitted from Track A).
   - In Dispatcharr -> *Settings -> Stream Profiles*, create **`Streamlink (KurdMax)`**:
     - **Command:** `streamlink`
     - **Parameters:** `--http-header Referer=https://www.kurdmax.tv/ --http-header User-Agent={userAgent} --ffmpeg-fout mpegts --stdout {streamUrl} best`
3. **Optional `YouTube Live` Custom Profile (`yt-dlp` on Residential IP):**
   - **Command:** `yt-dlp`
   - **Parameters:** `--hls-use-mpegts -f best -o - {streamUrl}`
   - Import `/catalog/kurdish-youtube.m3u` (or add 24/7 backups for `Rûdaw`, `Kurdistan 24`, `Channel 8`). *(Never run `yt-dlp` inside GitHub Actions.)*
4. **Tailscale CGNAT Allowlist & Private HTTPS:**
   - In Dispatcharr -> *Settings -> Network Access -> M3U / EPG Endpoints*, add **`100.64.0.0/10`**.
   - In Jellyfin -> *Dashboard -> Users -> Playback*, keep **Allow video playback that requires conversion without re-encoding** checked.
   - Publish privately over Tailscale: `tailscale serve --bg 8096`.

---

## Verification

Run the full automated Node, Python, MSX, Tizen `.wgt`, Docker, bloat, and `repo-guard` suite locally:

```bash
./scripts/verify.sh
```
