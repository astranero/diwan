/**
 * Playback recovery, Wake Lock, HLS configuration, and compact error-code helpers.
 * Extracted from player.js to keep StreamPlayer cohesive and under 600 lines.
 * Unique top-level prefix (`playerRec*`) for single-IIFE Tizen 5.0 bundling.
 */

export const PLAYER_REC_YT_RE = /^UC[A-Za-z0-9_-]{18,32}$/;
export const PLAYER_REC_BACKOFF_MS = [3000, 8000, 18000];
const PLAYER_REC_NONFATAL_MEDIA = new Set(["bufferAddCodecError", "bufferAppendError", "fragParsingError"]);
const PLAYER_REC_PERMANENT_HTTP = new Set([401, 403, 404, 410, 451]);
const PLAYER_REC_MANIFEST_ERRORS = new Set(["manifestLoadError", "manifestLoadTimeOut", "manifestParsingError"]);
const PLAYER_REC_YT_ORIGINS = new Set(["https://www.youtube.com", "https://www.youtube-nocookie.com"]);
const PLAYER_REC_YT_FATAL = new Set([100, 101, 150, 153]);
const PLAYER_REC_CAST_APP_ID = "CC1AD845";

/** Return true when native Fetch + AbortSignal + ReadableStream are available (excludes Tizen 5.0 polyfill & file://). */
export function playerRecSupportsNoReferrerFetch() {
  if (globalThis.location?.protocol === "file:") { return false; }
  return typeof globalThis.Request === "function"
    && typeof globalThis.AbortSignal === "function"
    && typeof globalThis.ReadableStream === "function";
}

/** Return active hls.js transport loader name for diagnostics telemetry. */
export function playerRecGetLoaderMode() {
  return playerRecSupportsNoReferrerFetch() ? "fetch-no-referrer" : "xhr";
}

/** Append a one-shot cache-busting query token to Akamai or busted .m3u8 manifest URLs. */
export function playerRecApplyCacheBust(url, forceBust = false) {
  if (typeof url !== "string" || !url || url.includes("?") || !/\.m3u8$/i.test(url)) { return url; }
  const isAkamai = /^https:\/\/hlspackager\.akamaized\.net\//i.test(url);
  return isAkamai || forceBust ? `${url}?_ktv=${Date.now()}` : url;
}

/** Return true if an HTTP status code represents a permanent error that should fail over immediately. */
export function playerRecIsPermanentHttpError(httpCode) {
  return PLAYER_REC_PERMANENT_HTTP.has(Number(httpCode || 0));
}

/** Classify a fatal HLS network error into "fail_fast", "reload_manifest", or "start_load". */
export function playerRecClassifyNetworkFatal(data) {
  if (playerRecIsPermanentHttpError(data?.response?.code)) { return "fail_fast"; }
  if (PLAYER_REC_MANIFEST_ERRORS.has(String(data?.details || ""))) { return "reload_manifest"; }
  return "start_load";
}

/** Return true only when mediaError actually indicates a codec/demux/decode issue (never on buffer stall). */
export function playerRecIsAudioCodecError(data, videoEl) {
  const details = String(data?.details || "");
  if (details === "bufferStalledError" || details === "bufferNudgeOnStall" || details === "bufferSeekOverHole") {
    return false;
  }
  const vCode = Number(videoEl?.error?.code || 0);
  return !details || PLAYER_REC_NONFATAL_MEDIA.has(details) || vCode === 3 || vCode === 4;
}

function playerRecReattachClean(hls, videoEl, activeHlsUrl) {
  hls.detachMedia();
  playerRecResetVideoElement(videoEl);
  hls.attachMedia(videoEl);
  if (activeHlsUrl && typeof hls.loadSource === "function") {
    hls.loadSource(playerRecApplyCacheBust(activeHlsUrl, true));
  }
}

function playerRecRecoverStall(hls, videoEl, activeHlsUrl, state) {
  if (state.mediaRecoveryCount === 0 && typeof hls.startLoad === "function") {
    state.mediaRecoveryCount += 1;
    playerRecSeekToLiveEdge(videoEl, hls);
    hls.startLoad(-1);
    return true;
  }
  if (state.mediaRecoveryCount < 2 && typeof hls.detachMedia === "function") {
    state.mediaRecoveryCount += 1;
    playerRecReattachClean(hls, videoEl, activeHlsUrl);
    return true;
  }
  return false;
}

