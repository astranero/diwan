/**
 * Playback recovery, Wake Lock, HLS configuration, and compact error-code helpers.
 * Extracted from player.js to keep StreamPlayer cohesive and under 600 lines.
 * Unique top-level prefix (`playerRec*`) for single-IIFE Tizen 5.0 bundling.
 */

export const PLAYER_REC_YT_RE = /^UC[A-Za-z0-9_-]{18,32}$/;
export const PLAYER_REC_BACKOFF_MS = [3000, 8000, 18000];
const PLAYER_REC_NONFATAL_MEDIA = new Set(["bufferAddCodecError", "bufferAppendError", "fragParsingError"]);
const PLAYER_REC_YT_ORIGINS = new Set(["https://www.youtube.com", "https://www.youtube-nocookie.com"]);
const PLAYER_REC_YT_FATAL = new Set([100, 101, 150, 153]);
const PLAYER_REC_CAST_APP_ID = "CC1AD845";

/** Detect Apple Safari (which prioritizes native HLS + AirPlay). */
export function playerRecIsAppleSafari() {
  const ua = String(globalThis.navigator?.userAgent || "");
  return /Safari/i.test(ua) && !/Chrome|Chromium|CriOS|FxiOS|Edg|OPR|Odin|Android/i.test(ua);
}

/** Seek an active live video element back near its live edge on resume. */
export function playerRecSeekToLiveEdge(videoEl, hlsInstance) {
  const syncPos = Number(hlsInstance?.liveSyncPosition);
  if (Number.isFinite(syncPos) && syncPos > 0 && Math.abs(syncPos - Number(videoEl.currentTime || 0)) > 2) {
    try { videoEl.currentTime = syncPos; } catch { /* ignore unseekable range */ }
    return;
  }
  const seekable = videoEl?.seekable;
  if (seekable && seekable.length > 0) {
    const endPos = Number(seekable.end(seekable.length - 1));
    if (Number.isFinite(endPos) && endPos > Number(videoEl.currentTime || 0) + 3) {
      try { videoEl.currentTime = Math.max(0, endPos - 1); } catch { /* ignore */ }
    }
  }
}

/** Build hardened YouTube live iframe embed URL. */
export function playerRecBuildYouTubeEmbedUrl(channelId) {
  const params = new URLSearchParams({ channel: channelId, autoplay: "1", rel: "0", enablejsapi: "1" });
  const pageOrigin = globalThis.location?.origin;
  if (pageOrigin && pageOrigin.startsWith("http")) { params.set("origin", pageOrigin); }
  return `https://www.youtube.com/embed/live_stream?${params.toString()}`;
}

/** Return true if a YouTube postMessage event reports an offline or fatal live embed error. */
export function playerRecIsYoutubeOfflineMessage(event) {
  if (!PLAYER_REC_YT_ORIGINS.has(event?.origin)) { return false; }
  let msg = event.data;
  if (typeof msg === "string") {
    try { msg = JSON.parse(msg); } catch { return false; }
  }
  if (!msg || typeof msg !== "object") { return false; }
  const fatalErr = msg.event === "onError" && PLAYER_REC_YT_FATAL.has(Number(msg.info));
  const offlineLive = msg.event === "infoDelivery" && msg.info?.videoData?.video_id === "live_stream";
  return fatalErr || offlineLive;
}

/** Wire Google Cast SDK availability callback and return configuration helper. */
export function playerRecInitCast(onReady) {
  const onCastApiAvailable = (isAvailable) => {
    if (!isAvailable || !globalThis.cast?.framework) { return; }
    globalThis.cast.framework.CastContext.getInstance().setOptions({
      receiverApplicationId: PLAYER_REC_CAST_APP_ID,
      autoJoinPolicy: globalThis.chrome?.cast?.AutoJoinPolicy?.ORIGIN_SCOPED,
    });
    onReady();
  };
  globalThis.__onGCastApiAvailable = onCastApiAvailable;
  if (globalThis.cast?.framework) { onCastApiAvailable(true); }
}

/** Cast an active HLS stream URL to the active Chromecast session. */
export async function playerRecCastStream(hlsUrl, title) {
  if (!hlsUrl || !globalThis.cast?.framework || !globalThis.chrome?.cast) { return true; }
  try {
    const ctx = globalThis.cast.framework.CastContext.getInstance();
    await ctx.requestSession();
    const session = ctx.getCurrentSession();
    if (!session) { return true; }
    const mediaInfo = new globalThis.chrome.cast.media.MediaInfo(hlsUrl, "application/x-mpegurl");
    const meta = new globalThis.chrome.cast.media.GenericMediaMetadata();
    meta.title = title || "Diwan";
    mediaInfo.metadata = meta;
    await session.loadMedia(new globalThis.chrome.cast.media.LoadRequest(mediaInfo));
    return true;
  } catch {
    return false;
  }
}

/** Return verified live YouTube channel ID for automatic web failover, or "" if ineligible. */
export function playerRecCanAutoYoutube(channel, requestedMode) {
  if (requestedMode === "hls" || globalThis.location?.protocol === "file:") {
    return "";
  }
  const yt = channel?.youtube;
  if (!yt || yt.live_now !== true || !PLAYER_REC_YT_RE.test(String(yt.channel_id || ""))) {
    return "";
  }
  return yt.channel_id;
}

