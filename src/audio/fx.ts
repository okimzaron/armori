// The sound settings that both tabs share. Plain data and small checks only.

export const EQ_FREQUENCIES = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000] as const;

export interface FxState {
  preampDb: number; // -12 to 12
  eqDb: number[]; // one value per EQ_FREQUENCIES entry, -12 to 12
  speed: number; // 0.5 to 1.25
  linkPitch: boolean; // true: slower also means deeper
  reverbMix: number; // 0 (dry) to 1 (all reverb)
  reverbDecaySec: number; // 0.5 to 6
  blendSec: number; // 0 to 12
  blendEnabled: boolean;
  activePreset: string; // name of the EQ preset, "" after a manual change
}

export const DEFAULT_FX: FxState = {
  preampDb: 0,
  eqDb: EQ_FREQUENCIES.map(() => 0),
  speed: 1,
  linkPitch: true,
  reverbMix: 0,
  reverbDecaySec: 2,
  blendSec: 6,
  blendEnabled: false,
  activePreset: "Flat",
};

function clampNumber(value: unknown, low: number, high: number, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.min(high, Math.max(low, value));
}

/** Returns safe settings, whatever comes in (old, edited or damaged saves too). */
export function clampFxState(input: unknown): FxState {
  const raw = (typeof input === "object" && input !== null ? input : {}) as Partial<Record<keyof FxState, unknown>>;
  const bands = Array.isArray(raw.eqDb) ? raw.eqDb : [];
  return {
    preampDb: clampNumber(raw.preampDb, -12, 12, DEFAULT_FX.preampDb),
    eqDb: EQ_FREQUENCIES.map((_, i) => clampNumber(bands[i], -12, 12, 0)),
    speed: clampNumber(raw.speed, 0.5, 1.25, DEFAULT_FX.speed),
    linkPitch: typeof raw.linkPitch === "boolean" ? raw.linkPitch : DEFAULT_FX.linkPitch,
    reverbMix: clampNumber(raw.reverbMix, 0, 1, DEFAULT_FX.reverbMix),
    reverbDecaySec: clampNumber(raw.reverbDecaySec, 0.5, 6, DEFAULT_FX.reverbDecaySec),
    blendSec: clampNumber(raw.blendSec, 0, 12, DEFAULT_FX.blendSec),
    blendEnabled: typeof raw.blendEnabled === "boolean" ? raw.blendEnabled : DEFAULT_FX.blendEnabled,
    activePreset: typeof raw.activePreset === "string" ? raw.activePreset : DEFAULT_FX.activePreset,
  };
}

/** Speed works without Web Audio. The EQ, preamp, reverb and Blend's echo need it. */
export function needsWebAudio(fx: FxState): boolean {
  return fx.preampDb !== 0 || fx.reverbMix > 0 || activeBlendSec(fx) > 0 || fx.eqDb.some((db) => db !== 0);
}

/** The Blend length in use: 0 when Blend is off. */
export function activeBlendSec(fx: FxState): number {
  return fx.blendEnabled ? fx.blendSec : 0;
}

/** Slow + pitch on one audio or video element. */
export function applySpeed(media: HTMLMediaElement, fx: FxState): void {
  // The "default" rate is what the browser goes back to when a new song loads.
  if (media.defaultPlaybackRate !== fx.speed) media.defaultPlaybackRate = fx.speed;
  if (media.playbackRate !== fx.speed) media.playbackRate = fx.speed;
  if (media.preservesPitch === fx.linkPitch) media.preservesPitch = !fx.linkPitch;
}
