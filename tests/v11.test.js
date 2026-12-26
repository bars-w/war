import test from "node:test";
import assert from "node:assert/strict";
import { createMatch } from "../src/game/match/match.js";
import { getLevel, levels } from "../src/data/levels.js";
import { freshProfile, spec, restore } from "../src/game/progression/career.js";
import { move } from "../src/game/physics/physics.js";
import { floorY } from "../src/data/data.js";
import { bodyHeight } from "../src/game/physics/solids.js";
import { DOMINATION } from "../src/game/modes/domination.js";

const state = (map, h = 0) =>
  createMatch(h, undefined, undefined, undefined, DOMINATION, map).state;
const dt = 1 / 180;
function jump(p, dir) {
  let peak = p.y;
  for (let i = 0; i < 380; i++) {
    move(p, dt, {
      pl: true,
      dir,
      press: i === 0,
      j: false,
      down: false,
      K: {},
      fx() {},
      snd() {},
    });
    peak = Math.min(peak, p.y);
    for (const f of p.level.floors) {
      if (p.x < f[0] || p.x > f[2]) continue;
      const top = floorY(f, p.x);
      assert.ok(
        p.y <= top + 0.001 || p.y - bodyHeight(p) >= top + f[4] - 0.001,
      );
    }
    if (p.ground) return peak;
  }
  assert.fail("No landing");
}
test("Nine persistent levels with distinct objective layouts", () => {
  assert.equal(new Set(levels.map((l) => l.id)).size, 9);
  const peak = state("polar").control.points,
    port = state("city").control.points;
  assert.deepEqual(
    peak.map((z) => z.id),
    ["A", "B", "C", "D", "E"],
  );
  assert.deepEqual(
    port.map((z) => z.id),
    ["A", "B", "C"],
  );
  assert.ok(peak[2].y < peak[0].y && peak[0].y < peak[1].y);
  assert.ok(port[1].y < port[0].y && port[0].y === port[2].y);
  for (const l of levels)
    assert.equal(restore({ ...freshProfile(), levelId: l.id }).levelId, l.id);
});
for (const id of ["polar", "city"]) {
  const level = getLevel(id);
  test(id + " launch pad surfaces and ordinary takeoff", () => {
    assert.equal(level.pads.length, 4);
    for (const [x, y] of level.pads) {
      assert.ok(
        level.floors.some(
          (f) => x - 38 >= f[0] && x + 38 <= f[2] && floorY(f, x) === y,
        ),
      );
    }
    const [x, y] = level.pads[0],
      p = state(id).p;
    Object.assign(p, { x: x - 40, y, ground: true });
    assert.ok(y - jump(p, 0) < 210);
  });
  for (let h = 0; h < 4; h++)
    test(
      id + " jump routes for fighter " + h + " at rest and in motion",
      () => {
        const base = state(id, h).p;
        for (const [x, y] of level.pads) {
          const dir = x < 1300 ? 1 : -1;
          for (const off of [-38, 0, 38])
            for (const u of [0, dir * 350]) {
              const p = { ...base, x: x + off, y, ground: true, u };
              const peak = jump(p, dir);
              assert.ok(peak < y - 350);
              const local = Math.min(p.x, 2600 - p.x);
              if (id === "city" && Math.min(x, 2600 - x) > 700)
                assert.equal(p.y, 528);
              else if (id === "city") assert.ok(p.y <= 500 && local >= 371);
              else if (y === 812) assert.equal(p.y, 516);
              else assert.ok(p.y <= 815 && local > 790);
              assert.equal(p.liftTime, 0);
            }
        }
      },
    );
}
test("Combat helmets default to on, preserve progress, and never change stats", () => {
  const p = freshProfile();
  assert.ok(p.kit.basic);
  const before = spec(p);
  p.kit.basic = false;
  assert.deepEqual(spec(p), before);
  assert.equal(restore(p).kit.basic, false);
  const s = createMatch(
    0,
    undefined,
    p.kit,
    spec(p),
    DOMINATION,
    "polar",
  ).state;
  assert.equal(s.p.basic, false);
  assert.ok(s.P.slice(1).every((bot) => bot.basic));
});
