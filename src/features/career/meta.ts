import { normalizeCareerArmory, classKit } from '../roster/classes';
import { permitsSlot } from '../arsenal/access';
import { byId, arm, weaponSlot } from '../arsenal/arsenal';
import { hardware } from '../arsenal/equipment';
import { variantIds } from '../arsenal/variants';
import type { Loadout } from '../../data/data';
import type {
  BoardDefinition,
  BoardType,
  CareerBoard,
  CareerMetaV1,
  CareerProfileV4,
  CrateDrop,
  MatchMetaReward,
  PlayerProfileV4,
  RankProgress,
  RewardMatchInput,
  RewardMatchState,
  TierReward,
} from './career.types';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;
const isUnknownArray = (value: unknown): value is readonly unknown[] => Array.isArray(value);
const fieldAt = (value: unknown, key: string | number): unknown =>
  isRecord(value) ? value[String(key)] : undefined;
const itemAt = (value: unknown, index: number): unknown => (isUnknownArray(value) ? value[index] : undefined);

export const starters: number[] = variantIds
  .map((row) => row[0])
  .filter((id): id is number => id !== undefined);
export const pools: number[] = variantIds.map((row, i) => (row.length > 1 ? i : -1)).filter((i) => i >= 0);
export const allVariants: number[] = variantIds.flat();
export const SEASON_DAYS = 45;
export const SEASON_START = Date.UTC(2026, 11, 27);
export const SEASON_TIERS = 50;
export const TIER_XP = 500;
export const CRATE_SECONDS = 1080;
export const seasonId = (now: number): number =>
  Math.max(0, Math.floor((now - SEASON_START) / (SEASON_DAYS * 86400000)));
const dayId = (now: number): number => Math.floor(now / 86400000);
const weekId = (now: number): number => Math.floor((dayId(now) + 3) / 7);
const int = (v: unknown, max = 1e9): number =>
  typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 && v <= max ? v : 0;
const unique = (list: unknown, allowed: readonly number[]): number[] =>
  isUnknownArray(list)
    ? [...new Set(list.filter((v): v is number => typeof v === 'number' && allowed.includes(v)))]
    : [];
const span = (xp: number, cap: number, first: number, slope: number): RankProgress => {
  let level = 1,
    need = first;
  while (level < cap && xp >= need) {
    xp -= need;
    level++;
    need += slope;
  }
  return { level, current: level === cap ? need : xp, need };
};
export const accountRank = (p: PlayerProfileV4): RankProgress => span(p.xp, 60, 200, 40);
/** Narrow a profile once its meta migration has run; the same object is returned. */
export function requireCareerProfile(p: PlayerProfileV4): CareerProfileV4 {
  const meta = p.meta;
  if (!meta) throw new Error('Career meta is not enabled');
  return Object.assign(p, { meta });
}
export const heroRank = (p: CareerProfileV4, h = p.hero): RankProgress =>
  span(p.meta.heroXP[h] ?? 0, 30, 180, 30);
export const masteryRank = (xp: number): RankProgress => span(xp, 25, 120, 25);
export const seasonTier = (p: CareerProfileV4): number =>
  Math.min(SEASON_TIERS, Math.floor(p.meta.season.xp / TIER_XP));
export const daily: readonly BoardDefinition[] = [
  ['На службу', 'Завершить активный бой', 'matches', 1, 120, 100],
  ['Точный расчёт', 'Нанести урон', 'damage', 3500, 100, 100],
  ['Слаженность', 'Устранения и помощь команде', 'contribution', 12, 140, 120],
];
export const weekly: readonly BoardDefinition[] = [
  ['Боевой цикл', 'Активные бои', 'matches', 12, 600, 650],
  ['Линия огня', 'Нанести урон', 'damage', 40000, 500, 600],
  ['Командный игрок', 'Устранения и помощь команде', 'contribution', 100, 650, 700],
];
const emptyBoard = (id: number): CareerBoard => ({
  id,
  progress: [0, 0, 0],
  claimed: [false, false, false],
});
const cleanBoard = (raw: unknown, id: number, defs: readonly BoardDefinition[]): CareerBoard => {
  if (!isRecord(raw) || raw.id !== id) return emptyBoard(id);
  const progress = isUnknownArray(raw.progress) ? raw.progress : [];
  const claimed = isUnknownArray(raw.claimed) ? raw.claimed : [];
  return {
    id,
    progress: defs.map((d, i) => int(progress[i], d[3])),
    claimed: defs.map((d, i) => claimed[i] === true && Number(progress[i]) >= d[3]),
  };
};

