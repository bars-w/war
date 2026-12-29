import { describe, expect, test } from 'vitest';
import { getLevel } from './config';
import { createMatchKernel, KERNEL_STEP_SECONDS } from '../battle/kernel/match-kernel';
import { projectRemoteSnapshot } from '../online/remote-view';
import { createMatch } from '../battle/match/match';
import { DOMINATION } from '../battle/modes/domination';

const dt = 1 / 180;
const ARENAS = [
  {
    level: getLevel('foundry'),
    name: 'Литейный двор',
    sitesX: [1730, 2520, 3310],
    sitesY: [682, 842, 682],
    baseX: [250, 4790],
  },
  {
    level: getLevel('reactor'),
    name: 'Реакторный контур',
    sitesX: [1750, 2240, 2730],
    sitesY: [706, 594, 706],
    baseX: [250, 4230],
  },
] as const;

function quietMatch(levelId: string, hero: number) {
  const game = createMatch(hero, undefined, undefined, undefined, DOMINATION, levelId, undefined, undefined, {
    random: Math.random,
    now: Date.now,
  });
  // Keep bots out of the way for deterministic single-fighter traversal tests.
  for (const fighter of game.state.P.slice(1)) fighter.dead = 500;
  return game;
}

for (const arena of ARENAS) {
  const { level, name, sitesX, sitesY, baseX } = arena;
  describe(`${level.id} in the real match kernel`, () => {
    for (const [index, mode] of ['domination', 'artifact', 'crystal', 'survival'].entries()) {
      test(`${mode} initialises, simulates and places its objectives on the ${level.id}`, () => {
        const kernel = createMatchKernel({
          seed: 0x51a7 + index,
          matchId: 200 + index,
          mode,
          levelId: level.id,
          hero: index % 4,
          humans: [{ index: 0 }],
        });
        for (let tick = 0; tick < 360; tick++) {
          kernel.step({
            0: {
              move: tick < 120 ? 1 : tick < 240 ? -1 : 0,
              aimX: sitesX[0] + 240 * Math.sin(tick / 24),
              aimY: 700 + 40 * Math.cos(tick / 17),
              fire: tick % 4 === 0,
              jump: tick === 20 || tick === 160,
              jet: tick >= 20 && tick < 28,
              down: tick >= 100 && tick < 112,
            },
          });
        }
        const snapshot = kernel.snapshot();
        expect(snapshot.levelId).toBe(level.id);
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
            expect(Number.isFinite(value), `${level.id} ${mode} fighter ${fighter.index}`).toBe(true);
          expect(fighter.x).toBeGreaterThanOrEqual(21);
          expect(fighter.x).toBeLessThanOrEqual(level.width - 21);
          expect(fighter.y).toBeGreaterThanOrEqual(34 - 1e-6);
          expect(fighter.y).toBeLessThanOrEqual(989 + 1e-6);
        }
        for (const projectile of snapshot.projectiles)
          expect(Number.isFinite(projectile.x + projectile.y)).toBe(true);
        if (mode === 'domination') {
          expect(snapshot.control?.points.map((point) => point.id)).toEqual(['A', 'B', 'C']);
          expect(snapshot.control?.points.map((point) => point.y)).toEqual(sitesY);
          expect(snapshot.control?.points.map((point) => point.x)).toEqual(sitesX);
          expect(snapshot.objective).toBeNull();
        } else if (mode === 'artifact') {
          expect(snapshot.objective?.artifact).toBe(true);
          expect(snapshot.objective?.crates).toHaveLength(0);
          expect(snapshot.objective?.loot.length).toBeGreaterThanOrEqual(1);
          expect(snapshot.objective?.bases.map((base) => base.x)).toEqual(baseX);
          expect(snapshot.control).toBeNull();
        } else if (mode === 'crystal') {
          expect(snapshot.objective?.artifact).toBe(false);
          expect(snapshot.objective?.crates).toHaveLength(3);
          expect(snapshot.objective?.crates.map((crate) => crate.x)).toEqual(sitesX);
          expect(snapshot.objective?.bases).toHaveLength(2);
        } else {
          expect(snapshot.round?.siege).toBe(true);
          expect(snapshot.fighters).toHaveLength(8);
          expect(snapshot.fighters.filter((fighter) => fighter.team === 1)).toHaveLength(4);
        }
      });
    }

    test(`the online projection renders a ${level.id} snapshot with its own width and control points`, () => {
      const kernel = createMatchKernel({
        seed: 77,
        matchId: 501,
        mode: 'domination',
        levelId: level.id,
        hero: 2,
      });
      for (let tick = 0; tick < 150; tick++)
        kernel.step({ 0: { move: 1, aimX: 2000, aimY: 720, fire: tick % 5 === 0, jump: tick === 30 } });
      const snapshot = kernel.snapshot();
      const remote = projectRemoteSnapshot(snapshot, { localSeat: 0 });
      expect(remote.level.id).toBe(level.id);
      expect(remote.level.width).toBe(level.width);
      expect(remote.level.name).toBe(name);
      expect(remote.p.level).toBe(remote.level);
      expect(remote.control?.points.map((point) => point.x)).toEqual(sitesX);
      expect(remote.control?.points.map((point) => point.y)).toEqual(sitesY);
      expect(remote.X).toBeGreaterThanOrEqual(0);
      expect(remote.X).toBeLessThanOrEqual(level.width - 1280 / remote.zoom);
      expect(remote.Y).toBeGreaterThanOrEqual(0);
      expect(Number.isFinite(remote.p.x + remote.p.y + remote.X + remote.Y + remote.zoom)).toBe(true);
      // Bot-only spectator seats and empty snapshots still fall back cleanly.
      const standby = projectRemoteSnapshot(snapshot, { localSeat: 5 });
      expect(standby.level.id).toBe(level.id);
      expect([standby.p.x, standby.p.y].every(Number.isFinite)).toBe(true);
    });
  });
}

