import { test } from 'vitest';
import assert from 'node:assert/strict';
import { initial, restore, spec, settle, saveKit, useKit, weaponDamage } from '../src/features/career/career';
import {
  chooseRole,
  roles,
  activeRole,
  checkClass,
  repair,
  FREE,
  ASSAULT,
  INFILTRATOR,
  DESTROYER,
  DEFENDER,
  MEDIC,
} from '../src/features/roster/classes';
import { loadout, protection } from '../src/data/data';
import { hitHeight } from '../src/features/battle/physics/physics';
import { createMatch } from '../src/features/battle/match/match';
import type { Fighter, Match, MatchCommand } from '../src/features/battle/match/model';
import type { PlayerProfileV4 } from '../src/features/career/career.types';
import { at, jsonClone, must, rawRecord } from './helpers/runtime';

const near = (x: number, y: number): void => assert.ok(Math.abs(x - y) < 1e-6, x + ' != ' + y);
function tick(m: Match, n = 1, cmd: MatchCommand = {}): void {
  while (n-- > 0) m.step(1 / 180, cmd);
}
function profile(hero: number, role: number): PlayerProfileV4 {
  const p = initial();
  p.hero = hero;
  assert.ok(chooseRole(p, role));
  return p;
}
function drill(p: PlayerProfileV4): Match {
  const m = createMatch(p.hero, undefined, p.kit, spec(p), undefined, undefined, undefined, undefined, {
    random: Math.random,
    now: Date.now,
  });
  m.state.p.inv = 0;
  for (const a of m.state.P.slice(1)) a.dead = 10;
  return m;
}
function revive(m: Match, id: number, distance = 60): Fighter {
  const a = at(m.state.P, id);
  Object.assign(a, {
    dead: 0,
    inv: 0,
    ai: 99,
    x: m.state.p.x + distance,
    y: m.state.p.y,
    delay: 10,
  });
  return a;
}
function bullet(m: Match, from: Fighter, target: Fighter, n: number, head = false): void {
  m.state.B.push({
    x: target.x - 17,
    y: target.y - (head ? hitHeight(target) - 6 : 34),
    u: 1440,
    v: 0,
    age: 0,
    l: 1,
    a: from,
    n,
    weapon: from.main,
  });
  tick(m);
}
test('16 supported pairs, alternate weapons, profile and simulation agree', () => {
  let count = 0;
  for (let hero = 0; hero < 4; hero++)
    for (const [id, role] of roles.entries()) {
      const p = initial();
      p.hero = hero;
      const valid = id !== [4, 2, 3, 1][hero];
      assert.equal(chooseRole(p, id), valid);
      if (!valid) {
        assert.equal(p.role, FREE);
        continue;
      }
      count++;
      for (const main of role.weapons) {
        p.kit.main = main;
        assert.ok(checkClass(p));
        assert.equal(activeRole(hero, id, p.kit), id);
        assert.equal(drill(p).state.p.role, id);
        assert.deepEqual(restore(jsonClone(p), Date.now()), p);
      }
    }
  assert.equal(count, 16);
});
test('free loadout survives class switching and presets reject incompatible bonuses', () => {
  const p = initial({ main: 8, wristId: 2, deviceId: 1, basic: false });
  const old = { ...p.kit };
  chooseRole(p, ASSAULT);
  chooseRole(p, DEFENDER);
  saveKit(p, 0);
  chooseRole(p, FREE);
  assert.deepEqual(p.kit, old);
  p.hero = 2;
  useKit(p, 0);
  assert.equal(p.role, FREE);
  assert.equal(p.kit.main, 8);
  assert.equal(spec(p).shieldCap, protection[2]);
  chooseRole(p, MEDIC);
  p.kit = loadout({ ...p.kit, wristId: 2 });
  assert.equal(checkClass(p), false);
  assert.equal(p.kit.wristId, 2);
  assert.equal(p.role, FREE);
});
test('v4 profiles keep a valid class kit without equipment bonuses. Invalid classes are removed', () => {
  const p = profile(1, MEDIC);
  saveKit(p, 0);
  delete rawRecord(p).role;
  delete rawRecord(p).custom;
  delete rawRecord(must(p.presets[0], 'saved preset')).role;
  delete rawRecord(p.stats).support;
  const legacy = restore(p, Date.now());
  assert.equal(legacy.role, FREE);
  assert.equal(must(legacy.presets[0], 'migrated preset').role, FREE);
  assert.equal(legacy.stats.support, 0);
  assert.deepEqual(legacy.kit, p.kit);
  for (const role of [3, 0, '4', {}, 12]) assert.equal(restore({ ...p, role }, Date.now()).role, FREE);
  assert.equal(restore({ ...p, hero: 0, role: MEDIC }, Date.now()).role, FREE);
});
test('no hidden class multipliers on rifle, melee or pistol', () => {
  const p = profile(0, ASSAULT),
    m = drill(p);
  tick(m, 1, { fire: true });
  near(at(m.state.B, 0).n, 14.1524);
  near(weaponDamage(0, 0, spec(p)), at(m.state.B, 0).n);
  near(weaponDamage(0, 4, spec(p)), 37.1129);
  tick(m, 1, { swap: 3 });
  tick(m, 50);
  const target = revive(m, 3, 32);
  tick(m, 1, { fire: true });
  near(target.shieldCap - target.shield, 68.4263);
});
test('headshot registered without invented multiplier, shield impact and immobilisation', () => {
  const m = drill(profile(0, INFILTRATOR)),
    enemy = revive(m, 3, 40);
  bullet(m, m.state.p, enemy, 30, true);
  near(m.state.damage, 30);
  assert.equal(m.state.heads, 1);
  assert.ok(enemy.shieldFlash > 0 && !enemy.shieldBroken);
  near(Math.cos(must(enemy.shieldAngle, 'shield angle')), -1);
  tick(m, 1, { K: { KeyG: true } });
  tick(m, 38);
  revive(m, 3, 35);
  tick(m, 2);
  assert.ok(enemy.snare > 2.7);
  enemy.shield = 3;
  bullet(m, m.state.p, enemy, 6);
  assert.ok(enemy.shieldBroken);
  tick(m, 50);
  assert.ok(enemy.shieldFlash <= 0);
});
test('range is independent of class with no training', () => {
  for (const role of [FREE, DESTROYER]) {
    const p = profile(0, role);
    p.kit.main = 7;
    const m = drill(p),
      enemy = revive(m, 3, 150);
    tick(m, 1, { fire: true });
    near(at(m.state.B, 0).l, 50 / 300 - 1 / 180);
    const a = m.state.p;
    m.state.B.push({
      x: a.x,
      y: a.y - 34,
      u: 0,
      v: 0,
      l: 0,
      age: 0,
      rocket: true,
      a,
      n: 180,
      weapon: 6,
    });
    tick(m);
    assert.equal(enemy.shield < enemy.shieldCap, false);
  }
});
test('defender level one shield stacks with upgrades and has directional protection', () => {
  const p = profile(3, DEFENDER);
  at(p.skills, 3)[1] = 1;
  const m = drill(p);
  assert.equal(m.state.p.shield, 303 + 10);
  tick(m, 1, { shield: true });
  near(m.state.p.sphere, 5);
  const differentKit = createMatch(
    p.hero,
    undefined,
    loadout({ main: 1 }),
    spec(p),
    undefined,
    undefined,
    undefined,
    undefined,
    { random: Math.random, now: Date.now },
  );
  assert.equal(differentKit.state.p.role, FREE);
  assert.equal(differentKit.state.p.shieldCap, at(protection, 3) + 10);
});
test('medic counts effective team repairs once and never rewards overheal or self-healing', () => {
  const p = profile(1, MEDIC),
    m = drill(p);
  const source = m.state.p,
    ally = revive(m, 1);
  source.shield = ally.shield = 0;
  ally.snare = 2;
  source.delay = 2;
  // Aim in screen space using the live camera transform so camera tuning does
  // not invalidate this gameplay-only repair assertion.
  const aim = {
    mx: (ally.x - m.state.X) * m.state.zoom,
    my: (ally.y - 34 - m.state.Y) * m.state.zoom,
  };
  tick(m, 1, { shield: true, ...aim });
  assert.equal(ally.shield, 0);
  tick(m, 20);
  near(ally.shield, 102);
  near(m.state.support, 102);
  near(source.shield, 102);
  ally.hp -= 5;
  tick(m, 42, { K: { KeyG: true } });
  near(m.state.support, 120);
  near(ally.hp, ally.max - 5);
  assert.equal(repair(source, ally, 0, 500), ally.shieldCap - 120);
  assert.equal(repair(source, ally, 0, 500), 0);
  assert.equal(repair(source, at(m.state.P, 3), 50, 100), 0);
  const done = { ...m.state, score: [15, 13], mode: 3 };
  const base = must(settle(initial(), { ...done, support: 0 }, Date.now()), 'base settlement');
  const report = must(settle(p, done, Date.now()), 'medic settlement');
  assert.equal(report.role, MEDIC);
  assert.equal(report.support, ally.shieldCap);
  assert.equal(report.xp, base.xp + Math.round(ally.shieldCap * 0.058604651));
  assert.equal(report.credits, base.credits + Math.floor(ally.shieldCap / 40));
  assert.equal(settle(p, done, Date.now()), null);
  assert.deepEqual(restore(p, Date.now()), p);
});
test('bot medic prioritizes a visible ally and stops when the shield is full', () => {
  const m = createMatch(
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      { random: Math.random, now: Date.now },
    ),
    { p, P } = m.state;
  assert.deepEqual(
    P.slice(1).map((a) => a.role),
    [INFILTRATOR, MEDIC, ASSAULT, DEFENDER, DESTROYER],
  );
  p.shield = 0;
  p.delay = 10;
  const medic = revive(m, 2);
  medic.ai = 0;
  tick(m);
  assert.equal(medic.patient, p);
  near(p.shield, 0);
  tick(m, 23);
  assert.ok(p.shield > 0);
  tick(m, 260);
  near(p.shield, p.shieldCap);
  assert.equal(medic.patient, null);
  near(medic.support, p.shieldCap);
});
test('scoreboard tracks damage, kills and deaths through respawn', () => {
  const m = drill(profile(0, ASSAULT)),
    enemy = revive(m, 3);
  bullet(m, m.state.p, enemy, 1000);
  assert.equal(enemy.deaths, 1);
  assert.equal(m.state.kills, 1);
  assert.equal(m.state.damage, enemy.max + enemy.shieldCap);
  tick(m, 615);
  assert.equal(enemy.dead, 0);
  assert.equal(enemy.deaths, 1);
  assert.equal(m.state.p.kills, m.state.score[0]);
});
