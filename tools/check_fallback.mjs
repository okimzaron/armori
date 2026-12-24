// Checks what happens if YouTube Music ever stops giving sound to the effects:
// the app must notice, go back to plain playback and say so. The silence is faked.
import { connect, makeChecker, sleep } from "./cdp.mjs";

const { check, finish } = makeChecker();
const shell = await connect("localhost/");
const ytm = await connect("youtube.com");
await ytm.send("Page.enable");
await ytm.send("Page.addScriptToEvaluateOnNewDocument", {
  source: `AnalyserNode.prototype.getFloatTimeDomainData = (samples) => samples.fill(0);
    const real = AudioContext.prototype.createMediaElementSource;
    AudioContext.prototype.createMediaElementSource = function (video) { window.__effectsUsed = true; return real.call(this, video); };`,
});
await shell.eval(`document.getElementById("tab-ytm").click()`);
await shell.eval(`(() => { const s = document.querySelector("#fx-panel select"); s.value = "Bass Boost"; s.dispatchEvent(new Event("change")); })()`);
await ytm.send("Page.navigate", { url: "https://music.youtube.com/watch?v=dQw4w9WgXcQ" });

const look = () => ytm.eval(`({ blocked: sessionStorage.getItem("player-bridge-webaudio-blocked"), used: !!window.__effectsUsed, url: location.href,
  paused: document.querySelector("video")?.paused, t: document.querySelector("video")?.currentTime })`).catch(() => null);
let state = null;
let sawEffects = false;
for (let i = 0; i < 90; i++) {
  await sleep(500);
  state = await look();
  if (state?.used) sawEffects = true;
  if (state?.blocked && !state.used && state.paused === false && state.t > 1) break;
}
check("the effects were in use first", sawEffects, state);
check("after silence the page reloads and plays without them", state?.blocked === "1" && !state.used && state.paused === false, state);
check("on the same song", state?.url.includes("dQw4w9WgXcQ"), state?.url);
check("the EQ panel says so", await shell.eval(`!document.querySelector(".note").hidden`));
await ytm.eval(`document.querySelector("video").pause(); sessionStorage.removeItem("player-bridge-webaudio-blocked")`);
finish();
