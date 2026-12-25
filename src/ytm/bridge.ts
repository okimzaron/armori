// Runs inside the YouTube Music page. It reports what is playing, obeys the
// bottom bar, adds the effects to the page's own player, and puts our buttons in
// the page's top bar. It never touches the user's account, and never saves or
// copies any music.
//
// Vite packs this file into src-tauri/bridge/ytm_bridge.js.

import { echoOutLevels } from "../audio/blend.ts";
import { activeBlendSec, applySpeed, clampFxState, DEFAULT_FX, needsWebAudio, type FxState } from "../audio/fx.ts";
import { AudioRack } from "../audio/rack.ts";
import { LatePlayGuard, QuietEnding, SilenceWatch } from "./guards.ts";
import { isVideoId, type ToolButton, type YtmAction, type YtmState } from "./messages.ts";
import { BarTools } from "./tools.ts";

/** The parts of YouTube's own player that we use. All may be missing one day. */
interface YouTubePlayer extends HTMLElement {
  playVideo?(): void;
  pauseVideo?(): void;
  seekTo?(seconds: number, allowSeekAhead: boolean): void;
  setVolume?(percent: number): void;
  unMute?(): void;
  getVideoData?(): { video_id?: string };
  getPresentingPlayerType?(): number; // 2 while an ad plays
}

declare global {
  interface Window {
    __TAURI_INTERNALS__?: { invoke(command: string, args: unknown): Promise<unknown> };
    __playerBridge?: (action: YtmAction, value: unknown) => void;
  }
}

const TICK_MS = 250;
const BLEND_TICK_MS = 50;
const MIN_ECHO_SEC = 3;
const SONG_END_SEC = 0.4; // Stop this early, before YouTube goes on by itself.
const OPEN_SONG_MS = 2000;
const BLOCKED_KEY = "player-bridge-webaudio-blocked"; // kept until the app closes

