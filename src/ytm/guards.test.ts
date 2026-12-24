import { test } from "node:test";
import assert from "node:assert/strict";
import { LatePlayGuard, QuietEnding, SilenceWatch } from "./guards.ts";

const zeros = new Float32Array(16);
const quiet = new Float32Array(16).fill(0.00001);

test("SilenceWatch trips after 8 seconds of nothing but zeros", () => {
  const watch = new SilenceWatch();
  for (let i = 0; i < 31; i++) assert.equal(watch.check(zeros, 250), false);
  assert.equal(watch.check(zeros, 250), true);
});

test("SilenceWatch ignores quiet parts once a song was heard, and starts over per song", () => {
  const watch = new SilenceWatch();
  watch.check(zeros, 5000);
  assert.equal(watch.check(quiet, 250), false);
  assert.equal(watch.check(zeros, 60000), false);
  watch.newSong();
  assert.equal(watch.check(zeros, 8000), true);
});

test("QuietEnding only trips on silence at the very end of a song that was loud before", () => {
  const ending = new QuietEnding();
  const loud = new Float32Array(16).fill(0.2);
  const check = (samples: Float32Array, secondsLeft: number) => ending.check(samples, 0.5, 250, secondsLeft, 6);
  assert.equal(check(loud, 100), false);
  for (let i = 0; i < 8; i++) assert.equal(check(quiet, 50), false); // a break in the middle
  assert.equal(check(quiet, 5), false);
  assert.equal(check(quiet, 4.75), true);
  ending.newSong();
  for (let i = 0; i < 8; i++) assert.equal(check(quiet, 5), false); // nothing louder to compare with
});

test("LatePlayGuard stops a song that starts by itself right after a pause", () => {
  const guard = new LatePlayGuard();
  assert.equal(guard.isLatePlay(1000), false);
  guard.paused(1000);
  assert.equal(guard.isLatePlay(2500), true);
  assert.equal(guard.isLatePlay(4100), false);
  guard.paused(5000);
  guard.allow();
  assert.equal(guard.isLatePlay(5100), false);
});
