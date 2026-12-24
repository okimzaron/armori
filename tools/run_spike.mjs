// Runs the Milestone 0 probe on a public song. Start the app in test mode first
// (see README, "Testing").
import { readFileSync, writeFileSync } from "node:fs";
import { connect, sleep } from "./cdp.mjs";

const song = process.argv[2] ?? "https://music.youtube.com/watch?v=dQw4w9WgXcQ";
const shotPath = process.argv[3];

let page = await connect("youtube.com");
console.log("page:", page.url);
await page.send("Page.navigate", { url: song });
await sleep(9000);

const look = () =>
  page.eval(`(() => {
    const v = document.querySelector("video");
    return { url: location.href, title: document.title,
      session: navigator.mediaSession.metadata && { title: navigator.mediaSession.metadata.title, artist: navigator.mediaSession.metadata.artist },
      video: v && { t: v.currentTime, paused: v.paused, muted: v.muted, volume: v.volume, ready: v.readyState, src: v.currentSrc.slice(0, 40), drm: !!v.mediaKeys } };
  })()`);
console.log("before:", JSON.stringify(await look(), null, 1));
await page.eval(`document.querySelector("video")?.play().catch(String)`);
await sleep(4000);
console.log("playing:", JSON.stringify(await look(), null, 1));
if (shotPath) writeFileSync(shotPath, await page.screenshot());

const probe = readFileSync(new URL("./ytm_spike.js", import.meta.url), "utf8");
console.log("probe:", JSON.stringify(await page.eval(probe), null, 1));
page.close();