/** Recover fatal mediaError safely: live-edge seek / clean re-attach on stalls, swapAudioCodec only on codec errors. */
export function playerRecRecoverFatalMedia(hls, videoEl, data, activeHlsUrl, state) {
  if (data?.details === "bufferStalledError") {
    return playerRecRecoverStall(hls, videoEl, activeHlsUrl, state);
  }
  if (Boolean(videoEl?.error) && state.mediaRecoveryCount < 1 && typeof hls.detachMedia === "function") {
    state.mediaRecoveryCount += 1;
    playerRecReattachClean(hls, videoEl, activeHlsUrl);
    return true;
  }
  if (typeof hls.recoverMediaError !== "function") { return false; }
  if (state.mediaRecoveryCount < 1) { state.mediaRecoveryCount += 1; hls.recoverMediaError(); return true; }
  if (playerRecIsAudioCodecError(data, videoEl) && state.audioSwapCount < 1 && typeof hls.swapAudioCodec === "function") {
    state.audioSwapCount += 1;
    hls.swapAudioCodec();
    hls.recoverMediaError();
    return true;
  }
  return false;
}

/** Format structured metadata & user-facing detail tag for an HLS error event. */
export function playerRecFormatHlsErrorMeta(hls, data, activeHlsUrl) {
  const d = data || {};
  const httpCode = Number(d.response?.code) || 0;
  const fatal = Boolean(d.fatal);
  const detailTag = httpCode >= 400
    ? `HTTP ${httpCode}`
    : (fatal && d.details ? String(d.details).replace(/Error$/i, "").toUpperCase() : "");
  return {
    httpCode,
    detailTag,
    summary: `${d.type || "unknown"}/${d.details || "error"}`,
    meta: {
      fatal, type: d.type, details: d.details, httpStatus: d.response?.code,
      url: [d.frag?.url, d.url, activeHlsUrl].find(Boolean) || "",
      reason: [d.reason, d.error?.message, d.err?.message].find(Boolean) || "",
      hlsLevel: hls.currentLevel, audioTrack: hls.audioTrack, loader: playerRecGetLoaderMode(),
    },
  };
}

/** True when live video progress proves a stuck tuning/buffering overlay should clear. */
export function playerRecShouldAutoMarkPlaying(phase, activeMode, videoEl) {
  if (activeMode !== "hls" || videoEl.paused) { return false; }
  if (phase !== "tuning" && phase !== "buffering") { return false; }
  return Number(videoEl.readyState || 0) >= 3 && Number(videoEl.currentTime || 0) > 0;
}

/** Snap back to live edge if a foregrounded browser tab fell far behind live. */
export function playerRecResumeOnVisible(activeMode, hlsInstance, videoEl) {
  if (document.hidden || activeMode !== "hls" || !hlsInstance || videoEl.paused) { return; }
  const behind = Number(hlsInstance.liveSyncPosition || 0) - Number(videoEl.currentTime || 0);
  if (behind > 8 || Number(videoEl.readyState || 0) < 3) {
    playerRecSeekToLiveEdge(videoEl, hlsInstance);
    hlsInstance.startLoad?.();
  }
}

/** Fully clear a video element's src and HTMLMediaElement.error state before re-attaching. */
export function playerRecResetVideoElement(videoEl) {
  if (!videoEl) { return; }
  videoEl.pause?.();
  videoEl.removeAttribute?.("src");
  videoEl.load?.();
}

/** Return selectable HLS quality levels (empty when single-level or native/YouTube). */
export function playerRecGetQualityLevels(hlsInstance) {
  const levels = hlsInstance?.levels;
  if (!Array.isArray(levels) || levels.length <= 1) { return []; }
  const activeIdx = typeof hlsInstance.currentLevel === "number" ? hlsInstance.currentLevel : -1;
  const out = [{ index: -1, height: 0, bitrate: 0, active: activeIdx === -1 }];
  for (let i = levels.length - 1; i >= 0; i -= 1) {
    out.push({ index: i, height: levels[i].height || 0, bitrate: levels[i].bitrate || 0, active: activeIdx === i });
  }
  return out;
}

