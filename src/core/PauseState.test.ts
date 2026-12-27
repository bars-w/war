import { describe, expect, it, vi } from 'vitest';
import { PauseState } from './PauseState';

describe('PauseState', () => {
  it('keeps user and focus pauses independent from an ad pause', () => {
    const pause = new PauseState();
    const listener = vi.fn();
    pause.subscribe(listener);

    pause.set('user', true);
    pause.set('ad', true);
    expect(pause.isPaused).toBe(true);
    pause.set('ad', false);
    expect(pause.isPaused).toBe(true);
    expect(pause.has('user')).toBe(true);

    pause.set('focus', true);
    expect(pause.snapshot()).toEqual(new Set(['user', 'focus']));
    pause.clear();
    expect(pause.isPaused).toBe(false);
    expect(listener).toHaveBeenCalledTimes(5);
  });

  it('ignores duplicate state changes and unsubscribes cleanly', () => {
    const pause = new PauseState();
    const listener = vi.fn();
    const unsubscribe = pause.subscribe(listener);
    expect(pause.set('user', false)).toBe(false);
    expect(pause.set('user', true)).toBe(true);
    expect(pause.set('user', true)).toBe(false);
    pause.clear();
    pause.clear();
    unsubscribe();
    pause.set('focus', true);
    expect(listener).toHaveBeenCalledTimes(2);
    expect(pause.has('focus')).toBe(true);
  });
});
