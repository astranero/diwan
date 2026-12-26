import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRickrollController } from "../web/rickroll.js";

function makeFakeDom({ initialState = 1, initialMuted = true } = {}) {
  const docListeners = new Map();
  const btnListeners = new Map();
  const appended = [];
  const calls = [];
  let pState = initialState;
  let muted = initialMuted;
  let events = null;

  const unmuteBtn = {
    hidden: false,
    addEventListener(type, fn) { btnListeners.set(type, fn); },
  };
  const fallbackNote = { hidden: true };
  const playerFrame = { id: "rickroll-player" };

  const doc = {
    head: { appendChild(el) { appended.push(el); } },
    documentElement: { appendChild(el) { appended.push(el); } },
    getElementById(id) {
      if (id === "rickroll-player") return playerFrame;
      if (id === "rickroll-unmute-btn") return unmuteBtn;
      if (id === "rickroll-fallback-note") return fallbackNote;
      return null;
    },
    createElement(tag) { return { tag, src: "", async: false }; },
    addEventListener(type, fn) { docListeners.set(type, fn); },
  };

  class FakeYTPlayer {
    constructor(id, opts) {
      this.id = id;
      events = opts.events;
    }
    getPlayerState() { return pState; }
    isMuted() { return muted; }
    mute() { muted = true; calls.push("mute"); }
    unMute() { muted = false; calls.push("unMute"); }
    setVolume(v) { calls.push(`setVolume:${v}`); }
    playVideo() { pState = 1; calls.push("playVideo"); }
    seekTo(sec) { calls.push(`seekTo:${sec}`); }
  }

  const win = { YT: { Player: FakeYTPlayer } };
  let intervalCb = null;
  let clearedCount = 0;
  const setIntervalFn = (cb) => { intervalCb = cb; return 42; };
  const clearIntervalFn = () => { intervalCb = null; clearedCount += 1; };

  return {
    doc,
    win,
    unmuteBtn,
    fallbackNote,
    calls,
    appended,
    docListeners,
    btnListeners,
    setIntervalFn,
    clearIntervalFn,
    getEvents: () => events,
    setMuted: (v) => { muted = v; },
    setState: (v) => { pState = v; },
    tickPoll: () => { if (intervalCb) intervalCb(); },
    getClearedCount: () => clearedCount,
  };
}

describe("Rickroll autoplay & gesture-unmute controller (web/rickroll.js)", () => {
  it("never calls unMute() on player ready without a user gesture and short-circuits buffering", () => {
    const env = makeFakeDom({ initialState: 3, initialMuted: true });
    createRickrollController({
      document: env.doc,
      window: env.win,
      setInterval: env.setIntervalFn,
      clearInterval: env.clearIntervalFn,
    });

    env.getEvents().onReady();
    assert.deepEqual(env.calls, [], "Must not unMute or spam mute/play during startup buffering");
    assert.equal(env.unmuteBtn.hidden, false, "Unmute CTA must stay visible while muted");
  });

  it("respects manual pause after playback starts instead of hijacking pause", () => {
    const env = makeFakeDom({ initialState: 1, initialMuted: true });
    createRickrollController({
      document: env.doc,
      window: env.win,
      setInterval: env.setIntervalFn,
      clearInterval: env.clearIntervalFn,
    });

    env.getEvents().onReady();
    env.calls.length = 0;

    // User pauses inside YouTube iframe -> state 2; controller must NOT force playVideo() or mute()
    env.setState(2);
    env.getEvents().onStateChange({ data: 2 });
    assert.deepEqual(env.calls, [], "Must never hijack user pause after playback started");

    // When playback finishes (state 0), loop smoothly from 0
    env.getEvents().onStateChange({ data: 0 });
    assert.deepEqual(env.calls, ["seekTo:0", "playVideo"]);
  });

  it("ignores untrusted synthetic clicks, unlocks 100% audio on trusted click, and detects in-iframe unmute", () => {
    const env = makeFakeDom({ initialState: 1, initialMuted: true });
    createRickrollController({
      document: env.doc,
      window: env.win,
      setInterval: env.setIntervalFn,
      clearInterval: env.clearIntervalFn,
    });
    env.getEvents().onReady();

    env.btnListeners.get("click")({ isTrusted: false });
    assert.deepEqual(env.calls, [], "Synthetic non-trusted events must not call unMute()");
    assert.equal(env.unmuteBtn.hidden, false);

    env.btnListeners.get("click")({ isTrusted: true });
    assert.deepEqual(env.calls, ["unMute", "setVolume:100", "playVideo"]);
    assert.equal(env.unmuteBtn.hidden, true);
    assert.equal(env.getClearedCount(), 1);

    // Separate instance: unmuting inside YouTube's own volume button hides CTA via sync poll
    const env2 = makeFakeDom({ initialState: 1, initialMuted: true });
    createRickrollController({
      document: env2.doc,
      window: env2.win,
      setInterval: env2.setIntervalFn,
      clearInterval: env2.clearIntervalFn,
    });
    env2.getEvents().onReady();
    assert.equal(env2.unmuteBtn.hidden, false);
    env2.setMuted(false);
    env2.tickPoll();
    assert.equal(env2.unmuteBtn.hidden, true);
  });

  it("shows inline fallback note on YouTube embed error", () => {
    const env = makeFakeDom({ initialState: -1, initialMuted: true });
    createRickrollController({
      document: env.doc,
      window: env.win,
      setInterval: env.setIntervalFn,
      clearInterval: env.clearIntervalFn,
    });

    env.getEvents().onError({ data: 150 });
    assert.equal(env.unmuteBtn.hidden, true);
    assert.equal(env.fallbackNote.hidden, false);
  });
});
