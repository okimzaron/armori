// Checks the lyrics page of the small player in the running app. Run check_local.mjs
// first: it fills the library. The last part asks lrclib.net about public songs.
import { writeFileSync } from "node:fs";
import { connect, makeChecker, sleep } from "./cdp.mjs";

const shotPath = process.argv[2];
const { check, finish } = makeChecker();
const shell = await connect("localhost/");
const ytm = await connect("youtube.com");
await ytm.send("Page.enable");

const click = (selector) => shell.eval(`document.querySelector(${JSON.stringify(selector)}).click()`);
const pressChip = (name) => shell.eval(`[...document.querySelectorAll(".compact-tools .chip")].find((c) => c.textContent === "${name}").click()`);
const lyricsAreOpen = () => shell.eval(`[...document.querySelectorAll(".compact-tools .chip")].find((c) => c.textContent === "Lyrics").getAttribute("aria-pressed") === "true"`);
const pressInPanel =(name) => shell.eval(`[...document.querySelectorAll("#lyrics-panel button")].find((b) => b.textContent === "${name}")?.click()`);
const panel = () =>
  shell.eval(`(() => { const lines = [...document.querySelectorAll(".lyrics-text > *")]; const now = document.querySelector(".lyrics-text [aria-current]");
    const box = document.querySelector(".lyrics-text").getBoundingClientRect(), at = now?.getBoundingClientRect();
    return { count: lines.length, timed: lines[0]?.tagName === "BUTTON", first: lines[0]?.textContent, now: now?.textContent, inView: !!at && at.top >= box.top && at.bottom <= box.bottom }; })()`);
const until = async (test, seconds) => {
  for (let i = 0; i < seconds * 5; i++) {
    const value = await panel();
    if (test(value)) return value;
    await sleep(200);
  }
  return null;
};
const playLocal = (title) => shell.eval(`[...document.querySelectorAll(".track-play")].find((t) => t.textContent.includes("${title}")).click()`);
await shell.eval(`(() => { const real = window.fetch; window.asked = []; window.fetch = (url, ...rest) => { if (String(url).startsWith("https:")) window.asked.push(String(url)); return real(url, ...rest); }; })()`);

// ---- A local song with an .lrc file, and one without
await click("#tab-local");
await sleep(300);
await playLocal("Low tone");
await click("#pop-out");
await sleep(700);
// The app remembers an open panel, and a press would close it.
if (!(await lyricsAreOpen())) await pressChip("Lyrics");
const first =await until((p) => p.now === "First line", 6);
check("a line lights up when it is sung", first?.count === 6 && first.inView, await panel());
check("the next line follows", (await until((p) => p.now === "Second line", 5)) !== null, await panel());
await pressInPanel("Last line");
check("a click on a line plays from there", (await until((p) => p.now === "Last line" && p.inView, 3)) !== null, await panel());
check("a song with its own lyrics is not looked up online", (await shell.eval("window.asked.length")) === 0, await shell.eval("window.asked"));
if (shotPath) writeFileSync(shotPath.replace(".png", "-local.png"), await shell.screenshot());

await click(".pop-in");
await sleep(700);
await playLocal("High tone");
await click("#pop-out");
const none = await until((p) => p.first?.includes("No lyrics found"), 12);
check("a song without lyrics is looked up by itself, with no question first", none !== null && (await shell.eval("window.asked.length")) > 0, await panel());

// ---- YouTube Music
await ytm.send("Page.navigate", { url: "https://music.youtube.com/watch?v=dQw4w9WgXcQ" });
let video;
for (let i = 0; i < 120; i++) {
  video = await ytm.eval(`(() => { const v = document.querySelector("video"); return v && { t: v.currentTime, paused: v.paused, duration: v.duration, state: v.readyState, src: !!v.src, error: v.error?.message, ad: !!document.querySelector(".ad-showing") }; })()`).catch(() => null);
  if (video && !video.ad && video.t > 1 && video.duration > 150) break;
  if (i % 12 === 8 && video?.paused) await shell.eval(`__TAURI_INTERNALS__.invoke("ytm_transport", { action: "play", value: null })`);
  await sleep(500);
}
check("the YouTube song plays", video?.duration > 150 && video.t > 1, video);
check("the bar and the lyrics go over to it, and the local song stops", await shell.eval(`document.body.dataset.source === "ytm"`), await panel());
// Until YouTube tells the length of the song, the lyrics have no times and take no clicks.
const found = await until((p) => p.count > 20 && p.timed, 15);
check("lyrics are found online by themselves", found !== null, await panel());
check("nothing but the lyrics is in the panel", (await shell.eval(`document.getElementById("lyrics-panel").children.length`)) === 1);
const asked = await shell.eval("window.asked");
check("only the title and the artist are sent", asked.length > 0 && asked.every((url) => [...new URL(url).searchParams.keys()].every((key) => ["track_name", "artist_name", "q"].includes(key))), asked);
await shell.eval(`[...document.querySelectorAll(".lyrics-text button")].find((b) => b.textContent.includes("gonna give you up"))?.click()`);
const chorus = await until((p) => /never gonna give you up/i.test(p.now ?? "") && p.inView, 5);
check("the right line lights up in the YouTube song", chorus !== null, await panel());
if (shotPath) writeFileSync(shotPath.replace(".png", "-online.png"), await shell.screenshot());

// How late does a line light up? Compare with the player's own clock.
const wrong = [];
for (let i = 0; i < 20; i++) {
  await sleep(300);
  const [bar, real] = await Promise.all([shell.eval(`Number(document.querySelector(".progress input").value)`), ytm.eval(`document.querySelector("video").currentTime`)]);
  wrong.push(Math.abs(bar - real));
}
check("the lyrics stay with the song, within a second", Math.max(...wrong) < 1, wrong);
console.log(`      furthest off: ${Math.max(...wrong).toFixed(2)} s`);

await shell.eval(`__TAURI_INTERNALS__.invoke("ytm_transport", { action: "pause", value: null })`);
await pressChip("Lyrics");
await sleep(400);
const before = await shell.eval("window.asked.length");
await playLocal("Short tone");
await sleep(1500);
check("with the lyrics closed, nothing is looked up", (await shell.eval("window.asked.length")) === before, await shell.eval("window.asked"));
await click(".pop-in");
await sleep(700);
finish();
