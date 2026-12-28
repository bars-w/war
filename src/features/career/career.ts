import { accountRank, heroRank, enableMeta, rewardMatch, sanitizeKit, requireCareerProfile } from './meta';
import { readTrials } from '../battle/modes/trial';
import { equipmentStats } from '../arsenal/equipment';
import { experience, tierOf } from './experience';
import { learn, trainingStats } from '../roster/schools';
import { getLevel } from '../arena/config';
import { loadout, vitality, protection, pace } from '../../data/data';
import {
  FREE,
  allowed,
  fits,
  activeRole,
  classArmor,
  roles,
  chooseRole,
  classKit,
  careerRole,
  normalizeCareerArmory,
} from '../roster/classes';
import { TEAM, DOMINATION, normalizeMode, rules } from '../battle/modes/domination';
import { emptyCampaignProgress, sanitizeCampaign } from '../campaign/campaign';
import type { Loadout, LoadoutOptions } from '../../data/data';
import type {
  AdditionalStatKey,
  CareerSpec,
  CareerStatKey,
  CareerStats,
  CatalogEntry,
  ContractDefinition,
  ContractProgress,
  Difficulty,
  MatchReport,
  PerkEntry,
  PlayerProfileV4,
  RankProgress,
  SettlementPlayer,
  SettlementState,
} from './career.types';
export { weaponDamage, reloadScale } from '../arsenal/combat-stats';

