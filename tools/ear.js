// Goes into a page before it loads. It listens to what is sent to the speakers,
// so tests can check the sound itself. The app does not contain this.
(() => {
  const connect = AudioNode.prototype.connect;
  AudioNode.prototype.connect = function (target, ...rest) {
    if (target === this.context.destination) {
      const ear = new AnalyserNode(this.context, { fftSize: 8192, smoothingTimeConstant: 0 });
      connect.call(this, ear);
      window.__ear = ear;
    }
    return connect.call(this, target, ...rest);
  };
  /** Loudness right now (0 is silence), and the loudest pitch in Hz. */
  window.__listen = (pitches = []) => {
    const ear = window.__ear;
    if (!ear) return null;
    const samples = new Float32Array(ear.fftSize);
    ear.getFloatTimeDomainData(samples);
    const rms = Math.sqrt(samples.reduce((sum, x) => sum + x * x, 0) / samples.length);
    const levels = new Float32Array(ear.frequencyBinCount);
    ear.getFloatFrequencyData(levels);
    const hzPerBin = ear.context.sampleRate / ear.fftSize;
    const level = (hz) => Math.round(Math.max(...levels.slice(Math.round(hz / hzPerBin) - 2, Math.round(hz / hzPerBin) + 3)));
    return {
      rms: Number(rms.toFixed(5)),
      loudestHz: Math.round(levels.indexOf(Math.max(...levels)) * hzPerBin),
      db: pitches.map(level),
      engine: ear.context.state,
    };
  };
})();
