// Checks a start without a window (armori.exe --background), the way Xenith starts it.
//   node tools/check_hidden.mjs <process id> <path of tray.ps1> [playlist | play]
// "playlist" needs a playlist "Hidden mix" that starts with FIRST. "play" presses Play with nothing chosen.
// It never pretends that you clicked in a page, because the browser could then allow more than after a real start.
import { execFileSync } from "node:child_process";
import { connect, makeChecker, sleep } from "./cdp.mjs";

const [pid, tray, what = "playlist"] = process.argv.slice(2);
const FIRST = "fJ9rUzIMcZQ";
const { check, finish } = makeChecker();
const visible = () => execFileSync("powershell", ["-NoProfile", "-File", tray, pid, "visible"], { encoding: "utf8" }).trim() === "True";
const quietly = (app) => async (code) => {
  const { result } = await app.send("Runtime.evaluate", { expression: `(() => { ${code} })()`, awaitPromise: true, returnByValue: true, userGesture: false });
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description);
  return result.result.value;
};

check("there is no window", !visible());
const shell = quietly(await connect("localhost/", 30_000));
const ytm = quietly(await connect("youtube.com", 30_000));
const video = () => ytm(`const v = document.querySelector("video"), p = document.querySelector("#movie_player");
  return { page: document.readyState, seen: document.visibilityState, clicked: navigator.userActivation.hasBeenActive,
    ...(v && { id: p?.getVideoData?.().video_id, t: v.currentTime, paused: v.paused, duration: v.duration, ad: !!p?.classList.contains("ad-showing") }) }`).catch((error) => ({ error: String(error) }));
const bar = () => shell(`return { title: document.querySelector(".title strong").textContent, playing: document.querySelector(".icon.big").title === "Pause", notice: document.querySelector(".notice").textContent }`);

console.log("tab:", await shell(`return JSON.parse(localStorage.getItem("settings") ?? "{}").tab`));
await sleep(6000); // the page of YouTube Music gets time to load
console.log("before:", JSON.stringify(await video()));
const start = Date.now();
if (what === "playlist") {
  await shell(`document.querySelector('#lists .side-name[title="Hidden mix"]').click()`);
  await shell(`document.querySelector(".track-play").click()`);
} else {
  await shell(`document.querySelector('#bar .icon.big').click()`);
}

let now;
let shown = false;
let last = "";
for (let i = 0; i < 60; i++) {
  now = await video();
  if (i % 4 === 0) shown ||= visible();
  const step = now.ad ? "an ad" : now.duration > 0 ? (now.paused ? "loaded, paused" : "plays") : "nothing loaded";
  if (step !== last) console.log(`  ${((Date.now() - start) / 1000).toFixed(1)} s: ${step}`);
  last = step;
  if (now.t > 1 && !now.paused && !now.ad && now.duration > 0) break;
  await sleep(500);
}
const good = now.t > 1 && !now.paused && !now.ad;
if (what === "playlist") {
  check("a YouTube song plays without a window", good && now.id === FIRST, now);
  check("and the bar says so", (await bar()).playing, await bar());
}
console.log(`after ${((Date.now() - start) / 1000).toFixed(1)} s:`, JSON.stringify(now), JSON.stringify(await bar()));
if (what === "playlist") {
  const at = now.t;
  await sleep(4000);
  const later = await video();
  check("it keeps playing", later.t > at + 2.5, later);
}
check("the window never came up", !shown && !visible());
finish();
