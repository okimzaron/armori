import { currentLine, parseLyrics, type LyricLine } from "../lyrics/lyrics.ts";
import { pickLyrics, searchLyrics, type FoundLyrics } from "../lyrics/online.ts";
import { make } from "./dom.ts";
import type { BarSong } from "./playerBar.ts";

interface LyricsPanelOptions {
  /** The lyrics saved with a local song. */
  getFromFile: (trackId: string) => Promise<string | null | undefined>;
  onSeek: (seconds: number) => void;
  /** The user allowed or stopped the online lookup. */
  onOnline: (on: boolean) => void;
}

/** What we know about the current song so far. */
type Result = "waiting" | "not allowed" | "no connection" | { file: LyricLine[] } | { found: FoundLyrics[] };

const FOLLOW_AGAIN_MS = 4000; // after the user scrolled by hand
const SKIPPING_MS = 500; // Someone who skips through songs should not ask for each one.

/** The words of the song that plays. Lines with a time light up as they are sung. */
export class LyricsPanel {
  private readonly text = make("div", { className: "lyrics-text", tabIndex: 0 });
  private readonly source = make("p", { className: "hint" });
  private readonly options: LyricsPanelOptions;
  private wanted = ""; // the song we show or look for
  private result: Result = "waiting";
  private shown = ""; // what is in `text` now
  private lines: LyricLine[] = [];
  private active = -1;
  private scrolledAt = -Infinity;

  constructor(root: HTMLElement, options: LyricsPanelOptions) {
    this.options = options;
    root.append(this.text, this.source);
    for (const event of ["wheel", "pointerdown", "keydown"]) {
      this.text.addEventListener(event, () => (this.scrolledAt = performance.now()), { passive: true });
    }
  }

  /** Call this with every change of the song or its position. */
  show(song: BarSong, trackId: string, online: boolean): void {
    const wanted = JSON.stringify([trackId, song.title, song.artist, online]);
    if (wanted !== this.wanted) {
      this.wanted = wanted;
      this.result = "waiting";
      if (song.title) void this.load(wanted, song, trackId, online);
    }
    this.draw(song);
    this.follow(song.currentTime);
  }

  private async load(wanted: string, song: BarSong, trackId: string, online: boolean): Promise<void> {
    const isOld = () => this.wanted !== wanted; // Another song started in the meantime.
    let result: Result;
    const saved = trackId ? parseLyrics((await this.options.getFromFile(trackId)) ?? "") : [];
    if (saved.length > 0) result = { file: saved };
    else if (!online) result = "not allowed";
    else {
      await new Promise((resolve) => setTimeout(resolve, SKIPPING_MS));
      if (isOld()) return;
      result = await searchLyrics(song.title, song.artist).then((found) => ({ found }), () => "no connection" as const);
    }
    if (isOld()) return;
    this.result = result;
    this.draw(song);
  }

  private draw(song: BarSong): void {
    // The length can come later than the title, and decides which lyrics fit.
    const now = JSON.stringify([this.wanted, typeof this.result === "string" ? this.result : "ready", Math.round(song.duration)]);
    if (now === this.shown) return;
    this.shown = now;
    this.lines = [];
    this.active = -1;
    this.source.replaceChildren();

    if (!song.title) return this.say("Play a song to see its lyrics.");
    if (this.result === "waiting") return this.say("Looking for the lyrics...");
    if (this.result === "not allowed") return this.askForOnline();
    if (this.result === "no connection") return this.say("Could not reach lrclib.net.", this.button("Try again", () => this.retry()));

    if ("found" in this.result) {
      const stop = this.button("Turn off", () => this.options.onOnline(false));
      this.source.append("Lyrics from lrclib.net. ", stop);
    }
    const lines = "file" in this.result ? this.result.file : pickLyrics(this.result.found, song.title, song.artist, song.duration);
    if (lines === null) return this.say("No lyrics found for this song.");
    if (lines.length === 0) return this.say("This song has no words.");

    this.lines = lines;
    this.text.classList.toggle("timed", lines[0].time !== null);
    this.text.replaceChildren(...lines.map((line) => this.makeLine(line)));
    this.text.scrollTop = 0;
  }

  private makeLine({ time, text }: LyricLine): HTMLElement {
    if (time === null) return make("p", {}, text || "\u00a0");
    const line = make("button", { title: "Play from here" }, text || "\u266a");
    line.onclick = () => {
      this.scrolledAt = -Infinity;
      this.options.onSeek(time);
    };
    return line;
  }

  private say(message: string, ...more: HTMLElement[]): void {
    this.text.classList.remove("timed");
    this.text.replaceChildren(make("div", { className: "lyrics-message" }, make("p", {}, message), ...more));
  }

  private askForOnline(): void {
    this.say(
      "No lyrics are saved with this song.",
      make("p", { className: "hint" }, "Armori can look them up on lrclib.net, a free public site. It sends the title and artist of each song you open lyrics for. Nothing else goes out."),
      this.button("Look up lyrics online", () => this.options.onOnline(true)),
    );
  }

  private button(text: string, onClick: () => void): HTMLButtonElement {
    const button = make("button", { type: "button" }, text);
    button.onclick = onClick;
    return button;
  }

  private retry(): void {
    this.wanted = "";
    this.options.onOnline(true);
  }

  private follow(seconds: number): void {
    const active = currentLine(this.lines, seconds);
    if (active === this.active) return;
    this.text.children[this.active]?.removeAttribute("aria-current");
    this.active = active;
    const line = this.text.children[active] as HTMLElement | undefined;
    line?.setAttribute("aria-current", "true");
    if (!line || performance.now() - this.scrolledAt < FOLLOW_AGAIN_MS) return;
    const middle = line.offsetTop - (this.text.clientHeight - line.offsetHeight) / 2;
    this.text.scrollTo({ top: middle, behavior: "smooth" });
  }
}
