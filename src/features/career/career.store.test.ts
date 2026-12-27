import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CAREER_PROFILE_KEY, CareerStore, LEGACY_KIT_KEY, type CareerStorage } from './career.store';
import { initial, rank } from './career';
import { craftCost, gearPrice, pools, starters } from './meta';
import { rack } from '../arsenal/arsenal';
import { variantIds } from '../arsenal/variants';
import { hardware } from '../arsenal/equipment';
import { getLevel } from '../arena/config';
import type { CareerProfileV4, SettlementState } from './career.types';

const NOW = Date.UTC(2026, 11, 27, 12, 0, 0);
const clock = { now: () => NOW };

interface Memory {
  readonly storage: CareerStorage;
  readonly data: Map<string, string>;
  writes(): number;
  failWrites(value: boolean): void;
}

function memory(initialData: Record<string, string> = {}): Memory {
  const data = new Map(Object.entries(initialData));
  let writes = 0;
  let fail = false;
  return {
    storage: {
      getItem(key) {
        return data.get(key) ?? null;
      },
      setItem(key, value) {
        if (fail) throw new Error('storage unavailable');
        data.set(key, value);
        writes++;
      },
    },
    data,
    writes: () => writes,
    failWrites: (value) => {
      fail = value;
    },
  };
}

function saved(m: Memory, key = CAREER_PROFILE_KEY): CareerProfileV4 {
  const raw = m.data.get(key);
  if (raw === undefined) throw new Error('missing saved profile');
  const parsed: unknown = JSON.parse(raw);
  return parsed as CareerProfileV4;
}

/** Build a raw v4+meta profile through the store, then tweak it for a scenario. */
function seedRaw(edit: (profile: CareerProfileV4) => void): string {
  const m = memory();
  new CareerStore(m.storage, clock);
  const raw = saved(m);
  edit(raw);
  return JSON.stringify(raw);
}

beforeEach(() => {
  // Domain restore()/settle() still call Date.now() internally for meta boards.
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});

afterEach(() => {
  vi.useRealTimers();
});

