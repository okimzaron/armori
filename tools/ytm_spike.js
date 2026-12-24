// Milestone 0 probe. Runs inside music.youtube.com and answers one question:
// if we route the page's <video> through Web Audio, do we still get real sound?
// Any failure ends as "playbackrate-fade-only".
(async () => {
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const video = document.querySelector("video");
  if (!video) return { verdict: "no-video" };

  const result = {
    srcKind: video.currentSrc.slice(0, 30),
    drm: Boolean(video.mediaKeys),
    startedAt: video.currentTime,
    muted: video.muted,
    volume: video.volume,
  };

  video.preservesPitch = false;
  video.playbackRate = 0.82;

  const context = new AudioContext();
  await context.resume();
  const source = context.createMediaElementSource(video);
  const filter = new BiquadFilterNode(context, { type: "peaking", frequency: 1000, gain: 6 });
  const before = new AnalyserNode(context, { fftSize: 2048 });
  const after = new AnalyserNode(context, { fftSize: 2048 });
  source.connect(before);
  source.connect(filter).connect(after).connect(context.destination);

  const rms = (node) => {
    const samples = new Float32Array(node.fftSize);
    node.getFloatTimeDomainData(samples);
    return Math.sqrt(samples.reduce((sum, x) => sum + x * x, 0) / samples.length);
  };
  const levels = [];
  for (let i = 0; i < 20; i++) {
    await wait(250);
    levels.push([rms(before), rms(after)]);
  }

  result.contextState = context.state;
  result.playbackRate = video.playbackRate;
  result.secondsPlayed = video.currentTime - result.startedAt;
  result.rmsBefore = levels.map((l) => Number(l[0].toFixed(4)));
  result.rmsAfter = levels.map((l) => Number(l[1].toFixed(4)));
  result.nonSilentSamples = levels.filter((l) => l[1] > 1e-4).length;
  result.verdict = result.nonSilentSamples >= 10 ? "full-webaudio" : "playbackrate-fade-only";
  return result;
})();
