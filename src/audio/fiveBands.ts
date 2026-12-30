// The five EQ sliders in Xenith on top of our ten bands. Each one moves two neighbors:
//   60 Hz -> 31 + 62    250 -> 125 + 250    1k -> 500 + 1k    4k -> 2k + 4k    12k -> 8k + 16k

/** The height of the five sliders: halfway between the two bands. */
export function readFiveBands(eqDb: number[]): number[] {
  return [0, 2, 4, 6, 8].map((low) => (eqDb[low] + eqDb[low + 1]) / 2);
}

/** Moves one of the five sliders. The other eight bands stay as they are. */
export function setOfFiveBands(eqDb: number[], band: number, db: number): number[] {
  return eqDb.map((old, i) => (Math.floor(i / 2) === band ? db : old));
}
