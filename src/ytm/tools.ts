// Armori's own buttons inside YouTube Music's top bar: YouTube | Local, EQ and
// pop out. When YouTube leaves no room for them, Armori shows its own header.

import { make, setIcon } from "../ui/dom.ts";
import type { ToolButton, ToolsPlace } from "./messages.ts";

// The colors and the font are YouTube's own, so the buttons look like part of its bar.
// The page may not change the margin of our box, hence "!important".
const STYLE = `
  :host { flex: none; display: flex; align-items: center; gap: 4px; margin: 0 8px 0 16px !important; font: 500 14px Roboto, Arial, sans-serif; }
  button { border: 0; padding: 0; background: none; color: #fff; font: inherit; cursor: pointer; }
  button:focus-visible { outline: 2px solid #a45bff; outline-offset: 1px; }
  .source { display: flex; padding: 3px; border-radius: 99px; background: rgba(255, 255, 255, 0.1); }
  .source button { height: 30px; padding: 0 14px; border-radius: 99px; color: #aaa; }
  .source button:hover { color: #fff; }
  .source button[aria-pressed="true"] { background: rgba(255, 255, 255, 0.18); color: #fff; }
  .icon { display: grid; place-items: center; width: 40px; height: 40px; border-radius: 50%; }
  .icon:hover { background: rgba(255, 255, 255, 0.1); }
  .icon[aria-pressed="true"] { color: #b57aff; }
  svg { width: 22px; height: 22px; fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }
  @media (max-width: 720px) {
    :host { gap: 0; margin: 0 !important; }
    .source { padding: 0; }
    .source button { padding: 0 10px; color: #fff; }
    .source button[aria-pressed="true"] { display: none; }
    .icon { width: 34px; height: 34px; }
  }
`;

export class BarTools {
  private readonly host = make("div", { id: "armori-tools" });
  private readonly eq = make("button", { className: "icon", title: "EQ, speed, reverb and Blend", ariaLabel: "EQ" });
  private lastPlace: ToolsPlace = "loading";

  constructor(onPress: (button: ToolButton) => void) {
    const youtube = make("button", { ariaPressed: "true" }, "YouTube");
    const local = make("button", { title: "Your own music files", ariaPressed: "false" }, "Local");
    const popOut = make("button", { className: "icon", title: "Pop out the small player", ariaLabel: "Pop out the small player" });
    setIcon(this.eq, "eq");
    setIcon(popOut, "popOut");
    local.onclick = () => onPress("local");
    this.eq.onclick = () => onPress("eq");
    popOut.onclick = () => onPress("popOut");

    // The shadow root keeps YouTube's styles out of our buttons, and ours out of the page.
    const inside = this.host.attachShadow({ mode: "open" });
    const style = new CSSStyleSheet();
    style.replaceSync(STYLE);
    inside.adoptedStyleSheets = [style];
    inside.append(make("div", { className: "source" }, youtube, local), this.eq, popOut);
  }

  /** Puts the buttons (back) into the bar and tells how that went. */
  place(): ToolsPlace {
    if (document.fullscreenElement) return this.lastPlace; // A video covers the bar for a while.
    const bar = document.querySelector("ytmusic-nav-bar #right-content");
    if (bar && bar.firstChild !== this.host) bar.prepend(this.host);
    const { left, right, width } = this.host.getBoundingClientRect();
    const fits = left >= 0 && right <= innerWidth;
    this.lastPlace = width === 0 ? "loading" : fits ? "shown" : "missing";
    return this.lastPlace;
  }

  showEq(open: boolean): void {
    this.eq.ariaPressed = String(open);
  }
}
