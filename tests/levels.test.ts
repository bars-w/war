import { test } from 'vitest';
import assert from 'node:assert/strict';
import { levels, getLevel } from '../src/features/arena/config';
import { block, bodyHeight, collide } from '../src/features/battle/physics/solids';
import { move, hitHeight, lineOfFire } from '../src/features/battle/physics/physics';
import { navigate, routeGraph } from '../src/features/battle/ai/routes';
import { createMatch } from '../src/features/battle/match/match';
import { inside, DOMINATION } from '../src/features/battle/modes/domination';
import { floorY } from '../src/data/data';
import { initial, restore, settle } from '../src/features/career/career';
import type { BotCommand, Fighter, KeyState, Match } from '../src/features/battle/match/model';
import type { CollisionBody } from '../src/features/battle/physics/solids';
import { at, must } from './helpers/runtime';

const dt = 1 / 180;
const play = (map: string, h = 0): Match =>
  createMatch(h, undefined, undefined, undefined, DOMINATION, map, undefined, undefined, {
    random: Math.random,
    now: Date.now,
  });
function quiet(map: string, h = 0): Match {
  const game = play(map, h);
  for (const a of game.state.P.slice(1)) a.dead = 500;
  return game;
}
function tick(game: Match, n: number, K: KeyState = {}, jump = false): void {
  for (let i = 0; i < n; i++) game.step(dt, { K, jump: jump && i === 0 });
}
function outside(a: Fighter): void {
  const head = a.y - bodyHeight(a);
  assert.ok(a.x >= 21 && a.x <= (a.level.width ?? 2600) - 21 && head >= 34 - 1e-5 && a.y <= 989);
  for (const f of a.level.floors) {
    if (a.x < f[0] || a.x > f[2]) continue;
    const floor = floorY(f, a.x);
    assert.ok(a.y <= floor + 1e-5 || head >= floor + f[4] - 1e-5, [a.i, a.x, a.y, head, f].join(' '));
  }
}
test('map selection is isolated, validates saves, and follows a completed match', () => {
  const a = play('dock'),
    b = play('mill'),
    profile = initial();
  assert.notEqual(at(must(a.state.control).points, 1), at(must(b.state.control).points, 1));
  assert.equal(getLevel('unknown').id, 'ridge');
  assert.equal(restore({ ...profile, levelId: 3 }, Date.now()).levelId, 'ridge');
  profile.levelId = 'ridge';
  const result = settle(profile, { ...b.state, mode: 3, score: [180, 87] }, Date.now());
  assert.equal(must(result).levelId, 'ridge');
  assert.deepEqual(restore(JSON.parse(JSON.stringify(profile)), Date.now()), profile);
  assert.equal(block(247, 795, 247, 825, a.state.level), true);
  assert.equal(block(247, 725, 247, 765, b.state.level), false);
});
test('no upward passage at the former one-way decks, including flight, flips and dash', () => {
  for (let h = 0; h < 4; h++) {
    const m = quiet('ridge', h),
      p = m.state.p;
    Object.assign(p, { x: 310, y: 820 });
    for (let i = 0; i < 320; i++) {
      m.step(dt, {
        K: { KeyW: true },
        my: 0,
        mx: 566,
        jump: i === 0 || i === 11,
      });
      outside(p);
      assert.ok(p.y - bodyHeight(p) >= 621 - 1e-6);
    }
  }
});
test('S and C lower the body, aim, and damage volume on a deck without dropping', () => {
  for (let h = 0; h < 4; h++)
    for (const key of ['KeyS', 'KeyC']) {
      const m = quiet('ridge', h),
        p = m.state.p;
      Object.assign(p, { x: 320, y: 579 });
      const old: readonly [number, number] = [hitHeight(p), lineOfFire(p)];
      tick(m, 260, { [key]: true });
      assert.equal(p.y, 579);
      assert.ok(p.ground && old[0] - hitHeight(p) > 20 && old[1] - lineOfFire(p) > 18);
      assert.ok(bodyHeight(p) < 45);
      tick(m, 65);
      assert.equal(p.y, 579);
      assert.ok(bodyHeight(p) > 65.5);
    }
});
test('solid cargo resists a high-speed dash from both sides and stops gunfire', () => {
  const level = getLevel('ridge');
  for (const d of [1, -1]) {
    const x = d > 0 ? 1975 : 2075;
    const a = { level, x, y: 690, ground: true, v: 0, u: d * 1070, dash: 0.13 };
    collide(a, dt);
    assert.equal(a.x, x + d);
    assert.equal(a.dash, 0);
    assert.equal(a.u, 0);
    assert.equal(block(x, 654, x + d * 140, 654, level), true);
    assert.equal(block(x, 628, x + d * 140, 628, level), false);
  }
});
for (const level of levels) {
  test(level.id + ' / open wells go down and both vent entrances require a low stance', () => {
    for (const k of [-1, 1]) {
      const f = must(
        level.floors.find(
          (f) =>
            f[5] === 'vent' && (k > 0 ? f[0] < (level.width ?? 2600) / 2 : f[0] > (level.width ?? 2600) / 2),
        ),
        'vent floor',
      );
      const game = quiet(level.id);
      const { p } = game.state;
      const edge = k > 0 ? f[0] : f[2];
      Object.assign(p, { x: edge - 62 * k, y: 989 });
      const K = k > 0 ? { KeyD: true } : { KeyA: true };
      tick(game, 80, K);
      assert.equal(p.x, edge - 14 * k);
      tick(game, 95, { ...K, KeyS: true });
      assert.ok(p.x > f[0] && p.x < f[2]);
      tick(game, 45, {}, true);
      assert.equal(p.y, 989);
      assert.ok(bodyHeight(p) < 45);
      tick(game, 210, K);
      assert.ok(k * (p.x - edge) > f[2] - f[0] + 14 && bodyHeight(p) > 65);
      const shaft = at(level.shafts, k > 0 ? 0 : 1);
      Object.assign(p, {
        x: (shaft[0] + shaft[1]) / 2,
        y: 830,
        ground: false,
        u: 0,
        v: 0,
      });
      tick(game, 120);
      assert.equal(p.y, 989);
    }
  });
  test(level.id + ' / every slab has a top, a bottom and solid end caps', () => {
    for (const f of level.floors) {
      const x = (f[0] + f[2]) / 2,
        y = floorY(f, x),
        bottom = y + f[4];
      assert.ok(block(x, y - 9, x, y + 2, level));
      assert.ok(block(x, bottom + 9, x, bottom - 2, level));
      assert.ok(block(f[0] - 3, f[1] + 13, f[0] + 3, f[1] + 13, level));
      assert.ok(block(f[2] + 3, f[3] + 13, f[2] - 3, f[3] + 13, level));
    }
  });
  test(level.id + ' / spawns, objective margins and all bot paths use actual collision', () => {
    for (let index = 1; index <= 5; index++)
      for (let dest = 0; dest < level.sites.length; dest++) {
        const { P, control } = play(level.id).state,
          a = at(P, index),
          z = at(must(control).points, dest);
        for (const fighter of P) outside(fighter);
        for (const side of [-1, 1]) {
          const x = z.x + z.radius * side,
            y = z.y + z.radius * side * z.slope;
          assert.ok(level.floors.some((f) => f[0] <= x && f[2] >= x && Math.abs(floorY(f, x) - y) < 1e-6));
        }
        for (let i = 0; i < Math.ceil((12 * (level.width ?? 2600)) / 2600) * 180 && !inside(a, z); i++) {
          const cmd = navigate(a, z, {} as BotCommand);
          const oldX = a.x,
            oldY = a.y;
          move(a, dt, { ...cmd, K: {}, pl: false, fx: () => {}, snd: () => {} });
          outside(a);
          assert.ok(Math.abs(a.x - oldX) < 3 && Math.abs(a.y - oldY) < 5);
        }
        assert.ok(inside(a, z), a.name + ' to ' + z.id);
      }
  });
}

