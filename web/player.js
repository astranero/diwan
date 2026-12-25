/**
 * Playback engine for Track A PWA & Samsung Tizen TV bundle:
 * - Native Safari HLS prioritized (restoring AirPlay) or hls.js with non-fatal
 *   audio/media recovery, quality level switching, telemetry, and backup failover.
 * - Optional Samsung TV native webapis.avplay adapter hook (`__KTV_TV_ADAPTER__`).
 * - Autoplay NotAllowedError recovery, YouTube offline detection, and Google Cast.
 */

import { errLogRecord } from "./error-log.js";
import {
  PLAYER_REC_BACKOFF_MS, PLAYER_REC_YT_RE, playerRecBuildHlsConfig, playerRecBuildYouTubeEmbedUrl,
  playerRecCanAutoYoutube, playerRecCastStream, playerRecCreateReconnectGuard, playerRecCreateWakeLock,
  playerRecFormatErrorCode, playerRecHandleNonFatal, playerRecInitCast, playerRecIsAppleSafari,
  playerRecIsYoutubeOfflineMessage, playerRecSeekToLiveEdge, playerRecUpdateMediaSession,
} from "./player-recovery.js";

const NATIVE_HLS_STALL_TIMEOUT_MS = 8000;
const HLS_STALL_TIMEOUT_MS = 10000;

export class StreamPlayer {
  constructor(refs) {
    this.videoEl = refs.videoEl;
    this.youtubeHostEl = refs.youtubeHostEl;
    this.statusEl = refs.statusEl;
    this.castBtn = refs.castBtn;
    this.unmuteBtn = refs.unmuteBtn || null;
    this.onError = refs.onError;
    this.onYoutubeOffline = refs.onYoutubeOffline || null;
    this.onStateChange = refs.onStateChange || null;
    this.onTelemetry = refs.onTelemetry || null;
    this.onZap = refs.onZap || null;
    this.nativeStallTimeoutMs = Number(refs.nativeStallTimeoutMs || NATIVE_HLS_STALL_TIMEOUT_MS);
    this.hlsStallTimeoutMs = Number(refs.hlsStallTimeoutMs || HLS_STALL_TIMEOUT_MS);
    this.hlsInstance = null;
    this.hlsStallTimer = null;
    this.hlsStallRetries = 0;
    this.networkRecoveryCount = 0;
    this.bustPlaylistCache = false;
    this.activeHlsUrl = null;
    this.activeChannel = null;
    this.activeMode = "none";
    this.lastRequestedMode = "auto";
    this.castConfigured = false;
    this.nativeErrorHandler = null;
    this.nativeReadyHandler = null;
    this.nativeStallTimer = null;
    this.ytMessageHandler = null;
    this.mediaRecoveryCount = 0;
    this.audioSwapCount = 0;
    this.lastErrorDetail = "";
    this.wakeLock = playerRecCreateWakeLock();
    this.reconnectGuard = playerRecCreateReconnectGuard(refs.reconnectDelaysMs ?? PLAYER_REC_BACKOFF_MS);
    this._initAudioListeners();
    this._initCastListener();
  }

  /** Explicitly unmute video, restore volume if 0, and resume playback. */
  unmute() {
    this.videoEl.muted = false;
    if (typeof this.videoEl.volume === "number" && this.videoEl.volume === 0) { this.videoEl.volume = 1; }
    this._updateUnmuteButton();
    if (this.videoEl.paused) { Promise.resolve(this.videoEl.play()).catch(() => {}); }
  }

  /** Toggle muted state cleanly and return resulting muted boolean. */
  toggleMute() {
    if (this.videoEl.muted || this.videoEl.volume === 0) {
      this.unmute();
      return false;
    }
    this.videoEl.muted = true;
    this._updateUnmuteButton();
    return true;
  }

  /** Set volume cleanly (0..1), unmuting when > 0 and muting when 0. */
  setVolume(level) {
    const clamped = Math.max(0, Math.min(1, Number(level)));
    if (Number.isNaN(clamped)) { return 0; }
    this.videoEl.volume = clamped;
    this.videoEl.muted = clamped === 0;
    this._updateUnmuteButton();
    return clamped;
  }

