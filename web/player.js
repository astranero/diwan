/**
 * Playback engine for Track A PWA & Samsung Tizen TV bundle:
 * - Native Safari HLS prioritized (restoring AirPlay) or hls.js with non-fatal
 *   audio/media recovery and automatic backup HLS failover.
 * - Optional Samsung TV native webapis.avplay adapter hook (`__KTV_TV_ADAPTER__`).
 * - Autoplay NotAllowedError recovery with visible Unmute pill.
 * - Zero-script runtime YouTube offline detection (`postMessage` onError/live_stream).
 * - Zero-cost Google Cast Default Receiver (`CC1AD845`) for HTTPS+CORS HLS.
 */

const YOUTUBE_CHANNEL_RE = /^UC[A-Za-z0-9_-]{18,32}$/;
const CAST_DEFAULT_RECEIVER_ID = "CC1AD845";
const YOUTUBE_ORIGINS = new Set(["https://www.youtube.com", "https://www.youtube-nocookie.com"]);
const YOUTUBE_FATAL_ERRORS = new Set([100, 101, 150, 153]);
const NONFATAL_RECOVERABLE_DETAILS = new Set(["bufferAddCodecError", "bufferAppendError", "fragParsingError"]);

export class StreamPlayer {
  /**
   * @param {{
   *   videoEl: HTMLVideoElement,
   *   youtubeHostEl: HTMLElement,
   *   statusEl: HTMLElement,
   *   castBtn: HTMLButtonElement,
   *   unmuteBtn?: HTMLButtonElement | null,
   *   onError: (msgKey: string) => void,
   *   onYoutubeOffline?: (channel: Record<string, any> | null) => void
   * }} refs
   */
  constructor(refs) {
    this.videoEl = refs.videoEl;
    this.youtubeHostEl = refs.youtubeHostEl;
    this.statusEl = refs.statusEl;
    this.castBtn = refs.castBtn;
    this.unmuteBtn = refs.unmuteBtn || null;
    this.onError = refs.onError;
    this.onYoutubeOffline = refs.onYoutubeOffline || null;
    this.hlsInstance = null;
    this.activeHlsUrl = null;
    this.activeChannel = null;
    this.activeMode = "none";
    this.castConfigured = false;
    this.nativeErrorHandler = null;
    this.ytMessageHandler = null;
    this.mediaRecoveryCount = 0;
    this.audioSwapCount = 0;
    this._initAudioListeners();
    this._initCastListener();
  }

  /** Explicitly unmute video, restore volume if 0, and resume playback. */
  unmute() {
    this.videoEl.muted = false;
    if (typeof this.videoEl.volume === "number" && this.videoEl.volume === 0) {
      this.videoEl.volume = 1;
    }
    this._updateUnmuteButton();
    if (this.videoEl.paused) {
      Promise.resolve(this.videoEl.play()).catch(() => {});
    }
  }

  /** Stop and detach any active HLS instance, TV adapter, or YouTube iframe. */
  stop(resetMedia = true) {
    this._clearNativeErrorHandler();
    this._clearYoutubeMessageHandler();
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
  }

  /**
   * Determine whether a channel's HLS stream can be played in this environment.
   *
   * @param {Record<string, any>} channel
   * @returns {boolean}
   */
  canPlayHls(channel) {
    if (!channel?.hls_url || !channel.native_ok || channel.probe_status === "expired_tls_native_only") {
      return false;
    }
    if (globalThis.__KTV_TV_ADAPTER__?.canPlayHls) {
      return Boolean(globalThis.__KTV_TV_ADAPTER__.canPlayHls(channel));
    }
    if (channel.browser_ok) {
      return true;
    }
    const isHttps = String(channel.hls_url).startsWith("https://");
    return isHttps && this._isNativeOnlyHlsBrowser();
  }

