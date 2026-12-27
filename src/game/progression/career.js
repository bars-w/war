import {
  accountRank,
  heroRank,
  enableMeta,
  rewardMatch,
  sanitizeKit,
} from "./meta.js";
import { readTrials } from "../modes/trial.js";
import { model } from "../equipment/arsenal.js";
import { equipmentStats } from "../equipment/equipment.js";
import { experience, tierOf } from "./experience.js";
import { learn, trainingStats } from "../characters/schools.js";
import { getLevel } from "../../data/levels.js";
import {
  loadout,
  vitality,
  protection,
  pace,
  damageScale,
} from "../../data/data.js";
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
} from "../characters/classes.js";
import { TEAM, DOMINATION, normalizeMode, rules } from "../modes/domination.js";

// Combat bonuses are snapshotted at deployment. Profiles and currency never enter simulation.
export const branches = [
  "Выживание",
  "Мобильность",
  "Огневая подготовка",
  "Инженерия",
];
export const perks = [
  ["Закалка", "Здоровье +12", "heart"],
  ["Конденсатор", "Щит +10", "shield"],
  ["Спринт", "Скорость +3%", "speed"],
  ["Манёвр", "Способность бойца", "bolt"],
  ["Смена магазина", "Время перезарядки −4%", "reload"],
  ["Баллистика", "Урон оружия +3%", "aim"],
  ["Контроллер", "Откат наручного устройства −5%", "watch"],
  ["Автоматика", "Откат установки −6%", "gear"],
];
export const mobility = [
  ["Форсаж", "Расход топлива ранца −6%", "jet"],
  ["Акробатика", "Второй прыжок и толчок от стены +4%", "leap"],
  ["Бросок", "Расход энергии на рывок −3", "dart"],
  ["Левитация", "Расход энергии в полёте −6%", "shield"],
];
export const types = ["Импланты", "Модули оружия", "Окраска"];
export const catalog = [
  ["Костная сетка", 0, 320, "Здоровье +20", "heart"],
  ["Страж", 0, 380, "Щит +18", "shield"],
  ["Миоволокно", 0, 450, "Скорость +5%", "speed"],
  [
    "Реактор",
    0,
    390,
    "Восстановление энергии +15%, для Безликого импульс прыжка +5%",
    "bolt",
  ],
  ["Регенератор", 0, 580, "Задержка до восстановления щита −0,6 с", "pulse"],
  ["Нейросвязь", 0, 520, "Смена оружия на 25% быстрее", "swap"],
  [
    "Термозатвор",
    1,
    500,
    "Перезарядка основного оружия на 15% быстрее",
    "reload",
  ],
  ["Компенсатор", 1, 580, "Разброс основного оружия −30%", "aim"],
  ["Усилитель", 1, 840, "Урон основного оружия +7%", "cross"],
  [
    "Овердрайв",
    1,
    950,
    "Интервал между выстрелами основного оружия −8%",
    "speed",
  ],
  [
    "Полярная ночь",
    2,
    550,
    "Кобальтовые пластины, бирюзовая подсветка",
    "paint",
    [0x194eb3, 0x52e6f4, "#73ffff", 0x849fc2],
  ],
  [
    "Магма",
    2,
    740,
    "Графитовая броня с оранжевой отделкой",
    "paint",
    [0x362f32, 0xfb5e12, "#ff8b23", 0x958477],
  ],
  [
    "Кварц",
    2,
    820,
    "Белая керамика, фиолетовая подсветка",
    "paint",
    [0xe6e1d8, 0x9a51ee, "#ef9bff", 0xdccbf8],
  ],
  [
    "Латунь",
    2,
    1150,
    "Золотые пластины, тёмная ткань",
    "paint",
    [0xdf9837, 0x55320d, "#ffe87e", 0x76624a],
  ],
];
export const contracts = [
  ["Боевой дебют", "Завершить матч", "matches", 1, 250, 0, "flag"],
  ["Точно в цель", "Попасть в голову", "heads", 8, 260, 1, "aim"],
  ["Охотник", "Устранить противников", "kills", 10, 350, 1, "cross"],
  ["Ради команды", "Победить в матче", "wins", 2, 480, 1, "medal"],
  ["Техник", "Установить устройства", "builds", 8, 270, 1, "gear"],
  ["Авангард", "Нанести урон", "damage", 5000, 350, 1, "bolt"],
  ["Плацдарм", "Занять точки в режиме «Захват»", "captures", 4, 300, 1, "flag"],
  [
    "Снабженец",
    "Доставить очки с кристаллами",
    "delivered",
    30,
    390,
    1,
    "slots",
  ],
  [
    "Хранитель",
    "Нести артефакт по 5 секунд",
    "carryArtifact",
    6,
    360,
    1,
    "bolt",
  ],
  [
    "Прикрытие",
    "Рядом с носителем по 0,5 с",
    "guardArtifact",
    40,
    330,
    1,
    "shield",
  ],
  ["Рубеж", "Отбить волны в осаде", "waves", 5, 460, 1, "cross"],
  ["Колосс", "Уничтожить босса", "bosses", 1, 600, 0, "medal"],
];
const additional = [
  "returns",
  "small",
  "large",
  "carryArtifact",
  "guardArtifact",
  "escort",
  "waves",
  "bosses",
  "combo",
];
const stats = [
  ...additional,
  "matches",
  "heads",
  "kills",
  "wins",
  "builds",
  "damage",
  "support",
  "captures",
  "deaths",
  "shots",
  "hits",
  "draws",
  "friendly",
  "betrayals",
  "guards",
  "headKills",
  "assists",
  "delivered",
  "carried",
];
const num = (n, max = 1e9) =>
  Number.isSafeInteger(n) && n >= 0 && n <= max ? n : 0;
