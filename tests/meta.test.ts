import { test } from 'vitest';
import assert from 'node:assert/strict';
import { freshProfile, restore, settle, buy, useKit, saveKit, spec } from '../src/features/career/career';
import { byId, rack } from '../src/features/arsenal/arsenal';
import { allowed, chooseRole, checkGear, FREE, ASSAULT, INFILTRATOR } from '../src/features/roster/classes';
import { CLASS_WEAPONS, permitsSlot } from '../src/features/arsenal/access';
import { hardware } from '../src/features/arsenal/equipment';
import { variantIds } from '../src/features/arsenal/variants';
import {
  enableMeta,
  allVariants,
  starters,
  crateCount,
  openCrate,
  setFocus,
  craft,
  equipVariant,
  acquireGear,
  contractClaim,
  claimTier,
  rotate,
  heroRank,
  requireCareerProfile,
  CRATE_SECONDS,
  TIER_XP,
} from '../src/features/career/meta';
import { createMatch } from '../src/features/battle/match/match';
import type { CareerProfileV4 } from '../src/features/career/career.types';
import type { Loadout } from '../src/data/data';
import { at, jsonClone, must, rawRecord } from './helpers/runtime';

const profile = (): CareerProfileV4 => enableMeta(freshProfile(), undefined, Date.now());
const variant = (family: number, index: number): number => at(at(variantIds, family), index);