describe('CareerStore loading', () => {
  it('loads a fresh migrated career, freezes the snapshot and writes compact v4 JSON', () => {
    const m = memory();
    const store = new CareerStore(m.storage, clock);
    expect(store.saved).toBe(true);
    expect(m.writes()).toBe(1);

    const view = store.view;
    expect(view.version).toBe(4);
    expect(view.meta.version).toBe(1);
    expect(view.gameType).toBe('domination');
    expect(view.levelId).toBe('ridge');
    expect(view.role).toBe(0);
    expect(view.credits).toBe(600);
    expect(view.callsign).toBe('');
    expect(view.meta.daily.id).toBe(Math.floor(NOW / 86400000));
    expect(view.meta.weekly.id).toBe(Math.floor((Math.floor(NOW / 86400000) + 3) / 7));
    expect(view.meta.season.id).toBe(0);
    expect(view.meta.owned).toEqual(expect.arrayContaining([...starters]));

    expect(Object.isFrozen(view)).toBe(true);
    expect(Object.isFrozen(view.meta)).toBe(true);
    expect(Object.isFrozen(view.kit.models)).toBe(true);
    expect(Reflect.set(view, 'credits', 9999)).toBe(false);
    expect(Reflect.set(view.meta, 'crystals', 99)).toBe(false);
    expect(store.view.credits).toBe(600);

    const rawText = m.data.get(CAREER_PROFILE_KEY);
    if (rawText === undefined) throw new Error('primary key not written');
    expect(rawText).toBe(JSON.stringify(saved(m)));
    expect(rawText).not.toContain('\n');
  });

  it('loads a legacy profile from fallback keys, migrates it and writes the primary key', () => {
    const legacy = initial();
    legacy.callsign = 'Ветеран';
    legacy.credits = 777;
    legacy.xp = 450;
    legacy.stats.kills = 13;
    legacy.difficulty = 2;
    legacy.gameType = 'survival';
    legacy.hero = 1;
    const m = memory({ 'sector07.career.v13': JSON.stringify(legacy) });
    const store = new CareerStore(m.storage, clock);
    const view = store.view;
    expect(view.callsign).toBe('Ветеран');
    expect(view.credits).toBe(777);
    expect(view.xp).toBe(450);
    expect(view.stats.kills).toBe(13);
    expect(view.difficulty).toBe(2);
    expect(view.gameType).toBe('survival');
    expect(view.hero).toBe(1);
    expect(view.role).toBe(0);
    expect(view.meta.version).toBe(1);
    expect(view.meta.heroXP).toHaveLength(4);
    expect(m.data.has('sector07.career.v13')).toBe(true);

    const raw = saved(m);
    expect(raw.callsign).toBe('Ветеран');
    expect(raw.credits).toBe(777);
    expect(raw.meta.version).toBe(1);

    const m2 = memory({
      [CAREER_PROFILE_KEY]: JSON.stringify({ ...legacy, callsign: 'Основной' }),
      'sector07.career.v13': JSON.stringify({ ...legacy, callsign: 'Старый' }),
    });
    expect(new CareerStore(m2.storage, clock).view.callsign).toBe('Основной');
  });

  it('loads the dock3kit loadout when no career profile exists', () => {
    const m = memory({ [LEGACY_KIT_KEY]: JSON.stringify({ basic: false, main: 2 }) });
    const store = new CareerStore(m.storage, clock);
    expect(store.view.kit.basic).toBe(false);
    expect(store.view.meta.version).toBe(1);
    expect(saved(m).kit.basic).toBe(false);
    expect(m.data.has(CAREER_PROFILE_KEY)).toBe(true);
    expect(m.data.has(LEGACY_KIT_KEY)).toBe(true);
  });

  it('falls back safely on invalid stored JSON and on invalid stored shapes', () => {
    for (const broken of ['{broken', JSON.stringify({ version: 3 })]) {
      const m = memory({ [CAREER_PROFILE_KEY]: broken });
      const store = new CareerStore(m.storage, clock);
      expect(store.saved).toBe(true);
      expect(store.view.version).toBe(4);
      expect(store.view.levelId).toBe('ridge');
      expect(store.view.meta.version).toBe(1);
      expect(saved(m).callsign).toBe('');
    }
  });

  it('reports failed writes honestly and recovers after storage becomes available', () => {
    const m = memory();
    m.failWrites(true);
    const store = new CareerStore(m.storage, clock);
    expect(store.saved).toBe(false);
    expect(store.view.version).toBe(4);
    expect(m.data.has(CAREER_PROFILE_KEY)).toBe(false);

    store.setCallsign('Пилот');
    expect(store.view.callsign).toBe('Пилот');
    expect(store.saved).toBe(false);
    expect(m.data.has(CAREER_PROFILE_KEY)).toBe(false);

    m.failWrites(false);
    expect(store.setDifficulty(1)).toBe(true);
    expect(store.saved).toBe(true);
    expect(saved(m).callsign).toBe('Пилот');
    expect(saved(m).difficulty).toBe(1);
  });
});

