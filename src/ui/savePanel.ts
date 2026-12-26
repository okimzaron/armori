import { make } from "./dom.ts";
import { findLinks } from "./links.ts";

/** Same fields as `Step` in downloads.rs. */
export interface DownloadStep {
  id: number;
  text: string;
  title: string; // "" when it is not known yet
  percent: number | null;
}

interface SavePanelOptions {
  /** Downloads one link and answers how to play the new song. Fails with a text for the user. */
  onDownload: (id: number, link: string) => Promise<{ title: string; play: () => void }>;
  onStop: (id: number) => void;
  onOpenFolder: () => void;
  onBusy: (busy: boolean) => void;
}

interface Item {
  id: number;
  link: string;
  stopped: boolean;
  row: HTMLElement;
  name: HTMLElement;
  text: HTMLElement;
  progress: HTMLProgressElement;
  button: HTMLButtonElement;
}

/** The "Save as MP3" drawer. Links wait in a line, and one downloads at a time. */
export class SavePanel {
  private readonly options: SavePanelOptions;
  private readonly input = make("input", { placeholder: "Paste a link", ariaLabel: "Link of the song", spellcheck: false });
  private readonly list = make("div", { className: "saves" });
  private readonly waiting: Item[] = [];
  private current: Item | null = null;
  private lastId = 0;

  constructor(root: HTMLElement, options: SavePanelOptions) {
    this.options = options;
    const form = make("form", { className: "inline" }, this.input, make("button", {}, "Save"));
    form.onsubmit = (event) => {
      event.preventDefault();
      const links = findLinks(this.input.value);
      this.input.setCustomValidity(links.length > 0 ? "" : "Paste a link first. It should start with https://");
      if (!this.input.reportValidity()) return;
      this.input.value = "";
      for (const link of links) this.add(link);
    };
    this.input.oninput = () => this.input.setCustomValidity("");
    const folder = make("button", { type: "button" }, "Open folder");
    folder.onclick = options.onOpenFolder;
    root.append(
      make(
        "section",
        {},
        make("h2", {}, "Save as MP3"),
        form,
        make("p", { className: "hint" }, "Only save songs that are yours or that you have permission to download."),
        make("p", { className: "hint" }, "New songs go to the Armori folder in your Music, and show up in the Local tab."),
        folder,
        this.list,
      ),
    );
  }

  focus(): void {
    this.input.focus();
  }

  showStep(step: DownloadStep): void {
    const item = this.current;
    if (item?.id !== step.id || item.stopped) return;
    if (step.title) item.name.textContent = item.name.title = step.title;
    item.text.textContent = step.percent === null ? step.text : `${step.text}, ${Math.floor(step.percent)}%`;
    if (step.percent === null) item.progress.removeAttribute("value"); // moves by itself
    else item.progress.value = step.percent;
  }

  private add(link: string): void {
    const name = make("strong", { title: link }, link.replace(/^https?:\/\/(www\.)?/i, ""));
    const text = make("small", { role: "status" });
    const progress = make("progress", { max: 100, ariaLabel: "Progress" });
    const button = make("button", { className: "chip" });
    const row = make("div", { className: "save" }, name, button, text, progress);
    this.list.prepend(row);
    this.queue({ id: 0, link, stopped: false, row, name, text, progress, button });
  }

  private queue(item: Item): void {
    item.id = ++this.lastId; // a new number for every try
    item.stopped = false;
    this.show(item, "Waiting", "Stop", () => {
      item.stopped = true;
      if (item === this.current) {
        item.text.textContent = "Stopping";
        this.options.onStop(item.id);
      } else {
        this.waiting.splice(this.waiting.indexOf(item), 1);
        this.end(item, "Stopped");
      }
    });
    item.progress.hidden = false;
    item.progress.value = 0;
    this.waiting.push(item);
    if (!this.current) void this.work();
  }

  private async work(): Promise<void> {
    this.options.onBusy(true);
    while ((this.current = this.waiting.shift() ?? null)) {
      const item = this.current;
      try {
        const { title, play } = await this.options.onDownload(item.id, item.link);
        item.name.textContent = item.name.title = title;
        item.progress.hidden = true;
        this.show(item, "Saved", "Play", play);
      } catch (error) {
        this.end(item, String(error));
      }
    }
    this.options.onBusy(false);
  }

  private end(item: Item, text: string): void {
    item.progress.hidden = true;
    this.show(item, text, "Try again", () => this.queue(item));
  }

  private show(item: Item, text: string, action: string, onAction: () => void): void {
    item.text.textContent = text;
    item.button.textContent = action;
    item.button.onclick = onAction;
  }
}