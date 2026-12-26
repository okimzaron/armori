import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { RepeatMode } from "./audio/blend.ts";
import { clampFxState, type FxState } from "./audio/fx.ts";
import { LocalPlayer, type LocalTrack } from "./audio/localPlayer.ts";
import { Handoff, YtmController, type Source } from "./audio/ytmController.ts";
import { loadSettings, saveSettings, type CompactPanel } from "./settings.ts";
import { byId, setIcon } from "./ui/dom.ts";
import { FxPanel } from "./ui/fxPanel.ts";
import { LyricsPanel } from "./ui/lyricsPanel.ts";
import { LocalView, type LibraryState, type YtmSong } from "./ui/localView.ts";
import { PlayerBar, type BarSong } from "./ui/playerBar.ts";
import { SavePanel, type DownloadStep } from "./ui/savePanel.ts";
import type { ToolsPlace, YtmState } from "./ytm/messages.ts";

const settings = loadSettings();
let compact = false; // the small player is on
let fullScreen = false; // and it fills a whole screen
let saveOpen = false; // the "Save as MP3" drawer of the full window
let ytmHidden = true; // the YouTube Music page is out of sight

const TOOLS_WAIT_MS = 5000;
let toolsPlace: ToolsPlace | null = null; // what the page last said about our buttons in it
let toolsInPage = true;
let toolsTimer: ReturnType<typeof setTimeout> | undefined;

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
  if (state.playing && !localWasPlaying) {
    ytm.releaseSong();
    handoff.started("local");
  }
  localWasPlaying = state.playing;
  if ((state.track?.id ?? "") !== artwork.id) void loadArtwork(state.track);
  view.setPlaying(state.track?.id ?? "");
  showSong();
};
let localWasPlaying = false;
local.onError = (message) => bar.showNotice(message);

// A playlist can hold both kinds of songs. The local player keeps the queue, and
// the YouTube page plays one song of it at a time.
local.onYouTubeSong = (track) => {
  handoff.active = "ytm";
  ytm.playSong(track.videoId!, { title: track.title, artist: track.artist, artworkUrl: track.artworkUrl ?? "" });
};
ytm.onSongDone = (failed) => local.youTubeDone(failed);

ytm.onStarted = () => handoff.started("ytm");
ytm.onStateChange = () => {
  // Before anything has played, a song waiting in YouTube Music may use the bar.
  if (handoff.active === null && ytm.state.title) handoff.active = "ytm";
  showFx();
  showSong();
  wakeYtm();
  followTools(ytm.state.tools);
};
ytm.onPress = (button) => {
  if (button === "local") showTab("local");
  else if (button === "eq") setFxOpen(!settings.fxOpen);
  else void setCompact(true);
};

let artwork = { id: "", url: "" };
async function loadArtwork(track: LocalTrack | null): Promise<void> {
  const id = track?.id ?? "";
  artwork = { id, url: "" };
  const url = track && (track.videoId ? "" : await call<string | null>("get_track_artwork", { id }));
  if (artwork.id !== id) return; // Another song started in the meantime.
  artwork.url = url ?? "";
  showSong();
}

/** Buttons, media keys and the tray all come through here. */
function command(action: "play" | "pause" | "toggle" | "next" | "prev"): void {
  const skipInQueue = ytm.queueSong !== "" && (action === "next" || action === "prev");
  if (skipInQueue && action === "prev" && ytm.state.currentTime > 3) ytm.seek(0);
  else if (skipInQueue) {
    if (action === "next") ytm.command("pause"); // this may have been the last song
    local[action]();
  } else if ((handoff.active ?? settings.tab) === "local") local[action]();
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
  showLyrics(song);
  bar.allowAdding(playingNow() !== null);
  // Shuffle and repeat are for our own queue. YouTube Music has its own buttons for them.
  document.body.dataset.source = ytm.queueSong ? "local" : (song.source ?? settings.tab);
  tellWindows(song);
}

