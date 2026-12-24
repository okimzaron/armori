// The maths behind Blend and the play order. No sound in here, so it is easy to test.

export type RepeatMode = "off" | "all" | "one";

/** How many seconds two songs may overlap: never more than 40% of the song. */
export function computeCrossfadeWindow(durationSec: number, requestedBlendSec: number): number {
  if (!Number.isFinite(durationSec) || !Number.isFinite(requestedBlendSec)) return 0;
  return Math.max(0, Math.min(requestedBlendSec, durationSec * 0.4));
}

/** Volume steps for a blend that stays equally loud from start to end. */
export function fadeCurves(steps = 65): { fadeIn: Float32Array<ArrayBuffer>; fadeOut: Float32Array<ArrayBuffer> } {
  const fadeIn = new Float32Array(steps);
  const fadeOut = new Float32Array(steps);
  for (let i = 0; i < steps; i++) {
    const angle = (i / (steps - 1)) * (Math.PI / 2);
    fadeIn[i] = Math.sin(angle);
    fadeOut[i] = Math.cos(angle);
  }
  return { fadeIn, fadeOut };
}

/** The order songs play in, as positions in the queue. */
export function buildOrder(length: number, start: number, shuffle: boolean, random = Math.random): number[] {
  const order = Array.from({ length }, (_, i) => i);
  if (!shuffle) return order;
  for (let i = length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  // The song you picked goes first.
  return [start, ...order.filter((i) => i !== start)];
}

/** Which queue position plays after `current`, or null when the music should stop. */
export function pickNextIndex(
  order: number[],
  current: number,
  repeat: RepeatMode,
  broken: ReadonlySet<number> = new Set(),
): number | null {
  if (repeat === "one" && order.includes(current) && !broken.has(current)) return current;
  const place = order.indexOf(current);
  for (let step = 1; step <= order.length; step++) {
    const next = place + step;
    if (next >= order.length && repeat === "off") return null;
    const candidate = order[next % order.length];
    if (!broken.has(candidate)) return candidate;
  }
  return null;
}

const MAX_FADE_IN_SEC = 1.5;

/**
 * YouTube Music plays one stream at a time, so two songs cannot overlap there.
 * Blend works like a DJ's echo-out instead: the song plays to its real end at
 * full volume, its last seconds are also sent into an echo, and that echo
 * rings on while the next song fades in under it.
 * Returns, from 0 to 1 for this moment in the song: how loud the song is, and
 * how much of it goes into the echo.
 */
export function echoOutLevels(
  currentTime: number,
  duration: number,
  speed: number,
  blendSec: number,
): { song: number; echo: number } {
  const window = computeCrossfadeWindow(duration / speed, blendSec);
  if (window <= 0) return { song: 1, echo: 0 };
  const share = (seconds: number, of: number) => Math.min(1, Math.max(0, seconds / of));
  const sinceStart = currentTime / speed;
  const untilEnd = (duration - currentTime) / speed;
  return {
    song: Math.sin((share(sinceStart, Math.min(window, MAX_FADE_IN_SEC)) * Math.PI) / 2),
    echo: 1 - share(untilEnd, window),
  };
}
