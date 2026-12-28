import { test } from 'vitest';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  weapons,
  items,
  weaponSlot,
  arm,
  playable,
  model,
  baseIds,
  unit,
  archiveGroup,
} from '../src/features/arsenal/arsenal';
import { DOMINATION, TEAM, DUEL, CRYSTAL, ARTIFACT } from '../src/features/battle/modes/domination';
import { getLevel } from '../src/features/arena/config';
import { initial, freshProfile, saveKit, restore, spec, settle, buy } from '../src/features/career/career';
import { createObjective, objectiveStep, strikeCrate } from '../src/features/battle/modes/objectives';
import { classLevel, learn, points } from '../src/features/roster/schools';
import { afflict } from '../src/features/battle/combat/status';
import { experience } from '../src/features/career/experience';
import { createMatch } from '../src/features/battle/match/match';
import { ASSAULT, MEDIC, chooseRole } from '../src/features/roster/classes';
import type { Fighter, Match, MatchCommand } from '../src/features/battle/match/model';
import type { LevelConfig } from '../src/features/arena/config';
import type { Objective } from '../src/features/battle/match/model';
import { at, jsonClone, must, rawRecord } from './helpers/runtime';
const dt = 1 / 180;
const near = (x: number, y: number): void => assert.ok(Math.abs(x - y) < 1e-6, x + ' vs ' + y);
function drill(main = 0, mode: string = TEAM): Match {
  const m = createMatch(0, undefined, { main }, undefined, mode, undefined, undefined, undefined, {
    random: Math.random,
    now: Date.now,
  });
  for (const a of m.state.P.slice(1)) a.dead = 200;
  m.state.p.inv = 0;
  return m;
}
function step(m: Match, n: number, cmd?: MatchCommand): void {
  for (let i = 0; i < n; i++) m.step(dt, cmd);
}
test('source tables and shipped data agree at every field, including service rows', () => {
  for (const [name, sep, rows, count] of [
    ['original_items.tsv', '\t', items, 1984],
    ['original_weapon_stats.csv', ',', weapons, 387],
  ] as const) {
    const [header, ...lines] = readFileSync('data/source/' + name, 'utf8')
      .replace(/\r?\n$/, '')
      .split(/\r?\n/);
    assert.ok(header);
    const fields = header.split(sep);
    assert.equal(rows.length, count);
    assert.equal(lines.length, count);
    for (const [i, row] of rows.entries()) {
      assert.deepEqual(
        fields.map((k) => String(rawRecord(row)[k])),
        at(lines, i).split(sep),
      );
    }
  }
  assert.equal(weapons.filter((w) => playable(w.TypeId)).length, 385);
  assert.deepEqual(
    weapons.filter((w) => !playable(w.TypeId)).map((w) => w.TypeId),
    [940045, 999999],
  );
  assert.equal(items.filter((i) => archiveGroup(i.ID) === 'Боеприпасы').length, 545);
  assert.deepEqual(baseIds, [240000, 250000, 220001, 260000, 210048, 290000, 270000, 280001, 230064, 200000]);
});
test('all 385 weapons equip, persist and fire in the real simulation', () => {
  for (const w of weapons) {
    const p = freshProfile();
    if (!playable(w.TypeId)) {
      assert.equal(arm(p.kit, w.TypeId), false);
      continue;
    }
    const slot = weaponSlot(w);
    assert.ok(arm(p.kit, w.TypeId));
    saveKit(p, 0);
    const saved = restore(jsonClone(p), Date.now());
    for (const kit of [saved.kit, must(saved.presets[0], 'saved preset').kit])
      assert.equal(model(kit, slot).TypeId, w.TypeId);
    const m = createMatch(0, undefined, saved.kit, spec(saved), undefined, undefined, undefined, undefined, {
      random: Math.random,
      now: Date.now,
    });
    const { p: a, P, B } = m.state;
    P.slice(1).forEach((b) => (b.dead = 9));
    if (slot === 4 || slot === 9) {
      m.step(dt, { swap: slot === 4 ? 2 : 3 });
      step(m, 46);
    }
    assert.equal(a.gun, slot);
    assert.equal(a.ammo[slot], w.ClipSize);
    if (slot === 9)
      Object.assign(at(P, 3), {
        x: a.x + 42,
        y: a.y,
        dead: 0,
        inv: 0,
        ai: 90,
        snare: 10,
      });
    m.step(dt, { fire: true, mx: 1100, my: 392 });
    near(a.wait, w.FireRate);
    if (slot === 9) {
      near(a.damage, w.Damage);
      continue;
    }
    near(
      B.reduce((total, b) => total + b.n, 0),
      w.Damage,
    );
    near(Math.hypot(at(B, 0).u, at(B, 0).v), w.BulletSpeed * unit);
    near(at(B, 0).l + dt, w.Range / w.BulletSpeed);
    m.step(dt, { K: { KeyR: true } });
    near(a.reload, w.ReloadTime);
  }
});
test('old and malformed weapon IDs cannot change weapon slot or select service entries', () => {
  const p = initial();
  delete rawRecord(p.kit).models;
  assert.deepEqual(restore(p, Date.now()).kit.models, baseIds);
  rawRecord(p.kit).models = [999999, 200000, 240000, 4, 0, 290000, 'hello', null, {}, 940045];
  assert.deepEqual(restore(p, Date.now()).kit.models, baseIds);
});
test('charger passes through opponents and gives only missing shield to an ally', () => {
  const m = drill(5),
    { P, p } = m.state;
  for (const [i, x] of [
    [3, 184],
    [1, 225],
  ] as const)
    Object.assign(at(P, i), {
      x,
      y: p.y,
      dead: 0,
      inv: 0,
      snare: 1,
      delay: 1,
      ai: 99,
      hp: 105,
      shield: 10,
    });
  m.step(dt, { fire: true, mx: 1100, my: 392 });
  step(m, 33);
  near(at(P, 3).hp, 105);
  near(at(P, 3).shield, 10);
  near(at(P, 1).hp, 105);
  near(at(P, 1).shield, 24.7233);
  near(p.support, 14.7233);
  near(p.damage, 0);
});
test('reload transfers only remaining rounds, E resupplies at spawn and not mid-map', () => {
  const m = drill(),
    p = m.state.p;
  p.ammo[0] = 1;
  p.reserve[0] = 3;
  step(m, 1, { K: { KeyR: true } });
  step(m, 325);
  assert.equal(p.ammo[0], 4);
  assert.equal(p.reserve[0], 0);
  p.x = 537;
  p.y = 797;
  p.ammo[0] = 0;
  step(m, 1, { fire: true, K: { KeyE: true } });
  assert.equal(p.ammo[0], 0);
  assert.equal(m.state.shots, 0);
  p.x = 146;
  p.y = 747;
  step(m, 1, { K: { KeyE: true } });
  assert.equal(p.ammo[0], 35);
  assert.equal(p.reserve[0], 140);
});
test('no unlimited melee charges and no firing after depletion', () => {
  const m = drill(),
    p = m.state.p;
  step(m, 1, { swap: 3 });
  step(m, 50);
  p.reserve[9] = 0;
  step(m, 100, { fire: true });
  assert.equal(m.state.shots, 1);
  assert.equal(p.ammo[9], 0);
});
test('rocket blast reaches allies and self, betrayal gives neither kills nor enemy damage', () => {
  const m = drill(),
    { p, P, B, score } = m.state;
  Object.assign(at(P, 1), {
    x: p.x + 22,
    y: p.y,
    dead: 0,
    inv: 0,
    shield: 0,
    delay: 1,
    hp: 5,
    ai: 999,
  });
  B.push({
    a: p,
    x: p.x,
    y: p.y - 35,
    weapon: 6,
    u: 0,
    v: 0,
    age: 0,
    l: 0,
    n: 100,
    rocket: true,
  });
  step(m, 1);
  assert.ok(p.shield < p.shieldCap);
  assert.equal(p.betrayals, 1);
  near(p.friendly, 5);
  assert.equal(p.damage, 0);
  assert.equal(p.kills, 0);
  assert.deepEqual(score, [0, 0]);
});
test('capture alerts fire once per side at 50 and 90 percent', () => {
  const m = drill(0, DOMINATION);
  const { score } = m.state;
  const control = must(m.state.control, 'control');
  score[0] = 500;
  score[1] = 900;
  step(m, 2);
  assert.deepEqual(control.milestones, [50, 90]);
  assert.equal(m.state.feed.length, 2);
});
test('respawn selection and cooldown survive death, magazines refill', () => {
  const m = drill(),
    p = m.state.p;
  p.dead = 0.02;
  p.rocket = 10;
  p.deploy = 20;
  p.ammo[0] = 0;
  step(m, 4, { swap: 3 });
  assert.equal(p.dead, 0);
  assert.equal(p.x, 302);
  assert.ok(p.rocket > 9 && p.deploy > 19);
  assert.equal(p.ammo[0], 35);
});
test('class progression respects budget, school, weapon choice and migration', () => {
  const p = freshProfile();
  assert.equal(p.gameType, DOMINATION);
  assert.equal(p.role, ASSAULT);
  assert.equal(points(p, 0), 1);
  assert.ok(learn(p, 0, 0));
  assert.equal(learn(p, 0, 1), false);
  near(spec(p).weaponFactor, 1.024113854);
  p.hero = 1;
  chooseRole(p, MEDIC);
  assert.equal(p.kit.main, 0);
  assert.equal(spec(p).weaponFactor, 1);
  assert.equal(buy(p, 3), false);
  assert.equal(spec(p).regen, 32);
  near(spec(p).jumpFactor, 1);
  assert.equal(classLevel(1e6).level, 26);
  at(p.training, 4).fill(3);
  assert.equal(points(restore(p, Date.now()), 4), 0);
});
test('deathmatch, capture, duel, support and penalties use the audit weights', () => {
  const r = {
    kills: 1,
    headKills: 1,
    assists: 1,
    damage: 1000,
    support: 1000,
    friendly: 0,
    betrayals: 0,
    captures: 2,
    guards: 1,
  };
  assert.equal(experience(TEAM, r), 199);
  assert.equal(experience(DOMINATION, r), 173);
  assert.equal(experience(DUEL, r), 0);
  assert.equal(experience(TEAM, { ...r, friendly: 1000, betrayals: 1 }), 18);
});
test('reuse protection with imported future IDs, and no duplicate rewards', () => {
  const p = freshProfile(),
    real = Date.now;
  let m: Match | undefined;
  try {
    Date.now = () => 9999999999999;
    m = createMatch(0, undefined, p.kit, spec(p), TEAM, 'ridge', [{ id: 9999999999999 }], undefined, {
      random: Math.random,
      now: Date.now,
    });
  } finally {
    Date.now = real;
  }
  assert.ok(m);
  assert.ok(m.state.id > 9999999999999);
  const result = { ...m.state, kills: 2, mode: 3 };
  assert.equal(must(settle(p, result, Date.now()), 'settled match').xp, 140);
  assert.equal(p.classXP[0], 140);
  assert.equal(settle(p, result, Date.now()), null);
});
test('burn and bleeding each cap at 20 stacks and expire', () => {
  const m = drill(),
    { p, P } = m.state;
  for (let i = 0; i < 30; i++) {
    afflict(p, at(P, 3), 'physical');
    afflict(p, at(P, 3), 'chemical');
  }
  assert.equal(p.effects.burn.length, 20);
  assert.equal(p.effects.bleeding.length, 20);
  step(m, 910);
  assert.equal(p.effects.burn.length, 0);
  assert.equal(p.effects.bleeding.length, 0);
});
for (const map of ['ridge'])
  test(map + ' crystal pickups, cooldown, stealing, dropping and artifact reset', () => {
    interface ObjectiveActor {
      name: string;
      r: number;
      level: LevelConfig;
      x: number;
      y: number;
      dead?: number;
      cargo?: { value: number } | null;
    }
    interface Spot {
      x?: number;
      y?: number;
    }
    const lvl = getLevel(map),
      obj = must(createObjective(CRYSTAL, lvl, Math.random), 'crystal objective'),
      a: ObjectiveActor = { name: 'A', r: 0, level: lvl, x: 0, y: 0 },
      score = [0, 10];
    const visit = (o: Objective, spot: Spot, t = 0.01): boolean => {
      a.x = must(spot.x, 'spot x');
      a.y = must(spot.y, 'spot y');
      return objectiveStep(o, [a as unknown as Fighter], score, t, () => {}, Math.random);
    };
    assert.equal(obj.loot.length, 0);
    function open(i: number) {
      const c = at(obj.crates, i);
      assert.equal(
        strikeCrate(obj, c.x, c.y - 24, 150, 0, () => {}, lvl),
        true,
      );
      return must(obj.loot.at(-1), 'crystal drop');
    }
    visit(obj, open(0));
    assert.equal(must(a.cargo, 'cargo').value, 3);
    visit(obj, at(obj.bases, 0));
    assert.equal(score[0], 3);
    near(at(obj.crates, 0).ready, 9.98);
    visit(obj, open(1));
    visit(obj, at(obj.bases, 0));
    near(at(obj.crates, 1).ready, 79.98);
    assert.equal(score[0], 13);
    visit(obj, at(obj.bases, 1));
    assert.equal(score[1], 0);
    a.dead = 1;
    visit(obj, at(obj.bases, 1));
    assert.equal(score[1], 0);
    assert.equal(at(obj.loot, 0).remaining, 10);
    visit(obj, at(obj.bases, 1), 10);
    assert.equal(score[1], 10);
    a.dead = 0;
    score.fill(0);
    const relic = must(createObjective(ARTIFACT, lvl, Math.random), 'artifact objective');
    visit(relic, at(relic.loot, 0), 6);
    assert.equal(score[0], 1);
    a.dead = 1;
    visit(relic, at(relic.loot, 0));
    assert.equal(at(relic.loot, 0).carrier, null);
  });
