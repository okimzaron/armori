// Checks a playlist with local and YouTube songs in the running app. Run
// check_local.mjs first: it fills the library.
//   node tools/check_mix.mjs [screenshot.png]
import { writeFileSync } from "node:fs";
import { connect, makeChecker, sleep } from "./cdp.mjs";

const shotPath = process.argv[2];
const FIRST = "fJ9rUzIMcZQ", SECOND = "9bZkp7q19f0";
const { check, finish } = makeChecker();
const shell = await connect("localhost/");
const ytm = await connect("youtube.com");
await shell.send("Page.enable");

const run = (code) => shell.eval(`(() => { ${code} })()`);
const command = (action, value = null) => shell.eval(`__TAURI_INTERNALS__.invoke("ytm_transport", { action: "${action}", value: ${JSON.stringify(value)} })`);
const bar = () =>
  run(`return { title: document.querySelector(".title strong").textContent, playing: document.querySelector(".icon.big").title === "Pause", at: Number(document.querySelector(".progress input").value),
    notice: document.querySelector(".notice").textContent, canAdd: !document.querySelector(".add-to select").disabled }`);
const video = () => ytm.eval(`(() => { const v = document.querySelector("video"), p = document.querySelector("#movie_player");
  return v && { id: p.getVideoData?.().video_id, t: v.currentTime, paused: v.paused, duration: v.duration, ad: p.classList.contains("ad-showing") }; })()`).catch(() => null);
const until = async (test, seconds) => {
  for (let i = 0; i < seconds * 5; i++) {
    const value = await test();
    if (value) return value;
    await sleep(200);
  }
  return null;
};
/** Waits through an ad: until this YouTube song itself plays. */
const plays = (id) => until(async () => { const v = await video(); return v?.id === id && !v.ad && !v.paused && v.t > 0.3 && v.duration > 0 && v; }, 45);
const openList = (name) => run(`document.querySelector('#lists .side-name[title="${name}"]').click()`);
const row = (title) => run(`[...document.querySelectorAll(".track-play")].find((t) => t.textContent.includes(${JSON.stringify(title)})).click()`);
const names = () => run(`return [...document.querySelectorAll(".track-names span")].map((e) => e.textContent)`);
const addTo = (value) => run(`const s = document.querySelector(".add-to select"); s.value = ${JSON.stringify(value)}; s.dispatchEvent(new Event("change"));`);
const press = (title) => run(`document.querySelector('#bar button[title="${title}"]').click()`);
const toEnd = async () => { const v = await video(); await command("seek", v.duration - 3); };

await shell.eval(`__TAURI_INTERNALS__.invoke("save_playlists", { playlists: [], ytmSongs: [] })`);
await run(`localStorage.setItem("settings", JSON.stringify({ tab: "local" }))`);
await shell.send("Page.reload");
await sleep(1500);

// ---- Making the playlist: local, YouTube, YouTube, local
const added = [];
await row("Short tone");
await until(async () => (await bar()).canAdd, 5);
await addTo("new");
added.push((await bar()).notice);
for (const id of [FIRST, SECOND]) {
  await command("song", id);
  await plays(id);
  await until(async () => (await bar()).canAdd, 10);
  await sleep(600);
  await addTo("list My mix");
  added.push((await bar()).notice);
}
await command("song", null);
await row("Low tone");
await until(async () => (await bar()).title === "1 Low tone", 5);
await addTo("list My mix");
await addTo("list My mix");
added.push((await bar()).notice);
check("the add button takes both kinds of songs, and none twice", String(added) === "Added to My mix,Added to My mix,Added to My mix,Already in My mix", added);
await shell.send("Page.reload");
await sleep(1500);
await openList("My mix");
const songs = await names();
check("the playlist is still there after a restart, in order", songs.length === 4 && songs[0] === "4 Short tone" && songs[3] === "1 Low tone" && songs[1].includes("Bohemian"), songs);
if (shotPath) writeFileSync(shotPath, await shell.screenshot());

