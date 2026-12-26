<div align="center">
  <img src="web/icons/icon.svg" width="84" height="84" alt="Diwan — Live TV" />
  <h1>Diwan · دیوان · Dîwan</h1>
  <p><strong>Zero-billing open-source Live TV for Kurdish, Arabic &amp; Global Free-to-Air Channels</strong></p>
  <p>
    <code>$0/month</code> ·
    <code>358 Live Verified Channels</code> ·
    <code>16 Regional Packs + 179-Country World Lists</code> ·
    <code>Per-Device Main Pack Switcher</code> ·
    <code>Sorani RTL · Kurmanji LTR · English</code>
  </p>
</div>

---

> [!IMPORTANT]
> **Non-Commercial & Legal Disclaimer**
>
> **Diwan** is a **free, ad-free, non-commercial open-source viewer** for personal and household use. It does **not** host, store, transcode, or restream any video content — every channel links directly to publicly accessible HLS, syndicated FAST, or YouTube Live streams aggregated from broadcasters and open directories (such as `iptv-org`). All trademarks, logos, and broadcast rights remain the sole property of their respective owners. Rights holders can request immediate removal via the [Stream Removal Issue Template](.github/ISSUE_TEMPLATE/stream-removal.yml). Never commit deployment secrets (`ACCESS_PASSPHRASE`, `SESSION_SIGNING_SECRET`, `TV_SYNC_TOKEN`, or Samsung `.p12` certificates), and keep your own live Cloudflare Pages deployment protected with `ACCESS_PASSPHRASE`.

---

## Highlights

| Capability | What's Built In |
| :--- | :--- |
| **Zero-Dead-Entry Global Lineup** | **37 live Kurdish channels** + **321 live Starter Pack channels** across **16 regional packs** (**Arabic & MBC** 54ch enabled by default; opt-in **Nordic** 19ch, **Europe / EU** 27ch, **USA** 24ch, **British / UK** 17ch, **Canada** 20ch, **Latin America** 20ch, **Eastern Europe & Balkans** 20ch, **East Asia** 19ch, **South Asia** 19ch, **Southeast Asia** 20ch, **Africa** 20ch, **Oceania** 20ch, **Turkish** 6ch, **World** 13ch, **Kurdistan Regional** 3ch). Daily GitHub Actions 3-hop probing with `iptv-org` DMCA/NSFW blocklist filtering and a minimum-channel safety floor. |
| **On-Demand World Lists (179+ Countries)** | Inside **`+ Add Channels → World Lists`**, browse & search **179 countries**, **42 regions**, **29 safe categories**, and **80 languages** directly from `iptv-org` on demand. Automatically skips `#EXTVLCOPT:` header-locked and blocklisted URLs and probes live from your own IP (unlocking local geo-fenced broadcasters with zero `.wgt` or `localStorage` bloat). |
| **Per-Device "Main" Pack Switcher** | Each TV, phone, or browser independently chooses which of the **16 regional packs** is **Main (`#01..#N`)** — default **Kurdish** for parents' TVs, or 1-click switch to **Arabic**, **Nordic**, **EU**, **USA**, **British**, **Canada**, **Latin America**, **Eastern Europe**, **East/South/SE Asia**, **Africa**, **Oceania**, **Turkish**, or **World** inside **Settings (`⚙`)** or **`+ Add Channels → Starter Packs`**. |
| **Dual-Script Kurdish & English UI** | Instant switching between **Sorani (`ckb`, RTL)**, **Kurmanji (`kmr`, LTR)**, and **English (`en`, LTR)** with self-hosted Kurdish WOFF2 fonts and Sorani/Kurmanji/Arabic fuzzy search normalization. |
| **Cinema Stage & 2×2 Multi-View** | Fullscreen Broadcast HUD, **Watch** / **Browse Wall** / **2×2 Multi-View** (Most-Viewed **Top 4** smart default + 1-click **Shuffle 4** + **Swap channel**), **Pin Favorites Top**, 16-channel bilingual EPG timeline, Sleep Timer, and AirPlay/Chromecast/Media Session support. |
| **Set-and-Forget TV Resilience** | Self-hosted SHA-384 `hls.min.js` (zero CDN SPOF), 6-hour silent background catalog/EPG refresh, offline cache fallback, Wi-Fi drop exponential-backoff auto-reconnect, automatic failover to live-verified 24/7 YouTube backups, and TV screensaver prevention. |
| **Indefinite TV Login & Diagnostics** | Zero-JS trilingual login screen (`/_auth/login`) with Show/Hide toggle and sliding 400-day persistent cookies so TVs stay signed in across restarts, two-step Sign Out guard, in-app diagnostic log, compact Error Card codes, and optional `$0` webhook alerts (**ntfy.sh**, **Discord**, **Telegram**). |