/** Snapshot HTMLMediaElement.error & buffered duration for rich diagnostics logging. */
export function playerRecVideoDiag(videoEl) {
  const out = {};
  const err = videoEl?.error;
  if (err && typeof err.code === "number") {
    out.videoErrorCode = err.code;
    if (err.message) { out.videoErrorMessage = String(err.message).slice(0, 140); }
  }
  const buf = videoEl?.buffered;
  if (buf && buf.length > 0 && typeof videoEl.currentTime === "number") {
    try {
      const ahead = Number(buf.end(buf.length - 1)) - Number(videoEl.currentTime || 0);
      if (Number.isFinite(ahead)) { out.bufferedSec = Math.round(ahead * 10) / 10; }
    } catch { /* ignore invalid TimeRanges */ }
  }
  return out;
}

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

/** Mount a hardened YouTube live iframe inside `hostEl` with strict-origin-when-cross-origin. */
export function playerRecMountYouTubeIframe(hostEl, channelId, title) {
  const iframe = document.createElement("iframe");
  iframe.className = "yt-embed";
  iframe.title = `${title} Live`;
  iframe.src = playerRecBuildYouTubeEmbedUrl(channelId);
  iframe.allow = "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen";
  iframe.referrerPolicy = "strict-origin-when-cross-origin";
  iframe.addEventListener?.("load", () => {
    try { iframe.contentWindow?.postMessage(JSON.stringify({ event: "listening" }), "https://www.youtube.com"); } catch { /* ignore */ }
  });
  hostEl.replaceChildren(iframe);
  hostEl.hidden = false;
  return iframe;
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

function playerRecMakeLoaderStats() {
  return {
    aborted: false, loaded: 0, retry: 0, total: 0, chunkCount: 0, bwEstimate: 0,
    loading: { start: 0, first: 0, end: 0 },
    parsing: { start: 0, end: 0 },
    buffering: { start: 0, first: 0, end: 0 },
  };
}

function playerRecBuildFetchInit(context, signal) {
  const headers = new globalThis.Headers(context?.headers || {});
  if (context?.rangeEnd) {
    headers.set("Range", `bytes=${context.rangeStart || 0}-${String(context.rangeEnd - 1)}`);
  }
  return { method: "GET", mode: "cors", credentials: "omit", referrerPolicy: "no-referrer", signal, headers };
}

function playerRecReadFetchPayload(resp, responseType) {
  if (responseType === "arraybuffer") { return resp.arrayBuffer(); }
  if (responseType === "json") { return resp.json(); }
  return resp.text();
}

function playerRecParseContentLength(resp) {
  const raw = resp?.headers?.get?.("Content-Length");
  const len = raw ? parseInt(raw, 10) : 0;
  return Number.isFinite(len) && len > 0 ? len : 0;
}

function playerRecPerfNow() {
  return typeof globalThis.performance?.now === "function" ? globalThis.performance.now() : Date.now();
}

function playerRecSetLoaderTimeout(loader, ms, onTimeout) {
  if (loader.requestTimeout) { clearTimeout(loader.requestTimeout); loader.requestTimeout = null; }
  if (Number.isFinite(ms) && ms > 0) {
    loader.requestTimeout = setTimeout(() => { loader.requestTimeout = null; onTimeout(); }, ms);
    loader.requestTimeout?.unref?.();
  }
}

function playerRecOnFetchHeaders(loader, resp, meta) {
  loader.response = resp;
  const stats = loader.stats;
  stats.loading.first = Math.max(playerRecPerfNow(), stats.loading.start);
  const remaining = Math.max(1000, meta.maxLoadMs - (stats.loading.first - stats.loading.start));
  playerRecSetLoaderTimeout(loader, remaining, meta.onTimeout);
  if (!resp.ok) {
    const err = new Error(resp.statusText || `HTTP ${resp.status}`);
    err.httpCode = resp.status;
    err.resp = resp;
    throw err;
  }
  stats.total = playerRecParseContentLength(resp) || stats.total;
  return playerRecReadFetchPayload(resp, meta.context?.responseType);
}

function playerRecOnFetchBody(loader, data, meta) {
  const resp = loader.response;
  const stats = loader.stats;
  if (!resp || stats.aborted) { return; }
  playerRecSetLoaderTimeout(loader, 0, meta.onTimeout);
  stats.loading.end = Math.max(playerRecPerfNow(), stats.loading.first);
  const len = meta.context?.responseType === "arraybuffer" ? data?.byteLength : data?.length;
  if (len) { stats.loaded = len; stats.total = len; }
  const out = { url: resp.url || meta.reqUrl, data, code: resp.status };
  meta.callbacks?.onProgress?.(stats, meta.context, data, resp);
  meta.callbacks?.onSuccess?.(out, stats, meta.context, resp);
}

function playerRecRunFetchLoad(loader, context, config, callbacks, shouldBustFn) {
  const stats = loader.stats;
  stats.loading.start = playerRecPerfNow();
  const reqUrl = playerRecApplyCacheBust(context?.url || "", shouldBustFn());
  const policy = config?.loadPolicy || {};
  const ttfbMs = Number(policy.maxTimeToFirstByteMs || policy.maxLoadTimeMs || 10000);
  const maxLoadMs = Number(policy.maxLoadTimeMs || 25000);
  const onTimeout = () => { loader._abortInternal(); callbacks?.onTimeout?.(stats, context, loader.response); };
  const meta = { context, callbacks, reqUrl, maxLoadMs, onTimeout };
  playerRecSetLoaderTimeout(loader, ttfbMs, onTimeout);

  globalThis.fetch(reqUrl, playerRecBuildFetchInit(context, loader.controller?.signal))
    .then((resp) => playerRecOnFetchHeaders(loader, resp, meta))
    .then((data) => playerRecOnFetchBody(loader, data, meta))
    .catch((err) => {
      playerRecSetLoaderTimeout(loader, 0, onTimeout);
      if (stats.aborted) { return; }
      callbacks?.onError?.({ code: Number(err?.httpCode || 0), text: err?.message || "fetch error" }, context, err?.resp || null, stats);
    });
}

/** Build an atomic Fetch loader class (referrerPolicy: no-referrer, progressive: false) compatible with hls.js. */
export function playerRecCreateFetchLoaderClass(shouldBustFn) {
  return class NoReferrerFetchLoader {
    constructor() {
      this.stats = playerRecMakeLoaderStats();
      this.controller = typeof globalThis.AbortController === "function" ? new globalThis.AbortController() : null;
      this.response = null;
      this.context = null;
      this.callbacks = null;
      this.requestTimeout = null;
    }
    _abortInternal() {
      if (this.requestTimeout) { clearTimeout(this.requestTimeout); this.requestTimeout = null; }
      if (this.controller && !this.stats.loading.end) { this.stats.aborted = true; this.controller.abort(); }
    }
    abort() {
      this._abortInternal();
      this.callbacks?.onAbort?.(this.stats, this.context, this.response);
    }
    destroy() {
      this._abortInternal();
      this.response = null; this.context = null; this.callbacks = null; this.controller = null;
    }
    getCacheAge() {
      const raw = this.response?.headers?.get?.("age");
      return raw ? parseFloat(raw) : null;
    }
    getResponseHeader(name) {
      return this.response?.headers?.get?.(name) || null;
    }
    load(context, config, callbacks) {
      this.context = context;
      this.callbacks = callbacks;
      playerRecRunFetchLoad(this, context, config, callbacks, shouldBustFn);
    }
  };
}

/** Build hls.js configuration with atomic no-referrer FetchLoader & resilient live gap tolerances. */
export function playerRecBuildHlsConfig(shouldBustFn, extraOpts = null) {
  const retryCfg = { maxNumRetry: 2, retryDelayMs: 600, maxRetryDelayMs: 2500 };
  const cfg = {
    enableWorker: true,
    lowLatencyMode: false,
    progressive: false,
    startFragPrefetch: false,
    liveSyncDurationCount: 3,
    liveMaxLatencyDurationCount: 10,
    maxBufferHole: 0.5,
    nudgeOffset: 0.2,
    nudgeMaxRetry: 6,
    highBufferWatchdogPeriod: 3,
    backBufferLength: 30,
    fragLoadPolicy: {
      default: { maxTimeToFirstByteMs: 8000, maxLoadTimeMs: 25000, timeoutRetry: retryCfg, errorRetry: retryCfg },
    },
    xhrSetup: (xhr, url) => {
      const next = playerRecApplyCacheBust(url, shouldBustFn());
      if (next !== url) { xhr.open("GET", next, true); }
    },
  };
  if (playerRecSupportsNoReferrerFetch()) {
    cfg.loader = playerRecCreateFetchLoaderClass(shouldBustFn);
  }
  return extraOpts ? { ...cfg, ...extraOpts } : cfg;
}

/** Handle non-fatal hls.js fragment/media errors without burning the fatal media recovery slot. */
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
