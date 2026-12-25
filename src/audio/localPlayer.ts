import { buildOrder, computeCrossfadeWindow, fadeCurves, pickNextIndex, type RepeatMode } from "./blend.ts";
import { activeBlendSec, applySpeed, DEFAULT_FX, type FxState } from "./fx.ts";
import { AudioRack } from "./rack.ts";

/** One song from the library. Same fields as `LocalTrack` in library.rs, plus YouTube's. */
export interface LocalTrack {
  id: string;
  path: string;
  title: string;
  artist: string;
  album: string;
  durationMs: number;
  folder: string;
  modifiedMs: number;
  /** Only a YouTube song in a playlist has these. It has no file: the YouTube page plays it. */
  videoId?: string;
  artworkUrl?: string;
}

export interface LocalState {
  track: LocalTrack | null;
  playing: boolean;
  currentTime: number;
  duration: number;
}

/** One of the two record players. */
interface Deck {
  audio: HTMLAudioElement;
  gain: GainNode;
  index: number | null; // which queue position is on this deck
}

const RESTART_AFTER_SEC = 3; // "Previous" later than this restarts the song.
const QUICK_FADE_SEC = 0.02; // Stops clicks when a song is cut off.

/**
 * Plays local songs on two decks, so the next song can start while the last one
 * fades out. Both decks go through the same effects:
 *   deck A -> its volume --\
 *   deck B -> its volume ----> AudioRack -> speakers
 * When a YouTube song is up, both decks stay silent and `onYouTubeSong` is called.
 * `youTubeDone` then goes on with the queue.
 */
export class LocalPlayer {
  readonly rack: AudioRack;
  private readonly ctx: AudioContext;
  private readonly songUrl: (track: LocalTrack) => string;
  private active: Deck;
  private standby: Deck;
  private queue: LocalTrack[] = [];
  private order: number[] = [];
  private broken = new Set<number>();
  private repeat: RepeatMode = "off";
  private shuffle = false;
  private fx: FxState = DEFAULT_FX;
  private wantsToPlay = false;
  private blendTimer: ReturnType<typeof setTimeout> | undefined; // set while both decks sound
  private restTimer: ReturnType<typeof setTimeout> | undefined;

  onStateChange: (state: LocalState) => void = () => {};
  onError: (message: string) => void = () => {};
  onYouTubeSong: (track: LocalTrack) => void = () => {};

  constructor(ctx: AudioContext, songUrl: (track: LocalTrack) => string) {
    this.ctx = ctx;
    this.songUrl = songUrl;
    this.rack = new AudioRack(ctx);
    this.active = this.makeDeck();
    this.standby = this.makeDeck();
    // timeupdate is too slow and uneven to time a blend with.
    setInterval(() => this.checkBlend(), 100);
  }

  // ---- what the buttons do

  loadQueue(tracks: LocalTrack[], startIndex: number): void {
    this.finishBlend();
    this.loadDeck(this.active, null);
    this.loadDeck(this.standby, null);
    this.queue = tracks;
    this.broken.clear();
    this.order = buildOrder(tracks.length, startIndex, this.shuffle);
    if (tracks.length > 0) this.startSong(startIndex);
  }

  play(): void {
    if (this.active.index === null) return;
    const track = this.queue[this.active.index];
    if (track.videoId) {
      this.pause();
      this.onYouTubeSong(track);
      return;
    }
    this.wantsToPlay = true;
    clearTimeout(this.restTimer);
    void this.ctx.resume();
    if (this.active.audio.ended) this.active.audio.currentTime = 0;
    this.playDeck(this.active);
    this.report();
  }

  pause(): void {
    this.wantsToPlay = false;
    this.finishBlend();
    this.active.audio.pause();
    // Letting the audio engine sleep saves battery. The short wait lets the
    // end of the reverb ring out.
    clearTimeout(this.restTimer);
    this.restTimer = setTimeout(() => void this.ctx.suspend(), 1000 * this.fx.reverbDecaySec);
    this.report();
  }

  toggle(): void {
    if (this.wantsToPlay) this.pause();
    else this.play();
  }

