import { describe, expect, test } from 'vitest';
import { centerSpawn, getLevel, levels } from './config';

describe('arena configuration', () => {
  test('retains the single ridge arena and its gameplay dimensions', () => {
    expect(levels).toHaveLength(1);
    const ridge = getLevel('ridge');
    expect(ridge.id).toBe('ridge');
    expect(ridge.width).toBe(4680);
    expect(ridge.spawns).toHaveLength(3);
    expect(ridge.sites).toHaveLength(3);
    expect(ridge.floors.length).toBeGreaterThan(30);
    for (const floor of ridge.floors) {
      expect(floor).toHaveLength(6);
      expect(floor.every((value) => value !== undefined && value !== null)).toBe(true);
      expect(floor.slice(0, 5).every(Number.isFinite)).toBe(true);
    }
    expect(centerSpawn(ridge)).toEqual([2340, 989]);
  });

  test('unknown or missing ids fall back to ridge without throwing', () => {
    expect(getLevel('missing')).toBe(getLevel('ridge'));
    expect(getLevel(undefined)).toBe(getLevel('ridge'));
  });
});