export function rotate(p: CareerProfileV4, now: number): void {
  const m = p.meta;
  const day = dayId(now),
    week = weekId(now),
    season = seasonId(now);
  if (m.daily.id < day) m.daily = emptyBoard(day);
  if (m.weekly.id < week) m.weekly = emptyBoard(week);
  if (m.season.id < season) m.season = { id: season, xp: 0, claimed: [] };
}

// One-time migration preserves credits, old skill purchases and valid equipped
// gear; arbitrary legacy weapon IDs map to the fixed baseline of their family.
export function enableMeta(p: PlayerProfileV4, raw: unknown, now: number): CareerProfileV4 {
  const old = isRecord(raw) && raw.version === 1 ? raw : null;
  const owned = [...new Set([...starters, ...unique(old?.owned, allVariants)])];
  const kits = [p.kit, p.custom, ...p.presets.map((x) => x?.kit)].filter((kit): kit is Loadout =>
    Boolean(kit),
  );
  const legacyGear = old
    ? []
    : kits.flatMap((k) => Object.values(k.gear ?? {})).filter((id) => hardware.has(id));
  const currentSeason = seasonId(now);
  const oldSeason = isRecord(old?.season) ? old.season : null;
  const oldSeasonXp = oldSeason?.xp;
  const oldDrop = isRecord(old?.lastDrop) ? old.lastDrop : null;
  const oldDropId = oldDrop?.id;
  const oldFocus = old?.focus;
  const mastery: Record<number, number> = {};
  for (const id of allVariants) mastery[id] = int(fieldAt(old?.mastery, id));
  const meta: CareerMetaV1 = {
    version: 1,
    owned,
    components: int(old?.components),
    crystals: int(old?.crystals),
    seconds: int(old?.seconds, 179999999),
    focus: typeof oldFocus === 'number' && pools.includes(oldFocus) ? oldFocus : 0,
    pity: variantIds.map((_, i) => int(itemAt(old?.pity, i), 11)),
    heroXP: Array.from({ length: 4 }, (_, i) =>
      old ? int(itemAt(old.heroXP, i)) : Math.max(p.xp, 180 * (p.skills[i]?.reduce((a, b) => a + b, 0) ?? 0)),
    ),
    mastery,
    gearOwned: [...new Set([...legacyGear, ...unique(old?.gearOwned, [...hardware.keys()])])],
    latestMatch: int(old?.latestMatch, Number.MAX_SAFE_INTEGER),
    daily: cleanBoard(old?.daily, dayId(now), daily),
    weekly: cleanBoard(old?.weekly, weekId(now), weekly),
    season:
      oldSeason?.id === currentSeason
        ? {
            id: currentSeason,
            xp: int(oldSeasonXp, SEASON_TIERS * TIER_XP),
            claimed: unique(
              oldSeason?.claimed,
              Array.from({ length: SEASON_TIERS }, (_, i) => i + 1),
            ).filter((t) => t <= Math.floor(Number(oldSeasonXp) / TIER_XP)),
          }
        : { id: currentSeason, xp: 0, claimed: [] },
    lastDrop:
      typeof oldDropId === 'number' && allVariants.includes(oldDropId)
        ? {
            id: oldDropId,
            duplicate: oldDrop?.duplicate === true,
            components: int(oldDrop?.components, 100),
          }
        : null,
  };
  p.meta = meta;
  const profile = requireCareerProfile(p);
  if (!old) {
    // Preserve spent hero points even if the old account XP curve differs.
    for (let i = 0; i < 4; i++)
      while (heroRank(profile, i).level < (p.skills[i]?.reduce((a, b) => a + b, 0) ?? 0))
        meta.heroXP[i] = (meta.heroXP[i] ?? 0) + 300;
    meta.latestMatch = Math.max(0, ...p.history.map((r) => r.id));
  }
  for (const k of kits) sanitizeKit(profile, k);
  normalizeCareerArmory(profile);
  return profile;
}

