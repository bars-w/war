import { url } from '../resources/images';
import { ambience } from './ambience';
import type {
  AudioBufferLike,
  AudioContextLike,
  AudioSettingsStorage,
  AudioSuppressionReason,
  BufferSourceLike,
  GainLike,
  Mixer,
  MixerChannel,
  MixerVolumes,
  PlayOptions,
  SoundEffects,
} from './audio.types';
import { effects, mixer } from './effects';
import { music, soundtrack } from './score';
import type { MusicScene, Soundtrack } from './score';

const levels: MixerVolumes = { music: 29, sfx: 78, clicks: 45 };
const channels: readonly MixerChannel[] = ['music', 'sfx', 'clicks'];

type AudioScene = 'lobby' | 'pause' | 'match';

interface AirLoop {
  src: BufferSourceLike;
  gain: GainLike;
}

export interface MovementState {
  readonly jet: boolean;
  readonly dead: number;
  readonly ground: boolean;
  readonly h: number;
  readonly land: number;
  readonly y: number;
  readonly crouch: number;
}

let ac: AudioContextLike | null | undefined;
let mix: Mixer | undefined;
let score: Soundtrack | undefined;
let foley: SoundEffects | undefined;
let wind: AudioBufferLike | undefined;
let air: AirLoop | null | undefined;
let boss: { el: HTMLAudioElement; gain: GainLike } | null | undefined;
let bossWanted = false;
let track: HTMLSelectElement | null | undefined;
let loading: Promise<void> | null | undefined;
let mute = false,
  scene: AudioScene = 'lobby',
  foot: boolean | undefined;
// Independent temporary reasons. They never modify `mute` (the user's choice)
// and multiple reasons must all be released before sound returns.
const suppressed: Record<AudioSuppressionReason, boolean> = { ad: false, host: false };
const silent = (): boolean => mute || document.hidden || suppressed.ad || suppressed.host;

function apply(): void {
  if (!mix || !ac) return;
  const context = ac;
  const output = mix;
  for (const k of channels) {
    const v = levels[k];
    const pause = scene === 'pause' && k === 'music' ? 0.32 : 1;
    output.bus[k].gain.setTargetAtTime(silent() ? 0 : (pause * v) / 100, context.currentTime, 0.018);
  }
  // The boss layer sits directly on the music bus; the regular score is ducked
  // only while a boss theme is actually meant to be heard.
  const bossAudible = bossWanted && scene === 'match' && !silent() && levels.music > 0;
  output.score.gain.setTargetAtTime(bossWanted && scene === 'match' ? 0.12 : 1, context.currentTime, 0.16);
  if (boss) boss.gain.gain.setTargetAtTime(bossAudible ? 1 : 0, context.currentTime, 0.18);
  syncBossPlayback();
  score?.sync(scene === 'lobby' ? 'lobby' : 'match', !silent() && levels.music > 0);
}
function ensureBossTrack(): void {
  if (boss || !ac || !mix) return;
  try {
    const el = new Audio(url('audio/iron-choir'));
    el.loop = true;
    el.preload = 'auto';
    const gain = ac.createGain();
    gain.gain.value = 0;
    ac.createMediaElementSource(el).connect(gain);
    gain.connect(mix.bus.music);
    boss = { el, gain };
  } catch {
    boss = null;
  }
}
function syncBossPlayback(): void {
  if (!boss) {
    if (!bossWanted || scene !== 'match' || silent() || levels.music <= 0) return;
    ensureBossTrack();
  }
  if (!boss) return;
  const shouldPlay = bossWanted && scene === 'match' && !silent() && levels.music > 0;
  try {
    if (shouldPlay) {
      if (boss.el.paused) void boss.el.play().catch(() => {});
    } else if (!boss.el.paused) {
      boss.el.pause();
    }
  } catch {
    /* Optional audio: a blocked playback promise or unsupported codec is non-fatal. */
  }
}
/** Start/stop the dedicated Colossus theme on top of the ducked match score. */
export function bossMusic(active: boolean): void {
  if (bossWanted === active) return;
  bossWanted = active;
  apply();
}
function loadEffects(): void {
  if (!ac || !mix || loading || foley || silent() || (!levels.clicks && !levels.sfx)) return;
  const context = ac;
  const output = mix;
  loading = fetch(url('audio/foley'))
    .then((response) => {
      if (!response.ok) throw Error(response.statusText);
      return response.arrayBuffer();
    })
    .then((data) => context.decodeAudioData(data))
    .then((buffer) => {
      foley = effects(context, buffer, output);
    })
    .catch(() => {
      /* Optional audio. Retry on the next interaction. */
    })
    .finally(() => {
      loading = null;
    });
}
export function enable(): void {
  if (!globalThis.AudioContext) return;
  if (!ac) {
    let context: AudioContext;
    let output: Mixer;
    try {
      context = new AudioContext({ latencyHint: 'interactive' });
      ac = context;
      output = mixer(context, levels);
      mix = output;
    } catch {
      ac = null;
      return;
    }
    if (typeof context.createMediaElementSource === 'function')
      score = soundtrack(context, output.score, url, (key) => {
        if (track) track.value = key;
      });
  }
  if (!document.hidden && ac.state !== 'running')
    ac.resume().catch(() => {
      /* The next user gesture will retry a suspended context. */
    });
  apply();
  loadEffects();
}