// Combat bonuses are snapshotted at deployment. Profiles and currency never enter simulation.
export const branches: readonly string[] = ['Выживание', 'Мобильность', 'Огневая подготовка', 'Инженерия'];
export const perks: readonly PerkEntry[] = [
  ['Закалка', 'Здоровье +12', 'heart'],
  ['Конденсатор', 'Щит +10', 'shield'],
  ['Спринт', 'Скорость +3%', 'speed'],
  ['Манёвр', 'Способность бойца', 'bolt'],
  ['Смена магазина', 'Время перезарядки −4%', 'reload'],
  ['Баллистика', 'Урон оружия +3%', 'aim'],
  ['Контроллер', 'Откат наручного устройства −5%', 'watch'],
  ['Автоматика', 'Откат установки −6%', 'gear'],
];
export const mobility: readonly PerkEntry[] = [
  ['Форсаж', 'Расход топлива ранца −6%', 'jet'],
  ['Акробатика', 'Второй прыжок и толчок от стены +4%', 'leap'],
  ['Бросок', 'Расход энергии на рывок −3', 'dart'],
  ['Левитация', 'Расход энергии в полёте −6%', 'shield'],
];
export const types: readonly string[] = ['Импланты', 'Модули оружия', 'Окраска'];
export const catalog: readonly CatalogEntry[] = [
  ['Костная сетка', 0, 320, 'Здоровье +20', 'heart'],
  ['Страж', 0, 380, 'Щит +18', 'shield'],
  ['Миоволокно', 0, 450, 'Скорость +5%', 'speed'],
  ['Реактор', 0, 390, 'Восстановление энергии +15%, для Безликого импульс прыжка +5%', 'bolt'],
  ['Регенератор', 0, 580, 'Задержка до восстановления щита −0,6 с', 'pulse'],
  ['Нейросвязь', 0, 520, 'Смена оружия на 25% быстрее', 'swap'],
  ['Термозатвор', 1, 500, 'Перезарядка основного оружия на 15% быстрее', 'reload'],
  ['Компенсатор', 1, 580, 'Разброс основного оружия −30%', 'aim'],
  ['Усилитель', 1, 840, 'Урон основного оружия +7%', 'cross'],
  ['Овердрайв', 1, 950, 'Интервал между выстрелами основного оружия −8%', 'speed'],
  [
    'Полярная ночь',
    2,
    550,
    'Кобальтовые пластины, бирюзовая подсветка',
    'paint',
    [0x194eb3, 0x52e6f4, '#73ffff', 0x849fc2],
  ],
  [
    'Магма',
    2,
    740,
    'Графитовая броня с оранжевой отделкой',
    'paint',
    [0x362f32, 0xfb5e12, '#ff8b23', 0x958477],
  ],
  [
    'Кварц',
    2,
    820,
    'Белая керамика, фиолетовая подсветка',
    'paint',
    [0xe6e1d8, 0x9a51ee, '#ef9bff', 0xdccbf8],
  ],
  ['Латунь', 2, 1150, 'Золотые пластины, тёмная ткань', 'paint', [0xdf9837, 0x55320d, '#ffe87e', 0x76624a]],
];
export const contracts: readonly ContractDefinition[] = [
  ['Боевой дебют', 'Завершить матч', 'matches', 1, 250, 0, 'flag'],
  ['Точно в цель', 'Попасть в голову', 'heads', 8, 260, 1, 'aim'],
  ['Охотник', 'Устранить противников', 'kills', 10, 350, 1, 'cross'],
  ['Ради команды', 'Победить в матче', 'wins', 2, 480, 1, 'medal'],
  ['Техник', 'Установить устройства', 'builds', 8, 270, 1, 'gear'],
  ['Авангард', 'Нанести урон', 'damage', 5000, 350, 1, 'bolt'],
  ['Плацдарм', 'Занять точки в режиме «Захват»', 'captures', 4, 300, 1, 'flag'],
  ['Снабженец', 'Доставить очки с кристаллами', 'delivered', 30, 390, 1, 'slots'],
  ['Хранитель', 'Нести артефакт по 5 секунд', 'carryArtifact', 6, 360, 1, 'bolt'],
  ['Прикрытие', 'Рядом с носителем по 0,5 с', 'guardArtifact', 40, 330, 1, 'shield'],
  ['Рубеж', 'Отбить волны в осаде', 'waves', 5, 460, 1, 'cross'],
  ['Колосс', 'Уничтожить босса', 'bosses', 1, 600, 0, 'medal'],
];
const additional: readonly AdditionalStatKey[] = [
  'returns',
  'small',
  'large',
  'carryArtifact',
  'guardArtifact',
  'escort',
  'waves',
  'bosses',
  'combo',
];
const stats: readonly CareerStatKey[] = [
  ...additional,
  'matches',
  'heads',
  'kills',
  'wins',
  'builds',
  'damage',
  'support',
  'captures',
  'deaths',
  'shots',
  'hits',
  'draws',
  'friendly',
  'betrayals',
  'guards',
  'headKills',
  'assists',
  'delivered',
  'carried',
];
const num = (n: unknown, max = 1e9): number =>
  typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 && n <= max ? n : 0;
const record = (): CareerStats => ({
  returns: 0,
  small: 0,
  large: 0,
  carryArtifact: 0,
  guardArtifact: 0,
  escort: 0,
  waves: 0,
  bosses: 0,
  combo: 0,
  matches: 0,
  heads: 0,
  kills: 0,
  wins: 0,
  builds: 0,
  damage: 0,
  support: 0,
  captures: 0,
  deaths: 0,
  shots: 0,
  hits: 0,
  draws: 0,
  friendly: 0,
  betrayals: 0,
  guards: 0,
  headKills: 0,
  assists: 0,
  delivered: 0,
  carried: 0,
});
const readAdditional = (player: SettlementPlayer): Record<AdditionalStatKey, number> => ({
  returns: num(player.returns),
  small: num(player.small),
  large: num(player.large),
  carryArtifact: num(player.carryArtifact),
  guardArtifact: num(player.guardArtifact),
  escort: num(player.escort),
  waves: num(player.waves),
  bosses: num(player.bosses),
  combo: num(player.combo),
});
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;
const isUnknownArray = (value: unknown): value is readonly unknown[] => Array.isArray(value);
const fieldAt = (value: unknown, key: string | number): unknown =>
  isRecord(value) ? value[String(key)] : undefined;
