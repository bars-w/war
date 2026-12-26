import test from "node:test";
import assert from "node:assert/strict";
import { getLevel, centerSpawn } from "../src/data/levels.js";
import { createMatch } from "../src/game/match/match.js";
import { mapX, spawnMarkers, pickSpawn } from "../src/game/ai/tactics.js";
import { createObjective } from "../src/game/modes/objectives.js";
import { follow } from "../src/game/physics/camera.js";
import { navigate } from "../src/game/ai/routes.js";
import { move } from "../src/game/physics/physics.js";
import { block } from "../src/game/physics/solids.js";
import { restore, freshProfile } from "../src/game/progression/career.js";
const tide = getLevel("tide");
const dt = 1 / 180;
function course(h = 0) {
  return createMatch(
    h,
    undefined,
    undefined,
    undefined,
    "domination",
    "tide",
    [],
    {},
  );
}
test("Both remote bays and the third squad use the hull dimensions", () => {
  assert.equal(tide.width, 4680);
  const m = createMatch(0, undefined, undefined, undefined, "team3", "tide");
  assert.deepEqual(centerSpawn(tide), [2340, 989]);
  assert.ok(m.state.P.filter((a) => a.r === 1).every((a) => a.x > 4000));
  assert.ok(
    m.state.P.filter((a) => a.r === 2).every(
      (a) => Math.abs(a.x - 2340) === 25,
    ),
  );
  assert.deepEqual(
    createObjective("crystal3", tide).bases.map((b) => b.x),
    [250, 4430, 2340],
  );
  for (const x of [7, tide.width - 7])
    assert.ok(block(x - 8, 426, x + 8, 426, tide));
  assert.equal(block(2570, 613, 2610, 613, tide), false);
});
test("The far gate is visible at every zoom, including the end of the run", () => {
  const a = course().state.p;
  for (const zoom of [1, 1.83, 2.65]) {
    a.x = tide.width - 22;
    const view = { X: 0, Y: 410, zoom };
    for (let i = 0; i < 1000; i++) follow(view, a, dt, 1190, 280, zoom);
    assert.ok(Math.abs(view.X + 1280 / zoom - tide.width) < 0.001);
  }
});
test("Briefing and spawn selection stay inside the same map bounds", () => {
  assert.equal(mapX(2340, tide), 640);
  assert.equal(mapX(4680, tide), 1108);
  assert.equal(mapX(2600, getLevel("orbit")), 1108);
  for (const m of spawnMarkers(tide))
    assert.equal(pickSpawn(tide, m.x, m.y), m.i);
});
test("Save preserves both the new arena and old personal bests", () => {
  const p = freshProfile();
  p.levelId = "tide";
  p.trials = {
    "garden-1": [111, 901, 1380],
    "tide-3": [1355, 2743, 4356, 7101, 9121],
  };
  const copy = restore(JSON.parse(JSON.stringify(p)));
  assert.equal(copy.levelId, "tide");
  assert.deepEqual(copy.trials, p.trials);
});
for (let h = 0; h < 4; h++)
  test(
    "Both flights to the upper observatory without a jetpack, fighter " + h,
    () => {
      const game = course(h),
        p = game.state.p;
      let landing = false,
        gallery = false;
      for (let i = 0; i < 1700; i++) {
        const jump =
          p.ground &&
          ((p.x > 611 && p.x < 665 && p.y > 775) ||
            (p.x > 1638 && p.x < 1696 && p.y === 493));
        game.step(dt, { K: { KeyD: true }, jump });
        if (p.ground && p.y === 649) landing = true;
        if (p.ground && p.y === 318 && p.x > 2300) {
          gallery = true;
          break;
        }
      }
      assert.ok(landing && gallery);
      assert.equal(p.jet, false);
    },
  );
for (const r of [0, 1])
  test("Service tunnel with a heavy crate to base " + r, () => {
    const p = course(0).state.p;
    p.x = 2340;
    p.y = 989;
    p.cargo = { value: 10 };
    const target = createObjective("crystal", tide).bases[r];
    for (let i = 0; i < 24 * 180; i++) {
      const cmd = navigate(p, target, {});
      move(p, dt, { ...cmd, pl: false, fx: () => {}, snd: () => {} });
      if (Math.abs(p.x - target.x) < 40 && p.ground && p.y === 820) break;
    }
    assert.equal(p.y, 820);
    assert.ok(Math.abs(p.x - target.x) < 40);
  });
