const rand = Math.random;
let bus,
  ac,
  mute = false;
export function enable() {
  if (!globalThis.AudioContext) return;
  try {
    ac ??= new AudioContext();
    if (!bus) {
      bus = {};
      for (const [k, v] of Object.entries(levels)) {
        const channel = ac.createGain();
        channel.gain.value = mute ? 0 : v / 100;
        channel.connect(ac.destination);
        bus[k] = channel;
      }
      score();
    }
    ac.resume().catch(() => {});
  } catch {
    ac = null;
  }
}
export function toggleMute() {
  mute = !mute;
  apply();
  return mute;
}
export function snd(
  hz,
  len = 0.08,
  v = 0.06,
  noisy = false,
  pan = 0,
  channel = "sfx",
) {
  if (!ac || mute) return;
  let a = ac.createGain(),
    o;
  if (noisy) {
    let b = ac.createBuffer(1, Math.ceil(ac.sampleRate * len), ac.sampleRate),
      l = b.getChannelData(0);
    for (let i = 0; i < l.length; i++) l[i] = rand() * 2 - 1;
    o = ac.createBufferSource();
    o.buffer = b;
    let z = ac.createBiquadFilter();
    z.frequency.value = hz;
    o.connect(z);
    z.connect(a);
  } else {
    o = ac.createOscillator();
    o.type = "triangle";
    o.frequency.value = hz;
    o.frequency.exponentialRampToValueAtTime(hz * 0.2, ac.currentTime + len);
    o.connect(a);
  }
  if (pan && ac.createStereoPanner) {
    const stereo = ac.createStereoPanner();
    stereo.pan.value = Math.max(-1, Math.min(1, pan));
    a.connect(stereo);
    stereo.connect(bus[channel]);
  } else a.connect(bus[channel]);
  a.gain.value = v;
  a.gain.exponentialRampToValueAtTime(0.0001, ac.currentTime + len);
  o.start();
  o.stop(ac.currentTime + len);
}
const levels = { music: 22, sfx: 78, clicks: 45 };
const apply = () => {
  if (bus)
    for (const [k, v] of Object.entries(levels))
      bus[k].gain.setTargetAtTime(mute ? 0 : v / 100, ac.currentTime, 0.018);
};
export function bindAudio(storage) {
  for (const k of Object.keys(levels)) {
    const input = document.getElementById(k);
    try {
      const v = storage.getItem("sector09." + k);
      if (v !== null && Number.isFinite(+v))
        levels[k] = Math.max(0, Math.min(100, +v));
    } catch {}
    input.value = levels[k];
    input.oninput = () => {
      levels[k] = +input.value;
      enable();
      apply();
      try {
        storage.setItem("sector09." + k, levels[k]);
      } catch {}
    };
  }
  document.addEventListener(
    "click",
    (e) => {
      if (e.target.closest("button")) {
        enable();
        snd(780, 0.067, 0.09, false, 0, "clicks");
      }
    },
    true,
  );
}
// An original 16-bar loop, scheduled on the audio clock independently of the renderer.
function score() {
  const bass = [38, 38, 34, 36, 38, 41, 33, 36, 38, 38, 34, 36, 31, 34, 36, 33];
  let step = 0,
    next = ac.currentTime + 0.1;
  const note = (midi, start, len, volume, shape) => {
    const o = ac.createOscillator(),
      g = ac.createGain();
    o.type = shape;
    o.frequency.value = 440 * 2 ** ((midi - 69) / 12);
    g.gain.setValueAtTime(0.0001, start);
    g.gain.exponentialRampToValueAtTime(volume, start + 0.026);
    g.gain.exponentialRampToValueAtTime(0.0001, start + len);
    o.connect(g);
    g.connect(bus.music);
    o.start(start);
    o.stop(start + len + 0.01);
  };
  setInterval(() => {
    if (!ac || ac.state !== "running" || document.hidden) return;
    if (next < ac.currentTime) next = ac.currentTime + 0.035;
    while (next < ac.currentTime + 0.5) {
      const n = bass[(step >> 3) % 16],
        i = step % 8;
      if (!mute && levels.music) {
        if (!i) {
          note(n, next, 2.4, 0.24, "sine");
          note(n + 7, next, 2.2, 0.085, "triangle");
        }
        if (i === 0 || i === 3 || i === 6)
          note(n + 12, next, 0.35, 0.095, "triangle");
        if (i % 2)
          note(n + [0, 24, 0, 31, 0, 26, 0, 19][i], next, 0.52, 0.06, "sine");
      }
      next += 0.305;
      step++;
    }
  }, 140);
}

// Render each environment once to stereo PCM. Loop lengths are integral
// multiples of the gust and rail cycles, so the join is quiet.
let environment = null;
const soundscapes = new Map();
function ambience(id) {
  if (soundscapes.has(id)) return soundscapes.get(id);
  const secs = 12,
    rate = 24000;
  const buffer = ac.createBuffer(2, rate * secs, rate);
  let seed = 7567;
  const noise = () =>
    ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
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
      {
        const breeze =
          0.56 +
          0.25 * Math.sin(k * 2 + ear * 0.47) +
          0.15 * Math.sin(k * 5 + 0.68);
        phase += (Math.PI * 2 * (345 + 42 * breeze + ear * 1.35)) / rate;
        data[i] =
          breeze *
          (0.39 * low + 0.013 * air + 0.005 * Math.sin(phase) * breeze);
      }
      data[i] *= Math.min(1, i / 1024, (data.length - 1 - i) / 1024);
    }
  }
  soundscapes.set(id, buffer);
  return buffer;
}
export function outdoors(id) {
  if (!ac || !bus) return;
  const next = id === "ridge" ? id : null;
  if (next === (environment?.id ?? null)) return;
  const t = ac.currentTime;
  if (environment) {
    environment.gain.gain.setTargetAtTime(0, t, 0.045);
    environment.src.stop(t + 0.32);
    environment = null;
  }
  if (!next) return;
  const src = ac.createBufferSource(),
    gain = ac.createGain();
  src.buffer = ambience(next);
  src.loop = true;
  gain.gain.value = 0;
  gain.gain.setTargetAtTime(0.68, ac.currentTime, 0.25);
  src.connect(gain);
  gain.connect(bus.sfx);
  src.start();
  environment = { id: next, gain, src };
}