// ---- Playing it, with the YouTube page out of sight
await row("Short tone");
await sleep(800);
check("the local song plays, and YouTube is quiet", (await bar()).title === "4 Short tone" && (await video()).paused, await bar());
let v = await plays(FIRST); // the short tone lasts 5 seconds
let now = await bar();
check("the YouTube song follows by itself", v !== null && now.playing && now.title === songs[1], now);
check("shuffle and repeat stay in reach", await run(`return getComputedStyle(document.querySelector('.icon.local-only')).visibility === "visible"`));
await press("Pause");
await sleep(700);
check("pause works on it", (await video()).paused && !(await bar()).playing, await bar());
await press("Play");
await sleep(700);
check("and play", !(await video()).paused, await video());

await toEnd();
v = await plays(SECOND);
now = await bar();
check("the next YouTube song follows, and not YouTube's own pick", v !== null && now.title === songs[2], [now, v]);
await toEnd();
const back = await until(async () => { const b = await bar(); return b.title === "1 Low tone" && b.playing && b.at > 0.5 && b; }, 12);
check("then the local song again", back !== null, await bar());
await sleep(4000);
v = await video();
check("and YouTube stays quiet under it", v.paused && v.id === SECOND, v);

await press("Previous"); // later than 3 seconds: back to the start of the song
await sleep(300);
await press("Previous");
await plays(SECOND);
await sleep(2500);
v = await video();
check("Previous goes back to a YouTube song, from its start", v.id === SECOND && v.t > 1 && v.t < 10 && (await bar()).title === songs[2], [v, await bar()]);
await press("Next");
await sleep(1000);
check("Next goes on to the local one", (await bar()).title === "1 Low tone" && (await video()).paused, await bar());
await press("Next");
await sleep(1000);
check("after the last song everything stops", !(await bar()).playing && (await video()).paused, await bar());

// ---- Repeat one, also for a YouTube song
const repeat = (title) => until(async () => (await run(`return document.querySelectorAll("#bar .local-only")[1].title`)) === title || void (await run(`document.querySelectorAll("#bar .local-only")[1].click()`)), 3);
await repeat("Repeats this song");
await row(songs[2]);
await plays(SECOND);
await toEnd();
await sleep(6000);
v = await video();
check("repeat one starts the YouTube song again", v.id === SECOND && !v.paused && v.t > 0.5 && v.t < 10, v);
await repeat("Repeat is off");

// ---- Picking something in the page itself ends our queue
await row(songs[1]);
await plays(FIRST);
await ytm.eval(`document.querySelector("ytmusic-app").dispatchEvent(new CustomEvent("yt-navigate", { bubbles: true, composed: true, detail: { endpoint: { watchEndpoint: { videoId: "dQw4w9WgXcQ" } } } }))`);
await plays("dQw4w9WgXcQ");
await sleep(500);
check("a song picked in YouTube Music takes over", (await run("return document.body.dataset.source")) === "ytm" && (await bar()).title.includes("Never Gonna"), await bar());
await command("pause");

// ---- A YouTube song that does not exist is skipped
const [low] = await shell.eval(`__TAURI_INTERNALS__.invoke("load_library_state").then((l) => l.tracks.filter((t) => t.title === "1 Low tone").map((t) => t.id))`);
const gone = { videoId: "AAAAAAAAAAA", title: "Gone song", artist: "", artworkUrl: "", durationMs: 1000 };
await shell.eval(`__TAURI_INTERNALS__.invoke("save_playlists", { playlists: [{ name: "Gaps", trackIds: ["yt:AAAAAAAAAAA", "${low}"] }], ytmSongs: [${JSON.stringify(gone)}] })`);
await shell.send("Page.reload");
await sleep(1500);
await openList("Gaps");
await row("Gone song");
check("a YouTube song that is gone is skipped", (await until(async () => { const b = await bar(); return b.title === "1 Low tone" && b.playing; }, 22)) !== null, await bar());
await press("Pause");

await shell.eval(`__TAURI_INTERNALS__.invoke("save_playlists", { playlists: [], ytmSongs: [] })`);
check("no page errors", shell.logs.length === 0, shell.logs);
finish();
