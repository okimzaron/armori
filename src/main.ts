import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { RepeatMode } from "./audio/blend.ts";
import { clampFxState, type FxState } from "./audio/fx.ts";
import { matchRoomPreset, ROOM_PRESETS } from "./audio/presets.ts";
import { LocalPlayer, type LocalTrack } from "./audio/localPlayer.ts";
import { Handoff, YtmController, type Source } from "./audio/ytmController.ts";
import { loadSettings, saveSettings } from "./settings.ts";
import { byId, setIcon } from "./ui/dom.ts";
import { FxPanel } from "./ui/fxPanel.ts";
import { LocalView, type LibraryState } from "./ui/localView.ts";
import { PlayerBar, type BarSong } from "./ui/playerBar.ts";
import type { YtmState } from "./ytm/messages.ts";

const settings = loadSettings();
let compact = false;

/** Runs a command in the Rust part. A failure becomes a short notice. */
async function call<T>(command: string, args?: Record<string, unknown>): Promise<T | undefined> {
  try {
    return await invoke<T>(command, args);
  } catch (error) {
    console.error(command, error);
    bar.showNotice(String(error));
    return undefined;
  }
}

// ---- The two players

const local = new LocalPlayer(
  new AudioContext({ latencyHint: "playback" }),
  (track) => `http://localaudio.localhost/${track.id}`,
);
const ytm = new YtmController((action, value) => void call("ytm_transport", { action, value }));
const handoff = new Handoff({ local: () => local.pause(), ytm: () => ytm.command("pause") });

local.onStateChange = (state) => {
  if (state.playing && !localWasPlaying) handoff.started("local");
  localWasPlaying = state.playing;
  if ((state.track?.id ?? "") !== artwork.id) void loadArtwork(state.track);
  view.setPlaying(state.track?.id ?? "");
  showSong();
};
let localWasPlaying = false;
local.onError = (message) => bar.showNotice(message);

ytm.onStarted = () => handoff.started("ytm");
ytm.onStateChange = () => {
  // Before anything has played, a song waiting in YouTube Music may use the bar.
  if (handoff.active === null && ytm.state.title) handoff.active = "ytm";
  showFx();
  showSong();
};

let artwork = { id: "", url: "" };
async function loadArtwork(track: LocalTrack | null): Promise<void> {
  const id = track?.id ?? "";
  artwork = { id, url: "" };
  const url = track && (await call<string | null>("get_track_artwork", { id }));
  if (artwork.id !== id) return; // Another song started in the meantime.
  artwork.url = url ?? "";
  showSong();
}

/** Buttons, media keys and the tray all come through here. */
function command(action: "play" | "pause" | "toggle" | "next" | "prev"): void {
  if ((handoff.active ?? settings.tab) === "local") local[action]();
  else ytm.command(action);
}

function seek(seconds: number): void {
  if (handoff.active === "local") local.seek(seconds);
  else ytm.seek(seconds);
}

// ---- The bottom bar, and what Windows shows

function currentSong(): BarSong {
  if (handoff.active === "local") {
    const { track, playing, currentTime, duration } = local.getState();
    return { source: "local", playing, title: track?.title ?? "", artist: track?.artist ?? "", artwork: artwork.url, currentTime, duration };
  }
  const { playing, title, artist, artworkUrl, currentTime, duration } = ytm.state;
  return { source: handoff.active, playing, title, artist, artwork: artworkUrl, currentTime, duration };
}

function showSong(): void {
  const song = currentSong();
  bar.showSong(song);
  document.body.dataset.source = song.source ?? settings.tab;
  tellWindows(song);
}

let toldWindows = "";
function tellWindows(song: BarSong): void {
  if (song.source === null) return;
  const track = song.source === "local" ? local.getState().track : null;
  const info = {
    playing: song.playing,
    title: song.title,
    artist: song.artist,
    album: track?.album ?? "",
    artworkUrl: track ? "" : song.artwork,
    trackId: track?.id ?? "",
    position: Math.floor(song.currentTime),
    duration: song.duration,
  };
  const text = JSON.stringify(info);
  if (text === toldWindows) return;
  toldWindows = text;
  void invoke("now_playing", { song: info }).catch(console.error);
}

// ---- Effects

function changeFx(change: Partial<FxState>): void {
  settings.fx = clampFxState({ ...settings.fx, ...change });
  local.updateFx(settings.fx);
  ytm.updateFx(settings.fx);
  showFx();
  saveSettings(settings);
}

/** One tap turns Slowed + Reverb on, and one more turns it off. */
function toggleSlowed(): void {
  const on = matchRoomPreset(settings.fx) === "Slowed + Reverb";
  changeFx(ROOM_PRESETS[on ? "Off" : "Slowed + Reverb"]);
}

function showFx(): void {
  const limited = ytm.state.fxMode === "blocked";
  fxPanel.show(settings.fx);
  fxPanel.showYtmLimit(limited);
  bar.showFx(settings.fx, limited && handoff.active !== "local");
  byId("slow-button").setAttribute("aria-pressed", String(matchRoomPreset(settings.fx) === "Slowed + Reverb"));
}