interface ClassKitView {
  hero?: number;
  h?: number;
  role: number;
  kit?: Loadout;
  weaponRole?: unknown;
  wristId?: number;
  deviceId?: number;
}
test('36 curated weapons; fixed starters; same nominal DPS for chemical and energy, fire +5%', () => {
  const p = profile();
  assert.equal(allVariants.length, 36);
  assert.deepEqual(p.kit.models, starters);
  assert.deepEqual(p.meta.owned, starters);
  for (const row of variantIds.filter((r) => r.length === 4)) {
    const rows = row.map((id) => must(byId.get(id), 'variant ' + id));
    const base = at(rows, 0),
      ch = at(rows, 1),
      en = at(rows, 2),
      fire = at(rows, 3);
    const dps = (g: { Damage: number; FireRate: number }): number => g.Damage / g.FireRate;
    assert.ok(Math.abs(dps(ch) / dps(base) - 1) < 1e-10);
    assert.ok(Math.abs(dps(en) / dps(base) - 1) < 1e-10);
    assert.ok(Math.abs(dps(fire) / dps(base) - 1.05) < 1e-10);
    assert.ok(ch.FireRate < base.FireRate && ch.Damage < base.Damage);
    assert.ok(en.FireRate > base.FireRate && en.Damage > base.Damage);
  }
  assert.equal(equipVariant(p, variant(0, 3), 1), false);
});
test('focus, duplicates, guaranteed fire, no crafting fire; component debit', () => {
  const p = profile(),
    m = p.meta;
  assert.equal(
    openCrate(p, () => 0),
    null,
  );
  m.seconds = 12 * CRATE_SECONDS;
  const drops = Array.from({ length: 12 }, () =>
    must(
      openCrate(p, () => 0),
      'crate drop',
    ),
  );
  assert.equal(at(drops, 0).id, variant(0, 1));
  assert.equal(at(drops, 1).id, variant(0, 2));
  assert.equal(at(drops, 2).duplicate, true);
  assert.equal(at(drops, 11).id, variant(0, 3));
  assert.equal(m.components, 9 * 40);
  assert.equal(crateCount(p), 0);
  assert.equal(craft(p, variant(1, 3)), false);
  assert.equal(craft(p, variant(1, 1)), true);
  assert.equal(m.components, 200);
  assert.equal(equipVariant(p, variant(1, 1), 1), false);
  assert.equal(chooseRole(p, INFILTRATOR), true);
  assert.equal(equipVariant(p, variant(1, 1), 1), true);
  assert.equal(setFocus(p, 9), true);
  m.seconds = 5 * CRATE_SECONDS;
  assert.equal(
    new Set(
      Array.from(
        { length: 5 },
        () =>
          must(
            openCrate(p, () => 0),
            'crate drop',
          ).id,
      ),
    ).size,
    5,
  );
});
test('profile round trip validates unowned models and maintains active item and claim ledger', () => {
  const p = profile();
  p.meta.components = 160;
  craft(p, variant(0, 1));
  equipVariant(p, variant(0, 1), 1);
  p.meta.latestMatch = 12345;
  p.meta.heroXP[0] = 1000;
  let q = restore(jsonClone(p), Date.now());
  assert.equal(at(q.kit.models, 0), variant(0, 1));
  assert.equal(requireCareerProfile(q).meta.latestMatch, 12345);
  assert.equal(heroRank(requireCareerProfile(q)).level, heroRank(p).level);
  p.kit.models[0] = variant(0, 3);
  q = restore(jsonClone(p), Date.now());
  assert.equal(at(q.kit.models, 0), at(starters, 0));
});
test('only eligible match pays once and progresses hero, mastery, contracts and season', () => {
  const p = profile();
  const match = createMatch(0, () => {}, p.kit, undefined, 'team', 'ridge', undefined, undefined, {
    random: Math.random,
    now: Date.now,
  });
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
    weaponUse: { [at(starters, 0)]: 30 },
  });
  const before = p.credits;
  const r = must(settle(p, state, Date.now()), 'settled match');
  assert.ok(r.meta?.eligible);
  assert.equal(p.credits, before + r.credits);
  assert.equal(p.meta.seconds, 180);
  assert.ok(at(p.meta.heroXP, 0) > 0);
  assert.ok(must(p.meta.mastery[at(starters, 0)], 'starter mastery') > 0);
  assert.equal(p.meta.daily.progress[0], 1);
  assert.ok(p.meta.season.xp > 0);
  assert.equal(settle(p, state, Date.now()), null);
  assert.equal(contractClaim(p, 'daily', 0, Date.now()), true);
  assert.equal(contractClaim(p, 'daily', 0, Date.now()), false);
  const a = { ...state, id: 21, activeSeconds: 0 };
  assert.equal(must(settle(p, a, Date.now()), 'settled inactive match').credits, 0);
  assert.equal(must(settle(p, { ...state, id: 22, gameType: 'duel' }, Date.now()), 'settled duel').xp, 0);
});
test('season claim, cosmetic crystal spending and period rotation', () => {
  const p = profile();
  p.meta.season.xp = 10 * TIER_XP;
  assert.equal(claimTier(p, 10, Date.now()), true);
  assert.equal(claimTier(p, 10, Date.now()), false);
  assert.equal(p.meta.crystals, 25);
  assert.equal(buy(p, 12), false);
  p.meta.crystals += 25;
  assert.equal(buy(p, 12), true);
  assert.equal(p.meta.crystals, 0);
  rotate(p, Date.now() + 46 * 86400000);
  assert.equal(p.meta.season.xp, 0);
  assert.equal(p.meta.daily.progress[0], 0);
});

