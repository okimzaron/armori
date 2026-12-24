// Checks our buttons in YouTube's top bar, the small player and Google's sign-in
// page in the running app.
import { writeFileSync } from "node:fs";
import { connect, makeChecker, sleep } from "./cdp.mjs";

const shotPath = process.argv[2];
const { check, finish } = makeChecker();
const shell = await connect("localhost/");
let ytm = await connect("youtube.com");
const size = (page) => page.eval("[innerWidth, innerHeight]");

const until = async (test) => {
  for (let i = 0; i < 40; i++) {
    if (await test()) return true;
    await sleep(250);
  }
  return false;
};

await shell.eval(`document.getElementById("tab-ytm").click()`);

// ---- Our buttons in YouTube's own top bar
const header = () => shell.eval(`document.querySelector("header").offsetHeight > 0`);
const eqOpen = () => shell.eval(`!document.getElementById("fx-panel").hidden`);
const tab = () => shell.eval(`document.querySelector('nav [aria-selected="true"]').textContent`);
const press = (label) =>
  ytm.eval(`[...document.getElementById("armori-tools").shadowRoot.querySelectorAll("button")].find((b) => (b.ariaLabel ?? b.textContent) === "${label}").click()`);
check("our buttons are in YouTube's bar, and our own header is gone", (await until(() => ytm.eval(`!!document.getElementById("armori-tools")`))) && (await until(async () => !(await header()))));
for (const width of [500, 640, 730, 1040, 1920]) {
  await ytm.send("Emulation.setDeviceMetricsOverride", { width, height: 600, deviceScaleFactor: 1, mobile: false });
  await sleep(500);
  const cut = await ytm.eval(`[...document.querySelectorAll("#right-content > *, ytmusic-search-box")].filter((e) => { const r = e.getBoundingClientRect();
    return r.width && (r.right > document.documentElement.clientWidth + 1 || r.left < 0); }).map((e) => e.id || e.className)`);
  check(`YouTube's bar has room for them at ${width}`, cut.length === 0, cut);
}
await ytm.send("Emulation.clearDeviceMetricsOverride");
await sleep(500);
const eqBefore = await eqOpen();
await press("EQ");
check("EQ in that bar opens and closes the panel", (await until(async () => (await eqOpen()) !== eqBefore)) && (await press("EQ"), await until(async () => (await eqOpen()) === eqBefore)));
await press("Local");
check("Local goes to the local songs, with our own header", (await until(async () => (await tab()) === "Local")) && (await header()));
await shell.eval(`document.getElementById("tab-ytm").click()`);
check("and YouTube goes back", (await tab()) === "YouTube" && !(await header()));
await ytm.eval(`document.getElementById("right-content").id = "gone"; document.getElementById("armori-tools").remove()`);
check("our header comes back when YouTube's bar is not there", await until(header));
await ytm.eval(`document.getElementById("gone").id = "right-content"`);
check("and goes away again", await until(async () => !(await header())));

const full = await size(shell);
const ytmSize = await size(ytm);
await shell.eval(`document.getElementById("pop-out").click()`);
await sleep(800);
const small = await size(shell);
check("the small player opens", small[0] < full[0] && small[1] < full[1] && small[0] >= 378 && small[1] >= 138, small);
const outside = () => shell.eval(`[...document.querySelectorAll("footer button, footer input, footer strong")].filter((e) => e.offsetParent)
  .filter((e) => { const r = e.getBoundingClientRect(), box = document.querySelector("footer").getBoundingClientRect();
    return r.right > box.right + 1 || r.bottom > box.bottom + 1 || r.left < box.left - 1 || r.top < box.top - 1; }).map((e) => e.textContent || e.className)`);
const fits = async (name, sizes) => {
  for (const [width, height] of sizes) {
    await shell.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
    await sleep(300);
    const out = await outside();
    check(`${name} fits at ${width} x ${height}`, out.length === 0, out);
    if (shotPath) writeFileSync(shotPath.replace(".png", `-${name.replaceAll(" ", "-")}-${width}x${height}.png`), await shell.screenshot());
  }
  await shell.send("Emulation.clearDeviceMetricsOverride");
  await sleep(300);
};
await fits("the small player", [[380, 140], [700, 160], [380, 420], [900, 700]]);

// ---- The EQ and the lyrics in the small player
const chip = (name) => shell.eval(`[...document.querySelectorAll(".compact-tools .chip")].find((c) => c.textContent === "${name}").click()`);
const shown = (id) => shell.eval(`document.getElementById("${id}").offsetHeight > 100`);
await chip("EQ");
await sleep(600);
const withEq = await size(shell);
check("the EQ opens in the small player, which makes room for it", (await shown("fx-panel")) && withEq[1] > small[1] + 200 && withEq[0] === small[0], withEq);
await fits("the player with EQ", [[380, 360], [380, 560], [900, 700], [1920, 1080]]);
await chip("Lyrics");
await sleep(400);
check("the lyrics take the place of the EQ", (await shown("lyrics-panel")) && !(await shown("fx-panel")), await size(shell));
await chip("Lyrics");
await sleep(600);
check("closing it brings the small size back", String(await size(shell)) === String(small), [small, await size(shell)]);

// ---- Full screen
const wholeScreen = () => shell.eval("innerWidth === screen.width && innerHeight === screen.height");
await shell.eval(`document.querySelector("button.full-screen").click()`);
await sleep(900);
check("full screen fills the whole screen", await wholeScreen(), [await size(shell), await shell.eval("[screen.width, screen.height]")]);
await fits("full screen", [[1280, 800], [1920, 1080], [2560, 1440], [1080, 1920]]);
await chip("Lyrics");
await sleep(500);
check("the lyrics open in full screen", (await wholeScreen()) && (await shown("lyrics-panel")));
await fits("full screen with lyrics", [[1280, 800], [1920, 1080], [2560, 1440], [1080, 1920]]);
await chip("Lyrics");
await sleep(400);
await shell.eval(`dispatchEvent(new KeyboardEvent("keydown", { code: "Escape" }))`);
await sleep(900);
check("Esc leaves full screen and brings the small size back", String(await size(shell)) === String(small), [small, await size(shell)]);
await shell.eval(`dispatchEvent(new KeyboardEvent("keydown", { code: "F11" }))`);
await sleep(900);
await shell.eval(`document.querySelector(".pop-in").click()`);
await sleep(1000);
check("pop in also works from full screen", String(await size(shell)) === String(full), [full, await size(shell)]);
await shell.eval(`document.getElementById("pop-out").click()`);
await sleep(1000);
check("the next pop out goes straight to full screen again", await wholeScreen(), await size(shell));
await shell.eval(`document.querySelector("button.full-screen").click()`);
await sleep(900);
check("and leaves it at the small size", String(await size(shell)) === String(small), [small, await size(shell)]);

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
check("and has our own header above it", await header());
await shell.eval(`__TAURI_INTERNALS__.invoke("ytm_transport", { action: "reload", value: null })`);
await sleep(2500);
check("reload goes back to YouTube Music", (await connect("music.youtube.com", 8000).catch(() => null)) !== null);
check("with our buttons in its bar again", await until(async () => !(await header())));
finish();
