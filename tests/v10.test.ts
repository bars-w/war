import { systems } from '../src/features/battle/combat/devices';
import { test } from 'vitest';
import assert from 'node:assert/strict';
import { loadout } from '../src/data/data';
import { model, replenish, weapons, playable, technology, items } from '../src/features/arsenal/arsenal';
import { awards } from '../src/features/career/decorations';
import { freshProfile, spec, restore } from '../src/features/career/career';
import { learn } from '../src/features/roster/schools';
import { chooseRole } from '../src/features/roster/classes';
import { grenadeStun } from '../src/features/battle/combat/status';
import { hardware, equipGear, fitsCharge, fitsMod } from '../src/features/arsenal/equipment';
import { placeTag, waypoint, pickSpawn, spawnMarkers } from '../src/features/battle/ai/tactics';
import { levels } from '../src/features/arena/config';
import { controls } from '../src/input/input';
import { createMatch } from '../src/features/battle/match/match';
import type { SystemsOptions } from '../src/features/battle/combat/devices';
import type { ControlSurface } from '../src/input/input';
import type { WaypointQuery } from '../src/features/battle/ai/tactics';
import type { Match } from '../src/features/battle/match/model';
import type { PlayerProfileV4 } from '../src/features/career/career.types';
import { at, deleteGlobal, fakeWindow, getGlobal, must, rawRecord, setGlobal } from './helpers/runtime';
const dt = 1 / 180;
function start(p: PlayerProfileV4 = freshProfile(), id = 'ridge'): Match {
  return createMatch(p.hero, undefined, p.kit, spec(p), p.gameType, id, undefined, undefined, {
    random: Math.random,
    now: Date.now,
  });
}

test('map markers on all maps pick the actual next spawn', () => {
  for (const level of levels) {
    const g = start(freshProfile(), level.id),
      p = g.state.p;
    assert.equal(pickSpawn(level, 1, 1), undefined);
    for (const marker of spawnMarkers(level)) {
      const { x, y, i } = marker;
      assert.equal(pickSpawn(level, x + 5, y - 3), i);
      g.step(dt, { spawnChoice: i });
      g.step(dt, { spawnChoice: 90 });
      assert.equal(p.spawnIndex, i);
      p.dead = dt * 0.5;
      g.step(dt, {});
      assert.deepEqual([p.x, p.y], at(level.spawns, i));
      assert.ok(p.hp > 0);
    }
  }
});

