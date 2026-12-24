import { test } from "node:test";
import assert from "node:assert/strict";
import { buildOrder, computeCrossfadeWindow, fadeCurves, pickNextIndex, radioFadeLevel } from "./blend.ts";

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

test("radioFadeLevel is full in the middle and quiet at both ends", () => {
  assert.equal(radioFadeLevel(90, 180, 1, 4), 1);
  assert.equal(radioFadeLevel(180, 180, 1, 4), 0);
  assert.equal(radioFadeLevel(0, 180, 1, 4), 0);
  const nearEnd = radioFadeLevel(178, 180, 1, 4);
  assert.ok(nearEnd > 0.6 && nearEnd < 0.8);
  // At half speed, 2 seconds of song last 4 seconds, so the fade has only begun.
  assert.equal(radioFadeLevel(178, 180, 0.5, 4), 1);
});

test("radioFadeLevel stays at full volume when it cannot know the length", () => {
  assert.equal(radioFadeLevel(5, Infinity, 1, 4), 1);
  assert.equal(radioFadeLevel(0, Number.NaN, 1, 4), 1);
  assert.equal(radioFadeLevel(179, 180, 1, 0), 1);
});
