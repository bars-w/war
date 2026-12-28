import { test } from 'vitest';
import assert from 'node:assert/strict';
import { createMatch } from '../src/features/battle/match/match';
import { loadout, guns, mainWeapons, wrists, stations } from '../src/data/data';
import type { Match, MatchCommand } from '../src/features/battle/match/model';
import { at } from './helpers/runtime';
const tick = (m: Match, command: MatchCommand = {}, n = 1): void => {
  while (n--) m.step(1 / 180, command);
};
function match(id: number, h = 0): Match {
  const m = createMatch(
    h,
    undefined,
    {
      main: [0, 1, 6, 3, 5][id],
      wristId: id,
      deviceId: id,
    },
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    { random: Math.random, now: Date.now },
  );
  for (const a of m.state.P.slice(1)) a.dead = 3.35;
  m.state.p.inv = 0;
  return m;
}
test('all 800 combinations support the same three weapon slots and independent devices', () => {
  let count = 0;
  for (let h = 0; h < 4; h++)
    for (const main of mainWeapons)
      for (let wristId = 0; wristId < 5; wristId++)
        for (let deviceId = 0; deviceId < 5; deviceId++) {
          const m = createMatch(
            h,
            undefined,
            { main, wristId, deviceId },
            undefined,
            undefined,
            undefined,
            undefined,
            undefined,
            { random: Math.random, now: Date.now },
          );
          const p = m.state.p;
          const gun = at(guns, main);
          for (const a of m.state.P.slice(1)) a.dead = 3.35;
          assert.equal(p.h, h);
          assert.equal(p.gun, main);
          assert.equal(p.wrist, wrists[wristId]);
          assert.equal(p.device, stations[deviceId]);
          tick(m, { fire: true, K: { KeyG: true } });
          assert.equal(p.ammo[main], gun[1] - 1);
          assert.equal(at(m.state.devices, 0).role, deviceId);
          const shots = m.state.B.filter((b) => b.a === p);
          assert.equal(shots.length, main === 2 ? 8 : 1);
          assert.ok(shots.every((b) => b.weapon === main && Number.isFinite(b.u + b.v + b.l)));
          tick(m, { swap: 2, shield: true });
          assert.equal(p.gun, 4);
          assert.equal(p.rocket, 15);
          tick(m, {}, 46);
          tick(m, { fire: true });
          assert.equal(p.ammo[4], 9);
          tick(m, { swap: 3 });
          assert.equal(p.gun, 9);
          tick(m, {}, 46);
          tick(m, { fire: true });
          assert.ok(p.slash > 0);
          tick(m, { swap: 1 });
          assert.equal(p.gun, main);
          assert.equal(p.ammo[main], gun[1] - 1);
          count++;
        }
  assert.equal(count, 800);
});
test('invalid saved identifiers fall back to a safe complete kit', () => {
  assert.deepEqual(loadout({ main: 9, wristId: 33, deviceId: -2 }), loadout());
});
test('any fighter restores ally shields with charger, projectile and station', () => {
  const m = match(4),
    { p, P } = m.state;
  const target = at(P, 1);
  Object.assign(target, {
    dead: 0,
    x: p.x + 60,
    y: p.y,
    shield: 0,
    delay: 1,
    hp: 100,
    snare: 2,
    ai: 999,
    target: null,
  });
  tick(m, { fire: true, mx: 1100, my: 392 });
  tick(m, {}, 20);
  assert.ok(target.shield > 0);
  p.shield = 0;
  p.delay = 1;
  tick(m, { shield: true, mx: 1100, my: 392 });
  tick(m, {}, 22);
  assert.equal(p.shield, 102);
  assert.ok(target.shield > 100);
  p.hp = 115;
  tick(m, { K: { KeyG: true } }, 50);
  assert.equal(p.hp, 115);
  assert.equal(m.state.devices.length, 1);
});
test('dome reduces hostile damage without stopping allied fire', () => {
  const m = match(3),
    { p, P, B } = m.state;
  tick(m, { K: { KeyG: true } });
  const before = p.shield;
  for (const a of [at(P, 3), p])
    B.push({
      x: p.x - 16,
      y: p.y - 36,
      u: 1440,
      v: 0,
      age: 0,
      l: 1,
      a,
      n: 30,
      weapon: 0,
    });
  tick(m);
  assert.equal(p.shield, before - 30 * 0.55);
  assert.equal(B.length, 1);
  assert.equal(at(B, 0).a, p);
});
test('devices trigger and respect placement conditions', () => {
  for (const role of [0, 1, 2]) {
    const m = match(role),
      { P, p } = m.state;
    tick(m, { K: { KeyG: true }, jump: true });
    assert.equal(m.state.devices.length, 0);
    Object.assign(p, { y: 820, v: 0, ground: true });
    tick(m, { K: { KeyG: true } });
    const enemy = at(P, 3);
    tick(m, {}, 45);
    Object.assign(enemy, {
      dead: 0,
      x: p.x + 35,
      y: p.y,
      inv: 0,
      ai: 99,
      snare: 1.88,
    });
    tick(m, {}, at([155, 28, 320], role));
    assert.ok(
      enemy.shield < enemy.shieldCap,
      JSON.stringify([role, enemy.shield, enemy.hp, enemy.y, m.state.devices]),
    );
    if (role === 1) assert.ok(enemy.snare > 0);
    if (role !== 0) assert.equal(m.state.devices.length, 0);
  }
});
test('dart ticks, sphere protects and the grenade follows a ballistic arc', () => {
  const m = match(1),
    { p, P } = m.state;
  const target = at(P, 3);
  Object.assign(target, { dead: 0, x: p.x + 106, y: p.y, inv: 0, ai: 99 });
  tick(m, { shield: true, mx: 900, my: 395 });
  tick(m, {}, 14);
  assert.ok(target.toxin > 0);
  const prev = target.shield;
  tick(m, {}, 92);
  assert.ok(target.shield < prev);
  const d = match(3);
  tick(d, { shield: true });
  assert.ok(d.state.p.sphere > 0 && d.state.p.shieldHP > 0);
  const g = match(2);
  tick(g, { shield: true });
  const b = at(g.state.B, 0),
    vy = b.v;
  tick(g, {}, 18);
  assert.ok(b.arc && b.v > vy);
});
