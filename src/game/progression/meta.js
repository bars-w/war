import { normalizeCareerArmory, classKit } from "../characters/classes.js";
import { permitsSlot } from "../equipment/access.js";
import { byId, arm, weaponSlot } from "../equipment/arsenal.js";
import { hardware } from "../equipment/equipment.js";
import { variantIds } from "../equipment/variants.js";

export const starters = variantIds.map((row) => row[0]);
export const pools = variantIds
  .map((row, i) => (row.length > 1 ? i : -1))
  .filter((i) => i >= 0);
export const allVariants = variantIds.flat();
export const SEASON_DAYS = 45;
export const SEASON_START = Date.UTC(2026, 11, 27);
export const SEASON_TIERS = 50;
export const TIER_XP = 500;
export const CRATE_SECONDS = 1080;
export const seasonId = (now) =>
  Math.max(0, Math.floor((now - SEASON_START) / (SEASON_DAYS * 86400000)));
const dayId = (now) => Math.floor(now / 86400000);
const weekId = (now) => Math.floor((dayId(now) + 3) / 7);
const int = (v, max = 1e9) =>
  Number.isSafeInteger(v) && v >= 0 && v <= max ? v : 0;
const unique = (list, allowed) =>
  Array.isArray(list)
    ? [...new Set(list.filter((v) => allowed.includes(v)))]
    : [];
const span = (xp, cap, first, slope) => {
  let level = 1,
    need = first;
  while (level < cap && xp >= need) {
    xp -= need;
    level++;
    need += slope;
  }
  return { level, current: level === cap ? need : xp, need };
};
export const accountRank = (p) => span(p.xp, 60, 200, 40);
export const heroRank = (p, h = p.hero) => span(p.meta.heroXP[h], 30, 180, 30);
export const masteryRank = (xp) => span(xp, 25, 120, 25);
export const seasonTier = (p) =>
  Math.min(SEASON_TIERS, Math.floor(p.meta.season.xp / TIER_XP));
export const daily = [
  ["На службу", "Завершить активный бой", "matches", 1, 120, 100],
  ["Точный расчёт", "Нанести урон", "damage", 3500, 100, 100],
  ["Слаженность", "Устранения и помощь команде", "contribution", 12, 140, 120],
];
export const weekly = [
  ["Боевой цикл", "Активные бои", "matches", 12, 600, 650],
  ["Линия огня", "Нанести урон", "damage", 40000, 500, 600],
  [
    "Командный игрок",
    "Устранения и помощь команде",
    "contribution",
    100,
    650,
    700,
  ],
];
const emptyBoard = (id) => ({
  id,
  progress: [0, 0, 0],
  claimed: [false, false, false],
});
const cleanBoard = (raw, id, defs) =>
  raw?.id === id
    ? {
        id,
        progress: defs.map((d, i) => int(raw.progress?.[i], d[3])),
        claimed: defs.map(
          (d, i) => raw.claimed?.[i] === true && raw.progress?.[i] >= d[3],
        ),
      }
    : emptyBoard(id);
