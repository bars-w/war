import { describe, expect, test } from 'vitest';
import { getLevel } from './config';
import { createMatchKernel, KERNEL_STEP_SECONDS } from '../battle/kernel/match-kernel';
import { projectRemoteSnapshot } from '../online/remote-view';
import { createMatch } from '../battle/match/match';
import { DOMINATION } from '../battle/modes/domination';

const FOUNDRY = getLevel('foundry');
const dt = 1 / 180;

function quietMatch(hero: number) {
  const game = createMatch(
    hero,
    undefined,
    undefined,
    undefined,
    DOMINATION,
    'foundry',
    undefined,
    undefined,
    {
      random: Math.random,
      now: Date.now,
    },
  );
  // Keep bots out of the way for deterministic single-fighter traversal tests.
  for (const fighter of game.state.P.slice(1)) fighter.dead = 500;
  return game;
}

describe('foundry in the real match kernel', () => {
  for (const [index, mode] of ['domination', 'artifact', 'crystal', 'survival'].entries()) {
    test(`${mode} initialises, simulates and places its objectives on the foundry`, () => {
      const kernel = createMatchKernel({
        seed: 0x51a7 + index,
        matchId: 200 + index,
        mode,
        levelId: 'foundry',
        hero: index % 4,
        humans: [{ index: 0 }],
      });
      for (let tick = 0; tick < 360; tick++) {
        kernel.step({
          0: {
            move: tick < 120 ? 1 : tick < 240 ? -1 : 0,
            aimX: 1700 + 240 * Math.sin(tick / 24),
            aimY: 740 + 30 * Math.cos(tick / 17),
            fire: tick % 4 === 0,
            jump: tick === 20 || tick === 160,
            jet: tick >= 20 && tick < 28,
            down: tick >= 100 && tick < 112,
          },
        });
      }
      const snapshot = kernel.snapshot();
      expect(snapshot.levelId).toBe('foundry');
      expect(snapshot.mode).toBe(mode);
      expect(snapshot.tick).toBe(360);
      expect(snapshot.elapsedSeconds).toBeCloseTo(360 * KERNEL_STEP_SECONDS, 6);
      expect(snapshot.fighters.length).toBeGreaterThanOrEqual(6);
      expect(Number.isFinite(snapshot.time)).toBe(true);
      expect(snapshot.score.every(Number.isFinite)).toBe(true);
      for (const fighter of snapshot.fighters) {
        for (const value of [
          fighter.x,
          fighter.y,
          fighter.vx,
          fighter.vy,
          fighter.hp,
          fighter.shield,
          fighter.maxHp,
        ])
          expect(Number.isFinite(value), `${mode} fighter ${fighter.index}`).toBe(true);
        expect(fighter.x).toBeGreaterThanOrEqual(21);
        expect(fighter.x).toBeLessThanOrEqual(FOUNDRY.width - 21);
        expect(fighter.y).toBeGreaterThanOrEqual(34 - 1e-6);
        expect(fighter.y).toBeLessThanOrEqual(989 + 1e-6);
      }
      for (const projectile of snapshot.projectiles)
        expect(Number.isFinite(projectile.x + projectile.y)).toBe(true);
      if (mode === 'domination') {
        expect(snapshot.control?.points.map((point) => point.id)).toEqual(['A', 'B', 'C']);
        expect(snapshot.control?.points.map((point) => point.y)).toEqual([682, 842, 682]);
        expect(snapshot.control?.points.map((point) => point.x)).toEqual([1730, 2520, 3310]);
        expect(snapshot.objective).toBeNull();
      } else if (mode === 'artifact') {
        expect(snapshot.objective?.artifact).toBe(true);
        expect(snapshot.objective?.crates).toHaveLength(0);
        expect(snapshot.objective?.loot.length).toBeGreaterThanOrEqual(1);
        expect(snapshot.objective?.bases.map((base) => base.x)).toEqual([250, 4790]);
        expect(snapshot.control).toBeNull();
      } else if (mode === 'crystal') {
        expect(snapshot.objective?.artifact).toBe(false);
        expect(snapshot.objective?.crates).toHaveLength(3);
        expect(snapshot.objective?.crates.map((crate) => crate.x)).toEqual([1730, 2520, 3310]);
        expect(snapshot.objective?.bases).toHaveLength(2);
      } else {
        expect(snapshot.round?.siege).toBe(true);
        expect(snapshot.fighters).toHaveLength(8);
        expect(snapshot.fighters.filter((fighter) => fighter.team === 1)).toHaveLength(4);
      }
    });
  }

  test('the online projection renders a foundry snapshot with its own width and control points', () => {
    const kernel = createMatchKernel({
      seed: 77,
      matchId: 501,
      mode: 'domination',
      levelId: 'foundry',
      hero: 2,
    });
    for (let tick = 0; tick < 150; tick++)
      kernel.step({ 0: { move: 1, aimX: 2000, aimY: 720, fire: tick % 5 === 0, jump: tick === 30 } });
    const snapshot = kernel.snapshot();
    const remote = projectRemoteSnapshot(snapshot, { localSeat: 0 });
    expect(remote.level.id).toBe('foundry');
    expect(remote.level.width).toBe(5040);
    expect(remote.level.name).toBe('Литейный двор');
    expect(remote.p.level).toBe(remote.level);
    expect(remote.control?.points.map((point) => point.x)).toEqual([1730, 2520, 3310]);
    expect(remote.X).toBeGreaterThanOrEqual(0);
    expect(remote.X).toBeLessThanOrEqual(5040 - 1280 / remote.zoom);
    expect(remote.Y).toBeGreaterThanOrEqual(0);
    expect(Number.isFinite(remote.p.x + remote.p.y + remote.X + remote.Y + remote.zoom)).toBe(true);
    // Bot-only spectator seats and empty snapshots still fall back cleanly.
    const standby = projectRemoteSnapshot(snapshot, { localSeat: 5 });
    expect(standby.level.id).toBe('foundry');
    expect([standby.p.x, standby.p.y].every(Number.isFinite)).toBe(true);
  });
});

