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
  tools: ToolsPlace;
  press: ToolButton | ""; // one of our buttons in the page was just pressed
}

/** Where our buttons in YouTube's top bar are. "missing": the page has no room for them. */
export type ToolsPlace = "loading" | "shown" | "missing";
export type ToolButton = "local" | "eq" | "popOut";

/** The orders the page accepts. Same list as `transport_script` in ytm.rs. */
export type YtmAction = "play" | "pause" | "toggle" | "next" | "prev" | "seek" | "volume" | "fx" | "tools";
