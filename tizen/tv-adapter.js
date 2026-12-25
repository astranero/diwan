/**
 * Samsung Tizen 5.0+ Smart TV hardware playback & remote control adapter.
 *
 * Uses strict ES5 syntax compatible with Tizen 5.0 (Chromium 63):
 * - Native hardware HLS decoding via `webapis.avplay` (<object type="application/avplayer">)
 *   with automatic fallback to hls.js when avplay is unavailable or fails.
 * - `visibilitychange` suspend/restore lifecycle for Samsung TV standby/multitasking.
 * - Remote control keys: Ch+ (427), Ch- (428), Return (10009), Red (403) fullscreen,
 *   plus hardware registration for Info, Guide, and numeric 0-9 keys.
 * - Overlay-first Return key handling, passive scroll display rect sync, and
 *   avplay buffering/resolution telemetry forwarding.
 * - Launches native Samsung YouTube TV app (`111299001912`) on file:// builds.
 */
"use strict";

var KTV_YOUTUBE_TV_APP_ID = "111299001912";
var KTV_REMOTE_KEYS = [
  "ChannelUp", "ChannelDown", "MediaPlay", "MediaPause", "MediaPlayPause", "MediaStop",
  "ColorF0Red", "Info", "Guide", "ChannelList",
  "0", "1", "2", "3", "4", "5", "6", "7", "8", "9",
];
var KTV_KEY_CH_UP = 427;
var KTV_KEY_CH_DOWN = 428;
var KTV_KEY_LEFT = 37;
var KTV_KEY_RIGHT = 39;
var KTV_KEY_RETURN = 10009;
var KTV_KEY_RED = 403;
var KTV_KEY_PLAY = 415;
var KTV_KEY_PAUSE = 19;
var KTV_KEY_PLAY_PAUSE = 179;
var KTV_KEY_STOP = 413;
var KTV_PREPARE_TIMEOUT_MS = 12000;
var KTV_ARROW_BLOCKED_CLASSES = [
  "category-chips", "recent-strip", "mode-switcher", "lang-switcher",
  "channel-wall-view", "multiview-stage",
  "cinema-hero", "cinema-error-card", "cinema-hud-bar", "player-controls", "cinema-controls-overlay",
];

var ktvState = {
  avplayActive: false,
  isFullscreen: false,
  activeUrl: "",
  activeChannel: null,
  activeOnFail: null,
  completedRetries: 0,
  prepareTimer: null,
  osdTimer: null,
};

function ktvSetScreenSaver(prevent) {
  try {
    var ac = window.webapis && window.webapis.appcommon;
    if (!ac || typeof ac.setScreenSaver !== "function" || !ac.AppCommonScreenSaverState) {
      return;
    }
    var state = prevent
      ? ac.AppCommonScreenSaverState.SCREEN_SAVER_OFF
      : ac.AppCommonScreenSaverState.SCREEN_SAVER_ON;
    ac.setScreenSaver(state);
  } catch (_err) {
    // Ignore screensaver API errors on simulators or older firmware.
  }
}

function ktvClearTimer(key) {
  if (ktvState[key]) {
    clearTimeout(ktvState[key]);
    ktvState[key] = null;
  }
}

function ktvGetAvPlay() {
  if (window.webapis && window.webapis.avplay) {
    return window.webapis.avplay;
  }
  return null;
}

function ktvApplyRect(obj, avplay, cssRect, tvRect) {
  obj.style.display = "block";
  obj.style.zIndex = ktvState.isFullscreen ? "35" : "5";
  obj.style.left = cssRect.left + "px";
  obj.style.top = cssRect.top + "px";
  obj.style.width = cssRect.width + "px";
  obj.style.height = cssRect.height + "px";
  avplay.setDisplayRect(tvRect.x, tvRect.y, tvRect.w, tvRect.h);
}