const itemAt = (value: unknown, index: number): unknown => (isUnknownArray(value) ? value[index] : undefined);
const isDifficulty = (value: unknown): value is Difficulty => value === 0 || value === 1 || value === 2;
const slotValues = (value: unknown): number[] | undefined =>
  isUnknownArray(value) ? value.map((v) => (typeof v === 'number' ? v : Number.NaN)) : undefined;
// Rebuild loadout options from untrusted JSON, keeping numeric slots in place.
const loadoutOptions = (raw: unknown): LoadoutOptions => {
  const source = isRecord(raw) ? raw : {};
  const options: LoadoutOptions = { basic: source.basic !== false };
  if (typeof source.main === 'number') options.main = source.main;
  const backup = slotValues(source.backup);
  if (backup !== undefined) options.backup = backup;
  const models = slotValues(source.models);
  if (models !== undefined) options.models = models;
  if (isRecord(source.gear)) {
    const gear: Record<string, number> = {};
    for (const [key, value] of Object.entries(source.gear))
      gear[key] = typeof value === 'number' ? value : Number.NaN;
    options.gear = gear;
  }
  if (typeof source.wristId === 'number') options.wristId = source.wristId;
  if (typeof source.deviceId === 'number') options.deviceId = source.deviceId;
  return options;
};
type HistoryNumberKey = CareerStatKey | 'credits' | 'xp' | 'level' | 'before' | 'bonus';
const historyNumberKeys: readonly HistoryNumberKey[] = [
  ...stats,
  'credits',
  'xp',
  'level',
  'before',
  'bonus',
];
const readHistoryNumbers = (source: Record<string, unknown>): Record<HistoryNumberKey, number> => {
  const entries = historyNumberKeys.map((key) => [key, num(fieldAt(source, key))] as const);
  return Object.fromEntries(entries) as Record<HistoryNumberKey, number>;
};

export function initial(kit: LoadoutOptions = {}): PlayerProfileV4 {
  return {
    version: 4,
    difficulty: 0,
    callsign: '',
    gameType: TEAM,
    levelId: getLevel(undefined).id,
    xp: 0,
    credits: 600,
    stats: record(),
    hero: 0,
    role: FREE,
    custom: null,
    kit: loadout(kit),
    skills: Array.from({ length: 4 }, () => perks.map(() => 0)),
    owned: [],
    equipped: [],
    claimed: contracts.map(() => 0),
    presets: [null, null, null],
    history: [],
    trials: {},
    campaign: emptyCampaignProgress(),
    classXP: Array.from({ length: 5 }, () => 0),
    training: Array.from({ length: 5 }, () => Array.from({ length: 9 }, () => 0)),
  };
}

export function freshProfile(): PlayerProfileV4 {
  const p = initial();
  chooseRole(p, 0);
  p.gameType = DOMINATION;
  return p;
}

export function rank(xp: number): RankProgress {
  let level = 1,
    need = 200;
  while (level < 16 && xp >= need) {
    xp -= need;
    level++;
    need += 40;
  }
  return { level, current: level === 16 ? need : xp, need };
}

export function available(p: PlayerProfileV4, h = p.hero): number {
  return (
    (p.meta ? heroRank(requireCareerProfile(p), h) : rank(p.xp)).level -
    (p.skills[h]?.reduce((s, n) => s + n, 0) ?? 0)
  );
}

export function train(p: PlayerProfileV4, id: number, h = p.hero): boolean {
  const skill = p.skills[h];
  const level = skill?.[id] ?? 0;
  if (
    !perks[id] ||
    !skill ||
    level >= 3 ||
    available(p, h) <= 0 ||
    (id % 2 !== 0 && (skill[id - 1] ?? 0) < 2)
  )
    return false;
  skill[id] = level + 1;
  return true;
}

