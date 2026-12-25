import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_FX } from "./fx.ts";
import { Handoff, YtmController } from "./ytmController.ts";

test("starting one tab always pauses the other one", () => {
  const paused: string[] = [];
  const handoff = new Handoff({ ytm: () => paused.push("ytm"), local: () => paused.push("local") });
  handoff.started("local");
  handoff.started("ytm");
  handoff.started("ytm"); // the next song in the same tab
  assert.deepEqual(paused, ["ytm", "local", "local"]);
  assert.equal(handoff.active, "ytm");
});

test("a freshly loaded page gets the volume and the effects again", () => {
  const sent: unknown[] = [];
  const ytm = new YtmController((action, value) => sent.push([action, value]));
  const fx = { ...DEFAULT_FX, speed: 0.8 };
  ytm.setVolume(0.5);
  ytm.updateFx(fx);
  ytm.showEq(true);
  sent.length = 0;
  ytm.receive({ ...ytm.state, ready: true });
  assert.deepEqual(sent, [["volume", 0.5], ["fx", fx], ["tools", { eq: true }]]);
});

test("a playlist song: old reports are held back, its end is told, and another song ends the queue", () => {
  const sent: unknown[] = [];
  const done: boolean[] = [];
  const ytm = new YtmController((action, value) => sent.push([action, value]));
  ytm.onSongDone = (failed) => done.push(failed);
  const page = { ...ytm.state, playing: true, duration: 200, currentTime: 100 };
  ytm.playSong("bbbbbbbbbbb", { title: "B", artist: "", artworkUrl: "" });
  ytm.receive({ ...page, videoId: "aaaaaaaaaaa", title: "A" });
  assert.deepEqual([ytm.state.title, ytm.state.duration], ["B", 0]);
  ytm.receive({ ...page, videoId: "", title: "An ad" });
  assert.equal(ytm.state.title, "B");
  ytm.receive({ ...page, videoId: "bbbbbbbbbbb", title: "B", currentTime: 0 });
  assert.equal(ytm.state.duration, 200);
  ytm.receive({ ...page, videoId: "bbbbbbbbbbb", title: "B", playing: false, finished: true });
  assert.deepEqual(done, [false]);
  ytm.receive({ ...page, videoId: "ccccccccccc", title: "C" });
  assert.equal(ytm.queueSong, "");
  assert.deepEqual(sent, [["song", "bbbbbbbbbbb"], ["song", null]]);
});

test("a playlist song that never comes is given up", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const done: boolean[] = [];
  const ytm = new YtmController(() => {});
  ytm.onSongDone = (failed) => done.push(failed);
  ytm.playSong("bbbbbbbbbbb", { title: "B", artist: "", artworkUrl: "" });
  t.mock.timers.tick(14000);
  ytm.receive({ ...ytm.state, playing: true, videoId: "", duration: 15 }); // an ad: wait longer
  t.mock.timers.tick(14000);
  assert.deepEqual(done, []);
  t.mock.timers.tick(1000);
  assert.deepEqual(done, [true]);
});

test("pausing a playlist song on its way keeps it paused, and does not skip it", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const sent: unknown[] = [];
  const ytm = new YtmController((action) => sent.push(action));
  ytm.onSongDone = () => assert.fail("skipped");
  ytm.playSong("bbbbbbbbbbb", { title: "B", artist: "", artworkUrl: "" });
  ytm.command("toggle");
  t.mock.timers.tick(20000);
  assert.equal(ytm.state.playing, false);
  ytm.command("toggle");
  assert.equal(ytm.state.playing, true);
  assert.deepEqual(sent, ["song", "pause", "song"]);
  ytm.releaseSong();
});

test("only the start of playback triggers the handoff", () => {
  let starts = 0;
  const ytm = new YtmController(() => {});
  ytm.onStarted = () => starts++;
  ytm.receive({ ...ytm.state, playing: true, started: true });
  ytm.receive({ ...ytm.state, playing: true, started: false, currentTime: 5 });
  assert.equal(starts, 1);
});