  next(): void {
    // Repeat-one repeats by itself, but the button still moves on.
    const next = this.pickNext(this.repeat === "one" ? "all" : this.repeat);
    if (next === null) this.stop();
    else this.startSong(next);
  }

  prev(): void {
    const { audio, index } = this.active;
    if (index === null) return;
    const place = this.order.indexOf(index);
    const earlier = this.order.slice(0, place).filter((i) => !this.broken.has(i));
    if (audio.currentTime > RESTART_AFTER_SEC || earlier.length === 0) this.seek(0);
    else this.startSong(earlier[earlier.length - 1]);
  }

  seek(sec: number): void {
    const { audio } = this.active;
    if (!Number.isFinite(audio.duration)) return;
    this.finishBlend();
    audio.currentTime = Math.min(Math.max(0, sec), audio.duration);
    this.report();
  }

  setRepeat(repeat: RepeatMode): void {
    this.repeat = repeat;
    this.preloadNext();
  }

  setShuffle(shuffle: boolean): void {
    this.shuffle = shuffle;
    if (this.active.index !== null) this.order = buildOrder(this.queue.length, this.active.index, shuffle);
    this.preloadNext();
  }

  /** Puts a song right after the current one. */
  playNext(track: LocalTrack): void {
    if (this.active.index === null) {
      this.loadQueue([track], 0);
      return;
    }
    this.queue = [...this.queue, track];
    this.order.splice(this.order.indexOf(this.active.index) + 1, 0, this.queue.length - 1);
    this.preloadNext();
  }

  /** The songs that still follow, in playing order. */
  getUpNext(): LocalTrack[] {
    if (this.active.index === null) return [];
    return this.order.slice(this.order.indexOf(this.active.index) + 1).map((i) => this.queue[i]);
  }

  updateFx(fx: FxState): void {
    this.fx = fx;
    this.rack.applyFx(fx);
    for (const deck of [this.active, this.standby]) applySpeed(deck.audio, fx);
  }

  setVolume(volume: number): void {
    this.rack.setMasterVolume(volume);
  }

  getState(): LocalState {
    const { audio, index } = this.active;
    const track = index === null ? null : this.queue[index];
    return {
      track,
      playing: this.wantsToPlay,
      currentTime: audio.currentTime,
      duration: Number.isFinite(audio.duration) ? audio.duration : (track?.durationMs ?? 0) / 1000,
    };
  }

  // ---- the decks

  private makeDeck(): Deck {
    const audio = new Audio();
    audio.crossOrigin = "anonymous"; // Without this the browser mutes the effects chain.
    audio.preload = "auto";
    const gain = new GainNode(this.ctx, { gain: 0 });
    this.ctx.createMediaElementSource(audio).connect(gain).connect(this.rack.getInputNode());
    const deck: Deck = { audio, gain, index: null };
    audio.addEventListener("ended", () => {
      if (deck === this.active) this.songEnded();
    });
    audio.addEventListener("error", () => this.songFailed(deck));
    for (const event of ["timeupdate", "loadedmetadata", "seeked"]) {
      audio.addEventListener(event, () => {
        if (deck === this.active) this.report();
      });
    }
    return deck;
  }

  private loadDeck(deck: Deck, index: number | null): void {
    if (deck.index === index) return;
    deck.audio.pause();
    deck.index = index;
    if (index === null || this.queue[index].videoId) {
      deck.audio.removeAttribute("src");
      deck.audio.load(); // Lets go of the old song's memory.
      return;
    }
    deck.audio.src = this.songUrl(this.queue[index]);
    applySpeed(deck.audio, this.fx);
  }

  private playDeck(deck: Deck): void {
    // A file that cannot play also sends "error", which skips it.
    deck.audio.play().catch(() => {});
  }

  /** Cuts to a song, with no blend. */
  private startSong(index: number): void {
    this.finishBlend();
    if (this.standby.index === index) this.swapDecks();
    this.setGain(this.standby, 0);
    this.standby.audio.pause();
    this.loadDeck(this.active, index);
    if (this.active.audio.currentTime > 0) this.active.audio.currentTime = 0;
    this.setGain(this.active, 1);
    this.play();
    this.preloadNext();
  }

  private stop(): void {
    this.pause();
    if (Number.isFinite(this.active.audio.duration)) this.active.audio.currentTime = 0;
    this.report();
  }

