import type { LocalTrack } from "../audio/localPlayer.ts";
import { byId, formatTime, make } from "./dom.ts";
import { searchTracks, sortTracks, type SortKey } from "./trackList.ts";

export interface Playlist {
  name: string;
  trackIds: string[];
}

/** Same fields as `LibraryState` in library.rs. */
export interface LibraryState {
  folders: string[];
  playlists: Playlist[];
  tracks: LocalTrack[];
}

interface LocalViewOptions {
  sort: SortKey;
  onSort: (sort: SortKey) => void;
  onPlay: (tracks: LocalTrack[], index: number) => void;
  onPlayNext: (track: LocalTrack) => void;
  getUpNext: () => LocalTrack[];
  onPickFolders: () => void;
  onFolders: (folders: string[]) => void; // also used to scan again
  onPlaylists: (playlists: Playlist[]) => void;
}

const ALL = "All songs";
const UP_NEXT = "Up next";
const ROW_HEIGHT = 48; // keep the same as .track in styles.css

/** The Local Music tab. */
export class LocalView {
  private library: LibraryState = { folders: [], playlists: [], tracks: [] };
  private shown: LocalTrack[] = []; // the rows, after search and sort
  private list: Playlist | typeof ALL | typeof UP_NEXT = ALL;
  private playingId = "";
  private readonly options: LocalViewOptions;
  private readonly tracks = byId("tracks");
  private readonly inner = byId("tracks-inner");
  private readonly search = byId<HTMLInputElement>("search");
  private readonly sort = byId<HTMLSelectElement>("sort");
  private readonly menu = byId("track-menu");

  constructor(options: LocalViewOptions) {
    this.options = options;
    this.sort.value = options.sort;
    this.sort.onchange = () => {
      options.onSort(this.sort.value as SortKey);
      this.refresh();
    };
    this.search.oninput = () => this.refresh();
    byId("add-folder").onclick = options.onPickFolders;
    byId("rescan").onclick = () => options.onFolders(this.library.folders);
    const form = byId<HTMLFormElement>("new-playlist");
    form.onsubmit = (event) => {
      event.preventDefault();
      const input = form.elements.namedItem("name") as HTMLInputElement;
      const name = input.value.trim();
      if (!name) return;
      this.list = { name, trackIds: [] };
      this.library.playlists.push(this.list);
      input.value = "";
      this.playlistsChanged();
    };
    this.tracks.onscroll = () => this.drawRows();
    new ResizeObserver(() => this.drawRows()).observe(this.tracks);
  }

  setLibrary(library: LibraryState): void {
    this.library = library;
    if (typeof this.list === "object" && !library.playlists.includes(this.list)) this.list = ALL;
    this.refresh();
  }

  setTracks(folders: string[], tracks: LocalTrack[]): void {
    this.setLibrary({ ...this.library, folders, tracks });
  }

  setBusy(busy: boolean): void {
    for (const id of ["add-folder", "rescan"]) byId<HTMLButtonElement>(id).disabled = busy;
    byId("rescan").textContent = busy ? "Scanning..." : "Rescan";
  }

  setPlaying(trackId: string): void {
    if (trackId === this.playingId) return;
    this.playingId = trackId;
    this.queueChanged();
    this.drawRows();
  }

  queueChanged(): void {
    if (this.list === UP_NEXT) this.refresh();
    else this.drawSidebar(); // its song count
  }

  private playlistsChanged(): void {
    this.options.onPlaylists(this.library.playlists);
    this.refresh();
  }

  private refresh(): void {
    this.drawSidebar();
    let songs: LocalTrack[];
    if (this.list === ALL) {
      songs = sortTracks(this.library.tracks, this.sort.value as SortKey);
    } else if (this.list === UP_NEXT) {
      songs = this.options.getUpNext();
    } else {
      const byTrackId = new Map(this.library.tracks.map((track) => [track.id, track]));
      songs = this.list.trackIds.flatMap((id) => byTrackId.get(id) ?? []);
    }
    this.sort.disabled = this.list !== ALL; // Playlists keep their own order.
    this.shown = searchTracks(songs, this.search.value);
    this.inner.style.height = `${this.shown.length * ROW_HEIGHT}px`;
    byId("empty").textContent = this.shown.length > 0 ? "" : this.emptyText();
    this.drawRows();
  }

  private emptyText(): string {
    if (this.search.value.trim()) return "No songs match that search.";
    if (this.list === UP_NEXT) return "Nothing up next. Play a song to fill this list.";
    if (this.list !== ALL) return "This playlist is empty. Use the ... button on a song to add it.";
    if (this.library.folders.length > 0) return "No songs in these folders. MP3, FLAC, WAV, M4A and OGG files show up here.";
    return "Add a folder to see your music here.";
  }

