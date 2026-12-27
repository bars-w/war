import { test, vi } from 'vitest';
import assert from 'node:assert/strict';
import { Rng } from '../src/core/Rng';
import {
  initial,
  spec,
  buy,
  toggleItem,
  restore,
  saveKit,
  useKit,
  train,
  rank,
  available,
  contractProgress,
  settle,
  claim,
  weaponDamage,
} from '../src/features/career/career';
import { createMatch } from '../src/features/battle/match/match';
import { flipTime, somersault, ledge } from '../src/features/roster/motion';
import { guns, pace, vitality, protection, W } from '../src/data/data';
import type { Fighter, Match, MatchCommand } from '../src/features/battle/match/model';
import { at, jsonClone, must, rawRecord } from './helpers/runtime';
const dt = 1 / 180;
function tick(m: Match, n = 1, cmd: MatchCommand = {}): void {
  while (n-- > 0) m.step(dt, cmd);
}
function empty(m: Match): Fighter {
  for (const bot of m.state.P.slice(1)) bot.dead = 3.35;
  return m.state.p;
}
test('aerial impulse, one rotation around the hips and no third jump', () => {
  const m = createMatch(1, undefined, undefined, undefined, undefined, undefined, undefined, undefined, {
      random: Math.random,
      now: Date.now,
    }),
    p = empty(m);
  p.x = 540;
  tick(m, 1, { jump: true });
  tick(m, 83);
  const x = p.x,
    y = p.y;
  tick(m, 1, { jump: true });
  assert.equal(p.launchX, x);
  assert.equal(p.launchY, y);
  assert.equal(p.flip, flipTime);
  assert.ok(p.v < -765);
  tick(m, 24);
  const before = p.v;
  tick(m, 1, { jump: true });
  assert.ok(p.v > before);
  assert.equal(p.second, false);
  assert.ok(somersault(p.flip).tuck > 0.8);
  assert.ok(Math.abs(somersault(0).angle + Math.PI * 2) < 1e-8);
  assert.equal(somersault(0).tuck, 0);
  for (let i = 0; i < 270 && !p.ground; i++) tick(m);
  assert.equal(p.flip, 0);
  assert.equal(p.ground, true);
  assert.equal(p.second, true);
});
test('both walls anchor palm and feet independently of aim, then propel the player into the room', () => {
  for (const sign of [-1, 1]) {
    const m = createMatch(1, undefined, undefined, undefined, undefined, undefined, undefined, undefined, {
        random: Math.random,
        now: Date.now,
      }),
      p = empty(m),
      K = sign < 0 ? { KeyA: true } : { KeyD: true };
    Object.assign(p, {
      x: sign < 0 ? 22 : W - 22,
      ground: false,
      v: 240,
      y: 201,
    });
    tick(m, 40, { K, mx: sign < 0 ? 0 : 1280, my: 170 });
    assert.equal(p.wall, true);
    assert.equal(p.u, 0);
    assert.equal(p.v, 0);
    assert.equal(p.y, 201);
    for (const s of [-1, 1]) {
      const { hand, foot } = ledge(s, 32.85);
      assert.ok(hand[1] > 62);
      const boundary = sign < 0 ? 7 : W - 7;
      assert.ok(Math.abs(p.x + p.face * (hand[0] - 1.55) - boundary) < 0.01);
      assert.ok(Math.abs(p.x + p.face * (foot[0] - 3.04) - boundary) < 0.01);
    }
    tick(m, 1, { K, fire: true, mx: sign < 0 ? 1250 : 10, my: 150 });
    assert.equal(p.wall, true);
    assert.equal(p.face, -sign);
    assert.ok(at(m.state.B, 0).u * sign < 0);
    tick(m, 1, { K, jump: true });
    assert.equal(p.wall, false);
    assert.ok(p.v < -776 && p.u * sign < -500);
    assert.ok(p.kickOff > 0);
    assert.equal(p.second, true);
  }
});
test('wall is reachable via movement from spawn without manually setting coordinates', () => {
  const m = createMatch(1, undefined, undefined, undefined, undefined, undefined, undefined, undefined, {
      random: Math.random,
      now: Date.now,
    }),
    p = empty(m),
    K = { KeyA: true };
  tick(m, 1, { jump: true, K });
  tick(m, 147, { K });
  assert.equal(p.wall, true);
  tick(m, 3);
  assert.equal(p.wall, false);
  assert.ok(p.v > 0);
});
test('career ledger pays a completed match once, includes level bonus and contract claims', () => {
  const p = initial(),
    m = createMatch(undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, {
      random: Math.random,
      now: Date.now,
    });
  assert.equal(settle(p, m.state, Date.now()), null);
  const r = {
    ...m.state,
    kills: 5,
    damage: 1600,
    builds: 8,
    heads: 22,
    mode: 3,
    score: [15, 6],
  };
  const report = must(settle(p, r, Date.now()), 'settled match');
  assert.ok(report.xp >= 200);
  assert.equal(p.credits, 600 + report.credits);
  assert.equal(report.level, 2);
  assert.equal(report.bonus, 150);
  assert.equal(settle(p, r, Date.now()), null);
  assert.equal(p.history.length, 1);
  assert.ok(claim(p, 0));
  assert.equal(claim(p, 0), false);
  assert.ok(claim(p, 1));
  assert.ok(claim(p, 1));
  assert.equal(claim(p, 1), false);
  assert.equal(contractProgress(p, 1).current, 6);
  assert.deepEqual(restore(jsonClone(p), Date.now()), p);
});
test('each fighter has their own skill allocation, prerequisites and level cap', () => {
  const p = initial();
  assert.equal(train(p, 1), false);
  assert.ok(train(p, 0));
  assert.equal(available(p), 0);
  assert.equal(train(p, 0), false);
  assert.equal(available(p, 1), 1);
  assert.equal(spec(p, 1).max, vitality[1]);
  assert.equal(spec(p).max, 312);
  p.xp = 440;
  assert.equal(rank(p.xp).level, 3);
  assert.ok(train(p, 0));
  assert.ok(train(p, 1));
  assert.equal(spec(p).cap, 284);
  p.xp = 10000;
  assert.equal(rank(p.xp).level, 16);
  assert.ok(train(p, 0));
  assert.equal(train(p, 0), false);
});
test('store charges once, four implant sockets, one finish and one module, including kit restore', () => {
  const p = initial({ main: 6, wristId: 2, deviceId: 4 });
  assert.equal(buy(p, 9), false);
  assert.equal(toggleItem(p, 0), false);
  assert.equal(buy(p, 0), true);
  assert.equal(buy(p, 0), false);
  assert.equal(p.credits, 280);
  p.credits = 20000;
  for (const n of [1, 2, 3, 4, 6, 7, 10, 11]) assert.ok(buy(p, n));
  assert.deepEqual(p.equipped, [0, 1, 2, 3, 7, 11]);
  assert.equal(toggleItem(p, 4), false);
  saveKit(p, 1);
  p.hero = 3;
  p.kit.main = 7;
  toggleItem(p, 11);
  toggleItem(p, 2);
  toggleItem(p, 4);
  assert.ok(useKit(p, 1));
  assert.equal(p.hero, 3);
  assert.equal(p.kit.main, 6);
  assert.equal(spec(p).style, 11);
  assert.deepEqual(restore(jsonClone(p), Date.now()), p);
});
test('import discards impossible equipment, corrupt quantities, invalid stat names and overspent points', () => {
  const p = initial();
  p.credits = -200;
  rawRecord(p).owned = [1, 1, 20, -7, 'a'];
  p.equipped = [0, 1, 2, 100];
  at(p.skills, 0).fill(3);
  p.kit.main = 9;
  p.xp = NaN;
  rawRecord(p.stats).shots = 'xyz';
  const r = restore(p, Date.now());
  assert.equal(r.credits, 0);
  assert.equal(r.kit.main, 0);
  assert.equal(r.xp, 0);
  assert.equal(available(r), 0);
  assert.deepEqual(r.equipped, [1]);
  assert.equal(r.stats.shots, 0);
  assert.throws(() => restore({}, Date.now()));
});
test('bonuses change actual firing, cooldowns, speed and recovery but stay isolated from bots and base data', () => {
  const p = initial();
  p.credits = 10000;
  p.xp = 10000;
  for (const id of [0, 1, 2, 3, 8]) buy(p, id);
  for (const id of [0, 2, 4, 4, 5, 6, 6, 7]) train(p, id);
  const b = spec(p),
    m = createMatch(0, undefined, p.kit, b, undefined, undefined, undefined, undefined, {
      random: Math.random,
      now: Date.now,
    });
  assert.equal(at(m.state.P, 3).max, 300);
  const a = empty(m);
  assert.equal(a.max, 332);
  assert.equal(a.cap, 292);
  assert.deepEqual([vitality[0], protection[0], pace[0]], [300, 274, 345]);
  tick(m, 1, { K: { KeyG: true }, fire: true, shield: true });
  assert.equal(at(m.state.B, 0).n, weaponDamage(0, 0, b));
  assert.ok(a.rocket === 15 * 0.9 && a.deploy === 30 * 0.94);
  tick(m, 1, { K: { KeyR: true } });
  assert.ok(a.reload < at(guns, 0)[5]);
  tick(m, 90, { K: { KeyD: true } });
  assert.ok(a.u > 368);
  tick(m, 1, { swap: 2 });
  tick(m, 46);
  tick(m, 1, { fire: true });
  const pistol = m.state.B.find((x) => x.weapon === 4);
  assert.equal(must(pistol, 'pistol shell').n, 37.1129 * 1.03);
});
test('real full-length simulation, rank progress, income and rematch', () => {
  // The upstream bots use Math.random; pin the stream so a full match cannot
  // make the suite flaky when an unlucky bot round fails the reward threshold.
  const random = new Rng(20261227);
  const spy = vi.spyOn(Math, 'random').mockImplementation(() => random.next());
  try {
    const p = initial();
    for (let game = 0; game < 2; game++) {
      const m = createMatch(2, undefined, p.kit, spec(p), undefined, undefined, undefined, undefined, {
        random: Math.random,
        now: Date.now,
      });
      for (let i = 0; i < 43210 && m.state.mode === 1; i++)
        tick(m, 1, {
          K: { KeyD: i % 1300 < 610, KeyA: i % 1300 >= 610, KeyG: true },
          jump: i > 0 && i % 138 === 0,
          shield: true,
          fire: true,
        });
      const result = must(settle(p, m.state, Date.now()), 'settled match');
      assert.ok(result.credits >= 140 && result.xp >= 100 && result.builds > 0);
    }
    assert.equal(p.stats.matches, 2);
    assert.ok(rank(p.xp).level >= 2);
  } finally {
    spy.mockRestore();
  }
});
test('four mobility perks have a distinct physical effect on the selected fighter', () => {
  for (let h = 0; h < 4; h++) {
    const p = initial();
    p.xp = 440;
    p.hero = h;
    assert.ok(train(p, 2) && train(p, 2) && train(p, 3));
    const m = createMatch(h, undefined, p.kit, spec(p), undefined, undefined, undefined, undefined, {
        random: Math.random,
        now: Date.now,
      }),
      a = empty(m);
    tick(m, 1, { jump: true });
    tick(m, 28);
    tick(m, 1, { jump: true, K: { Space: true, KeyW: true } });
    if (h === 1) assert.ok(a.v < -810);
    else if (h === 2) assert.equal(a.e, 100 - 39 + 32 * dt);
    else assert.ok(a.e > 100 - (h === 0 ? 49 : 34) / 180);
  }
});
