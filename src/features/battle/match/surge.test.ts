import { describe, expect, it } from 'vitest';
import { createMatch } from './match';
import type { Match } from './model';

const surge = { interval: 0.1, warning: 0.05, damage: 30, push: 200 };

function breach(): Match {
  const match = createMatch(
    0,
    () => {},
    undefined,
    undefined,
    'artifact',
    'ridge',
    [],
    null,
    { random: () => 0.5, now: () => 1000 },
    { seconds: 120, limit: 40, surge },
  );
  match.state.p.inv = 0;
  return match;
}

describe('turbine surge hazard', () => {
  it('warns first, then damages and pushes a standing fighter', () => {
    const match = breach();
    const p = match.state.p;
    const before = p.hp + p.shield;
    for (let i = 0; i < 10; i++) match.step(1 / 180);
    expect(match.state.surge?.warning).toBe(true);
    expect(p.hp + p.shield).toBe(before);

    for (let i = 0; i < 9; i++) match.step(1 / 180);
    expect(p.hp + p.shield).toBeLessThan(before);
    expect(before - (p.hp + p.shield)).toBeCloseTo(30, 5);
    expect(Math.abs(p.u)).toBeGreaterThan(100);
    expect(match.state.mode).toBe(1);
  });

  it('does not hit a fighter who crouches before the pressure drop', () => {
    const match = breach();
    const p = match.state.p;
    const before = p.hp + p.shield;
    for (let i = 0; i < 34; i++) match.step(1 / 180, { K: { KeyS: true } });
    expect(p.crouch).toBeGreaterThan(0.9);
    // One full surge has elapsed; the next warning is underway but not yet fired.
    expect(p.hp + p.shield).toBe(before);
    expect(Math.abs(p.u)).toBeLessThan(5);
  });

  it('repeats on its interval after an attack and exposes the countdown', () => {
    const match = breach();
    const p = match.state.p;
    p.inv = 0;
    for (let i = 0; i < 19; i++) match.step(1 / 180);
    const afterFirst = p.hp + p.shield;
    const firstTimer = match.state.surge?.timer ?? 0;
    expect(firstTimer).toBeGreaterThan(0.05);
    for (let i = 0; i < 24; i++) match.step(1 / 180);
    expect(p.hp + p.shield).toBeLessThan(afterFirst);
    expect(afterFirst - (p.hp + p.shield)).toBeCloseTo(30, 5);
    expect(match.state.surge?.timer ?? 0).toBeLessThan(surge.interval);
  });

  it('leaves unrestricted matches without a surge state', () => {
    const match = createMatch(0, () => {}, undefined, undefined, 'artifact', 'ridge', [], null, {
      random: () => 0.5,
      now: () => 1000,
    });
    for (let i = 0; i < 30; i++) match.step(1 / 180);
    expect(match.state.surge).toBeUndefined();
  });
});