  /**
   * Play a channel in either "hls" or "youtube" mode (auto-selects best default).
   *
   * @param {Record<string, any>} channel
   * @param {"auto" | "hls" | "youtube"} [requestedMode]
   * @returns {"hls" | "youtube" | "native_only"}
   */
  play(channel, requestedMode = "auto") {
    const mode = this._chooseMode(channel, requestedMode);
    this.stop(mode !== "hls");
    this.activeChannel = channel;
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
    this.onError("nativeOnlyNote");
    return "native_only";
  }

  _chooseMode(channel, requestedMode) {
    const canHls = this.canPlayHls(channel);
    const canYt = Boolean(channel.youtube?.channel_id && YOUTUBE_CHANNEL_RE.test(channel.youtube.channel_id));
    if (requestedMode === "youtube" && canYt) {
      return "youtube";
    }
    if (requestedMode === "hls" && canHls) {
      return "hls";
    }
    if (canHls) {
      return "hls";
    }
    if (canYt) {
      return "youtube";
    }
    return "native_only";
  }

  _supportsNativeHls() {
    return Boolean(this.videoEl.canPlayType("application/vnd.apple.mpegurl"));
  }

  _isNativeOnlyHlsBrowser() {
    const HlsCtor = globalThis.Hls;
    const hasMseHls = Boolean(HlsCtor && HlsCtor.isSupported());
    return !hasMseHls && this._supportsNativeHls();
  }

  _initAudioListeners() {
    this.videoEl.addEventListener("volumechange", () => this._updateUnmuteButton());
    this.videoEl.addEventListener("playing", () => this._updateUnmuteButton());
    if (this.unmuteBtn) {
      this.unmuteBtn.addEventListener("click", () => this.unmute());
    }
  }

  _updateUnmuteButton() {
    if (!this.unmuteBtn) {
      return;
    }
    const isMuted = Boolean(this.videoEl.muted) || (typeof this.videoEl.volume === "number" && this.videoEl.volume === 0);
    this.unmuteBtn.hidden = !(this.activeMode === "hls" && isMuted);
  }

  async _playVideoWithRecovery(expectedUrl) {
    try {
      await this.videoEl.play();
    } catch (err) {
      if (this.activeMode !== "hls" || (expectedUrl && this.activeHlsUrl !== expectedUrl)) {
        return;
      }
      if (err && err.name === "NotAllowedError") {
        this.videoEl.muted = true;
        this._updateUnmuteButton();
        try {
          await this.videoEl.play();
        } catch {
          // User click on Unmute pill will trigger playback.
        }
      }
    }
    if (this.activeMode === "hls" && (!expectedUrl || this.activeHlsUrl === expectedUrl)) {
      this._updateUnmuteButton();
    }
  }

  _clearNativeErrorHandler() {
    if (this.nativeErrorHandler) {
      this.videoEl.removeEventListener("error", this.nativeErrorHandler);
      this.nativeErrorHandler = null;
    }
  }

  _clearYoutubeMessageHandler() {
    if (this.ytMessageHandler && typeof globalThis.removeEventListener === "function") {
      globalThis.removeEventListener("message", this.ytMessageHandler);
      this.ytMessageHandler = null;
    }
  }

  _playHlsQueue(channel, urls) {
    if (!urls.length) {
      this.onError("streamError");
      return;
    }
    const [currentUrl, ...restUrls] = urls;
    this.activeHlsUrl = currentUrl;
    this.activeMode = "hls";
    this.mediaRecoveryCount = 0;
    this.audioSwapCount = 0;
    this.statusEl.hidden = true;
    this._updateCastButton();

    const tvAdapter = globalThis.__KTV_TV_ADAPTER__;
    if (tvAdapter?.playHls) {
      const handled = tvAdapter.playHls(currentUrl, channel, () => this._failoverHls(channel, restUrls));
      if (handled) {
        this.videoEl.hidden = true;
        this._updateUnmuteButton();
        return;
      }
    }

    this.videoEl.hidden = false;
    if (this._supportsNativeHls()) {
      this._attachNativeHls(channel, currentUrl, restUrls);
      return;
    }
    const HlsCtor = globalThis.Hls;
    if (HlsCtor && HlsCtor.isSupported()) {
      this._attachHlsJs(HlsCtor, channel, currentUrl, restUrls);
      return;
    }
    this.onError("streamError");
  }

