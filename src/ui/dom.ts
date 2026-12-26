/** Finds an element that index.html must contain. */
export function byId<T extends HTMLElement = HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) throw new Error(`index.html has no #${id}`);
  return element as T;
}

/** Makes an element. Text goes in as text, so song names can never become HTML. */
export function make<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<HTMLElementTagNameMap[K]> = {},
  ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const element = Object.assign(document.createElement(tag), props);
  element.append(...children);
  return element;
}

const ICONS = {
  play: "M8 5v14l11-7z",
  pause: "M6 5h4v14H6zM14 5h4v14h-4z",
  next: "M6 6v12l9-6zM16 6h2v12h-2z",
  prev: "M18 6v12l-9-6zM6 6h2v12H6z",
  shuffle: "M4 6h3l9 12h4M4 18h3l2.5-3.3M13.5 9.3 16 6h4M18 4l2 2-2 2M18 16l2 2-2 2",
  repeat: "M5 12V9a2 2 0 0 1 2-2h11M16 5l2 2-2 2M19 12v3a2 2 0 0 1-2 2H6M8 19l-2-2 2-2",
  add: "M4 7h11M4 12h7M4 17h7M17 11v8M13 15h8",
  eq: "M6 4v9M6 17v3M12 4v3M12 11v9M18 4v11M18 19v1M3.5 15h5M9.5 9h5M15.5 17h5",
  download: "M12 4v11M7 10.5l5 5 5-5M5 20h14",
  volume: "M4 10v4h3l5 4V6l-5 4zM15 9a4 4 0 0 1 0 6M17.5 6.5a8 8 0 0 1 0 11",
  // A window with a small player in its corner. The arrow shows which way the music goes.
  popOut: "M10 19H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v3M14 14h7v5h-7zM7 8.5l4 4M11 9v3.5H7.5",
  fullScreen: "M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5",
  leaveFullScreen: "M9 4v5H4M20 9h-5V4M15 20v-5h5M4 15h5v5",
  popIn: "M10 19H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v3M14 14h7v5h-7zM11 12.5l-4-4M7 12V8.5h3.5",
} as const;
const OUTLINED = new Set<string>(["shuffle", "repeat", "add", "eq", "download", "popOut", "popIn", "fullScreen", "leaveFullScreen"]);

export function setIcon(button: HTMLElement, name: keyof typeof ICONS): void {
  if (button.dataset.icon === name) return;
  button.dataset.icon = name;
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  if (OUTLINED.has(name)) svg.classList.add("outlined");
  path.setAttribute("d", ICONS[name]);
  svg.append(path);
  button.replaceChildren(svg);
}

/** A labelled slider. `show` turns the number into the text beside it. */
export function makeSlider(options: {
  label: string;
  min: number;
  max: number;
  step: number;
  show: (value: number) => string;
  onInput: (value: number) => void;
}): { row: HTMLLabelElement; set: (value: number) => void } {
  const { label, min, max, step, show, onInput } = options;
  const value = make("output");
  const input = make("input", { type: "range" });
  Object.assign(input, { min: String(min), max: String(max), step: String(step) });
  input.addEventListener("input", () => onInput(Number(input.value)));
  const row = make("label", { className: "slider" }, make("span", {}, label), input, value);
  return {
    row,
    set(next) {
      input.value = String(next);
      fillSlider(input);
      value.textContent = show(next);
      input.setAttribute("aria-valuetext", show(next));
    },
  };
}

/** Colors the part of a slider left of its knob. */
export function fillSlider(input: HTMLInputElement): void {
  const low = Number(input.min);
  const range = Number(input.max) - low;
  input.style.setProperty("--fill", `${range > 0 ? ((Number(input.value) - low) / range) * 100 : 0}%`);
}

export function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const whole = Math.floor(seconds);
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor((whole % 3600) / 60);
  const rest = String(whole % 60).padStart(2, "0");
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, "0")}:${rest}` : `${minutes}:${rest}`;
}
