import { test } from 'vitest';
import assert from 'node:assert/strict';
import { createMatch } from '../src/features/battle/match/match';
import { getLevel, levels } from '../src/features/arena/config';
import { freshProfile, spec, restore } from '../src/features/career/career';
import { move } from '../src/features/battle/physics/physics';
import { floorY } from '../src/data/data';
import { bodyHeight } from '../src/features/battle/physics/solids';
import { DOMINATION } from '../src/features/battle/modes/domination';
import type { Fighter, MatchState } from '../src/features/battle/match/model';
import { at, must } from './helpers/runtime';

const state = (map: string, h = 0): MatchState =>
  createMatch(h, undefined, undefined, undefined, DOMINATION, map, undefined, undefined, {
    random: Math.random,
    now: Date.now,
  }).state;
const dt = 1 / 180;
function jump(p: Fighter, dir: number): number {
  let peak = p.y;
  for (let i = 0; i < 380; i++) {
    move(p, dt, {
      pl: true,
      dir,
      press: i === 0,
      j: false,
      down: false,
      K: {},
      fx() {},
      snd() {},
    });
    peak = Math.min(peak, p.y);
    for (const f of p.level.floors) {
      if (p.x < f[0] || p.x > f[2]) continue;
      const top = floorY(f, p.x);
      assert.ok(p.y <= top + 0.001 || p.y - bodyHeight(p) >= top + f[4] - 0.001);
    }
    if (p.ground) return peak;
  }
  assert.fail('No landing');
}
test('Ridge, Foundry and Reactor replace retired arenas and place objectives on real surfaces', () => {
  assert.deepEqual(
    levels.map((l) => l.id),
    ['ridge', 'foundry', 'reactor'],
  );
  const points = must(state('ridge').control).points;
  assert.deepEqual(
    points.map((p) => p.id),
    ['A', 'B', 'C'],
  );
  assert.ok(at(points, 0).y < at(points, 1).y && at(points, 1).y < at(points, 2).y);
  // Foundry keeps the same three-step order but sinks the central court below
  // its furnace terraces, so its middle point is the lowest one.
  const foundry = must(state('foundry').control).points;
  assert.deepEqual(
    foundry.map((p) => p.id),
    ['A', 'B', 'C'],
  );
  assert.equal(at(foundry, 0).y, at(foundry, 2).y);
  assert.ok(at(foundry, 1).y > at(foundry, 0).y);
  for (const point of foundry) {
    assert.ok(
      getLevel('foundry').floors.some(
        (floor) =>
          floor[0] <= point.x - point.radius &&
          floor[2] >= point.x + point.radius &&
          Math.abs(floorY(floor, point.x) - point.y) < 1e-9,
      ),
      point.id,
    );
  }
  // Reactor inverts the profile: side boxes at 706 flank the highest objective
  // on the central crown (594), and every point sits on an unbroken floor band.
  const reactor = must(state('reactor').control).points;
  assert.deepEqual(
    reactor.map((p) => p.id),
    ['A', 'B', 'C'],
  );
  assert.equal(at(reactor, 0).y, at(reactor, 2).y);
  assert.ok(at(reactor, 1).y < at(reactor, 0).y);
  assert.deepEqual(
    reactor.map((p) => p.x),
    [1750, 2240, 2730],
  );
  for (const point of reactor) {
    assert.ok(
      getLevel('reactor').floors.some(
        (floor) =>
          floor[0] <= point.x - point.radius &&
          floor[2] >= point.x + point.radius &&
          Math.abs(floorY(floor, point.x) - point.y) < 1e-9,
      ),
      point.id,
    );
  }
  assert.equal(restore({ ...freshProfile(), levelId: 'polar' }, Date.now()).levelId, 'ridge');
});
for (const id of ['ridge']) {
  const level = getLevel(id);
  test(id + ' launch pad surfaces and ordinary takeoff', () => {
    assert.equal(level.pads.length, 2);
    for (const [x, y] of level.pads) {
      assert.ok(level.floors.some((f) => x - 38 >= f[0] && x + 38 <= f[2] && floorY(f, x) === y));
    }
    const [x, y] = at(level.pads, 0),
      p = state(id).p;
    Object.assign(p, { x: x - 40, y, ground: true });
    assert.ok(y - jump(p, 0) < 210);
  });
  for (let h = 0; h < 4; h++)
    test(id + ' jump routes for fighter ' + h + ' at rest and in motion', () => {
      const base = state(id, h).p;
      for (const [x, y] of level.pads) {
        const dir = x < 1300 ? 1 : -1;
        for (const off of [-38, 0, 38])
          for (const u of [0, dir * 350]) {
            const p = { ...base, x: x + off, y, ground: true, u };
            const peak = jump(p, dir);
            assert.ok(peak < y - 350);
            const local = Math.min(p.x, level.width - p.x);
            assert.ok(local > 700 && p.y <= 820, [local, p.y].join(' '));
            assert.equal(p.liftTime, 0);
          }
      }
    });
}
test('Combat helmets default to on, preserve progress, and never change stats', () => {
  const p = freshProfile();
  assert.ok(p.kit.basic);
  const before = spec(p);
  p.kit.basic = false;
  assert.deepEqual(spec(p), before);
  assert.equal(restore(p, Date.now()).kit.basic, false);
  const s = createMatch(0, undefined, p.kit, spec(p), DOMINATION, 'polar', undefined, undefined, {
    random: Math.random,
    now: Date.now,
  }).state;
  assert.equal(s.p.basic, false);
  assert.ok(s.P.slice(1).every((bot) => bot.basic));
});