function verifyClassKit(p: ClassKitView): void {
  assert.ok(allowed(p.hero ?? p.h, p.role));
  assert.equal(p.kit?.weaponRole ?? p.weaponRole, p.role);
  const k = p.kit ?? p;
  assert.equal(k.wristId, p.role);
  assert.equal(k.deviceId, p.role);
  const slots = rack(k);
  assert.equal(new Set(slots).size, 5);
  for (const [i, f] of slots.entries()) assert.ok(permitsSlot(p.role, f, i + 1));
}
test('only five named classes, all five weapon slots enforced on every hero', () => {
  const p = profile();
  p.meta.owned = [...allVariants];
  assert.deepEqual(CLASS_WEAPONS, [
    [0, 2, 8, 3],
    [1, 8, 0, 2],
    [6, 7, 2, 0],
    [3, 2, 0, 5],
    [5, 8, 0, 2],
  ]);
  let count = 0;
  for (let h = 0; h < 4; h++) {
    p.hero = h;
    checkGear(p);
    for (let r = 0; r < 5; r++) {
      const expected = allowed(h, r);
      assert.equal(chooseRole(p, r), expected);
      if (!expected) continue;
      count++;
      verifyClassKit(p);
      for (let f = 0; f < 10; f++)
        for (let slot = 1; slot <= 5; slot++) {
          const before = JSON.stringify(p.kit);
          assert.equal(equipVariant(p, variant(f, 0), slot), permitsSlot(r, f, slot));
          if (!permitsSlot(r, f, slot)) assert.equal(JSON.stringify(p.kit), before);
          verifyClassKit(p);
        }
    }
    assert.equal(chooseRole(p, FREE), false);
  }
  assert.equal(count, 16);
});
test('migration, ownership, hero fallback, gadget and preset validation', () => {
  const p = profile();
  p.hero = 0;
  assert.ok(chooseRole(p, INFILTRATOR));
  const rifle = variant(1, 1);
  p.meta.owned.push(rifle);
  p.meta.mastery[rifle] = 900;
  assert.ok(equipVariant(p, rifle, 1));
  saveKit(p, 0);
  p.hero = 3;
  assert.equal(checkGear(p), false);
  assert.equal(p.role, ASSAULT);
  verifyClassKit(p);
  assert.equal(p.kit.models[1], rifle);
  assert.equal(p.meta.mastery[rifle], 900);
  assert.equal(useKit(p, 0), false);
  const credits = p.credits;
  const forbidden = [...hardware.values()].find((g) => g.role === INFILTRATOR && g.socket === 'wrist');
  assert.ok(forbidden);
  assert.equal(acquireGear(p, forbidden.id), false);
  assert.equal(p.credits, credits);
  p.role = FREE;
  rawRecord(p.kit).weaponRole = FREE;
  p.kit.main = 6;
  p.kit.backup = [1, 7];
  p.custom = { ...p.kit };
  p.presets[1] = { role: FREE, kit: { ...p.kit }, equipped: [] };
  const q = restore(jsonClone(p), Date.now());
  assert.equal(q.role, ASSAULT);
  assert.equal(q.custom, null);
  assert.equal(must(q.presets[1], 'migrated preset').role, ASSAULT);
  assert.equal(at(q.kit.models, 1), rifle);
  const restoredMeta = must(q.meta, 'migrated meta');
  assert.ok(restoredMeta.owned.includes(rifle));
  assert.equal(restoredMeta.mastery[rifle], 900);
  verifyClassKit(q);
  assert.ok(useKit(q, 1));
  verifyClassKit(q);
  q.hero = 0;
  assert.ok(useKit(q, 0));
  assert.equal(q.role, INFILTRATOR);
  assert.equal(at(q.kit.models, 1), rifle);
  verifyClassKit(q);
  const game = createMatch(q.hero, () => {}, q.kit, spec(q), 'team', 'ridge', undefined, undefined, {
    random: Math.random,
    now: Date.now,
  });
  for (const a of game.state.P) verifyClassKit(a);
});

test('career presets at base cannot equip a forbidden family or unavailable class', () => {
  const p = profile(),
    q = profile();
  assert.ok(chooseRole(q, INFILTRATOR));
  const game = createMatch(
    0,
    undefined,
    p.kit,
    {
      ...spec(p),
      presets: [
        {
          number: 1,
          kit: { ...q.kit, main: 6, backup: [7, 3], wristId: 2 },
          bonus: spec(q),
        },
      ],
    },
    undefined,
    undefined,
    undefined,
    undefined,
    { random: Math.random, now: Date.now },
  );
  const a = game.state.p;
  game.step(1 / 180, { K: { KeyB: true } });
  assert.equal(a.role, INFILTRATOR);
  assert.equal(a.gun, 1);
  verifyClassKit(a);
  const legacy = createMatch(
    0,
    undefined,
    p.kit,
    {
      ...spec(p),
      presets: [{ number: 1, kit: q.kit, bonus: { ...spec(q), role: FREE } }],
    },
    undefined,
    undefined,
    undefined,
    undefined,
    { random: Math.random, now: Date.now },
  );
  legacy.step(1 / 180, { K: { KeyB: true } });
  verifyClassKit(legacy.state.p);
  assert.equal(legacy.state.p.role, ASSAULT);
});
