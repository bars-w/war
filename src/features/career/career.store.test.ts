import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CAREER_BACKUP_KEY,
  CAREER_PROFILE_KEY,
  CAREER_QUARANTINE_KEY,
  CareerStore,
  LEGACY_KIT_KEY,
  type CareerStorage,
  type CareerStoreStatus,
} from './career.store';
import { initial, rank } from './career';
import { COMPONENT_CREDIT_RATE, craftCost, pools, starters } from './meta';
import { rack } from '../arsenal/arsenal';
import { variantIds } from '../arsenal/variants';
import { getLevel } from '../arena/config';
import type { CareerProfileV4, SettlementState } from './career.types';

const NOW = Date.UTC(2026, 11, 27, 12, 0, 0);
const clock = { now: () => NOW };

interface Memory {
  readonly storage: CareerStorage;
  readonly data: Map<string, string>;
  readonly ops: string[];
  /** Successful writes to the primary key (backup/archive writes are counted separately). */
  writes(): number;
  backupWrites(): number;
  totalWrites(): number;
  failWrites(value: boolean): void;
  failKey(key: string, value: boolean): void;
  failRead(key: string, value: boolean): void;
}

function memory(initialData: Record<string, string> = {}): Memory {
  const data = new Map(Object.entries(initialData));
  const counts = new Map<string, number>();
  const failedKeys = new Set<string>();
  const failedReads = new Set<string>();
  const ops: string[] = [];
  let fail = false;
  return {
    storage: {
      getItem(key) {
        if (failedReads.has(key)) throw new Error('storage read failed: ' + key);
        return data.get(key) ?? null;
      },
      setItem(key, value) {
        if (fail || failedKeys.has(key)) {
          throw new Error(key === CAREER_PROFILE_KEY ? 'QuotaExceededError' : 'storage write failed: ' + key);
        }
        data.set(key, value);
        ops.push('set:' + key);
        counts.set(key, (counts.get(key) ?? 0) + 1);
      },
    },
    data,
    ops,
    writes: () => counts.get(CAREER_PROFILE_KEY) ?? 0,
    backupWrites: () => counts.get(CAREER_BACKUP_KEY) ?? 0,
    totalWrites: () => [...counts.values()].reduce((sum, n) => sum + n, 0),
    failWrites: (value) => {
      fail = value;
    },
    failKey: (key, value) => {
      if (value) failedKeys.add(key);
      else failedKeys.delete(key);
    },
    failRead: (key, value) => {
      if (value) failedReads.add(key);
      else failedReads.delete(key);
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

const RETIRED_META_KEYS = [
  'components',
  'daily',
  'weekly',
  'season',
  'seconds',
  'pity',
  'focus',
  'lastDrop',
] as const;

/** Add retired A5 fields to an otherwise valid meta payload to emulate an old save. */
function addLegacyMeta(meta: CareerProfileV4['meta']): void {
  Object.assign(meta as unknown as Record<string, unknown>, {
    components: 160,
    seconds: 2160,
    focus: 0,
    pity: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    daily: { id: 1, progress: [1, 3500, 12], claimed: [true, false, false] },
    weekly: { id: 1, progress: [12, 40000, 100], claimed: [false, true, false] },
    season: { id: 1, xp: 5000, claimed: [1, 5] },
    lastDrop: { id: 0, duplicate: false, components: 0 },
  });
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
    expect(view.meta.crystals).toBe(0);
    expect(view.meta.owned).toEqual(expect.arrayContaining([...starters]));
    for (const key of ['daily', 'weekly', 'season', 'seconds', 'pity', 'focus', 'lastDrop'])
      expect(Object.prototype.hasOwnProperty.call(view.meta, key)).toBe(false);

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

  it('never auto-overwrites invalid stored JSON, invalid shapes or future versions', () => {
    for (const broken of [
      '{broken',
      'null',
      '[]',
      JSON.stringify({ version: 3 }),
      JSON.stringify({ version: 4 }),
      JSON.stringify({ version: 99, callsign: 'Будущее' }),
    ]) {
      const m = memory({ [CAREER_PROFILE_KEY]: broken });
      const store = new CareerStore(m.storage, clock);
      expect(store.loadStatus).toBe('recovery-required');
      expect(store.status).toBe('recovery-required');
      expect(store.saved).toBe(false);
      expect(store.recovery?.sourceKey).toBe(CAREER_PROFILE_KEY);
      expect(store.recovery?.corruptRaw).toBe(broken);
      expect(store.recovery?.backupAvailable).toBe(false);
      expect(m.totalWrites()).toBe(0);
      expect(m.data.get(CAREER_PROFILE_KEY)).toBe(broken);
      expect(store.view.version).toBe(4);
      expect(store.view.levelId).toBe('ridge');
      expect(store.view.meta.version).toBe(1);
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

  it('buys, toggles and refuses unaffordable cosmetic paints without writing failures', () => {
    const m = memory();
    const store = new CareerStore(m.storage, clock);
    expect(store.shopItem(0)).toBe(false);
    expect(store.shopItem(10)).toBe(true);
    expect(store.view.credits).toBe(50);
    expect(store.view.owned).toContain(10);
    expect(store.view.equipped).toContain(10);
    expect(saved(m).owned).toContain(10);

    expect(store.shopItem(10)).toBe(true);
    expect(store.view.equipped).not.toContain(10);
    expect(store.view.credits).toBe(50);

    const writes = m.writes();
    expect(store.shopItem(11)).toBe(false);
    expect(store.toggleItem(11)).toBe(false);
    expect(store.toggleItem(99_999)).toBe(false);
    expect(m.writes()).toBe(writes);
    expect(store.view.owned).not.toContain(11);
  });

  it('crafts and equips weapon variants, persisting only successful changes', () => {
    const probeMemory = memory();
    const probe = new CareerStore(probeMemory.storage, clock);
    const shelf = rack(probe.view.kit);
    const family = pools.find((f) => f !== 9 && shelf.includes(f));
    if (family === undefined) throw new Error('no racked variant family');
    const target = variantIds[family]?.[3];
    if (target === undefined) throw new Error('no craftable variant');
    const cost = craftCost(target);
    if (cost === null) throw new Error('variant is not craftable');

    const m = memory({
      [CAREER_PROFILE_KEY]: seedRaw((p) => {
        p.credits = cost;
      }),
    });
    const store = new CareerStore(m.storage, clock);
    const slot = shelf.indexOf(family) + 1;
    expect(store.view.meta.owned).not.toContain(target);
    const writes = m.writes();

    expect(store.equipWeapon(target, slot)).toBe(false);
    expect(m.writes()).toBe(writes);

    expect(store.craftVariant(target)).toBe(true);
    expect(store.view.credits).toBe(0);
    expect(store.view.meta.owned).toContain(target);
    expect(Object.prototype.hasOwnProperty.call(store.view.meta, 'components')).toBe(false);
    expect(saved(m).credits).toBe(0);
    expect(saved(m).meta.owned).toContain(target);
    expect(m.writes()).toBe(writes + 1);

    const w2 = m.writes();
    expect(store.craftVariant(target)).toBe(false);
    expect(m.writes()).toBe(w2);

    expect(store.equipWeapon(target, slot)).toBe(true);
    expect(store.view.kit.models[family]).toBe(target);
    expect(saved(m).kit.models[family]).toBe(target);
    expect(m.writes()).toBe(w2 + 1);
  });
});

describe('CareerStore meta, trial and settlement commands', () => {
  it('does not expose retired contract, season, crate or focus store commands', () => {
    const store = new CareerStore(memory().storage, clock);
    for (const name of ['claimContract', 'claimBoardContract', 'claimSeasonTier', 'openCrate', 'setFocus'])
      expect(name in store).toBe(false);
  });

  it('converts legacy components to credits once and new match rewards mint neither components nor crystals', () => {
    const raw = seedRaw((p) => {
      p.meta.crystals = 50;
    });
    const legacy = JSON.parse(raw) as CareerProfileV4;
    addLegacyMeta(legacy.meta);
    const m = memory({ [CAREER_PROFILE_KEY]: JSON.stringify(legacy) });
    const store = new CareerStore(m.storage, clock);
    const convertedCredits = 600 + 160 * COMPONENT_CREDIT_RATE;
    expect(store.view.credits).toBe(convertedCredits);
    expect(store.view.meta.crystals).toBe(50);
    for (const key of RETIRED_META_KEYS)
      expect(Object.prototype.hasOwnProperty.call(store.view.meta, key)).toBe(false);

    const report = store.settleMatch({
      id: 77,
      mode: 3,
      gameType: 'team',
      score: [12, 4],
      kills: 3,
      shots: 20,
      hits: 10,
      damage: 800,
      heads: 0,
      builds: 0,
      deaths: 1,
      activeSeconds: 120,
      weaponUse: {},
      level: { id: 'ridge' },
      p: {
        h: 0,
        role: 0,
        friendly: 0,
        betrayals: 0,
        headKills: 0,
        guards: 0,
        assists: 1,
        carried: 0,
        delivered: 0,
      },
    });
    if (!report) throw new Error('match did not settle');
    expect(report.meta?.eligible).toBe(true);
    expect(report.xp).toBeGreaterThan(0);
    expect(report.credits).toBeGreaterThan(0);
    expect(Object.prototype.hasOwnProperty.call(report.meta, 'seasonXP')).toBe(false);

    const view = store.view;
    expect(view.credits).toBe(convertedCredits + report.credits);
    expect(view.meta.crystals).toBe(50);
    expect(view.meta.heroXP[0]).toBe(report.xp);
    const persisted = saved(m);
    expect(persisted.credits).toBe(convertedCredits + report.credits);
    expect(persisted.meta.crystals).toBe(50);
    for (const key of RETIRED_META_KEYS)
      expect(Object.prototype.hasOwnProperty.call(persisted.meta, key)).toBe(false);
  });

  it('loads an old profile with daily, weekly, season and crate fields without losing active progress', () => {
    const base = new CareerStore(memory().storage, clock);
    const report = base.settleMatch({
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
    });
    if (!report) throw new Error('seed match did not settle');
    const legacy = JSON.parse(JSON.stringify(base.view)) as CareerProfileV4;
    const weapon = variantIds[0]?.[1];
    if (weapon === undefined) throw new Error('missing crafted variant');
    legacy.callsign = 'Ветеран';
    legacy.credits = 4321;
    legacy.xp = 2450;
    legacy.hero = 0;
    legacy.role = 0;
    legacy.owned = [10];
    legacy.equipped = [10];
    legacy.campaign = {
      version: 1,
      completed: ['first-watch'],
      seen: ['sector07:entry', 'first-watch:intro'],
    };
    legacy.meta.crystals = 75;
    legacy.meta.heroXP[0] = 900;
    legacy.meta.owned.push(weapon);
    legacy.meta.mastery[weapon] = 240;
    legacy.kit.models[0] = weapon;
    legacy.classXP = [450, 0, 0, 0, 0];
    const training = legacy.training[0];
    if (!training) throw new Error('missing training row');
    training[0] = 1;
    const sites = getLevel('ridge').sites.length;
    const splits = Array.from({ length: sites }, (_, i) => (i + 1) * 1000);
    legacy.trials['ridge-0'] = splits;
    addLegacyMeta(legacy.meta);
    const raw = JSON.stringify(legacy);
    expect(raw).toContain('"components"');
    expect(raw).toContain('"daily"');
    expect(raw).toContain('"season"');
    expect(raw).toContain('"lastDrop"');

    const m = memory({ [CAREER_PROFILE_KEY]: raw });
    const store = new CareerStore(m.storage, clock);
    const view = store.view;
    const convertedCredits = 4321 + 160 * COMPONENT_CREDIT_RATE;
    expect(store.saved).toBe(true);
    expect(view.callsign).toBe('Ветеран');
    expect(view.credits).toBe(convertedCredits);
    expect(view.xp).toBe(2450);
    expect(view.campaign.completed).toEqual(['first-watch']);
    expect(view.campaign.seen).toEqual(['sector07:entry', 'first-watch:intro']);
    expect(view.owned).toEqual([10]);
    expect(view.equipped).toEqual([10]);
    expect(view.meta.crystals).toBe(75);
    expect(view.meta.heroXP[0]).toBe(900);
    expect(view.meta.owned).toContain(weapon);
    expect(view.meta.mastery[weapon]).toBe(240);
    expect(view.kit.models[0]).toBe(weapon);
    expect(view.classXP[0]).toBe(450);
    expect(view.training[0]?.[0]).toBe(1);
    expect(view.trials['ridge-0']).toEqual(splits);
    expect(view.stats.matches).toBe(1);
    expect(view.history[0]?.id).toBe(report.id);
    expect(view.history[0]?.credits).toBe(report.credits);
    for (const key of RETIRED_META_KEYS)
      expect(Object.prototype.hasOwnProperty.call(view.meta, key)).toBe(false);
    const persisted = saved(m);
    expect(persisted.credits).toBe(convertedCredits);
    expect(persisted.meta.owned).toContain(weapon);
    expect(persisted.meta.crystals).toBe(75);
    expect(persisted.campaign.completed).toEqual(['first-watch']);
    expect(persisted.trials['ridge-0']).toEqual(splits);
    for (const key of RETIRED_META_KEYS)
      expect(Object.prototype.hasOwnProperty.call(persisted.meta, key)).toBe(false);
    const storedRaw = m.data.get(CAREER_PROFILE_KEY);
    if (storedRaw === undefined) throw new Error('normalized profile was not saved');
    expect(storedRaw).not.toContain('"components"');
    // Reopening the normalized save must not convert or credit components a second time.
    const reopened = new CareerStore(m.storage, clock);
    expect(reopened.view.credits).toBe(convertedCredits);
    expect(reopened.view.meta.crystals).toBe(75);
    expect(Object.prototype.hasOwnProperty.call(reopened.view.meta, 'components')).toBe(false);
    expect(m.data.get(CAREER_PROFILE_KEY)).toBe(storedRaw);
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

describe('CareerStore save protection and recovery', () => {
  it('boots corrupt primary into a safe in-memory state and blocks every automatic write', () => {
    const corrupt = '{"version":4,"callsign":"broken"';
    const m = memory({ [CAREER_PROFILE_KEY]: corrupt });
    const store = new CareerStore(m.storage, clock);

    expect(store.loadStatus).toBe('recovery-required');
    expect(store.status).toBe('recovery-required');
    expect(store.saved).toBe(false);
    expect(store.recovery).toEqual({
      reason: 'corrupt',
      sourceKey: CAREER_PROFILE_KEY,
      corruptRaw: corrupt,
      backupAvailable: false,
    });
    expect(m.totalWrites()).toBe(0);
    expect(m.data.get(CAREER_PROFILE_KEY)).toBe(corrupt);
    expect(store.view.version).toBe(4);
    expect(store.view.meta.version).toBe(1);
    expect(store.view.callsign).toBe('');

    expect(store.setCallsign('Пилот')).toBe('Пилот');
    expect(store.setDifficulty(1)).toBe(true);
    expect(store.view.callsign).toBe('Пилот');
    expect(store.view.difficulty).toBe(1);
    expect(store.saved).toBe(false);
    expect(store.status).toBe('recovery-required');
    expect(m.totalWrites()).toBe(0);
    expect(m.data.get(CAREER_PROFILE_KEY)).toBe(corrupt);
    expect(m.data.has(CAREER_BACKUP_KEY)).toBe(false);
    expect(m.data.has(CAREER_QUARANTINE_KEY)).toBe(false);
  });

  it('does not touch a corrupt legacy profile or overwrite it with a migrated primary', () => {
    const corrupt = '{"version":13,"credits":';
    const m = memory({ 'sector07.career.v13': corrupt });
    const store = new CareerStore(m.storage, clock);

    expect(store.loadStatus).toBe('recovery-required');
    expect(store.recovery).toEqual({
      reason: 'corrupt',
      sourceKey: 'sector07.career.v13',
      corruptRaw: corrupt,
      backupAvailable: false,
    });
    expect(m.totalWrites()).toBe(0);
    expect(m.data.get('sector07.career.v13')).toBe(corrupt);
    expect(m.data.has(CAREER_PROFILE_KEY)).toBe(false);

    store.setCallsign('Пилот');
    expect(m.data.has(CAREER_PROFILE_KEY)).toBe(false);
    expect(m.data.get('sector07.career.v13')).toBe(corrupt);

    store.resetProfile();
    expect(store.saved).toBe(true);
    expect(store.status).toBe('saved');
    expect(m.data.get(CAREER_QUARANTINE_KEY)).toBe(corrupt);
    expect(m.data.get('sector07.career.v13')).toBe(corrupt);
    expect(saved(m).version).toBe(4);
    expect(saved(m).callsign).toBe('');
  });

  it('treats an unreadable legacy dock3kit value as recovery instead of silently replacing it', () => {
    const corrupt = '{not-a-kit';
    const m = memory({ [LEGACY_KIT_KEY]: corrupt });
    const store = new CareerStore(m.storage, clock);

    expect(store.loadStatus).toBe('recovery-required');
    expect(store.recovery).toEqual({
      reason: 'corrupt',
      sourceKey: LEGACY_KIT_KEY,
      corruptRaw: corrupt,
      backupAvailable: false,
    });
    expect(m.totalWrites()).toBe(0);
    expect(m.data.get(LEGACY_KIT_KEY)).toBe(corrupt);
    expect(m.data.has(CAREER_PROFILE_KEY)).toBe(false);
  });

  it('archives corrupt raw before an explicit new profile and picks up quarantined bytes on retry', () => {
    const corrupt = '{broken';
    const m = memory({ [CAREER_PROFILE_KEY]: corrupt });
    const store = new CareerStore(m.storage, clock);

    store.resetProfile();
    expect(store.saved).toBe(true);
    expect(store.status).toBe('saved');
    expect(store.loadStatus).toBe('ready');
    expect(store.recovery).toBeNull();
    expect(store.lastError).toBeNull();
    expect(m.data.get(CAREER_QUARANTINE_KEY)).toBe(corrupt);
    expect(saved(m).version).toBe(4);
    expect(saved(m).callsign).toBe('');
    expect(saved(m).credits).toBe(600);
    expect(m.ops).toEqual(['set:' + CAREER_QUARANTINE_KEY, 'set:' + CAREER_PROFILE_KEY]);

    // Normal saving resumes after resolution and rotates the new primary into the backup.
    store.setCallsign('Новый');
    expect(saved(m).callsign).toBe('Новый');
    expect(saved(m, CAREER_BACKUP_KEY).callsign).toBe('');
    expect(m.data.get(CAREER_QUARANTINE_KEY)).toBe(corrupt);
  });

  it('refuses to overwrite corrupt primary when the quarantine write fails, then retries safely', () => {
    const corrupt = '{broken';
    const m = memory({ [CAREER_PROFILE_KEY]: corrupt });
    const store = new CareerStore(m.storage, clock);
    m.failKey(CAREER_QUARANTINE_KEY, true);

    store.resetProfile();
    expect(store.saved).toBe(false);
    expect(store.status).toBe('recovery-required');
    expect(store.lastError?.code).toBe('archive-failed');
    expect(store.lastError?.key).toBe(CAREER_QUARANTINE_KEY);
    expect(store.recovery?.corruptRaw).toBe(corrupt);
    expect(m.data.get(CAREER_PROFILE_KEY)).toBe(corrupt);
    expect(m.data.has(CAREER_QUARANTINE_KEY)).toBe(false);
    expect(m.totalWrites()).toBe(0);

    m.failKey(CAREER_QUARANTINE_KEY, false);
    store.resetProfile();
    expect(store.saved).toBe(true);
    expect(store.status).toBe('saved');
    expect(store.lastError).toBeNull();
    expect(m.data.get(CAREER_QUARANTINE_KEY)).toBe(corrupt);
    expect(m.ops).toEqual(['set:' + CAREER_QUARANTINE_KEY, 'set:' + CAREER_PROFILE_KEY]);
    expect(saved(m).version).toBe(4);
    expect(saved(m).credits).toBe(600);
  });

  it('keeps corrupt primary intact when the archive succeeds but writing the new primary fails', () => {
    const corrupt = '{broken';
    const m = memory({ [CAREER_PROFILE_KEY]: corrupt });
    const store = new CareerStore(m.storage, clock);
    m.failKey(CAREER_PROFILE_KEY, true);

    store.resetProfile();
    expect(store.saved).toBe(false);
    expect(store.status).toBe('recovery-required');
    expect(store.lastError?.code).toBe('write-failed');
    expect(m.data.get(CAREER_PROFILE_KEY)).toBe(corrupt);
    expect(m.data.get(CAREER_QUARANTINE_KEY)).toBe(corrupt);
    expect(m.writes()).toBe(0);

    m.failKey(CAREER_PROFILE_KEY, false);
    store.resetProfile();
    expect(store.saved).toBe(true);
    expect(store.status).toBe('saved');
    expect(store.lastError).toBeNull();
    expect(saved(m).version).toBe(4);
    expect(m.data.get(CAREER_QUARANTINE_KEY)).toBe(corrupt);
  });

  it('rotates the previous valid primary into the backup before overwriting it', () => {
    const m = memory();
    const store = new CareerStore(m.storage, clock);
    const raw0 = m.data.get(CAREER_PROFILE_KEY);
    if (raw0 === undefined) throw new Error('primary key not written');
    expect(m.data.has(CAREER_BACKUP_KEY)).toBe(false);
    expect(m.backupWrites()).toBe(0);
    expect(raw0).not.toContain('\n');

    store.setCallsign('Пилот');
    const raw1 = m.data.get(CAREER_PROFILE_KEY);
    if (raw1 === undefined) throw new Error('primary key missing after save');
    expect(m.data.get(CAREER_BACKUP_KEY)).toBe(raw0);
    expect(m.ops.slice(-2)).toEqual(['set:' + CAREER_BACKUP_KEY, 'set:' + CAREER_PROFILE_KEY]);
    expect(raw1).toBe(JSON.stringify(saved(m)));
    expect(raw1).not.toContain('\n');
    expect(JSON.parse(m.data.get(CAREER_BACKUP_KEY) ?? 'null')).toEqual(saved(m, CAREER_BACKUP_KEY));
    expect(saved(m, CAREER_BACKUP_KEY).callsign).toBe('');
    expect(saved(m).callsign).toBe('Пилот');
    expect(m.backupWrites()).toBe(1);
    expect(m.writes()).toBe(2);

    store.setDifficulty(2);
    expect(m.data.get(CAREER_BACKUP_KEY)).toBe(raw1);
    expect(saved(m, CAREER_BACKUP_KEY).callsign).toBe('Пилот');
    expect(saved(m, CAREER_BACKUP_KEY).difficulty).toBe(0);
    expect(saved(m).difficulty).toBe(2);
    expect(saved(m).callsign).toBe('Пилот');
  });

  it('loads a canonical primary without rewriting it or rotating the backup', () => {
    const m = memory();
    const seed = new CareerStore(m.storage, clock);
    seed.setCallsign('Пилот');
    seed.setDifficulty(2);
    const raw = m.data.get(CAREER_PROFILE_KEY);
    if (raw === undefined) throw new Error('primary key missing');
    const backup = m.data.get(CAREER_BACKUP_KEY);

    const m2 = memory({ [CAREER_PROFILE_KEY]: raw, [CAREER_BACKUP_KEY]: backup ?? '' });
    const store = new CareerStore(m2.storage, clock);
    expect(store.loadStatus).toBe('ready');
    expect(store.status).toBe('saved');
    expect(store.saved).toBe(true);
    expect(store.view.callsign).toBe('Пилот');
    expect(store.view.difficulty).toBe(2);
    expect(m2.totalWrites()).toBe(0);
    expect(m2.data.get(CAREER_PROFILE_KEY)).toBe(raw);
  });

  it('offers a validated backup for explicit recovery without auto-restoring or auto-writing it', () => {
    const m = memory();
    const first = new CareerStore(m.storage, clock);
    first.setCallsign('Пилот');
    const raw1 = m.data.get(CAREER_PROFILE_KEY);
    if (raw1 === undefined) throw new Error('primary missing after first save');
    first.setDifficulty(2);
    expect(m.data.get(CAREER_BACKUP_KEY)).toBe(raw1);
    expect(saved(m, CAREER_BACKUP_KEY).callsign).toBe('Пилот');
    expect(saved(m, CAREER_BACKUP_KEY).difficulty).toBe(0);

    const corrupt = '{"version":4,"broken":';
    m.data.set(CAREER_PROFILE_KEY, corrupt);
    const writesBefore = m.totalWrites();
    const store = new CareerStore(m.storage, clock);

    expect(store.loadStatus).toBe('recovery-required');
    expect(store.status).toBe('recovery-required');
    expect(store.saved).toBe(false);
    expect(store.recovery).toEqual({
      reason: 'corrupt',
      sourceKey: CAREER_PROFILE_KEY,
      corruptRaw: corrupt,
      backupAvailable: true,
    });
    expect(store.view.callsign).toBe('');
    expect(m.totalWrites()).toBe(writesBefore);
    expect(m.data.get(CAREER_PROFILE_KEY)).toBe(corrupt);

    expect(store.restoreBackup()).toBe(true);
    expect(store.saved).toBe(true);
    expect(store.status).toBe('saved');
    expect(store.loadStatus).toBe('ready');
    expect(store.recovery).toBeNull();
    expect(store.lastError).toBeNull();
    expect(store.view.callsign).toBe('Пилот');
    expect(store.view.difficulty).toBe(0);
    expect(saved(m).callsign).toBe('Пилот');
    expect(saved(m).difficulty).toBe(0);
    expect(m.data.get(CAREER_QUARANTINE_KEY)).toBe(corrupt);
    expect(m.data.get(CAREER_BACKUP_KEY)).toBe(raw1);
    expect(m.ops.slice(-2)).toEqual(['set:' + CAREER_QUARANTINE_KEY, 'set:' + CAREER_PROFILE_KEY]);

    store.setCallsign('Ветеран');
    expect(saved(m).callsign).toBe('Ветеран');
    expect(saved(m, CAREER_BACKUP_KEY).callsign).toBe('Пилот');
  });

  it('offers a valid backup when the primary disappeared, without writing until restored', () => {
    const m = memory();
    const seed = new CareerStore(m.storage, clock);
    seed.setCallsign('Пилот');
    seed.setDifficulty(1);
    expect(m.data.has(CAREER_BACKUP_KEY)).toBe(true);
    m.data.delete(CAREER_PROFILE_KEY);
    const writesBefore = m.totalWrites();

    const store = new CareerStore(m.storage, clock);
    expect(store.loadStatus).toBe('recovery-required');
    expect(store.status).toBe('recovery-required');
    expect(store.saved).toBe(false);
    expect(store.recovery).toEqual({
      reason: 'missing-primary',
      sourceKey: CAREER_PROFILE_KEY,
      corruptRaw: null,
      backupAvailable: true,
    });
    expect(m.totalWrites()).toBe(writesBefore);
    expect(m.data.has(CAREER_PROFILE_KEY)).toBe(false);

    expect(store.restoreBackup()).toBe(true);
    expect(store.saved).toBe(true);
    expect(saved(m).callsign).toBe('Пилот');
    expect(saved(m).difficulty).toBe(0);
    expect(m.data.has(CAREER_QUARANTINE_KEY)).toBe(false);
    expect(saved(m, CAREER_BACKUP_KEY).callsign).toBe('Пилот');
  });

  it('rejects an invalid backup without touching primary or backup, and still boots fresh when only a backup is invalid', () => {
    for (const badBackup of ['{oops', JSON.stringify({ version: 3 }), JSON.stringify({ version: 4 })]) {
      const corrupt = '{primary';
      const m = memory({ [CAREER_PROFILE_KEY]: corrupt, [CAREER_BACKUP_KEY]: badBackup });
      const store = new CareerStore(m.storage, clock);

      expect(store.loadStatus).toBe('recovery-required');
      expect(store.recovery?.backupAvailable).toBe(false);
      expect(store.restoreBackup()).toBe(false);
      expect(store.saved).toBe(false);
      expect(store.status).toBe('recovery-required');
      expect(store.lastError?.code).toBe('invalid-backup');
      expect(store.lastError?.key).toBe(CAREER_BACKUP_KEY);
      expect(m.totalWrites()).toBe(0);
      expect(m.data.get(CAREER_PROFILE_KEY)).toBe(corrupt);
      expect(m.data.get(CAREER_BACKUP_KEY)).toBe(badBackup);
      expect(store.view.callsign).toBe('');
    }

    const m = memory({ [CAREER_BACKUP_KEY]: '{oops' });
    const store = new CareerStore(m.storage, clock);
    expect(store.loadStatus).toBe('ready');
    expect(store.status).toBe('saved');
    expect(store.saved).toBe(true);
    expect(saved(m).version).toBe(4);
    expect(m.data.get(CAREER_BACKUP_KEY)).toBe('{oops');
  });

  it('archives corrupt primary before an explicit import and rotates backups on ordinary imports', () => {
    const corrupt = '{broken';
    const m = memory({ [CAREER_PROFILE_KEY]: corrupt });
    const store = new CareerStore(m.storage, clock);

    expect(store.replaceProfile({ version: 3 })).toBe(false);
    expect(m.data.get(CAREER_PROFILE_KEY)).toBe(corrupt);
    expect(m.totalWrites()).toBe(0);
    expect(store.status).toBe('recovery-required');

    const imported = initial();
    imported.callsign = 'Импорт';
    imported.credits = 4321;
    const importedRaw: unknown = JSON.parse(JSON.stringify(imported));
    expect(store.replaceProfile(importedRaw)).toBe(true);
    expect(store.saved).toBe(true);
    expect(store.status).toBe('saved');
    expect(store.loadStatus).toBe('ready');
    expect(store.recovery).toBeNull();
    expect(saved(m).callsign).toBe('Импорт');
    expect(saved(m).credits).toBe(4321);
    expect(m.data.get(CAREER_QUARANTINE_KEY)).toBe(corrupt);
    expect(m.ops).toEqual(['set:' + CAREER_QUARANTINE_KEY, 'set:' + CAREER_PROFILE_KEY]);

    store.setCallsign('Второй');
    const previousPrimary = m.data.get(CAREER_PROFILE_KEY);
    if (previousPrimary === undefined) throw new Error('primary missing before normal import');
    const another = initial();
    another.callsign = 'Третий';
    another.credits = 777;
    expect(store.replaceProfile(JSON.parse(JSON.stringify(another)))).toBe(true);
    expect(saved(m).callsign).toBe('Третий');
    expect(saved(m).credits).toBe(777);
    expect(m.data.get(CAREER_BACKUP_KEY)).toBe(previousPrimary);
    expect(saved(m, CAREER_BACKUP_KEY).callsign).toBe('Второй');
    expect(m.data.get(CAREER_QUARANTINE_KEY)).toBe(corrupt);
  });

  it('keeps recovery unresolved when an import cannot be archived and then cannot be written', () => {
    const corrupt = '{broken';
    const m = memory({ [CAREER_PROFILE_KEY]: corrupt });
    const store = new CareerStore(m.storage, clock);
    const imported = initial();
    imported.callsign = 'Импорт';
    imported.credits = 1234;
    const importedRaw: unknown = JSON.parse(JSON.stringify(imported));

    m.failKey(CAREER_QUARANTINE_KEY, true);
    expect(store.replaceProfile(importedRaw)).toBe(true);
    expect(store.view.callsign).toBe('Импорт');
    expect(store.saved).toBe(false);
    expect(store.status).toBe('recovery-required');
    expect(store.lastError?.code).toBe('archive-failed');
    expect(m.data.get(CAREER_PROFILE_KEY)).toBe(corrupt);
    expect(m.totalWrites()).toBe(0);

    m.failKey(CAREER_QUARANTINE_KEY, false);
    m.failKey(CAREER_PROFILE_KEY, true);
    expect(store.replaceProfile(importedRaw)).toBe(true);
    expect(store.saved).toBe(false);
    expect(store.status).toBe('recovery-required');
    expect(store.lastError?.code).toBe('write-failed');
    expect(m.data.get(CAREER_PROFILE_KEY)).toBe(corrupt);
    expect(m.data.get(CAREER_QUARANTINE_KEY)).toBe(corrupt);
    expect(m.writes()).toBe(0);

    m.failKey(CAREER_PROFILE_KEY, false);
    expect(store.replaceProfile(importedRaw)).toBe(true);
    expect(store.saved).toBe(true);
    expect(store.status).toBe('saved');
    expect(store.lastError).toBeNull();
    expect(saved(m).callsign).toBe('Импорт');
    expect(saved(m).credits).toBe(1234);
    expect(m.data.get(CAREER_QUARANTINE_KEY)).toBe(corrupt);
  });

  it('boots in memory without writing when storage reads throw, then adopts the stored profile on explicit reload', () => {
    const validRaw = seedRaw((p) => {
      p.callsign = 'Ветеран';
    });
    const m = memory({ [CAREER_PROFILE_KEY]: validRaw });
    m.failRead(CAREER_PROFILE_KEY, true);

    const store = new CareerStore(m.storage, clock);
    expect(store.loadStatus).toBe('storage-unavailable');
    expect(store.status).toBe('storage-unavailable');
    expect(store.saved).toBe(false);
    expect(store.recovery).toBeNull();
    expect(store.lastError?.code).toBe('read-failed');
    expect(store.lastError?.key).toBe(CAREER_PROFILE_KEY);
    expect(store.view.version).toBe(4);
    expect(store.view.callsign).toBe('');
    expect(m.totalWrites()).toBe(0);
    expect(m.data.get(CAREER_PROFILE_KEY)).toBe(validRaw);

    expect(store.setCallsign('Локальный')).toBe('Локальный');
    expect(store.view.callsign).toBe('Локальный');
    expect(store.saved).toBe(false);
    expect(m.totalWrites()).toBe(0);
    expect(m.data.get(CAREER_PROFILE_KEY)).toBe(validRaw);

    m.failRead(CAREER_PROFILE_KEY, false);
    expect(store.reloadFromStorage()).toBe(true);
    expect(store.loadStatus).toBe('ready');
    expect(store.status).toBe('saved');
    expect(store.saved).toBe(true);
    expect(store.view.callsign).toBe('Ветеран');
    expect(store.lastError).toBeNull();
    expect(m.totalWrites()).toBe(0);

    store.setCallsign('После');
    expect(saved(m).callsign).toBe('После');
    expect(m.totalWrites()).toBe(2);
  });

  it('reports quota/write failures honestly without corrupting primary and retries on the next save', () => {
    const m = memory();
    const store = new CareerStore(m.storage, clock);
    const raw0 = m.data.get(CAREER_PROFILE_KEY);
    if (raw0 === undefined) throw new Error('primary key not written');
    m.failKey(CAREER_PROFILE_KEY, true);

    expect(store.setCallsign('Пилот')).toBe('Пилот');
    expect(store.view.callsign).toBe('Пилот');
    expect(store.saved).toBe(false);
    expect(store.status).toBe('write-failed');
    expect(store.lastError?.code).toBe('write-failed');
    expect(store.lastError?.key).toBe(CAREER_PROFILE_KEY);
    expect(m.data.get(CAREER_PROFILE_KEY)).toBe(raw0);
    expect(m.data.get(CAREER_BACKUP_KEY)).toBe(raw0);
    expect(saved(m, CAREER_BACKUP_KEY).callsign).toBe('');
    expect(m.writes()).toBe(1);

    expect(store.setDifficulty(1)).toBe(true);
    expect(store.status).toBe('write-failed');
    expect(store.saved).toBe(false);
    expect(m.data.get(CAREER_PROFILE_KEY)).toBe(raw0);
    expect(m.writes()).toBe(1);

    m.failKey(CAREER_PROFILE_KEY, false);
    expect(store.setGameType('survival')).toBe(true);
    expect(store.saved).toBe(true);
    expect(store.status).toBe('saved');
    expect(store.lastError).toBeNull();
    expect(saved(m).callsign).toBe('Пилот');
    expect(saved(m).difficulty).toBe(1);
    expect(saved(m).gameType).toBe('survival');
    expect(m.data.get(CAREER_BACKUP_KEY)).toBe(raw0);
    expect(m.writes()).toBe(2);
  });

  it('treats backup rotation as best-effort: primary still saves and the warning clears on the next rotation', () => {
    const m = memory();
    const store = new CareerStore(m.storage, clock);
    const raw0 = m.data.get(CAREER_PROFILE_KEY);
    if (raw0 === undefined) throw new Error('primary key not written');
    m.failKey(CAREER_BACKUP_KEY, true);

    store.setCallsign('Пилот');
    expect(store.saved).toBe(true);
    expect(store.status).toBe('saved');
    expect(store.lastError?.code).toBe('backup-failed');
    expect(store.lastError?.key).toBe(CAREER_BACKUP_KEY);
    expect(saved(m).callsign).toBe('Пилот');
    const raw1 = m.data.get(CAREER_PROFILE_KEY);
    if (raw1 === undefined) throw new Error('primary key missing after save');
    expect(raw1).not.toBe(raw0);
    expect(m.data.has(CAREER_BACKUP_KEY)).toBe(false);
    expect(m.backupWrites()).toBe(0);
    expect(m.writes()).toBe(2);

    m.failKey(CAREER_BACKUP_KEY, false);
    store.setDifficulty(1);
    expect(store.saved).toBe(true);
    expect(store.status).toBe('saved');
    expect(store.lastError).toBeNull();
    expect(m.data.get(CAREER_BACKUP_KEY)).toBe(raw1);
    expect(saved(m, CAREER_BACKUP_KEY).callsign).toBe('Пилот');
    expect(saved(m, CAREER_BACKUP_KEY).difficulty).toBe(0);
    expect(saved(m).difficulty).toBe(1);
  });

  it('refuses to clobber externally modified primary, reports conflict, and can adopt the stored profile explicitly', () => {
    const m = memory();
    const store = new CareerStore(m.storage, clock);
    const observed: CareerStoreStatus[] = [];
    const unsubscribe = store.subscribe((snapshot) => observed.push(snapshot.status));
    const raw0 = m.data.get(CAREER_PROFILE_KEY);
    if (raw0 === undefined) throw new Error('primary key not written');

    const external = JSON.parse(raw0) as CareerProfileV4;
    external.callsign = 'Другая';
    external.credits = 9999;
    const externalRaw = JSON.stringify(external);
    m.data.set(CAREER_PROFILE_KEY, externalRaw);
    const writesBefore = m.totalWrites();

    expect(store.setCallsign('Моя')).toBe('Моя');
    expect(store.view.callsign).toBe('Моя');
    expect(store.saved).toBe(false);
    expect(store.status).toBe('conflict');
    expect(store.conflict).toEqual({ key: CAREER_PROFILE_KEY, remoteRaw: externalRaw, expectedRaw: raw0 });
    expect(store.lastError?.code).toBe('conflict');
    expect(m.data.get(CAREER_PROFILE_KEY)).toBe(externalRaw);
    expect(m.totalWrites()).toBe(writesBefore);
    expect(m.data.has(CAREER_BACKUP_KEY)).toBe(false);
    expect(observed).toEqual(['conflict']);

    expect(store.setDifficulty(2)).toBe(true);
    expect(store.view.difficulty).toBe(2);
    expect(store.status).toBe('conflict');
    expect(store.saved).toBe(false);
    expect(m.data.get(CAREER_PROFILE_KEY)).toBe(externalRaw);
    expect(m.totalWrites()).toBe(writesBefore);

    expect(store.reloadFromStorage()).toBe(true);
    expect(store.loadStatus).toBe('ready');
    expect(store.status).toBe('saved');
    expect(store.saved).toBe(true);
    expect(store.conflict).toBeNull();
    expect(store.lastError).toBeNull();
    expect(store.view.callsign).toBe('Другая');
    expect(store.view.credits).toBe(9999);
    expect(store.view.difficulty).toBe(0);
    expect(m.data.get(CAREER_PROFILE_KEY)).toBe(externalRaw);
    expect(m.totalWrites()).toBe(writesBefore);
    expect(observed.at(-1)).toBe('saved');

    store.setCallsign('После');
    expect(saved(m).callsign).toBe('После');
    expect(saved(m).credits).toBe(9999);
    expect(m.data.get(CAREER_BACKUP_KEY)).toBe(externalRaw);
    expect(saved(m, CAREER_BACKUP_KEY).callsign).toBe('Другая');
    unsubscribe();
  });

  it('re-enters recovery when the externally accepted primary is corrupt', () => {
    const m = memory();
    const store = new CareerStore(m.storage, clock);
    const raw0 = m.data.get(CAREER_PROFILE_KEY);
    if (raw0 === undefined) throw new Error('primary key not written');
    const externalCorrupt = '{other-tab-corrupt';
    m.data.set(CAREER_PROFILE_KEY, externalCorrupt);

    store.setCallsign('Локально');
    expect(store.status).toBe('conflict');
    const writesBefore = m.totalWrites();
    expect(store.reloadFromStorage()).toBe(false);
    expect(store.loadStatus).toBe('recovery-required');
    expect(store.status).toBe('recovery-required');
    expect(store.conflict).toBeNull();
    expect(store.recovery?.corruptRaw).toBe(externalCorrupt);
    expect(m.data.get(CAREER_PROFILE_KEY)).toBe(externalCorrupt);
    expect(m.totalWrites()).toBe(writesBefore);
  });

  it('never overwrites a primary changed by another tab while recovery resolution is pending', () => {
    const corrupt = '{broken';
    const m = memory({ [CAREER_PROFILE_KEY]: corrupt });
    const store = new CareerStore(m.storage, clock);
    const externalRaw = seedRaw((p) => {
      p.callsign = 'Другая';
    });
    m.data.set(CAREER_PROFILE_KEY, externalRaw);
    const writesBefore = m.totalWrites();

    store.resetProfile();
    expect(store.saved).toBe(false);
    expect(store.status).toBe('conflict');
    expect(store.conflict?.remoteRaw).toBe(externalRaw);
    expect(m.data.get(CAREER_PROFILE_KEY)).toBe(externalRaw);
    expect(m.data.has(CAREER_QUARANTINE_KEY)).toBe(false);
    expect(m.totalWrites()).toBe(writesBefore);

    expect(store.reloadFromStorage()).toBe(true);
    expect(store.status).toBe('saved');
    expect(store.view.callsign).toBe('Другая');
    expect(m.data.get(CAREER_PROFILE_KEY)).toBe(externalRaw);
  });
});
