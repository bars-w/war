import { test } from 'vitest';
import assert from 'node:assert/strict';
import { freshProfile, restore, settle, buy, useKit, saveKit, spec } from '../src/features/career/career';
import { byId, rack } from '../src/features/arsenal/arsenal';
import { allowed, chooseRole, checkClass, FREE, ASSAULT, INFILTRATOR } from '../src/features/roster/classes';
import { CLASS_WEAPONS, permitsSlot } from '../src/features/arsenal/access';
import { variantIds } from '../src/features/arsenal/variants';
import {
  enableMeta,
  allVariants,
  starters,
  craft,
  craftCost,
  COMPONENT_CREDIT_RATE,
  equipVariant,
  heroRank,
  requireCareerProfile,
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
test('every non-starter variant is craftable for credits and fire costs more', () => {
  const p = profile();
  const regular = variant(1, 1);
  const fire = variant(1, 3);
  const regularCost = must(craftCost(regular), 'regular price');
  const fireCost = must(craftCost(fire), 'fire price');
  assert.equal(craftCost(variant(1, 0)), null);
  assert.ok(regularCost >= 400 && regularCost <= 700);
  assert.ok(fireCost >= 400 && fireCost <= 700);
  assert.ok(fireCost > regularCost);
  for (const id of allVariants) {
    const cost = craftCost(id);
    if (starters.includes(id)) assert.equal(cost, null);
    else {
      assert.ok(cost !== null, 'missing price for ' + id);
      assert.ok(cost >= 400 && cost <= 700, 'unexpected price ' + cost + ' for ' + id);
    }
  }
  const melee = variant(9, 1);
  const meleeCost = must(craftCost(melee), 'melee price');
  assert.equal(p.credits, 600);
  assert.equal(craft(p, regular), true);
  assert.equal(p.credits, 600 - regularCost);
  assert.ok(p.meta.owned.includes(regular));
  assert.equal(craft(p, regular), false);
  assert.equal(craft(p, fire), false);
  assert.equal(p.credits, 600 - regularCost);
  p.credits = fireCost;
  assert.equal(craft(p, fire), true);
  assert.equal(p.credits, 0);
  assert.ok(p.meta.owned.includes(fire));
  p.credits = meleeCost;
  assert.equal(craft(p, melee), true);
  assert.equal(p.credits, 0);
  assert.ok(p.meta.owned.includes(melee));
  const meta = rawRecord(p.meta);
  assert.equal('components' in meta, false);
});
test('crafted variants still obey class slot restrictions for equipping', () => {
  const p = profile(),
    m = p.meta;
  p.credits = 450;
  assert.equal(craft(p, variant(1, 1)), true);
  assert.ok(m.owned.includes(variant(1, 1)));
  assert.equal(equipVariant(p, variant(1, 1), 1), false);
  assert.equal(chooseRole(p, INFILTRATOR), true);
  assert.equal(equipVariant(p, variant(1, 1), 1), true);
});
test('profile round trip validates unowned models and keeps crafted variants and credits', () => {
  const p = profile();
  const cost = must(craftCost(variant(0, 1)), 'craft cost');
  p.credits = cost + 25;
  craft(p, variant(0, 1));
  assert.equal(p.credits, 25);
  equipVariant(p, variant(0, 1), 1);
  p.meta.latestMatch = 12345;
  p.meta.heroXP[0] = 1000;
  let q = restore(jsonClone(p), Date.now());
  assert.equal(at(q.kit.models, 0), variant(0, 1));
  assert.equal(q.credits, 25);
  assert.ok(q.meta?.owned.includes(variant(0, 1)));
  assert.equal(requireCareerProfile(q).meta.latestMatch, 12345);
  assert.equal(heroRank(requireCareerProfile(q)).level, heroRank(p).level);
  p.kit.models[0] = variant(0, 3);
  q = restore(jsonClone(p), Date.now());
  assert.equal(at(q.kit.models, 0), at(starters, 0));
});
test('only eligible match pays once and progresses hero and mastery, not retired meta', () => {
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
  assert.ok(at(p.meta.heroXP, 0) > 0);
  assert.ok(must(p.meta.mastery[at(starters, 0)], 'starter mastery') > 0);
  assert.equal(p.meta.crystals, 0);
  const meta = rawRecord(p.meta);
  for (const key of ['components', 'daily', 'weekly', 'season', 'seconds', 'pity', 'focus', 'lastDrop'])
    assert.equal(key in meta, false, key + ' must stay retired');
  assert.equal('seasonXP' in must(r.meta, 'eligible reward'), false);
  assert.equal(settle(p, state, Date.now()), null);
  const a = { ...state, id: 21, activeSeconds: 0 };
  assert.equal(must(settle(p, a, Date.now()), 'settled inactive match').credits, 0);
  assert.equal(must(settle(p, { ...state, id: 22, gameType: 'duel' }, Date.now()), 'settled duel').xp, 0);
});
test('cosmetic crystal spending remains and retired legacy meta fields are dropped on restore', () => {
  const p = profile();
  assert.equal(p.meta.crystals, 0);
  assert.equal(buy(p, 12), false);
  p.meta.crystals += 50;
  assert.equal(buy(p, 12), true);
  assert.equal(p.meta.crystals, 0);

  const legacy = jsonClone(p);
  legacy.meta.crystals = 75;
  legacy.meta.owned.push(variant(0, 1));
  legacy.credits = 4321;
  const raw = rawRecord(legacy);
  Object.assign(must(rawRecord(legacy.meta), 'legacy meta'), {
    components: 160,
    seconds: 2160,
    focus: 0,
    pity: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    daily: { id: 1, progress: [1, 3500, 12], claimed: [true, false, false] },
    weekly: { id: 1, progress: [12, 40000, 100], claimed: [false, true, false] },
    season: { id: 1, xp: 5000, claimed: [1, 5] },
    lastDrop: { id: variant(0, 1), duplicate: false, components: 0 },
  });
  const restored = restore(raw, Date.now());
  const expectedCredits = 4321 + 160 * COMPONENT_CREDIT_RATE;
  assert.equal(restored.credits, expectedCredits);
  assert.equal(restored.meta?.crystals, 75);
  assert.ok(restored.meta?.owned.includes(variant(0, 1)));
  const meta = rawRecord(must(restored.meta, 'normalized meta'));
  for (const key of ['components', 'daily', 'weekly', 'season', 'seconds', 'pity', 'focus', 'lastDrop'])
    assert.equal(key in meta, false, key + ' must stay retired');
  const reopened = restore(jsonClone(rawRecord(restored)), Date.now());
  assert.equal(reopened.credits, expectedCredits);
  assert.equal('components' in rawRecord(must(reopened.meta, 'normalized meta')), false);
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
    checkClass(p);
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
  assert.equal(checkClass(p), false);
  assert.equal(p.role, ASSAULT);
  verifyClassKit(p);
  assert.equal(p.kit.models[1], rifle);
  assert.equal(p.meta.mastery[rifle], 900);
  assert.equal(useKit(p, 0), false);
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