  /** Toggle Play/Pause on the active HLS video element; jumps back to live edge or retries if detached. */
  togglePlayPause() {
    if (this.activeMode === "none" && this.activeChannel) {
      return this.retry() === "hls";
    }
    if (this.activeMode !== "hls" || this.videoEl.hidden) { return false; }
    if (this.videoEl.paused) {
      if (!this.hlsInstance && !this.videoEl.src && !globalThis.__KTV_TV_ADAPTER__ && this.activeChannel) {
        return this.retry() === "hls";
      }
      playerRecSeekToLiveEdge(this.videoEl, this.hlsInstance);
      if (typeof this.hlsInstance?.startLoad === "function") {
        this.hlsInstance.startLoad();
      }
      this._playVideoWithRecovery(this.activeHlsUrl);
      return true;
    }
    this.videoEl.pause();
    return false;
  }

  /** Retry active channel using its last requested playback mode. */
  retry() {
    return this.activeChannel ? this.play(this.activeChannel, this.lastRequestedMode || "auto") : "none";
  }

  /** Return selectable HLS quality levels (empty when single-level or native/YouTube). */
  getQualityLevels() {
    const levels = this.hlsInstance?.levels;
    if (!Array.isArray(levels) || levels.length <= 1) { return []; }
    const activeIdx = typeof this.hlsInstance.currentLevel === "number" ? this.hlsInstance.currentLevel : -1;
    const out = [{ index: -1, height: 0, bitrate: 0, active: activeIdx === -1 }];
    for (let i = levels.length - 1; i >= 0; i -= 1) {
      out.push({ index: i, height: levels[i].height || 0, bitrate: levels[i].bitrate || 0, active: activeIdx === i });
    }
    return out;
  }

  /** Switch hls.js quality level (-1 = Auto, or explicit level index). */
  setQualityLevel(levelIndex) {
    if (!this.hlsInstance || typeof levelIndex !== "number") { return false; }
    this.hlsInstance.currentLevel = levelIndex;
    this._emitHlsTelemetry(levelIndex);
    return true;
  }

  /** Trigger native Safari AirPlay device picker when supported. */
  showAirPlayPicker() {
    if (typeof this.videoEl.webkitShowPlaybackTargetPicker !== "function") { return false; }
    this.videoEl.webkitShowPlaybackTargetPicker();
    return true;
  }

  /** Stop and detach any active HLS instance, TV adapter, or YouTube iframe. */
  stop(resetMedia = true) {
    this._clearNativeErrorHandler();
    this._clearHlsStallTimer();
    this._clearYoutubeMessageHandler();
    this.reconnectGuard.reset();
    this.wakeLock.release();
    globalThis.__KTV_TV_ADAPTER__?.stop?.();
    if (this.hlsInstance) {
      this.hlsInstance.destroy();
      this.hlsInstance = null;
    }
    this.videoEl.pause();
    if (resetMedia) {
      this.videoEl.removeAttribute("src");
      this.videoEl.load();
    }
    this.videoEl.hidden = true;
    this.youtubeHostEl.replaceChildren();
    this.youtubeHostEl.hidden = true;
    this.activeHlsUrl = null;
    this.activeMode = "none";
    this._updateUnmuteButton();
    this._updateCastButton();
    if (resetMedia) { this.onStateChange?.("idle", null); }
  }

  /** Determine whether a channel's HLS stream can be played in this environment. */
  canPlayHls(channel) {
    if (!channel?.hls_url || !channel.native_ok || channel.probe_status === "expired_tls_native_only") {
      return false;
    }
    if (globalThis.__KTV_TV_ADAPTER__?.canPlayHls) {
      return Boolean(globalThis.__KTV_TV_ADAPTER__.canPlayHls(channel));
    }
    if (channel.browser_ok) { return true; }
    return String(channel.hls_url).startsWith("https://") && this._isNativeOnlyHlsBrowser();
  }

