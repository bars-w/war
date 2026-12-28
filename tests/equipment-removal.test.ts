import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { CareerStore, CAREER_PROFILE_KEY, type CareerStorage } from '../src/features/career/career.store';
import { initial, paints, restore, spec } from '../src/features/career/career';
import { loadout } from '../src/data/data';
import { model } from '../src/features/arsenal/arsenal';
import { createMatch } from '../src/features/battle/match/match';
import { repair } from '../src/features/roster/classes';
import type { RepairSource, RepairTarget } from '../src/features/roster/classes';
import type { LoadoutOptions } from '../src/data/data';
import type { CareerProfileV4 } from '../src/features/career/career.types';
import { jsonClone, must, rawRecord } from './helpers/runtime';

const NOW = Date.UTC(2026, 11, 27, 12, 0, 0);

function memory(initialData: Record<string, string> = {}): {
  readonly storage: CareerStorage;
  readonly data: Map<string, string>;
} {
  const data = new Map(Object.entries(initialData));
  return {
    storage: {
      getItem: (key) => data.get(key) ?? null,
      setItem: (key, value) => {
        data.set(key, value);
      },
    },
    data,
  };
}

describe('equipment removal and shield preservation', () => {
  it('removes the equipment runtime and its UI entry points', () => {
    expect(existsSync('src/features/arsenal/equipment.ts')).toBe(false);
    expect(existsSync('src/ui/inventory/library.ts')).toBe(false);
    const html = readFileSync('index.html', 'utf8');
    expect(html).not.toContain('id="locker"');
    expect(html).not.toMatch(/брон|имплант|экипиров|снаряжен/iu);
  });

  it('keeps the shield absorbing damage before health and regenerating at 48 per second', () => {
    const match = createMatch(0, () => {}, loadout(), spec(initial()), 'team', 'ridge', [], null, {
      random: () => 0.5,
      now: () => 1000,
    });
    const p = match.state.p;
    const bots = match.state.P.slice(1);
    const attacker = bots.find((a) => a.r === 1);
    if (!attacker) throw new Error('Missing attacker');
    attacker.force = 1;
    p.inv = 0;
    p.hp = p.max;
    p.shield = 50;
    p.delay = 10;
    match.state.B.push({
      x: p.x - 17,
      y: p.y - 34,
      u: 1440,
      v: 0,
      age: 0,
      l: 1,
      a: attacker,
      n: 30,
      weapon: 0,
    });
    match.step(1 / 180);
    expect(p.hp).toBe(p.max);
    expect(p.shield).toBeCloseTo(20, 8);
    expect(p.shieldCap).toBeGreaterThan(50);

    for (const a of bots) {
      a.dead = 10;
      a.out = true;
    }
    p.delay = 0;
    for (let i = 0; i < 180; i++) {
      p.delay = 0;
      match.step(1 / 180);
    }
    expect(p.shield).toBeCloseTo(68, 6);
    expect(p.hp).toBe(p.max);
    for (let i = 0; i < 900; i++) {
      p.delay = 0;
      match.step(1 / 180);
    }
    expect(p.shield).toBe(p.shieldCap);
  });

  it('keeps Medic healing and shield restoration capped by the shield pool', () => {
    const medic: RepairSource = {
      r: 0,
      dead: 0,
      max: 300,
      hp: 150,
      shieldCap: 274,
      shield: 200,
      support: 0,
      assistAmount: 0,
      assistTime: 0,
    };
    const ally: RepairTarget = { r: 0, dead: 0, max: 300, hp: 250, shieldCap: 274, shield: 200 };
    expect(repair(medic, ally, 100, 100)).toBeCloseTo(50 + 74, 8);
    expect(ally.hp).toBe(300);
    expect(ally.shield).toBe(274);
    expect(medic.support).toBe(124);
    expect(repair(medic, ally, 100, 100)).toBe(0);
  });

  it('does not apply legacy equipment bonuses to stats, weapons or match actors', () => {
    const baseline = initial();
    const raw = jsonClone(baseline);
    rawRecord(raw.kit).gear = { s140: 140001, mod: 612000, ammo0: 800000, wrist: 400001, tracer: 630001 };
    rawRecord(raw).owned = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
    rawRecord(raw).equipped = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
    const restored = restore(raw, NOW);
    expect(spec(restored)).toEqual(spec(baseline));
    expect(model(restored.kit, 0)).toEqual(model(baseline.kit, 0));
    expect('gear' in restored.kit).toBe(false);
    expect(restored.owned).toEqual([]);
    expect(restored.equipped).toEqual([]);
    const kit = loadout({ gear: { s140: 140001, mod: 612000 } } as unknown as LoadoutOptions);
    expect('gear' in kit).toBe(false);
    expect(model(kit, 0)).toEqual(model(loadout(), 0));
  });

  it('migrates legacy gear, gearOwned and equipment purchases out of stored profiles while preserving progress', () => {
    const seed = memory();
    new CareerStore(seed.storage, { now: () => NOW });
    const legacy = JSON.parse(must(seed.data.get(CAREER_PROFILE_KEY), 'fresh profile')) as CareerProfileV4;
    legacy.callsign = 'Ветеран';
    legacy.credits = 4321;
    legacy.xp = 1234;
    legacy.stats.kills = 42;
    legacy.difficulty = 2;
    legacy.gameType = 'survival';
    legacy.hero = 0;
    legacy.role = 3;
    legacy.classXP[3] = 5000;
    legacy.training[3] = [0, 2, 0, 0, 1, 0, 0, 0, 0];
    legacy.trials['ridge-0'] = [1000, 2000, 3000];
    legacy.campaign = { version: 1, completed: ['first-watch', 'breach'], seen: ['sector07:entry'] };
    legacy.owned = [10, 0, 5, 11, 10];
    legacy.equipped = [10, 0, 11];
    rawRecord(legacy.kit).gear = { s140: 140001, mod: 612000, ammo0: 800001, wrist: 400001, tracer: 630001 };
    legacy.presets[0] = {
      role: 3,
      kit: { ...jsonClone(legacy.kit), gear: { s150: 150001, mod: 612000 } } as CareerProfileV4['kit'],
      equipped: [0, 10],
    };
    const meta = must(legacy.meta, 'meta');
    rawRecord(meta).gearOwned = [140001, 150001, 400001, 612000, 630001];
    meta.owned.push(299101);
    meta.mastery[299101] = 88;
    meta.crystals = 33;
    rawRecord(meta).components = 44;
    const legacyRaw = JSON.stringify(legacy);

    const m = memory({ [CAREER_PROFILE_KEY]: legacyRaw });
    const store = new CareerStore(m.storage, { now: () => NOW });
    expect(store.loadStatus).toBe('ready');
    const v = store.view;
    expect(v.callsign).toBe('Ветеран');
    expect(v.credits).toBe(4321 + 44 * 10);
    expect(v.xp).toBe(1234);
    expect(v.stats.kills).toBe(42);
    expect(v.difficulty).toBe(2);
    expect(v.gameType).toBe('survival');
    expect(v.hero).toBe(0);
    expect(v.role).toBe(3);
    expect(v.campaign.completed).toEqual(['first-watch', 'breach']);
    expect(v.campaign.seen).toEqual(['sector07:entry']);
    expect(v.classXP[3]).toBe(5000);
    expect(v.training[3]?.[1]).toBe(2);
    expect(v.training[3]?.[4]).toBe(1);
    expect(v.trials['ridge-0']).toEqual([1000, 2000, 3000]);
    expect(v.owned).toEqual([10, 11]);
    expect(v.equipped).toEqual([11]);
    expect(v.meta.crystals).toBe(33);
    expect('components' in rawRecord(v.meta)).toBe(false);
    expect(v.meta.owned).toContain(299101);
    expect(v.meta.mastery[299101]).toBe(88);
    expect('gearOwned' in v.meta).toBe(false);
    expect('gear' in v.kit).toBe(false);
    expect('gear' in must(v.presets[0], 'preset').kit).toBe(false);
    expect(v.presets[0]?.role).toBe(3);
    expect(v.presets[0]?.equipped).toEqual([10]);

    const stored = must(m.data.get(CAREER_PROFILE_KEY), 'migrated profile');
    expect(stored).not.toContain('"gear"');
    expect(stored).not.toContain('"gearOwned"');
    expect(stored).not.toContain('"components"');
    expect(stored).not.toContain('140001');
    expect(stored).not.toContain('612000');
    expect(v.training[3]?.[1]).toBe(2);

    // Reopening an already migrated profile is idempotent and does not rewrite it.
    const reopened = new CareerStore(m.storage, { now: () => NOW });
    expect(reopened.view).toEqual(v);
    expect(m.data.get(CAREER_PROFILE_KEY)).toBe(stored);
  });

  it('removes gear commands, rejects non-cosmetic purchases and keeps paints as cosmetics', () => {
    const m = memory();
    const store = new CareerStore(m.storage, { now: () => NOW });
    expect(paints.map((paint) => paint.id)).toEqual([10, 11, 12, 13]);
    for (const method of ['toggleGear', 'clearGear', 'previewGear', 'buyItem']) {
      expect(method in store).toBe(false);
    }
    expect(store.shopItem(0)).toBe(false);
    expect(store.shopItem(999_999)).toBe(false);
    expect(store.view.credits).toBe(600);
    expect(store.toggleItem(10)).toBe(false);
    expect(store.shopItem(10)).toBe(true);
    expect(store.view.credits).toBe(50);
    expect(store.view.owned).toEqual([10]);
    expect(store.view.equipped).toEqual([10]);
    expect(store.shopItem(10)).toBe(true);
    expect(store.view.equipped).toEqual([]);
    expect(store.view.credits).toBe(50);
    expect(store.shopItem(11)).toBe(false);
    expect(store.view.credits).toBe(50);
    const saved = JSON.parse(must(m.data.get(CAREER_PROFILE_KEY), 'saved profile')) as CareerProfileV4;
    expect(saved.owned).toEqual([10]);
    expect('gear' in saved.kit).toBe(false);
    expect('gearOwned' in must(saved.meta, 'saved meta')).toBe(false);
  });
});
