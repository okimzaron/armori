import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_FX } from "./audio/fx.ts";
import { parseSettings } from "./settings.ts";

test("settings survive a save and load", () => {
  const settings = parseSettings(null);
  settings.fx = { ...DEFAULT_FX, speed: 0.82, reverbMix: 0.3 };
  settings.myPresets.Car = { preampDb: -3, eqDb: [3, 0, 0, 0, 0, 0, 0, 0, 0, 1] };
  settings.repeat = "one";
  settings.volume = 0;
  settings.lastPlaylist = { name: "Focus", trackId: "yt:dQw4w9WgXcQ" };
  assert.deepEqual(parseSettings(JSON.stringify(settings)), settings);
});

test("damaged settings become safe defaults", () => {
  const fresh = parseSettings(null);
  for (const text of ["not json", "null", "[]", '{"volume":99,"tab":"x","fx":7,"myPresets":3,"lastPlaylist":{"name":5}}']) {
    assert.deepEqual(parseSettings(text), fresh);
  }
});
