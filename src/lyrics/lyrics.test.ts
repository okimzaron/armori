import { test } from "node:test";
import assert from "node:assert/strict";
import { currentLine, parseLyrics } from "./lyrics.ts";
import { pickLyrics, songName, type FoundLyrics } from "./online.ts";

test("timed lyrics are read, sorted and followed", () => {
  const lines = parseLyrics("\uFEFF[ar:Someone]\r\n[00:10.50]Second\r\n[00:01.00][00:20]Chorus\r\n[00:15.00]\r\n[00:12.00]<00:12.00>Word <00:12.50>times");
  assert.deepEqual(lines, [
    { time: 1, text: "Chorus" },
    { time: 10.5, text: "Second" },
    { time: 12, text: "Word times" },
    { time: 15, text: "" },
    { time: 20, text: "Chorus" },
  ]);
  assert.equal(currentLine(lines, 0.5), -1);
  assert.equal(currentLine(lines, 10.5), 1);
  assert.equal(currentLine(lines, 999), 4);
  assert.equal(parseLyrics("[offset:+500]\n[00:10.00]Early")[0].time, 9.5);
});

test("plain lyrics keep their empty lines, but not around the song", () => {
  const lines = parseLyrics("\nOne\n\n[Chorus: Someone]\nTwo\n\n");
  assert.deepEqual(lines.map((line) => line.text), ["One", "", "[Chorus: Someone]", "Two"]);
  assert.equal(currentLine(lines, 5), -1);
  assert.deepEqual(parseLyrics(" \n "), []);
});

test("video titles become song names", () => {
  assert.deepEqual(songName("Rick Astley - Never Gonna Give You Up (Official Video) [4K]", "RickAstleyVEVO"), { title: "Never Gonna Give You Up", artist: "Rick Astley" });
  assert.deepEqual(songName("Mark Ronson - Uptown Funk (Official Video) ft. Bruno Mars", "Mark Ronson"), { title: "Uptown Funk", artist: "Mark Ronson" });
  assert.deepEqual(songName("Someone - A Song", ""), { title: "A Song", artist: "Someone" });
  assert.deepEqual(songName("Self - Titled", "Other"), { title: "Self - Titled", artist: "Other" });
  assert.deepEqual(songName("Song (Part 2)", "A & B"), { title: "Song (Part 2)", artist: "A" });
});

test("only lyrics of the same song are used, and times only for the same version", () => {
  const answer = (change: Partial<FoundLyrics>): FoundLyrics => ({
    trackName: "Déjà Vu", artistName: "Beyoncé, Jay-Z", duration: 200, instrumental: false, plainLyrics: "plain", syncedLyrics: "[00:01.00]timed", ...change,
  });
  const pick = (found: FoundLyrics[], duration = 201, artist = "Beyonce") => pickLyrics(found, "Deja Vu", artist, duration)?.[0]?.text;
  assert.equal(pick([answer({ duration: 260, syncedLyrics: "[00:01.00]other version" }), answer({})]), "timed");
  assert.equal(pick([answer({})], 240), "plain");
  assert.equal(pick([answer({})], 0), "plain");
  assert.equal(pick([answer({ artistName: "Somebody Else" })]), undefined);
  assert.equal(pick([answer({ trackName: "Deja Vu Again" })]), undefined);
  assert.equal(pick([answer({})], 201, ""), "timed");
  assert.equal(pick([answer({})], 240, ""), undefined);
  assert.deepEqual(pickLyrics([answer({ instrumental: true, plainLyrics: null, syncedLyrics: null })], "Deja Vu", "Beyonce", 200), []);
  assert.equal(pickLyrics([], "Deja Vu", "Beyonce", 200), null);
});
