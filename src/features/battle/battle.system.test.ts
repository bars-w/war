import { describe, expect, test } from 'vitest';
import type { SettlementState } from '../career/career.types';
import { Rng } from '../../core/Rng';
import { createBattleSystem } from './battle.system';
import { createControl, updateControl } from './modes/domination';
import { objectiveStep } from './modes/objectives';
import type { Objective } from './match/model';
import type { BattleEnvironment } from './match/match';

const NOW = 1_760_000_000_000;
function environment(seed: number): BattleEnvironment {
  const rng = new Rng(seed);
  return { random: () => rng.next(), now: () => NOW };
}

describe('BattleSystem boundary', () => {
  test('wraps setup, fixed stepping and a plain career-compatible summary', () => {
    const system = createBattleSystem(
      { hero: 2, gameType: 'artifact', levelId: 'ridge' },
      { environment: environment(42) },
    );
    const settlementView: SettlementState = system.summary();
    expect(settlementView.id).toBeGreaterThanOrEqual(NOW);
    expect(system.snapshot.gameType).toBe('artifact');
    expect(system.finished).toBe(false);
    expect(Object.isFrozen(system.snapshot)).toBe(true);
    const started = system.snapshot.t;
    for (let tick = 0; tick < 240; tick++) {
      system.step(1 / 180, { K: { KeyD: tick % 20 < 10 }, fire: tick % 17 === 0, jump: tick === 45 });
    }
    const summary = system.summary();
    expect(system.snapshot.t).toBeLessThan(started);
    expect(system.snapshot.X + system.snapshot.Y).not.toBe(0);
    expect(system.snapshot.t).toBeCloseTo(started - 240 / 180, 6);
    expect(summary.mode).toBe(1);
    expect(summary.score).toEqual(system.snapshot.score);
    expect(summary.score).not.toBe(system.snapshot.score);
    expect(summary.weaponUse).not.toBe(system.snapshot.weaponUse);
    expect(summary.p.h).toBe(2);
    expect(Number.isFinite(summary.damage + summary.activeSeconds)).toBe(true);
    expect(summary.level).toEqual({ id: 'ridge' });
  });

  test('dispose is idempotent and prevents further simulation', () => {
    const system = createBattleSystem({ hero: 0 }, { environment: environment(7) });
    system.step(1 / 180);
    system.dispose();
    system.dispose();
    expect(() => system.step(1 / 180)).toThrow('disposed');
    expect(system.summary().id).toBeGreaterThanOrEqual(NOW);
  });

  test('trial summaries copy mutable split telemetry', () => {
    const system = createBattleSystem({ hero: 0, course: { best: [1200] } }, { environment: environment(9) });
    const summary = system.summary();
    expect(summary.trial).not.toBeNull();
    expect(summary.trial?.best).toEqual([1200]);
    expect(summary.trial?.best).not.toBe(system.snapshot.trial?.best);
    expect(summary.trial?.splits).not.toBe(system.snapshot.trial?.splits);
  });

  test('campaign modifiers override duration and score limit without touching global rules', () => {
    const system = createBattleSystem(
      { hero: 0, gameType: 'domination', modifiers: { seconds: 123, limit: 300 } },
      { environment: environment(11) },
    );
    expect(system.snapshot.modeSeconds).toBe(123);
    expect(system.snapshot.modeLimit).toBe(300);
    expect(system.snapshot.t).toBe(123);
    system.step(1 / 180);
    expect(system.snapshot.t).toBeCloseTo(123 - 1 / 180, 6);
    system.dispose();
  });

  test('control capture income stops at the supplied per-mission limit', () => {
    const control = createControl();
    for (const zone of control.points) zone.owner = 0;
    const score = [0, 0];
    expect(updateControl(control, [], score, 2, undefined, 5)).toBe(true);
    expect(score).toEqual([5, 0]);
    // Default limit is unchanged after the override call.
    const freshScore = [0, 0];
    expect(updateControl(createControl(), [], freshScore, 1)).toBe(false);
  });

  test('delivery objectives finish at the per-mission score limit', () => {
    const objective: Objective = {
      mode: 'crystal',
      bases: [],
      marks: [],
      crates: [],
      loot: [],
      artifact: false,
      time: [0, 0],
    };
    expect(
      objectiveStep(
        objective,
        [],
        [59, 0],
        1 / 180,
        () => {},
        () => 0.5,
        60,
      ),
    ).toBe(false);
    expect(
      objectiveStep(
        objective,
        [],
        [60, 0],
        1 / 180,
        () => {},
        () => 0.5,
        60,
      ),
    ).toBe(true);
  });
});
