import test from "node:test";
import assert from "node:assert/strict";
import { levels, getLevel } from "../src/data/levels.js";
import { block, bodyHeight, collide } from "../src/game/physics/solids.js";
import { move, hitHeight, lineOfFire } from "../src/game/physics/physics.js";
import { navigate } from "../src/game/ai/routes.js";
import { createMatch } from "../src/game/match/match.js";
import { inside, DOMINATION } from "../src/game/modes/domination.js";
import { floorY } from "../src/data/data.js";
import { initial, restore, settle } from "../src/game/progression/career.js";

const dt = 1 / 180;
const play = (map, h = 0) =>
  createMatch(h, undefined, undefined, undefined, DOMINATION, map);
function quiet(map, h = 0) {
  const game = play(map, h);
  for (const a of game.state.P.slice(1)) a.dead = 500;
  return game;
}
function tick(game, n, K = {}, jump = false) {
  for (let i = 0; i < n; i++) game.step(dt, { K, jump: jump && i === 0 });
}
function outside(a) {
  const head = a.y - bodyHeight(a);
  assert.ok(
    a.x >= 21 &&
      a.x <= (a.level.width ?? 2600) - 21 &&
      head >= 34 - 1e-5 &&
      a.y <= 989,
  );
  for (const f of a.level.floors) {
    if (a.x < f[0] || a.x > f[2]) continue;
    const floor = floorY(f, a.x);
    assert.ok(
      a.y <= floor + 1e-5 || head >= floor + f[4] - 1e-5,
      [a.i, a.x, a.y, head, f].join(" "),
    );
  }
}
test("map selection is isolated, validates saves, and follows a completed match", () => {
  const a = play("dock"),
    b = play("mill"),
    profile = initial();
  assert.notEqual(a.state.control.points[1].y, b.state.control.points[1].y);
  assert.equal(getLevel("unknown").id, "dock");
  assert.equal(restore({ ...profile, levelId: 3 }).levelId, "dock");
  profile.levelId = "mill";
  const result = settle(profile, { ...b.state, mode: 3, score: [180, 87] });
  assert.equal(result.levelId, "mill");
  assert.deepEqual(restore(JSON.parse(JSON.stringify(profile))), profile);
  assert.equal(block(247, 725, 247, 765, a.state.level), true);
  assert.equal(block(247, 725, 247, 765, b.state.level), false);
});
test("no upward passage at the former one-way decks, including flight, flips and dash", () => {
  for (let h = 0; h < 4; h++) {
    const m = quiet("dock", h),
      p = m.state.p;
    Object.assign(p, { x: 310, y: 747 });
    for (let i = 0; i < 320; i++) {
      m.step(dt, {
        K: { KeyW: true },
        my: 0,
        mx: 566,
        jump: i === 0 || i === 11,
      });
      outside(p);
      assert.ok(p.y - bodyHeight(p) >= 647 - 1e-6);
    }
  }
});
test("S and C lower the body, aim, and damage volume on a deck without dropping", () => {
  for (let h = 0; h < 4; h++)
    for (const key of ["KeyS", "KeyC"]) {
      const m = quiet("dock", h),
        p = m.state.p;
      Object.assign(p, { x: 320, y: 579 });
      const old = [hitHeight(p), lineOfFire(p)];
      tick(m, 260, { [key]: true });
      assert.equal(p.y, 579);
      assert.ok(
        p.ground && old[0] - hitHeight(p) > 20 && old[1] - lineOfFire(p) > 18,
      );
      assert.ok(bodyHeight(p) < 45);
      tick(m, 65);
      assert.equal(p.y, 579);
      assert.ok(bodyHeight(p) > 65.5);
    }
});
test("solid cargo resists a high-speed dash from both sides and stops gunfire", () => {
  const level = getLevel("dock");
  for (const d of [1, -1]) {
    const x = d > 0 ? 1239 : 1361;
    const a = { level, x, y: 696, ground: true, v: 0, u: d * 1070, dash: 0.13 };
    collide(a, dt);
    assert.equal(a.x, x + d);
    assert.equal(a.dash, 0);
    assert.equal(a.u, 0);
    assert.equal(block(x, 654, x + d * 140, 654, level), true);
    assert.equal(block(x, 635, x + d * 140, 635, level), false);
  }
});
for (const level of levels) {
  test(
    level.id +
      " / open wells go down and both vent entrances require a low stance",
    () => {
      for (const k of [-1, 1]) {
        const f = level.floors.find(
          (f) =>
            f[5] === "vent" &&
            (k > 0
              ? f[0] < (level.width ?? 2600) / 2
              : f[0] > (level.width ?? 2600) / 2),
        );
        const game = quiet(level.id);
        const { p } = game.state;
        const edge = k > 0 ? f[0] : f[2];
        Object.assign(p, { x: edge - 62 * k, y: 989 });
        const K = k > 0 ? { KeyD: true } : { KeyA: true };
        tick(game, 80, K);
        assert.equal(p.x, edge - 14 * k);
        tick(game, 95, { ...K, KeyS: true });
        assert.ok(p.x > f[0] && p.x < f[2]);
        tick(game, 45, {}, true);
        assert.equal(p.y, 989);
        assert.ok(bodyHeight(p) < 45);
        tick(game, 210, K);
        assert.ok(k * (p.x - edge) > f[2] - f[0] + 14 && bodyHeight(p) > 65);
        const shaft = level.shafts[k > 0 ? 0 : 1];
        Object.assign(p, {
          x: (shaft[0] + shaft[1]) / 2,
          y: 830,
          ground: false,
          u: 0,
          v: 0,
        });
        tick(game, 120);
        assert.equal(p.y, 989);
      }
    },
  );
  test(
    level.id + " / every slab has a top, a bottom and solid end caps",
    () => {
      for (const f of level.floors) {
        const x = (f[0] + f[2]) / 2,
          y = floorY(f, x),
          bottom = y + f[4];
        assert.ok(block(x, y - 9, x, y + 2, level));
        assert.ok(block(x, bottom + 9, x, bottom - 2, level));
        assert.ok(block(f[0] - 3, f[1] + 13, f[0] + 3, f[1] + 13, level));
        assert.ok(block(f[2] + 3, f[3] + 13, f[2] - 3, f[3] + 13, level));
      }
    },
  );
  test(
    level.id +
      " / spawns, objective margins and all bot paths use actual collision",
    () => {
      for (let index = 1; index <= 5; index++)
        for (let dest = 0; dest < level.sites.length; dest++) {
          const { P, control } = play(level.id).state,
            a = P[index],
            z = control.points[dest];
          for (const fighter of P) outside(fighter);
          for (const side of [-1, 1]) {
            const x = z.x + z.radius * side,
              y = z.y + z.radius * side * z.slope;
            assert.ok(
              level.floors.some(
                (f) =>
                  f[0] <= x && f[2] >= x && Math.abs(floorY(f, x) - y) < 1e-6,
              ),
            );
          }
          for (
            let i = 0;
            i < Math.ceil((12 * (level.width ?? 2600)) / 2600) * 180 &&
            !inside(a, z);
            i++
          ) {
            const cmd = navigate(a, z, {});
            const oldX = a.x,
              oldY = a.y;
            move(a, dt, { ...cmd, pl: false, fx: () => {}, snd: () => {} });
            outside(a);
            assert.ok(Math.abs(a.x - oldX) < 3 && Math.abs(a.y - oldY) < 5);
          }
          assert.ok(inside(a, z), a.name + " to " + z.id);
        }
    },
  );
}