/** Build a compact human-readable error badge (e.g. "K24 · HTTP 500") for the Error Card. */
export function playerRecFormatErrorCode(channel, detail) {
  const rawName = String(channel?.name_en || channel?.name_kmr || channel?.id || "TV")
    .replace(/[^A-Za-z0-9]/g, "")
    .toUpperCase();
  const prefix = (rawName.slice(0, 4) || "TV");
  const code = String(detail || "ERROR").toUpperCase().slice(0, 16);
  return `${prefix} · ${code}`;
}

/** Build hls.js configuration with Akamai / stale-manifest cache-busting. */
export function playerRecBuildHlsConfig(shouldBustFn) {
  const retryCfg = { maxNumRetry: 2, retryDelayMs: 600, maxRetryDelayMs: 2500 };
  return {
    enableWorker: true,
    lowLatencyMode: false,
    startFragPrefetch: false,
    liveSyncDurationCount: 3,
    backBufferLength: 30,
    fragLoadPolicy: {
      default: { maxTimeToFirstByteMs: 8000, maxLoadTimeMs: 16000, timeoutRetry: retryCfg, errorRetry: retryCfg },
    },
    xhrSetup: (xhr, url) => {
      const isAkamai = typeof url === "string" && /^https:\/\/hlspackager\.akamaized\.net\//i.test(url);
      if ((isAkamai || shouldBustFn()) && typeof url === "string" && !url.includes("?") && /\.m3u8$/i.test(url)) {
        xhr.open("GET", `${url}?_ktv=${Date.now()}`, true);
      }
    },
  };
}

/** Handle non-fatal hls.js fragment/media errors with cache-busting and single media recovery. */
export function playerRecHandleNonFatal(hls, data, mediaErrType, callbacks) {
  if (data?.details === "fragLoadError") {
    const code = Number(data?.response?.code || 0);
    if (code === 0 || code === 404 || code >= 500) {
      callbacks.onBustCache();
    }
  }
  const recoverable = PLAYER_REC_NONFATAL_MEDIA.has(data?.details);
  if (data?.type === mediaErrType && recoverable && typeof hls.recoverMediaError === "function") {
    callbacks.onRecoverMedia(hls);
  }
}

function playerRecBuildMediaMetadata(channel) {
  if (typeof globalThis.MediaMetadata !== "function") { return null; }
  const logo = typeof channel.logo === "string" && channel.logo.startsWith("https://") ? channel.logo : "";
  return new globalThis.MediaMetadata({
    title: channel.name_en || channel.name_kmr || channel.name_ckb || channel.id,
    artist: "Diwan Live TV",
    album: channel.category || "Live",
    artwork: logo ? [{ src: logo, sizes: "512x512", type: "image/png" }] : [],
  });
}

/** Sync lock-screen / AirPlay Media Session metadata and CH-/CH+ handlers when supported. */
export function playerRecUpdateMediaSession(channel, handlers = {}) {
  const ms = globalThis.navigator?.mediaSession;
  if (!ms) { return; }
  try {
    ms.metadata = channel ? playerRecBuildMediaMetadata(channel) : null;
    if (!channel) { return; }
    for (const [name, fn] of [["previoustrack", handlers.onPrev], ["nexttrack", handlers.onNext], ["play", handlers.onPlay], ["pause", handlers.onPause]]) {
      if (typeof fn === "function") { ms.setActionHandler(name, fn); }
    }
  } catch {
    // Ignore unsupported MediaSession actions on Smart TV browsers.
  }
}

/** Guarded Screen Wake Lock wrapper so TVs/tablets stay awake during live playback. */
export function playerRecCreateWakeLock() {
  let sentinel = null;
  let pending = false;
  return {
    acquire() {
      const wl = globalThis.navigator?.wakeLock;
      if (!wl || typeof wl.request !== "function" || sentinel || pending) { return; }
      pending = true;
      Promise.resolve(wl.request("screen"))
        .then((lock) => {
          sentinel = lock;
          sentinel?.addEventListener?.("release", () => { sentinel = null; });
        })
        .catch(() => {})
        .finally(() => { pending = false; });
    },
    release() {
      const active = sentinel;
      sentinel = null;
      if (active && typeof active.release === "function") {
        Promise.resolve(active.release()).catch(() => {});
      }
    },
  };
}

/** Bounded exponential-backoff + online-event reconnect guard for dropped Wi-Fi / live feeds. */
export function playerRecCreateReconnectGuard(delaysMs = PLAYER_REC_BACKOFF_MS) {
  const scheduleList = Array.isArray(delaysMs) ? delaysMs : PLAYER_REC_BACKOFF_MS;
  let attempt = 0;
  let timer = null;
  let onlineCb = null;

  const clearTimer = () => {
    if (timer) { clearTimeout(timer); timer = null; }
  };

  const detachOnline = () => {
    if (onlineCb && typeof globalThis.removeEventListener === "function") {
      globalThis.removeEventListener("online", onlineCb);
    }
    onlineCb = null;
  };

  return {
    reset() {
      attempt = 0;
      clearTimer();
      detachOnline();
    },
    schedule(onReconnect) {
      clearTimer();
      detachOnline();
      if (typeof globalThis.addEventListener === "function") {
        onlineCb = () => {
          clearTimer();
          detachOnline();
          onReconnect("online");
        };
        globalThis.addEventListener("online", onlineCb);
      }
      if (attempt >= scheduleList.length) { return false; }
      const delay = Number(scheduleList[attempt]);
      attempt += 1;
      if (!(delay >= 0)) { return false; }
      timer = setTimeout(() => {
        timer = null;
        onReconnect("backoff");
      }, delay);
      timer?.unref?.();
      return true;
    },
    getAttempt() {
      return attempt;
    },
  };
}
