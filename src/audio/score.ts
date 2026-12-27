import type {
  AudioContextLike,
  AudioNodeLike,
  AudioParamLike,
  MediaElementConstructor,
  MediaElementLike,
} from './audio.types';

export type MusicScene = 'lobby' | 'match';

export const music: Readonly<Record<MusicScene, Readonly<Record<string, string>>>> = {
  lobby: { lanterns: 'Фонари в тумане', aurora: 'Полярное сияние' },
  match: {
    slipstream: 'Кильватер',
    furnace: 'Линия огня',
    parallax: 'Параллакс',
    azimuth: 'Азимут',
  },
};

export interface Soundtrack {
  sync(group: MusicScene, audible: boolean): void;
  select(key: string): void;
  dispose(): void;
}

type TimerHandle = ReturnType<typeof setTimeout>;
interface Deck {
  readonly el: MediaElementLike;
  readonly gain: AudioParamLike;
  timer?: TimerHandle | null;
  token?: object;
  key?: string;
}

function isNotAllowed(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'name' in error && error.name === 'NotAllowedError';
}

// Stream through two reusable media elements. Fade only once the incoming
// element is playing. Keep menu and match rotation independent of pausing.
export function soundtrack(
  ac: AudioContextLike,
  output: AudioNodeLike,
  url: (id: string) => string,
  selected: (key: string) => void,
  Media: MediaElementConstructor = Audio,
): Soundtrack {
  function player(): Deck {
    const el = new Media();
    const gain = ac.createGain();
    ac.createMediaElementSource(el).connect(gain);
    gain.connect(output);
    return { el, gain: gain.gain };
  }
  const decks: [Deck, Deck] = [player(), player()];
  const positions: Record<MusicScene, number> = { lobby: 0, match: 0 };
  let scene: MusicScene = 'lobby',
    enabled = false,
    live: Deck | null = null,
    pending: Deck | null = null,
    target: string | undefined;
  function fade(slot: Deck, level: number): void {
    const t = ac.currentTime;
    slot.gain.cancelScheduledValues(t);
    slot.gain.setTargetAtTime(level, t, 0.28);
    clearTimeout(slot.timer ?? undefined);
    slot.timer = null;
    if (!level) slot.timer = setTimeout(() => slot.el.pause(), 1450);
  }
  function cancel(): void {
    if (!pending) return;
    pending.el.pause();
    pending = null;
  }
  function keyAt(keys: readonly string[], index: number): string {
    const key = keys[index];
    if (key === undefined) throw new Error('Music rotation is empty');
    return key;
  }
  function next(): string {
    const keys = Object.keys(music[scene]);
    const pos = positions[scene]++ % keys.length;
    const key = keyAt(keys, pos);
    return key === live?.key ? keyAt(keys, positions[scene]++ % keys.length) : key;
  }
  function play(key: string, attempts = 0): void {
    target = key;
    selected(key);
    cancel();
    if (!enabled) return;
    if (live?.key === key && !live.el.ended) {
      fade(live, 1);
      live.el.play().catch(() => {
        /* Optional playback; a failed resume is retried by the next sync. */
      });
      return;
    }
    const slot = decks[live === decks[0] ? 1 : 0];
    const { el, gain } = slot;
    clearTimeout(slot.timer ?? undefined);
    slot.timer = null;
    gain.cancelScheduledValues(ac.currentTime);
    gain.setValueAtTime(0, ac.currentTime);
    pending = slot;
    const token = (slot.token = {});
    slot.key = key;
    el.src = url('audio/' + key);
    el.play()
      .then(() => {
        if (slot.token !== token || pending !== slot) return;
        if (live) fade(live, 0);
        live = slot;
        pending = null;
        fade(slot, 1);
      })
      .catch((error: unknown) => {
        if (slot.token !== token || pending !== slot) return;
        pending = null;
        if (isNotAllowed(error)) return;
        if (attempts + 1 < Object.keys(music[scene]).length) play(next(), attempts + 1);
        else if (live) fade(live, 0);
      });
  }
  for (const slot of decks) {
    const el = slot.el;
    el.ontimeupdate = el.onended = () => {
      if (enabled && live === slot && !pending && (el.ended || el.duration - el.currentTime < 3.6))
        play(next());
    };
  }
  return {
    sync(group: MusicScene, audible: boolean): void {
      if (group !== scene) {
        scene = group;
        target = undefined;
      }
      enabled = audible;
      if (!enabled) {
        cancel();
        if (live) fade(live, 0);
      } else if (
        !pending &&
        (live?.key !== target || !live || live.el.paused || live.el.ended || live.timer)
      ) {
        play(target ?? next());
      } else if (pending && pending.key !== target) play(target ?? next());
    },
    select(key: string): void {
      if (Object.hasOwn(music.lobby, key) || Object.hasOwn(music.match, key)) play(key);
    },
    dispose(): void {
      cancel();
      enabled = false;
      pending = null;
      live = null;
      for (const slot of decks) {
        if (slot.timer) clearTimeout(slot.timer);
        slot.timer = null;
        slot.el.pause();
        slot.el.ontimeupdate = null;
        slot.el.onended = null;
      }
    },
  };
}
