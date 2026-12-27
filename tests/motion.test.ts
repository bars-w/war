import { test } from 'vitest';
import assert from 'node:assert/strict';
import { strideRate, landing, reloadPose, stepPose } from '../src/features/roster/motion';
import { createMatch } from '../src/features/battle/match/match';
import { hitHeight, lineOfFire } from '../src/features/battle/physics/physics';
import { guns } from '../src/data/data';
import { at, deleteGlobal, setGlobal } from './helpers/runtime';
test('foot stays planted during support, including reverse and crouched movement', () => {
  for (const direction of [1, -1])
    for (const crouch of [0, 0.5, 1])
      for (const side of [-1, 1]) {
        let start = 0;
        for (let i = 0; i < 18; i++) {
          const phase = (side === 1 ? Math.PI : 0) + strideRate * (1 + 1.85 * crouch) * i;
          const pose = stepPose(phase, side, direction, crouch);
          const x = pose.x + direction * i;
          if (i === 0) start = x;
          assert.ok(Math.abs(start - x) < 0.00001);
          assert.equal(pose.lift, 0);
        }
      }
});
test('stance, swing and foot lift are continuous across step boundaries', () => {
  for (const u of [0, 0.265, 0.5, 0.75, 1]) {
    const pose = stepPose(2 * Math.PI * u, -1, 1, 0);
    const next = stepPose(2 * Math.PI * u + 1e-6, -1, 1, 0);
    assert.ok(pose.lift >= 0);
    assert.ok(Math.abs(next.lift - pose.lift) < 1e-4);
    assert.ok(Math.abs(next.x - pose.x) < 1e-4);
  }
});
test('landing compresses after contact, scaled by the impact, and recovers', () => {
  assert.equal(landing({ land: 0.24 }), 0);
  assert.equal(landing({ land: 0 }), 0);
  const max = landing({ land: 0.1752, impact: 1 });
  assert.ok(max > 0.999);
  assert.equal(landing({ land: 0.1752, impact: 0.52 }), max * 0.52);
  const game = createMatch(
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
  const p = game.state.p;
  const rest = hitHeight(p);
  game.step(1 / 180, { jump: true });
  let tick = 0;
  while (!p.ground && tick++ < 300) game.step(1 / 180);
  assert.ok(p.ground && p.land > 0);
  for (let i = 0; i < 12; i++) game.step(1 / 180);
  assert.ok(hitHeight(p) < rest - 6);
  for (let i = 0; i < 36; i++) game.step(1 / 180);
  assert.ok(Math.abs(hitHeight(p) - rest) < 1e-4);
});
test('reload hand holds the magazine until seated, then works the bolt', () => {
  for (let i = 0; i <= 100; i++) {
    const r = reloadPose(i * 0.01);
    for (const f of Object.values(r)) assert.ok(Number.isFinite(f) && f >= 0 && f <= 1);
    if (r.pull > 0) assert.equal(r.grasp, 1);
    if (r.bolt > 0) assert.equal(r.pull, 0);
  }
  assert.deepEqual(reloadPose(0), reloadPose(1));
  assert.ok(reloadPose(0.85).bolt > 0.98);
});
test('moving and crouching use the same weapon origin for all four loadouts', () => {
  for (let h = 0; h < 4; h++) {
    const m = createMatch(
      h,
      undefined,
      { main: [0, 1, 5, 3][h] },
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      { random: Math.random, now: Date.now },
    );
    const p = m.state.p;
    for (let i = 0; i < 40; i++) m.step(1 / 180, { K: { KeyC: true, KeyD: true } });
    const cmd = { K: { KeyC: true, KeyD: true }, mx: 840, my: 212, fire: true };
    m.step(1 / 180, cmd);
    const shots = m.state.B.filter((b) => b.a === p);
    assert.equal(shots.length, 1);
    for (const b of shots) {
      assert.equal(b.weapon, [0, 1, 5, 3][h]);
      assert.ok(Math.abs(b.y - b.v / 180 - p.y + lineOfFire(p)) < 1e-4);
      assert.ok(Math.abs(Math.hypot(b.u, b.v) - 3 * at(guns, p.main)[4]) < 1e-4);
    }
  }
});
import { quality } from '../src/render/engine/quality';
test('adaptive resolution ignores short dips, can be locked and never changes the HUD', () => {
  const control = { value: 'auto', onchange: () => {}, blur() {} },
    sizes: [number, number, boolean | undefined][] = [];
  setGlobal('document', { getElementById: () => control });
  const update = quality(
    {
      setSize: (width: number, height: number, updateStyle?: boolean) =>
        sizes.push([width, height, updateStyle]),
    },
    false,
    1920,
  );
  deleteGlobal('document');
  for (let i = 0; i < 30; i++) update(false, i / 30);
  assert.equal(sizes.length, 0);
  for (let i = 30; i < 100; i++) update(false, i / 30);
  assert.deepEqual(sizes.at(-1), [1664, 936, false]);
  control.value = 'high';
  control.onchange();
  update(false, 5);
  assert.deepEqual(sizes.at(-1), [1920, 1080, false]);
  control.value = 'eco';
  control.onchange();
  update(false, 6);
  assert.deepEqual(sizes.at(-1), [960, 540, false]);
});
