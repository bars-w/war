import { normalizeCareerArmory, classKit } from '../roster/classes';
import { permitsSlot } from '../arsenal/access';
import { byId, arm, weaponSlot } from '../arsenal/arsenal';
import { variantIds } from '../arsenal/variants';
import type { Loadout } from '../../data/data';
import type {
  CareerMetaV1,
  CareerProfileV4,
  MatchMetaReward,
  PlayerProfileV4,
  RankProgress,
  RewardMatchInput,
  RewardMatchState,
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
/** Retired crafting components are converted to credits once during migration. */
export const COMPONENT_CREDIT_RATE = 10;
const MAX_CREDITS = 1_000_000_000;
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

// One-time migration preserves old skill purchases, owned weapon variants,
// mastery and crystals. Legacy components become credits at COMPONENT_CREDIT_RATE;
// retired equipment, contract, crate and season fields are dropped from the
// normalized profile, so saving it again never repeats the conversion.
export function enableMeta(p: PlayerProfileV4, raw: unknown, _now?: number): CareerProfileV4 {
  const old = isRecord(raw) && raw.version === 1 ? raw : null;
  const owned = [...new Set([...starters, ...unique(old?.owned, allVariants)])];
  const kits = [p.kit, p.custom, ...p.presets.map((x) => x?.kit)].filter((kit): kit is Loadout =>
    Boolean(kit),
  );
  const mastery: Record<number, number> = {};
  for (const id of allVariants) mastery[id] = int(fieldAt(old?.mastery, id));
  p.credits = Math.min(MAX_CREDITS, p.credits + int(old?.components) * COMPONENT_CREDIT_RATE);
  const meta: CareerMetaV1 = {
    version: 1,
    owned,
    crystals: p.commerce ? p.commerce.accounts.premium.balance : int(old?.crystals),
    heroXP: Array.from({ length: 4 }, (_, i) =>
      old ? int(itemAt(old.heroXP, i)) : Math.max(p.xp, 180 * (p.skills[i]?.reduce((a, b) => a + b, 0) ?? 0)),
    ),
    mastery,
    latestMatch: int(old?.latestMatch, Number.MAX_SAFE_INTEGER),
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
}

export function equipVariant(p: CareerProfileV4, id: number, slot: number): boolean {
  const weapon = byId.get(id);
  if (!weapon || !p.meta.owned.includes(id) || !permitsSlot(p.role, weaponSlot(weapon), slot)) return false;
  p.kit = classKit(p.kit, p.role);
  return arm(p.kit, id, slot);
}

/** Credits price for every non-starter variant; null for starter or unknown IDs. */
export function craftCost(id: number): number | null {
  const family = variantIds.findIndex((row) => row.includes(id));
  if (family < 0) return null;
  const row = variantIds[family];
  if (!row) return null;
  const index = row.indexOf(id);
  if (index <= 0) return null;
  if (family === 9) return 400 + index * 50;
  return index === 1 ? 450 : index === 2 ? 500 : index === 3 ? 700 : null;
}

export function craft(p: CareerProfileV4, id: number): boolean {
  const cost = craftCost(id);
  if (cost === null || p.meta.owned.includes(id) || p.credits < cost) return false;
  p.credits -= cost;
  p.meta.owned.push(id);
  return true;
}

// Real-money purchases/ad rewards are intentionally not emulated in local storage.
export function rewardMatch(
  p: CareerProfileV4,
  state: RewardMatchState,
  r: RewardMatchInput,
  legacyXP: number,
  _now: number,
): MatchMetaReward | null {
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
  m.heroXP[r.hero] = (m.heroXP[r.hero] ?? 0) + xp;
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
  return {
    xp,
    credits,
    activeSeconds: seconds,
    eligible: true,
    masteryXP,
  };
}
