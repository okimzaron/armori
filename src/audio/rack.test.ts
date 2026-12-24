import { test } from "node:test";
import assert from "node:assert/strict";
import { clampFxState, DEFAULT_FX, EQ_FREQUENCIES, needsWebAudio } from "./fx.ts";
import { EQ_PRESETS, matchRoomPreset, ROOM_PRESETS } from "./presets.ts";
import { computeSyntheticIrSamples } from "./impulse.ts";

test("clampFxState keeps every value inside its slider range", () => {
  const fx = clampFxState({
    ...DEFAULT_FX,
    preampDb: 40,
    eqDb: [-99, 99, 0, 0, 0, 0, 0, 0, 0, 3],
    speed: 9,
    reverbMix: -1,
    reverbDecaySec: 100,
    blendSec: 60,
  });
  assert.equal(fx.preampDb, 12);
  assert.deepEqual(fx.eqDb, [-12, 12, 0, 0, 0, 0, 0, 0, 0, 3]);
  assert.equal(fx.speed, 1.25);
  assert.equal(fx.reverbMix, 0);
  assert.equal(fx.reverbDecaySec, 6);
  assert.equal(fx.blendSec, 12);
  assert.equal(clampFxState({ ...DEFAULT_FX, speed: 0.1 }).speed, 0.5);
});

test("clampFxState repairs damaged saved settings instead of failing", () => {
  assert.deepEqual(clampFxState(null), DEFAULT_FX);
  assert.deepEqual(clampFxState("junk"), DEFAULT_FX);
  const fx = clampFxState({ eqDb: [1, "2", null], speed: Number.NaN, linkPitch: "yes" });
  assert.deepEqual(fx.eqDb, [1, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  assert.equal(fx.speed, 1);
  assert.equal(fx.linkPitch, true);
});

test("clampFxState does not change the object it was given", () => {
  const original = { ...DEFAULT_FX, speed: 3 };
  clampFxState(original);
  assert.equal(original.speed, 3);
});

test("built-in presets are complete and inside the slider ranges", () => {
  assert.equal(EQ_FREQUENCIES.length, 10);
  for (const name of ["Flat", "Bass Boost", "Vocal", "Late Night"]) assert.ok(EQ_PRESETS[name], name);
  for (const name of ["Off", "Slowed + Reverb", "Warm Room", "Midnight Hall"]) assert.ok(ROOM_PRESETS[name], name);
  for (const preset of Object.values(EQ_PRESETS)) {
    assert.equal(preset.eqDb.length, EQ_FREQUENCIES.length);
    const fx = { ...DEFAULT_FX, ...preset };
    assert.deepEqual(clampFxState(fx), fx);
  }
  for (const preset of Object.values(ROOM_PRESETS)) {
    const fx = { ...DEFAULT_FX, ...preset };
    assert.deepEqual(clampFxState(fx), fx);
  }
});

test("the one-tap preset is a slight slow-down with 32% reverb", () => {
  const { speed, reverbMix, linkPitch } = ROOM_PRESETS["Slowed + Reverb"];
  assert.deepEqual({ speed, reverbMix, linkPitch }, { speed: 0.9, reverbMix: 0.32, linkPitch: true });
});

test("matchRoomPreset names the active preset, or nothing after a manual change", () => {
  const fx = { ...DEFAULT_FX, ...ROOM_PRESETS["Slowed + Reverb"] };
  assert.equal(matchRoomPreset(fx), "Slowed + Reverb");
  assert.equal(matchRoomPreset({ ...fx, speed: 0.8 }), null);
});

test("needsWebAudio is only true when the EQ, preamp, reverb or Blend is in use", () => {
  assert.equal(needsWebAudio(DEFAULT_FX), false);
  assert.equal(needsWebAudio({ ...DEFAULT_FX, speed: 0.8 }), false);
  assert.equal(needsWebAudio({ ...DEFAULT_FX, blendEnabled: true }), true);
  assert.equal(needsWebAudio({ ...DEFAULT_FX, blendEnabled: true, blendSec: 0 }), false);
  assert.equal(needsWebAudio({ ...DEFAULT_FX, reverbMix: 0.2 }), true);
  assert.equal(needsWebAudio({ ...DEFAULT_FX, preampDb: -3 }), true);
  assert.equal(needsWebAudio({ ...DEFAULT_FX, eqDb: [0, 0, 0, 0, 0, 0, 0, 0, 0, 1] }), true);
});

test("the reverb impulse is stereo, the right length, finite and fades out", () => {
  const [left, right] = computeSyntheticIrSamples(8000, 1.5);
  assert.equal(left.length, 12000);
  assert.equal(right.length, 12000);
  for (const channel of [left, right]) assert.ok(channel.every(Number.isFinite));
  assert.notDeepEqual(left.slice(0, 50), right.slice(0, 50));
  const energy = (samples: Float32Array) => samples.reduce((sum, x) => sum + x * x, 0);
  assert.ok(energy(left.slice(0, 3000)) > 100 * energy(left.slice(-3000)));
});
