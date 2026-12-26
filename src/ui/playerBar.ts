import type { RepeatMode } from "../audio/blend.ts";
import { activeBlendSec, needsWebAudio, type FxState } from "../audio/fx.ts";
import type { Source } from "../audio/ytmController.ts";
import type { CompactPanel } from "../settings.ts";
import { fillSlider, formatTime, make, setIcon } from "./dom.ts";

/** Everything the bar shows about the current song. */
export interface BarSong {
  source: Source | null;
  playing: boolean;
  title: string;
  artist: string;
  artwork: string; // a picture link, "" for none
  currentTime: number;
  duration: number;
}

interface PlayerBarOptions {
  onCommand: (action: "toggle" | "next" | "prev") => void;
  onSeek: (seconds: number) => void;
  onVolume: (volume: number) => void;
  onShuffle: () => void;
  onRepeat: () => void;
  onFx: (change: Partial<FxState>) => void;
  onOpenFx: () => void;
  onOpenSave: () => void;
  onAddTo: (playlist: string | null) => void; // null: a new playlist
  onPanel: (panel: CompactPanel) => void;
  onFullScreen: () => void;
  onUpdate: () => Promise<unknown>; // only comes back when the update failed
  onPopIn: () => void;
  onPin: () => void;
}

const NOTICE_MS = 5000;

/** A music note, for songs without a cover. */
const NO_COVER =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='-12 -12 48 48' fill='%239a9aa3'%3E%3Cpath d='M12 3v10.6A4 4 0 1 0 14 17V7h4V3z'/%3E%3C/svg%3E";

/** The bottom bar. In compact mode this is the whole window. */
export class PlayerBar {
  private readonly art = make("img", { className: "art", alt: "", src: NO_COVER });
  private artwork = ""; // the last picture link we got, even if it did not load
  private readonly title = make("strong");
  private readonly artist = make("span", { className: "artist" });
  private readonly notice = make("span", { className: "notice", role: "status" });
  private readonly shuffle = make("button", { className: "icon local-only", title: "Shuffle", ariaLabel: "Shuffle" });
  private readonly prev = make("button", { className: "icon", title: "Previous", ariaLabel: "Previous" });
  private readonly toggle = make("button", { className: "icon big", title: "Play", ariaLabel: "Play" });
  private readonly next = make("button", { className: "icon", title: "Next", ariaLabel: "Next" });
  private readonly repeat = make("button", { className: "icon local-only", title: "Repeat", ariaLabel: "Repeat" });
  private readonly elapsed = make("time");
  private readonly seek = make("input", { type: "range", min: "0", max: "0", step: "0.5", ariaLabel: "Position in the song" });
  private readonly total = make("time");
  private readonly addTo = make("select", { title: "Add this song to a playlist", ariaLabel: "Add this song to a playlist" });
  private readonly fxBadge = make("button", { className: "fx-badge", title: "Open the EQ" });
  private readonly update = make("button", { className: "chip update", hidden: true });
  private readonly save = make("button", { className: "icon save-button", title: "Save a song as MP3", ariaLabel: "Save a song as MP3" });
  private readonly volume = make("input", { type: "range", min: "0", max: "1", step: "0.01", ariaLabel: "Volume" });
  private readonly eqChip = make("button", { className: "chip" }, "EQ");
  private readonly lyricsChip = make("button", { className: "chip" }, "Lyrics");
  private readonly blendChip = make("button", { className: "chip" }, "Blend");
  private readonly pin = make("button", { className: "chip on-top", title: "Keep on top of other windows" }, "On top");
  private readonly smallSave = make("button", { className: "icon save-button", title: "Save a song as MP3", ariaLabel: "Save a song as MP3" });
  private readonly fullScreen = make("button", { className: "icon full-screen" });
  private readonly popIn = make("button", { className: "icon pop-in", title: "Pop back in to the full window", ariaLabel: "Pop back in to the full window" });
  private seeking = false;
  private noticeTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(root: HTMLElement, options: PlayerBarOptions) {
    setIcon(this.shuffle, "shuffle");
    setIcon(this.prev, "prev");
    setIcon(this.toggle, "play");
    setIcon(this.next, "next");
    setIcon(this.repeat, "repeat");
    const speaker = make("span", { className: "icon speaker" });
    setIcon(speaker, "volume");

    this.shuffle.onclick = options.onShuffle;
    this.repeat.onclick = options.onRepeat;
    this.prev.onclick = () => options.onCommand("prev");
    this.toggle.onclick = () => options.onCommand("toggle");
    this.next.onclick = () => options.onCommand("next");
    this.fxBadge.onclick = options.onOpenFx;
    this.save.onclick = options.onOpenSave;
    setIcon(this.save, "download");
    setIcon(this.smallSave, "download");
    const addIcon = make("span", { className: "icon" });
    setIcon(addIcon, "add");
    this.addTo.onchange = () => {
      options.onAddTo(this.addTo.selectedOptions[0].dataset.name ?? null);
      this.addTo.value = "";
    };
    this.showPlaylists([]);
    this.update.onclick = async () => {
      this.update.disabled = true;
      await options.onUpdate();
      this.update.disabled = false;
    };
    setIcon(this.popIn, "popIn");
    this.popIn.onclick = options.onPopIn;
    this.pin.onclick = options.onPin;
    this.fullScreen.onclick = options.onFullScreen;
    this.art.ondblclick = options.onFullScreen;
    for (const [chip, panel] of [[this.eqChip, "eq"], [this.lyricsChip, "lyrics"], [this.smallSave, "save"]] as const) {
      chip.onclick = () => options.onPanel(chip.getAttribute("aria-pressed") === "true" ? "none" : panel);
    }
    this.blendChip.onclick = () => options.onFx({ blendEnabled: this.blendChip.getAttribute("aria-pressed") !== "true" });

    // While the knob is held, the song must not pull it away.
    this.seek.oninput = () => {
      this.seeking = true;
      this.elapsed.textContent = formatTime(Number(this.seek.value));
      fillSlider(this.seek);
    };
    this.seek.onchange = () => {
      this.seeking = false;
      options.onSeek(Number(this.seek.value));
    };
    this.volume.oninput = () => {
      fillSlider(this.volume);
      options.onVolume(Number(this.volume.value));
    };
    this.art.onerror = () => (this.art.src = NO_COVER);

    root.append(
      make("div", { className: "song" }, this.art, make("div", { className: "names" }, make("div", { className: "title" }, this.title), this.artist, this.notice)),
      make(
        "div",
        { className: "controls" },
        make("div", { className: "buttons" }, this.shuffle, this.prev, this.toggle, this.next, this.repeat),
        make("div", { className: "progress" }, this.elapsed, this.seek, this.total),
      ),
      make("div", { className: "right" }, this.fxBadge, this.update, make("div", { className: "add-to" }, addIcon, this.addTo), this.save, speaker, this.volume),
      make("div", { className: "compact-tools" }, this.eqChip, this.lyricsChip, this.blendChip, this.pin, this.smallSave, this.fullScreen, this.popIn),
    );
  }