describe('CareerStore commands', () => {
  it('persists identity, settings, role, hero adaptation and gadget commands', () => {
    const m = memory();
    const store = new CareerStore(m.storage, clock);
    let writes = m.writes();

    expect(store.setCallsign('  Пилот-07!!  ')).toBe('Пилот-07');
    expect(store.view.callsign).toBe('Пилот-07');
    expect(saved(m).callsign).toBe('Пилот-07');
    expect(m.writes()).toBe(++writes);

    expect(store.setDifficulty(2)).toBe(true);
    expect(saved(m).difficulty).toBe(2);
    expect(m.writes()).toBe(++writes);
    expect(store.setDifficulty(9)).toBe(false);
    expect(m.writes()).toBe(writes);

    expect(store.setGameType('survival')).toBe(true);
    expect(saved(m).gameType).toBe('survival');
    expect(m.writes()).toBe(++writes);

    expect(store.setLevelId('ridge')).toBe(true);
    expect(saved(m).levelId).toBe('ridge');
    expect(m.writes()).toBe(++writes);

    expect(store.setRole(2).ok).toBe(true);
    expect(store.view.role).toBe(2);
    expect(saved(m).role).toBe(2);
    expect(m.writes()).toBe(++writes);

    const hero = store.setHero(1);
    expect(hero).toEqual({ ok: true, adapted: true });
    expect(store.view.hero).toBe(1);
    expect(store.view.role).toBe(0);
    expect(saved(m).hero).toBe(1);
    expect(saved(m).role).toBe(0);
    expect(m.writes()).toBe(++writes);

    const blocked = store.selectGadget('wristId', 1);
    expect(blocked).toEqual({ ok: false, reason: 'role' });
    expect(m.writes()).toBe(writes);
    const gadget = store.selectGadget('wristId', 0);
    expect(gadget).toEqual({ ok: true, adapted: false });
    expect(m.writes()).toBe(writes + 1);
    expect(saved(m).kit.wristId).toBe(0);
  });

  it('saves and applies presets with pure previews', () => {
    const m = memory();
    const store = new CareerStore(m.storage, clock);
    expect(store.setRole(1).ok).toBe(true);
    expect(store.savePreset(0)).toBe(true);
    expect(saved(m).presets[0]?.role).toBe(1);
    expect(saved(m).presets[0]?.kit.main).toBe(store.view.kit.main);
    expect(store.savePreset(8)).toBe(false);

    expect(store.setRole(2).ok).toBe(true);
    expect(store.view.role).toBe(2);
    const before = JSON.stringify(store.view);
    const bonus = store.bonus();
    expect(bonus.presets).toHaveLength(1);
    expect(bonus.presets[0]?.number).toBe(1);
    expect(bonus.presets[0]?.bonus.role).toBe(1);
    expect(JSON.stringify(store.view)).toBe(before);

    expect(store.applyPreset(0)).toBe(true);
    expect(store.view.role).toBe(1);
    expect(saved(m).role).toBe(1);
    const writes = m.writes();
    expect(store.applyPreset(1)).toBe(false);
    expect(m.writes()).toBe(writes);
  });

  it('trains perks and class skills within point limits and refunds them', () => {
    const m = memory();
    const store = new CareerStore(m.storage, clock);
    const w0 = m.writes();
    expect(store.available()).toBe(1);
    expect(store.available(1)).toBe(1);
    expect(store.trainPerk(0)).toBe(true);
    expect(store.view.skills[0]?.[0]).toBe(1);
    expect(saved(m).skills[0]?.[0]).toBe(1);
    expect(m.writes()).toBe(w0 + 1);
    expect(store.available()).toBe(0);
    expect(store.trainPerk(1)).toBe(false);
    expect(store.trainPerk(0)).toBe(false);
    expect(m.writes()).toBe(w0 + 1);

    expect(store.refundPerks()).toBe(true);
    expect(store.view.skills[0]?.[0]).toBe(0);
    expect(saved(m).skills[0]?.[0]).toBe(0);

    const w1 = m.writes();
    expect(store.trainClassSkill(0, 0)).toBe(true);
    expect(store.view.training[0]?.[0]).toBe(1);
    expect(saved(m).training[0]?.[0]).toBe(1);
    expect(m.writes()).toBe(w1 + 1);
    expect(store.trainClassSkill(0, 0)).toBe(false);
    expect(m.writes()).toBe(w1 + 1);
    expect(store.refundClassTraining(0)).toBe(true);
    expect(store.view.training[0]?.every((n) => n === 0)).toBe(true);
    expect(saved(m).training[0]?.[0]).toBe(0);
  });

  it('buys, toggles and refuses unaffordable shop items without writing failures', () => {
    const m = memory();
    const store = new CareerStore(m.storage, clock);
    expect(store.shopItem(0)).toBe(true);
    expect(store.view.credits).toBe(280);
    expect(store.view.owned).toContain(0);
    expect(store.view.equipped).toContain(0);
    expect(saved(m).owned).toContain(0);

    expect(store.shopItem(0)).toBe(true);
    expect(store.view.equipped).not.toContain(0);
    expect(store.view.credits).toBe(280);

    const writes = m.writes();
    expect(store.buyItem(1)).toBe(false);
    expect(store.toggleItem(99_999)).toBe(false);
    expect(m.writes()).toBe(writes);
    expect(store.view.owned).not.toContain(1);
  });

  it('crafts, equips and focuses weapon variants, persisting only successful changes', () => {
    const probeMemory = memory();
    const probe = new CareerStore(probeMemory.storage, clock);
    const shelf = rack(probe.view.kit);
    const family = pools.find((f) => f !== 9 && shelf.includes(f));
    if (family === undefined) throw new Error('no racked variant family');
    const target = variantIds[family]?.[1];
    if (target === undefined) throw new Error('no craftable variant');
    const cost = craftCost(target);
    if (cost === null) throw new Error('variant is not craftable');

    const m = memory({
      [CAREER_PROFILE_KEY]: seedRaw((p) => {
        p.meta.components = cost;
      }),
    });
    const store = new CareerStore(m.storage, clock);
    const slot = shelf.indexOf(family) + 1;
    expect(store.view.meta.owned).not.toContain(target);
    const writes = m.writes();

    expect(store.equipWeapon(target, slot)).toBe(false);
    expect(m.writes()).toBe(writes);

    expect(store.craftVariant(target)).toBe(true);
    expect(store.view.meta.components).toBe(0);
    expect(store.view.meta.owned).toContain(target);
    expect(saved(m).meta.owned).toContain(target);
    expect(m.writes()).toBe(writes + 1);

    const w2 = m.writes();
    expect(store.craftVariant(target)).toBe(false);
    expect(m.writes()).toBe(w2);

    expect(store.equipWeapon(target, slot)).toBe(true);
    expect(store.view.kit.models[family]).toBe(target);
    expect(saved(m).kit.models[family]).toBe(target);
    expect(m.writes()).toBe(w2 + 1);

    expect(store.setFocus(family)).toBe(true);
    expect(store.view.meta.focus).toBe(family);
    expect(saved(m).meta.focus).toBe(family);
  });

  it('acquires gear on first wear, toggles it, removes it and reports refusal reasons', () => {
    const m = memory();
    const store = new CareerStore(m.storage, clock);
    const gear = [...hardware.values()]
      .filter((g) => g.socket === 'wrist' && g.role === 0)
      .sort((a, b) => (gearPrice(a.id) ?? Infinity) - (gearPrice(b.id) ?? Infinity))[0];
    const wrong = [...hardware.values()].find(
      (g) => g.socket === 'wrist' && g.role !== undefined && g.role !== 0,
    );
    if (!gear || !wrong) throw new Error('test hardware missing');
    const price = gearPrice(gear.id);
    if (price === null) throw new Error('gear has no price');
    expect(price).toBeLessThanOrEqual(store.view.credits);

    const w0 = m.writes();
    const first = store.toggleGear(gear.id);
    expect(first).toEqual({ ok: true, removed: false, adapted: false });
    expect(store.view.credits).toBe(600 - price);
    expect(store.view.kit.gear.wrist).toBe(gear.id);
    expect(store.view.meta.gearOwned).toContain(gear.id);
    expect(saved(m).kit.gear.wrist).toBe(gear.id);
    expect(m.writes()).toBe(w0 + 1);

    const second = store.toggleGear(gear.id);
    expect(second).toEqual({ ok: true, removed: true, adapted: false });
    expect(store.view.kit.gear.wrist).toBeUndefined();

    const credits = store.view.credits;
    const third = store.toggleGear(gear.id);
    expect(third).toEqual({ ok: true, removed: false, adapted: false });
    expect(store.view.credits).toBe(credits);
    expect(store.clearGear(gear.id)).toBe(true);
    expect(store.view.kit.gear.wrist).toBeUndefined();

    const writes = m.writes();
    expect(store.toggleGear(wrong.id)).toEqual({ ok: false, reason: 'role' });
    expect(store.toggleGear(999_999_999)).toEqual({ ok: false, reason: 'unknown' });
    expect(m.writes()).toBe(writes);
    expect(store.view.credits).toBe(credits);
  });
});

