import { clampFxState, DEFAULT_FX, EQ_FREQUENCIES, type FxState } from "./audio/fx.ts";
import type { RepeatMode } from "./audio/blend.ts";
import type { EqPreset } from "./audio/presets.ts";
import type { Source } from "./audio/ytmController.ts";
import type { SortKey } from "./ui/trackList.ts";

/** What is open in the small player next to the song. */
export type CompactPanel = "none" | "eq" | "lyrics" | "save";

/** What the app remembers between starts. Folders and playlists are in library.json. */
export interface Settings {
  fx: FxState;
  myPresets: Record<string, EqPreset>;
  volume: number;
  tab: Source;
  fxOpen: boolean;
  compactOnTop: boolean;
  compactPanel: CompactPanel;
  compactFullScreen: boolean;
  repeat: RepeatMode;
  shuffle: boolean;
  sort: SortKey;
  /** Play goes on here after a restart. "" when no playlist played yet. */
  lastPlaylist: { name: string; trackId: string };
}

const KEY = "settings";

function oneOf<T>(value: unknown, choices: readonly T[], fallback: T): T {
  return choices.includes(value as T) ? (value as T) : fallback;
}

/** Turns saved text into safe settings. Damaged or old saves become defaults. */
export function parseSettings(saved: string | null): Settings {
  let raw: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(saved ?? "{}");
    if (typeof parsed === "object" && parsed !== null) raw = parsed as Record<string, unknown>;
  } catch {
    // Not readable: start fresh.
  }
  const myPresets: Record<string, EqPreset> = {};
  if (typeof raw.myPresets === "object" && raw.myPresets !== null) {
    for (const [name, preset] of Object.entries(raw.myPresets)) {
      const { preampDb, eqDb } = clampFxState(preset);
      if (eqDb.length === EQ_FREQUENCIES.length) myPresets[name] = { preampDb, eqDb };
    }
  }
  const last = (typeof raw.lastPlaylist === "object" && raw.lastPlaylist !== null ? raw.lastPlaylist : {}) as Record<string, unknown>;
  const text = (value: unknown) => (typeof value === "string" ? value : "");
  return {
    fx: clampFxState(raw.fx ?? DEFAULT_FX),
    myPresets,
    volume: typeof raw.volume === "number" && raw.volume >= 0 && raw.volume <= 1 ? raw.volume : 0.8,
    tab: oneOf(raw.tab, ["ytm", "local"], "ytm"),
    fxOpen: raw.fxOpen === true,
    compactOnTop: raw.compactOnTop !== false,
    compactPanel: oneOf(raw.compactPanel, ["none", "eq", "lyrics", "save"], "none"),
    compactFullScreen: raw.compactFullScreen === true,
    repeat: oneOf(raw.repeat, ["off", "all", "one"], "off"),
    shuffle: raw.shuffle === true,
    sort: oneOf(raw.sort, ["title", "artist", "album", "newest"], "title"),
    lastPlaylist: { name: text(last.name), trackId: text(last.trackId) },
  };
}

export const loadSettings = (): Settings => parseSettings(localStorage.getItem(KEY));

export const saveSettings = (settings: Settings): void => localStorage.setItem(KEY, JSON.stringify(settings));