function ktvSyncDisplayRect() {
  var avplay = ktvGetAvPlay();
  var obj = document.getElementById("av-player");
  if (!avplay || !obj || !ktvState.avplayActive) {
    return;
  }
  try {
    if (ktvState.isFullscreen) {
      ktvApplyRect(obj, avplay, { left: 0, top: 0, width: 1920, height: 1080 }, { x: 0, y: 0, w: 1920, h: 1080 });
      return;
    }
    var stage = document.getElementById("player-stage");
    if (!stage) {
      return;
    }
    var rect = stage.getBoundingClientRect();
    var sx = window.innerWidth ? 1920 / window.innerWidth : 1;
    var sy = window.innerHeight ? 1080 / window.innerHeight : 1;
    ktvApplyRect(
      obj,
      avplay,
      { left: Math.round(rect.left), top: Math.round(rect.top), width: Math.round(rect.width), height: Math.round(rect.height) },
      { x: Math.max(0, Math.round(rect.left * sx)), y: Math.max(0, Math.round(rect.top * sy)), w: Math.max(160, Math.round(rect.width * sx)), h: Math.max(90, Math.round(rect.height * sy)) }
    );
  } catch (_err) {
    // Ignore display rect errors on non-Tizen simulators.
  }
}

function ktvStopAvPlay() {
  var avplay = ktvGetAvPlay();
  var obj = document.getElementById("av-player");
  ktvClearTimer("prepareTimer");
  ktvSetScreenSaver(false);
  ktvState.avplayActive = false;
  ktvState.activeUrl = "";
  ktvState.activeChannel = null;
  ktvState.activeOnFail = null;
  if (document.body && document.body.classList) {
    document.body.classList.remove("tv-avplay-active");
  }
  if (obj) {
    obj.style.display = "none";
  }
  if (!avplay) {
    return;
  }
  try {
    var state = avplay.getState();
    if (state !== "NONE" && state !== "IDLE") {
      avplay.stop();
    }
    avplay.close();
  } catch (_err) {
    // Ignore cleanup errors when already closed.
  }
}

function ktvShowOsd(channel) {
  if (!channel) {
    return;
  }
  var osd = document.getElementById("tv-osd");
  if (!osd) {
    osd = document.createElement("div");
    osd.id = "tv-osd";
    osd.className = "tv-osd";
    document.body.appendChild(osd);
  }
  var ckb = channel.name_ckb || "";
  var kmr = channel.name_kmr || channel.name_en || channel.id;
  osd.textContent = ckb && ckb !== kmr ? ckb + " · " + kmr : kmr;
  osd.hidden = false;
  ktvClearTimer("osdTimer");
  ktvState.osdTimer = setTimeout(function hideOsd() {
    osd.hidden = true;
  }, 4000);
}

function ktvNotifyPlaybackState(phase, channel) {
  var app = window.__KTV_APP__;
  if (app && typeof app.onTvPlaybackState === "function") {
    app.onTvPlaybackState(phase, channel);
  }
}

function ktvExtractVideoHeight(track) {
  if (!track || track.type !== "VIDEO" || !track.extra_info) {
    return 0;
  }
  var meta = JSON.parse(track.extra_info);
  return Number(meta.Height || meta.height || 0);
}

function ktvReportAvPlayTelemetry(avplay) {
  var app = window.__KTV_APP__;
  if (!avplay || !app || typeof app.onTvTelemetry !== "function" || typeof avplay.getCurrentStreamInfo !== "function") {
    return;
  }
  try {
    var tracks = avplay.getCurrentStreamInfo();
    for (var i = 0; i < tracks.length; i += 1) {
      var height = ktvExtractVideoHeight(tracks[i]);
      if (height > 0) {
        app.onTvTelemetry({ height: height, bitrate: 0, auto: true });
        return;
      }
    }
  } catch (_err) {
    // Ignore unsupported stream info metadata on older TV firmware.
  }
}

