import cues from './cues.json' with { type: 'json' };
import type {
  AudioBufferLike,
  AudioContextLike,
  AudioNodeLike,
  BufferSourceLike,
  EffectsMixer,
  GainLike,
  Mixer,
  MixerChannel,
  MixerVolumes,
  Placement,
  PlayOptions,
  SoundEffects,
} from './audio.types';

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
} as const satisfies Readonly<Record<string, number>>;

type CueName = keyof typeof levels;

const cooldown: Readonly<Partial<Record<CueName, number>>> = {
  ricochet: 0.086,
  case: 0.095,
  hit: 0.088,
  head: 0.05,
  guard: 0.139,
  hurt: 0.131,
  boom: 0.066,
  shatter: 0.095,
};
const duck: Readonly<Partial<Record<CueName, number>>> = {
  boom: 0.85,
  down: 0.6,
  kill: 0.72,
  capture: 0.62,
  lost: 0.62,
  victory: 0.25,
  defeat: 0.25,
  shatter: 0.82,
};
const precise = new Set<CueName>([
  'click',
  'back',
  'route',
  'clear',
  'guard',
  'head',
  'hit',
  'kill',
  'capture',
  'lost',
  'check',
  'victory',
  'defeat',
]);
const aliases: Readonly<Record<string, string>> = {
  assaultrifle: 'auto',
  handgun: 'pistol',
  shotgun: 'scatter',
  machinegun: 'heavy',
  sprayer: 'spray',
  support: 'pulse',
  turret: 'smg',
};
const cuesByKey: Readonly<Record<string, readonly number[]>> = cues;

function hasLevel(name: string): name is CueName {
  return Object.hasOwn(levels, name);
}

function cueRange(id: string): readonly [number, number] {
  const range = cuesByKey[id];
  const offset = range?.[0];
  const length = range?.[1];
  if (offset === undefined || length === undefined) throw new Error('Unknown audio cue: ' + id);
  return [offset, length];
}

const cap = (x: number): number => Math.max(-1, Math.min(1, x));

export function placement(dx: number, dy: number, remote: boolean): Placement {
  const d = Math.hypot(dx, dy);
  return {
    pan: 0.91 * cap(dx / 382),
    gain: (remote ? 0.32 : 1) / (1 + (d / 325) ** 2),
    cutoff: Math.max(1200, 17500 / (1 + (d / 266) ** 2)),
  };
}

export function mixer(ac: AudioContextLike, volumes: MixerVolumes): Mixer {
  const master = ac.createDynamicsCompressor();
  master.threshold.value = -9;
  master.knee.value = 7;
  master.ratio.value = 12;
  master.attack.value = 0.002;
  master.release.value = 0.15;
  master.connect(ac.destination);
  const bus = {} as Record<MixerChannel, GainLike>;
  for (const key of Object.keys(volumes) as MixerChannel[]) {
    const gain = ac.createGain();
    gain.gain.value = volumes[key] / 100;
    gain.connect(master);
    bus[key] = gain;
  }
  const score = ac.createGain();
  score.connect(bus.music);
  return { bus, score };
}

export function effects(
  ac: AudioContextLike,
  bank: AudioBufferLike,
  { bus, score }: EffectsMixer,
): SoundEffects {
  const variants = new Map<string, number>();
  const ready = new Map<string, number>();
  let voices: number[] = [];
  function play(name: string, options: PlayOptions = {}, time: number = ac.currentTime): void {
    const { dx = 0, dy = 0, remote = false, gain = 1, pan, pitch = 1, menu = false } = options;
    if (!hasLevel(name)) return;
    const place = placement(dx, dy, remote);
    const amplitude = levels[name] * gain * place.gain;
    if (amplitude < 0.014) return;
    const group = (remote ? 'far:' : 'near:') + name;
    if (time < (ready.get(group) ?? 0)) return;
    voices = voices.filter((until) => until > time);
    // Reserve channels for local feedback in a crowded wave.
    const limit = remote ? 16 : duck[name] ? 34 : 29;
    if (voices.length >= limit && !menu) return;
    ready.set(group, time + (cooldown[name] ?? (remote ? 0.053 : 0.015)));
    let id = aliases[name] ?? name;
    if (!Object.hasOwn(cues, id)) {
      const variant = variants.get(name) ?? 0;
      variants.set(name, (variant + 1) % 3);
      id += variant;
    }
    const [offset, length] = cueRange(id);
    const sound = ac.createBufferSource();
    const level = ac.createGain();
    sound.buffer = bank;
    // Do not advance the simulation's random stream for audio variation.
    const rate = pitch * (precise.has(name) ? 1 : 1 + 0.029 * Math.sin(time * 86.37 + offset * 9));
    sound.playbackRate.value = rate;
    level.gain.value = amplitude;
    let tail: AudioNodeLike = sound;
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
    const reduction = duck[name];
    if (reduction) {
      const volume = score.gain;
      volume.cancelScheduledValues(time);
      volume.setTargetAtTime(reduction, time, 0.021);
      volume.setTargetAtTime(1, time + (name === 'victory' || name === 'defeat' ? 1.43 : 0.21), 0.32);
    }
    if (!remote && ['assaultrifle', 'machinegun', 'smg', 'handgun', 'rifle'].includes(name))
      play('case', { pan: 0.27 }, time + 0.16);
  }
  let jet: { source: BufferSourceLike; fade: GainLike } | null = null;
  function thrust(on: boolean, heavy?: boolean, time: number = ac.currentTime): void {
    if (on === Boolean(jet)) return;
    if (jet) {
      jet.fade.gain.setTargetAtTime(0, time, 0.046);
      jet.source.stop(time + 0.28);
      jet = null;
      return;
    }
    const source = ac.createBufferSource();
    const fade = ac.createGain();
    const [start, duration] = cueRange('jet');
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