export function sanitizeKit(p: CareerProfileV4, kit: Loadout = p.kit): void {
  kit.models = starters.map((id, i) => {
    const selected = kit.models[i];
    if (selected !== undefined && p.meta.owned.includes(selected)) {
      const weapon = byId.get(selected);
      if (weapon !== undefined && weaponSlot(weapon) === i) return selected;
    }
    return id;
  });
  kit.gear = Object.fromEntries(
    Object.entries(kit.gear ?? {}).filter(([, id]) => p.meta.gearOwned.includes(id)),
  );
}

export function equipVariant(p: CareerProfileV4, id: number, slot: number): boolean {
  const weapon = byId.get(id);
  if (!weapon || !p.meta.owned.includes(id) || !permitsSlot(p.role, weaponSlot(weapon), slot)) return false;
  p.kit = classKit(p.kit, p.role);
  return arm(p.kit, id, slot);
}

export function gearPrice(id: number): number | null {
  const g = hardware.get(id);
  if (!g) return null;
  const strength = Object.values(g.bonus).reduce((a, v) => a + Math.max(0, v ?? 0), 0);
  return 250 + 50 * Math.min(20, Math.floor(strength / 4));
}

export function acquireGear(p: CareerProfileV4, id: number): boolean {
  const g = hardware.get(id);
  if (!g || (g.role !== undefined && g.role !== p.role)) return false;
  if (p.meta.gearOwned.includes(id)) return true;
  const price = gearPrice(id);
  if (price === null || p.credits < price) return false;
  p.credits -= price;
  p.meta.gearOwned.push(id);
  return true;
}

export const crateCount = (p: CareerProfileV4): number => Math.floor(p.meta.seconds / CRATE_SECONDS);

export function setFocus(p: CareerProfileV4, family: number): boolean {
  if (!pools.includes(family)) return false;
  p.meta.focus = family;
  return true;
}

export function openCrate(p: CareerProfileV4, random: () => number): CrateDrop | null {
  if (crateCount(p) < 1) return null;
  const m = p.meta,
    family = m.focus,
    ids = variantIds[family];
  if (!ids || !pools.includes(family)) return null;
  const owned = m.owned,
    roll = Math.max(0, Math.min(0.999999, random()));
  let id: number;
  if (family === 9) {
    const missing = ids.slice(1).filter((v) => !owned.includes(v));
    const pool = missing.length ? missing : ids.slice(1);
    const picked = pool[Math.floor(roll * pool.length)];
    if (picked === undefined) return null;
    id = picked;
  } else {
    const fire = ids[3];
    if (fire === undefined) return null;
    if (((m.pity[family] ?? 0) >= 11 && !owned.includes(fire)) || roll >= 0.96) id = fire;
    else {
      const choice = roll < 0.48 ? ids[1] : ids[2];
      const other = choice === ids[1] ? ids[2] : ids[1];
      if (choice === undefined || other === undefined) return null;
      id = owned.includes(choice) && !owned.includes(other) ? other : choice;
    }
    m.pity[family] = id === fire || owned.includes(fire) ? 0 : Math.min(11, (m.pity[family] ?? 0) + 1);
  }
  const duplicate = owned.includes(id),
    components = duplicate ? (family !== 9 && id === ids[3] ? 100 : 40) : 0;
  m.seconds -= CRATE_SECONDS;
  if (duplicate) m.components += components;
  else owned.push(id);
  const drop: CrateDrop = { id, duplicate, components };
  m.lastDrop = drop;
  return drop;
}

export function craftCost(id: number): number | null {
  const family = variantIds.findIndex((row) => row.includes(id));
  if (family < 0) return null;
  const row = variantIds[family];
  if (!row) return null;
  const index = row.indexOf(id);
  return index === 0 || (family !== 9 && index === 3) ? null : family === 9 ? 200 : 160;
}

export function craft(p: CareerProfileV4, id: number): boolean {
  const cost = craftCost(id);
  if (cost === null || p.meta.owned.includes(id) || p.meta.components < cost) return false;
  p.meta.components -= cost;
  p.meta.owned.push(id);
  return true;
}

