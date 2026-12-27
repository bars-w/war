import { test } from 'vitest';
import assert from 'node:assert/strict';
import {
  createControl,
  inside,
  updateControl,
  DOMINATION,
  TEAM,
} from '../src/features/battle/modes/domination';
import { createMatch } from '../src/features/battle/match/match';
import { initial, restore, settle, claim, contractProgress } from '../src/features/career/career';
import { floors, floorY } from '../src/data/data';
import type { ControlPoint, Match } from '../src/features/battle/match/model';
import type { ControlSurface } from '../src/input/input';
import { at, deleteGlobal, fakeWindow, jsonClone, must, rawRecord, setGlobal } from './helpers/runtime';
const dt = 1 / 180;
const near = (x: number, y: number): void => assert.ok(Math.abs(x - y) < 1e-8, x + ' != ' + y);
interface TestActor {
  x: number;
  y: number;
  r: number;
  captures: number;
  dead: number;
}
function setup() {
  const c = createControl(),
    z = at(c.points, 0),
    players: TestActor[] = [],
    score = [0, 0],
    events: string[] = [];
  function add(r: number, point: ControlPoint = z): TestActor {
    const actor = { x: point.x, y: point.y, r, captures: 0, dead: 0 };
    players.push(actor);
    return actor;
  }
  function tick(n: number): boolean {
    let done = false;
    for (let i = 0; i < n && !done; i++)
      done = updateControl(c, players, score, dt, (p) => events.push(p.id));
    return done;
  }
  return { c, z, players, score, add, tick, events };
}
const match = (): Match =>
  createMatch(0, undefined, undefined, undefined, DOMINATION, undefined, undefined, undefined, {
    random: Math.random,
    now: Date.now,
  });
