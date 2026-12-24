/** What the YouTube Music page reports. Same fields as `YtmState` in ytm.rs. */
export interface YtmState {
  ready: boolean; // the page (re)loaded and needs the current settings
  started: boolean; // playback just began, so the other tab must pause
  playing: boolean;
  title: string;
  artist: string;
  artworkUrl: string;
  currentTime: number;
  duration: number;
  fxMode: "direct" | "webaudio" | "blocked"; // "blocked": EQ and reverb would be silent
}

/** The orders the page accepts. Same list as `transport_script` in ytm.rs. */
export type YtmAction = "play" | "pause" | "toggle" | "next" | "prev" | "seek" | "volume" | "fx";
