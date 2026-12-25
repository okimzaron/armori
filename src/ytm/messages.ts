/** What the YouTube Music page reports. Same fields as `YtmState` in ytm.rs. */
export interface YtmState {
  ready: boolean; // the page (re)loaded and needs the current settings
  started: boolean; // playback just began, so the other tab must pause
  playing: boolean;
  finished: boolean; // the song from the "song" order just ended, and the page stopped there
  videoId: string; // which song this is, "" while an ad plays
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
export type YtmAction = "play" | "pause" | "toggle" | "next" | "prev" | "seek" | "song" | "volume" | "fx" | "tools";

/** YouTube's name for a song. It goes into a web address, so nothing else may pass. */
export const isVideoId = (value: unknown): value is string => typeof value === "string" && /^[\w-]{11}$/.test(value);