type EquipmentHolder = Pick<PlayerProfileV4, 'owned' | 'equipped'>;
function toggleEquipment(p: EquipmentHolder, id: number): boolean {
  const item = catalog[id];
  if (!item || !p.owned.includes(id)) return false;
  const type = item[1],
    ofType = p.equipped.filter((n) => catalog[n]?.[1] === type);
  if (p.equipped.includes(id)) p.equipped = p.equipped.filter((n) => n !== id);
  else {
    if (type === 0 && ofType.length >= 4) return false;
    if (type !== 0) p.equipped = p.equipped.filter((n) => !ofType.includes(n));
    p.equipped.push(id);
  }
  return true;
}
export function toggleItem(p: PlayerProfileV4, id: number): boolean {
  return toggleEquipment(p, id);
}

const crystalPrices: Readonly<Record<number, number>> = { 12: 50, 13: 75 };
export const crystalPrice = (id: number): number | null => crystalPrices[id] ?? null;
export function buy(p: PlayerProfileV4, id: number): boolean {
  const item = catalog[id];
  const meta = p.meta;
  const crystal = meta ? crystalPrice(id) : null;
  if (
    !item ||
    !Number.isInteger(id) ||
    p.owned.includes(id) ||
    (crystal !== null && meta ? meta.crystals < crystal : p.credits < item[2])
  )
    return false;
  if (crystal !== null && meta) meta.crystals -= crystal;
  else p.credits -= item[2];
  p.owned.push(id);
  toggleItem(p, id);
  return true;
}

export function contractProgress(p: PlayerProfileV4, id: number): ContractProgress {
  const contract = contracts[id];
  if (!contract) throw new Error('Unknown contract: ' + id);
  const [, , key, target, reward, repeat] = contract,
    claimed = p.claimed[id] ?? 0;
  const done = !repeat && claimed > 0;
  const current = done ? target : Math.min(target, Math.max(0, p.stats[key] - claimed * target));
  return { current, target, reward, done, ready: current >= target && !done };
}

export function claim(p: PlayerProfileV4, id: number): boolean {
  const contract = contracts[id];
  if (!contract || !contractProgress(p, id).ready) return false;
  p.claimed[id] = (p.claimed[id] ?? 0) + 1;
  p.credits += contract[4];
  return true;
}

export function settle(p: PlayerProfileV4, state: SettlementState, now: number): MatchReport | null {
  const matchId = state.id;
  if (
    state.trial ||
    state.mode !== 3 ||
    matchId === undefined ||
    !Number.isInteger(matchId) ||
    matchId <= 0 ||
    p.history.some((r) => r.id === matchId) ||
    (p.meta && matchId <= p.meta.latestMatch)
  )
    return null;
  const { score, kills, shots, hits, damage, heads, builds, deaths } = state;
  const rival = Math.max(...score.slice(1));
  const ownScore = score[0];
  const wins = +(ownScore !== undefined && ownScore > rival),
    draws = +(ownScore !== undefined && ownScore === rival);
  const profile = p.meta ? requireCareerProfile(p) : null;
  const before = (profile ? accountRank(profile) : rank(p.xp)).level;
  const gameType = normalizeMode(state.gameType);
  const results: CareerStats = {
    ...readAdditional(state.p),
    matches: 1,
    wins,
    draws,
    kills,
    shots,
    hits,
    damage: Math.round(damage),
    support: Math.round(state.support ?? 0),
    captures: gameType === DOMINATION ? num(state.captures) : 0,
    heads,
    builds,
    deaths,
    friendly: Math.round(state.p.friendly ?? 0),
    betrayals: state.p.betrayals ?? 0,
    headKills: state.p.headKills ?? 0,
    guards: state.p.guards ?? 0,
    assists: state.p.assists ?? 0,
    carried: Math.floor(state.p.carried ?? 0),
    delivered: state.p.delivered ?? 0,
  };
  const legacyXP = experience(gameType, results, tierOf(Math.min(16, before)));
  const meta = profile ? rewardMatch(profile, state, { ...results, hero: state.p.h }, legacyXP, now) : null;
  if (!meta || meta.eligible) for (const k of stats) p.stats[k] += results[k];
  const xp = meta ? meta.xp : legacyXP;
  const playerRole = state.p.role;
  if (playerRole !== undefined && roles[playerRole])
    p.classXP[playerRole] = (p.classXP[playerRole] ?? 0) + xp;
  p.xp += xp;
  const level = (profile ? accountRank(profile) : rank(p.xp)).level,
    bonus = profile ? 0 : (level - before) * 150;
  const credits = meta
    ? meta.credits
    : 140 +
      90 * wins +
      45 * draws +
      20 * kills +
      24 * results.captures +
      Math.floor(damage / 60) +
      Math.floor(results.support / 40) +
      bonus;
  p.credits += credits;
  const report: MatchReport = {
    ...results,
    ...(meta ? { meta } : {}),
    difficulty: p.difficulty,
    gameType,
    levelId: state.level?.id ?? getLevel(undefined).id,
    hero: state.p.h,
    role: state.p.role ?? FREE,
    score: [...score],
    xp,
    credits,
    before,
    level,
    bonus,
    id: matchId,
  };
  p.history.unshift(report);
  p.history.length = Math.min(6, p.history.length);
  return report;
}

