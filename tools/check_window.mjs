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
await shell.eval(`document.getElementById("pop-out").click()`);
await sleep(800);
const small = await size(shell);
check("the small player opens", small[0] < full[0] && small[1] < full[1] && small[0] >= 378 && small[1] >= 138, small);
const outside = () => shell.eval(`[...document.querySelectorAll("footer button, footer input, footer strong")].filter((e) => e.offsetParent)
  .filter((e) => { const r = e.getBoundingClientRect(); return r.right > innerWidth + 1 || r.bottom > innerHeight + 1 || r.left < -1 || r.top < -1; }).map((e) => e.textContent || e.className)`);
for (const [width, height] of [[380, 140], [700, 160], [380, 420], [900, 700]]) {
  await shell.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
  await sleep(300);
  const out = await outside();
  check(`everything fits at ${width} x ${height}`, out.length === 0, out);
  if (shotPath) writeFileSync(shotPath.replace(".png", `-${width}x${height}.png`), await shell.screenshot());
}
await shell.send("Emulation.clearDeviceMetricsOverride");
await sleep(300);
await shell.eval(`document.querySelector(".pop-in").click()`);
await sleep(1000);
check("pop in brings the old size back", String(await size(shell)) === String(full) && String(await size(ytm)) === String(ytmSize), [full, await size(shell), ytmSize, await size(ytm)]);

const wide = (await size(ytm))[0];
await shell.eval(`document.getElementById("fx-button").click()`);
await sleep(600);
check("the YouTube page makes room for the EQ panel", Math.abs(Math.abs((await size(ytm))[0] - wide) - 320) <= 2, [wide, await size(ytm)]);

await ytm.eval(`document.querySelector('a[href*="accounts.google.com"], ytmusic-guide-signin-promo-renderer a, .sign-in-link').click()`);
await sleep(5000);
ytm = await connect("accounts.google", 10000).catch(() => null);
const signIn = ytm && (await ytm.eval(`({ host: location.host, text: document.body.innerText.slice(0, 200), field: !!document.querySelector("#identifierId"), bridge: typeof window.__playerBridge })`));
check("Google's sign-in page opens in the tab, without our script", signIn?.field && signIn.bridge === "undefined", signIn);
await shell.eval(`__TAURI_INTERNALS__.invoke("ytm_transport", { action: "reload", value: null })`);
await sleep(2500);
check("reload goes back to YouTube Music", (await connect("music.youtube.com", 8000).catch(() => null)) !== null);
finish();
