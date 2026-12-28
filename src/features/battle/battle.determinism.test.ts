import { describe, expect, test } from 'vitest';
import { Rng } from '../../core/Rng';
import { createMatch } from './match/match';
import type { Match, MatchCommand } from './match/model';

const FIXED_NOW = 1_700_000_000_000;
const STEP = 1 / 180;

function seededMatch(mode: string, seed: number): Match {
  const rng = new Rng(seed);
  return createMatch(2, undefined, undefined, undefined, mode, 'ridge', [], null, {
    random: () => rng.next(),
    now: () => FIXED_NOW,
  });
}

function command(tick: number): MatchCommand {
  return {
    K: { KeyD: tick % 240 < 120, KeyA: tick % 240 >= 120, KeyG: tick % 180 === 0 },
    jump: tick > 0 && tick % 138 === 0,
    fire: tick % 11 === 0,
    shield: tick % 173 === 0,
    swap: tick % 500 === 0 ? 4 : 0,
  };
}

function project(match: Match): unknown {
  const { state } = match;
  return {
    score: [...state.score],
    time: state.t,
    mode: state.mode,
    projectiles: state.B.map((b) => [b.x, b.y, b.l]),
    objective: state.objective?.loot.map((l) => [l.x, l.y, l.remaining ?? null]),
    actors: state.P.map((a) => [
      a.x,
      a.y,
      a.hp,
      a.shield,
      a.ammo,
      a.kills,
      a.gun,
      a.ai,
      a.target ? a.target.i : -1,
    ]),
  };
}

describe('battle deterministic dependencies', () => {
  test('the same seed and clock produce the same artifact match evolution', () => {
    const first = seededMatch('artifact', 0x51a7);
    const second = seededMatch('artifact', 0x51a7);
    for (let tick = 0; tick < 1_200; tick++) {
      const cmd = command(tick);
      first.step(STEP, cmd);
      second.step(STEP, cmd);
    }
    expect(second.state.id).toBe(first.state.id + 1);
    expect(project(second)).toEqual(project(first));
    expect(first.state.mode).toBe(1);
    expect(first.state.P.every((actor) => Number.isFinite(actor.x + actor.y + actor.hp))).toBe(true);
  });

  test('injected clock controls match identity without wall time', () => {
    const match = seededMatch('team', 7);
    expect(match.state.id).toBeGreaterThanOrEqual(FIXED_NOW);
    expect(match.state.id).toBeLessThan(FIXED_NOW + 100);
  });
});