  /** The YouTube page finished the queue's song, or could not play it. */
  youTubeDone(failed: boolean): void {
    if (this.active.index === null) return;
    if (!failed) return this.songEnded();
    this.broken.add(this.active.index);
    this.onError(`Skipped "${this.queue[this.active.index].title}": YouTube Music could not play it`);
    this.skipBroken();
  }

  private songEnded(): void {
    const next = this.pickNext(this.repeat);
    if (next === null) this.stop();
    else if (next === this.active.index) this.play();
    else this.startSong(next);
  }

  private songFailed(deck: Deck): void {
    if (deck.index === null || !deck.audio.getAttribute("src")) return;
    const failed = deck.index;
    this.broken.add(failed);
    this.onError(`Skipped "${this.queue[failed].title}": the file is damaged or missing`);
    if (deck === this.standby) {
      deck.index = null;
      this.preloadNext();
      return;
    }
    if (this.wantsToPlay) this.skipBroken();
  }

  private skipBroken(): void {
    const next = this.pickNext(this.repeat);
    if (next === null) {
      if (this.broken.size === this.queue.length) this.onError("None of these songs could be played");
      this.stop();
    } else {
      this.startSong(next);
    }
  }

  // ---- Blend

  private pickNext(repeat: RepeatMode): number | null {
    if (this.active.index === null) return null;
    return pickNextIndex(this.order, this.active.index, repeat, this.broken);
  }

  /** Gets the next song ready on the quiet deck, so it can start at once. */
  private preloadNext(): void {
    if (this.blendTimer !== undefined) return;
    const next = this.pickNext(this.repeat);
    this.loadDeck(this.standby, next === this.active.index ? null : next);
  }

  private checkBlend(): void {
    const { audio } = this.active;
    if (!this.wantsToPlay || this.blendTimer !== undefined || this.standby.index === null) return;
    if (audio.paused || this.standby.audio.readyState < HTMLMediaElement.HAVE_FUTURE_DATA) return;
    const wanted = activeBlendSec(this.fx);
    // Real seconds, not song seconds: slowed songs last longer.
    const window = Math.min(
      computeCrossfadeWindow(audio.duration / this.fx.speed, wanted),
      computeCrossfadeWindow(this.standby.audio.duration / this.fx.speed, wanted),
    );
    const remaining = (audio.duration - audio.currentTime) / this.fx.speed;
    if (window > 0 && remaining <= window) this.startBlend(Math.max(remaining, QUICK_FADE_SEC));
  }

  private startBlend(seconds: number): void {
    this.swapDecks();
    const { fadeIn, fadeOut } = fadeCurves();
    this.runCurve(this.active, fadeIn, seconds);
    this.runCurve(this.standby, fadeOut, seconds);
    this.playDeck(this.active);
    this.blendTimer = setTimeout(() => this.finishBlend(), seconds * 1000 + 50);
    this.report();
  }

  /** Ends a blend: only the active deck keeps sounding, the other gets the next song. */
  private finishBlend(): void {
    if (this.blendTimer === undefined) return;
    clearTimeout(this.blendTimer);
    this.blendTimer = undefined;
    this.setGain(this.active, 1);
    this.setGain(this.standby, 0);
    this.standby.audio.pause();
    this.preloadNext();
  }

  private swapDecks(): void {
    [this.active, this.standby] = [this.standby, this.active];
  }

  private setGain(deck: Deck, value: number): void {
    const { gain } = deck.gain;
    const now = gain.value;
    gain.cancelScheduledValues(this.ctx.currentTime);
    gain.setValueAtTime(now, this.ctx.currentTime); // Start from here, even halfway a blend.
    gain.setTargetAtTime(value, this.ctx.currentTime, QUICK_FADE_SEC / 3);
  }

  private runCurve(deck: Deck, curve: Float32Array<ArrayBuffer>, seconds: number): void {
    const { gain } = deck.gain;
    gain.cancelScheduledValues(this.ctx.currentTime);
    gain.setValueCurveAtTime(curve, this.ctx.currentTime, seconds);
  }

  private report(): void {
    this.onStateChange(this.getState());
  }
}
