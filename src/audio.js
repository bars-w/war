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
export function bindAudio() {
  for (const k of Object.keys(levels)) {
    const input = document.getElementById(k);
    try {
      const v = localStorage.getItem("sector09." + k);
      if (v !== null && Number.isFinite(+v))
        levels[k] = Math.max(0, Math.min(100, +v));
    } catch {}
    input.value = levels[k];
    input.oninput = () => {
      levels[k] = +input.value;
      enable();
      apply();
      try {
        localStorage.setItem("sector09." + k, levels[k]);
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
  const snowy = id === "polar",
    secs = 12,
    rate = 24000;
  const buffer = ac.createBuffer(2, rate * secs, rate);
  let seed = snowy ? 7567 : 15843;
  const noise = () =>
    ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
  for (let ear = 0; ear < 2; ear++) {
    const data = buffer.getChannelData(ear);
    let low = 0,
      air = 0,
      drops = 0,
      phase = 0,
      pitch = 0;
    for (let i = 0; i < data.length; i++) {
      const t = i / rate,
        k = (t * Math.PI * 2) / secs,
        white = noise();
      low += 0.032 * (white - low);
      air += 0.39 * (white - air);
      if (id === "tide") {
        // Slow displacement pumps and a delayed return from the hydrophone.
        const pulse = (x, f) =>
          x < 0
            ? 0
            : Math.min(1, x * 25) *
              Math.exp(-x * 3.1) *
              Math.sin(2 * Math.PI * f * x);
        const mark = (t % 6) - 1.8 - ear * 0.018;
        data[i] =
          0.085 * low +
          0.02 * Math.sin(52 * 12 * k + 0.46 * Math.sin(k * 4)) +
          0.009 * Math.sin(79 * 12 * k + ear * 0.46) +
          0.026 * pulse(mark, 836) +
          0.009 * pulse(mark - 0.42, 825) +
          0.005 * pulse(mark - 0.72, 814);
      } else if (id === "garden") {
        // Broadband cascade, with two sets of distant calls on opposite banks.
        const surge =
          0.87 + 0.08 * Math.sin(2 * k + ear * 0.22) + 0.04 * Math.sin(7 * k);
        const bank = t < 6 ? 0 : 1,
          u = bank ? t - 8.6 : t - 2.1;
        const part = (u * 3.4) % 1;
        const chirp =
          u > 0 && u < (bank ? 0.84 : 0.53) ? Math.sin(Math.PI * part) ** 3 : 0;
        phase +=
          (2 *
            Math.PI *
            (1660 + 630 * bank + 780 * part - 1030 * part * part)) /
          rate;
        data[i] =
          surge * (0.167 * low + 0.024 * air + 0.004 * white) +
          chirp * (ear === bank ? 0.021 : 0.008) * Math.sin(phase);
      } else if (id === "orbit") {
        // Hull vibration through the suit and a quiet, periodic telemetry pulse.
        const wobble = Math.sin(2 * k + ear * 0.4);
        const hum =
          0.026 * Math.sin(2 * Math.PI * 62 * t + wobble) +
          0.011 * Math.sin(2 * Math.PI * 93 * t + 2 * wobble);
        const phaseTime = t % 6;
        const signal =
          phaseTime < 0.48
            ? 0.012 *
              Math.sin(
                phaseTime * 2 * Math.PI * (phaseTime < 0.24 ? 740 : 988),
              ) *
              Math.sin((phaseTime * Math.PI) / 0.24) ** 2
            : 0;
        data[i] = hum * (0.7 + 0.2 * wobble) + low * 0.047 + signal;
      } else if (snowy) {
        const breeze =
          0.56 +
          0.25 * Math.sin(k * 2 + ear * 0.47) +
          0.15 * Math.sin(k * 5 + 0.68);
        phase += (Math.PI * 2 * (345 + 42 * breeze + ear * 1.35)) / rate;
        data[i] =
          breeze *
          (0.39 * low + 0.013 * air + 0.005 * Math.sin(phase) * breeze);
      } else {
        const train = (0.5 + 0.5 * Math.cos(k - 2.8 - ear * 0.42)) ** 8;
        if (white > 0.9987) {
          pitch = 1500 + noise() * 890;
          drops = 0.049;
        }
        drops *= 0.991;
        phase += (Math.PI * 2 * pitch) / rate;
        data[i] =
          0.033 * (air - low) +
          0.13 * low +
          drops * Math.sin(phase) +
          train * (0.17 * low + 0.011 * Math.sin(t * 2 * Math.PI * 68));
      }
      data[i] *= Math.min(1, i / 1024, (data.length - 1 - i) / 1024);
    }
  }
  soundscapes.set(id, buffer);
  return buffer;
}
export function outdoors(id) {
  if (!ac || !bus) return;
  const next = ["polar", "city", "orbit", "garden", "tide"].includes(id)
    ? id
    : null;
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