const record = () => Object.fromEntries(stats.map((k) => [k, 0]));
export function initial(kit = {}) {
  return {
    version: 4,
    difficulty: 0,
    callsign: "",
    gameType: TEAM,
    levelId: getLevel().id,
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
    classXP: Array(5).fill(0),
    training: Array.from({ length: 5 }, () => Array(9).fill(0)),
  };
}
export function freshProfile() {
  const p = initial();
  chooseRole(p, 0);
  p.gameType = DOMINATION;
  return p;
}
export function rank(xp) {
  let level = 1,
    need = 200;
  while (level < 16 && xp >= need) {
    xp -= need;
    level++;
    need += 40;
  }
  return { level, current: level === 16 ? need : xp, need };
}
export function available(p, h = p.hero) {
  return (
    (p.meta ? heroRank(p, h) : rank(p.xp)).level -
    p.skills[h].reduce((s, n) => s + n, 0)
  );
}
export function train(p, id, h = p.hero) {
  const skill = p.skills[h];
  if (
    !perks[id] ||
    !skill ||
    skill[id] >= 3 ||
    available(p, h) <= 0 ||
    (id % 2 && skill[id - 1] < 2)
  )
    return false;
  skill[id]++;
  return true;
}
export function toggleItem(p, id) {
  const item = catalog[id];
  if (!item || !p.owned.includes(id)) return false;
  const type = item[1],
    ofType = p.equipped.filter((n) => catalog[n][1] === type);
  if (p.equipped.includes(id)) p.equipped = p.equipped.filter((n) => n !== id);
  else {
    if (type === 0 && ofType.length >= 4) return false;
    if (type !== 0) p.equipped = p.equipped.filter((n) => !ofType.includes(n));
    p.equipped.push(id);
  }
  return true;
}
export const crystalPrice = (id) => ({ 12: 50, 13: 75 })[id] ?? null;
export function buy(p, id) {
  const item = catalog[id];
  const crystal = p.meta ? crystalPrice(id) : null;
  if (
    !item ||
    !Number.isInteger(id) ||
    p.owned.includes(id) ||
    (crystal ? p.meta.crystals < crystal : p.credits < item[2])
  )
    return false;
  if (crystal) p.meta.crystals -= crystal;
  else p.credits -= item[2];
  p.owned.push(id);
  toggleItem(p, id);
  return true;
}
export function contractProgress(p, id) {
  const [, , key, target, reward, repeat] = contracts[id],
    claimed = p.claimed[id];
  const done = !repeat && claimed > 0;
  const current = done
    ? target
    : Math.min(target, Math.max(0, p.stats[key] - claimed * target));
  return { current, target, reward, done, ready: current >= target && !done };
}
export function claim(p, id) {
  if (!contracts[id] || !contractProgress(p, id).ready) return false;
  p.claimed[id]++;
  p.credits += contracts[id][4];
  return true;
}
export function settle(p, state) {
  if (
    state.trial ||
    state.mode !== 3 ||
    !Number.isInteger(state.id) ||
    state.id <= 0 ||
    p.history.some((r) => r.id === state.id) ||
    (p.meta && state.id <= p.meta.latestMatch)
  )
    return null;
  const { score, kills, shots, hits, damage, heads, builds, deaths } = state;
  const rival = Math.max(...score.slice(1));
  const wins = +(score[0] > rival),
    draws = +(score[0] === rival);
  const before = (p.meta ? accountRank(p) : rank(p.xp)).level;
  const gameType = normalizeMode(state.gameType);
  const results = {
    ...Object.fromEntries(additional.map((k) => [k, num(state.p[k])])),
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
  const meta = p.meta
    ? rewardMatch(p, state, { ...results, hero: state.p.h }, legacyXP)
    : null;
  if (!meta || meta.eligible) for (const k of stats) p.stats[k] += results[k];
  const xp = meta ? meta.xp : legacyXP;
  if (roles[state.p.role]) p.classXP[state.p.role] += xp;
  p.xp += xp;
  const level = (p.meta ? accountRank(p) : rank(p.xp)).level,
    bonus = p.meta ? 0 : (level - before) * 150;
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
  const report = {
    ...results,
    ...(meta ? { meta } : {}),
    difficulty: p.difficulty,
    gameType,
    levelId: state.level?.id ?? getLevel().id,
    hero: state.p.h,
    role: state.p.role ?? FREE,
    score: [...score],
    xp,
    credits,
    before,
    level,
    bonus,
    id: state.id,
  };
  p.history.unshift(report);
  p.history.length = Math.min(6, p.history.length);
  return report;
}
export function spec(p, h = p.hero) {
  const [hp, shield, mobility, energy, reload, fire, wrist, station] =
    p.skills[h];
  const has = (id) => +p.equipped.includes(id);
  const main = p.kit.main;
  const role = activeRole(h, p.role, p.kit);
  const gear = equipmentStats(p.kit),
    trained = trainingStats(p, roles[role]);
  for (const k of ["physical", "energy", "chemical", "biological"])
    trained.resist[k] =
      (trained.resist[k] ?? 0) + (gear.resist + gear[k]) / 100;
  trained.radius *= 1 + gear.radius / 100;
  trained.healing *= 1 + gear.healing / 100;
  const actions = roles[role]
    ? [0, 1].map((col) =>
        Math.min(
          3,
          p.training[role].reduce((s, v, i) => s + (i % 3 === col ? v : 0), 0),
        ),
      )
    : [0, 0];
  const extraCap = shield * 10 + 18 * has(1) + trained.armor + gear.armor;
  const baseCap = protection[h] + extraCap;
  return {
    role,
    ...trained,
    gear: p.kit.gear,
    actions,
    headResist: gear.head / 100,
    proc: gear.proc / 100,
    grenadeLevel: role === 2 ? p.training[2][2] : 0,
    rootLevel: role === 3 ? p.training[3][2] : 0,
    domeLevel: role === 3 ? p.training[3][5] : 0,
    pierce: gear.pierce / 100,
    wristPower: 1 + gear.wrist / 100,
    stationPower: 1 + gear.device / 100,
    callsign: p.callsign,
    difficulty: p.difficulty,
    botLevel: Math.min(20, rank(p.xp).level),
    models: p.kit.models,
    max: vitality[h] + trained.health + hp * 12 + 20 * has(0),
    baseCap,
    cap: classArmor(role, protection[h]) + extraCap,
    pace: Math.round(
      pace[h] *
        (1 +
          trained.speed +
          gear.speed / 100 +
          mobility * 0.03 +
          0.05 * has(2)),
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
    style: p.equipped.find((id) => catalog[id][1] === 2) ?? -1,
    main,
  };
}
export function weaponDamage(h, w, stats) {
  return (
    model(stats, w).Damage *
    (w === 5 ? (stats?.healing ?? 1) : damageScale[h]) *
    (stats?.weaponFactor ?? 1) *
    (w === stats?.main ? stats.mainFactor : 1)
  );
}
export function reloadScale(a, w = a.gun) {
  return (
    (a.bonus?.reloadFactor ?? 1) *
    (w === a.main ? (a.bonus?.mainReload ?? 1) : 1)
  );
}
export function saveKit(p, i) {
  p.presets[i] = { role: p.role, kit: { ...p.kit }, equipped: [...p.equipped] };
}
export function useKit(p, i) {
  if (!p.presets[i]) return false;
  const { role, kit } = p.presets[i];
  if (p.meta && !allowed(p.hero, role)) return false;
  const next = p.meta
    ? careerRole(p.hero, role)
    : activeRole(p.hero, role, kit);
  if (p.meta || next === FREE) p.custom = null;
  else if (p.role === FREE) p.custom = { ...p.kit };
  p.role = next;
  p.kit = { ...kit };
  if (p.meta) {
    p.kit = classKit(p.kit, next);
    sanitizeKit(p);
  }
  p.equipped = [...p.presets[i].equipped];
  return true;
}
// Only accept known fields. No text from imported files is rendered as markup.
export function restore(raw) {
  if (
    raw?.version !== 4 ||
    !raw.stats ||
    !raw.kit ||
    !Array.isArray(raw.skills) ||
    !Array.isArray(raw.owned)
  )
    throw Error("Неверный формат профиля");
  const p = initial({ ...raw.kit, weaponRole: undefined });
  p.difficulty = [0, 1, 2].includes(raw.difficulty) ? raw.difficulty : 0;
  p.callsign =
    typeof raw.callsign === "string"
      ? raw.callsign.replace(/[^а-яА-ЯёЁa-zA-Z0-9_-]/g, "").slice(0, 10)
      : "";
  p.gameType = normalizeMode(raw.gameType);
  p.levelId = getLevel(raw.levelId).id;
  p.trials = readTrials(raw.trials);
  p.xp = num(raw.xp);
  p.credits = num(raw.credits);
  for (let id = 0; id < 5; id++) {
    p.classXP[id] = num(raw.classXP?.[id]);
    for (let k = 0; k < 9; k++)
      for (let n = 0; n < num(raw.training?.[id]?.[k], 3); n++) learn(p, id, k);
  }
  p.hero = num(raw.hero, 3);
  p.role =
    raw.meta?.version === 1
      ? careerRole(p.hero, raw.role)
      : activeRole(p.hero, raw.role, p.kit);
  if (p.role !== FREE && raw.custom)
    p.custom = loadout({ ...raw.custom, weaponRole: undefined });
  for (const key of stats) p.stats[key] = num(raw.stats[key]);
  p.owned = [
    ...new Set(raw.owned.filter((n) => Number.isInteger(n) && catalog[n])),
  ];
  function filter(list) {
    const tmp = { owned: p.owned, equipped: [] };
    if (Array.isArray(list))
      for (const id of new Set(list)) toggleItem(tmp, id);
    return tmp.equipped;
  }
  p.equipped = filter(raw.equipped);
  if (raw.meta?.version === 1) enableMeta(p, raw.meta);
  for (let h = 0; h < 4; h++)
    for (let i = 0; i < perks.length; i++)
      for (let n = 0; n < num(raw.skills[h]?.[i], 3); n++) train(p, i, h);
  contracts.forEach(
    (c, i) =>
      (p.claimed[i] = num(raw.claimed?.[i], Math.floor(p.stats[c[2]] / c[3]))),
  );
  for (let i = 0; i < 3; i++) {
    const slot = raw.presets?.[i];
    if (slot?.kit)
      p.presets[i] = {
        role:
          p.meta && roles[slot.role] && Number.isInteger(slot.role)
            ? slot.role
            : fits(slot.role, { ...slot.kit, weaponRole: undefined })
              ? slot.role
              : FREE,
        kit: loadout({ ...slot.kit, weaponRole: undefined }),
        equipped: filter(slot.equipped),
      };
  }
  if (Array.isArray(raw.history))
    for (const entry of raw.history.slice(0, 6)) {
      if (!entry || !Array.isArray(entry.score)) continue;
      const gameType = normalizeMode(entry.gameType);
      const limit = rules[gameType].limit ?? 1e6;
      const obj = {
        gameType,
        levelId:
          getLevel(entry.levelId).id === entry.levelId ? entry.levelId : null,
        difficulty: [0, 1, 2].includes(entry.difficulty) ? entry.difficulty : 1,
        score: Array.from({ length: rules[gameType].teams ?? 2 }, (_, i) =>
          num(entry.score[i], limit),
        ),
        hero: num(entry.hero, 3),
        role: allowed(num(entry.hero, 3), entry.role) ? entry.role : FREE,
        id: num(entry.id, Number.MAX_SAFE_INTEGER),
      };
      for (const k of [...stats, "credits", "xp", "level", "before", "bonus"])
        obj[k] = num(entry[k]);
      if (gameType === TEAM) obj.captures = 0;
      if (entry.meta)
        obj.meta = {
          xp: num(entry.meta.xp),
          credits: num(entry.meta.credits),
          seasonXP: num(entry.meta.seasonXP),
          activeSeconds: num(entry.meta.activeSeconds, 900),
          eligible: entry.meta.eligible === true,
          masteryXP: num(entry.meta.masteryXP),
        };
      p.history.push(obj);
    }
  if (p.meta) {
    for (const kit of [p.kit, p.custom, ...p.presets.map((x) => x?.kit)].filter(
      Boolean,
    ))
      sanitizeKit(p, kit);
    normalizeCareerArmory(p);
    p.meta.latestMatch = Math.max(
      p.meta.latestMatch,
      ...p.history.map((r) => r.id),
      0,
    );
  }
  return p;
}