function ktvReportAvPlayError(errorType, channel, url) {
  var app = window.__KTV_APP__;
  if (app && typeof app.onTvError === "function") {
    app.onTvError(String(errorType || "AVPLAY_ERROR"), channel, url);
  }
}

function ktvFailPlayback(onFail, errorType, channel, url) {
  ktvReportAvPlayError(errorType, channel, url);
  ktvStopAvPlay();
  if (typeof onFail === "function") {
    onFail();
  }
}

function ktvHandleStreamCompleted(url, channel, onFail) {
  if (ktvState.completedRetries < 1 && url) {
    ktvState.completedRetries += 1;
    ktvPlayWithAvPlay(url, channel, onFail);
    return;
  }
  ktvFailPlayback(onFail, "STREAM_COMPLETED", channel, url);
}

function ktvCreateAvPlayListeners(avplay, url, channel, onFail) {
  return {
    onbufferingstart: function onAvBufferingStart() { ktvNotifyPlaybackState("buffering", channel); },
    onbufferingcomplete: function onAvBufferingComplete() {
      ktvState.completedRetries = 0;
      ktvNotifyPlaybackState("playing", channel);
      ktvReportAvPlayTelemetry(avplay);
    },
    onerror: function onAvError(errorType) { ktvFailPlayback(onFail, errorType || "AVPLAY_ERROR", channel, url); },
    onstreamcompleted: function onAvStreamCompleted() { ktvHandleStreamCompleted(url, channel, onFail); },
  };
}

function ktvArmPrepareWatchdog(url, channel, onFail) {
  ktvState.prepareTimer = setTimeout(function onPrepareTimeout() {
    ktvState.prepareTimer = null;
    if (ktvState.avplayActive && ktvState.activeUrl === url) {
      ktvFailPlayback(onFail, "PREPARE_TIMEOUT", channel, url);
    }
  }, KTV_PREPARE_TIMEOUT_MS);
}

function ktvActivateAvPlaySession(url, channel, onFail) {
  ktvState.avplayActive = true;
  ktvState.activeUrl = url;
  ktvState.activeChannel = channel;
  ktvState.activeOnFail = onFail;
  if (document.body && document.body.classList) {
    document.body.classList.add("tv-avplay-active");
  }
  ktvSyncDisplayRect();
  ktvArmPrepareWatchdog(url, channel, onFail);
}

function ktvPlayWithAvPlay(url, channel, onFail) {
  var avplay = ktvGetAvPlay();
  if (!avplay || !url) { return false; }
  var prevUrl = ktvState.activeUrl;
  ktvStopAvPlay();
  if (prevUrl !== url) { ktvState.completedRetries = 0; }
  try {
    avplay.open(url);
    avplay.setDisplayMethod("PLAYER_DISPLAY_MODE_LETTER_BOX");
    avplay.setListener(ktvCreateAvPlayListeners(avplay, url, channel, onFail));
    ktvActivateAvPlaySession(url, channel, onFail);
    avplay.prepareAsync(
      function onPrepared() {
        ktvClearTimer("prepareTimer");
        avplay.play();
        ktvSetScreenSaver(true);
        ktvNotifyPlaybackState("playing", channel);
        ktvReportAvPlayTelemetry(avplay);
        ktvShowOsd(channel);
      },
      function onPrepareErr(err) {
        ktvFailPlayback(onFail, err && err.name ? err.name : "PREPARE_ERROR", channel, url);
      }
    );
    return true;
  } catch (err) {
    ktvReportAvPlayError(err && err.name ? err.name : "AVPLAY_OPEN_ERROR", channel, url);
    ktvStopAvPlay();
    return false;
  }
}

function ktvLaunchSamsungYouTube(channelId) {
  if (!window.tizen || !window.tizen.application) {
    return false;
  }
  try {
    var ytUrl = "https://www.youtube.com/channel/" + encodeURIComponent(channelId) + "/live";
    var ctrl = new window.tizen.ApplicationControl("http://tizen.org/appcontrol/operation/view", ytUrl);
    window.tizen.application.launchAppControl(ctrl, KTV_YOUTUBE_TV_APP_ID, null, function fallbackLaunch() {
      window.tizen.application.launch(KTV_YOUTUBE_TV_APP_ID);
    });
    return true;
  } catch (_err) {
    return false;
  }
}