  showSong(song: BarSong): void {
    this.title.textContent = song.title || "Nothing playing";
    this.title.title = song.title;
    this.artist.textContent = song.artist;
    if (song.artwork !== this.artwork) {
      this.artwork = song.artwork;
      this.art.src = song.artwork || NO_COVER;
    }
    setIcon(this.toggle, song.playing ? "pause" : "play");
    this.toggle.title = this.toggle.ariaLabel = song.playing ? "Pause" : "Play";
    this.total.textContent = formatTime(song.duration);
    this.seek.disabled = song.duration <= 0;
    this.seek.max = String(song.duration);
    if (!this.seeking) {
      this.seek.value = String(song.currentTime);
      this.elapsed.textContent = formatTime(song.currentTime);
    }
    fillSlider(this.seek);
  }

  showFx(fx: FxState, ytmLimited: boolean): void {
    const active: string[] = [];
    const eqOn = fx.preampDb !== 0 || fx.eqDb.some((db) => db !== 0);
    if (eqOn) active.push(fx.activePreset || "EQ");
    if (fx.speed !== 1) active.push(`${fx.speed.toFixed(2)}x`);
    if (fx.reverbMix > 0) active.push("Reverb");
    if (activeBlendSec(fx) > 0) active.push("Blend");
    this.fxBadge.hidden = active.length === 0;
    this.fxBadge.textContent = active.join(" · ");
    this.fxBadge.classList.toggle("limited", ytmLimited && needsWebAudio(fx));
    this.blendChip.setAttribute("aria-pressed", String(fx.blendEnabled));
  }

  showModes(shuffle: boolean, repeat: RepeatMode, pinned: boolean): void {
    this.shuffle.setAttribute("aria-pressed", String(shuffle));
    this.repeat.setAttribute("aria-pressed", String(repeat !== "off"));
    this.repeat.dataset.one = String(repeat === "one");
    this.repeat.title = { off: "Repeat is off", all: "Repeats the list", one: "Repeats this song" }[repeat];
    this.pin.setAttribute("aria-pressed", String(pinned));
  }

  showCompact(panel: CompactPanel, fullScreen: boolean): void {
    this.eqChip.setAttribute("aria-pressed", String(panel === "eq"));
    this.lyricsChip.setAttribute("aria-pressed", String(panel === "lyrics"));
    this.smallSave.setAttribute("aria-pressed", String(panel === "save"));
    setIcon(this.fullScreen, fullScreen ? "leaveFullScreen" : "fullScreen");
    this.fullScreen.title = this.fullScreen.ariaLabel = fullScreen ? "Leave full screen (Esc)" : "Full screen (F11)";
  }

  showSaveOpen(open: boolean): void {
    this.save.setAttribute("aria-expanded", String(open));
  }

  /** The save buttons light up while something downloads. */
  showSaving(busy: boolean): void {
    for (const button of [this.save, this.smallSave]) button.classList.toggle("busy", busy);
  }

  /** The browser draws this list as its own small window, so it also shows over the YouTube page. */
  showPlaylists(names: string[]): void {
    const options = names.map((name) => {
      const option = make("option", { value: `list ${name}` }, name);
      option.dataset.name = name;
      return option;
    });
    const heading = make("option", { value: "", disabled: true, hidden: true }, "Add to playlist");
    this.addTo.replaceChildren(heading, ...options, make("option", { value: "new" }, "New playlist"));
    this.addTo.value = "";
  }

  /** Off while there is no song to add, such as during an ad. */
  allowAdding(allowed: boolean): void {
    this.addTo.disabled = !allowed;
  }

  showVolume(volume: number): void {
    this.volume.value = String(volume);
    fillSlider(this.volume);
  }

  /** A new version is downloaded and waits for a restart. */
  showUpdate(version: string): void {
    this.update.hidden = false;
    this.update.textContent = "Update";
    this.update.title = `Armori ${version} is ready. Press to restart into it, or it goes in by itself when you quit.`;
  }

  /** A short message that goes away by itself. */
  showNotice(text: string): void {
    this.notice.textContent = text;
    clearTimeout(this.noticeTimer);
    this.noticeTimer = setTimeout(() => (this.notice.textContent = ""), NOTICE_MS);
  }
}