export function rotate(p, now = Date.now()) {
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
export function enableMeta(p, raw = p.meta, now = Date.now()) {
  const old = raw?.version === 1 ? raw : null;
  const owned = [...new Set([...starters, ...unique(old?.owned, allVariants)])];
  const kits = [p.kit, p.custom, ...p.presets.map((x) => x?.kit)].filter(
    Boolean,
  );
  const legacyGear = old
    ? []
    : kits
        .flatMap((k) => Object.values(k.gear ?? {}))
        .filter((id) => hardware.has(id));
  p.meta = {
    version: 1,
    owned,
    components: int(old?.components),
    crystals: int(old?.crystals),
    seconds: int(old?.seconds, 179999999),
    focus: pools.includes(old?.focus) ? old.focus : 0,
    pity: variantIds.map((_, i) => int(old?.pity?.[i], 11)),
    heroXP: Array.from({ length: 4 }, (_, i) =>
      old
        ? int(old.heroXP?.[i])
        : Math.max(p.xp, 180 * p.skills[i].reduce((a, b) => a + b, 0)),
    ),
    mastery: Object.fromEntries(
      allVariants.map((id) => [id, int(old?.mastery?.[id])]),
    ),
    gearOwned: [
      ...new Set([
        ...legacyGear,
        ...unique(old?.gearOwned, [...hardware.keys()]),
      ]),
    ],
    latestMatch: int(old?.latestMatch, Number.MAX_SAFE_INTEGER),
    daily: cleanBoard(old?.daily, dayId(now), daily),
    weekly: cleanBoard(old?.weekly, weekId(now), weekly),
    season:
      old?.season?.id === seasonId(now)
        ? {
            id: seasonId(now),
            xp: int(old.season.xp, SEASON_TIERS * TIER_XP),
            claimed: unique(
              old.season.claimed,
              Array.from({ length: SEASON_TIERS }, (_, i) => i + 1),
            ).filter((t) => t <= Math.floor(old.season.xp / TIER_XP)),
          }
        : { id: seasonId(now), xp: 0, claimed: [] },
    lastDrop: allVariants.includes(old?.lastDrop?.id)
      ? {
          id: old.lastDrop.id,
          duplicate: old.lastDrop.duplicate === true,
          components: int(old.lastDrop.components, 100),
        }
      : null,
  };
  if (!old) {
    // Preserve spent hero points even if the old account XP curve differs.
    for (let i = 0; i < 4; i++)
      while (heroRank(p, i).level < p.skills[i].reduce((a, b) => a + b, 0))
        p.meta.heroXP[i] += 300;
    p.meta.latestMatch = Math.max(0, ...p.history.map((r) => r.id));
  }
  for (const k of kits) sanitizeKit(p, k);
  normalizeCareerArmory(p);
  return p;
}
export function sanitizeKit(p, kit = p.kit) {
  kit.models = starters.map((id, i) =>
    p.meta.owned.includes(kit.models?.[i]) &&
    weaponSlot(byId.get(kit.models[i])) === i
      ? kit.models[i]
      : id,
  );
  kit.gear = Object.fromEntries(
    Object.entries(kit.gear ?? {}).filter(([, id]) =>
      p.meta.gearOwned.includes(id),
    ),
  );
}
export function equipVariant(p, id, slot) {
  if (
    !p.meta.owned.includes(id) ||
    !byId.has(id) ||
    !permitsSlot(p.role, weaponSlot(byId.get(id)), slot)
  )
    return false;
  p.kit = classKit(p.kit, p.role);
  return arm(p.kit, id, slot);
}
export function gearPrice(id) {
  const g = hardware.get(id);
  if (!g) return null;
  const strength = Object.values(g.bonus).reduce(
    (a, v) => a + Math.max(0, v),
    0,
  );
  return 250 + 50 * Math.min(20, Math.floor(strength / 4));
}
export function acquireGear(p, id) {
  const g = hardware.get(id);
  if (!g || (g.role != null && g.role !== p.role)) return false;
  if (p.meta.gearOwned.includes(id)) return true;
  const price = gearPrice(id);
  if (price === null || p.credits < price) return false;
  p.credits -= price;
  p.meta.gearOwned.push(id);
  return true;
}
export const crateCount = (p) => Math.floor(p.meta.seconds / CRATE_SECONDS);
export function setFocus(p, family) {
  if (!pools.includes(family)) return false;
  p.meta.focus = family;
  return true;
}
export function openCrate(p, random = Math.random) {
  if (crateCount(p) < 1) return null;
  const m = p.meta,
    family = m.focus,
    ids = variantIds[family];
  if (!pools.includes(family)) return null;
  const owned = m.owned,
    roll = Math.max(0, Math.min(0.999999, random()));
  let id;
  if (family === 9) {
    const missing = ids.slice(1).filter((v) => !owned.includes(v));
    const pool = missing.length ? missing : ids.slice(1);
    id = pool[Math.floor(roll * pool.length)];
  } else {
    const fire = ids[3];
    if ((m.pity[family] >= 11 && !owned.includes(fire)) || roll >= 0.96)
      id = fire;
    else {
      const choice = roll < 0.48 ? ids[1] : ids[2];
      const other = choice === ids[1] ? ids[2] : ids[1];
      id = owned.includes(choice) && !owned.includes(other) ? other : choice;
    }
    m.pity[family] =
      id === fire || owned.includes(fire)
        ? 0
        : Math.min(11, m.pity[family] + 1);
  }
  const duplicate = owned.includes(id),
    components = duplicate ? (family !== 9 && id === ids[3] ? 100 : 40) : 0;
  m.seconds -= CRATE_SECONDS;
  if (duplicate) m.components += components;
  else owned.push(id);
  return (m.lastDrop = { id, duplicate, components });
}
export function craftCost(id) {
  const family = variantIds.findIndex((row) => row.includes(id));
  if (family < 0) return null;
  const index = variantIds[family].indexOf(id);
  return index === 0 || (family !== 9 && index === 3)
    ? null
    : family === 9
      ? 200
      : 160;
}
export function craft(p, id) {
  const cost = craftCost(id);
  if (cost === null || p.meta.owned.includes(id) || p.meta.components < cost)
    return false;
  p.meta.components -= cost;
  p.meta.owned.push(id);
  return true;
}
export function contractClaim(p, type, index, now = Date.now()) {
  rotate(p, now);
  const defs = type === "daily" ? daily : type === "weekly" ? weekly : null;
  if (!defs?.[index]) return false;
  const b = p.meta[type],
    d = defs[index];
  if (b.claimed[index] || b.progress[index] < d[3]) return false;
  b.claimed[index] = true;
  p.credits += d[4];
  addSeason(p, d[5]);
  return true;
}
function addSeason(p, xp) {
  p.meta.season.xp = Math.min(SEASON_TIERS * TIER_XP, p.meta.season.xp + xp);
}
export function tierReward(tier) {
  if (!Number.isInteger(tier) || tier < 1 || tier > SEASON_TIERS) return null;
  return tier % 10 === 0
    ? { kind: "crystals", amount: 25 }
    : tier % 5 === 0
      ? { kind: "components", amount: 40 }
      : { kind: "credits", amount: 80 + Math.floor(tier / 5) * 10 };
}
export function claimTier(p, tier, now = Date.now()) {
  rotate(p, now);
  const r = tierReward(tier);
  if (!r || tier > seasonTier(p) || p.meta.season.claimed.includes(tier))
    return false;
  p.meta.season.claimed.push(tier);
  if (r.kind === "credits") p.credits += r.amount;
  else p.meta[r.kind] += r.amount;
  return true;
}
// Real-money purchases/ad rewards are intentionally not emulated in local storage.
export function rewardMatch(p, state, r, legacyXP, now = Date.now()) {
  rotate(p, now);
  const m = p.meta;
  if (state.id <= m.latestMatch) return null;
  m.latestMatch = state.id;
  const seconds = Math.min(
    900,
    Math.max(0, Math.floor(state.activeSeconds ?? 0)),
  );
  const contribution = Math.min(
    100,
    r.kills + Math.floor(r.support / 150) + r.captures + r.builds + r.assists,
  );
  const eligible =
    state.gameType !== "duel" &&
    seconds >= 30 &&
    (r.damage >= 100 || contribution > 0 || r.delivered > 0);
  if (!eligible)
    return {
      xp: 0,
      credits: 0,
      seasonXP: 0,
      activeSeconds: 0,
      eligible: false,
      masteryXP: 0,
    };
  const xp = Math.min(
    1000,
    Math.round((legacyXP + seconds * 0.55) * Math.min(1, seconds / 90)),
  );
  const credits = Math.min(
    500,
    Math.round(
      (40 +
        seconds * 0.4 +
        r.wins * 55 +
        r.kills * 8 +
        r.captures * 12 +
        r.support / 120) *
        Math.min(1, seconds / 90),
    ),
  );
  const seasonXP = Math.min(
    350,
    Math.round(seconds * 0.65 + contribution * 3 + r.wins * 35),
  );
  m.heroXP[r.hero] += xp;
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
      m.mastery[id] += v;
      masteryXP += v;
    }
  for (const [type, defs] of [
    ["daily", daily],
    ["weekly", weekly],
  ])
    defs.forEach(
      (d, i) =>
        (m[type].progress[i] = Math.min(
          d[3],
          m[type].progress[i] +
            (d[2] === "contribution" ? contribution : (r[d[2]] ?? 0)),
        )),
    );
  return {
    xp,
    credits,
    seasonXP,
    activeSeconds: seconds,
    eligible: true,
    masteryXP,
  };
}