function ktvToggleFullscreen() {
  var app = window.__KTV_APP__;
  if (!ktvState.isFullscreen && app && typeof app.canFullscreen === "function" && !app.canFullscreen()) {
    return;
  }
  ktvState.isFullscreen = !ktvState.isFullscreen;
  document.body.classList.toggle("tv-fullscreen", ktvState.isFullscreen);
  ktvSyncDisplayRect();
  if (app && app.syncFullscreenButton) {
    app.syncFullscreenButton();
  }
  if (app && typeof app.onFullscreenChange === "function") {
    app.onFullscreenChange(ktvState.isFullscreen);
  }
  if (ktvState.isFullscreen && app && app.getActiveChannel) {
    ktvShowOsd(app.getActiveChannel());
  }
}

function ktvDismissActiveUi(app) {
  if (!app) {
    return false;
  }
  if (typeof app.hasPendingDigits === "function" && app.hasPendingDigits()) {
    if (typeof app.clearPendingDigits === "function") { app.clearPendingDigits(); }
    return true;
  }
  if (typeof app.closeTopOverlay === "function" && app.closeTopOverlay()) {
    return true;
  }
  if (app.isModalOpen && app.isModalOpen()) {
    app.closeModal();
    return true;
  }
  return false;
}

function ktvHandleReturnKey(app) {
  if (ktvDismissActiveUi(app)) {
    return;
  }
  if (ktvState.isFullscreen) {
    ktvToggleFullscreen();
    return;
  }
  if (window.tizen && window.tizen.application) {
    ktvStopAvPlay();
    window.tizen.application.getCurrentApplication().exit();
  }
}

function ktvIsEditableTarget(target) {
  if (!target) {
    return false;
  }
  var tag = String(target.tagName || "").toUpperCase();
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || Boolean(target.isContentEditable);
}

function ktvHasBlockedArrowAncestor(target) {
  var cur = target;
  while (cur) {
    if (typeof cur.getAttribute === "function" && cur.getAttribute("role") === "tablist") {
      return true;
    }
    if (cur.classList && typeof cur.classList.contains === "function") {
      for (var i = 0; i < KTV_ARROW_BLOCKED_CLASSES.length; i += 1) {
        if (cur.classList.contains(KTV_ARROW_BLOCKED_CLASSES[i])) {
          return true;
        }
      }
    }
    cur = cur.parentNode;
  }
  return false;
}

function ktvCanArrowZap(event, app) {
  if (!event || event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) {
    return false;
  }
  if (!app || (app.isModalOpen && app.isModalOpen())) {
    return false;
  }
  if (typeof app.canArrowZap === "function" && !app.canArrowZap()) {
    return false;
  }
  return !ktvIsEditableTarget(event.target) && !ktvHasBlockedArrowAncestor(event.target);
}

function ktvHandleZapKey(app, delta) {
  if (!app || !app.zapChannel || (app.isModalOpen && app.isModalOpen())) {
    return false;
  }
  if (typeof app.clearPendingDigits === "function") {
    app.clearPendingDigits();
  }
  ktvShowOsd(app.zapChannel(delta));
  return true;
}

function ktvIsMediaKey(code) {
  return code === KTV_KEY_PLAY || code === KTV_KEY_PAUSE || code === KTV_KEY_PLAY_PAUSE || code === KTV_KEY_STOP;
}

