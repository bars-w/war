import { describe, expect, it } from 'vitest';
import {
  TAU,
  clamp,
  clamp01,
  damp,
  dampAngle,
  distance2D,
  easeOutCubic,
  formatDuration,
  guardDelta,
  lerp,
  normalize2D,
} from './math';
import { Rng, hashString } from './Rng';

describe('core math', () => {
  it('clamps, interpolates and guards deltas', () => {
    expect(clamp(12, -3, 5)).toBe(5);
    expect(clamp01(-1)).toBe(0);
    expect(lerp(10, 20, 0.25)).toBe(12.5);
    expect(guardDelta(Number.NaN)).toBe(0);
    expect(guardDelta(-2)).toBe(0);
    expect(guardDelta(0.4, 0.05)).toBe(0.05);
    expect(guardDelta(0.02, 0.05)).toBe(0.02);
  });

  it('damps frame-rate independently and follows the shortest angle', () => {
    expect(damp(0, 100, 8, 0.5)).toBeCloseTo(100 * (1 - Math.exp(-4)), 8);
    expect(distance2D(1, 2, 4, 6)).toBe(5);
    const nearPi = dampAngle(Math.PI - 0.05, -Math.PI + 0.05, 12, 0.2);
    expect(Math.abs(nearPi)).toBeGreaterThan(Math.PI - 0.05);
    expect(easeOutCubic(0)).toBe(0);
    expect(easeOutCubic(1)).toBe(1);
    expect(easeOutCubic(0.5)).toBeCloseTo(0.875, 8);
    expect(TAU).toBeCloseTo(6.283185307, 6);
  });

  it('clamps a 2D vector to the unit disc and formats durations', () => {
    expect(normalize2D(0, 0)).toEqual({ x: 0, y: 0 });
    expect(normalize2D(0.3, 0.4)).toEqual({ x: 0.3, y: 0.4 });
    const diagonal = normalize2D(3, 4);
    expect(Math.hypot(diagonal.x, diagonal.y)).toBeCloseTo(1, 8);
    expect(formatDuration(0)).toBe('00:00.0');
    expect(formatDuration(61_250)).toBe('01:01.2');
    expect(formatDuration(-10)).toBe('00:00.0');
  });
});

describe('deterministic Rng', () => {
  it('replays the same sequence for the same seed and differs for another seed', () => {
    const a = new Rng(12345);
    const b = new Rng(12345);
    const c = new Rng(54321);
    const first = [a.next(), a.next(), a.next()];
    expect([b.next(), b.next(), b.next()]).toEqual(first);
    expect(c.next()).not.toBe(first[0]);
    for (const value of first) {
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(1);
    }
  });

  it('produces bounded ranges, integers and deterministic picks', () => {
    const rng = new Rng(7);
    for (let i = 0; i < 50; i += 1) {
      const value = rng.range(-2, 3);
      expect(value).toBeGreaterThanOrEqual(-2);
      expect(value).toBeLessThanOrEqual(3);
      const integer = rng.integer(1, 4);
      expect(Number.isInteger(integer)).toBe(true);
      expect(integer).toBeGreaterThanOrEqual(1);
      expect(integer).toBeLessThanOrEqual(4);
    }
    expect(rng.pick([])).toBeUndefined();
    expect(['a', 'b', 'c']).toContain(rng.pick(['a', 'b', 'c']));
    expect(rng.chance(0)).toBe(false);
    expect(rng.chance(1)).toBe(true);
    expect(hashString('greenhouse')).toBe(hashString('greenhouse'));
    expect(hashString('greenhouse')).not.toBe(hashString('greenhousf'));
  });
});
