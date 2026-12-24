// Checks the small player and Google's sign-in page in the running app.
import { writeFileSync } from "node:fs";
import { connect, makeChecker, sleep } from "./cdp.mjs";

const shotPath = process.argv[2];
const { check, finish } = makeChecker();
const shell = await connect("localhost/");
let ytm = await connect("youtube.com");
const size = (page) => page.eval("[innerWidth, innerHeight]");

await shell.eval(`document.getElementById("tab-ytm").click()`);
await sleep(500);
const full = await size(shell);
const ytmSize = await size(ytm);
await shell.eval(`document.getElementById("compact-button").click()`);
await sleep(800);
const small = await size(shell);
check("compact mode is small", Math.abs(small[0] - 380) <= 2 && Math.abs(small[1] - 140) <= 2, small);
const outside = await shell.eval(`[...document.querySelectorAll("footer button, footer input, footer strong")].filter((e) => e.offsetParent)
  .filter((e) => { const r = e.getBoundingClientRect(); return r.right > innerWidth + 1 || r.bottom > innerHeight + 1 || r.left < -1 || r.top < -1; }).map((e) => e.textContent || e.className)`);
check("everything fits in it", outside.length === 0, outside);
if (shotPath) writeFileSync(shotPath, await shell.screenshot());
await shell.eval(`[...document.querySelectorAll(".compact-tools .chip")].at(-1).click()`);
await sleep(1000);
check("expand brings the old size back", String(await size(shell)) === String(full) && String(await size(ytm)) === String(ytmSize), [full, await size(shell), ytmSize, await size(ytm)]);

const wide = (await size(ytm))[0];
await shell.eval(`document.getElementById("fx-button").click()`);
await sleep(600);
check("the YouTube page makes room for the FX panel", Math.abs(Math.abs((await size(ytm))[0] - wide) - 320) <= 2, [wide, await size(ytm)]);

await ytm.eval(`document.querySelector('a[href*="accounts.google.com"], ytmusic-guide-signin-promo-renderer a, .sign-in-link').click()`);
await sleep(5000);
ytm = await connect("accounts.google", 10000).catch(() => null);
const signIn = ytm && (await ytm.eval(`({ host: location.host, text: document.body.innerText.slice(0, 200), field: !!document.querySelector("#identifierId"), bridge: typeof window.__playerBridge })`));
check("Google's sign-in page opens in the tab, without our script", signIn?.field && signIn.bridge === "undefined", signIn);
await shell.eval(`__TAURI_INTERNALS__.invoke("ytm_transport", { action: "reload", value: null })`);
await sleep(2500);
check("reload goes back to YouTube Music", (await connect("music.youtube.com", 8000).catch(() => null)) !== null);
finish();