/** The current song as something a playlist can keep. */
function playingNow(): LocalTrack | YtmSong | null {
  if (handoff.active === "local") return local.getState().track;
  const { videoId, title, artist, artworkUrl, duration } = ytm.state;
  return videoId && title && duration > 0 ? { videoId, title, artist, artworkUrl, durationMs: Math.round(duration * 1000) } : null;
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

function showFx(): void {
  const limited = ytm.state.fxMode === "blocked";
  fxPanel.show(settings.fx);
  fxPanel.showYtmLimit(limited);
  bar.showFx(settings.fx, limited && handoff.active !== "local");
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
  onOpenSave: () => setSaveOpen(!saveOpen),
  onAddTo: (playlist) => {
    const song = playingNow();
    if (song) bar.showNotice(view.addPlaying(playlist, song));
  },
  onPanel: setCompactPanel,
  onFullScreen: toggleFullScreen,
  onUpdate: () => call("install_update"),
  onPopIn: () => void setCompact(false),
  onPin: () => {
    settings.compactOnTop = !settings.compactOnTop;
    applyModes();
    void setCompact(true);
  },
});

const lyricsPanel = new LyricsPanel(byId("lyrics-panel"), {
  getFromFile: (trackId) => call<string | null>("get_track_lyrics", { id: trackId }),
  onSeek: seek,
});

/** Only looks for lyrics while they are on the screen. */
function showLyrics(song: BarSong): void {
  if (!compact || settings.compactPanel !== "lyrics") return;
  const trackId = song.source === "local" ? (local.getState().track?.id ?? "") : "";
  lyricsPanel.show(song, trackId);
}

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
  onPlaylists: (playlists, ytmSongs) => {
    bar.showPlaylists(playlists.map((playlist) => playlist.name));
    void call("save_playlists", { playlists, ytmSongs });
  },
});

let folders: string[] = [];
async function scan(wanted: string[]): Promise<LocalTrack[]> {
  view.setBusy(true);
  const tracks = await call<LocalTrack[]>("scan_music_folders", { folders: wanted });
  view.setBusy(false);
  if (!tracks) return [];
  folders = wanted;
  view.setTracks(folders, tracks);
  return tracks;
}

// ---- Save as MP3

const savePanel = new SavePanel(byId("save-panel"), {
  onDownload: async (id, link) => {
    const saved = await invoke<{ id: string; folder: string }>("download_song", { id, link });
    const find = (tracks: LocalTrack[]) => tracks.find((track) => track.id === saved.id);
    // The first time, the folder of the saved songs joins the library.
    const track = find(await scan(folders)) ?? find(await scan([...new Set([...folders, saved.folder])]));
    if (!track) throw "It is saved, but Local Music could not open it. Press Open folder to find it.";
    bar.showNotice(`Saved ${track.title}`);
    return {
      title: track.title,
      play: () => {
        local.loadQueue([track], 0);
        view.queueChanged();
      },
    };
  },
  onStop: (id) => void call("stop_download", { id }),
  onOpenFolder: () => void call("open_download_folder"),
  onBusy: (busy) => bar.showSaving(busy),
});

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
  byId("local-tools").hidden = tab !== "local";
  showHeader();
  placeYtm();
  showSong();
  saveSettings(settings);
}

/**
 * In the YouTube tab our buttons are in YouTube's own top bar. Our header comes
 * back when they are not there: on Google's sign-in page, without internet, or
 * after YouTube changed its site.
 */
function followTools(place: ToolsPlace): void {
  if (place === toolsPlace) return;
  toolsPlace = place;
  const show = (inPage: boolean) => {
    toolsInPage = inPage;
    showHeader();
  };
  clearTimeout(toolsTimer);
  if (place === "loading") toolsTimer = setTimeout(() => show(false), TOOLS_WAIT_MS);
  else show(place === "shown");
}

function showHeader(): void {
  document.body.classList.toggle("no-header", settings.tab === "ytm" && toolsInPage);
}

function setFxOpen(open: boolean): void {
  settings.fxOpen = open;
  if (open) saveOpen = false; // one drawer at a time
  ytm.showEq(open);
  showPanels();
  saveSettings(settings);
}

function setSaveOpen(open: boolean): void {
  saveOpen = open;
  if (open && settings.fxOpen) setFxOpen(false);
  else showPanels();
  if (open) savePanel.focus();
}

