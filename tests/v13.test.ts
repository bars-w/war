import { test } from 'vitest';
import assert from 'node:assert/strict';
import { getLevel, centerSpawn } from '../src/features/arena/config';
import { createMatch } from '../src/features/battle/match/match';
import { mapX, spawnMarkers, pickSpawn } from '../src/features/battle/ai/tactics';
import { createObjective } from '../src/features/battle/modes/objectives';
import { follow } from '../src/features/battle/physics/camera';
import { navigate } from '../src/features/battle/ai/routes';
import { move } from '../src/features/battle/physics/physics';
import { block } from '../src/features/battle/physics/solids';
import { restore, freshProfile } from '../src/features/career/career';
import type { BotCommand, Match, View } from '../src/features/battle/match/model';
import { at, must } from './helpers/runtime';
const ridge = getLevel('ridge');
const dt = 1 / 180;
function course(h = 0): Match {
  return createMatch(
    h,
    undefined,
    undefined,
    undefined,
    'domination',
    'ridge',
    [],
    {},
    { random: Math.random, now: Date.now },
  );
}
test('Both remote bays and the third squad use the station dimensions', () => {
  assert.equal(ridge.width, 4680);
  const m = createMatch(0, undefined, undefined, undefined, 'team3', 'ridge', undefined, undefined, {
    random: Math.random,
    now: Date.now,
  });
  assert.deepEqual(centerSpawn(ridge), [2340, 989]);
  assert.ok(m.state.P.filter((a) => a.r === 1).every((a) => a.x > 4000));
  assert.ok(m.state.P.filter((a) => a.r === 2).every((a) => Math.abs(a.x - 2340) === 25));
  assert.deepEqual(
    must(createObjective('crystal3', ridge, Math.random), 'objective').bases.map((b) => b.x),
    [250, 4430, 2340],
  );
  for (const x of [7, ridge.width - 7]) assert.ok(block(x - 8, 426, x + 8, 426, ridge));
  assert.equal(block(2570, 613, 2610, 613, ridge), false);
});
test('The far gate is visible at every zoom, including the end of the run', () => {
  const a = course().state.p;
  for (const zoom of [1, 1.83, 2.65]) {
    a.x = ridge.width - 22;
    const view: View = { X: 0, Y: 410, zoom };
    for (let i = 0; i < 1000; i++) follow(view, a, dt, 1190, 280, zoom);
    assert.ok(Math.abs(view.X + 1280 / zoom - ridge.width) < 0.001);
  }
});
test('Briefing and spawn selection stay inside the same map bounds', () => {
  assert.equal(mapX(2340, ridge), 640);
  assert.equal(mapX(4680, ridge), 1108);
  for (const m of spawnMarkers(ridge)) assert.equal(pickSpawn(ridge, m.x, m.y), m.i);
});
test('Save preserves both the new arena and old personal bests', () => {
  const p = freshProfile();
  p.levelId = 'ridge';
  p.trials = {
    'garden-1': [111, 901, 1380],
    'ridge-3': [1355, 2743, 4356],
  };
  const copy = restore(JSON.parse(JSON.stringify(p)), Date.now());
  assert.equal(copy.levelId, 'ridge');
  assert.deepEqual(copy.trials, p.trials);
});
for (let h = 0; h < 4; h++)
  test('Both flights to the upper observatory without a jetpack, fighter ' + h, () => {
    const game = course(h),
      p = game.state.p;
    let landing = false,
      gallery = false;
    for (let i = 0; i < 1700; i++) {
      const jump =
        p.ground && ((p.x > 610 && p.x < 637 && p.y > 775) || (p.x > 977 && p.x < 1040 && p.y === 466));
      game.step(dt, { K: { KeyD: true }, jump });
      if (p.ground && p.y === 466) landing = true;
      if (p.ground && p.y === 328 && p.x > 1160) {
        gallery = true;
        break;
      }
    }
    assert.ok(landing && gallery);
    assert.equal(p.jet, false);
  });
for (const r of [0, 1])
  test('Service tunnel with a heavy crate to base ' + r, () => {
    const p = course(0).state.p;
    p.x = 2340;
    p.y = 989;
    p.cargo = { value: 10 };
    const target = at(must(createObjective('crystal', ridge, Math.random), 'objective').bases, r);
    for (let i = 0; i < 24 * 180; i++) {
      const cmd = navigate(p, target, {} as BotCommand);
      move(p, dt, { ...cmd, K: {}, pl: false, fx: () => {}, snd: () => {} });
      if (Math.abs(p.x - target.x) < 40 && p.ground && p.y === 820) break;
    }
    assert.equal(p.y, 820);
    assert.ok(Math.abs(p.x - target.x) < 40);
  });

test('Every fighter can deliver a heavy crystal from every site to all three bases', () => {
  for (let h = 0; h < 4; h++)
    for (const target of must(createObjective('crystal3', ridge, Math.random), 'objective').bases) {
      for (let i = 0; i < ridge.sites.length; i++) {
        const state = course(h).state,
          p = state.p;
        const { x, y } = at(must(state.control, 'control').points, i);
        Object.assign(p, { x, y, cargo: { value: 10 }, ground: true });
        const distance = () => Math.hypot(p.x - target.x, p.y - target.y);
        for (let k = 0; k < 50 * 180 && distance() > 36; k++) {
          move(p, dt, {
            ...navigate(p, target, {} as BotCommand),
            K: {},
            pl: false,
            fx() {},
            snd() {},
          });
        }
        assert.ok(distance() <= 36, [h, i, target.r, p.x, p.y].join(' '));
      }
    }
});

test('Retired matches stay archived when the active map migrates', () => {
  const saved = restore(
    {
      ...freshProfile(),
      levelId: 'tide',
      history: [{ levelId: 'tide', score: [3, 5] }],
    },
    Date.now(),
  );
  assert.equal(saved.levelId, 'ridge');
  assert.equal(at(restore(saved, Date.now()).history, 0).levelId, null);
});

test('the camera leads a rising character but settles on the original sight line', () => {
  const player = { x: 2340, y: 572, v: 0, level: ridge };
  const view = { X: 1800, Y: 340, zoom: 1.83 };
  function track(v: number): number {
    player.v = v;
    for (let i = 0; i < 320; i++) follow(view, player, 1 / 180, 640, 360, 1.83);
    return (player.y - view.Y) * view.zoom;
  }
  const rest = track(0),
    air = track(-720);
  assert.ok(air > rest + 40 && air < rest + 95);
  assert.ok(Math.abs(track(0) - rest) < 1);
});
