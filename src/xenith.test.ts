import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_FX } from "./audio/fx.ts";
import { describeEq, shortNames, webPicture, XenithReports, type XenithState } from "./xenith.ts";

const RAIN: XenithState = {
  playing: true,
  source: "ytm",
  title: "Rain",
  artist: "",
  album: "",
  artworkUrl: "",
  position: 10,
  at: 1_000_000,
  speed: 1,
  duration: 200,
  volume: 0.8,
  playlists: ["Focus"],
  playlist: "Focus",
  eq: { bands: [0, 0, 0, 0, 0], on: false, blocked: false },
};

test("Xenith hears about changes and jumps, not about every second", () => {
  const sent: XenithState[] = [];
  const reports = new XenithReports((state) => sent.push(state));
  const later = (seconds: number, change: Partial<XenithState> = {}) => reports.tell({ ...RAIN, position: 10 + seconds, at: RAIN.at + seconds * 1000, ...change });
  later(0);
  for (let second = 1; second < 60; second++) later(second);
  assert.equal(sent.length, 1);
  later(60, { position: 120 });
  assert.equal(sent.length, 2, "a jump");
  later(61, { position: 121, volume: 0.5 });
  assert.equal(sent.length, 3, "the volume");
  later(62, { position: 122, volume: 0.5, playing: false });
  later(90, { position: 122, volume: 0.5, playing: false });
  assert.equal(sent.length, 4, "a pause stands still");
});

test("a song that is stuck does not run on in Xenith", () => {
  const sent: XenithState[] = [];
  const reports = new XenithReports((state) => sent.push(state));
  for (let second = 0; second < 7; second++) reports.tell({ ...RAIN, at: RAIN.at + second * 1000 });
  assert.equal(sent.length, 3);
});

test("the EQ is off while a song blocks it", () => {
  const fx = { ...DEFAULT_FX, eqDb: [6, 6, 0, 0, 0, 0, 0, 0, 0, 0] };
  assert.deepEqual(describeEq(fx, false), { bands: [6, 0, 0, 0, 0], on: true, blocked: false });
  assert.deepEqual(describeEq(fx, true), { bands: [6, 0, 0, 0, 0], on: false, blocked: true });
  assert.equal(describeEq(DEFAULT_FX, false).on, false);
});

test("names and pictures fit in a message", () => {
  const names = shortNames(Array.from({ length: 150 }, () => "🎵".repeat(150)));
  assert.equal(names.length, 100);
  assert.equal([...names[0]].length, 100);
  assert.ok(new TextEncoder().encode(JSON.stringify(names)).length < 50_000);
  assert.equal(webPicture("data:image/png;base64,AAAA"), "");
  assert.equal(webPicture("https://i.ytimg.com/a.jpg"), "https://i.ytimg.com/a.jpg");
});
