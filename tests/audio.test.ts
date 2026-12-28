import { test, vi } from 'vitest';
import assert from 'node:assert/strict';
import cues from '../src/audio/cues.json' with { type: 'json' };
import { effects, placement } from '../src/audio/effects';
import { music, soundtrack } from '../src/audio/score';
import type {
  AudioBufferLike,
  AudioContextLike,
  AudioNodeLike,
  EffectsMixer,
  GainLike,
} from '../src/audio/audio.types';
import { createMatch } from '../src/features/battle/match/match';
import { families } from '../src/features/arsenal/arsenal';
import { assetEntry, at, must } from './helpers/runtime';

const cueTable: Readonly<Record<string, readonly number[]>> = cues;

test('the score and sprite are hashed resources, with isolated clip ranges', () => {
  for (const key of [...Object.keys(music.lobby), ...Object.keys(music.match), 'foley']) {
    const asset = assetEntry('audio/' + key);
    assert.ok(asset);
    assert.ok(asset.size > 0);
    assert.ok(asset.path.endsWith(key + '.mp3'));
  }
  let end = 0;
  for (const range of Object.values(cues)) {
    const offset = at(range, 0),
      length = at(range, 1);
    assert.ok(length > 0 && offset - end > 0.03);
    end = offset + length;
  }
  const bossTheme = assetEntry('audio/iron-choir');
  assert.ok(bossTheme, 'dedicated boss theme must be a hashed asset');
  assert.ok(bossTheme.size > 1_000_000);
  assert.ok(bossTheme.path.endsWith('iron-choir.wav'));
});

test('distant shots lose treble and level, with symmetrical stereo positioning', () => {
  const near = placement(66, 0, true),
    east = placement(480, 0, true),
    west = placement(-480, 0, true);
  assert.ok(east.pan > 0 && east.pan < 1);
  assert.equal(east.pan, -west.pan);
  assert.equal(east.gain, west.gain);
  assert.ok(east.gain < near.gain && east.cutoff < near.cutoff);
  assert.ok(placement(0, 300, true).gain < near.gain);
  assert.equal(placement(0, 0, false).gain, 1);
});

test('weapon slots select distinct cues, rotate takes and reserve local feedback', () => {
  const starts: number[][] = [];
  const gain = { cancelScheduledValues() {}, setTargetAtTime() {} };
  const node = () => ({
    gain,
    connect() {},
    pan: {},
    playbackRate: {},
    start(...args: number[]) {
      starts.push(args);
    },
  });
  const ac = {
    createGain: node,
    createBufferSource: node,
    createStereoPanner: node,
  };
  const fx = effects(ac as unknown as AudioContextLike, {} as unknown as AudioBufferLike, {
    bus: {} as unknown as EffectsMixer['bus'],
    score: { gain } as unknown as GainLike,
  });
  for (const [i, name] of families.entries()) {
    fx.play(name === 'launcher' ? 'rocket' : name === 'melee' ? 'blade' : name, { remote: true }, i);
  }
  assert.equal(new Set(starts.map((s) => at(s, 1))).size, families.length);
  starts.length = 0;
  for (let i = 0; i < 4; i++) fx.play('rifle', { remote: true }, 20 + i * 0.1);
  assert.deepEqual(
    starts.map((s) => at(s, 1)),
    [1, 2, 0, 1].map((i) => at(must(cueTable['rifle' + i], 'rifle cue'), 0)),
  );
  fx.play('rifle', { remote: true }, 20.32);
  assert.equal(starts.length, 4);
  fx.play('rifle', {}, 20.32);
  assert.equal(starts.length, 6);
  assert.ok(at(must(starts.at(-1)), 0) > at(must(starts.at(-2)), 0));
  fx.thrust(true, false, 21);
  fx.thrust(true, false, 21.1);
  assert.equal(starts.length, 7);
  assert.equal(at(must(starts.at(-1)), 1), at(cues.jet, 0));
});

test('the local handgun reload follows all five animation cues', () => {
  const log: string[] = [];
  const game = createMatch(
    0,
    (name, data) => {
      if (!data?.remote) log.push(name);
    },
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    { random: Math.random, now: Date.now },
  );
  game.step(1 / 180, { swap: 2 });
  for (let i = 0; i < 55; i++) game.step(1 / 180);
  game.step(1 / 180, { fire: true });
  game.step(1 / 180, { K: { KeyR: true } });
  for (let i = 0; i < 300; i++) game.step(1 / 180);
  const expected = ['draw', 'handgun', 'release', 'out', 'insert', 'rack', 'lock'];
  assert.deepEqual(
    log.filter((key) => expected.includes(key)),
    expected,
  );
});

test('late playback cannot replace the selected track or restart music on pause', async () => {
  const players: Media[] = [],
    queue: Array<(value: void | PromiseLike<void>) => void> = [],
    labels: string[] = [];
  vi.useFakeTimers({ toFake: ['setTimeout'] });
  const ac = {
    currentTime: 0,
    createMediaElementSource: () => ({ connect() {} }),
    createGain: () => ({
      connect() {},
      gain: {
        cancelScheduledValues() {},
        setValueAtTime() {},
        setTargetAtTime() {},
      },
    }),
  };
  class Media {
    src = '';
    paused = true;
    ended = false;
    duration = 0;
    currentTime = 0;
    ontimeupdate: () => unknown = () => {};
    onended: () => unknown = () => {};
    constructor() {
      players.push(this);
    }
    play(): Promise<void> {
      this.paused = false;
      return new Promise((resolve) => queue.push(resolve));
    }
    pause(): void {
      this.paused = true;
    }
  }
  const score = soundtrack(
    ac as unknown as AudioContextLike,
    {} as unknown as AudioNodeLike,
    (key) => key,
    (key) => labels.push(key),
    Media,
  );
  const resolveNext = (): void => {
    const resolve = queue.shift();
    assert.ok(resolve);
    resolve();
  };
  score.sync('lobby', false);
  assert.equal(queue.length, 0);
  score.sync('lobby', true);
  score.select('aurora');
  resolveNext();
  resolveNext();
  await Promise.resolve();
  score.sync('match', true);
  resolveNext();
  await Promise.resolve();
  vi.advanceTimersByTime(1500);
  assert.ok(at(players, 0).paused);
  assert.equal(at(players, 1).src, 'audio/slipstream');
  score.sync('match', true);
  assert.equal(queue.length, 0);
  at(players, 1).duration = 180;
  at(players, 1).currentTime = 177;
  at(players, 1).ontimeupdate();
  assert.deepEqual(labels, ['lanterns', 'aurora', 'slipstream', 'furnace']);
  score.sync('match', false);
  resolveNext();
  await Promise.resolve();
  vi.advanceTimersByTime(1500);
  assert.ok(players.every((p) => p.paused));
  vi.useRealTimers();
});