export function spec(p: PlayerProfileV4, h = p.hero): CareerSpec {
  const [hp = 0, shield = 0, mobility = 0, energy = 0, reload = 0, fire = 0, wrist = 0, station = 0] =
    p.skills[h] ?? [];
  const has = (id: number): number => +p.equipped.includes(id);
  const main = p.kit.main;
  const role = activeRole(h, p.role, p.kit);
  const gear = equipmentStats(p.kit),
    trained = trainingStats(p, roles[role]);
  for (const k of ['physical', 'energy', 'chemical', 'biological'] as const)
    trained.resist[k] = (trained.resist[k] ?? 0) + (gear.resist + gear[k]) / 100;
  trained.radius *= 1 + gear.radius / 100;
  trained.healing *= 1 + gear.healing / 100;
  const training = p.training[role] ?? [];
  const actions = roles[role]
    ? [0, 1].map((col) =>
        Math.min(
          3,
          training.reduce((s, v, i) => s + (i % 3 === col ? v : 0), 0),
        ),
      )
    : [0, 0];
  const extraCap = shield * 10 + 18 * has(1) + trained.armor + gear.armor;
  const heroProtection = protection[h] ?? 0;
  const baseCap = heroProtection + extraCap;
  return {
    role,
    ...trained,
    gear: p.kit.gear,
    actions,
    headResist: gear.head / 100,
    proc: gear.proc / 100,
    grenadeLevel: role === 2 ? (p.training[2]?.[2] ?? 0) : 0,
    rootLevel: role === 3 ? (p.training[3]?.[2] ?? 0) : 0,
    domeLevel: role === 3 ? (p.training[3]?.[5] ?? 0) : 0,
    pierce: gear.pierce / 100,
    wristPower: 1 + gear.wrist / 100,
    stationPower: 1 + gear.device / 100,
    callsign: p.callsign,
    difficulty: p.difficulty,
    botLevel: Math.min(20, rank(p.xp).level),
    models: p.kit.models,
    max: (vitality[h] ?? 0) + trained.health + hp * 12 + 20 * has(0),
    baseCap,
    cap: classArmor(role, heroProtection) + extraCap,
    pace: Math.round(
      (pace[h] ?? 0) * (1 + trained.speed + gear.speed / 100 + mobility * 0.03 + 0.05 * has(2)),
    ),
    regen: 32 * (1 + (h === 1 ? 0 : 0.15 * has(3))),
    jumpFactor: h === 1 ? 1 + 0.04 * energy + 0.05 * has(3) : 1,
    jetCost: 1 - 0.06 * energy,
    dashCost: 42 - 3 * energy,
    recovery: 3.5 - trained.delay - 0.6 * has(4),
    switchDuration: 0.25 * trained.swap * (1 - 0.25 * has(5)),
    reloadFactor: 1 - trained.reload - reload * 0.04,
    mainReload: 1 - 0.15 * has(6),
    spread: (1 - 0.3 * has(7)) / trained.density,
    weaponFactor: trained.power * (1 + fire * 0.03 + gear.power / 100),
    mainFactor: 1 + 0.07 * has(8),
    interval: 1 - 0.08 * has(9),
    wristFactor: 1 - 0.05 * wrist,
    stationFactor: 1 - 0.06 * station,
    style: p.equipped.find((id) => catalog[id]?.[1] === 2) ?? -1,
    main,
  };
}