---

## Works Everywhere (Smart TVs, Phones & Desktop)

| Platform | Recommended Setup |
| :--- | :--- |
| **Hisense Smart TV (VIDAA OS)** | Open your Cloudflare Pages URL directly in the **VIDAA TV Browser** and pin to Home Screen (or cast from Safari via **AirPlay 2**). |
| **Samsung Smart TV (Tizen 5.0+)** | **Media Station X** from Samsung Store pointing to `/msx/start.json` (zero expiry), Samsung TV Browser, or standalone Tizen `.wgt` (`webapis.avplay`). |
| **LG webOS, Sony, Philips, TCL, Android TV, Fire TV** | Install free **Media Station X** from the TV app store pointing to `/msx/start.json`, use the TV browser, or import `/data/kurdish-plus-free-packs.m3u` + `/data/epg.xml` in VLC / Kodi / TiviMate / Jellyfin. |
| **iPhone, iPad, Mac & Apple TV** | Open in **Safari** → *Add to Home Screen* (native HLS + **AirPlay 2** + lock-screen `CH−` / `CH+` controls). |
| **Android, Windows, Linux & ChromeOS** | Open in Chrome/Edge/Firefox → *Install App* (PWA) + built-in **Google Cast (Chromecast)**. |

---

## Quickstart

### 1. Run Locally (Zero Dependencies)

Requires only Python 3 (stdlib only — no `.venv` or `npm install`):

```bash
PYTHONDONTWRITEBYTECODE=1 python3 scripts/vidaa_lan.py --skip-discover --host 0.0.0.0 --port 8080
# Open http://127.0.0.1:8080/ (or http://<YOUR_LAN_IP>:8080/ on any TV on your Wi-Fi)
```

To test the family login gate locally, pass `--passphrase <your-passphrase>` (or set `ACCESS_PASSPHRASE`).

### 2. Deploy Free on Cloudflare Pages (`$0`, No Credit Card)

Deploy your own always-on HTTPS instance (`https://<your-name>.pages.dev`) with automatic deploys on every push to `main`:

