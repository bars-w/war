import type { AudioBufferLike, AudioContextLike } from './audio.types';

// Render each environment once to stereo PCM. Loop lengths are integral
// multiples of the gust and rail cycles, so the join is quiet.
export function ambience(ac: AudioContextLike): AudioBufferLike {
  const secs = 12,
    rate = 24000;
  const buffer = ac.createBuffer(2, rate * secs, rate);
  let seed = 7567;
  const noise = (): number => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
  for (let ear = 0; ear < 2; ear++) {
    const data = buffer.getChannelData(ear);
    let low = 0,
      air = 0,
      phase = 0;
    for (let i = 0; i < data.length; i++) {
      const t = i / rate,
        k = (t * Math.PI * 2) / secs,
        white = noise();
      low += 0.032 * (white - low);
      air += 0.39 * (white - air);
      const breeze = 0.56 + 0.25 * Math.sin(k * 2 + ear * 0.47) + 0.15 * Math.sin(k * 5 + 0.68);
      phase += (Math.PI * 2 * (345 + 42 * breeze + ear * 1.35)) / rate;
      data[i] =
        breeze *
        (0.39 * low +
          0.013 * air +
          0.005 * Math.sin(phase) * breeze +
          0.012 * Math.sin(1444 * k + 1.8 * Math.sin(3 * k)) +
          0.007 * Math.sin(722 * k + Math.sin(7 * k)));
      data[i] = (data[i] ?? 0) * Math.min(1, i / 1024, (data.length - 1 - i) / 1024);
    }
  }

  return buffer;
}
