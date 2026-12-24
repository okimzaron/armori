// The reverb is a made-up room: noise that fades away. No sound file needed.

/** Left and right samples of the room. Same input, same room every time. */
export function computeSyntheticIrSamples(sampleRate: number, decaySec: number): [Float32Array, Float32Array] {
  const length = Math.floor(sampleRate * decaySec);
  const channel = (seed: number) => {
    const samples = new Float32Array(length);
    let random = seed;
    let smooth = 0;
    for (let i = 0; i < length; i++) {
      random = (Math.imul(random, 1664525) + 1013904223) >>> 0;
      const noise = random / 2 ** 31 - 1;
      const progress = i / length;
      // High notes die first, as they do in a real room.
      const brightness = 0.75 - 0.6 * progress;
      smooth += brightness * (noise - smooth);
      // e^-6.9 is about a thousandth (-60 dB): the tail ends in silence.
      samples[i] = smooth * Math.exp(-6.9 * progress);
    }
    return samples;
  };
  return [channel(12345), channel(67890)];
}

export function generateImpulseResponse(ctx: BaseAudioContext, decaySec: number): AudioBuffer {
  const [left, right] = computeSyntheticIrSamples(ctx.sampleRate, decaySec);
  const buffer = ctx.createBuffer(2, left.length, ctx.sampleRate);
  buffer.getChannelData(0).set(left);
  buffer.getChannelData(1).set(right);
  return buffer;
}