describe('CareerStore meta, trial and settlement commands', () => {
  it('rolls crates deterministically with the injected random source and persists real drops', () => {
    const family = pools.find((id) => id !== 9);
    if (family === undefined) throw new Error('no crate family');
    const variants = variantIds[family];
    const firstNew = variants?.[1];
    const secondNew = variants?.[2];
    if (firstNew === undefined || secondNew === undefined) throw new Error('crate variants missing');

    const m = memory({
      [CAREER_PROFILE_KEY]: seedRaw((p) => {
        p.meta.seconds = 2160;
        p.meta.focus = family;
      }),
    });
    const store = new CareerStore(m.storage, { now: () => NOW, random: () => 0.2 });
    expect(store.view.meta.seconds).toBe(2160);
    const writes = m.writes();

    expect(store.openCrate()).toEqual({ id: firstNew, duplicate: false, components: 0 });
    expect(store.view.meta.seconds).toBe(1080);
    expect(store.view.meta.owned).toContain(firstNew);
    expect(store.view.meta.lastDrop).toEqual({ id: firstNew, duplicate: false, components: 0 });
    expect(saved(m).meta.lastDrop).toEqual({ id: firstNew, duplicate: false, components: 0 });
    expect(m.writes()).toBe(writes + 1);

    expect(store.openCrate()).toEqual({ id: secondNew, duplicate: false, components: 0 });
    expect(store.view.meta.seconds).toBe(0);
    const w2 = m.writes();
    expect(store.openCrate()).toBeNull();
    expect(m.writes()).toBe(w2);
  });

  it('claims career contracts, daily boards and season tiers exactly once', () => {
    const raw = seedRaw((p) => {
      p.stats.matches = 1;
    });
    const m = memory({ [CAREER_PROFILE_KEY]: raw });
    const store = new CareerStore(m.storage, clock);
    const credits = store.view.credits;
    expect(store.claimContract(0)).toBe(true);
    expect(store.view.credits).toBe(credits + 250);
    expect(store.view.claimed[0]).toBe(1);
    expect(saved(m).claimed[0]).toBe(1);
    const w0 = m.writes();
    expect(store.claimContract(0)).toBe(false);
    expect(m.writes()).toBe(w0);
    expect(store.view.credits).toBe(credits + 250);

    const m2 = memory({
      [CAREER_PROFILE_KEY]: seedRaw((p) => {
        p.meta.daily.progress[0] = 1;
      }),
    });
    const store2 = new CareerStore(m2.storage, clock);
    const credits2 = store2.view.credits;
    const seasonXP = store2.view.meta.season.xp;
    expect(store2.claimBoardContract('daily', 0)).toBe(true);
    expect(store2.view.credits).toBe(credits2 + 120);
    expect(store2.view.meta.season.xp).toBe(seasonXP + 100);
    expect(saved(m2).meta.daily.claimed[0]).toBe(true);
    const w1 = m2.writes();
    expect(store2.claimBoardContract('daily', 0)).toBe(false);
    expect(m2.writes()).toBe(w1);
    expect(store2.view.credits).toBe(credits2 + 120);

    const m3 = memory({
      [CAREER_PROFILE_KEY]: seedRaw((p) => {
        p.meta.season.xp = 500;
      }),
    });
    const store3 = new CareerStore(m3.storage, clock);
    const credits3 = store3.view.credits;
    expect(store3.claimSeasonTier(1)).toBe(true);
    expect(store3.view.credits).toBe(credits3 + 80);
    expect(store3.view.meta.season.claimed).toContain(1);
    const w2 = m3.writes();
    expect(store3.claimSeasonTier(1)).toBe(false);
    expect(store3.claimSeasonTier(2)).toBe(false);
    expect(m3.writes()).toBe(w2);
    expect(store3.view.credits).toBe(credits3 + 80);
  });

  it('records a trial only when it is a new best', () => {
    const m = memory();
    const store = new CareerStore(m.storage, clock);
    const count = getLevel('ridge').sites.length;
    const splits = Array.from({ length: count }, (_, i) => (i + 1) * 1000);
    type TrialInput = Parameters<CareerStore['recordTrial']>[0];
    const input = {
      trial: { finished: true, splits },
      mode: 3,
      level: getLevel('ridge'),
      p: { h: 0 },
    } as unknown as TrialInput;

    const writes = m.writes();
    expect(store.recordTrial(input)).toBe(true);
    expect(store.view.trials['ridge-0']).toEqual(splits);
    expect(saved(m).trials['ridge-0']).toEqual(splits);
    expect(m.writes()).toBe(writes + 1);

    const w2 = m.writes();
    expect(store.recordTrial(input)).toBe(false);
    expect(m.writes()).toBe(w2);

    const faster = splits.map((n) => n - 100);
    const better = {
      ...input,
      trial: { finished: true, splits: faster },
    } as unknown as TrialInput;
    expect(store.recordTrial(better)).toBe(true);
    expect(store.view.trials['ridge-0']).toEqual(faster);
    expect(saved(m).trials['ridge-0']).toEqual(faster);
  });

  it('settles a match deterministically once and persists the report', () => {
    const raw = seedRaw(() => {});
    const match: SettlementState = {
      id: 101,
      mode: 3,
      gameType: 'team',
      score: [10, 5],
      kills: 5,
      shots: 20,
      hits: 8,
      damage: 600,
      heads: 1,
      builds: 0,
      deaths: 2,
      activeSeconds: 120,
      weaponUse: {},
      level: { id: 'ridge' },
      p: {
        h: 0,
        role: 0,
        friendly: 0,
        betrayals: 0,
        headKills: 1,
        guards: 0,
        assists: 1,
        carried: 0,
        delivered: 0,
      },
    };
    const m1 = memory({ [CAREER_PROFILE_KEY]: raw });
    const m2 = memory({ [CAREER_PROFILE_KEY]: raw });
    const store = new CareerStore(m1.storage, clock);
    const mirror = new CareerStore(m2.storage, clock);

    const report = store.settleMatch(match);
    const expected = mirror.settleMatch(match);
    if (!report || !expected) throw new Error('match did not settle');
    expect(report).toEqual(expected);
    expect(report.id).toBe(101);
    expect(report.meta?.eligible).toBe(true);
    expect(report.xp).toBeGreaterThan(0);
    expect(report.credits).toBeGreaterThan(0);

    const view = store.view;
    expect(view.history[0]?.id).toBe(101);
    expect(view.xp).toBe(report.xp);
    expect(view.credits).toBe(600 + report.credits);
    expect(view.meta.latestMatch).toBe(101);
    expect(view.meta.heroXP[0]).toBe(report.xp);
    expect(saved(m1).history[0]?.id).toBe(101);

    const credits = view.credits;
    const writes = m1.writes();
    expect(store.settleMatch(match)).toBeNull();
    expect(store.view.credits).toBe(credits);
    expect(store.view.history).toHaveLength(1);
    expect(m1.writes()).toBe(writes);
  });
});