test("an upward impulse while running uphill cannot put the boots inside a ramp", () => {
  for (const level of levels)
    for (const f of level.floors) {
      if (f[1] === f[3]) continue;
      const x = (f[0] + f[2]) / 2;
      const a = {
        level,
        x,
        y: floorY(f, x),
        ground: true,
        u: 265 * Math.sign(f[1] - f[3]),
        v: -11.5,
      };
      collide(a, dt);
      assert.ok(a.y <= floorY(f, a.x) + 1e-6);
    }
});
test("the player can capture B from spawn by taking the duct in the dock or the upper gallery in the mill", () => {
  for (const level of levels.filter(
    (l) => l.id === "dock" || l.id === "mill",
  )) {
    const dock = level.id === "dock",
      m = quiet(level.id);
    const { p, control } = m.state;
    let jumped = false,
      crossed = false;
    for (let i = 0; i < 1500; i++) {
      const jump = !dock && (i === 0 || (!jumped && p.x > 815));
      if (jump && i > 0) jumped = true;
      m.step(dt, {
        jump,
        K: { KeyD: p.x < 1279, KeyC: dock && p.x > 829 && p.x < 1020 },
      });
      outside(p);
      if (
        p.x > 930 &&
        p.x < 980 &&
        (dock ? p.y === 989 && bodyHeight(p) < 50 : p.y === 462)
      )
        crossed = true;
    }
    assert.ok(crossed);
    assert.ok(inside(p, control.points[1]));
    assert.equal(control.points[1].owner, 0);
  }
});
