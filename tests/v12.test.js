import test from "node:test";
import assert from "node:assert/strict";
import { createMatch } from "../src/game/match/match.js";
import { levels, getLevel } from "../src/data/levels.js";
import { navigate } from "../src/game/ai/routes.js";
import { freshProfile, settle, restore } from "../src/game/progression/career.js";
import { keyFor, saveTrial, readTrials, timeLabel } from "../src/game/modes/trial.js";
import { waypoint } from "../src/game/ai/tactics.js";
import { inside } from "../src/game/modes/domination.js";

const dt = 1 / 180;
function run(id, h = 0, best) {
  return createMatch(h, undefined, undefined, undefined, "survival", id, [], {
    best,
  });
}
function complete(m) {
  const { p, control, trial } = m.state;
  for (let k = 0; k < 5000 && !trial.finished; k++) {
    const z = control.points[trial.splits.length];
    assert.equal(waypoint(m.state).target, z);
    const cmd = navigate(p, z, {});
    m.step(dt, {
      K: { KeyD: cmd.dir === 1, KeyA: cmd.dir === -1, KeyS: cmd.down },
      jump: cmd.press,
    });
  }
  assert.ok(trial.finished);
  assert.equal(m.state.mode, 3);
  assert.ok(control.points.every((z) => z.owner === 0));
  assert.ok(inside(p, control.points.at(-1)));
  assert.equal(trial.splits.length, control.points.length);
  assert.ok(trial.splits.every((v, i) => v > (trial.splits[i - 1] ?? 0)));
}
for (const map of levels)
  for (let h = 0; h < 4; h++)
    test(
      map.id +
        " / fighter " +
        h +
        " can run the entire route using actual controls",
      () => {
        const m = run(map.id, h);
        const { trial, control, P } = m.state;
        assert.equal(P.length, 1);
        assert.equal(m.state.round, null);
        assert.equal(control.order, 1);
        for (let i = 0; i < 60; i++)
          m.step(dt, {
            K: { KeyF: true, KeyG: true, KeyS: true },
            fire: true,
            shield: true,
            order: 1,
          });
        assert.equal(trial.elapsed, 0);
        assert.equal(m.state.mode, 1);
        assert.equal(m.state.devices.length, 0);
        assert.equal(m.state.shots, 0);
        complete(m);
        const profile = freshProfile();
        const original = structuredClone(profile);
        assert.equal(settle(profile, m.state), null);
        assert.deepEqual(profile, original);
        assert.ok(saveTrial(profile, m.state));
        assert.equal(saveTrial(profile, m.state), false);
        assert.deepEqual(
          restore(JSON.parse(JSON.stringify(profile))).trials[keyFor(map, h)],
          trial.splits,
        );
        const time = trial.elapsed;
        m.step(dt, { jump: true });
        assert.equal(trial.elapsed, time);
      },
    );
test("Course order, passing the wrong beacon and quitting early", () => {
  const m = run("garden");
  const { trial, control, p } = m.state;
  const spot = control.points.at(-1);
  Object.assign(p, { x: spot.x, y: spot.y });
  m.step(dt, { jump: true });
  assert.equal(trial.started, true);
  assert.equal(control.order, 1);
  assert.equal(trial.splits.length, 0);
  assert.equal(saveTrial(freshProfile(), m.state), false);
});
test("Best times are isolated per arena and fighter, with a split comparison", () => {
  const p = freshProfile();
  const m = run("garden");
  complete(m);
  const time = m.state.trial.splits;
  p.trials["garden-0"] = time.map((n) => n + 1536);
  p.trials["garden-3"] = time.map((n) => n + 566);
  const faster = run("garden", 0, p.trials["garden-0"]);
  complete(faster);
  assert.equal(faster.state.trial.delta, -1536);
  assert.equal(saveTrial(p, faster.state), true);
  assert.deepEqual(
    p.trials["garden-3"],
    time.map((n) => n + 566),
  );
  assert.equal(saveTrial(p, m.state), false);
  assert.equal(timeLabel(65539), "01:05.53");
  assert.equal(timeLabel(null), "—");
});
test("Import rejects unrecognized, partial and corrupted route records", () => {
  const data = {
    "garden-0": [2, 5, 8],
    "garden-1": [8, 7, 9],
    "garden-2": [-1, 5, 6],
    "garden-3": [12, 50, Infinity],
    "garden-4": [1, 2, 3],
    "orbit-1": [1, 2, 3],
    "dock-0": [1, 2, "3"],
    "xx-1": [12, 34, 56],
  };
  assert.deepEqual(readTrials(data), { "garden-0": [2, 5, 8] });
  assert.deepEqual(
    restore({ ...freshProfile(), trials: undefined }).trials,
    {},
  );
});
test("Ordinary jump on the lunar relay crosses the shaft in one arc without jet or dash", () => {
  for (let h = 0; h < 4; h++) {
    const m = run("orbit", h),
      a = m.state.p;
    Object.assign(a, { x: 510, y: 815, ground: true, u: 330 });
    let apex = a.y;
    for (let i = 0; i < 400; i++) {
      m.step(dt, { jump: !i, K: { KeyD: true } });
      apex = Math.min(apex, a.y);
      if (a.ground) break;
    }
    assert.ok(apex < 548);
    assert.ok(a.x > 813 && a.ground && a.y <= 812);
    assert.equal(a.e, 100);
  }
  assert.equal(getLevel("polar").gravity, undefined);
});
test("Garden launchers reach both canopies with all four loadouts", () => {
  for (let h = 0; h < 4; h++)
    for (const [x, y] of getLevel("garden").pads) {
      const m = run("garden", h),
        p = m.state.p;
      Object.assign(p, { x, y });
      for (let i = 0; i < 340; i++) {
        m.step(dt, { jump: !i, K: { KeyD: x < 1300, KeyA: x > 1300 } });
        if (p.ground) break;
      }
      assert.ok(p.ground && p.y <= 505, [p.x, p.y, h].join(" "));
    }
});
