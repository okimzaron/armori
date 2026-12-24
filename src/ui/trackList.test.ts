import { test } from "node:test";
import assert from "node:assert/strict";
import type { LocalTrack } from "../audio/localPlayer.ts";
import { searchTracks, sortTracks } from "./trackList.ts";

const song = (title: string, artist: string, folder: string, modifiedMs: number): LocalTrack => ({
  id: title,
  path: `${folder}\\${title}.mp3`,
  title,
  artist,
  album: "",
  durationMs: 1000,
  folder,
  modifiedMs,
});
const songs = [song("Track 10", "Beta", "C:\\Music\\Rap", 1), song("track 2", "alpha", "C:\\Music\\Soul", 3), song("Zoom", "Beta", "D:\\x", 2)];
const titles = (list: LocalTrack[]) => list.map((t) => t.title);

test("search matches title, artist and folder in any case, with every word", () => {
  assert.deepEqual(titles(searchTracks(songs, "ZOOM")), ["Zoom"]);
  assert.deepEqual(titles(searchTracks(songs, "beta")), ["Track 10", "Zoom"]);
  assert.deepEqual(titles(searchTracks(songs, "soul track")), ["track 2"]);
  assert.deepEqual(titles(searchTracks(songs, "beta soul")), []);
  assert.equal(searchTracks(songs, "  ").length, 3);
});

test("sort is natural for numbers, ignores case and leaves the library alone", () => {
  assert.deepEqual(titles(sortTracks(songs, "title")), ["track 2", "Track 10", "Zoom"]);
  assert.deepEqual(titles(sortTracks(songs, "artist")), ["track 2", "Track 10", "Zoom"]);
  assert.deepEqual(titles(sortTracks(songs, "newest")), ["track 2", "Zoom", "Track 10"]);
  assert.equal(songs[0].title, "Track 10");
});
