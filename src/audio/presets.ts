import type { FxState } from "./fx.ts";

export type EqPreset = Pick<FxState, "preampDb" | "eqDb">;
export type RoomPreset = Pick<FxState, "speed" | "linkPitch" | "reverbMix" | "reverbDecaySec">;

// EQ presets touch only the EQ, and room presets touch only speed and reverb,
// so "Bass Boost" and "Slowed + Reverb" can be on together.
// The preamp goes down when bands go up, to leave room for the boost.

//                                 31  62 125 250 500  1k  2k  4k  8k 16k
export const EQ_PRESETS: Record<string, EqPreset> = {
  Flat: { preampDb: 0, eqDb: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  "Bass Boost": { preampDb: -5, eqDb: [6, 5, 4, 2, 0, 0, 0, 0, 0, 0] },
  Vocal: { preampDb: -4, eqDb: [-3, -2, -1, 0, 2, 4, 4, 2, 1, 0] },
  "Late Night": { preampDb: -2, eqDb: [-4, -3, -1, 1, 2, 2, 1, 0, -2, -3] },
};

export const ROOM_PRESETS: Record<string, RoomPreset> = {
  Off: { speed: 1, linkPitch: true, reverbMix: 0, reverbDecaySec: 2 },
  "Slowed + Reverb": { speed: 0.82, linkPitch: true, reverbMix: 0.32, reverbDecaySec: 3 },
  "Warm Room": { speed: 1, linkPitch: true, reverbMix: 0.2, reverbDecaySec: 1.2 },
  "Midnight Hall": { speed: 0.9, linkPitch: true, reverbMix: 0.45, reverbDecaySec: 5 },
};

/** Name of the room preset that matches the sliders right now, or null. */
export function matchRoomPreset(fx: FxState): string | null {
  for (const [name, preset] of Object.entries(ROOM_PRESETS)) {
    const same =
      preset.speed === fx.speed &&
      preset.reverbMix === fx.reverbMix &&
      (preset.speed === 1 || preset.linkPitch === fx.linkPitch) &&
      (preset.reverbMix === 0 || preset.reverbDecaySec === fx.reverbDecaySec);
    if (same) return name;
  }
  return null;
}