export function contractClaim(p: CareerProfileV4, type: BoardType, index: number, now: number): boolean {
  rotate(p, now);
  const defs: readonly BoardDefinition[] | null =
    type === 'daily' ? daily : type === 'weekly' ? weekly : null;
  if (!defs) return false;
  const b = p.meta[type],
    d = defs[index];
  if (!d || b.claimed[index] || (b.progress[index] ?? 0) < d[3]) return false;
  b.claimed[index] = true;
  p.credits += d[4];
  addSeason(p, d[5]);
  return true;
}

function addSeason(p: CareerProfileV4, xp: number): void {
  p.meta.season.xp = Math.min(SEASON_TIERS * TIER_XP, p.meta.season.xp + xp);
}

export function tierReward(tier: number): TierReward | null {
  if (!Number.isInteger(tier) || tier < 1 || tier > SEASON_TIERS) return null;
  return tier % 10 === 0
    ? { kind: 'crystals', amount: 25 }
    : tier % 5 === 0
      ? { kind: 'components', amount: 40 }
      : { kind: 'credits', amount: 80 + Math.floor(tier / 5) * 10 };
}

export function claimTier(p: CareerProfileV4, tier: number, now: number): boolean {
  rotate(p, now);
  const r = tierReward(tier);
  if (!r || tier > seasonTier(p) || p.meta.season.claimed.includes(tier)) return false;
  p.meta.season.claimed.push(tier);
  if (r.kind === 'credits') p.credits += r.amount;
  else p.meta[r.kind] += r.amount;
  return true;
}

// Real-money purchases/ad rewards are intentionally not emulated in local storage.
export function rewardMatch(
  p: CareerProfileV4,
  state: RewardMatchState,
  r: RewardMatchInput,
  legacyXP: number,
  now: number,
): MatchMetaReward | null {
  rotate(p, now);
  const m = p.meta;
  const matchId = state.id;
  if (matchId === undefined || matchId <= m.latestMatch) return null;
  m.latestMatch = matchId;
  const seconds = Math.min(900, Math.max(0, Math.floor(state.activeSeconds ?? 0)));
  const contribution = Math.min(
    100,
    r.kills + Math.floor(r.support / 150) + r.captures + r.builds + r.assists,
  );
  const eligible =
    state.gameType !== 'duel' && seconds >= 30 && (r.damage >= 100 || contribution > 0 || r.delivered > 0);
  if (!eligible)
    return {
      xp: 0,
      credits: 0,
      seasonXP: 0,
      activeSeconds: 0,
      eligible: false,
      masteryXP: 0,
    };
  const xp = Math.min(1000, Math.round((legacyXP + seconds * 0.55) * Math.min(1, seconds / 90)));
  const credits = Math.min(
    500,
    Math.round(
      (40 + seconds * 0.4 + r.wins * 55 + r.kills * 8 + r.captures * 12 + r.support / 120) *
        Math.min(1, seconds / 90),
    ),
  );
  const seasonXP = Math.min(350, Math.round(seconds * 0.65 + contribution * 3 + r.wins * 35));
  m.heroXP[r.hero] = (m.heroXP[r.hero] ?? 0) + xp;
  m.seconds += seconds;
  addSeason(p, seasonXP);
  let masteryXP = 0;
  const usage = Object.entries(state.weaponUse ?? {}).filter(
    ([id, n]) => m.owned.includes(+id) && Number.isFinite(n) && n > 0,
  );
  const total = usage.reduce((a, [, n]) => a + n, 0);
  if (total)
    for (const [id, n] of usage) {
      const v = Math.floor((xp * n) / total);
      m.mastery[+id] = (m.mastery[+id] ?? 0) + v;
      masteryXP += v;
    }
  for (const [type, defs] of [
    ['daily', daily],
    ['weekly', weekly],
  ] as const)
    defs.forEach((d, i) => {
      const key = d[2];
      const gain = key === 'contribution' ? contribution : (r[key] ?? 0);
      const board = m[type];
      board.progress[i] = Math.min(d[3], (board.progress[i] ?? 0) + gain);
    });
  return {
    xp,
    credits,
    seasonXP,
    activeSeconds: seconds,
    eligible: true,
    masteryXP,
  };
}
