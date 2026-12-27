import test from "node:test";
import assert from "node:assert/strict";
import {
  freshProfile,
  restore,
  settle,
  buy,
} from "../src/game/progression/career.js";
import { byId } from "../src/game/equipment/arsenal.js";
import { variantIds } from "../src/game/equipment/variants.js";
import {
  enableMeta,
  allVariants,
  starters,
  crateCount,
  openCrate,
  setFocus,
  craft,
  equipVariant,
  contractClaim,
  claimTier,
  rotate,
  heroRank,
  CRATE_SECONDS,
  TIER_XP,
} from "../src/game/progression/meta.js";
import { createMatch } from "../src/game/match/match.js";

const profile = () => enableMeta(freshProfile());
test("36 curated weapons; fixed starters; same nominal DPS for chemical and energy, fire +5%", () => {
  const p = profile();
  assert.equal(allVariants.length, 36);
  assert.deepEqual(p.kit.models, starters);
  assert.deepEqual(p.meta.owned, starters);
  for (const row of variantIds.filter((r) => r.length === 4)) {
    const [base, ch, en, fire] = row.map((id) => byId.get(id));
    const dps = (g) => g.Damage / g.FireRate;
    assert.ok(Math.abs(dps(ch) / dps(base) - 1) < 1e-10);
    assert.ok(Math.abs(dps(en) / dps(base) - 1) < 1e-10);
    assert.ok(Math.abs(dps(fire) / dps(base) - 1.05) < 1e-10);
    assert.ok(ch.FireRate < base.FireRate && ch.Damage < base.Damage);
    assert.ok(en.FireRate > base.FireRate && en.Damage > base.Damage);
  }
  assert.equal(equipVariant(p, variantIds[0][3], 1), false);
});
test("focus, duplicates, guaranteed fire, no crafting fire; component debit", () => {
  const p = profile(),
    m = p.meta;
  assert.equal(openCrate(p), null);
  m.seconds = 12 * CRATE_SECONDS;
  const drops = Array.from({ length: 12 }, () => openCrate(p, () => 0));
  assert.equal(drops[0].id, variantIds[0][1]);
  assert.equal(drops[1].id, variantIds[0][2]);
  assert.equal(drops[2].duplicate, true);
  assert.equal(drops[11].id, variantIds[0][3]);
  assert.equal(m.components, 9 * 40);
  assert.equal(crateCount(p), 0);
  assert.equal(craft(p, variantIds[1][3]), false);
  assert.equal(craft(p, variantIds[1][1]), true);
  assert.equal(m.components, 200);
  assert.equal(equipVariant(p, variantIds[1][1], 1), true);
  assert.equal(setFocus(p, 9), true);
  m.seconds = 5 * CRATE_SECONDS;
  assert.equal(
    new Set(Array.from({ length: 5 }, () => openCrate(p, () => 0).id)).size,
    5,
  );
});
test("profile round trip validates unowned models and maintains active item and claim ledger", () => {
  const p = profile();
  p.meta.components = 160;
  craft(p, variantIds[0][1]);
  equipVariant(p, variantIds[0][1], 1);
  p.meta.latestMatch = 12345;
  p.meta.heroXP[0] = 1000;
  let q = restore(JSON.parse(JSON.stringify(p)));
  assert.equal(q.kit.models[0], variantIds[0][1]);
  assert.equal(q.meta.latestMatch, 12345);
  assert.equal(heroRank(q).level, heroRank(p).level);
  p.kit.models[0] = variantIds[0][3];
  q = restore(JSON.parse(JSON.stringify(p)));
  assert.equal(q.kit.models[0], starters[0]);
});
test("only eligible match pays once and progresses hero, mastery, contracts and season", () => {
  const p = profile();
  const match = createMatch(0, () => {}, p.kit, undefined, "team", "ridge");
  const state = match.state;
  Object.assign(state, {
    id: 20,
    mode: 3,
    activeSeconds: 180,
    damage: 1200,
    kills: 2,
    heads: 0,
    shots: 30,
    hits: 12,
    builds: 0,
    deaths: 1,
    weaponUse: { [starters[0]]: 30 },
  });
  const before = p.credits;
  const r = settle(p, state);
  assert.ok(r.meta.eligible);
  assert.equal(p.credits, before + r.credits);
  assert.equal(p.meta.seconds, 180);
  assert.ok(p.meta.heroXP[0] > 0);
  assert.ok(p.meta.mastery[starters[0]] > 0);
  assert.equal(p.meta.daily.progress[0], 1);
  assert.ok(p.meta.season.xp > 0);
  assert.equal(settle(p, state), null);
  assert.equal(contractClaim(p, "daily", 0), true);
  assert.equal(contractClaim(p, "daily", 0), false);
  const a = { ...state, id: 21, activeSeconds: 0 };
  assert.equal(settle(p, a).credits, 0);
  assert.equal(settle(p, { ...state, id: 22, gameType: "duel" }).xp, 0);
});
test("season claim, cosmetic crystal spending and period rotation", () => {
  const p = profile();
  p.meta.season.xp = 10 * TIER_XP;
  assert.equal(claimTier(p, 10), true);
  assert.equal(claimTier(p, 10), false);
  assert.equal(p.meta.crystals, 25);
  assert.equal(buy(p, 12), false);
  p.meta.crystals += 25;
  assert.equal(buy(p, 12), true);
  assert.equal(p.meta.crystals, 0);
  rotate(p, Date.now() + 46 * 86400000);
  assert.equal(p.meta.season.xp, 0);
  assert.equal(p.meta.daily.progress[0], 0);
});
