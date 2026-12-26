/**
 * Playback engine for Track A PWA & Samsung Tizen TV bundle:
 * - Native Safari HLS prioritized (restoring AirPlay) or hls.js with non-fatal
 *   audio/media recovery, quality level switching, telemetry, and backup failover.
 * - Optional Samsung TV native webapis.avplay adapter hook (`__KTV_TV_ADAPTER__`).
 * - Autoplay NotAllowedError recovery, YouTube offline detection, and Google Cast.
 */

import { errLogRecord } from "./error-log.js";
import {
  PLAYER_REC_BACKOFF_MS, PLAYER_REC_YT_RE, playerRecApplyCacheBust, playerRecBuildHlsConfig,
  playerRecCanAutoYoutube, playerRecCastStream, playerRecClassifyNetworkFatal, playerRecCreateReconnectGuard,
  playerRecCreateWakeLock, playerRecFormatErrorCode, playerRecGetLoaderMode, playerRecGetQualityLevels,
  playerRecHandleNonFatal, playerRecInitCast, playerRecIsAppleSafari, playerRecIsPermanentHttpError, playerRecIsYoutubeOfflineMessage,
  playerRecMountYouTubeIframe, playerRecResetVideoElement, playerRecSeekToLiveEdge, playerRecUpdateMediaSession,
  playerRecVideoDiag,
} from "./player-recovery.js";

const NATIVE_HLS_STALL_TIMEOUT_MS = 8000;
const HLS_STALL_TIMEOUT_MS = 10000;

export class StreamPlayer {
  constructor(refs) {
    Object.assign(this, {
      videoEl: refs.videoEl, youtubeHostEl: refs.youtubeHostEl, statusEl: refs.statusEl,
      castBtn: refs.castBtn, unmuteBtn: refs.unmuteBtn || null, onError: refs.onError,
      onYoutubeOffline: refs.onYoutubeOffline || null, onStateChange: refs.onStateChange || null,
      onTelemetry: refs.onTelemetry || null, onZap: refs.onZap || null,
      nativeStallTimeoutMs: Number(refs.nativeStallTimeoutMs || NATIVE_HLS_STALL_TIMEOUT_MS),
      hlsStallTimeoutMs: Number(refs.hlsStallTimeoutMs || HLS_STALL_TIMEOUT_MS),
      hlsInstance: null, hlsStallTimer: null, hlsStallRetries: 0, networkRecoveryCount: 0,
      bustPlaylistCache: false, activeHlsUrl: null, activeRestUrls: [], activeChannel: null,
      activeMode: "none", lastRequestedMode: "auto", castConfigured: false,
      nativeErrorHandler: null, nativeReadyHandler: null, nativeStallTimer: null, ytMessageHandler: null,
      mediaRecoveryCount: 0, nonFatalRecoveryCount: 0, audioSwapCount: 0,
      loaderMode: playerRecGetLoaderMode(),
      lastErrorDetail: "", lastHttpStatus: 0, playbackPhase: "idle", tuneStartedAt: 0,
      wakeLock: playerRecCreateWakeLock(),
      reconnectGuard: playerRecCreateReconnectGuard(refs.reconnectDelaysMs ?? PLAYER_REC_BACKOFF_MS),
    });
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
    if (this.videoEl.muted || this.videoEl.volume === 0) { this.unmute(); return false; }
    this.videoEl.muted = true; this._updateUnmuteButton(); return true;
  }

  /** Set volume cleanly (0..1), unmuting when > 0 and muting when 0. */
  setVolume(level) {
    const clamped = Math.max(0, Math.min(1, Number(level)));
    if (Number.isNaN(clamped)) { return 0; }
    this.videoEl.volume = clamped; this.videoEl.muted = clamped === 0; this._updateUnmuteButton(); return clamped;
  }

  /** Toggle Play/Pause on the active HLS video element; jumps back to live edge or retries if detached. */
  togglePlayPause() {
    if (this.activeMode === "none" && this.activeChannel) { return this.retry() === "hls"; }
    if (this.activeMode !== "hls" || this.videoEl.hidden) { return false; }
    if (!this.videoEl.paused) { this.videoEl.pause(); return false; }
    if (!this.hlsInstance && !this.videoEl.src && !globalThis.__KTV_TV_ADAPTER__ && this.activeChannel) { return this.retry() === "hls"; }
    playerRecSeekToLiveEdge(this.videoEl, this.hlsInstance);
    this.hlsInstance?.startLoad?.();
    this._playVideoWithRecovery(this.activeHlsUrl);
    return true;
  }

