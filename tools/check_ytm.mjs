// Checks the YouTube Music tab in the running app with a public playlist, signed
// out (see README, "Testing"). Run check_local.mjs first: it fills the library.
import { readFileSync } from "node:fs";
import { connect, makeChecker, sleep } from "./cdp.mjs";

const SONG = "https://music.youtube.com/watch?v=dQw4w9WgXcQ&list=RDAMVMdQw4w9WgXcQ";
const { check, finish } = makeChecker();
const shell = await connect("localhost/");
const ytm = await connect("youtube.com");
const ear = readFileSync(new URL("./ear.js", import.meta.url), "utf8");
await ytm.send("Page.enable");
await ytm.send("Page.addScriptToEvaluateOnNewDocument", { source: ear });

const video = () =>
  ytm.eval(`(() => { const v = document.querySelector("video"); return v && { t: v.currentTime, paused: v.paused, rate: v.playbackRate,
    pitch: v.preservesPitch, volume: v.volume, duration: v.duration, ad: !!document.querySelector(".ad-showing") }; })()`);
const until = async (test, seconds) => {
  for (let i = 0; i < seconds * 4; i++) {
    const value = await test();
    if (value) return value;
    await sleep(250);
  }
  return null;
};
const command = (action, value = null) => shell.eval(`__TAURI_INTERNALS__.invoke("ytm_transport", { action: "${action}", value: ${JSON.stringify(value)} })`);
const bar = () =>
  shell.eval(`({ source: document.body.dataset.source, title: document.querySelector(".title strong").textContent,
    playing: document.querySelector(".icon.big").title === "Pause", art: document.querySelector(".art").src, fx: document.querySelector(".fx-badge").textContent,
    note: !document.querySelector(".note").hidden })`);
const chip = (name) => shell.eval(`[...document.querySelectorAll("#fx-panel .chip")].find((c) => c.textContent === "${name}").click()`);
const preset = (name) => shell.eval(`(() => { const s = document.querySelector("#fx-panel select"); s.value = "${name}"; s.dispatchEvent(new Event("change")); })()`);
const setBlend = (on) => shell.eval(`(() => { const box = [...document.querySelectorAll("#fx-panel .switch input")].at(-1); if (box.checked !== ${on}) box.click(); })()`);

// ---- The page must not reach anything on this computer
const refused = await ytm.eval(`(async () => {
  const id = "89fd9af9f478159f", result = {};
  const tries = { scan_music_folders: { folders: ["C:\\\\"] }, load_library_state: {}, pick_music_folders: {}, save_playlists: { playlists: [], ytmSongs: [] },
    get_track_artwork: { id }, ytm_transport: { action: "pause", value: null }, set_ytm_area: { area: null }, get_track_lyrics: { id },
    set_window: { look: { compact: true, panel: false, fullScreen: true, onTop: true } },
    now_playing: { song: {} }, install_update: {}, "plugin:dialog|open": { options: {} }, "plugin:event|listen": { event: "x", target: { kind: "Any" }, handler: 1 },
    "plugin:webview|create_webview": {}, "plugin:window|close": {} };
  for (const [name, args] of Object.entries(tries)) result[name] = await __TAURI_INTERNALS__.invoke(name, args).then(() => "ALLOWED", (e) => String(e).slice(0, 60));
  result.audio = await fetch("http://localaudio.localhost/" + id).then((r) => (r.ok ? "ALLOWED" : r.status), String);
  result.report = await __TAURI_INTERNALS__.invoke("ytm_state", { state: {} }).then(() => "ok", String);
  return result;
})()`);
const { report, ...others } = refused;
check("the page can only report what is playing", report === "ok" && !Object.values(others).includes("ALLOWED"), refused);
console.log("      refusal text:", others.scan_music_folders, "|", others.audio);

// ---- Playing
await shell.eval(`document.getElementById("tab-ytm").click()`);
await chip("Off");
await preset("Flat");
await setBlend(false);
await ytm.send("Page.navigate", { url: SONG });
const playing = await until(async () => { const v = await video().catch(() => null); return v && !v.paused && v.t > 1 && !v.ad && v; }, 40);
if (!playing) await command("play");
await sleep(1000);
let now = await bar();
check("the song shows in the bottom bar", now.playing && now.source === "ytm" && now.title !== "Nothing playing" && now.art.startsWith("https://"), now);
check("without effects the sound is left alone", (await ytm.eval("__listen()")) === null);

await preset("Bass Boost");
await chip("Slowed + Reverb");
await sleep(1500);
const loud = [];
for (let i = 0; i < 8; i++) {
  loud.push(await ytm.eval("__listen()"));
  await sleep(200);
}
let v = await video();
check("EQ and reverb give real sound, not silence", loud.filter((l) => l?.rms > 0.001).length >= 6 && loud[0].engine === "running", loud);
check("slowed and deeper", v.rate === 0.9 && v.pitch === false, v);
check("no limit badge", (await bar()).note === false);

await command("seek", 30);
await sleep(1500);
v = await video();
check("seek works", v.t > 29 && v.t < 36, v);

// ---- Blend: a song stays at full volume to its end, and the next one follows
await setBlend(true);
const full = (await until(async () => { const x = await video(); return !x.paused && x.t > 25 && x; }, 5))?.volume;
await command("seek", v.duration - 8);
const title = (await bar()).title;
const volumes = [];
for (let i = 0, ending = v.duration - 10; i < 40; i++) {
  v = await video();
  if (volumes.length && v.t < ending) break; // the next song or an ad started
  if (v.t >= ending) volumes.push(Number(v.volume.toFixed(2)));
  await sleep(250);
}
check("the song stays at full volume up to its end", volumes.length > 5 && volumes.every((x) => Math.abs(x - full) < 0.05), { full, volumes });
const next = await until(async () => { const b = await bar(); return b.title !== title && b.playing && b; }, 20);
check("the next song starts by itself", next !== null, await bar());
await sleep(5500);
v = await video();
check("the next song is back at full volume, still slowed", v.rate === 0.9 && Math.abs(v.volume - full) < 0.25 && v.volume > 0.1, { v, full });
check("and it makes sound", await until(async () => (await ytm.eval("__listen()"))?.rms > 0.0005, 3), await ytm.eval("__listen()")); // songs have silent moments

// ---- Hand over between the tabs
await shell.eval(`document.getElementById("tab-local").click()`);
await sleep(600);
v = await video();
check("the music plays on while its tab is hidden", !v.paused, v);
await shell.eval(`(() => { const s = document.getElementById("search"); s.value = ""; s.oninput(); document.querySelector(".track:nth-child(1) .track-play").click(); })()`);
await sleep(700);
now = await bar();
check("starting a local song pauses YouTube Music", (await video()).paused && now.source === "local" && now.playing, now);
await command("play");
await sleep(1200);
now = await bar();
check("starting YouTube Music pauses the local song", !(await video()).paused && now.source === "ytm" && now.playing, now);

const before = (await bar()).title;
await shell.eval(`document.querySelector('button[title="Next"]').click()`);
check("the Next button works", await until(async () => (await bar()).title !== before, 15), before);
await shell.eval(`document.querySelector(".icon.big").click()`);
await sleep(800);
check("the Pause button works", (await video()).paused && !(await bar()).playing);
check("no errors in our own page", shell.logs.length === 0, shell.logs);
finish();
