// Checks playlists, "Play next", shuffle and repeat buttons, and Windows' media controls.
//   node tools/check_lists.mjs <folder from make_test_songs.mjs> [screenshot.png]
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { connect, makeChecker, sleep } from "./cdp.mjs";

const [folder, shotPath] = process.argv.slice(2);
const { check, finish } = makeChecker();
const page = await connect("localhost/");
const run = (code) => page.eval(`(() => { ${code} })()`);
const title = () => run(`return document.querySelector(".title strong").textContent`);
const names = () => run(`return [...document.querySelectorAll(".track-names span")].map((e) => e.textContent)`);
const openList = (name) => run(`document.querySelector('#lists .side-name[title="${name}"]').click()`);
const count = (name) => run(`return Number(document.querySelector('#lists .side-name[title="${name}"] small').textContent)`);
const menu = async (song, item) => {
  await run(`document.querySelector('.more[aria-label="More for ${song}"]').click()`);
  await run(`[...document.querySelectorAll("#track-menu button")].find((b) => b.textContent === ${JSON.stringify(item)}).click()`);
};
const windows = (press) => {
  const script = fileURLToPath(new URL("./media_keys.ps1", import.meta.url));
  const args = ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", script, "-Song", "1 Low tone", ...(press ? ["-Press", press] : [])];
  return execFileSync("powershell", args, { encoding: "utf8" }).trim();
};

await page.eval(`__TAURI_INTERNALS__.invoke("save_playlists", { playlists: [], ytmSongs: [] })`);
await page.eval(`__TAURI_INTERNALS__.invoke("scan_music_folders", { folders: [${JSON.stringify(folder)}] })`);
await page.eval(`localStorage.setItem("settings", JSON.stringify({ tab: "local" }))`);
await page.send("Page.reload");
await sleep(1500);

await run(`const f = document.getElementById("new-playlist"); f.elements.name.value = "Late night"; f.requestSubmit();`);
await openList("All songs");
await menu("3 High tone", "Add to Late night");
await menu("1 Low tone", "Add to Late night");
await openList("Late night");
check("a playlist keeps its own order", String(await names()) === "3 High tone,1 Low tone", await names());
await page.send("Page.reload");
await sleep(1500);
check("the playlist is still there after a restart", (await count("Late night")) === 2);
await openList("Late night");
await menu("3 High tone", "Remove from this playlist");
check("a song can be removed from it", String(await names()) === "1 Low tone", await names());

await openList("All songs");
await run(`document.querySelector(".track-play").click()`);
await sleep(600);
check("Up next counts the queue", (await count("Up next")) === 3, await count("Up next"));
await menu("4 Short tone", "Play next");
await openList("Up next");
check("Play next puts the song first", (await names())[0] === "4 Short tone", await names());
if (shotPath) writeFileSync(shotPath, await page.screenshot());

check("Windows shows the song", /^Playing \| 1 Low tone \|.*cover: True$/.test(windows()), windows());
let answer = windows("toggle");
check("the play/pause media key pauses", answer.startsWith("Paused") && (await run(`return document.querySelector(".icon.big").title`)) === "Play", answer);
answer = windows("next");
check("the next media key works", answer.includes("4 Short tone") && (await title()) === "4 Short tone", answer);
await run(`const b = document.querySelector(".icon.big"); if (b.title === "Pause") b.click();`);

await page.eval(`__TAURI_INTERNALS__.invoke("save_playlists", { playlists: [], ytmSongs: [] })`);
check("no page errors", page.logs.length === 0, page.logs);
finish();
