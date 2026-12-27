import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GameLoop } from './GameLoop';

describe('GameLoop', () => {
  let callbacks: Map<number, FrameRequestCallback>;
  let nextHandle: number;
  let now: number;

  beforeEach(() => {
    callbacks = new Map<number, FrameRequestCallback>();
    nextHandle = 1;
    now = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback): number => {
      const handle = nextHandle;
      nextHandle += 1;
      callbacks.set(handle, callback);
      return handle;
    });
    vi.stubGlobal('cancelAnimationFrame', (handle: number): void => {
      callbacks.delete(handle);
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  function runFrame(timestamp: number): void {
    const entry = [...callbacks.entries()][0];
    if (!entry) throw new Error('No frame scheduled');
    callbacks.delete(entry[0]);
    entry[1](timestamp);
  }

  it('starts once, clamps large deltas and ignores invalid time travel', () => {
    const ticks: number[] = [];
    const loop = new GameLoop({ onTick: (dt) => ticks.push(dt), maxDeltaSeconds: 0.05 });
    expect(loop.isRunning).toBe(false);
    loop.start();
    loop.start();
    expect(loop.isRunning).toBe(true);
    expect(callbacks.size).toBe(1);
    runFrame(1016);
    runFrame(2016);
    runFrame(2000);
    expect(ticks[0]).toBeCloseTo(0.016, 8);
    expect(ticks[1]).toBe(0.05);
    expect(ticks[2]).toBe(0);
    loop.stop();
    loop.stop();
    expect(loop.isRunning).toBe(false);
    expect(callbacks.size).toBe(0);
  });

  it('reports a tick error once and stops requesting frames', () => {
    const onError = vi.fn();
    const onTick = vi.fn(() => {
      throw new Error('boom');
    });
    const loop = new GameLoop({ onTick, onError });
    loop.start();
    runFrame(1016);
    expect(onError).toHaveBeenCalledTimes(1);
    expect(loop.isRunning).toBe(false);
    expect(callbacks.size).toBe(0);
  });
});