  /** Play a channel in "hls" or "youtube" mode (auto-selects best default). */
  play(channel, requestedMode = "auto") {
    const mode = this._chooseMode(channel, requestedMode);
    this.stop(mode !== "hls");
    this.activeChannel = channel;
    this.lastRequestedMode = requestedMode;
    playerRecUpdateMediaSession(channel, {
      onPrev: this.onZap ? () => this.onZap(-1) : null,
      onNext: this.onZap ? () => this.onZap(1) : null,
      onPlay: () => this.togglePlayPause(),
      onPause: () => this.videoEl.pause(),
    });
    this.onStateChange?.("tuning", channel);
    if (mode === "hls") {
      this._playHlsQueue(channel, [channel.hls_url, ...(channel.backup_hls || [])].filter(Boolean));
      return "hls";
    }
    if (mode === "youtube") {
      this._playYouTube(channel.youtube.channel_id, channel.name_en || channel.id);
      return "youtube";
    }
    this.activeMode = "native_only";
    this.statusEl.hidden = false;
    this.onStateChange?.("error", { key: "nativeOnlyNote", channel });
    this.onError("nativeOnlyNote");
    return "native_only";
  }

  _chooseMode(channel, requestedMode) {
    const canHls = this.canPlayHls(channel);
    const canYt = Boolean(channel.youtube?.channel_id && PLAYER_REC_YT_RE.test(channel.youtube.channel_id));
    if (requestedMode === "youtube" && canYt) { return "youtube"; }
    if (requestedMode === "hls" && canHls) { return "hls"; }
    if (canHls) { return "hls"; }
    return canYt ? "youtube" : "native_only";
  }

  _supportsNativeHls() {
    return Boolean(this.videoEl.canPlayType("application/vnd.apple.mpegurl"));
  }

  _shouldPreferNativeHls() {
    const hasHlsJs = Boolean(globalThis.Hls && globalThis.Hls.isSupported());
    return this._supportsNativeHls() && (!hasHlsJs || playerRecIsAppleSafari());
  }

  _isNativeOnlyHlsBrowser() {
    return !(globalThis.Hls && globalThis.Hls.isSupported()) && this._supportsNativeHls();
  }

  _initAudioListeners() {
    this.videoEl.addEventListener("volumechange", () => this._updateUnmuteButton());
    this.videoEl.addEventListener("waiting", () => {
      if (this.activeMode === "hls") { this.onStateChange?.("buffering", this.activeChannel); }
    });
    this.videoEl.addEventListener("playing", () => {
      this._clearHlsStallTimer();
      this.reconnectGuard.reset();
      this.wakeLock.acquire();
      this._updateUnmuteButton();
      if (this.activeMode === "hls") {
        this.onStateChange?.("playing", this.activeChannel);
        this._emitVideoTelemetry();
      }
    });
    this.videoEl.addEventListener("pause", () => this.wakeLock.release());
    this.videoEl.addEventListener("loadedmetadata", () => this._emitVideoTelemetry());
    if (this.unmuteBtn) { this.unmuteBtn.addEventListener("click", () => this.unmute()); }
  }

  _emitVideoTelemetry() {
    if (this.activeMode !== "hls") { return; }
    const height = Number(this.videoEl.videoHeight || 0);
    if (height > 0) { this.onTelemetry?.({ height, bitrate: 0, auto: true }); }
  }

  _emitHlsTelemetry(levelIdx) {
    const levels = this.hlsInstance?.levels;
    const idx = typeof levelIdx === "number" && levelIdx >= 0 ? levelIdx : this.hlsInstance?.loadLevel;
    const lv = Array.isArray(levels) && idx >= 0 ? levels[idx] : null;
    this.onTelemetry?.({
      height: lv?.height || Number(this.videoEl.videoHeight || 0),
      bitrate: lv?.bitrate || 0,
      auto: this.hlsInstance?.currentLevel === -1,
    });
  }