test('three independent capture areas follow their decks and reject other levels and dead players', () => {
  const { c } = setup();
  assert.deepEqual(
    c.points.map((z) => z.id),
    ['A', 'B', 'C'],
  );
  for (const z of c.points) {
    for (const delta of [-z.radius, 0, z.radius]) {
      const x = z.x + delta,
        y = z.y + delta * z.slope;
      assert.ok(floors.some((f) => x >= f[0] && x <= f[2] && Math.abs(floorY(f, x) - y) < 1e-8));
      assert.ok(inside({ x, y }, z));
      assert.ok(!inside({ x, y: y + 180 }, z));
      assert.ok(!inside({ x, y: y - 145 }, z));
      assert.ok(!inside({ x, y, dead: 0.1 }, z));
    }
    assert.ok(!inside({ x: z.x + z.radius + 1, y: z.y }, z));
  }
});
test('a point takes three seconds, persists unattended and grants one point per full second', () => {
  const { tick, z, score, add, events } = setup(),
    a = add(0);
  tick(539);
  assert.equal(z.owner, -1);
  tick(1);
  assert.equal(z.owner, 0);
  assert.equal(a.captures, 1);
  a.dead = 3;
  tick(179);
  assert.deepEqual(score, [0, 0]);
  tick(1);
  assert.deepEqual(score, [1, 0]);
  tick(540);
  assert.deepEqual(score, [4, 0]);
  assert.deepEqual(events, ['A']);
});
test('group capture is capped at two seconds and rewards only living participants', () => {
  const { tick, z, add } = setup(),
    a = add(0),
    b = add(0),
    c = add(0);
  tick(359);
  assert.equal(z.owner, -1);
  c.dead = 1;
  tick(1);
  assert.equal(z.owner, 0);
  assert.deepEqual([a.captures, b.captures, c.captures], [1, 1, 0]);
  tick(460);
  assert.equal(a.captures, 1);
});
test('contested sites freeze progress and income, a takeover starts its own scoring clock', () => {
  const { tick, z, add, score } = setup(),
    a = add(0);
  tick(630);
  near(z.credit, 0.5);
  a.dead = 1;
  const b = add(1);
  tick(180);
  near(z.progress, 1 / 3);
  a.dead = 0;
  tick(900);
  assert.ok(z.contested);
  near(z.progress, 1 / 3);
  near(z.credit, 0.5);
  assert.deepEqual(score, [0, 0]);
  a.dead = 1;
  tick(360);
  assert.equal(z.owner, 1);
  assert.equal(b.captures, 1);
  tick(179);
  assert.deepEqual(score, [0, 0]);
  tick(1);
  assert.deepEqual(score, [0, 1]);
});
test('abandoned attempts decay and the other team cannot inherit progress', () => {
  const { tick, z, add } = setup(),
    a = add(0);
  tick(270);
  near(z.progress, 0.5);
  a.dead = 1;
  tick(90);
  near(z.progress, 1 / 3);
  add(1);
  tick(91);
  assert.ok(z.progress < 0.003);
  tick(200);
  assert.equal(z.owner, -1);
  tick(340);
  assert.equal(z.owner, 1);
});
test('simultaneous captures score independently, including a draw at 1000', () => {
  const { tick, c, add, score } = setup();
  add(0, at(c.points, 0));
  add(1, at(c.points, 1));
  add(0, at(c.points, 2));
  tick(1080);
  assert.deepEqual(score, [6, 6]);
  score.splice(0, 2, 998, 998);
  assert.equal(tick(180), true);
  assert.deepEqual(score, [1000, 1000]);
});
test('an elimination continues team deathmatch at 15 but cannot score a domination point', () => {
  for (const type of [TEAM, DOMINATION]) {
    const m = createMatch(0, undefined, undefined, undefined, type, undefined, undefined, undefined, {
      random: Math.random,
      now: Date.now,
    });
    const { p, P, B, score } = m.state;
    const target = at(P, 3);
    score[0] = 14;
    Object.assign(target, { inv: 0, ai: 99 });
    B.push({
      a: p,
      x: target.x - 17,
      y: target.y - 35,
      n: 999,
      weapon: 0,
      u: 1400,
      v: 0,
      age: 0,
      l: 1,
    });
    m.step(dt);
    assert.equal(p.kills, 1);
    assert.equal(score[0], type === TEAM ? 15 : 14);
    assert.equal(m.state.mode, 1);
  }
});
test('the player can take A on foot and the match freezes at the control limit', () => {
  const m = match(),
    { p, P, score } = m.state;
  const control = must(m.state.control, 'control');
  for (const bot of P.slice(1)) bot.dead = 700;
  for (let i = 0; i < 1300 && p.x < 1500; i++)
    m.step(dt, { K: { KeyD: true }, jump: p.ground && p.x > 785 && p.x < 820 });
  for (let i = 0; i < 550; i++) m.step(dt);
  assert.ok(inside(p, at(control.points, 0)));
  assert.equal(m.state.captures, 1);
  score[0] = 999;
  for (let i = 0; i < 180; i++) m.step(dt);
  assert.equal(m.state.mode, 3);
  const final = m.state.t;
  m.step(dt, { order: true });
  assert.equal(m.state.t, final);
  assert.deepEqual(score, [1000, 0]);
  const other = match().state;
  assert.equal(at(must(other.control, 'control').points, 0).owner, -1);
  assert.deepEqual(other.score, [0, 0]);
});
test('no control income for ten minutes leads to a draw at time zero', () => {
  const m = match();
  for (const bot of m.state.P.slice(1)) bot.dead = 700;
  for (let i = 0; i < 108001; i++) m.step(dt);
  assert.equal(m.state.mode, 3);
  assert.equal(m.state.t, 0);
  assert.equal(must(settle(initial(), m.state, Date.now()), 'settled draw').draws, 1);
});
test('orders cycle between three points and auto, survive respawn and leave the medic available', () => {
  const m = match(),
    { P } = m.state;
  const control = must(m.state.control, 'control');
  m.step(dt);
  assert.deepEqual(
    P.slice(1).map((a) => must(a.objective, 'objective').id),
    ['A', 'B', 'A', 'C', 'B'],
  );
  for (const [i, z] of control.points.entries()) {
    m.step(dt, { order: true });
    assert.equal(at(P, 1).objective, z);
    assert.equal(control.order, i + 1);
  }
  at(P, 1).dead = 0.02;
  for (let i = 0; i < 60; i++) m.step(dt);
  assert.equal(must(at(P, 1).objective, 'objective').id, 'C');
  m.step(dt, { order: true });
  assert.equal(control.order, 0);
  assert.equal(must(at(P, 1).objective, 'objective').id, 'A');
  assert.equal(must(at(P, 2).objective, 'objective').id, 'B');
});
test('capture rewards, repeatable contract and 4-digit scores survive export without duplicate payment', () => {
  const p = initial(),
    m = match();
  p.gameType = DOMINATION;
  const result = { ...m.state, score: [1000, 963], mode: 3, captures: 5 };
  const r = must(settle(p, result, Date.now()), 'domination settlement');
  const base = must(settle(initial(), { ...result, captures: 0 }, Date.now()), 'base settlement');
  assert.equal(r.xp, base.xp + 5 * 10);
  assert.equal(r.credits, base.credits + 5 * 24);
  assert.equal(settle(p, result, Date.now()), null);
  assert.ok(claim(p, 6));
  assert.equal(claim(p, 6), false);
  assert.equal(contractProgress(p, 6).current, 1);
  assert.deepEqual(restore(jsonClone(p), Date.now()), p);
});
test('legacy profiles, previous match records and invalid mode IDs fall back to team deathmatch', () => {
  const p = initial();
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
  );
  const report = must(settle(p, { ...m.state, mode: 3, score: [15, 13] }, Date.now()), 'legacy settlement');
  delete rawRecord(report).gameType;
  delete rawRecord(report).captures;
  delete rawRecord(p.stats).captures;
  delete rawRecord(p).gameType;
  p.claimed.pop();
  const restored = restore(p, Date.now());
  assert.equal(restored.gameType, TEAM);
  assert.equal(restored.stats.captures, 0);
  assert.equal(at(restored.history, 0).gameType, TEAM);
  assert.equal(at(restored.history, 0).captures, 0);
  assert.deepEqual(at(restored.history, 0).score, [15, 13]);
  assert.equal(at(restored.claimed, 6), 0);
  assert.equal(restore({ ...p, gameType: 'xyz' }, Date.now()).gameType, TEAM);
  assert.equal(
    createMatch(0, undefined, undefined, undefined, 'xyz', undefined, undefined, undefined, {
      random: Math.random,
      now: Date.now,
    }).state.control,
    null,
  );
});