export function saveKit(p: PlayerProfileV4, i: number): void {
  p.presets[i] = { role: p.role, kit: { ...p.kit }, equipped: [...p.equipped] };
}

export function useKit(p: PlayerProfileV4, i: number): boolean {
  const entry = p.presets[i];
  if (!entry) return false;
  const { role, kit } = entry;
  if (p.meta && !allowed(p.hero, role)) return false;
  const next = p.meta ? careerRole(p.hero, role) : activeRole(p.hero, role, kit);
  if (p.meta || next === FREE) p.custom = null;
  else if (p.role === FREE) p.custom = { ...p.kit };
  p.role = next;
  p.kit = { ...kit };
  if (p.meta) {
    p.kit = classKit(p.kit, next);
    sanitizeKit(requireCareerProfile(p));
  }
  p.equipped = [...entry.equipped];
  return true;
}

// Only accept known fields. No text from imported files is rendered as markup.
export function restore(raw: unknown, now: number): PlayerProfileV4 {
  if (
    !isRecord(raw) ||
    raw.version !== 4 ||
    !raw.stats ||
    !raw.kit ||
    !isUnknownArray(raw.skills) ||
    !isUnknownArray(raw.owned)
  )
    throw Error('Неверный формат профиля');
  const p = initial(loadoutOptions(raw.kit));
  p.difficulty = isDifficulty(raw.difficulty) ? raw.difficulty : 0;
  p.callsign =
    typeof raw.callsign === 'string' ? raw.callsign.replace(/[^а-яА-ЯёЁa-zA-Z0-9_-]/g, '').slice(0, 10) : '';
  p.gameType = normalizeMode(raw.gameType);
  p.levelId = getLevel(raw.levelId).id;
  p.trials = readTrials(raw.trials);
  p.campaign = sanitizeCampaign(raw.campaign);
  p.xp = num(raw.xp);
  p.credits = num(raw.credits);
  for (let id = 0; id < 5; id++) {
    p.classXP[id] = num(itemAt(raw.classXP, id));
    for (let k = 0; k < 9; k++)
      for (let n = 0; n < num(itemAt(itemAt(raw.training, id), k), 3); n++) learn(p, id, k);
  }
  p.hero = num(raw.hero, 3);
  const rawMeta = isRecord(raw.meta) ? raw.meta : null;
  const requestedRole = typeof raw.role === 'number' ? raw.role : FREE;
  p.role = rawMeta?.version === 1 ? careerRole(p.hero, raw.role) : activeRole(p.hero, requestedRole, p.kit);
  if (p.role !== FREE && raw.custom) p.custom = loadout(loadoutOptions(raw.custom));
  for (const key of stats) p.stats[key] = num(fieldAt(raw.stats, key));
  const rawOwned = isUnknownArray(raw.owned) ? raw.owned : [];
  p.owned = [
    ...new Set(
      rawOwned.filter(
        (n): n is number => typeof n === 'number' && Number.isInteger(n) && catalog[n] !== undefined,
      ),
    ),
  ];
  function filter(list: unknown): number[] {
    const tmp: EquipmentHolder = { owned: p.owned, equipped: [] };
    if (isUnknownArray(list))
      for (const id of new Set(list)) if (typeof id === 'number') toggleEquipment(tmp, id);
    return tmp.equipped;
  }
  p.equipped = filter(raw.equipped);
  if (rawMeta?.version === 1) enableMeta(p, raw.meta, now);
  const rawSkills = isUnknownArray(raw.skills) ? raw.skills : [];
  for (let h = 0; h < 4; h++)
    for (let i = 0; i < perks.length; i++)
      for (let n = 0; n < num(itemAt(itemAt(rawSkills, h), i), 3); n++) train(p, i, h);
  contracts.forEach((c, i) => {
    p.claimed[i] = num(itemAt(raw.claimed, i), Math.floor(p.stats[c[2]] / c[3]));
  });
  for (let i = 0; i < 3; i++) {
    const slot = itemAt(raw.presets, i);
    if (!isRecord(slot) || !slot.kit) continue;
    const rawSlotRole = slot.role;
    const candidateRole = typeof rawSlotRole === 'number' ? rawSlotRole : FREE;
    const kit = loadout(loadoutOptions(slot.kit));
    p.presets[i] = {
      role:
        p.meta && typeof rawSlotRole === 'number' && roles[rawSlotRole] && Number.isInteger(rawSlotRole)
          ? rawSlotRole
          : fits(candidateRole, kit)
            ? candidateRole
            : FREE,
      kit,
      equipped: filter(slot.equipped),
    };
  }
  const rawHistory = isUnknownArray(raw.history) ? raw.history : null;
  if (rawHistory)
    for (const entry of rawHistory.slice(0, 6)) {
      if (!isRecord(entry) || !isUnknownArray(entry.score)) continue;
      const rawScore = entry.score;
      const gameType = normalizeMode(entry.gameType);
      const limit = rules[gameType].limit ?? 1e6;
      const levelId = getLevel(entry.levelId).id;
      const hero = num(entry.hero, 3);
      const entryRole = entry.role;
      const numbers = readHistoryNumbers(entry);
      const obj: MatchReport = {
        gameType,
        levelId: levelId === entry.levelId ? levelId : null,
        difficulty: isDifficulty(entry.difficulty) ? entry.difficulty : 1,
        score: Array.from({ length: rules[gameType].teams ?? 2 }, (_, i) => num(itemAt(rawScore, i), limit)),
        hero,
        role: allowed(hero, entryRole) ? entryRole : FREE,
        id: num(entry.id, Number.MAX_SAFE_INTEGER),
        ...numbers,
        ...(gameType === TEAM ? { captures: 0 } : {}),
      };
      if (entry.meta)
        obj.meta = {
          xp: num(fieldAt(entry.meta, 'xp')),
          credits: num(fieldAt(entry.meta, 'credits')),
          seasonXP: num(fieldAt(entry.meta, 'seasonXP')),
          activeSeconds: num(fieldAt(entry.meta, 'activeSeconds'), 900),
          eligible: fieldAt(entry.meta, 'eligible') === true,
          masteryXP: num(fieldAt(entry.meta, 'masteryXP')),
        };
      p.history.push(obj);
    }
  if (p.meta) {
    const profile = requireCareerProfile(p);
    const kits = [p.kit, p.custom, ...p.presets.map((x) => x?.kit)].filter((kit): kit is Loadout =>
      Boolean(kit),
    );
    for (const kit of kits) sanitizeKit(profile, kit);
    normalizeCareerArmory(profile);
    profile.meta.latestMatch = Math.max(profile.meta.latestMatch, ...p.history.map((r) => r.id), 0);
  }
  return p;
}
