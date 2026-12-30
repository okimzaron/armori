import type { ToolButton, YtmAction, YtmState } from "../ytm/messages.ts";
import type { FxState } from "./fx.ts";

export type Source = "ytm" | "local";

const NOTHING: YtmState = {
  ready: false,
  started: false,
  playing: false,
  finished: false,
  videoId: "",
  title: "",
  artist: "",
  artworkUrl: "",
  currentTime: 0,
  duration: 0,
  fxMode: "direct",
  tools: "loading",
  press: "",
};

const GIVE_UP_MS = 15000;

/** The bottom bar's remote control for the YouTube Music page. */
export class YtmController {
  state: YtmState = NOTHING;
  onStateChange: () => void = () => {};
  onStarted: () => void = () => {};
  onPress: (button: ToolButton) => void = () => {};
  onSongDone: (failed: boolean) => void = () => {};
  /** The song our own queue asked for. "" when the page plays its own music. */
  queueSong = "";
  private loading = false; // that song is on its way
  private giveUpTimer: ReturnType<typeof setTimeout> | undefined;
  private readonly send: (action: YtmAction, value: unknown) => void;
  private fx: FxState | null = null;
  private volume = 1;
  private eqOpen = false;

  constructor(send: (action: YtmAction, value: unknown) => void) {
    this.send = send;
  }

  /** Call this with every report from the page. */
  receive(state: YtmState): void {
    this.state = this.loading ? this.whileLoading(state) : state;
    // Another song in the page: the user picked something there, so our queue is over.
    if (this.queueSong && !this.loading && state.videoId && state.videoId !== this.queueSong) this.releaseSong();
    if (state.ready) {
      // A page that just loaded knows nothing about the user's settings yet.
      this.send("volume", this.volume);
      if (this.fx) this.send("fx", this.fx);
      this.showEq(this.eqOpen);
      if (this.queueSong) this.send("song", this.queueSong);
      if (this.loading) this.waitForSong(); // right after the start of the app, the page itself takes a while
    }
    if (state.started) this.onStarted();
    this.onStateChange();
    if (state.press) this.onPress(state.press);
    if (state.finished && this.queueSong && !this.loading) this.onSongDone(false);
  }

  /** Plays one song for our own queue. The page stops when it ends, and `onSongDone` is called. */
  playSong(videoId: string, song: { title: string; artist: string; artworkUrl: string }): void {
    this.queueSong = videoId;
    this.loading = true;
    this.state = { ...this.state, ...song, playing: true, videoId: "", currentTime: 0, duration: 0 };
    this.waitForSong();
    this.send("song", videoId);
    this.onStateChange();
  }

  /** From now on the page goes on by itself again. */
  releaseSong(): void {
    if (!this.queueSong) return;
    this.queueSong = "";
    this.loading = false;
    clearTimeout(this.giveUpTimer);
    this.send("song", null);
  }

  private waitForSong(): void {
    clearTimeout(this.giveUpTimer);
    this.giveUpTimer = setTimeout(() => {
      this.releaseSong();
      this.send("pause", null); // It must not start after all, over the next song.
      this.state = { ...this.state, playing: false };
      this.onSongDone(true);
      this.onStateChange();
    }, GIVE_UP_MS);
  }

  /** Until the new song is there, the page still talks about the last one, or about an ad. */
  private whileLoading(state: YtmState): YtmState {
    if (state.videoId === this.queueSong && state.duration > 0) {
      this.loading = false;
      clearTimeout(this.giveUpTimer);
      return state;
    }
    const isAd = state.videoId === "" && state.duration > 0;
    if (isAd && state.playing) this.waitForSong();
    const { title, artist, artworkUrl } = this.state;
    const playing = isAd ? state.playing : this.state.playing;
    return { ...state, title, artist, artworkUrl, playing, videoId: "", currentTime: 0, duration: 0 };
  }

  command(action: "play" | "pause" | "toggle" | "next" | "prev"): void {
    if (this.loading && action !== "next" && action !== "prev") {
      const play = action === "play" || (action === "toggle" && !this.state.playing);
      if (play) return this.playSong(this.queueSong, this.state);
      clearTimeout(this.giveUpTimer);
      this.state = { ...this.state, playing: false };
      this.onStateChange();
      action = "pause";
    }
    this.send(action, null);
  }

  seek(sec: number): void {
    this.send("seek", sec);
  }

  setVolume(volume: number): void {
    this.volume = volume;
    this.send("volume", volume);
  }

  updateFx(fx: FxState): void {
    this.fx = fx;
    this.send("fx", fx);
  }

  /** Lights up the EQ button in the page. */
  showEq(open: boolean): void {
    this.eqOpen = open;
    this.send("tools", { eq: open });
  }
}

/** Keeps the two tabs from playing over each other: the last one started wins. */
export class Handoff {
  active: Source | null = null;
  private readonly pause: Record<Source, () => void>;

  constructor(pause: Record<Source, () => void>) {
    this.pause = pause;
  }

  started(source: Source): void {
    this.pause[source === "ytm" ? "local" : "ytm"]();
    this.active = source;
  }
}