  _updateUnmuteButton() {
    if (!this.unmuteBtn) { return; }
    const isMuted = Boolean(this.videoEl.muted) || (typeof this.videoEl.volume === "number" && this.videoEl.volume === 0);
    this.unmuteBtn.hidden = !(this.activeMode === "hls" && isMuted);
  }

  async _playVideoWithRecovery(expectedUrl) {
    try {
      await this.videoEl.play();
    } catch (err) {
      if (this.activeMode !== "hls" || (expectedUrl && this.activeHlsUrl !== expectedUrl)) { return; }
      if (err && err.name === "NotAllowedError") {
        this.videoEl.muted = true;
        this._updateUnmuteButton();
        try { await this.videoEl.play(); } catch { /* User click on Unmute pill starts playback. */ }
      }
    }
    if (this.activeMode === "hls" && (!expectedUrl || this.activeHlsUrl === expectedUrl)) {
      this._updateUnmuteButton();
    }
  }

  _clearNativeErrorHandler() {
    if (this.nativeStallTimer) { clearTimeout(this.nativeStallTimer); this.nativeStallTimer = null; }
    if (this.nativeReadyHandler) {
      this.videoEl.removeEventListener("loadedmetadata", this.nativeReadyHandler);
      this.videoEl.removeEventListener("playing", this.nativeReadyHandler);
      this.nativeReadyHandler = null;
    }
    if (this.nativeErrorHandler) {
      this.videoEl.removeEventListener("error", this.nativeErrorHandler);
      this.nativeErrorHandler = null;
    }
  }

  _clearHlsStallTimer() {
    if (this.hlsStallTimer) { clearTimeout(this.hlsStallTimer); this.hlsStallTimer = null; }
  }

  _logPlayerEvent(kind, detail, extra = {}) {
    const ch = this.activeChannel;
    errLogRecord(kind, detail, {
      channelId: ch?.id || "",
      channelName: ch?.name_en || ch?.name_kmr || ch?.id || "",
      mode: this.activeMode,
      readyState: typeof this.videoEl?.readyState === "number" ? this.videoEl.readyState : undefined,
      networkState: typeof this.videoEl?.networkState === "number" ? this.videoEl.networkState : undefined,
      url: extra.url || this.activeHlsUrl || "",
      ...extra,
    });
  }

  _armHlsStallWatchdog(hls, channel, restUrls) {
    this._clearHlsStallTimer();
    if (!(this.hlsStallTimeoutMs > 0)) { return; }
    this.hlsStallTimer = setTimeout(() => {
      this.hlsStallTimer = null;
      if (this.hlsInstance !== hls || this.activeMode !== "hls") { return; }
      if (this.hlsStallRetries < 1 && typeof hls.startLoad === "function") {
        this.hlsStallRetries += 1;
        this.bustPlaylistCache = true;
        this._logPlayerEvent("hls_stall_retry", `Playback stalled after ${this.hlsStallTimeoutMs}ms; retrying live edge`, {
          level: hls.currentLevel, audioTrack: hls.audioTrack,
        });
        hls.startLoad(-1);
        this._armHlsStallWatchdog(hls, channel, restUrls);
        return;
      }
      this._logPlayerEvent("hls_stall_failover", `Playback stalled permanently after retry (${this.hlsStallTimeoutMs}ms)`, {
        fatal: true, level: hls.currentLevel, audioTrack: hls.audioTrack,
      });
      this.lastErrorDetail = "STALL";
      hls.destroy();
      this.hlsInstance = null;
      this._failoverHls(channel, restUrls);
    }, this.hlsStallTimeoutMs);
    this.hlsStallTimer?.unref?.();
  }

  _clearYoutubeMessageHandler() {
    if (this.ytMessageHandler && typeof globalThis.removeEventListener === "function") {
      globalThis.removeEventListener("message", this.ytMessageHandler);
      this.ytMessageHandler = null;
    }
  }

