import { test } from 'vitest';
import assert from 'node:assert/strict';
import { createMatch } from '../src/features/battle/match/match';
import { levels, getLevel } from '../src/features/arena/config';
import { navigate } from '../src/features/battle/ai/routes';
import { freshProfile, settle, restore } from '../src/features/career/career';
import { keyFor, saveTrial, readTrials, timeLabel } from '../src/features/battle/modes/trial';
import { waypoint } from '../src/features/battle/ai/tactics';
import { inside } from '../src/features/battle/modes/domination';
import type { BotCommand, Match } from '../src/features/battle/match/model';
import { at, jsonClone, must, rawRecord } from './helpers/runtime';

const dt = 1 / 180;
function run(id: string, h = 0, best?: readonly number[] | null): Match {
  return createMatch(
    h,
    undefined,
    undefined,
    undefined,
    'survival',
    id,
    [],
    {
      best,
    },
    { random: Math.random, now: Date.now },
  );
}
function complete(m: Match): void {
  const p = m.state.p,
    control = must(m.state.control, 'trial control'),
    trial = must(m.state.trial, 'trial run');
  for (let k = 0; k < 5000 && !trial.finished; k++) {
    const z = at(control.points, trial.splits.length);
    assert.equal(must(waypoint(m.state), 'waypoint').target, z);
    const cmd = navigate(p, z, {} as BotCommand);
    m.step(dt, {
      K: { KeyD: cmd.dir === 1, KeyA: cmd.dir === -1, KeyS: cmd.down },
      jump: cmd.press,
    });
  }
  assert.ok(trial.finished);
  assert.equal(m.state.mode, 3);
  assert.ok(control.points.every((z) => z.owner === 0));
  assert.ok(inside(p, must(control.points.at(-1), 'last point')));
  assert.equal(trial.splits.length, control.points.length);
  assert.ok(trial.splits.every((v, i) => v > (trial.splits[i - 1] ?? 0)));
}
for (const map of levels)
  for (let h = 0; h < 4; h++)
    test(map.id + ' / fighter ' + h + ' can run the entire route using actual controls', () => {
      const m = run(map.id, h);
      const { P } = m.state;
      const trial = must(m.state.trial, 'trial run'),
        control = must(m.state.control, 'trial control');
      assert.equal(P.length, 1);
      assert.equal(m.state.round, null);
      assert.equal(control.order, 1);
      for (let i = 0; i < 60; i++)
        m.step(dt, {
          K: { KeyF: true, KeyG: true, KeyS: true },
          fire: true,
          shield: true,
          order: 1,
        });
      assert.equal(trial.elapsed, 0);
      assert.equal(m.state.mode, 1);
      assert.equal(m.state.devices.length, 0);
      assert.equal(m.state.shots, 0);
      complete(m);
      const profile = freshProfile();
      const original = structuredClone(profile);
      assert.equal(settle(profile, m.state, Date.now()), null);
      assert.deepEqual(profile, original);
      assert.ok(saveTrial(profile, m.state));
      assert.equal(saveTrial(profile, m.state), false);
      assert.deepEqual(restore(jsonClone(profile), Date.now()).trials[keyFor(map, h)], trial.splits);
      const time = trial.elapsed;
      m.step(dt, { jump: true });
      assert.equal(trial.elapsed, time);
    });
test('Course order, passing the wrong beacon and quitting early', () => {
  const m = run('ridge');
  const trial = must(m.state.trial, 'trial run'),
    control = must(m.state.control, 'trial control'),
    p = m.state.p;
  const spot = must(control.points.at(-1), 'last point');
  Object.assign(p, { x: spot.x, y: spot.y });
  m.step(dt, { jump: true });
  assert.equal(trial.started, true);
  assert.equal(control.order, 1);
  assert.equal(trial.splits.length, 0);
  assert.equal(saveTrial(freshProfile(), m.state), false);
});
test('Best times are isolated per arena and fighter, with a split comparison', () => {
  const p = freshProfile();
  const m = run('ridge');
  complete(m);
  const time = must(m.state.trial, 'trial run').splits;
  p.trials['ridge-0'] = time.map((n) => n + 1536);
  p.trials['ridge-3'] = time.map((n) => n + 566);
  const faster = run('ridge', 0, p.trials['ridge-0']);
  complete(faster);
  assert.equal(must(faster.state.trial, 'trial run').delta, -1536);
  assert.equal(saveTrial(p, faster.state), true);
  assert.deepEqual(
    p.trials['ridge-3'],
    time.map((n) => n + 566),
  );
  assert.equal(saveTrial(p, m.state), false);
  assert.equal(timeLabel(65539), '01:05.53');
  assert.equal(timeLabel(null), '—');
});
test('Import rejects unrecognized, partial and corrupted route records', () => {
  const data = {
    'ridge-0': [2, 5, 8],
    'ridge-1': [8, 7, 9],
    'ridge-2': [-1, 5, 6],
    'ridge-3': [12, 50, Infinity],
    'ridge-4': [1, 2, 3],
    'orbit-1': [1, 2, 3],
    'dock-0': [1, 2, '3'],
    'xx-1': [12, 34, 56],
  };
  assert.deepEqual(readTrials(data), { 'ridge-0': [2, 5, 8] });
  assert.deepEqual(restore({ ...freshProfile(), trials: undefined }, Date.now()).trials, {});
});
test('Ordinary jump at the west gate crosses the shaft in one arc without jet or dash', () => {
  for (let h = 0; h < 4; h++) {
    const m = run('ridge', h),
      a = m.state.p;
    Object.assign(a, { x: 804, y: 820, ground: true, u: 330 });
    let apex = a.y;
    for (let i = 0; i < 400; i++) {
      m.step(dt, { jump: !i, K: { KeyD: true } });
      apex = Math.min(apex, a.y);
      if (a.ground) break;
    }
    assert.ok(apex < 630);
    assert.ok(a.x > 1010 && a.ground && a.y <= 820);
    assert.equal(a.e, 100);
  }
  assert.equal(rawRecord(getLevel('ridge')).gravity, undefined);
});
test('Ridge launchers reach both roofs with all four loadouts', () => {
  for (let h = 0; h < 4; h++)
    for (const [x, y] of getLevel('ridge').pads) {
      const m = run('ridge', h),
        p = m.state.p;
      Object.assign(p, { x, y });
      for (let i = 0; i < 340; i++) {
        m.step(dt, { jump: !i, K: { KeyD: x < 1300, KeyA: x > 1300 } });
        if (p.ground) break;
      }
      assert.ok(p.ground && p.y <= 538, [p.x, p.y, h].join(' '));
    }
});