describe('foundry traversal with ordinary inputs', () => {
  for (let hero = 0; hero < 4; hero++)
    test(`hero ${hero} can jump the first well and climb the mezzanine to furnace A`, () => {
      const game = quietMatch('foundry', hero);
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
});

describe('reactor traversal with ordinary inputs', () => {
  for (let hero = 0; hero < 4; hero++)
    test(`hero ${hero} runs the crown arch from the left box to the right box`, () => {
      const game = quietMatch('reactor', hero);
      const p = game.state.p;
      let jumped = false;
      let jumps = 0;
      let onBox = false;
      let onCrown = false;
      let onRightBox = false;
      for (let tick = 0; tick < 2200; tick++) {
        // Jump over the first well, then vault every capacitor cell that stops us.
        const press = p.ground && p.x >= 700 && (!jumped || p.u < 40);
        if (p.x >= 700 && !jumped) jumped = true;
        if (press) jumps++;
        game.step(dt, { K: { KeyD: true }, jump: press });
        expect(Number.isFinite(p.x + p.y + p.u + p.v)).toBe(true);
        if (p.ground && p.x > 1600 && p.x < 1940 && p.y <= 706.5) onBox = true;
        if (p.ground && p.x > 2060 && p.x < 2420 && p.y <= 594.5) onCrown = true;
        if (p.ground && p.x > 2540 && p.x < 2900 && p.y <= 706.5) onRightBox = true;
      }
      expect(jumped).toBe(true);
      expect(jumps).toBeGreaterThanOrEqual(2);
      expect(onBox).toBe(true);
      expect(onCrown).toBe(true);
      expect(onRightBox).toBe(true);
      expect(p.x).toBeGreaterThan(2900);
    });

  for (let hero = 0; hero < 4; hero++)
    test(`hero ${hero} steers the start pads into both side pockets`, () => {
      for (const side of [-1, 1] as const) {
        const game = quietMatch('reactor', hero);
        const p = game.state.p;
        const pad = side < 0 ? [620, 840] : [3860, 840];
        Object.assign(p, { x: pad[0], y: pad[1], u: 0, v: 0, ground: true });
        let onPocket = false,
          released = false;
        for (let tick = 0; tick < 400; tick++) {
          // Steer outward over the pocket, then release so air drag settles on it.
          if (!released && p.x <= 365) released = true;
          if (!released && p.x >= 4115) released = true;
          const outward = side < 0 ? !released : !released;
          game.step(dt, { K: outward ? { [side < 0 ? 'KeyA' : 'KeyD']: true } : {}, jump: tick === 0 });
          if (p.ground && Math.abs(p.y - 704) < 0.1 && p.x > 106 && p.x < 4374) {
            const inLeft = p.x > 106 && p.x < 414,
              inRight = p.x > 4066 && p.x < 4374;
            if (inLeft || inRight) onPocket = true;
          }
        }
        expect(onPocket, `hero ${hero} pocket ${side}`).toBe(true);
        expect(p.ground).toBe(true);
        expect(p.y).toBeCloseTo(704, 3);
      }
    });

  for (let hero = 0; hero < 4; hero++)
    test(`hero ${hero} steers the pod pads onto both ring galleries`, () => {
      for (const side of [-1, 1] as const) {
        const game = quietMatch('reactor', hero);
        const p = game.state.p;
        const pad = side < 0 ? [1884, 706] : [2596, 706];
        Object.assign(p, { x: pad[0], y: pad[1], u: 0, v: 0, ground: true });
        let onRing = false,
          released = false;
        for (let tick = 0; tick < 420; tick++) {
          if (!released && p.x <= 1715) released = true;
          if (!released && p.x >= 2765) released = true;
          game.step(dt, { K: released ? {} : { [side < 0 ? 'KeyA' : 'KeyD']: true }, jump: tick === 0 });
          if (p.ground && Math.abs(p.y - 470) < 0.1) {
            const inLeft = p.x > 1566 && p.x < 1854,
              inRight = p.x > 2626 && p.x < 2914;
            if (inLeft || inRight) onRing = true;
          }
        }
        expect(onRing, `hero ${hero} ring ${side}`).toBe(true);
        expect(p.ground).toBe(true);
        expect(p.y).toBeCloseTo(470, 3);
      }
    });
});

describe('launch pads across the arenas', () => {
  for (const { level } of ARENAS) {
    test(`every hero is boosted off all ${level.pads.length} ${level.id} pads and lands back safely`, () => {
      for (let hero = 0; hero < 4; hero++) {
        for (const [padIndex, pad] of level.pads.entries()) {
          const [x, y] = pad;
          expect(pad[2], `${level.id} pad ${padIndex} powered`).toBe(true);
          const game = quietMatch(level.id, hero);
          const p = game.state.p;
          Object.assign(p, { x, y, u: 0, v: 0, ground: true });
          let peak = p.y;
          for (let tick = 0; tick < 540; tick++) {
            // No steering: the magnetic pad lifts straight up and sets the
            // fighter back on the same deck.
            game.step(dt, { jump: tick === 0 });
            peak = Math.min(peak, p.y);
            expect(Number.isFinite(p.x + p.y + p.u + p.v)).toBe(true);
          }
          expect(y - peak, `${level.id} pad ${padIndex} hero ${hero} rise`).toBeGreaterThan(350);
          expect(p.ground, `${level.id} pad ${padIndex} hero ${hero} landed`).toBe(true);
          expect(Math.abs(p.x - x), `${level.id} pad ${padIndex} hero ${hero} drift`).toBeLessThan(6);
          expect(p.y, `${level.id} pad ${padIndex} hero ${hero} height`).toBeCloseTo(y, 4);
        }
      }
    });
  }
});
