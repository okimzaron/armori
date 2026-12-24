import { test } from "node:test";
import assert from "node:assert/strict";
import { buildOrder, computeCrossfadeWindow, fadeCurves, echoOutLevels, pickNextIndex } from "./blend.ts";

test("computeCrossfadeWindow never eats more than 40% of a short song", () => {
  assert.equal(computeCrossfadeWindow(180, 8), 8);
  assert.equal(computeCrossfadeWindow(10, 12), 4);
  assert.equal(computeCrossfadeWindow(0, 6), 0);
  assert.equal(computeCrossfadeWindow(180, 0), 0);
  assert.equal(computeCrossfadeWindow(Number.NaN, 6), 0);
  assert.equal(computeCrossfadeWindow(Infinity, 6), 0);
});

test("pickNextIndex walks in order, then stops or wraps", () => {
  const order = [0, 1, 2];
  assert.equal(pickNextIndex(order, 0, "off"), 1);
  assert.equal(pickNextIndex(order, 2, "off"), null);
  assert.equal(pickNextIndex(order, 2, "all"), 0);
  assert.equal(pickNextIndex(order, 1, "one"), 1);
  assert.equal(pickNextIndex([], 0, "all"), null);
});

test("pickNextIndex jumps over songs that would not open", () => {
  assert.equal(pickNextIndex([0, 1, 2], 0, "off", new Set([1])), 2);
  assert.equal(pickNextIndex([0, 1, 2], 0, "all", new Set([1, 2])), 0);
  assert.equal(pickNextIndex([0, 1, 2], 0, "all", new Set([0, 1, 2])), null);
  assert.equal(pickNextIndex([0, 1], 0, "one", new Set([0])), 1);
});

test("shuffle starts on the chosen song and plays every song once", () => {
  const order = buildOrder(50, 7, true);
  assert.equal(order[0], 7);
  assert.deepEqual([...order].sort((a, b) => a - b), Array.from({ length: 50 }, (_, i) => i));
  assert.notDeepEqual(order.slice(1), buildOrder(50, 7, false).slice(1));
  assert.deepEqual(buildOrder(3, 1, false), [0, 1, 2]);
});

test("fadeCurves keep the loudness steady through the blend", () => {
  const { fadeIn, fadeOut } = fadeCurves(65);
  assert.equal(fadeIn[0], 0);
  assert.equal(fadeOut[0], 1);
  assert.ok(Math.abs(fadeIn[64] - 1) < 1e-6 && Math.abs(fadeOut[64]) < 1e-6);
  for (let i = 0; i < 65; i++) assert.ok(Math.abs(fadeIn[i] ** 2 + fadeOut[i] ** 2 - 1) < 1e-6);
});

test("echoOutLevels keep the song at full volume until its real end", () => {
  assert.deepEqual(echoOutLevels(90, 180, 1, 6), { song: 1, echo: 0 });
  assert.deepEqual(echoOutLevels(177, 180, 1, 6), { song: 1, echo: 0.5 });
  assert.deepEqual(echoOutLevels(180, 180, 1, 6), { song: 1, echo: 1 });
  // At half speed, 3 seconds of song last 6 seconds, so the echo only begins.
  assert.deepEqual(echoOutLevels(177, 180, 0.5, 6), { song: 1, echo: 0 });
});

test("echoOutLevels fade the next song in quickly, without echo", () => {
  assert.deepEqual(echoOutLevels(0, 180, 1, 6), { song: 0, echo: 0 });
  assert.ok(echoOutLevels(0.75, 180, 1, 6).song > 0.7);
  assert.equal(echoOutLevels(1.5, 180, 1, 6).song, 1);
});

test("echoOutLevels leave the song alone when Blend is off or the length is unknown", () => {
  assert.deepEqual(echoOutLevels(179, 180, 1, 0), { song: 1, echo: 0 });
  assert.deepEqual(echoOutLevels(5, Infinity, 1, 6), { song: 1, echo: 0 });
  assert.deepEqual(echoOutLevels(0, Number.NaN, 1, 6), { song: 1, echo: 0 });
});