function startBridge(): void {
  let video: HTMLVideoElement | null = null;
  let fx: FxState = DEFAULT_FX;
  let wantedVolume: number | null = null; // waits until YouTube's player exists
  let lastReport = "";

  const latePlay = new LatePlayGuard();
  const silence = new SilenceWatch();
  const quietEnding = new QuietEnding();
  const tools = new BarTools((button) => report({ press: button }));

  const player = () => document.querySelector<YouTubePlayer>("#movie_player");
  const isAd = () => player()?.classList.contains("ad-showing") || player()?.getPresentingPlayerType?.() === 2;

  // ---- YouTube Music tells the browser what "next" and "previous" do. Listen in.

  const mediaHandlers = new Map<MediaSessionAction, MediaSessionActionHandler | null>();
  const setActionHandler = MediaSession.prototype.setActionHandler;
  MediaSession.prototype.setActionHandler = function (action, handler) {
    mediaHandlers.set(action, handler);
    setActionHandler.call(this, action, handler);
  };

  function skip(action: "nexttrack" | "previoustrack", buttonSelector: string): void {
    const handler = mediaHandlers.get(action);
    if (handler) handler({ action });
    else document.querySelector<HTMLElement>(buttonSelector)?.click();
  }

  // ---- Effects

  let rack: AudioRack | null = null;
  let analyser: AnalyserNode | null = null;
  const connected = new WeakSet<HTMLVideoElement>();
  const isBlocked = () => sessionStorage.getItem(BLOCKED_KEY) !== null;

  /** Leads the sound through the effects chain, but only once it is needed. */
  function connectRack(): void {
    if (!video || connected.has(video) || isBlocked() || !needsWebAudio(fx)) return;
    try {
      if (!rack || !analyser) {
        const ctx = new AudioContext({ latencyHint: "playback" });
        rack = new AudioRack(ctx);
        rack.applyFx(fx);
        prepareEcho();
        analyser = new AnalyserNode(ctx, { fftSize: 2048 });
      }
      const source = rack.ctx.createMediaElementSource(video);
      source.connect(rack.getInputNode());
      source.connect(analyser);
      connected.add(video);
      silence.newSong();
      if (!video.paused) void rack.ctx.resume();
    } catch {
      // The sound still plays directly, only without EQ and reverb.
      sessionStorage.setItem(BLOCKED_KEY, "1");
    }
  }

  /** Listens to the song on its way into the effects chain. */
  function checkSound(): void {
    if (!video || !analyser || !connected.has(video)) return;
    const shouldBeHeard = !video.paused && !video.muted && video.volume > 0.02 && video.readyState > 2;
    if (!shouldBeHeard) return;
    const samples = new Float32Array(analyser.fftSize);
    analyser.getFloatTimeDomainData(samples);
    if (silence.check(samples, TICK_MS)) dropEffects();

    // With Blend on, do not wait through the silence after a fade-out.
    const secondsLeft = (video.duration - video.currentTime) / fx.speed;
    const over = quietEnding.check(samples, video.volume, TICK_MS, secondsLeft, activeBlendSec(fx));
    if (!over || isAd() || secondsLeft <= 0.5) return;
    if (isWantedSong()) finishSong();
    else video.currentTime = video.duration - 0.1;
  }

  /** Never leave a song muted: when only silence comes through, play it without the effects chain. */
  function dropEffects(): void {
    // A connected player cannot be disconnected again, so the page has to reload.
    sessionStorage.setItem(BLOCKED_KEY, "1");
    const song = player()?.getVideoData?.().video_id;
    const list = new URLSearchParams(location.search).get("list");
    const watch = new URLSearchParams({ ...(song && { v: song }), ...(list && { list }) });
    if (song) location.assign(`/watch?${watch}`);
    else location.reload();
  }

  // ---- One song for a playlist of the app, which decides itself what comes next

  let wantedSong = "";
  const playerSong = () => player()?.getVideoData?.().video_id ?? "";
  const pageSong = () => new URLSearchParams(location.search).get("v") ?? "";
  const isWantedSong = () => wantedSong !== "" && playerSong() === wantedSong && !isAd();
  const isAtEnd = () => video !== null && video.duration - video.currentTime <= SONG_END_SEC * Math.max(1, fx.speed);

  function finishSong(): void {
    pause();
    report({ finished: true });
  }

  function openSong(id: string): void {
    // This is how the page itself goes to a song: at once, without loading everything again.
    const detail = { endpoint: { watchEndpoint: { videoId: id } } };
    document.querySelector("ytmusic-app")?.dispatchEvent(new CustomEvent("yt-navigate", { bubbles: true, composed: true, detail }));
    setTimeout(() => {
      if (wantedSong === id && pageSong() !== id) location.assign(`/watch?v=${id}`);
    }, OPEN_SONG_MS);
  }

  // ---- Volume: the page's own volume times the fade-in of Blend

  let pageVolume = 1;
  let volumeWeSet = -1;

  function prepareEcho(): void {
    const blendSec = activeBlendSec(fx);
    if (blendSec > 0) rack?.setEchoLength(Math.max(MIN_ECHO_SEC, blendSec));
  }

  function applyBlend(): void {
    if (!video) return;
    if (Math.abs(video.volume - volumeWeSet) > 0.0001) pageVolume = video.volume; // changed by the page
    const blendSec = isAd() ? 0 : activeBlendSec(fx);
    const { song, echo } = echoOutLevels(video.currentTime, video.duration, fx.speed, blendSec);
    const wanted = pageVolume * song;
    if (Math.abs(video.volume - wanted) > 0.0001) video.volume = wanted;
    volumeWeSet = video.volume;
    rack?.sendToEcho(echo);
  }

  function applyVolume(): void {
    const target = player();
    if (wantedVolume === null || !target?.setVolume) return;
    target.setVolume(Math.round(wantedVolume * 100));
    if (wantedVolume > 0) target.unMute?.();
    wantedVolume = null;
  }

  // ---- Reports to the bottom bar

  function report(edge: { ready?: boolean; started?: boolean; finished?: boolean; press?: ToolButton } = {}): void {
    const song = navigator.mediaSession.metadata;
    const state: YtmState = {
      ready: edge.ready ?? false,
      started: edge.started ?? false,
      playing: video !== null && !video.paused && !video.ended,
      finished: edge.finished ?? false,
      videoId: isAd() ? "" : playerSong(),
      title: song?.title ?? "",
      artist: song?.artist ?? "",
      artworkUrl: song?.artwork.at(-1)?.src ?? "",
      currentTime: Math.round((video?.currentTime ?? 0) * 2) / 2,
      duration: Number.isFinite(video?.duration) ? video!.duration : 0,
      fxMode: isBlocked() ? "blocked" : video && connected.has(video) ? "webaudio" : "direct",
      tools: tools.place(),
      press: edge.press ?? "",
    };
    const text = JSON.stringify(state);
    if (text === lastReport && !edge.press) return;
    lastReport = text;
    window.__TAURI_INTERNALS__?.invoke("ytm_state", { state }).catch(() => {});
  }

  // ---- The page's player

  function followVideo(): void {
    const found = document.querySelector("video");
    if (!found || found === video) return;
    video = found;
    volumeWeSet = -1;
    if (known.has(found)) return;
    known.add(found);

    const started = () => {
      if (latePlay.isLatePlay(performance.now())) {
        pause();
        return;
      }
      void rack?.ctx.resume();
      report({ started: true });
    };
    found.addEventListener("play", started);
    found.addEventListener("loadedmetadata", () => {
      silence.newSong();
      quietEnding.newSong();
      applySpeed(found, fx); // YouTube goes back to normal speed on every song.
      applyBlend();
    });
    found.addEventListener("ratechange", () => applySpeed(found, fx));
    found.addEventListener("timeupdate", () => {
      // This also comes on time while the tab is hidden. The timers below do not.
      applyBlend();
      if (isWantedSong() && !found.paused && isAtEnd()) finishSong();
      else report();
    });
    found.addEventListener("ended", () => isWantedSong() && finishSong());
    for (const event of ["pause", "ended", "seeked"]) found.addEventListener(event, () => report());
    applySpeed(found, fx);
    if (!found.paused) started(); // It began before we were listening.
  }
  const known = new WeakSet<HTMLVideoElement>();

  function play(): void {
    latePlay.allow();
    if (isWantedSong() && isAtEnd()) seek(0);
    const target = player();
    if (target?.playVideo) target.playVideo();
    else video?.play().catch(() => {});
  }

  function pause(): void {
    latePlay.paused(performance.now());
    player()?.pauseVideo?.();
    video?.pause();
  }

  /** A song that stopped at its end only goes back when YouTube's own player is asked to. */
  function seek(seconds: number): void {
    const target = player();
    if (target?.seekTo && !isAd()) target.seekTo(seconds, true);
    else if (video) video.currentTime = seconds;
  }

  const actions: Record<YtmAction, (value: unknown) => void> = {
    play,
    pause,
    toggle: () => (video?.paused === false ? pause() : play()),
    next: () => {
      latePlay.allow();
      skip("nexttrack", "ytmusic-player-bar .next-button");
    },
    prev: () => {
      latePlay.allow();
      skip("previoustrack", "ytmusic-player-bar .previous-button");
    },
    seek: (value) => {
      if (typeof value === "number" && Number.isFinite(value)) seek(value);
    },
    song: (value) => {
      wantedSong = isVideoId(value) ? value : "";
      if (!wantedSong) return;
      latePlay.allow();
      if (pageSong() !== wantedSong) return openSong(wantedSong);
      if (video && !isAd() && video.currentTime > 1) seek(0);
      play();
    },
    volume: (value) => {
      if (typeof value !== "number") return;
      wantedVolume = Math.min(1, Math.max(0, value));
      applyVolume();
    },
    fx: (value) => {
      fx = clampFxState(value);
      rack?.applyFx(fx);
      prepareEcho();
      connectRack();
      if (video) applySpeed(video, fx);
      applyBlend();
      report();
    },
    tools: (value) => tools.showEq((value as { eq?: unknown } | null)?.eq === true),
  };
  window.__playerBridge = (action, value) => actions[action]?.(value);

  // No "Leave site?" question: it would freeze the page while its tab is hidden.
  addEventListener("beforeunload", (event) => event.stopImmediatePropagation(), true);

  // A real click or key press in the page always wins over the late-play guard.
  for (const event of ["pointerdown", "keydown"]) {
    addEventListener(event, (e) => e.isTrusted && latePlay.allow(), true);
  }

  setInterval(() => {
    followVideo();
    connectRack();
    applyVolume();
    checkSound();
    report();
  }, TICK_MS);
  setInterval(() => {
    if (activeBlendSec(fx) > 0 && video?.paused === false) applyBlend();
  }, BLEND_TICK_MS);
  report({ ready: true });
}

// The same tab also shows Google's sign-in pages. Leave those alone.
if (location.hostname === "music.youtube.com" && window.top === window) startBridge();