test('two quick Q presses reach B in one frame, ignore key repeat and clear on pause', async () => {
  const { controls } = await import('../src/input/input');
  const w = fakeWindow();
  setGlobal('window', w);
  try {
    const input = controls(
      {} as unknown as ControlSurface,
      () => {},
      () => {},
      () => true,
    );
    const m = match();
    w.onkeydown({ code: 'KeyQ' });
    w.onkeyup({ code: 'KeyQ' });
    w.onkeydown({ code: 'KeyQ' });
    w.onkeydown({ code: 'KeyQ', repeat: true });
    m.step(dt, input.consume());
    assert.equal(must(m.state.control, 'control').order, 2);
    assert.equal(must(at(m.state.P, 1).objective, 'objective').id, 'B');
    assert.equal(input.consume().order, 0);
    w.onkeydown({ code: 'KeyQ' });
    input.clear();
    assert.equal(input.consume().order, 0);
  } finally {
    deleteGlobal('window');
  }
});
test('partners leave the player room while jointly holding a ramp', () => {
  const m = match(),
    { p, P } = m.state;
  const control = must(m.state.control, 'control');
  const z = at(control.points, 0);
  for (const a of P.slice(2)) a.dead = 10;
  for (const a of [p, at(P, 1)]) Object.assign(a, { x: z.x, y: z.y });
  m.step(dt, { order: 1 });
  for (let i = 0; i < 380; i++) m.step(dt);
  assert.ok(inside(at(P, 1), z));
  assert.ok(Math.abs(at(P, 1).x - p.x) > 34);
  assert.equal(p.captures, 1);
  assert.equal(at(P, 1).captures, 1);
});
test('a flanker can claim the far point via the elevated route without a teleport', () => {
  const m = match(),
    { P } = m.state;
  const control = must(m.state.control, 'control');
  for (const a of P.slice(2)) a.dead = 30;
  let crossed = false;
  let last = at(P, 1).x;
  m.step(dt, { order: 3 });
  for (let i = 0; i < 14 * 180; i++) {
    m.step(dt);
    const a = at(P, 1);
    assert.ok(Math.abs(a.x - last) < 3);
    last = a.x;
    if (a.x > 1200 && a.x < 1500 && a.y <= 725) crossed = true;
  }
  assert.equal(at(control.points, 2).owner, 0);
  assert.ok(crossed);
});