describe('foundry traversal with ordinary inputs', () => {
  for (let hero = 0; hero < 4; hero++)
    test(`hero ${hero} can jump the first well and climb the mezzanine to furnace A`, () => {
      const game = quietMatch(hero);
      const p = game.state.p;
      let jumped = false;
      let jumps = 0;
      let onMezzanine = false;
      for (let tick = 0; tick < 2000; tick++) {
        // Jump over the first well, then vault any ingot stack that stops us.
        const press = p.ground && p.x >= 750 && (!jumped || p.u < 40);
        if (p.x >= 750 && !jumped) jumped = true;
        if (press) jumps++;
        game.step(dt, { K: { KeyD: true }, jump: press });
        expect(Number.isFinite(p.x + p.y + p.u + p.v)).toBe(true);
        // Standing on terrace A or its approach ramp is the proof of passage.
        if (p.ground && p.x > 1500 && p.x < 2300 && p.y <= 842.5) onMezzanine = true;
      }
      expect(jumped).toBe(true);
      expect(jumps).toBeGreaterThanOrEqual(2);
      expect(onMezzanine).toBe(true);
      expect(p.x).toBeGreaterThan(1500);
    });

  for (let hero = 0; hero < 4; hero++)
    test(`hero ${hero} launches from the charging pad and lands safely`, () => {
      const game = quietMatch(hero);
      const p = game.state.p;
      const pad = FOUNDRY.pads[0];
      expect(pad).toBeDefined();
      if (!pad) return;
      Object.assign(p, { x: pad[0], y: pad[1], u: 0, v: 0, ground: true });
      let peak = p.y;
      for (let tick = 0; tick < 540; tick++) {
        game.step(dt, { K: { KeyD: true }, jump: tick === 0 });
        peak = Math.min(peak, p.y);
        expect(Number.isFinite(p.x + p.y + p.u + p.v)).toBe(true);
      }
      expect(pad[1] - peak).toBeGreaterThan(350);
      expect(p.ground).toBe(true);
      expect(p.x).toBeGreaterThan(0);
      expect(p.x).toBeLessThan(FOUNDRY.width);
      expect(p.y).toBeLessThanOrEqual(989);
    });
});