1. **Fork or Clone the Repository:** Fork this repository to your GitHub account (or create a private mirror if you prefer custom channel lists to stay private). Keep personal deployment secrets exclusively in Cloudflare Pages **Production** environment variables — never in Git.
2. **Open Cloudflare Pages (Avoid the Workers Trap):**
   - Sign in to [dash.cloudflare.com](https://dash.cloudflare.com/) (free tier — no credit card required).
   - Go to **Compute (Workers) → Workers & Pages** → click **Create**.
   - **Important:** Cloudflare's dashboard defaults to Workers templates. Scroll down on *"Make something new"* and click **"Need to use the legacy Pages workflow? → Continue to Pages"**.
   - Click **Import an existing Git repository**, authorize GitHub, and select your repository.
3. **Set the Build Configuration:**
   - **Project name:** any name you like (becomes `https://<project-name>.pages.dev`)
   - **Production branch:** `main`
   - **Framework preset:** `None`
   - **Build command:** *(leave completely blank)*
   - **Build output directory:** `web`
   - Click **Save and Deploy** (finishes in ~20 seconds).
4. **Configure Environment Variables (Optional but Recommended for Private Family Login):**
   - Open your Cloudflare Pages project → **Settings → Environment variables → Production** → add any variables you want (enable **Encrypt** for secrets):

| Variable | Required? | Purpose |
| :--- | :---: | :--- |
| `ACCESS_PASSPHRASE` | Optional | Enables the trilingual family login page (`/_auth/login`) with sliding 400-day persistent TV sessions. |
| `SESSION_SIGNING_SECRET` | Optional | Dedicated 64-hex HMAC signing key (generate with `openssl rand -hex 32`). Lets you change the passphrase without logging TVs out, or rotate it to sign out every device. |
| `TV_SYNC_TOKEN` | Optional | Random token (generate with `openssl rand -hex 16`) that unlocks `/msx/*`, `/data/*`, and `/_logs/error` with CORS `*` for Media Station X and Tizen `.wgt` auto-sync. |
| `ERROR_WEBHOOK_URL` | Optional | `$0` push alert on fatal TV errors or **Report Broken** clicks (`https://ntfy.sh/<secret-topic>`, Discord webhook, or Telegram Bot API). |
| `ERROR_WEBHOOK_CHAT_ID` | Telegram only | Target Telegram chat ID when `ERROR_WEBHOOK_URL` points to `https://api.telegram.org/bot.../sendMessage`. |
| `HONEYPOT_ENABLED` | Optional | Active (`1`) by default when `ACCESS_PASSPHRASE` is set: redirects brute-force bots to YouTube Rickroll and sends decoy trap exploits (`/admin`, `ktv_role=admin`, SQLi, forged JWT, `?admin=1`, `/.env`) to `/_auth/rickroll`. Set `0` to disable. |
| `RICKROLL_URL` | Optional | Override the YouTube watch URL (`https://www.youtube.com/watch?v=...` or `https://youtu.be/...`) used by the bot & honeypot traps. |

5. **Retry Deployment Once:** After adding or editing environment variables, open **Deployments** → click **`⋯`** on the latest deployment → **Retry deployment** so Cloudflare Pages activates the new variables on `functions/_middleware.js`.
6. **Automatic Daily Stream Refreshes:** GitHub Actions automatically probes all channels, refreshes the 48-hour bilingual XMLTV EPG, and rebuilds the 10-tab MSX portal daily at `04:00 UTC`; Cloudflare Pages redeploys every commit to `main` automatically.

---

## TV Remote & Keyboard Shortcuts

| Input | Action |
| :--- | :--- |
| `↑` / `↓` | Browse channels (and step through drawers/popovers on TV remotes) |
| `←` / `→` or `CH−` / `CH+` | Zap previous / next channel |
| `0` or `L` / `PRE-CH` | Jump back to **Last Channel** |
| `1–9` (multi-digit) | Direct channel number tuning (e.g. `12` → Channel 12) |
| `F` or **Red** (`403`) | Toggle Fullscreen (keeps OSD & Broadcast HUD visible) |
| `W` / `Q` / `G` / `I` / `M` | Browse Wall · 2×2 Multi-View · Program Guide · Info HUD · Mute |
| `Back` / `Return` / `Esc` | Close active overlay or exit fullscreen cleanly |

---

## Updating Streams, EPG & TV Packages

GitHub Actions automatically probes all channels, refreshes the 48-hour bilingual XMLTV EPG, and rebuilds the 10-tab Media Station X portal daily at `04:00 UTC` (with a safety floor `--min-core 20 --min-arabic 15` so transient network blips can never wipe the channel list).

To run the pipeline manually:

```bash
PYTHONDONTWRITEBYTECODE=1 python3 scripts/build_catalog.py --out-dir dist --sync-web-dir web/data --min-core 20 --min-arabic 15
PYTHONDONTWRITEBYTECODE=1 python3 scripts/build_epg.py --out-dir dist --sync-web-dir web/data
PYTHONDONTWRITEBYTECODE=1 python3 scripts/build_msx.py --out-dir web/msx
```

---

## Advanced TV & Home-Server Guides

<details>
<summary><strong>Samsung Smart TV Setup (Media Station X, Tizen 5.0+ <code>.wgt</code> &amp; USB Kit)</strong></summary>

### Option A — Media Station X (Recommended, Zero Sideloading)
1. Install the free **Media Station X** app from the Samsung TV App Store.
2. Go to **Settings → Start Parameter → Setup** and enter:
   `https://<your-site>.pages.dev/msx/start.json?token=<TV_SYNC_TOKEN>` *(omit `?token=...` if auth is off)*.
3. Opens straight to remote-friendly tabs: **Top & Family**, **Kurdish**, **Arabic & MBC**, **Nordic**, **Europe / EU**, **USA**, **British / UK**, **World Regions** (hub linking Canada, Latin America, Eastern Europe, East/South/SE Asia, Africa & Oceania), **Turkish**, **World & Kids**, and **Regional & Extras**.

### Option B — Standalone Samsung Tizen 5.0+ `.wgt` (Hardware `webapis.avplay`)
Build & verify in `/tmp` (never inside Google Drive), optionally baking in auto-sync to your Cloudflare Pages URL:

```bash
PYTHONDONTWRITEBYTECODE=1 python3 scripts/build_tizen.py \
  --out /tmp/kurdish-tv.wgt \
  --remote-origin https://<your-site>.pages.dev \
  --sync-token <TV_SYNC_TOKEN> \
  --verify
```

On the same Wi-Fi (Docker Desktop running):
1. On the Samsung TV: open **Apps** → enter **`12345`** → enable **Developer Mode** → enter your computer's IP → reboot TV.
2. Run:
   ```bash
   ./scripts/install_tizen_docker.sh <SAMSUNG_TV_IP> /tmp/kurdish-tv.wgt
   ```
   *(Certificates are stored safely in `$HOME/.kurdish-tv-tizen-certs/` outside Google Drive.)*

### Option C — Non-Destructive USB Parents' Kit
Creates `<usb-mount>/KurdishTV-Parents-Kit/` without formatting or touching existing files:

```bash
PYTHONDONTWRITEBYTECODE=1 python3 scripts/prepare_usb_kit.py --usb-mount /Volumes/MY_USB
```

</details>

<details>
<summary><strong>Hisense VIDAA OS 9.0 Same-Wi-Fi Helper &amp; Tips</strong></summary>

Hisense VIDAA OS 9.0 TVs run **Odin 111 / Chromium 111** with full HLS/MSE and **AirPlay 2**.

- **Standalone Daily Use (No Laptop Needed):** Open your Cloudflare Pages URL once in the VIDAA Browser (use the free **VIDAA** mobile app to paste the URL effortlessly) and pin it via **Add to Home Screen Shortcuts**.
- **Instant AirPlay 2:** Open Diwan in **Safari** on Mac, iPhone, or iPad and tap the **AirPlay** icon.
- **Same-Wi-Fi Preview & DIAL Discovery:**
  ```bash
  PYTHONDONTWRITEBYTECODE=1 python3 scripts/vidaa_lan.py --discover-only
  PYTHONDONTWRITEBYTECODE=1 python3 scripts/vidaa_lan.py --host 0.0.0.0 --port 8080
  ```
- **Native M3U Player (region-dependent):** If **SS IPTV** is available in your VIDAA Store, load `/data/kurdish-plus-free-packs.m3u` and `/data/epg.xml`.

</details>

<details>
<summary><strong>Track B — Self-Hosted Docker Stack (Dispatcharr + Jellyfin + Tailscale)</strong></summary>

Start the remux-only Live TV + DVR stack (DVR recordings live in the named Docker volume `jellyfin_dvr` outside Google Drive):

```bash
docker compose up -d
```

- **Dispatcharr:** `http://localhost:9191` — import `/catalog/kurdish-plus-free-packs.m3u` + `/catalog/epg.xml`.
- **Jellyfin:** `http://localhost:8096` — add Dispatcharr as an M3U/HDHomeRun tuner and XMLTV guide.

**Recommended Dispatcharr Stream Profiles:**
- Assign **`Streamlink`** (`--http-header User-Agent={userAgent} --ffmpeg-fout mpegts --stdout {streamUrl} best`) to multi-bitrate ABR channels (`Rudaw`, `K24`, `Channel 8`, `AVA`, `Kurdsat`, `Payam`, `Waar`, `Zagros`, `Rojava`, `Ronahî`, `Stêrk`, `Çira`, `Zagros 24`, `Rojhelat`, `Medya Haber`).
- Clone **`Streamlink (1080p,best)`** for **`TRT Kurdî`**.
- Optional **`KurdMax`** Referer profile: `--http-header Referer=https://www.kurdmax.tv/ --http-header User-Agent={userAgent} --ffmpeg-fout mpegts --stdout {streamUrl} best`.
- **Tailscale Private HTTPS:** Add `100.64.0.0/10` to Dispatcharr's M3U/EPG allowlist and run `tailscale serve --bg 8096`.

</details>

<details>
<summary><strong>Repository Structure</strong></summary>

```text
├── web/                  # Zero-build Cinema PWA, self-hosted hls.min.js, fonts, Service Worker, MSX portal
├── functions/            # Cloudflare Pages middleware (signed TV cookies, CORS sync, error webhook)
├── tizen/                # Samsung Tizen 5.0+ config.xml & hardware webapis.avplay remote adapter
├── scripts/              # Stdlib Python catalog/EPG/MSX/Tizen/USB builders & VIDAA LAN helper
├── config/               # Curated Kurdish overrides, Starter Packs, extra sources & bilingual EPG schedules
├── dist/                 # Verified catalog.json, starter-packs.json, M3U8 playlists & XMLTV EPG
├── tests/                # 170+ automated Node.js & Python tests
└── .github/workflows/    # Daily 04:00 UTC catalog refresh + push/PR CI verification
```

</details>

---

## Verification & Open-Source Governance

Run the complete verification gate (Node.js + Python tests, MSX build, Tizen 5.0+ `.wgt` + Chromium 63 CSS & runtime API validator, Docker Compose check, sync-bloat hygiene, and `repo-guard`):

```bash
./scripts/verify.sh
```

- **License:** [MIT License](LICENSE)
- **Third-Party Attributions:** [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) (`hls.js` Apache-2.0, `Vazirmatn` & `Noto Sans Arabic` SIL OFL-1.1, `iptv-org` Unlicense/CC0)
- **Security Policy:** [SECURITY.md](SECURITY.md) · **Contributing:** [CONTRIBUTING.md](CONTRIBUTING.md)