test('an upward impulse while running uphill cannot put the boots inside a ramp', () => {
  for (const level of levels)
    for (const f of level.floors) {
      if (f[1] === f[3]) continue;
      const x = (f[0] + f[2]) / 2;
      const a = {
        level,
        x,
        y: floorY(f, x),
        ground: true,
        u: 265 * Math.sign(f[1] - f[3]),
        v: -11.5,
        dash: 0,
      } satisfies CollisionBody;
      collide(a, dt);
      assert.ok(a.y <= floorY(f, a.x) + 1e-6);
    }
});

for (const level of levels) {
  test(level.id + ' / generated platform graph connects every run for light and heavy navigators', () => {
    for (const speedClass of ['light', 'heavy'] as const) {
      const graph = routeGraph(level, speedClass);
      assert.ok(graph.runs.length >= 8);
      const edges = new Map<number, Set<number>>();
      for (const run of graph.runs) edges.set(run.id, new Set());
      for (const portal of graph.portals) edges.get(portal.from)?.add(portal.to);
      // Light bots reach every platform run (including optional galleries).
      // Heavy cargo bots only have to connect the fighting/start/site surfaces;
      // some upper showpieces (e.g. foundry crane) are deliberately light-only.
      const trunk = new Set<number>();
      for (const run of graph.runs) {
        if (run.base || level.sites.some(([, segment]) => run.floors.includes(segment))) trunk.add(run.id);
        for (const [sx, sy] of level.spawns) {
          if (sx < run.x0 || sx > run.x1) continue;
          const onRun = run.floors.some((index) => {
            const floor = at(level.floors, index);
            const fx = Math.max(floor[0], Math.min(floor[2], sx));
            const fy = floor[1] + ((floor[3] - floor[1]) * (fx - floor[0])) / (floor[2] - floor[0]);
            return Math.abs(fy - sy) <= 2;
          });
          if (onRun) trunk.add(run.id);
        }
      }
      const targets = speedClass === 'light' ? graph.runs.map((run) => run.id) : [...trunk];
      for (const start of graph.runs) {
        if (speedClass === 'heavy' && !trunk.has(start.id)) continue;
        const seen = new Set<number>([start.id]);
        const queue = [start.id];
        for (let cursor = 0; cursor < queue.length; cursor++) {
          const current = queue[cursor];
          if (current === undefined) continue;
          for (const next of edges.get(current) ?? []) {
            if (seen.has(next)) continue;
            seen.add(next);
            queue.push(next);
          }
        }
        for (const target of targets) {
          assert.ok(seen.has(target), `${level.id} ${speedClass} from run ${start.id} to ${target}`);
        }
      }
      // Every playable objective coordinate must belong to one of the derived runs.
      for (const [x, segment, radius] of level.sites) {
        const floor = at(level.floors, segment);
        const y = floor[1] + ((floor[3] - floor[1]) * (x - floor[0])) / (floor[2] - floor[0]);
        assert.ok(
          graph.runs.some(
            (run) =>
              x - radius >= run.x0 - 0.01 && x + radius <= run.x1 + 0.01 && run.floors.includes(segment),
          ),
          `${level.id} site at ${x},${y}`,
        );
      }
    }
  });
}