test('mouse picking handles scaling, consumes one click, never fires through map or scoreboard', () => {
  const old = getGlobal('window');
  try {
    const w = fakeWindow();
    setGlobal('window', w);
    const c = {
      getBoundingClientRect: () => ({
        left: 18,
        top: 52,
        width: 2560,
        height: 1440,
      }),
      onmousedown: (_event: unknown) => {},
    };
    const game = start(freshProfile(), 'span');
    const pad = controls(
      c as unknown as ControlSurface,
      () => {},
      () => {},
      () => true,
      () => game.state,
    );
    const { x, y } = at(spawnMarkers(game.state.level), 1);
    const click = () => c.onmousedown({ button: 0, clientX: 18 + 2 * x, clientY: 52 + 2 * y });
    const ev = { code: 'KeyM' };
    w.onkeydown(ev);
    click();
    const one = pad.consume();
    assert.equal(one.spawnChoice, 1);
    assert.equal(one.fire, false);
    w.onkeyup(ev);
    assert.equal(pad.consume().spawnChoice, undefined);
    assert.equal(pad.consume().fire, false);
    w.onkeydown({ code: 'Tab', preventDefault() {} });
    click();
    assert.equal(pad.consume().spawnChoice, undefined);
    assert.equal(pad.consume().fire, false);
    pad.clear();
    click();
    assert.equal(pad.consume().fire, true);
  } finally {
    if (old === undefined) deleteGlobal('window');
    else setGlobal('window', old);
  }
});
test('compass respects orders, nearest targets, home base, carriers and siege boss', () => {
  interface CompassActor {
    x: number;
    y: number;
    r?: number;
    id?: string;
    owner?: number;
    carrier?: CompassActor | null;
    robot?: string;
    dead?: number;
    cargo?: CompassActor | null;
  }
  interface CompassRound {
    siege: boolean;
    waiting?: number;
  }
  const p: CompassActor = { x: 22, y: 50, r: 0 },
    a: CompassActor = { x: 45, y: 50, id: 'A', owner: 1 },
    b: CompassActor = { x: 28, y: 50, id: 'B', owner: 1 };
  const locate = (query: {
    p: CompassActor;
    control?: { points: CompassActor[]; order?: number };
    objective?: { loot: CompassActor[]; bases: CompassActor[]; crates: CompassActor[]; artifact?: boolean };
    round?: CompassRound;
    P?: CompassActor[];
  }) => waypoint(query as unknown as WaypointQuery);
  const control = { points: [a, b], order: 0 };
  assert.equal(must(locate({ p, control }), 'waypoint').target, b);
  control.order = 1;
  assert.equal(must(locate({ p, control }), 'waypoint').target, a);
  const objective = { loot: [a, b], bases: [p], crates: [] as CompassActor[], artifact: false };
  assert.equal(must(locate({ p, objective }), 'waypoint').target, b);
  p.cargo = b;
  assert.equal(must(locate({ p, objective }), 'waypoint').target, p);
  objective.artifact = true;
  a.carrier = p;
  assert.equal(locate({ p, objective }), null);
  a.carrier = { ...p, r: 1 };
  assert.equal(must(locate({ p, objective }), 'waypoint').label, 'ПЕРЕХВАТИТЕ');
  must(a.carrier, 'carrier').r = 0;
  assert.equal(must(locate({ p, objective }), 'waypoint').label, 'ЗАЩИТИТЕ');
  const boss: CompassActor = { x: 255, y: 20, r: 1, robot: 'boss' };
  const round: CompassRound = { siege: true },
    P: CompassActor[] = [p, boss, { ...b, r: 1 }];
  assert.equal(must(locate({ p, round, P }), 'waypoint').target, boss);
  boss.dead = 1;
  assert.equal(must(locate({ p, round, P }), 'waypoint').label, 'ДРОИДЫ');
  round.waiting = 1;
  assert.equal(locate({ p, round, P }), null);
});
test('all 35 achievements use durable counters and are recomputed from imported profiles', () => {
  const p = freshProfile();
  const list = awards(p);
  assert.equal(new Set(list.map((a) => a.title)).size, 35);
  assert.equal(list.filter((a) => a.earned).length, 0);
  p.classXP[2] = 1e6;
  Object.assign(p.stats, { matches: 10, wins: 10, guardArtifact: 60 });
  assert.equal(awards(restore(p, Date.now())).filter((a) => a.earned).length, 8);
  p.classXP.fill(1e6);
  for (const k in p.stats) rawRecord(p.stats)[k] = 100000;
  assert.equal(awards(restore(p, Date.now())).filter((a) => a.earned).length, 35);
});
test('stun probability is zero without training and falls off towards the blast rim', () => {
  assert.equal(grenadeStun(0, 0, 0), 0);
  assert.equal(grenadeStun(1, 0, 0.1), 1);
  assert.equal(grenadeStun(1, 0.75, 0.1), 0);
  assert.equal(grenadeStun(2, 0, 0.39), 1);
  assert.equal(grenadeStun(2, 0, 0.41), 0);
  assert.equal(grenadeStun(3, 0.5, 0.31), 0);
  assert.equal(grenadeStun(3, 1, 0), 0);
});
test('only an equipped trained Destroyer hands the stun level to a hand grenade', () => {
  const p = freshProfile();
  assert.ok(chooseRole(p, 2));
  function launch() {
    const g = start(restore(p, Date.now()));
    g.step(dt, { K: { KeyF: true } });
    return must(
      g.state.B.find((b) => b.a === g.state.p && b.arc),
      'grenade',
    );
  }
  assert.equal(launch().stunLevel, 0);
  assert.ok(learn(p, 2, 2));
  assert.equal(launch().stunLevel, 1);
  chooseRole(p, 0);
  assert.equal(spec(p).grenadeLevel, 0);
});
test('magazine module changes actual spawn and supply capacity and costs reload time, not reserve', () => {
  const bare = loadout(),
    kit = loadout({ gear: { mod: 612000 } });
  const original = model(bare, 0);
  const boosted = model(kit, 0);
  assert.equal(original.ClipSize, 35);
  assert.equal(boosted.ClipSize, 39);
  assert.equal(boosted.ReloadTime, original.ReloadTime * 1.05);
  const p = freshProfile();
  p.kit = kit;
  const a = start(p).state.p;
  assert.equal(a.ammo[0], 39);
  a.ammo[0] = 0;
  replenish(a);
  assert.equal(a.ammo[0], 39);
  assert.equal(a.reserve[0], original.ClipSize * 4);
  assert.equal(model(bare, 0).ClipSize, 35);
});
test('modules obey listed level and family restrictions', () => {
  const mod = hardware.get(620000),
    kit = loadout();
  for (const w of [5, 7, 9]) assert.equal(fitsMod(mod, w, model(kit, w)), false);
  assert.equal(fitsMod(mod, 0, model(kit, 0)), true);
  assert.equal(fitsMod(mod, 0, { Level: 11 }), false);
  for (const id of [611000, 612000, 613000]) assert.equal(fitsMod(hardware.get(id), 9, model(kit, 9)), false);
});
test('incompatible charges cannot replace a chosen gadget or change the class', () => {
  let count = 0;
  for (const [id, g] of hardware) {
    if (!['wAmmo', 'dAmmo'].includes(g.socket)) continue;
    const role = must(g.role, 'charge role');
    const kit = loadout({
      wristId: (role + 1) % 5,
      deviceId: (role + 1) % 5,
    });
    assert.equal(fitsCharge(g, kit), false);
    assert.deepEqual(equipGear(kit, id), kit);
    count++;
  }
  assert.ok(count > 0);
});
test('every selectable gun has a tech label and a localized catalogue row', () => {
  const all = weapons.filter((w) => playable(w.TypeId));
  for (const gun of all) {
    assert.ok(technology[gun.Technology], gun.TypeId.toString());
    assert.ok(
      items.some((i) => i.ID === gun.TypeId && i.NAME_RU),
      gun.TypeId.toString(),
    );
  }
  assert.equal(all.length, 385);
});

