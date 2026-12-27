// End-to-end headless simulations at the same time step as src/app/main.js.
import assert from "node:assert/strict";
import { createMatch } from "../src/game/match/match.js";
import { levels } from "../src/data/levels.js";
import { rules } from "../src/game/modes/domination.js";
import {
  freshProfile,
  spec,
  settle,
  restore,
} from "../src/game/progression/career.js";
import { enableMeta } from "../src/game/progression/meta.js";
import { permitsSlot } from "../src/game/equipment/access.js";
import { rack } from "../src/game/equipment/arsenal.js";
const runs = [];
for (const [mode, rule] of Object.entries(rules))
  for (const { id } of levels) {
    const p = enableMeta(freshProfile());
    const game = createMatch(0, undefined, p.kit, spec(p), mode, id);
    for (let n = 0; n < rule.seconds * 180 + 30; n++) {
      game.step(1 / 180, {});
      if (n % 600 === 0 && game.state.mode === 3) break;
    }
    const s = game.state,
      rep = settle(p, s);
    assert.equal(s.mode, 3, mode + " " + id);
    assert.equal(s.gameType, mode);
    assert.equal(s.level.id, id);
    assert.ok(s.score.every(Number.isFinite));
    assert.ok(
      s.P.every((a) => [a.x, a.y, a.hp, a.armor].every(Number.isFinite)),
    );
    for (const a of s.P.filter((a) => !a.robot)) {
      assert.equal(a.weaponRole, a.role);
      assert.ok(rack(a).every((f, i) => permitsSlot(a.role, f, i + 1)));
      assert.ok(rack(a).includes(a.gun));
    }
    assert.ok(rep && Number.isFinite(rep.xp));
    assert.equal(restore(p).history[0].id, rep.id);
    runs.push([
      mode,
      id,
      Math.round(rule.seconds - s.t),
      s.score.join(" / "),
      rep.xp,
    ]);
    console.log(runs.at(-1).join("\t"));
  }
assert.equal(runs.length, levels.length * Object.keys(rules).length);