  _playHlsQueue(channel, urls) {
    if (!urls.length) {
      this.onStateChange?.("error", { key: "streamError", channel });
      this.onError("streamError");
      return;
    }
    const [currentUrl, ...restUrls] = urls;
    this.activeHlsUrl = currentUrl;
    this.activeMode = "hls";
    this.mediaRecoveryCount = 0;
    this.audioSwapCount = 0;
    this.networkRecoveryCount = 0;
    this.hlsStallRetries = 0;
    this.bustPlaylistCache = false;
    this.lastErrorDetail = "";
    this.statusEl.hidden = true;
    this._updateCastButton();

    const tvAdapter = globalThis.__KTV_TV_ADAPTER__;
    if (tvAdapter?.playHls && tvAdapter.playHls(currentUrl, channel, () => this._failoverHls(channel, restUrls))) {
      this.videoEl.hidden = true;
      this._updateUnmuteButton();
      return;
    }
    this.videoEl.hidden = false;
    if (this._shouldPreferNativeHls()) { this._attachNativeHls(channel, currentUrl, restUrls); return; }
    const HlsCtor = globalThis.Hls;
    if (HlsCtor && HlsCtor.isSupported()) { this._attachHlsJs(HlsCtor, channel, currentUrl, restUrls); return; }
    if (this._supportsNativeHls()) { this._attachNativeHls(channel, currentUrl, restUrls); return; }
    this.onStateChange?.("error", { key: "streamError", channel });
    this.onError("streamError");
  }

  _failoverHls(channel, restUrls) {
    if (restUrls.length > 0) {
      this._playHlsQueue(channel, restUrls);
      return;
    }
    const ytBackupId = playerRecCanAutoYoutube(channel, this.lastRequestedMode);
    if (ytBackupId) {
      this._logPlayerEvent("hls_youtube_failover", "All HLS URLs failed; switching to live YouTube backup", { fatal: true });
      this._playYouTube(ytBackupId, channel.name_en || channel.id);
      return;
    }
    this.activeMode = "none";
    this.wakeLock.release();
    this._updateUnmuteButton();
    this._updateCastButton();
    const errorCode = playerRecFormatErrorCode(channel, this.lastErrorDetail || "STREAM");
    this.onStateChange?.("error", { key: "streamError", channel, errorCode });
    this.onError("streamError");
    this.reconnectGuard.schedule((trigger) => {
      if (this.activeChannel !== channel || this.activeMode !== "none") { return; }
      this._logPlayerEvent("hls_auto_reconnect", `Auto-reconnecting HLS after ${trigger}`, { fatal: false });
      this.bustPlaylistCache = true;
      this._playHlsQueue(channel, [channel.hls_url, ...(channel.backup_hls || [])].filter(Boolean));
    });
  }

  _recoverFatalMediaError(hls) {
    if (typeof hls.recoverMediaError !== "function") { return false; }
    if (this.mediaRecoveryCount < 1) {
      this.mediaRecoveryCount += 1;
      hls.recoverMediaError();
      return true;
    }
    if (this.audioSwapCount < 1 && typeof hls.swapAudioCodec === "function") {
      this.audioSwapCount += 1;
      hls.swapAudioCodec();
      hls.recoverMediaError();
      return true;
    }
    return false;
  }

  _recoverFatalNetworkError(hls) {
    if (this.networkRecoveryCount >= 1 || typeof hls.startLoad !== "function") { return false; }
    this.networkRecoveryCount += 1;
    this.bustPlaylistCache = true;
    hls.startLoad(-1);
    return true;
  }

  _logHlsError(hls, data) {
    const httpCode = Number(data?.response?.code || 0);
    if (httpCode > 0) { this.lastErrorDetail = `HTTP ${httpCode}`; }
    else if (data?.details) { this.lastErrorDetail = String(data.details).replace(/Error$/i, "").toUpperCase(); }
    this._logPlayerEvent("hls_error", `${data?.type || "unknown"}/${data?.details || "error"}`, {
      fatal: Boolean(data?.fatal),
      type: data?.type,
      details: data?.details,
      httpStatus: data?.response?.code,
      url: data?.frag?.url || data?.url || this.activeHlsUrl || "",
      reason: data?.reason || data?.err?.message || "",
      level: hls.currentLevel,
      audioTrack: hls.audioTrack,
    });
  }

