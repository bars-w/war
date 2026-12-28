import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AudioNodeLike } from './audio.types';
import { dispose, enable, setSuppressed, snd, toggleMute } from './audio';

class FakeParam {
  value = 0;
  setTargetAtTime(value: number): void {
    this.value = value;
  }
  setValueAtTime(value: number): void {
    this.value = value;
  }
  cancelScheduledValues(): void {}
  exponentialRampToValueAtTime(value: number): void {
    this.value = value;
  }
}

class FakeGain {
  readonly gain = new FakeParam();
  connect(): void {}
}

class FakeCompressor {
  readonly threshold = new FakeParam();
  readonly knee = new FakeParam();
  readonly ratio = new FakeParam();
  readonly attack = new FakeParam();
  readonly release = new FakeParam();
  connect(): void {}
}

class FakeOscillator {
  readonly frequency = new FakeParam();
  connect(): void {}
  start(): void {}
  stop(): void {}
}

/** Minimal WebAudio surface used by enable()/mixer()/snd(); no media elements. */
class FakeAudioContext {
  static instances: FakeAudioContext[] = [];
  readonly currentTime = 0;
  readonly state: AudioContextState = 'running';
  readonly destination = {} as AudioNodeLike;
  readonly gains: FakeGain[] = [];
  readonly oscillators: FakeOscillator[] = [];
  closeCalls = 0;

  constructor() {
    FakeAudioContext.instances.push(this);
  }
  createDynamicsCompressor(): FakeCompressor {
    return new FakeCompressor();
  }
  createGain(): FakeGain {
    const gain = new FakeGain();
    this.gains.push(gain);
    return gain;
  }
  createOscillator(): FakeOscillator {
    const oscillator = new FakeOscillator();
    this.oscillators.push(oscillator);
    return oscillator;
  }
  resume(): Promise<void> {
    return Promise.resolve();
  }
  suspend(): Promise<void> {
    return Promise.resolve();
  }
  close(): Promise<void> {
    this.closeCalls += 1;
    return Promise.resolve();
  }
}

const doc = { hidden: false, baseURI: 'http://localhost/' };

function busTargets(context: FakeAudioContext): number[] {
  // The first three gains created by mixer() are the music/sfx/clicks buses.
  return context.gains.slice(0, 3).map((gain) => gain.gain.value);
}

function firstContext(): FakeAudioContext {
  const context = FakeAudioContext.instances[0];
  if (!context) throw new Error('Audio context was not created');
  return context;
}

function latestContext(): FakeAudioContext {
  const context = FakeAudioContext.instances.at(-1);
  if (!context) throw new Error('Audio context was not created');
  return context;
}

describe('audio temporary suppression', () => {
  beforeEach(() => {
    doc.hidden = false;
    FakeAudioContext.instances = [];
    vi.stubGlobal('AudioContext', FakeAudioContext);
    vi.stubGlobal('document', doc);
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new Error('no audio asset in unit test'))),
    );
  });

  afterEach(() => {
    dispose();
    vi.unstubAllGlobals();
    FakeAudioContext.instances = [];
  });

  it('temporarily silences the mix during an ad without changing user mute and restores it', () => {
    enable();
    const context = firstContext();
    expect(busTargets(context)).toEqual([0.29, 0.78, 0.45]);

    setSuppressed('ad', true);
    expect(busTargets(context)).toEqual([0, 0, 0]);
    const oscillators = context.oscillators.length;
    snd('click', { menu: true });
    expect(context.oscillators).toHaveLength(oscillators);

    setSuppressed('ad', true);
    expect(busTargets(context)).toEqual([0, 0, 0]);
    setSuppressed('ad', false);
    expect(busTargets(context)).toEqual([0.29, 0.78, 0.45]);
    snd('click', { menu: true });
    expect(context.oscillators).toHaveLength(oscillators + 1);

    // The user's own mute stays in effect across the whole ad lifecycle.
    expect(toggleMute()).toBe(true);
    expect(busTargets(context)).toEqual([0, 0, 0]);
    setSuppressed('ad', true);
    setSuppressed('ad', false);
    expect(busTargets(context)).toEqual([0, 0, 0]);
    expect(toggleMute()).toBe(false);
    expect(busTargets(context)).toEqual([0.29, 0.78, 0.45]);
  });

  it('respects document.hidden when suppression is released', () => {
    enable();
    const context = firstContext();
    doc.hidden = true;
    setSuppressed('ad', true);
    setSuppressed('ad', false);
    expect(busTargets(context)).toEqual([0, 0, 0]);

    doc.hidden = false;
    enable();
    expect(busTargets(context)).toEqual([0.29, 0.78, 0.45]);
  });

  it('keeps independent reasons from clearing each other', () => {
    enable();
    const context = firstContext();
    setSuppressed('ad', true);
    setSuppressed('host', true);
    setSuppressed('ad', false);
    expect(busTargets(context)).toEqual([0, 0, 0]);
    setSuppressed('host', false);
    expect(busTargets(context)).toEqual([0.29, 0.78, 0.45]);

    setSuppressed('host', true);
    setSuppressed('ad', true);
    setSuppressed('host', false);
    expect(busTargets(context)).toEqual([0, 0, 0]);
    setSuppressed('ad', false);
    expect(busTargets(context)).toEqual([0.29, 0.78, 0.45]);
  });

  it('applies suppression requested before enable() and resets mute/suppression on dispose', () => {
    setSuppressed('host', true);
    setSuppressed('ad', true);
    enable();
    const first = firstContext();
    expect(busTargets(first)).toEqual([0, 0, 0]);

    setSuppressed('host', false);
    setSuppressed('ad', false);
    expect(busTargets(first)).toEqual([0.29, 0.78, 0.45]);

    setSuppressed('ad', true);
    setSuppressed('host', true);
    expect(toggleMute()).toBe(true);
    dispose();
    expect(first.closeCalls).toBe(1);

    enable();
    const second = latestContext();
    expect(second).not.toBe(first);
    expect(busTargets(second)).toEqual([0.29, 0.78, 0.45]);
  });
});
