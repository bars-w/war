import cues from "./cues.json" with { type: "json" };

// Levels are relative to the user's individual channel faders.
const levels = {
  assaultrifle: 0.39,
  rifle: 0.6,
  shotgun: 0.54,
  machinegun: 0.36,
  handgun: 0.38,
  support: 0.34,
  rocket: 0.48,
  sprayer: 0.41,
  smg: 0.335,
  blade: 0.53,
  turret: 0.32,
  hit: 0.148,
  head: 0.3,
  shatter: 0.44,
  hurt: 0.302,
  guard: 0.182,
  kill: 0.36,
  down: 0.55,
  boom: 0.52,
  ricochet: 0.18,
  case: 0.053,
  step: 0.122,
  deck: 0.118,
  land: 0.31,
  jump: 0.22,
  boost: 0.39,
  wall: 0.29,
  flip: 0.32,
  dash: 0.42,
  deploy: 0.4,
  draw: 0.26,
  release: 0.26,
  out: 0.22,
  insert: 0.26,
  rack: 0.3,
  lock: 0.24,
  click: 0.26,
  back: 0.26,
  begin: 0.42,
  route: 0.19,
  clear: 0.18,
  rearm: 0.26,
  wrist: 0.23,
  recover: 0.31,
  overdrive: 0.3,
  check: 0.31,
  capture: 0.33,
  lost: 0.32,
  victory: 0.49,
  defeat: 0.47,
};
const cooldown = {
  ricochet: 0.086,
  case: 0.095,
  hit: 0.088,
  head: 0.05,
  guard: 0.139,
  hurt: 0.131,
  boom: 0.066,
  shatter: 0.095,
};
const duck = {
  boom: 0.85,
  down: 0.6,
  kill: 0.72,
  capture: 0.62,
  lost: 0.62,
  victory: 0.25,
  defeat: 0.25,
  shatter: 0.82,
};
const precise = new Set([
  "click",
  "back",
  "route",
  "clear",
  "guard",
  "head",
  "hit",
  "kill",
  "capture",
  "lost",
  "check",
  "victory",
  "defeat",
]);
const cap = (x) => Math.max(-1, Math.min(1, x));

export function placement(dx, dy, remote) {
  const d = Math.hypot(dx, dy);
  return {
    pan: 0.91 * cap(dx / 382),
    gain: (remote ? 0.32 : 1) / (1 + (d / 325) ** 2),
    cutoff: Math.max(1200, 17500 / (1 + (d / 266) ** 2)),
  };
}

export function mixer(ac, volumes) {
  const master = ac.createDynamicsCompressor();
  master.threshold.value = -9;
  master.knee.value = 7;
  master.ratio.value = 12;
  master.attack.value = 0.002;
  master.release.value = 0.15;
  master.connect(ac.destination);
  const bus = {};
  for (const [key, value] of Object.entries(volumes)) {
    bus[key] = ac.createGain();
    bus[key].gain.value = value / 100;
    bus[key].connect(master);
  }
  const score = ac.createGain();
  score.connect(bus.music);
  return { bus, score };
}

export function effects(ac, bank, { bus, score }) {
  const variants = new Map(),
    ready = new Map();
  let voices = [];
  function play(
    name,
    {
      dx = 0,
      dy = 0,
      remote = false,
      gain = 1,
      pan,
      pitch = 1,
      menu = false,
    } = {},
    time = ac.currentTime,
  ) {
    if (!Object.hasOwn(levels, name)) return;
    const place = placement(dx, dy, remote);
    const amplitude = levels[name] * gain * place.gain;
    if (amplitude < 0.014) return;
    const group = (remote ? "far:" : "near:") + name;
    if (time < (ready.get(group) ?? 0)) return;
    voices = voices.filter((until) => until > time);
    // Reserve channels for local feedback in a crowded wave.
    const limit = remote ? 16 : duck[name] ? 34 : 29;
    if (voices.length >= limit && !menu) return;
    ready.set(group, time + (cooldown[name] ?? (remote ? 0.053 : 0.015)));
    let id =
      {
        assaultrifle: "auto",
        handgun: "pistol",
        shotgun: "scatter",
        machinegun: "heavy",
        sprayer: "spray",
        support: "pulse",
        turret: "smg",
      }[name] ?? name;
    if (!Object.hasOwn(cues, id)) {
      const variant = variants.get(name) ?? 0;
      variants.set(name, (variant + 1) % 3);
      id += variant;
    }
    const [offset, length] = cues[id];
    const sound = ac.createBufferSource(),
      level = ac.createGain();
    sound.buffer = bank;
    // Do not advance the simulation's random stream for audio variation.
    const rate =
      pitch *
      (precise.has(name) ? 1 : 1 + 0.029 * Math.sin(time * 86.37 + offset * 9));
    sound.playbackRate.value = rate;
    level.gain.value = amplitude;
    let tail = sound;
    if (place.cutoff < 12800) {
      const filter = ac.createBiquadFilter();
      filter.frequency.value = place.cutoff;
      filter.Q.value = -3;
      tail.connect(filter);
      tail = filter;
    }
    const balance = pan ?? place.pan;
    if (balance && ac.createStereoPanner) {
      const stereo = ac.createStereoPanner();
      stereo.pan.value = cap(balance);
      tail.connect(stereo);
      tail = stereo;
    }
    tail.connect(level);
    level.connect(menu ? bus.clicks : bus.sfx);
    sound.start(time, offset, length);
    voices.push(time + length / rate);
    if (duck[name]) {
      const volume = score.gain;
      volume.cancelScheduledValues(time);
      volume.setTargetAtTime(duck[name], time, 0.021);
      volume.setTargetAtTime(
        1,
        time + (name === "victory" || name === "defeat" ? 1.43 : 0.21),
        0.32,
      );
    }
    if (
      !remote &&
      ["assaultrifle", "machinegun", "smg", "handgun", "rifle"].includes(name)
    )
      play("case", { pan: 0.27 }, time + 0.16);
  }
  let jet;
  function thrust(on, heavy, time = ac.currentTime) {
    if (on === Boolean(jet)) return;
    if (jet) {
      jet.fade.gain.setTargetAtTime(0, time, 0.046);
      jet.source.stop(time + 0.28);
      jet = null;
      return;
    }
    const source = ac.createBufferSource(),
      fade = ac.createGain();
    const [start, duration] = cues.jet;
    source.buffer = bank;
    source.loop = true;
    source.loopStart = start;
    source.loopEnd = start + duration;
    source.playbackRate.value = heavy ? 0.8 : 1.04;
    source.connect(fade);
    fade.connect(bus.sfx);
    fade.gain.value = 0;
    fade.gain.setTargetAtTime(0.26, time, 0.058);
    source.start(time, start);
    jet = { source, fade };
  }
  return { play, thrust };
}