  _handleHlsError(HlsCtor, hls, data, channel, restUrls) {
    if (this.hlsInstance !== hls) { return; }
    const mediaErrType = HlsCtor.ErrorTypes?.MEDIA_ERROR || "mediaError";
    const netErrType = HlsCtor.ErrorTypes?.NETWORK_ERROR || "networkError";
    this._logHlsError(hls, data);
    if (!data?.fatal) {
      playerRecHandleNonFatal(hls, data, mediaErrType, {
        onBustCache: () => { this.bustPlaylistCache = true; },
        onRecoverMedia: (inst) => {
          if (this.mediaRecoveryCount === 0) { this.mediaRecoveryCount += 1; inst.recoverMediaError(); }
        },
      });
      return;
    }
    if (data.type === mediaErrType && this._recoverFatalMediaError(hls)) { return; }
    if (data.type === netErrType && this._recoverFatalNetworkError(hls)) { return; }
    this._clearHlsStallTimer();
    hls.destroy();
    this.hlsInstance = null;
    this._failoverHls(channel, restUrls);
  }

  _buildHlsConfig() {
    return playerRecBuildHlsConfig(() => this.bustPlaylistCache);
  }

  _attachHlsJs(HlsCtor, channel, currentUrl, restUrls) {
    const hls = new HlsCtor(this._buildHlsConfig());
    this.hlsInstance = hls;
    const mediaAttachedEvt = HlsCtor.Events?.MEDIA_ATTACHED;
    if (mediaAttachedEvt) { hls.on(mediaAttachedEvt, () => hls.loadSource(currentUrl)); }
    hls.on(HlsCtor.Events.MANIFEST_PARSED, () => {
      this._emitHlsTelemetry(-1);
      this._playVideoWithRecovery(currentUrl);
      this._armHlsStallWatchdog(hls, channel, restUrls);
    });
    if (HlsCtor.Events?.LEVEL_SWITCHED) {
      hls.on(HlsCtor.Events.LEVEL_SWITCHED, (_evt, data) => this._emitHlsTelemetry(data?.level));
    }
    hls.on(HlsCtor.Events.ERROR, (_evt, data) => this._handleHlsError(HlsCtor, hls, data, channel, restUrls));
    hls.attachMedia(this.videoEl);
    if (!mediaAttachedEvt) { hls.loadSource(currentUrl); }
    this._armHlsStallWatchdog(hls, channel, restUrls);
  }

  _fallbackNativeToHlsJs(channel, currentUrl, restUrls) {
    const HlsCtor = globalThis.Hls;
    if (!HlsCtor || !HlsCtor.isSupported() || !channel?.browser_ok) { return false; }
    if (this.hlsInstance) { this.hlsInstance.destroy(); this.hlsInstance = null; }
    this.videoEl.removeAttribute("src");
    this.videoEl.load();
    this._attachHlsJs(HlsCtor, channel, currentUrl, restUrls);
    return true;
  }

