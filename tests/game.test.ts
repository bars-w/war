import { test } from 'vitest';
import assert from 'node:assert/strict';
import { createMatch } from '../src/features/battle/match/match';
import { floorY, floors } from '../src/data/data';
import { block, hitHeight, lineOfFire } from '../src/features/battle/physics/physics';
import { follow } from '../src/features/battle/physics/camera';
import type { Match, MatchCommand, View } from '../src/features/battle/match/model';
import { at, must } from './helpers/runtime';
function advance(m: Match, n: number, cmd: MatchCommand = {}): void {
  for (let i = 0; i < n; i++) m.step(1 / 180, cmd);
}
test('slopes and cover', () => {
  assert.equal(floorY(at(floors, 4), 1250), 718);
  assert.ok(block(1250, 710, 1250, 720));
  assert.ok(!block(1250, 710, 1250, 717));
});
test('classes', () => {
  for (let h = 0; h < 4; h++) {
    const m = createMatch(h, undefined, undefined, undefined, undefined, undefined, undefined, undefined, {
      random: Math.random,
      now: Date.now,
    });
    m.step(1 / 180, { jump: true });
    advance(m, 45);
    m.step(1 / 180, { jump: true, K: { Space: true, KeyD: true } });
    const p = m.state.p;
    assert.ok(p.y < 747);
    if (h === 1) assert.equal(p.second, false);
    else if (h === 2) assert.ok(p.dash > 0);
    else assert.ok(p.jet && p.e < 100);
  }
});
test('fire, swap, reload, cooldown', () => {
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
    p = m.state.p;
  advance(m, 1, { fire: true, shield: true });
  assert.equal(p.ammo[0], 34);
  assert.equal(m.state.B.filter((b) => b.a === p).length, 2);
  assert.ok(p.rocket > 0);
  advance(m, 1, { swap: 3 });
  assert.equal(p.gun, 9);
  advance(m, 53);
  advance(m, 1, { fire: true });
  assert.ok(p.slash > 0);
  advance(m, 1, { swap: 2 });
  assert.equal(p.gun, 4);
  advance(m, 55);
  advance(m, 1, { fire: true });
  assert.equal(p.ammo[4], 9);
  advance(m, 1, { K: { KeyR: true } });
  advance(m, 266);
  assert.equal(p.ammo[4], 10);
});
test('match isolation, finite coordinates, end and restart', () => {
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
    fresh = createMatch(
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
  for (let i = 0; i < 43210; i++) {
    m.step(1 / 180);
    if (i % 180 === 0) for (const a of m.state.P) assert.ok(Number.isFinite(a.x + a.y) && a.y <= 990);
  }
  assert.equal(m.state.mode, 3);
  assert.ok(m.state.t === 0);
  assert.deepEqual(fresh.state.score, [0, 0]);
  assert.equal(fresh.state.t, 240);
});
test('a kneeling shooter has a lower weapon and hit volume', () => {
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
    p = m.state.p;
  const head = hitHeight(p),
    bore = lineOfFire(p);
  advance(m, 55, { K: { KeyC: true } });
  assert.ok(head - hitHeight(p) > 10 && bore - lineOfFire(p) > 10);
  advance(m, 1, {
    K: { KeyC: true },
    mx: 900,
    my: (p.y - lineOfFire(p) - m.state.Y) * m.state.zoom,
    fire: true,
  });
  const tracer = must(
    m.state.B.find((b) => b.a === p),
    'tracer',
  );
  assert.ok(Math.abs(tracer.y - p.y + lineOfFire(p)) < 1);
  advance(m, 60);
  assert.ok(hitHeight(p) > head - 0.2);
});
test('Zoom respects both edges and keeps the player on screen', () => {
  const view: View = { X: 0, Y: 0, zoom: 1.57 };
  for (const [x, y] of [
    [22, 72],
    [4658, 989],
    [1200, 600],
  ] as const) {
    for (let i = 0; i < 200; i++) follow(view, { x, y }, 1 / 180, 3000, -300, 4);
    assert.ok(view.zoom <= 2.65 && view.zoom > 2.64);
    assert.ok(view.X >= 0 && view.X + 1280 / view.zoom <= 4680.01);
    assert.ok(view.Y >= 0 && view.Y + 720 / view.zoom <= 1080.01);
    assert.ok((x - view.X) * view.zoom < 1280 && x - view.X > 0);
  }
});
test('explosion particles and ejected cases expire', () => {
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
  advance(m, 1, { shield: true, fire: true });
  assert.ok(m.state.events.some((e) => e.type === 'case'));
  advance(m, 100);
  assert.ok(m.state.events.every((e) => e.age <= 1.15));
  advance(m, 400);
  assert.ok(m.state.events.every((e) => e.age <= 1.15));
});