  _failoverHls(channel, restUrls) {
    if (restUrls.length > 0) {
      this._playHlsQueue(channel, restUrls);
    } else {
      this.onError("streamError");
    }
  }

  _recoverFatalMediaError(hls) {
    if (typeof hls.recoverMediaError !== "function") {
      return false;
    }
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

  _handleHlsError(HlsCtor, hls, data, channel, restUrls) {
    if (this.hlsInstance !== hls) {
      return;
    }
    const mediaErrType = HlsCtor.ErrorTypes?.MEDIA_ERROR || "mediaError";
    if (!data?.fatal) {
      const recoverable = NONFATAL_RECOVERABLE_DETAILS.has(data?.details);
      if (data?.type === mediaErrType && recoverable && this.mediaRecoveryCount === 0 && typeof hls.recoverMediaError === "function") {
        this.mediaRecoveryCount += 1;
        hls.recoverMediaError();
      }
      return;
    }
    if (data.type === mediaErrType && this._recoverFatalMediaError(hls)) {
      return;
    }
    hls.destroy();
    this.hlsInstance = null;
    this._failoverHls(channel, restUrls);
  }

  _attachHlsJs(HlsCtor, channel, currentUrl, restUrls) {
    const hls = new HlsCtor({
      enableWorker: true,
      lowLatencyMode: false,
      startFragPrefetch: true,
      backBufferLength: 30,
    });
    this.hlsInstance = hls;
    const mediaAttachedEvt = HlsCtor.Events?.MEDIA_ATTACHED;
    if (mediaAttachedEvt) {
      hls.on(mediaAttachedEvt, () => hls.loadSource(currentUrl));
    }
    hls.on(HlsCtor.Events.MANIFEST_PARSED, () => {
      this._playVideoWithRecovery(currentUrl);
    });
    hls.on(HlsCtor.Events.ERROR, (_evt, data) => {
      this._handleHlsError(HlsCtor, hls, data, channel, restUrls);
    });
    hls.attachMedia(this.videoEl);
    if (!mediaAttachedEvt) {
      hls.loadSource(currentUrl);
    }
  }

  _attachNativeHls(channel, currentUrl, restUrls) {
    this._clearNativeErrorHandler();
    this.videoEl.disableRemotePlayback = false;
    const onNativeError = () => {
      this._clearNativeErrorHandler();
      if (this.activeMode !== "hls" || this.activeHlsUrl !== currentUrl) {
        return;
      }
      const HlsCtor = globalThis.Hls;
      if (HlsCtor && HlsCtor.isSupported() && channel?.browser_ok) {
        if (this.hlsInstance) {
          this.hlsInstance.destroy();
          this.hlsInstance = null;
        }
        this.videoEl.removeAttribute("src");
        this.videoEl.load();
        this._attachHlsJs(HlsCtor, channel, currentUrl, restUrls);
        return;
      }
      this._failoverHls(channel, restUrls);
    };
    this.nativeErrorHandler = onNativeError;
    this.videoEl.addEventListener("error", onNativeError);
    this.videoEl.src = currentUrl;
    this._playVideoWithRecovery(currentUrl);
  }

  _buildYouTubeEmbedUrl(channelId) {
    const params = new URLSearchParams({
      channel: channelId,
      autoplay: "1",
      rel: "0",
      enablejsapi: "1",
    });
    const pageOrigin = globalThis.location?.origin;
    if (pageOrigin && pageOrigin.startsWith("http")) {
      params.set("origin", pageOrigin);
    }
    return `https://www.youtube.com/embed/live_stream?${params.toString()}`;
  }

  _handleYoutubeMessage(event) {
    if (!YOUTUBE_ORIGINS.has(event?.origin)) {
      return;
    }
    let msg = event.data;
    if (typeof msg === "string") {
      try {
        msg = JSON.parse(msg);
      } catch {
        return;
      }
    }
    if (!msg || typeof msg !== "object") {
      return;
    }
    const fatalErr = msg.event === "onError" && YOUTUBE_FATAL_ERRORS.has(Number(msg.info));
    const offlineLive = msg.event === "infoDelivery" && msg.info?.videoData?.video_id === "live_stream";
    if (!fatalErr && !offlineLive) {
      return;
    }
    const failedChannel = this.activeChannel;
    this._clearYoutubeMessageHandler();
    this.youtubeHostEl.replaceChildren();
    this.youtubeHostEl.hidden = true;
    this.activeMode = "none";
    this.onError("youtubeOffline");
    if (this.onYoutubeOffline) {
      this.onYoutubeOffline(failedChannel);
    }
  }

  _playYouTube(channelId, title) {
    if (!YOUTUBE_CHANNEL_RE.test(channelId)) {
      this.onError("streamError");
      return;
    }
    const isFileProtocol = globalThis.location?.protocol === "file:";
    if (isFileProtocol) {
      const launched = Boolean(globalThis.__KTV_TV_ADAPTER__?.launchYouTube?.(channelId));
      if (launched) {
        this.activeMode = "youtube";
        return;
      }
      this.activeMode = "none";
      this.onError("streamError");
      return;
    }

    const iframe = document.createElement("iframe");
    iframe.className = "yt-embed";
    iframe.title = `${title} Live`;
    iframe.src = this._buildYouTubeEmbedUrl(channelId);
    iframe.allow = "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen";
    // Critical: YouTube returns Error 153 if Referer is stripped.
    iframe.referrerPolicy = "strict-origin-when-cross-origin";
    iframe.addEventListener?.("load", () => {
      try {
        iframe.contentWindow?.postMessage(JSON.stringify({ event: "listening" }), "https://www.youtube.com");
      } catch {
        // Ignore postMessage errors in restricted sandboxes.
      }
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
    this._updateUnmuteButton();
    this._updateCastButton();
  }

  _initCastListener() {
    this.castBtn.addEventListener("click", () => this.castCurrentStream());
    const castHookName = "__onGCastApiAvailable";
    const onCastApiAvailable = (isAvailable) => {
      if (!isAvailable || !globalThis.cast?.framework) {
        return;
      }
      const ctx = globalThis.cast.framework.CastContext.getInstance();
      ctx.setOptions({
        receiverApplicationId: CAST_DEFAULT_RECEIVER_ID,
        autoJoinPolicy: globalThis.chrome?.cast?.AutoJoinPolicy?.ORIGIN_SCOPED,
      });
      this.castConfigured = true;
      this._updateCastButton();
    };
    globalThis[castHookName] = onCastApiAvailable;
    if (globalThis.cast?.framework) {
      onCastApiAvailable(true);
    }
  }

  _updateCastButton() {
    const castReady = Boolean(this.castConfigured && globalThis.cast?.framework && globalThis.chrome?.cast);
    const canCast = castReady && this.activeMode === "hls" && Boolean(this.activeChannel?.browser_ok && this.activeHlsUrl);
    this.castBtn.hidden = !canCast;
  }

  async castCurrentStream() {
    if (!this.activeHlsUrl || !this.castConfigured || !globalThis.cast?.framework || !globalThis.chrome?.cast) {
      return;
    }
    try {
      const ctx = globalThis.cast.framework.CastContext.getInstance();
      await ctx.requestSession();
      const session = ctx.getCurrentSession();
      if (!session) {
        return;
      }
      const mediaInfo = new globalThis.chrome.cast.media.MediaInfo(this.activeHlsUrl, "application/x-mpegurl");
      const meta = new globalThis.chrome.cast.media.GenericMediaMetadata();
      meta.title = this.activeChannel?.name_kmr || this.activeChannel?.name_en || "Kurdish Live TV";
      mediaInfo.metadata = meta;
      const req = new globalThis.chrome.cast.media.LoadRequest(mediaInfo);
      await session.loadMedia(req);
    } catch {
      this.onError("streamError");
    }
  }
}