  _attachNativeHls(channel, currentUrl, restUrls) {
    this._clearNativeErrorHandler();
    this.videoEl.disableRemotePlayback = false;
    const clearStallWatchdog = () => {
      if (this.nativeStallTimer) { clearTimeout(this.nativeStallTimer); this.nativeStallTimer = null; }
    };
    const onNativeError = () => {
      this._clearNativeErrorHandler();
      if (this.activeMode !== "hls" || this.activeHlsUrl !== currentUrl) { return; }
      this._logPlayerEvent("video_error", this.videoEl?.error?.message || "Native HLS video error", {
        fatal: true, code: this.videoEl?.error?.code, url: currentUrl,
      });
      if (this._fallbackNativeToHlsJs(channel, currentUrl, restUrls)) { return; }
      this._failoverHls(channel, restUrls);
    };
    this.nativeErrorHandler = onNativeError;
    this.nativeReadyHandler = clearStallWatchdog;
    this.videoEl.addEventListener("error", onNativeError);
    this.videoEl.addEventListener("loadedmetadata", clearStallWatchdog);
    this.videoEl.addEventListener("playing", clearStallWatchdog);
    if (globalThis.Hls?.isSupported?.() && channel?.browser_ok && this.nativeStallTimeoutMs > 0) {
      this.nativeStallTimer = setTimeout(() => {
        this.nativeStallTimer = null;
        if (this.activeMode !== "hls" || this.activeHlsUrl !== currentUrl) { return; }
        this._clearNativeErrorHandler();
        this._fallbackNativeToHlsJs(channel, currentUrl, restUrls);
      }, this.nativeStallTimeoutMs);
      this.nativeStallTimer?.unref?.();
    }
    this.videoEl.src = currentUrl;
    this._playVideoWithRecovery(currentUrl);
  }

  _handleYoutubeMessage(event) {
    if (!playerRecIsYoutubeOfflineMessage(event)) { return; }
    const failedChannel = this.activeChannel;
    this._clearYoutubeMessageHandler();
    this.youtubeHostEl.replaceChildren();
    this.youtubeHostEl.hidden = true;
    this.activeMode = "none";
    this.onStateChange?.("error", { key: "youtubeOffline", channel: failedChannel });
    this.onError("youtubeOffline");
    if (this.onYoutubeOffline) { this.onYoutubeOffline(failedChannel); }
  }

  _playYouTube(channelId, title) {
    if (!PLAYER_REC_YT_RE.test(channelId) || typeof document === "undefined") { this.onError("streamError"); return; }
    if (globalThis.location?.protocol === "file:") {
      if (globalThis.__KTV_TV_ADAPTER__?.launchYouTube?.(channelId)) { this.activeMode = "youtube"; return; }
      this.activeMode = "none";
      this.onError("streamError");
      return;
    }
    const iframe = document.createElement("iframe");
    iframe.className = "yt-embed";
    iframe.title = `${title} Live`;
    iframe.src = playerRecBuildYouTubeEmbedUrl(channelId);
    iframe.allow = "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen";
    iframe.referrerPolicy = "strict-origin-when-cross-origin";
    iframe.addEventListener?.("load", () => {
      try { iframe.contentWindow?.postMessage(JSON.stringify({ event: "listening" }), "https://www.youtube.com"); } catch { /* ignore */ }
    });
    this._clearYoutubeMessageHandler();
    if (typeof globalThis.addEventListener === "function") {
      this.ytMessageHandler = (evt) => this._handleYoutubeMessage(evt);
      globalThis.addEventListener("message", this.ytMessageHandler);
    }
    this.youtubeHostEl.replaceChildren(iframe);
    this.youtubeHostEl.hidden = false;
    this.statusEl.hidden = true;
    this.activeMode = "youtube";
    this.onStateChange?.("playing", this.activeChannel);
    this.onTelemetry?.({ height: 0, bitrate: 0, mode: "youtube" });
    this._updateUnmuteButton();
    this._updateCastButton();
  }

  _initCastListener() {
    this.castBtn.addEventListener("click", () => this.castCurrentStream());
    playerRecInitCast(() => { this.castConfigured = true; this._updateCastButton(); });
  }

  _updateCastButton() {
    const castReady = Boolean(this.castConfigured && globalThis.cast?.framework && globalThis.chrome?.cast);
    this.castBtn.hidden = !(castReady && this.activeMode === "hls" && Boolean(this.activeChannel?.browser_ok && this.activeHlsUrl));
  }

  async castCurrentStream() {
    if (!this.castConfigured) { return; }
    const ok = await playerRecCastStream(
      this.activeHlsUrl,
      this.activeChannel?.name_kmr || this.activeChannel?.name_en || "Diwan",
    );
    if (!ok) { this.onError("streamError"); }
  }
}