test('eight coincident nameplates stay on screen and readable at either side', () => {
  for (const x of [3, 650, 1275]) {
    const used: [number, number][] = [];
    for (let i = 0; i < 8; i++) {
      const [px, py] = placeTag(used, x, 390);
      assert.ok(px >= 45 && px <= 1235);
      for (const [u, v] of used) assert.ok(Math.abs(u - px) >= 86 || Math.abs(v - py) >= 38);
      used.push([px, py]);
    }
  }
});

function defender(trained = true, roll = 0) {
  const p = freshProfile();
  chooseRole(p, 3);
  p.classXP[3] = 200;
  if (trained) {
    learn(p, 3, 2);
    learn(p, 3, 5);
  }
  const { P, p: owner } = start(restore(p, Date.now())).state;
  owner.ang = 0;
  const ally = at(P, 1),
    enemy = at(P, 3),
    immune = at(P, 4),
    far = at(P, 5);
  for (const a of [ally, enemy, immune, far]) Object.assign(a, { x: owner.x + 80, y: owner.y, inv: 0 });
  immune.inv = 2;
  far.x = owner.x + 551;
  const field = systems({ P, events: [], fx() {}, snd() {}, roll: () => roll } as unknown as SystemsOptions);
  field.wrist(owner, () => {});
  const hit = (n: number): boolean =>
    field.absorb({ weapon: 0, u: -10, v: 0, a: enemy, n }, owner.x + 55, owner.y - 32);
  return { field, hit, ally, enemy, immune, far, owner };
}
test('D-22 trained shield rolls for a four-second root only at destruction within its radius', () => {
  const { hit, enemy, immune, far, owner, ally } = defender();
  assert.equal(hit(1), true);
  assert.equal(enemy.root, 0);
  assert.equal(hit(300), true);
  assert.equal(enemy.root, 4);
  assert.equal(owner.sphere, 0);
  for (const a of [immune, far, owner, ally]) assert.equal(a.root, 0);
  for (const t of [defender(false), defender(true, 0.22)]) {
    t.hit(300);
    assert.equal(t.enemy.root, 0);
  }
});
test('D-23 trained dome protects allies, slows exposed enemies and leaves invulnerable spawns alone', () => {
  for (const trained of [true, false]) {
    const { field, enemy, immune, far, owner, ally } = defender(trained);
    owner.ground = true;
    field.deploy(owner);
    field.update(0.25);
    assert.ok(ally.guard > 0);
    assert.equal(enemy.effects.slow.length, Number(trained));
    assert.equal(ally.effects.slow.length + immune.effects.slow.length + far.effects.slow.length, 0);
  }
});

test('labels avoid the reticle and use separate fallback slots in a full HUD', () => {
  const blocked = (x: number, y: number): boolean => Math.abs(x - 640) < 60 && Math.abs(y - 310) < 40;
  const first = placeTag([], 640, 310, blocked);
  assert.ok(!blocked(...first));
  const second = placeTag([first], 640, 310, () => true);
  const third = placeTag([first, second], 640, 310, () => true);
  assert.notDeepEqual(third, second);
});
