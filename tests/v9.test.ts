import { test } from 'vitest';
import { think } from '../src/features/battle/ai/bots';
import assert from 'node:assert/strict';
import { freshProfile, spec, restore, settle, saveKit } from '../src/features/career/career';
import { loadout } from '../src/data/data';
import { hardware, equipGear, equipmentStats } from '../src/features/arsenal/equipment';
import { weapons, playable, arm, group, rack, model } from '../src/features/arsenal/arsenal';
import { ballistics, scatter } from '../src/features/battle/combat/ballistics';
import {
  freshEffects,
  stack,
  stacks,
  tickEffects,
  onHit,
  element,
} from '../src/features/battle/combat/status';
import { objectiveXP, tierOf, experience } from '../src/features/career/experience';
import { createMatch } from '../src/features/battle/match/match';
import { rules, ELIM, TEAM3, CRYSTAL3, SIEGE, ARTIFACT } from '../src/features/battle/modes/domination';
import { levels, getLevel } from '../src/features/arena/config';
import { createObjective, objectiveStep, strikeCrate } from '../src/features/battle/modes/objectives';
import type { Difficulty } from '../src/features/career/career.types';
import type { Fighter, Match, Positioned, StatusEffect } from '../src/features/battle/match/model';
import type { LevelConfig } from '../src/features/arena/config';
import { at, must } from './helpers/runtime';
const dt = 1 / 180;
function play(mode: string, level = 'ridge', difficulty: Difficulty = 0): Match {
  const p = freshProfile();
  p.difficulty = difficulty;
  return createMatch(0, undefined, p.kit, spec(p), mode, level, undefined, undefined, {
    random: Math.random,
    now: Date.now,
  });
}
test('every gear row can be installed, saved and removed with finite stats', () => {
  const counts: Record<string, number> = {};
  assert.equal(hardware.size, 1454);
  for (const [id, g] of hardware) {
    counts[group(id)] = (counts[group(id)] || 0) + 1;
    let p = freshProfile();
    if (g.socket === 'wAmmo') p.kit.wristId = must(g.role, 'gear role');
    if (g.socket === 'dAmmo') p.kit.deviceId = must(g.role, 'gear role');
    p.kit = loadout(equipGear(p.kit, id));
    saveKit(p, 0);
    p = restore(p, Date.now());
    assert.equal(p.kit.gear[g.socket], id);
    assert.deepEqual(p.kit, must(p.presets[0], 'saved preset').kit);
    const b = spec(p);
    for (const v of [
      b.max,
      b.cap,
      b.weaponFactor,
      b.pace,
      b.stationPower,
      b.wristPower,
      ...Object.values(b.resist),
    ])
      assert.ok(Number.isFinite(v), String(id));
    for (const w of rack(p.kit)) {
      const gun = model(p.kit, w);
      for (const a of ['Damage', 'FireRate', 'Range', 'Weight', 'ReloadTime', 'Density'] as const)
        assert.ok(Number.isFinite(gun[a]), id + ' ' + a);
    }
    assert.deepEqual(equipGear(p.kit, id).gear, {});
  }
  assert.deepEqual(counts, {
    'Броня и облик': 433,
    Гаджеты: 160,
    Импланты: 240,
    Модули: 76,
    Боеприпасы: 545,
  });
});
test('three matching pieces grant the set bonus only once', () => {
  let kit = loadout(),
    sum = 0;
  for (const id of [140001, 150001, 180001, 190001]) {
    kit = loadout(equipGear(kit, id));
    sum += must(must(hardware.get(id), 'hardware').bonus.armor, 'armor bonus');
    assert.equal(equipmentStats(kit).armor, sum + (Object.keys(kit.gear).length >= 3 ? 12 : 0));
  }
  assert.ok(equipmentStats(kit).setName);
});
test('all five weapon slots stay distinct when switching families and restoring', () => {
  const p = freshProfile();
  for (const w of weapons.filter((w) => playable(w.TypeId))) {
    for (const dest of [1, 4, 5]) {
      assert.equal(arm(p.kit, w.TypeId, dest), true);
      const slots = rack(p.kit);
      assert.equal(new Set(slots).size, 5);
      assert.deepEqual(slots, rack(restore(p, Date.now()).kit));
      assert.equal(
        model(p.kit, at(slots, w.subclass === 'melee' ? 2 : w.subclass === 'handgun' ? 1 : dest - 1)).TypeId,
        w.TypeId,
      );
    }
  }
});
test('brackets cycle through five slots and never corrupt a respawn choice', () => {
  const m = play(TEAM3),
    p = m.state.p;
  for (const w of [...rack(p).slice(1), p.main]) {
    m.step(dt, { swap: 6 });
    assert.equal(p.gun, w);
  }
  m.step(dt, { swap: -1 });
  assert.equal(p.gun, rack(p)[4]);
  p.dead = dt * 1.1;
  m.step(dt, { swap: -1 });
  m.step(dt, { swap: 6 });
  assert.equal(p.spawnIndex, 0);
  assert.equal(p.dead, 0);
  assert.ok(Number.isFinite(p.x));
});
test('changing kit at base preserves the fractions of health and shield', () => {
  const p = freshProfile(),
    q = freshProfile();
  q.kit = loadout({ ...q.kit, main: 3, gear: { s140: 140001 } });
  const b = {
    ...spec(p),
    presets: [{ number: 1, kit: q.kit, bonus: spec(q) }],
  };
  const m = createMatch(0, undefined, p.kit, b, undefined, undefined, undefined, undefined, {
      random: Math.random,
      now: Date.now,
    }),
    a = m.state.p;
  a.hp = a.max / 2;
  a.armor = a.cap / 2;
  a.delay = 2;
  m.step(dt, { K: { KeyB: true } });
  assert.equal(a.gun, 3);
  assert.equal(a.stockTime, 3);
  assert.equal(a.cap, spec(q).cap);
  assert.equal(a.hp, a.max / 2);
  assert.equal(a.armor, a.cap / 2);
});
test('D-51/52 impacts without a headshot use independent clocks and defenses', () => {
  const target = {} as unknown as Fighter;
  const impacts: readonly (readonly [string, StatusEffect, number])[] = [
    ['energy', 'burn', 7.5],
    ['chemical', 'burn', 2.5],
    ['physical', 'bleeding', 5],
    ['fire', 'burn', 5],
    ['plasma', 'burn', 5],
    ['ion', 'burn', 5],
  ];
  for (const [tech, kind, duration] of impacts) {
    const a = { effects: freshEffects(), exposure: 0 } as unknown as Fighter;
    onHit(a, target, { tech, n: 30 });
    assert.equal(stacks(a, kind), 0);
    onHit(a, target, { tech, n: 35 });
    assert.equal(at(a.effects[kind], 0).time, duration);
    let ticks = 0;
    for (let i = 0; i < duration * 180; i++)
      tickEffects(
        a,
        dt,
        () => ticks++,
        () => {},
      );
    assert.equal(stacks(a, kind), 0);
    assert.equal(ticks, Math.floor(duration));
  }
  assert.deepEqual(['medium', 'ion', 'chemical', 'biological'].map(element), [
    'physical',
    'energy',
    'chemical',
    'biological',
  ]);
  const a = { effects: freshEffects(), exposure: 0, v: 100 } as unknown as Fighter;
  onHit(a, target, { tech: 'electro', n: 1 });
  assert.ok(a.jam > 2 && a.float > 0 && a.v < 0);
});
test('ten status types cap at 20, evict the oldest and expire', () => {
  const a = { effects: freshEffects() } as unknown as Fighter;
  assert.equal(Object.keys(a.effects).length, 10);
  for (const k of Object.keys(a.effects) as StatusEffect[]) {
    stack(a, k, 15);
    for (let i = 0; i < 20; i++) stack(a, k, 0.2);
    assert.equal(stacks(a, k), 20);
  }
  tickEffects(
    a,
    0.21,
    () => {},
    () => {},
  );
  assert.deepEqual(a.effects, freshEffects());
});
test('Z and X use learned levels, block reactivation and recover separately', () => {
  const p = freshProfile();
  p.training[0] = [1, 2, 0, 1, 1, 0, 0, 0, 0];
  const m = createMatch(0, undefined, p.kit, spec(p), undefined, undefined, undefined, undefined, {
    random: Math.random,
    now: Date.now,
  });
  const a = m.state.p;
  for (let i = 0; i < 2; i++) m.step(dt, { K: { KeyZ: true, KeyX: true } });
  assert.equal(stacks(a, 'precision'), 2);
  assert.equal(stacks(a, 'regen'), 3);
  assert.deepEqual(a.activeCD.map(Math.ceil), [20, 28]);
});
function hit(m: Match, a: Fighter, n = 100000): void {
  a.inv = 0;
  m.state.B.push({
    x: a.x,
    y: a.y - 33,
    u: 0,
    v: 0,
    age: 0,
    l: dt * 0.1,
    weapon: 6,
    a: must(
      m.state.P.find((b) => b.r !== a.r),
      'attacker',
    ),
    n,
    rocket: true,
    arc: true,
    radius: 36,
  });
  m.step(dt);
}
test('D-53 a grenade damages and knocks back without guaranteed stun', () => {
  const m = play(TEAM3),
    a = m.state.p;
  hit(m, a, 95);
  assert.ok(a.armor < a.cap);
  assert.ok(a.v < 0);
  assert.ok(a.stun <= 0);
});
test('D-54 projectile profiles cover the 385 usable weapons', () => {
  const rows = weapons.filter((w) => playable(w.TypeId));
  assert.equal(rows.length, 385);
  const modes = rows.map(ballistics);
  for (const k of ['charge', 'bounce', 'pierce', 'gravity', 'fragment'] as const)
    assert.ok(
      modes.some((x) => x[k]),
      k,
    );
  for (const w of rows) if (w.subclass !== 'melee') assert.ok(Number.isFinite(scatter(w)), String(w.TypeId));
  const w = must(
    rows.find((w) => w.subclass === 'rifle'),
    'rifle row',
  );
  assert.equal(scatter(w) / 2, scatter({ ...w, Density: 2 * w.Density }));
});
test('all 9 arena-mode combinations initialize and have valid spawns', () => {
  assert.equal(levels.length, 1);
  assert.equal(Object.keys(rules).length, 9);
  for (const { id, sites } of levels)
    for (const [mode, rule] of Object.entries(rules)) {
      const m = play(mode, id);
      m.step(dt);
      const { P, score, control } = m.state;
      if (control) assert.equal(control.points.length, sites.length);
      assert.equal(score.length, rule.teams ?? 2);
      assert.equal(new Set(P.map((a) => [a.x, a.y].join(','))).size, P.length);
      assert.ok(P.every((a) => Number.isFinite(a.x + a.y + a.hp + a.armor)));
    }
});
test('three squads give the green team its own score, results and save history', () => {
  const m = play(TEAM3),
    p = freshProfile(),
    s = m.state;
  assert.deepEqual(
    s.P.map((a) => a.r),
    [0, 0, 1, 1, 2, 2],
  );
  s.score.splice(0, 3, 7, 3, 8);
  const r = must(settle(p, { ...s, mode: 3 }, Date.now()), 'settled match');
  assert.equal(r.wins + r.draws, 0);
  assert.deepEqual(at(restore(p, Date.now()).history, 0).score, [7, 3, 8]);
});
test('elimination uses one life, resets on the next round and ends at three wins', () => {
  const m = play(ELIM);
  hit(m, m.state.p);
  assert.ok(m.state.p.out);
  for (let i = 0; i < 620; i++) m.step(dt);
  assert.ok(m.state.p.dead > 0);
  for (let win = 1; win <= 3; win++) {
    for (const b of m.state.P.filter((a) => a.r)) {
      b.dead = 3;
      b.out = true;
    }
    m.step(dt);
    assert.deepEqual(m.state.score, [win, 0]);
    if (win < 3) {
      assert.ok(must(m.state.round, 'elimination round').waiting);
      for (let i = 0; i < 722; i++) m.step(dt);
      assert.ok(m.state.P.every((a) => !a.dead && !a.out));
    }
  }
  assert.equal(m.state.mode, 3);
});
test('siege reserves depend on difficulty and eliminated players spectate', () => {
  for (const difficulty of [0, 1, 2] as const) {
    const m = play(SIEGE, 'ridge', difficulty);
    const p = m.state.p,
      round = must(m.state.round, 'siege round');
    assert.equal(round.revives, [5, 3, 1][difficulty]);
    hit(m, p);
    assert.ok(p.dead && !p.out);
    assert.equal(round.revives, [4, 2, 0][difficulty]);
    p.dead = dt / 2;
    m.step(dt);
    assert.ok(!p.dead);
    round.revives = 0;
    hit(m, p);
    assert.ok(p.out);
    for (const a of m.state.P.filter((a) => !a.r)) {
      a.out = true;
      a.dead = 3;
    }
    m.step(dt);
    assert.equal(m.state.mode, 3);
    assert.equal(m.state.score[1], 5);
  }
});
test('siege runs five waves with four droids, a boss telegraph and a victory', () => {
  const m = play(SIEGE);
  for (let i = 1; i <= 5; i++) {
    const P = m.state.P,
      round = must(m.state.round, 'siege round');
    assert.equal(round.index, i);
    assert.equal(round.revives, 5);
    assert.equal(P.filter((a) => a.robot).length, 4);
    if (i === 5) {
      assert.ok(P.some((a) => a.robot === 'boss' && a.hp > 900));
      round.alarm = 0;
      m.step(dt);
      const bomb = must(round.bomb, 'siege bomb');
      assert.ok(bomb.time > 1);
      bomb.time = 0;
      m.step(dt);
      assert.ok(m.state.events.some((e) => e.type === 'burst'));
    }
    for (const a of P.filter((a) => a.r)) {
      a.dead = 3;
      a.out = true;
    }
    m.step(dt);
    if (i < 5) {
      round.revives = 0;
      for (let j = 0; j < 722; j++) m.step(dt);
    }
  }
  assert.equal(m.state.mode, 3);
  assert.deepEqual(m.state.score, [5, 0]);
  assert.equal(m.state.p.waves, 5);
});
const level = getLevel('ridge');
interface ObjectiveDummy {
  x: number;
  y: number;
  r: number;
  level: LevelConfig;
  dead?: number;
  cargo?: { value: number } | null;
  escort?: number;
  returns?: number;
  carryArtifact?: number;
  guardArtifact?: number;
}
const dummy = (pos: Positioned, r = 0): ObjectiveDummy => ({ x: pos.x, y: pos.y, r, level });
test('D-49 large crystal replaces a small one, expires and credits nearby escorts', () => {
  const o = must(createObjective(CRYSTAL3, level, Math.random), 'crystal objective'),
    score = [0, 0, 0];
  const update = (players: readonly ObjectiveDummy[], t = dt): boolean =>
    objectiveStep(o, players as unknown as Fighter[], score, t, () => {}, Math.random);
  const s = at(o.crates, 0),
    l = at(o.crates, 1);
  for (const z of [s, l]) strikeCrate(o, z.x, z.y - 23, z.max, 0, () => {}, level);
  assert.deepEqual([s.ready, l.ready], [10, 80]);
  const a = dummy(s);
  update([a]);
  assert.equal(must(a.cargo, 'cargo').value, 3);
  Object.assign(a, dummy(l));
  update([a]);
  assert.equal(must(a.cargo, 'cargo').value, 10);
  const c = dummy(at(o.bases, 0));
  Object.assign(a, dummy(at(o.bases, 0)));
  update([a, c]);
  assert.equal(c.escort, 4);
  assert.deepEqual(score, [10, 0, 0]);
  update([], 10);
  assert.equal(o.loot.length, 0);
  assert.equal(s.hp, s.max);
  assert.ok(l.ready > 69);
});
test('D-49 guard presence stops a raid, owner or timer can return a stolen crystal', () => {
  const o = must(createObjective(CRYSTAL3, level, Math.random), 'crystal objective'),
    score = [0, 20, 0];
  const a = dummy(at(o.bases, 1)),
    d = dummy(at(o.bases, 1), 1);
  const update = (players: readonly ObjectiveDummy[], t = dt): boolean =>
    objectiveStep(o, players as unknown as Fighter[], score, t, () => {}, Math.random);
  update([a, d]);
  assert.equal(score[1], 20);
  update([a]);
  assert.equal(score[1], 10);
  a.dead = 3;
  update([a, d]);
  assert.equal(d.returns, 1);
  assert.equal(score[1], 20);
  a.dead = 0;
  update([a]);
  a.dead = 3;
  update([a]);
  update([], 10);
  assert.equal(score[1], 20);
  assert.equal(o.loot.length, 0);
});
test('D-50 artifact changes marks after five seconds, tracks guards twice a second', () => {
  const o = must(createObjective(ARTIFACT, level, Math.random), 'artifact objective'),
    score = [0, 0],
    mark = must(o.mark, 'artifact mark');
  const a = dummy(mark),
    b = dummy(mark);
  const update = (players: readonly ObjectiveDummy[], t: number): boolean =>
    objectiveStep(o, players as unknown as Fighter[], score, t, () => {}, Math.random);
  for (let i = 0; i < 1080; i++) update([a, b], dt);
  assert.equal(a.carryArtifact, 1);
  assert.equal(b.guardArtifact, 12);
  assert.equal(score[0], 1);
  a.dead = 3;
  update([a], dt);
  update([], 4.99);
  assert.equal(o.mark, mark);
  update([], 0.01);
  assert.notEqual(o.mark, mark);
});
test('tier, chain, objective and boss rewards are applied once', () => {
  assert.equal(
    objectiveXP({
      small: 1,
      large: 1,
      returns: 1,
      escort: 4,
      bosses: 1,
      waves: 5,
    }),
    164,
  );
  const r = {
    kills: 1,
    headKills: 0,
    assists: 0,
    damage: 0,
    support: 0,
    combo: 7,
    friendly: 0,
    betrayals: 0,
    captures: 0,
    guards: 0,
  };
  assert.equal(experience(TEAM3, r, 1), 77);
  assert.equal(experience(SIEGE, r, 1), 15);
  assert.equal(tierOf(16), 8);
  assert.ok(experience(TEAM3, r, 8) > 150);
});

test('a medic finishes the last fraction of a shield even across a decision tick', () => {
  const { p, P } = createMatch(
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    { random: Math.random, now: Date.now },
  ).state;
  const medic = at(P, 2);
  Object.assign(medic, { x: p.x + 60, y: p.y, patient: p, ai: 0 });
  p.armor = p.cap - 0.2136;
  const action = think(medic, P, 200, Math.random);
  assert.equal(medic.patient, p);
  assert.equal(action.s, true);
  p.armor = p.cap;
  think(medic, P, 199.99, Math.random);
  assert.equal(medic.patient, null);
  p.armor = p.cap - 0.2136;
  medic.ai = 0;
  think(medic, P, 199, Math.random);
  assert.equal(medic.patient, null);
});
