// Checks the Local Music tab in the running app, by ear (see README, "Testing").
//   node tools/check_local.mjs <folder from make_test_songs.mjs>
import { readFileSync, writeFileSync } from "node:fs";
import { connect, makeChecker, sleep } from "./cdp.mjs";

const [folder, shotPath] = process.argv.slice(2);
const { check, finish } = makeChecker();
const page = await connect("localhost/");
await page.send("Page.enable");
await page.send("Page.addScriptToEvaluateOnNewDocument", { source: readFileSync(new URL("./ear.js", import.meta.url), "utf8") });

const LOW = 300, HIGH = 1200, SHORT = 3000;
const listen = () => page.eval(`__listen([${LOW}, ${HIGH}, ${SHORT}])`);
const text = (selector) => page.eval(`document.querySelector(${JSON.stringify(selector)}).textContent`);
const click = (selector) => page.eval(`document.querySelector(${JSON.stringify(selector)}).click()`);
const playRow = (n) => click(`.track:nth-child(${n}) .track-play`);
const near = (a, b) => Math.abs(a - b) < b * 0.03;
/** Moves a slider the way a user does. */
const slide = (selector, value) =>
  page.eval(`(() => { const s = document.querySelector(${JSON.stringify(selector)}); s.value = ${value};
    s.dispatchEvent(new Event("input")); s.dispatchEvent(new Event("change")); })()`);
const fxSlider = (label) => `#fx-panel input[data-test="${label}"]`;
const tagSliders = () =>
  page.eval(`document.querySelectorAll("#fx-panel .slider").forEach((row) => row.querySelector("input").dataset.test = row.querySelector("span").textContent)`);
const chip = (name) => page.eval(`[...document.querySelectorAll("#fx-panel .chip")].find((c) => c.textContent === ${JSON.stringify(name)}).click()`);
const switchFor = (label) => page.eval(`[...document.querySelectorAll("#fx-panel .switch")].find((c) => c.textContent === ${JSON.stringify(label)}).querySelector("input").click()`);
const load = async () => {
  await page.send("Page.reload");
  await sleep(1500);
  await tagSliders();
};

const scanned = await page.eval(`__TAURI_INTERNALS__.invoke("scan_music_folders", { folders: [${JSON.stringify(folder)}] })`);
check("scan finds the 4 songs and not the text file", scanned.length === 4, scanned.map((t) => t.title));
await page.eval(`localStorage.setItem("settings", JSON.stringify({ tab: "local", fxOpen: true }))`);
await load();

await playRow(1);
await sleep(700);
let sound = await listen();
check("song 1 plays", near(sound.loudestHz, LOW) && sound.rms > 0.05, sound);
check("the bar shows it", (await text(".title strong")) === "1 Low tone" && (await page.eval("document.body.dataset.source")) === "local");

await slide(".progress input", 12);
await sleep(400);
check("seek works", (await text(".progress time")).match(/0:1[23]/), await text(".progress time"));

const flat = await listen();
await slide(fxSlider("250"), 12);
await sleep(400);
sound = await listen();
check("the 250 Hz slider makes the 300 Hz tone louder", sound.db[0] > flat.db[0] + 4, [flat.db, sound.db]);
check("the preset name turns into Custom", (await page.eval(`document.querySelector("#fx-panel select").value`)) === "");
await slide(fxSlider("250"), 0);

await slide(fxSlider("Speed"), 0.8);
await sleep(500);
sound = await listen();
check("slower also sounds deeper", near(sound.loudestHz, LOW * 0.8), sound);
await switchFor("Link pitch to speed");
await sleep(700);
sound = await listen();
check("with the link off, slower keeps the pitch", near(sound.loudestHz, LOW), sound);
await switchFor("Link pitch to speed");
await chip("Off");

// Blend: song 1 -> (damaged song 2 is skipped) -> song 3
await slide(fxSlider("Length"), 3);
await switchFor("Blend songs together");
await slide(".progress input", 16);
await sleep(1000);
check("the damaged song is reported", (await text(".notice")).includes("2 Damaged"), await text(".notice"));
const levels = [];
for (let i = 0; i < 14; i++) {
  levels.push(await listen());
  await sleep(300);
}
const both = levels.filter((l) => l.db[0] > -45 && l.db[1] > -45);
check("both songs sound at once during Blend", both.length >= 4, levels.map((l) => l.db.slice(0, 2).join("/")));
check("no gap during Blend", levels.every((l) => l.rms > 0.05), levels.map((l) => l.rms));
check("after Blend only the next song is left", levels.at(-1).db[0] < -60 && near(levels.at(-1).loudestHz, HIGH), levels.at(-1));
check("the bar moved to the next song", (await text(".title strong")) === "3 High tone");

await chip("Slowed + Reverb");
await click('button[title="Next"]');
await sleep(500);
sound = await listen();
check("the next song starts slowed right away", near(sound.loudestHz, SHORT * 0.9), sound);
if (shotPath) writeFileSync(shotPath, await page.screenshot());
await click(".icon.big");
await sleep(400);
const tail = await listen();
await sleep(4000);
const rest = await listen();
check("the reverb rings on after pause, then the engine sleeps", tail.rms > 0.0005 && rest.engine === "suspended", [tail, rest]);

await chip("Off");
await page.eval(`(() => { const s = document.getElementById("search"); s.value = "damaged"; s.oninput(); })()`);
await playRow(1);
await sleep(700);
check("a list of only damaged songs stops with a notice", (await text(".notice")).includes("None of these") && (await page.eval(`document.querySelector(".icon.big").title`)) === "Play", await text(".notice"));

await chip("Midnight Hall");
await load();
const saved = await page.eval(`JSON.parse(localStorage.settings).fx`);
check("effects are remembered after a restart", saved.speed === 0.9 && saved.reverbMix === 0.45 && saved.blendEnabled, saved);
await chip("Off");
check("no page errors", page.logs.length === 0, page.logs);
finish();