  /** Retry active channel using its last requested playback mode. */
  retry() { return this.activeChannel ? this.play(this.activeChannel, this.lastRequestedMode || "auto") : "none"; }

  /** Return selectable HLS quality levels (empty when single-level or native/YouTube). */
  getQualityLevels() { return playerRecGetQualityLevels(this.hlsInstance); }

  /** Switch hls.js quality level (-1 = Auto, or explicit level index). */
  setQualityLevel(levelIndex) {
    if (!this.hlsInstance || typeof levelIndex !== "number") { return false; }
    this.hlsInstance.currentLevel = levelIndex; this._emitHlsTelemetry(levelIndex); return true;
  }

  /** Trigger native Safari AirPlay device picker when supported. */
  showAirPlayPicker() {
    if (typeof this.videoEl.webkitShowPlaybackTargetPicker !== "function") { return false; }
    this.videoEl.webkitShowPlaybackTargetPicker(); return true;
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
    if (resetMedia) { playerRecResetVideoElement(this.videoEl); }
    this.videoEl.hidden = true;
    this.youtubeHostEl.replaceChildren();
    this.youtubeHostEl.hidden = true;
    this.activeHlsUrl = null;
    this.activeRestUrls = [];
    this.activeMode = "none";
    this._updateUnmuteButton();
    this._updateCastButton();
    if (resetMedia) { this._emitPhase("idle", null); }
  }