function ktvApplyAvPlayMediaKey(avplay, code) {
  var st = typeof avplay.getState === "function" ? avplay.getState() : "";
  if (code === KTV_KEY_STOP) {
    ktvStopAvPlay();
    return true;
  }
  var shouldPause = code === KTV_KEY_PAUSE || (code === KTV_KEY_PLAY_PAUSE && st === "PLAYING");
  if (shouldPause) {
    if (typeof avplay.pause === "function") { avplay.pause(); }
    ktvSetScreenSaver(false);
    return true;
  }
  if (typeof avplay.play === "function") { avplay.play(); }
  ktvSetScreenSaver(true);
  return true;
}

function ktvHandleMediaKey(code, app) {
  var avplay = ktvGetAvPlay();
  if (!avplay || !ktvState.avplayActive) {
    if (code !== KTV_KEY_STOP && app && typeof app.togglePlayPause === "function") {
      app.togglePlayPause();
      return true;
    }
    return false;
  }
  try {
    return ktvApplyAvPlayMediaKey(avplay, code);
  } catch (_err) {
    return false;
  }
}

function ktvDispatchRemoteKey(event, code, app) {
  if (code === KTV_KEY_CH_UP) { return ktvHandleZapKey(app, 1); }
  if (code === KTV_KEY_CH_DOWN) { return ktvHandleZapKey(app, -1); }
  if (code === KTV_KEY_LEFT || code === KTV_KEY_RIGHT) {
    return ktvCanArrowZap(event, app) && ktvHandleZapKey(app, code === KTV_KEY_RIGHT ? 1 : -1);
  }
  if (code === KTV_KEY_RED) { ktvToggleFullscreen(); return true; }
  if (code === KTV_KEY_RETURN) { ktvHandleReturnKey(app); return true; }
  return ktvIsMediaKey(code) ? ktvHandleMediaKey(code, app) : false;
}

function ktvHandleRemoteKeydown(event) {
  if (ktvDispatchRemoteKey(event, event.keyCode, window.__KTV_APP__)) {
    event.preventDefault();
  }
}

function ktvHandleVisibilityChange() {
  var avplay = ktvGetAvPlay();
  if (!avplay || !ktvState.avplayActive || !ktvState.activeUrl) {
    return;
  }
  var url = ktvState.activeUrl;
  var ch = ktvState.activeChannel;
  var onFail = ktvState.activeOnFail;
  try {
    if (document.hidden) {
      ktvSetScreenSaver(false);
      avplay.suspend();
    } else {
      avplay.restore(url, 0, false);
      ktvSetScreenSaver(true);
      ktvSyncDisplayRect();
    }
  } catch (_err) {
    if (!document.hidden && url) {
      ktvPlayWithAvPlay(url, ch, onFail);
    }
  }
}

function ktvRegisterHardwareKeys() {
  if (!window.tizen || !window.tizen.tvinputdevice) {
    return;
  }
  for (var i = 0; i < KTV_REMOTE_KEYS.length; i += 1) {
    try {
      window.tizen.tvinputdevice.registerKey(KTV_REMOTE_KEYS[i]);
    } catch (_err) {
      // Ignore unsupported key on older TV models.
    }
  }
}

function ktvCanPlayHls(channel) {
  if (!channel || !channel.hls_url || !channel.native_ok) {
    return false;
  }
  if (ktvGetAvPlay()) {
    return true;
  }
  return Boolean(channel.browser_ok && channel.tizen_cors_ok !== false);
}

ktvRegisterHardwareKeys();
document.addEventListener("keydown", ktvHandleRemoteKeydown);
document.addEventListener("visibilitychange", ktvHandleVisibilityChange);
window.addEventListener("resize", ktvSyncDisplayRect);
window.addEventListener("scroll", ktvSyncDisplayRect, { passive: true });

window.__KTV_TV_ADAPTER__ = {
  canPlayHls: ktvCanPlayHls,
  playHls: ktvPlayWithAvPlay,
  stop: ktvStopAvPlay,
  launchYouTube: ktvLaunchSamsungYouTube,
  toggleFullscreen: ktvToggleFullscreen,
  showOsd: ktvShowOsd,
  syncDisplayRect: ktvSyncDisplayRect,
};
