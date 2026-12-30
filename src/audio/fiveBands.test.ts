import { test } from "node:test";
import assert from "node:assert/strict";
import { readFiveBands, setOfFiveBands } from "./fiveBands.ts";

test("each of the five sliders moves its two bands, and reads back the same", () => {
  let eqDb = [6, 5, 4, 2, 0, 0, 0, 0, 0, 0];
  assert.deepEqual(readFiveBands(eqDb), [5.5, 3, 0, 0, 0]);
  eqDb = setOfFiveBands(eqDb, 0, -4);
  eqDb = setOfFiveBands(eqDb, 4, 7.5);
  assert.deepEqual(eqDb, [-4, -4, 4, 2, 0, 0, 0, 0, 7.5, 7.5]);
  assert.deepEqual(readFiveBands(eqDb), [-4, 3, 0, 0, 7.5]);
});
