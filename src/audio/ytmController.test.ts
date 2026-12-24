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

test("only the start of playback triggers the handoff", () => {
  let starts = 0;
  const ytm = new YtmController(() => {});
  ytm.onStarted = () => starts++;
  ytm.receive({ ...ytm.state, playing: true, started: true });
  ytm.receive({ ...ytm.state, playing: true, started: false, currentTime: 5 });
  assert.equal(starts, 1);
});