export function toggleMute(): boolean {
  mute = !mute;
  if (mute) apply();
  else enable();
  return mute;
}

/**
 * Temporarily silences (or releases) the whole mix for an external reason.
 * Idempotent per reason, independent between reasons, and never changes the
 * user's mute flag or fader levels. Safe before `enable()` and after `dispose()`.
 */
export function setSuppressed(reason: AudioSuppressionReason, value: boolean): void {
  if (reason !== 'ad' && reason !== 'host') return;
  const next = value === true;
  if (suppressed[reason] === next) return;
  suppressed[reason] = next;
  apply();
  if (!silent()) loadEffects();
}

export function snd(name: string, options?: PlayOptions): void {
  if (silent() || !ac || !mix || !levels[options?.menu ? 'clicks' : 'sfx']) return;
  const context = ac;
  const output = mix;
  if (foley) {
    foley.play(name, options);
    return;
  }
  // Immediate feedback for the first interaction, before the sprite is decoded.
  if (options?.menu) {
    const tone = context.createOscillator();
    const level = context.createGain();
    const t = context.currentTime;
    tone.frequency.value = 690;
    tone.connect(level);
    level.connect(output.bus.clicks);
    level.gain.setValueAtTime(0.121, t);
    level.gain.exponentialRampToValueAtTime(0.0001, t + 0.059);
    tone.start(t);
    tone.stop(t + 0.06);
  }
}

export function audioScene(next: AudioScene): void {
  if (scene === next) return;
  scene = next;
  foot = undefined;
  apply();
  if (!ac || !mix) return;
  const context = ac;
  const output = mix;
  const t = context.currentTime;
  if (scene !== 'match') {
    foley?.thrust(false);
    if (air) {
      air.gain.gain.setTargetAtTime(0, t, 0.051);
      air.src.stop(t + 0.36);
      air = null;
    }
    return;
  }
  wind ??= ambience(context);
  const src = context.createBufferSource(),
    gain = context.createGain();
  src.buffer = wind;
  src.loop = true;
  gain.gain.value = 0;
  gain.gain.setTargetAtTime(0.64, t, 0.31);
  src.connect(gain);
  gain.connect(output.bus.sfx);
  src.start();
  air = { src, gain };
}