  private drawSidebar(): void {
    const listButton = (list: typeof this.list, name: string, count: number, onRemove?: () => void) => {
      const button = make("button", { className: "side-name", title: name }, make("span", {}, name), make("small", {}, String(count)));
      button.setAttribute("aria-pressed", String(this.list === list));
      button.onclick = () => {
        this.list = list;
        this.tracks.scrollTop = 0;
        this.refresh();
      };
      return this.sideRow(button, onRemove && `Delete playlist ${name}`, onRemove);
    };
    const { playlists, folders, tracks } = this.library;
    byId("lists").replaceChildren(
      listButton(ALL, ALL, tracks.length),
      listButton(UP_NEXT, UP_NEXT, this.options.getUpNext().length),
      ...playlists.map((playlist) =>
        listButton(playlist, playlist.name, playlist.trackIds.length, () => {
          this.library.playlists = playlists.filter((p) => p !== playlist);
          if (this.list === playlist) this.list = ALL;
          this.playlistsChanged();
        }),
      ),
    );
    byId("folders").replaceChildren(
      ...folders.map((folder) => {
        const name = make("span", { className: "side-name", title: folder }, folder.split(/[\\/]/).filter(Boolean).at(-1) ?? folder);
        // Only takes the folder out of the app. The files stay where they are.
        return this.sideRow(name, `Remove folder ${folder} from the app`, () => this.options.onFolders(folders.filter((f) => f !== folder)));
      }),
    );
  }

  private sideRow(content: HTMLElement, removeText?: string, onRemove?: () => void): HTMLElement {
    const row = make("div", { className: "side-row" }, content);
    if (onRemove) {
      const remove = make("button", { className: "remove", title: removeText, ariaLabel: removeText }, "×");
      remove.onclick = onRemove;
      row.append(remove);
    }
    return row;
  }

  /** Draws only the rows on screen, so a library with thousands of songs stays quick. */
  private drawRows(): void {
    const first = Math.max(0, Math.floor(this.tracks.scrollTop / ROW_HEIGHT) - 5);
    const last = Math.min(this.shown.length, Math.ceil((this.tracks.scrollTop + this.tracks.clientHeight) / ROW_HEIGHT) + 5);
    const rows: HTMLElement[] = [];
    for (let i = first; i < last; i++) rows.push(this.makeRow(this.shown[i], i));
    this.inner.replaceChildren(...rows);
  }

  private makeRow(track: LocalTrack, index: number): HTMLElement {
    const play = make(
      "button",
      { className: "track-play" },
      make("span", { className: "track-names" }, make("span", {}, track.title), make("small", {}, track.artist || "Unknown artist")),
      make("span", { className: "track-album" }, track.album),
      make("time", {}, track.durationMs > 0 ? formatTime(track.durationMs / 1000) : "-"),
    );
    play.onclick = () => this.options.onPlay(this.shown, index);
    const more = make("button", { className: "more", ariaLabel: `More for ${track.title}`, title: "More" }, "...");
    more.onclick = () => this.openMenu(track, more);
    const row = make("div", { className: "track" }, play, more);
    row.style.top = `${index * ROW_HEIGHT}px`;
    row.classList.toggle("playing", track.id === this.playingId);
    return row;
  }

  private openMenu(track: LocalTrack, anchor: HTMLElement): void {
    const item = (text: string, action: () => void) => {
      const button = make("button", { role: "menuitem" }, text);
      button.onclick = () => {
        this.menu.hidePopover();
        action();
      };
      return button;
    };
    const { list } = this;
    const items = [item("Play next", () => this.options.onPlayNext(track))];
    for (const playlist of this.library.playlists) {
      if (playlist === list || playlist.trackIds.includes(track.id)) continue;
      items.push(
        item(`Add to ${playlist.name}`, () => {
          playlist.trackIds.push(track.id);
          this.playlistsChanged();
        }),
      );
    }
    if (typeof list === "object") {
      items.push(
        item("Remove from this playlist", () => {
          list.trackIds = list.trackIds.filter((id) => id !== track.id);
          this.playlistsChanged();
        }),
      );
    }
    this.menu.replaceChildren(...items);
    this.menu.showPopover();
    const button = anchor.getBoundingClientRect();
    const menu = this.menu.getBoundingClientRect();
    this.menu.style.left = `${Math.max(8, button.right - menu.width)}px`;
    this.menu.style.top = `${Math.max(8, Math.min(button.bottom, innerHeight - menu.height - 8))}px`;
    items[0].focus();
  }
}
