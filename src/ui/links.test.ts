import assert from "node:assert/strict";
import { test } from "node:test";
import { findLinks } from "./links.ts";

test("takes every link out of pasted text, once", () => {
  const text = "look https://youtu.be/abc\nhttps://x.com/a/status/1  https://youtu.be/abc bye";
  assert.deepEqual(findLinks(text), ["https://youtu.be/abc", "https://x.com/a/status/1"]);
});

test("adds https to a link that was copied without it", () => {
  assert.deepEqual(findLinks("www.youtube.com/watch?v=a soundcloud.com/a/b"), ["https://www.youtube.com/watch?v=a", "https://soundcloud.com/a/b"]);
});

test("finds nothing in plain words or file paths", () => {
  assert.deepEqual(findLinks("hello there. song.mp3 file:///C:/a.txt C:/a.b/c --exec https://"), []);
});