/** The full window and the small player each remember what was open. */
function showPanels(): void {
  const panel = compact ? settings.compactPanel : settings.fxOpen ? "eq" : saveOpen ? "save" : "none";
  byId("fx-panel").hidden = panel !== "eq";
  byId("lyrics-panel").hidden = panel !== "lyrics";
  byId("save-panel").hidden = panel !== "save";
  bar.showSaveOpen(saveOpen);
  byId("fx-button").setAttribute("aria-expanded", String(settings.fxOpen));
  document.body.classList.toggle("compact", compact);
  document.body.classList.toggle("with-panel", compact && panel !== "none");
  document.body.classList.toggle("full-screen", fullScreen);
  bar.showCompact(settings.compactPanel, fullScreen);
  showSong();
}

/** Lays the YouTube Music page over its empty box, or hides it. It plays on either way. */
function placeYtm(): void {
  const { x, y, width, height } = byId("ytm-view").getBoundingClientRect();
  const visible = !compact && settings.tab === "ytm" && width > 0 && height > 0;
  ytmHidden = !visible;
  void call("set_ytm_area", { area: visible ? { x, y, width, height } : null });
}

/**
 * The browser does not load the first song of a page that is out of sight. The
 * song then says it plays, but never starts. Showing one dot of the page for a
 * moment is enough to start it.
 */
let waking = false;
function wakeYtm(): void {
  const stuck = () => ytmHidden && ytm.state.playing && ytm.state.duration === 0;
  if (waking || !stuck()) return;
  waking = true;
  setTimeout(async () => {
    if (stuck()) {
      await call("set_ytm_area", { area: { x: 0, y: 0, width: 1, height: 1 } });
      await new Promise((resolve) => setTimeout(resolve, 300));
      placeYtm();
    }
    waking = false;
  }, 1000);
}

async function setCompact(on: boolean): Promise<void> {
  compact = on;
  fullScreen = on && fullScreen;
  if (on) placeYtm(); // Hide it first, so it never covers the small window.
  showPanels();
  const look = { compact: on, panel: settings.compactPanel !== "none", fullScreen: settings.compactFullScreen, onTop: settings.compactOnTop };
  fullScreen = (await call<boolean>("set_window", { look })) ?? false;
  showPanels();
  if (!on) placeYtm();
}

function setCompactPanel(panel: CompactPanel): void {
  settings.compactPanel = panel;
  saveSettings(settings);
  void setCompact(true);
  if (panel === "save") savePanel.focus();
}

function toggleFullScreen(): void {
  if (!compact) return;
  settings.compactFullScreen = !fullScreen;
  saveSettings(settings);
  void setCompact(true);
}

byId("tab-ytm").onclick = () => showTab("ytm");
byId("tab-local").onclick = () => showTab("local");
byId("fx-button").onclick = () => setFxOpen(!settings.fxOpen);
setIcon(byId("fx-button"), "eq");
setIcon(byId("pop-out"), "popOut");
byId("pop-out").onclick = () => void setCompact(true);
new ResizeObserver(placeYtm).observe(byId("ytm-view"));

addEventListener("keydown", (event) => {
  if (event.code === "F11" || (event.code === "Escape" && fullScreen)) {
    event.preventDefault();
    toggleFullScreen();
    return;
  }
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
followTools(ytm.state.tools);

await listen<YtmState>("ytm-state", (event) => ytm.receive(event.payload));
await listen<{ action: string; value: number | null }>("media-key", ({ payload: { action, value } }) => {
  if (action === "seek") seek(value ?? 0);
  else command(action as Parameters<typeof command>[0]);
});
await listen<DownloadStep>("download-step", (event) => savePanel.showStep(event.payload));
await listen<string>("update-ready", (event) => bar.showUpdate(event.payload));
// Covers the case that the YouTube page was ready before we listened.
ytm.setVolume(settings.volume);
changeFx({});

const library = await call<LibraryState>("load_library_state");
if (library) {
  folders = library.folders;
  view.setLibrary(library);
  bar.showPlaylists(library.playlists.map((playlist) => playlist.name));
  if (folders.length > 0) void scan(folders); // Finds new songs. Unchanged ones are not read again.
}