// Use the displayed rig's actual planted foot. No second animation clock.
export function movement(p: MovementState, phase?: number | null): void {
  if (!foley) return;
  foley.thrust(!!(p.jet && !p.dead && !p.ground && !silent() && levels.sfx), p.h === 3);
  const side = phase === null || phase === undefined ? undefined : phase >= 0.5;
  if (side !== undefined && side !== foot && !p.dead && p.ground && p.land <= 0) {
    snd(p.y > 925 ? 'step' : 'deck', {
      pan: side ? -0.12 : 0.12,
      gain: 1 - 0.63 * p.crouch,
      pitch: p.h === 3 ? 0.87 : 1,
    });
  }
  foot = side;
}

export function bindAudio(storage: AudioSettingsStorage): () => void {
  const selector = document.getElementById('track');
  if (!(selector instanceof HTMLSelectElement)) throw new Error('Missing #track audio selector');
  track = selector;
  const cleanups: Array<() => void> = [];
  for (const group of Object.keys(music) as MusicScene[]) {
    const section = document.createElement('optgroup');
    section.label = group === 'match' ? 'Бой' : 'Ангар';
    for (const [key, name] of Object.entries(music[group])) section.append(new Option(name, key));
    selector.append(section);
  }
  selector.onchange = () => {
    const key = selector.value;
    enable();
    score?.select(key);
  };
  cleanups.push(() => {
    selector.onchange = null;
  });
  for (const k of channels) {
    const input = document.getElementById(k);
    if (!(input instanceof HTMLInputElement)) throw new Error('Missing audio mixer control: ' + k);
    try {
      const v = storage.getItem('sector09.' + k);
      if (v !== null && Number.isFinite(+v)) levels[k] = Math.max(0, Math.min(100, +v));
    } catch {
      /* Storage may be unavailable; keep the default channel level. */
    }
    input.value = String(levels[k]);
    input.oninput = () => {
      levels[k] = +input.value;
      enable();
      try {
        storage.setItem('sector09.' + k, String(levels[k]));
      } catch {
        /* Storage may be unavailable; the live channel level still applies. */
      }
    };
    if (k !== 'music') input.onchange = () => snd(k === 'sfx' ? 'rack' : 'click', { menu: k === 'clicks' });
    cleanups.push(() => {
      input.oninput = null;
      input.onchange = null;
    });
  }
  const onVisibility = (): void => {
    if (!ac) return;
    if (document.hidden) {
      apply();
      ac.suspend().catch(() => {
        /* The context may already be suspended while the page is hidden. */
      });
    } else enable();
  };
  document.addEventListener('visibilitychange', onVisibility);
  const onClick = (e: MouseEvent): void => {
    if (!(e.target instanceof Element)) return;
    const button = e.target.closest('button');
    if (!button || button.disabled) return;
    enable();
    const id = button.id;
    snd(
      ['close', 'backDialog', 'leave'].includes(id)
        ? 'back'
        : ['go', 'startRun', 'resume'].includes(id)
          ? 'begin'
          : 'click',
      { menu: true },
    );
  };
  document.addEventListener('click', onClick, true);
  return () => {
    document.removeEventListener('visibilitychange', onVisibility);
    document.removeEventListener('click', onClick, true);
    for (const cleanup of cleanups.splice(0)) cleanup();
  };
}

/** Final audio teardown for HMR/application disposal: listeners, decks and context. */
export function dispose(): void {
  const context = ac;
  if (boss) {
    boss.el.pause();
    boss.el.removeAttribute('src');
    boss.el.load();
    boss = undefined;
  }
  bossWanted = false;
  try {
    score?.dispose();
  } catch {
    /* Audio is optional; teardown must still release the context/references. */
  }
  ac = undefined;
  mix = undefined;
  score = undefined;
  foley = undefined;
  wind = undefined;
  air = null;
  track = undefined;
  loading = null;
  mute = false;
  suppressed.ad = false;
  suppressed.host = false;
  scene = 'lobby';
  foot = undefined;
  if (context && typeof context.close === 'function') {
    context.close().catch(() => {
      /* Closing an already interrupted context is best-effort. */
    });
  }
}
