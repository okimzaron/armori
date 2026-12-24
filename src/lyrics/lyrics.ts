/** One line of a song. `time` is in seconds, or null when nobody timed it. */
export interface LyricLine {
  time: number | null;
  text: string;
}

const TIME = /\[(\d+):(\d+(?:[.:]\d+)?)\]/g; // [01:23.45]
const WORD_TIME = /<\d+:\d+(?:\.\d+)?>/g; // <01:23.45>, for karaoke
const INFO = /^\[(ar|ti|al|au|by|re|ve|la|tool|length|offset|#):.*\]$/i; // [ar:Someone]

/** Reads the words of a song, with or without times ("LRC" text). */
export function parseLyrics(text: string): LyricLine[] {
  const timed: { time: number; text: string }[] = [];
  const plain: LyricLine[] = [];
  const earlier = Number(/^\[offset:\s*([+-]?\d+)\s*\]/im.exec(text)?.[1] ?? 0) / 1000;
  for (const raw of text.replace(/^\uFEFF/, "").split(/\r\n|\r|\n/)) {
    const line = raw.trim();
    if (INFO.test(line)) continue;
    const words = line.replace(TIME, "").replace(WORD_TIME, "").trim();
    // A line that is sung twice can have two times in front of it.
    for (const [, minutes, seconds] of line.matchAll(TIME)) {
      const time = Number(minutes) * 60 + Number(seconds.replace(":", ".")) - earlier;
      timed.push({ time: Math.max(0, time), text: words });
    }
    plain.push({ time: null, text: words });
  }
  if (timed.length > 0) return timed.sort((a, b) => a.time - b.time);
  while (plain.at(-1)?.text === "") plain.pop();
  while (plain[0]?.text === "") plain.shift();
  return plain;
}

/** The number of the line that is being sung, or -1 before the first one. */
export function currentLine(lines: LyricLine[], seconds: number): number {
  return lines.findLastIndex((line) => line.time !== null && line.time <= seconds);
}
