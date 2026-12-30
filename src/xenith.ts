/** What we tell Xenith, and what it asks for. The connection itself is in src-tauri/src/xenith.rs. */
import { readFiveBands } from "./audio/fiveBands.ts";
import type { FxState } from "./audio/fx.ts";

/** Same fields as `ArmoriState` in Xenith's bridge.rs. */
export interface XenithState {
  playing: boolean;
  source: "ytm" | "local" | "";
  title: string;
  artist: string;
  album: string;
  artworkUrl: string;
  position: number; // seconds into the song at the time `at`
  at: number; // milliseconds since 1970
  speed: number;
  duration: number;
  volume: number;
  playlists: string[];
  playlist: string; // the last one that played
  eq: { bands: number[]; on: boolean; blocked: boolean };
}

/** Same list as `Do` in xenith.rs, which has checked the values. */
export type XenithOrder = { id: number } & (
  | { action: "play" | "pause" | "toggle" | "next" | "prev" | "eqReset" }
  | { action: "seek" | "volume"; value: number }
  | { action: "eq"; value: { band: number; db: number } }
  | { action: "playPlaylist"; value: string }
);

const MOST_PLAYLISTS = 100;
const JUMP_SEC = 2;

/** Playlists go by name, and long names are cut. */
export const shortName = (name: string): string => [...name].slice(0, 100).join("");

export const shortNames = (names: string[]): string[] => names.slice(0, MOST_PLAYLISTS).map(shortName);

/** Xenith shows web pictures only. The cover of a song file stays here. */
export const webPicture = (url: string): string => (url.startsWith("https://") && url.length <= 2000 ? url : "");

export function describeEq(fx: FxState, blocked: boolean): XenithState["eq"] {
  const changed = fx.preampDb !== 0 || fx.eqDb.some((db) => db !== 0);
  return { bands: readFiveBands(fx.eqDb), on: changed && !blocked, blocked };
}

/**
 * The players report a few times every second. Xenith counts the seconds by itself, so it only hears about real changes:
 * another song, a pause, a slider, or a jump in the song.
 */
export class XenithReports {
  private last: XenithState | null = null;
  private readonly send: (state: XenithState) => void;

  constructor(send: (state: XenithState) => void) {
    this.send = send;
  }

  tell(state: XenithState): void {
    if (this.last && !isNews(this.last, state)) return;
    this.last = state;
    this.send(state);
  }
}

function isNews(old: XenithState, now: XenithState): boolean {
  const expected = old.position + (old.playing ? ((now.at - old.at) / 1000) * old.speed : 0);
  if (Math.abs(now.position - expected) > JUMP_SEC) return true;
  const rest = (state: XenithState) => JSON.stringify({ ...state, position: 0, at: 0 });
  return rest(old) !== rest(now);
}
