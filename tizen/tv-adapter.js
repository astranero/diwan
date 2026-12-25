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
var KTV_ARROW_BLOCKED_CLASSES = [
  "category-chips", "recent-strip", "mode-switcher", "lang-switcher",
  "channel-wall-view", "multiview-stage",
];

var ktvState = {
  avplayActive: false,
  isFullscreen: false,
  activeUrl: "",
  osdTimer: null,
};

function ktvGetAvPlay() {
  if (window.webapis && window.webapis.avplay) {
    return window.webapis.avplay;
  }
  return null;
}

function ktvApplyRect(obj, avplay, cssRect, tvRect) {
  obj.style.display = "block";
  obj.style.zIndex = ktvState.isFullscreen ? "45" : "5";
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
  ktvState.avplayActive = false;
  ktvState.activeUrl = "";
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
  if (ktvState.osdTimer) {
    clearTimeout(ktvState.osdTimer);
  }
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

function ktvFailPlayback(onFail) {
  ktvStopAvPlay();
  if (typeof onFail === "function") {
    onFail();
  }
}

function ktvPlayWithAvPlay(url, channel, onFail) {
  var avplay = ktvGetAvPlay();
  if (!avplay || !url) {
    return false;
  }
  ktvStopAvPlay();
  try {
    avplay.open(url);
    avplay.setDisplayMethod("PLAYER_DISPLAY_MODE_LETTER_BOX");
    avplay.setListener({
      onbufferingstart: function onAvBufferingStart() {
        ktvNotifyPlaybackState("buffering", channel);
      },
      onbufferingcomplete: function onAvBufferingComplete() {
        ktvNotifyPlaybackState("playing", channel);
        ktvReportAvPlayTelemetry(avplay);
      },
      onerror: function onAvError() {
        ktvFailPlayback(onFail);
      },
      onstreamcompleted: ktvStopAvPlay,
    });
    ktvState.avplayActive = true;
    ktvState.activeUrl = url;
    ktvSyncDisplayRect();
    avplay.prepareAsync(
      function onPrepared() {
        avplay.play();
        ktvNotifyPlaybackState("playing", channel);
        ktvReportAvPlayTelemetry(avplay);
        ktvShowOsd(channel);
      },
      function onPrepareErr() {
        ktvFailPlayback(onFail);
      }
    );
    return true;
  } catch (_err) {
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

function ktvHandleRemoteKeydown(event) {
  var code = event.keyCode;
  var app = window.__KTV_APP__;
  if (code === KTV_KEY_CH_UP) {
    if (ktvHandleZapKey(app, 1)) { event.preventDefault(); }
  } else if (code === KTV_KEY_CH_DOWN) {
    if (ktvHandleZapKey(app, -1)) { event.preventDefault(); }
  } else if (code === KTV_KEY_LEFT || code === KTV_KEY_RIGHT) {
    if (ktvCanArrowZap(event, app) && ktvHandleZapKey(app, code === KTV_KEY_RIGHT ? 1 : -1)) {
      event.preventDefault();
    }
  } else if (code === KTV_KEY_RED) {
    event.preventDefault();
    ktvToggleFullscreen();
  } else if (code === KTV_KEY_RETURN) {
    event.preventDefault();
    ktvHandleReturnKey(app);
  }
}

function ktvHandleVisibilityChange() {
  var avplay = ktvGetAvPlay();
  if (!avplay || !ktvState.avplayActive || !ktvState.activeUrl) {
    return;
  }
  try {
    if (document.hidden) {
      avplay.suspend();
    } else {
      avplay.restore(ktvState.activeUrl, 0, false);
      ktvSyncDisplayRect();
    }
  } catch (_err) {
    // Ignore suspend/restore errors when player is idle.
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
