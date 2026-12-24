import { DEFAULT_FX, EQ_FREQUENCIES, type FxState } from "../audio/fx.ts";
import { EQ_PRESETS, matchRoomPreset, ROOM_PRESETS, type EqPreset } from "../audio/presets.ts";
import { make, makeSlider } from "./dom.ts";

const showDb = (db: number) => `${db > 0 ? "+" : ""}${db}`;
const showHz = (hz: number) => (hz >= 1000 ? `${hz / 1000}k` : String(hz));

interface FxPanelOptions {
  myPresets: Record<string, EqPreset>;
  onChange: (change: Partial<FxState>) => void;
  onPresetsChange: () => void;
}

/** The EQ drawer: equalizer, Slow + Reverb, and Blend. */
export class FxPanel {
  private readonly updates: ((fx: FxState) => void)[] = [];
  private readonly ytmNote = make(
    "p",
    { className: "note", hidden: true },
    "YTM EQ limited by stream permissions. Speed still works there.",
  );
  private readonly options: FxPanelOptions;
  private fx = DEFAULT_FX;

  constructor(root: HTMLElement, options: FxPanelOptions) {
    this.options = options;
    root.append(this.ytmNote, this.makeEqualizer(), this.makeRoom(), this.makeBlend());
  }

  show(fx: FxState): void {
    this.fx = fx;
    for (const update of this.updates) update(fx);
  }

  showYtmLimit(limited: boolean): void {
    this.ytmNote.hidden = !limited;
  }

  private makeEqualizer(): HTMLElement {
    const { onChange, onPresetsChange, myPresets } = this.options;

    const presets = make("select", { ariaLabel: "Equalizer preset" });
    const allPresets = (): Record<string, EqPreset> => ({ ...EQ_PRESETS, ...myPresets });
    const listPresets = () => {
      const names = Object.keys(allPresets()).map((name) => make("option", { value: name }, name));
      presets.replaceChildren(make("option", { value: "", hidden: true }, "Custom"), ...names);
    };
    listPresets();
    presets.addEventListener("change", () => {
      const preset = allPresets()[presets.value];
      if (preset) onChange({ preampDb: preset.preampDb, eqDb: [...preset.eqDb], activePreset: presets.value });
    });

    const reset = make("button", { type: "button" }, "Reset");
    reset.addEventListener("click", () => onChange({ ...EQ_PRESETS.Flat, activePreset: "Flat" }));
    const remove = make("button", { type: "button", title: "Delete this saved preset" }, "Delete");
    remove.addEventListener("click", () => {
      delete myPresets[this.fx.activePreset];
      listPresets();
      onPresetsChange();
      onChange({ activePreset: "" });
    });

    const bands = make("div", { className: "bands" });
    EQ_FREQUENCIES.forEach((hz, i) => {
      const band = makeSlider({
        label: showHz(hz),
        min: -12,
        max: 12,
        step: 0.5,
        show: showDb,
        onInput: (db) => onChange({ eqDb: this.fx.eqDb.map((old, j) => (j === i ? db : old)), activePreset: "" }),
      });
      band.row.title = `${hz} Hz`;
      bands.append(band.row);
      this.updates.push((fx) => band.set(fx.eqDb[i]));
    });

    const preamp = makeSlider({
      label: "Preamp",
      min: -12,
      max: 12,
      step: 0.5,
      show: (db) => `${showDb(db)} dB`,
      onInput: (preampDb) => onChange({ preampDb, activePreset: "" }),
    });

    const name = make("input", { placeholder: "Save as preset", ariaLabel: "New preset name", maxLength: 40, required: true });
    const save = make("form", { className: "inline" }, name, make("button", {}, "Save"));
    save.addEventListener("submit", (event) => {
      event.preventDefault();
      const wanted = name.value.trim();
      if (!wanted || Object.hasOwn(EQ_PRESETS, wanted)) {
        name.setCustomValidity("Pick another name");
        name.reportValidity();
        return;
      }
      myPresets[wanted] = { preampDb: this.fx.preampDb, eqDb: [...this.fx.eqDb] };
      name.value = "";
      listPresets();
      onPresetsChange();
      onChange({ activePreset: wanted });
    });
    name.addEventListener("input", () => name.setCustomValidity(""));

    this.updates.push((fx) => {
      preamp.set(fx.preampDb);
      presets.value = Object.hasOwn(allPresets(), fx.activePreset) ? fx.activePreset : "";
      remove.hidden = !Object.hasOwn(myPresets, fx.activePreset);
    });
    return make("section", {}, make("h2", {}, "Equalizer"), make("div", { className: "inline" }, presets, reset, remove), bands, preamp.row, save);
  }

  private makeRoom(): HTMLElement {
    const { onChange } = this.options;
    const chips = Object.entries(ROOM_PRESETS).map(([name, preset]) => {
      const chip = make("button", { type: "button", className: "chip" }, name);
      chip.addEventListener("click", () => onChange({ ...preset }));
      this.updates.push((fx) => chip.setAttribute("aria-pressed", String(matchRoomPreset(fx) === name)));
      return chip;
    });
    const percent = (value: number) => `${Math.round(value * 100)}%`;
    const speed = makeSlider({ label: "Speed", min: 0.5, max: 1.25, step: 0.01, show: (v) => `${v.toFixed(2)}x`, onInput: (v) => onChange({ speed: v }) });
    const mix = makeSlider({ label: "Reverb", min: 0, max: 1, step: 0.01, show: percent, onInput: (v) => onChange({ reverbMix: v }) });
    const room = makeSlider({ label: "Room", min: 0.5, max: 6, step: 0.1, show: (v) => `${v.toFixed(1)} s`, onInput: (v) => onChange({ reverbDecaySec: v }) });
    const link = this.makeSwitch("Link pitch to speed", (fx) => fx.linkPitch, (linkPitch) => onChange({ linkPitch }));
    this.updates.push((fx) => {
      speed.set(fx.speed);
      mix.set(fx.reverbMix);
      room.set(fx.reverbDecaySec);
    });
    return make("section", {}, make("h2", {}, "Slow + Reverb"), make("div", { className: "chips" }, ...chips), speed.row, link, mix.row, room.row);
  }

  private makeBlend(): HTMLElement {
    const { onChange } = this.options;
    const on = this.makeSwitch("Blend songs together", (fx) => fx.blendEnabled, (blendEnabled) => onChange({ blendEnabled }));
    const length = makeSlider({ label: "Length", min: 0, max: 12, step: 0.5, show: (v) => `${v} s`, onInput: (blendSec) => onChange({ blendSec }) });
    this.updates.push((fx) => length.set(fx.blendSec));
    const hint = make("p", { className: "hint" }, "Local songs overlap. On YouTube Music a song plays to its end and echoes over the start of the next one.");
    return make("section", {}, make("h2", {}, "Blend"), on, length.row, hint);
  }

  private makeSwitch(text: string, read: (fx: FxState) => boolean, onInput: (on: boolean) => void): HTMLElement {
    const box = make("input", { type: "checkbox" });
    box.addEventListener("change", () => onInput(box.checked));
    this.updates.push((fx) => {
      box.checked = read(fx);
    });
    return make("label", { className: "switch" }, box, text);
  }
}