  _emitPhase(phase, detail) {
    this.playbackPhase = phase;
    this.onStateChange?.(phase, detail);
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
    this.stop(mode !== "hls" || Boolean(this.videoEl.error));
    this.activeChannel = channel;
    this.lastRequestedMode = requestedMode;
    this.tuneStartedAt = Date.now();
    this.lastHttpStatus = 0;
    playerRecUpdateMediaSession(channel, {
      onPrev: this.onZap ? () => this.onZap(-1) : null, onNext: this.onZap ? () => this.onZap(1) : null,
      onPlay: () => this.togglePlayPause(), onPause: () => this.videoEl.pause(),
    });
    this._emitPhase("tuning", channel);
    this._logPlayerEvent("tune_start", `Tuning ${channel.name_en || channel.id} (${mode})`, {
      level: "info", loader: playerRecGetLoaderMode(), url: channel.hls_url || "", skipBeacon: true,
    });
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
    this._emitPhase("error", { key: "nativeOnlyNote", channel });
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

  _markPlaying() {
    const wasLoading = this.playbackPhase === "tuning" || this.playbackPhase === "buffering";
    this._clearHlsStallTimer();
    this.reconnectGuard.reset();
    this.wakeLock.acquire();
    this._updateUnmuteButton();
    if (this.activeMode !== "hls") { return; }
    this._emitPhase("playing", this.activeChannel);
    this._emitVideoTelemetry();
    if (wasLoading && this.tuneStartedAt > 0) {
      this._logPlayerEvent("playback_playing", "Live playback active", {
        level: "info", ttffMs: Math.max(0, Date.now() - this.tuneStartedAt), loader: playerRecGetLoaderMode(), skipBeacon: true,
      });
    }
  }

  _initAudioListeners() {
    this.videoEl.addEventListener("volumechange", () => this._updateUnmuteButton());
    this.videoEl.addEventListener("waiting", () => {
      if (this.activeMode !== "hls") { return; }
      this._emitPhase("buffering", this.activeChannel);
      if (this.hlsInstance) { this._armHlsStallWatchdog(this.hlsInstance, this.activeChannel, this.activeRestUrls); }
    });
    this.videoEl.addEventListener("playing", () => this._markPlaying());
    this.videoEl.addEventListener("timeupdate", () => {
      const stuck = this.playbackPhase === "tuning" || this.playbackPhase === "buffering";
      if (stuck && this.activeMode === "hls" && !this.videoEl.paused && Number(this.videoEl.readyState || 0) >= 3 && Number(this.videoEl.currentTime || 0) > 0) {
        this._markPlaying();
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
        try { await this.videoEl.play(); } catch {
          this._clearHlsStallTimer();
          this._emitPhase("playing", this.activeChannel);
          this._logPlayerEvent("autoplay_blocked", "Browser blocked muted autoplay; awaiting user tap", { level: "warn", skipBeacon: true });
        }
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
      ...playerRecVideoDiag(this.videoEl),
      url: extra.url || this.activeHlsUrl || "",
      ...extra,
    });
  }

  _retryStalledHls(hls) {
    this.hlsStallRetries += 1;
    this.bustPlaylistCache = true;
    const noLevels = Array.isArray(hls.levels) && hls.levels.length === 0;
    this._logPlayerEvent("hls_stall_retry", `Playback stalled after ${this.hlsStallTimeoutMs}ms; retrying live edge`, {
      level: "warn", hlsLevel: hls.currentLevel, audioTrack: hls.audioTrack,
    });
    if (noLevels && typeof hls.loadSource === "function" && this.activeHlsUrl) {
      hls.loadSource(playerRecApplyCacheBust(this.activeHlsUrl, true));
    } else if (typeof hls.startLoad === "function") {
      hls.startLoad(-1);
    }
  }

  _armHlsStallWatchdog(hls, channel, restUrls) {
    this._clearHlsStallTimer();
    if (!(this.hlsStallTimeoutMs > 0)) { return; }
    this.hlsStallTimer = setTimeout(() => {
      this.hlsStallTimer = null;
      if (this.hlsInstance !== hls || this.activeMode !== "hls") { return; }
      if (this.hlsStallRetries < 1 && (typeof hls.startLoad === "function" || typeof hls.loadSource === "function")) {
        this._retryStalledHls(hls);
        this._armHlsStallWatchdog(hls, channel, restUrls);
        return;
      }
      this._logPlayerEvent("hls_stall_failover", `Playback stalled permanently after retry (${this.hlsStallTimeoutMs}ms)`, {
        fatal: true, hlsLevel: hls.currentLevel, audioTrack: hls.audioTrack,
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
    if (!urls.length) { this._emitPhase("error", { key: "streamError", channel }); this.onError("streamError"); return; }
    const [currentUrl, ...restUrls] = urls;
    this.activeHlsUrl = currentUrl;
    this.activeRestUrls = restUrls;
    this.activeMode = "hls";
    this.mediaRecoveryCount = 0;
    this.nonFatalRecoveryCount = 0;
    this.audioSwapCount = 0;
    this.networkRecoveryCount = 0;
    this.hlsStallRetries = 0;
    this.bustPlaylistCache = false;
    this.lastErrorDetail = "";
    this.lastHttpStatus = 0;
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
    this._emitPhase("error", { key: "streamError", channel });
    this.onError("streamError");
  }

  _failoverHls(channel, restUrls) {
    if (restUrls.length > 0) {
      this._logPlayerEvent("hls_failover", `Switching to backup stream (${restUrls.length} left)`, { level: "warn", url: restUrls[0], skipBeacon: true });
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
    this._emitPhase("error", { key: "streamError", channel, errorCode });
    this.onError("streamError");
    if (playerRecIsPermanentHttpError(this.lastHttpStatus)) { return; }
    this.reconnectGuard.schedule((trigger) => {
      if (this.activeChannel !== channel || this.activeMode !== "none") { return; }
      this._logPlayerEvent("hls_auto_reconnect", `Auto-reconnecting HLS after ${trigger}`, { fatal: false, level: "warn" });
      this.bustPlaylistCache = true;
      this._playHlsQueue(channel, [channel.hls_url, ...(channel.backup_hls || [])].filter(Boolean));
    });
  }

  _recoverFatalMediaError(hls) {
    if (this.videoEl.error && this.mediaRecoveryCount < 1 && typeof hls.detachMedia === "function") {
      this.mediaRecoveryCount += 1;
      hls.detachMedia();
      playerRecResetVideoElement(this.videoEl);
      hls.attachMedia(this.videoEl);
      if (this.activeHlsUrl && typeof hls.loadSource === "function") {
        hls.loadSource(playerRecApplyCacheBust(this.activeHlsUrl, true));
      }
      return true;
    }
    if (typeof hls.recoverMediaError !== "function") { return false; }
    if (this.mediaRecoveryCount < 1) { this.mediaRecoveryCount += 1; hls.recoverMediaError(); return true; }
    if (this.audioSwapCount < 1 && typeof hls.swapAudioCodec === "function") {
      this.audioSwapCount += 1; hls.swapAudioCodec(); hls.recoverMediaError(); return true;
    }
    return false;
  }

  _recoverFatalNetworkError(hls, data) {
    const action = playerRecClassifyNetworkFatal(data);
    if (action === "fail_fast" || this.networkRecoveryCount >= 1) { return false; }
    this.networkRecoveryCount += 1;
    this.bustPlaylistCache = true;
    if (action === "reload_manifest" && typeof hls.loadSource === "function" && this.activeHlsUrl) {
      hls.loadSource(playerRecApplyCacheBust(this.activeHlsUrl, true));
      return true;
    }
    if (typeof hls.startLoad === "function") { hls.startLoad(-1); return true; }
    return false;
  }

  _logHlsError(hls, data) {
    const httpCode = Number(data?.response?.code || 0);
    if (httpCode > 0) { this.lastHttpStatus = httpCode; this.lastErrorDetail = `HTTP ${httpCode}`; }
    else if (data?.details) { this.lastErrorDetail = String(data.details).replace(/Error$/i, "").toUpperCase(); }
    this._logPlayerEvent("hls_error", `${data?.type || "unknown"}/${data?.details || "error"}`, {
      fatal: Boolean(data?.fatal), type: data?.type, details: data?.details, httpStatus: data?.response?.code,
      url: data?.frag?.url || data?.url || this.activeHlsUrl || "",
      reason: data?.reason || data?.err?.message || "",
      hlsLevel: hls.currentLevel, audioTrack: hls.audioTrack, loader: playerRecGetLoaderMode(),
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
          if (this.nonFatalRecoveryCount === 0) { this.nonFatalRecoveryCount += 1; inst.recoverMediaError(); }
        },
      });
      return;
    }
    if (data.type === mediaErrType && this._recoverFatalMediaError(hls)) { return; }
    if (data.type === netErrType && this._recoverFatalNetworkError(hls, data)) { return; }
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
    hls.on(HlsCtor.Events.MANIFEST_PARSED, (_evt, data) => {
      this._logPlayerEvent("manifest_parsed", `Manifest parsed (${Array.isArray(data?.levels) ? data.levels.length : 1} levels)`, {
        level: "info", elapsedMs: this.tuneStartedAt ? Math.max(0, Date.now() - this.tuneStartedAt) : 0,
        loader: playerRecGetLoaderMode(), skipBeacon: true,
      });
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

  _armNativeStallWatchdog(channel, currentUrl, restUrls) {
    if (!(this.nativeStallTimeoutMs > 0)) { return; }
    this.nativeStallTimer = setTimeout(() => {
      this.nativeStallTimer = null;
      if (this.activeMode !== "hls" || this.activeHlsUrl !== currentUrl) { return; }
      this._clearNativeErrorHandler();
      if (!this._fallbackNativeToHlsJs(channel, currentUrl, restUrls)) { this._failoverHls(channel, restUrls); }
    }, this.nativeStallTimeoutMs);
    this.nativeStallTimer?.unref?.();
  }

  _attachNativeHls(channel, currentUrl, restUrls) {
    this._clearNativeErrorHandler();
    this.videoEl.disableRemotePlayback = false;
    const clearStallWatchdog = () => { if (this.nativeStallTimer) { clearTimeout(this.nativeStallTimer); this.nativeStallTimer = null; } };
    const onNativeError = () => {
      this._clearNativeErrorHandler();
      if (this.activeMode !== "hls" || this.activeHlsUrl !== currentUrl) { return; }
      this._logPlayerEvent("video_error", this.videoEl?.error?.message || "Native HLS video error", { fatal: true, code: this.videoEl?.error?.code, url: currentUrl });
      if (!this._fallbackNativeToHlsJs(channel, currentUrl, restUrls)) { this._failoverHls(channel, restUrls); }
    };
    this.nativeErrorHandler = onNativeError;
    this.nativeReadyHandler = clearStallWatchdog;
    this.videoEl.addEventListener("error", onNativeError);
    this.videoEl.addEventListener("loadedmetadata", clearStallWatchdog);
    this.videoEl.addEventListener("playing", clearStallWatchdog);
    this._armNativeStallWatchdog(channel, currentUrl, restUrls);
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
      this.activeMode = "none"; this.onError("streamError"); return;
    }
    playerRecMountYouTubeIframe(this.youtubeHostEl, channelId, title);
    this._clearYoutubeMessageHandler();
    if (typeof globalThis.addEventListener === "function") {
      this.ytMessageHandler = (evt) => this._handleYoutubeMessage(evt);
      globalThis.addEventListener("message", this.ytMessageHandler);
    }
    this.statusEl.hidden = true;
    this.activeMode = "youtube";
    this._emitPhase("playing", this.activeChannel);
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
