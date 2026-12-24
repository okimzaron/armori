import { EQ_FREQUENCIES, type FxState } from "./fx.ts";
import { generateImpulseResponse } from "./impulse.ts";

const SMOOTH_SEC = 0.03; // Slider moves glide this long, so they do not click.
const dbToGain = (db: number) => 10 ** (db / 20);

/**
 * The effects chain:
 *   input (preamp) -> 10 EQ bands -> dry ------------+-> limiter -> volume -> speakers
 *                                \-> reverb -> wet --/
 */
export class AudioRack {
  readonly ctx: AudioContext;
  private readonly input: GainNode;
  private readonly bands: BiquadFilterNode[];
  private readonly dry: GainNode;
  private readonly wet: GainNode;
  private readonly reverb: ConvolverNode;
  private readonly master: GainNode;
  private reverbConnected = false;
  private roomDecaySec = 0;
  private roomTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(ctx: AudioContext) {
    this.ctx = ctx;
    this.input = new GainNode(ctx);
    this.bands = EQ_FREQUENCIES.map((frequency, i) => {
      const type = i === 0 ? "lowshelf" : i === EQ_FREQUENCIES.length - 1 ? "highshelf" : "peaking";
      return new BiquadFilterNode(ctx, { type, frequency, Q: 1.4, gain: 0 });
    });
    this.dry = new GainNode(ctx);
    this.wet = new GainNode(ctx, { gain: 0 });
    this.reverb = new ConvolverNode(ctx);
    // Catches peaks when boosts add up, so loud songs do not crackle.
    const limiter = new DynamicsCompressorNode(ctx, { threshold: -1, knee: 0, ratio: 20, attack: 0.002, release: 0.1 });
    this.master = new GainNode(ctx);

    let last: AudioNode = this.input;
    for (const band of this.bands) last = last.connect(band);
    last.connect(this.dry).connect(limiter);
    this.reverb.connect(this.wet).connect(limiter);
    limiter.connect(this.master).connect(ctx.destination);
  }

  getInputNode(): GainNode {
    return this.input;
  }

  /** Where to measure what the listener hears. */
  getOutputNode(): GainNode {
    return this.master;
  }

  setMasterVolume(volume: number): void {
    this.glide(this.master.gain, Math.min(1, Math.max(0, volume)));
  }

  applyFx(fx: FxState): void {
    this.glide(this.input.gain, dbToGain(fx.preampDb));
    this.bands.forEach((band, i) => this.glide(band.gain, fx.eqDb[i]));
    this.glide(this.dry.gain, Math.cos((fx.reverbMix * Math.PI) / 2));
    this.glide(this.wet.gain, Math.sin((fx.reverbMix * Math.PI) / 2));

    // Reverb is the only heavy effect. It is unplugged while it is not used.
    const wanted = fx.reverbMix > 0;
    const lastBand = this.bands[this.bands.length - 1];
    if (wanted && !this.reverbConnected) lastBand.connect(this.reverb);
    if (!wanted && this.reverbConnected) lastBand.disconnect(this.reverb);
    this.reverbConnected = wanted;

    if (wanted && fx.reverbDecaySec !== this.roomDecaySec) {
      const firstRoom = this.roomDecaySec === 0;
      this.roomDecaySec = fx.reverbDecaySec;
      clearTimeout(this.roomTimer);
      const build = () => {
        this.reverb.buffer = generateImpulseResponse(this.ctx, this.roomDecaySec);
      };
      // Building a room takes a moment, so wait until the slider stops moving.
      if (firstRoom) build();
      else this.roomTimer = setTimeout(build, 120);
    }
  }

  private glide(param: AudioParam, target: number): void {
    param.cancelScheduledValues(this.ctx.currentTime);
    param.setTargetAtTime(target, this.ctx.currentTime, SMOOTH_SEC);
  }
}
