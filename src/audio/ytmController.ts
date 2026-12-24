import type { ToolButton, YtmAction, YtmState } from "../ytm/messages.ts";
import type { FxState } from "./fx.ts";

export type Source = "ytm" | "local";

const NOTHING: YtmState = {
  ready: false,
  started: false,
  playing: false,
  title: "",
  artist: "",
  artworkUrl: "",
  currentTime: 0,
  duration: 0,
  fxMode: "direct",
  tools: "loading",
  press: "",
};

/** The bottom bar's remote control for the YouTube Music page. */
export class YtmController {
  state: YtmState = NOTHING;
  onStateChange: () => void = () => {};
  onStarted: () => void = () => {};
  onPress: (button: ToolButton) => void = () => {};
  private readonly send: (action: YtmAction, value: unknown) => void;
  private fx: FxState | null = null;
  private volume = 1;
  private eqOpen = false;

  constructor(send: (action: YtmAction, value: unknown) => void) {
    this.send = send;
  }

  /** Call this with every report from the page. */
  receive(state: YtmState): void {
    this.state = state;
    if (state.ready) {
      // A page that just loaded knows nothing about the user's settings yet.
      this.send("volume", this.volume);
      if (this.fx) this.send("fx", this.fx);
      this.showEq(this.eqOpen);
    }
    if (state.started) this.onStarted();
    this.onStateChange();
    if (state.press) this.onPress(state.press);
  }

  command(action: "play" | "pause" | "toggle" | "next" | "prev"): void {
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