describe('CareerStore profile replacement', () => {
  it('previews imports without side effects, replaces profiles and creates a fresh one', () => {
    const imported = initial();
    imported.callsign = 'Импорт';
    imported.credits = 4321;
    imported.xp = 300;
    imported.stats.matches = 7;
    const raw: unknown = JSON.parse(JSON.stringify(imported));

    const m = memory();
    const store = new CareerStore(m.storage, clock);
    const before = JSON.stringify(store.view);
    const writes = m.writes();
    expect(store.inspectProfile(raw)).toEqual({
      level: rank(imported.xp).level,
      credits: 4321,
      matches: 7,
    });
    expect(JSON.stringify(store.view)).toBe(before);
    expect(m.writes()).toBe(writes);

    expect(store.inspectProfile({ version: 3 })).toBeNull();
    expect(store.replaceProfile({ version: 3 })).toBe(false);
    expect(store.view.callsign).toBe('');
    expect(m.writes()).toBe(writes);

    expect(store.replaceProfile(raw)).toBe(true);
    expect(store.view.callsign).toBe('Импорт');
    expect(store.view.credits).toBe(4321);
    expect(store.view.xp).toBe(300);
    expect(store.view.stats.matches).toBe(7);
    expect(store.view.meta.version).toBe(1);
    expect(store.saved).toBe(true);
    expect(saved(m).callsign).toBe('Импорт');
    expect(saved(m).meta.version).toBe(1);
    expect(m.writes()).toBe(writes + 1);

    store.setCallsign('Второй');
    const exported: unknown = saved(m);
    const m2 = memory();
    const other = new CareerStore(m2.storage, clock);
    expect(other.replaceProfile(exported)).toBe(true);
    expect(other.view.callsign).toBe('Второй');
    expect(other.view.meta.version).toBe(1);

    store.resetProfile();
    expect(store.view.callsign).toBe('');
    expect(store.view.credits).toBe(600);
    expect(saved(m).credits).toBe(600);
  });
});
