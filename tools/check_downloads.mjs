// Checks "Save as MP3" in the running app, with a small web server on this computer.
// The first run also gets the tools (166 MB) when the data folder has none.
import { createReadStream, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { connect, makeChecker, sleep } from "./cdp.mjs";

const [songs, shotPath] = process.argv.slice(2);
if (!songs) throw new Error("Give the folder of make_test_songs.mjs");
const song = `${songs}/1 Low tone.wav`;
const { check, finish } = makeChecker();

// ---- The web server: a song, a song that never ends, and nothing else
const asked = [];
const server = createServer((request, reply) => {
  asked.push(request.url);
  const head = { "Content-Type": "audio/wav", "Content-Length": statSync(song).size };
  if (request.url.startsWith("/My%20own%20song.wav")) {
    reply.writeHead(200, head);
    createReadStream(song).pipe(reply);
  } else if (request.url === "/slow.wav") {
    reply.writeHead(200, head);
    const drip = setInterval(() => reply.write(Buffer.alloc(2000)), 100);
    reply.on("close", () => clearInterval(drip));
  } else {
    reply.writeHead(404);
    reply.end();
  }
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const site = `http://127.0.0.1:${server.address().port}`;

const shell = await connect("localhost/");
const until = async (test, seconds = 20) => {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await sleep(200)) if (await test()) return true;
  return false;
};
const library = () => shell.eval(`__TAURI_INTERNALS__.invoke("load_library_state")`);
const visible = () => shell.eval(`document.getElementById("save-panel").offsetHeight > 100`);
const save = (text) =>
  shell.eval(`(() => { const form = document.querySelector("#save-panel form"); form.querySelector("input").value = ${JSON.stringify(text)};
    form.querySelector("input").dispatchEvent(new Event("input")); form.requestSubmit(); })()`);
const rows = () =>
  shell.eval(`[...document.querySelectorAll(".save")].map((row) => ({ name: row.querySelector("strong").textContent, text: row.querySelector("small").textContent,
    button: row.querySelector("button").textContent, moving: !row.querySelector("progress").hidden }))`);
const press = (row) => shell.eval(`document.querySelectorAll(".save button")[${row}].click()`);
const ended = (seconds) => until(async () => !(await rows())[0].moving, seconds);
const shot = async (name) => shotPath && writeFileSync(shotPath.replace(".png", `-${name}.png`), await shell.screenshot());

const before = await library();

// ---- The panel
await shell.eval(`document.getElementById("tab-ytm").click()`);
if (!(await visible())) await shell.eval(`document.querySelector(".right .save-button").click()`);
await sleep(500);
check("the button in the bottom bar opens it, ready to paste", (await visible()) && (await shell.eval(`document.activeElement.placeholder === "Paste a link"`)));
check("it says what may be saved", await shell.eval(`document.getElementById("save-panel").textContent.includes("yours or that you have permission to download")`));
await save("hello");
check("words that are no link start nothing", (await rows()).length === 0);

// ---- A song, from the link to the sound
await save(`${site}/My%20own%20song.wav`);
await sleep(300);
await shot("busy");
await ended(600);
const saved = (await rows())[0];
check("a song is saved", saved.text === "Saved" && saved.button === "Play" && saved.name === "My own song", saved);
const track = (await library()).tracks.find((one) => one.title === "My own song");
check("it is in Local Music by itself", !!track, (await library()).folders);
const bytes = track && readFileSync(track.path);
check("as a real MP3 at 320K", bytes?.subarray(0, 3).toString() === "ID3" && Math.abs(bytes.length / (track.durationMs / 1000) - 40000) < 4000, [track, bytes?.length]);
await press(0);
check("Play plays it", await until(() => shell.eval(`document.querySelector("#bar .title strong").textContent === "My own song" && document.querySelector("#bar .big").title === "Pause"
  && document.querySelector("#bar time").textContent !== "0:00"`)));
await shell.eval(`document.querySelector("#bar .big").click()`);

// ---- What it refuses, and stopping
const count = asked.length;
await save("https://music.youtube.com/browse/MPREb_1");
await ended();
check("an album page of YouTube Music is refused", (await rows())[0].text.includes("not one song"), await rows());
await save("https://www.youtube.com/playlist?list=PL1");
await ended();
check("a whole playlist is refused", (await rows())[0].text.includes("whole playlist"), await rows());

await save(`${site}/slow.wav ${site}/My%20own%20song.wav?2`);
await until(() => asked.includes("/slow.wav"));
await sleep(1500);
await shot("line");
const [second, first] = await rows();
check("two links go one after the other", second.text === "Waiting" && first.text.startsWith("Downloading"), [first, second]);
await press(0);
check("a waiting one can be stopped", (await rows())[0].text === "Stopped", await rows());
await press(1);
check("a running one too", await until(async () => (await rows())[1].text === "Stopped", 5), await rows());
check("and the stopped one never started", !asked.some((url) => url.endsWith("?2")) && asked.length > count, asked);
await save(`${site}/gone.wav`);
await ended(90);
const gone = (await rows())[0];
check("a dead link says so in plain words", gone.text.includes("gone") && gone.button === "Try again", gone);
await shot("list");

// ---- One drawer at a time, and the small player
const eq = () => shell.eval(`document.getElementById("fx-panel").offsetHeight > 100`);
await shell.eval(`document.getElementById("fx-button").click()`);
check("the EQ takes its place", (await eq()) && !(await visible()));
await shell.eval(`document.querySelector(".right .save-button").click()`);
check("and gives it back", !(await eq()) && (await visible()));
for (const width of [820, 1000, 1300]) {
  await shell.send("Emulation.setDeviceMetricsOverride", { width, height: 560, deviceScaleFactor: 1, mobile: false });
  await shell.eval(`document.getElementById("tab-local").click()`);
  await sleep(300);
  const cut = await shell.eval(`(() => { const box = document.querySelector(".controls").getBoundingClientRect();
    return [...document.querySelectorAll(".right > *")].filter((e) => e.offsetWidth).filter((e) => { const r = e.getBoundingClientRect();
      return r.left < box.right - 1 || r.right > innerWidth + 1; }).map((e) => e.className); })()`);
  check(`the bottom bar has room for the button at ${width}`, cut.length === 0, cut);
  await shot(`full-${width}`);
}
await shell.send("Emulation.clearDeviceMetricsOverride");
await shell.eval(`document.querySelector(".right .save-button").click()`);
check("the same button closes it", !(await visible()));

await shell.eval(`document.getElementById("pop-out").click()`);
await sleep(800);
await shell.eval(`document.querySelector(".compact-tools .save-button").click()`);
await sleep(800);
check("it also opens in the small player", await visible());
await shot("small");
await shell.eval(`document.querySelector(".compact-tools .save-button").click()`);
await sleep(500);
await shell.eval(`document.querySelector(".pop-in").click()`);
await sleep(800);

// ---- Leave everything as it was
// The player lets go of the saved song before its file goes away.
await shell.eval(`document.getElementById("tab-local").click(); document.querySelector(".track-play").click()`);
await until(() => shell.eval(`document.querySelector("#bar .title strong").textContent !== "My own song"`));
await shell.eval(`document.querySelector("#bar .big").click()`);
if (track) rmSync(track.path);
await shell.eval(`__TAURI_INTERNALS__.invoke("scan_music_folders", { folders: ${JSON.stringify(before.folders)} })`);
await shell.send("Page.reload"); // or else the page still lists the song, and gets it ready to play later
await sleep(1500);
check("the test song is gone from the list", await shell.eval(`!document.body.textContent.includes("My own song")`));
const errors = shell.logs.filter((line) => line.startsWith("exception"));
check("no errors in the page", errors.length === 0, errors);
finish();