// ---- Screen parts

const bar = new PlayerBar(byId("bar"), {
  onCommand: command,
  onSeek: seek,
  onVolume: (volume) => {
    settings.volume = volume;
    local.setVolume(volume);
    ytm.setVolume(volume);
    saveSettings(settings);
  },
  onShuffle: () => {
    settings.shuffle = !settings.shuffle;
    applyModes();
  },
  onRepeat: () => {
    const after: Record<RepeatMode, RepeatMode> = { off: "all", all: "one", one: "off" };
    settings.repeat = after[settings.repeat];
    applyModes();
  },
  onFx: changeFx,
  onOpenFx: () => setFxOpen(!settings.fxOpen),
  onSlowed: toggleSlowed,
  onPopIn: () => void setCompact(false),
  onPin: () => {
    settings.compactOnTop = !settings.compactOnTop;
    applyModes();
    void setCompact(true);
  },
});

const fxPanel = new FxPanel(byId("fx-panel"), {
  myPresets: settings.myPresets,
  onChange: changeFx,
  onPresetsChange: () => saveSettings(settings),
});

const view = new LocalView({
  sort: settings.sort,
  onSort: (sort) => {
    settings.sort = sort;
    saveSettings(settings);
  },
  onPlay: (tracks, index) => {
    local.loadQueue(tracks, index);
    view.queueChanged();
  },
  onPlayNext: (track) => {
    local.playNext(track);
    view.queueChanged();
  },
  getUpNext: () => local.getUpNext(),
  onPickFolders: async () => {
    const picked = (await call<string[]>("pick_music_folders")) ?? [];
    if (picked.length > 0) await scan([...new Set([...folders, ...picked])]);
  },
  onFolders: (wanted) => void scan(wanted),
  onPlaylists: (playlists) => void call("save_playlists", { playlists }),
});

let folders: string[] = [];
async function scan(wanted: string[]): Promise<void> {
  view.setBusy(true);
  const tracks = await call<LocalTrack[]>("scan_music_folders", { folders: wanted });
  view.setBusy(false);
  if (!tracks) return;
  folders = wanted;
  view.setTracks(folders, tracks);
}

function applyModes(): void {
  local.setShuffle(settings.shuffle);
  local.setRepeat(settings.repeat);
  bar.showModes(settings.shuffle, settings.repeat, settings.compactOnTop);
  view.queueChanged();
  saveSettings(settings);
}

// ---- Window layout

function showTab(tab: Source): void {
  settings.tab = tab;
  for (const name of ["ytm", "local"] as const) {
    byId(`${name}-view`).hidden = name !== tab;
    byId(`tab-${name}`).setAttribute("aria-selected", String(name === tab));
  }
  placeYtm();
  showSong();
  saveSettings(settings);
}

function setFxOpen(open: boolean): void {
  settings.fxOpen = open;
  byId("fx-panel").hidden = !open;
  byId("fx-button").setAttribute("aria-expanded", String(open));
  saveSettings(settings);
}

/** Lays the YouTube Music page over its empty box, or hides it. It plays on either way. */
function placeYtm(): void {
  const { x, y, width, height } = byId("ytm-view").getBoundingClientRect();
  const visible = !compact && settings.tab === "ytm" && width > 0 && height > 0;
  void call("set_ytm_area", { area: visible ? { x, y, width, height } : null });
}

async function setCompact(on: boolean): Promise<void> {
  compact = on;
  document.body.classList.toggle("compact", on);
  if (on) placeYtm(); // Hide it first, so it never covers the small window.
  await call("set_compact", { compact: on, onTop: settings.compactOnTop });
  if (!on) placeYtm();
}

byId("tab-ytm").onclick = () => showTab("ytm");
byId("tab-local").onclick = () => showTab("local");
byId("fx-button").onclick = () => setFxOpen(!settings.fxOpen);
byId("slow-button").onclick = toggleSlowed;
setIcon(byId("pop-out"), "popOut");
byId("pop-out").onclick = () => void setCompact(true);
new ResizeObserver(placeYtm).observe(byId("ytm-view"));

addEventListener("keydown", (event) => {
  const typing = event.target instanceof Element && event.target.closest("input, select, button");
  if (event.code !== "Space" || typing) return;
  event.preventDefault();
  command("toggle");
});

// ---- Start

local.setVolume(settings.volume);
bar.showVolume(settings.volume);
applyModes();
setFxOpen(settings.fxOpen);
showTab(settings.tab);

await listen<YtmState>("ytm-state", (event) => ytm.receive(event.payload));
await listen<{ action: string; value: number | null }>("media-key", ({ payload: { action, value } }) => {
  if (action === "seek") seek(value ?? 0);
  else command(action as Parameters<typeof command>[0]);
});
// Covers the case that the YouTube page was ready before we listened.
ytm.setVolume(settings.volume);
changeFx({});

const library = await call<LibraryState>("load_library_state");
if (library) {
  folders = library.folders;
  view.setLibrary(library);
  if (folders.length > 0) void scan(folders); // Finds new songs. Unchanged ones are not read again.
}
