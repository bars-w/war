import { familyNames } from "./arsenal.js";
import data from "../reference/catalog.json" with { type: "json" };
const itemIndex = new Map(data.items.map((item) => [item.ID, item]));
// The supplied TSV contains item names and descriptions. Magnitudes are gameplay estimates.
export const slotNames = {
  120: "Шлем",
  130: "Наплечники",
  140: "Жилет",
  150: "Перчатки",
  168: "Головной убор",
  169: "Костюм",
  180: "Штаны",
  190: "Сапоги",
  50: "Череп",
  51: "Оптика",
  52: "Мышцы",
  53: "Скелет",
};
const family = [9, 4, 2, 8, 0, 1, 3, 6, 7, 5];
const deviceRole = [0, 3, 1, 4, 2];
const names = {
  head: "Защита головы",
  armor: "Щит",
  hp: "Здоровье",
  speed: "Скорость",
  power: "Урон",
  resist: "Все сопротивления",
  proc: "Шанс эффекта",
  healing: "Лечение",
  radius: "Радиус взрыва",
  pierce: "Пробитие",
  reload: "Скорость перезарядки",
  range: "Дальность",
  rate: "Скорострельность",
  precision: "Кучность",
  reserve: "Боезапас",
  clip: "Магазин",
  reloadPenalty: "Время перезарядки",
  weight: "Снижение веса",
  physical: "Физическая защита",
  energy: "Энергозащита",
  chemical: "Химзащита",
  biological: "Биозащита",
  wrist: "Сила наручного",
  device: "Сила установки",
};
const modTypes = [
  "range",
  "rate",
  "rate",
  "rate",
  "rate",
  "precision",
  "rate",
  "radius",
  "reserve",
  "range",
  "power",
  "rate",
  "reserve",
  "reload",
];
export const hardware = new Map();
for (const [id, item] of itemIndex) {
  const k = Math.floor(id / 1000),
    cat = Math.floor(k / 10),
    n = id % 1000;
  let socket,
    label,
    bonus = {},
    w,
    role,
    req;
  if (slotNames[k]) {
    socket = "s" + k;
    label = slotNames[k];
    if (k < 168 || k > 169) {
      bonus.armor = 4 + Math.floor(n / 10);
      bonus[
        {
          120: "head",
          130: "physical",
          140: "energy",
          150: "chemical",
          180: "biological",
          190: "speed",
        }[k]
      ] = 1 + (n % 3);
    }
  } else if (cat >= 50 && cat <= 53) {
    socket = "s" + cat;
    label = slotNames[cat];
    const q = 2 + Math.floor(n / 3);
    bonus =
      cat === 50
        ? { head: q * 2 }
        : [
            { power: q, speed: 2 },
            { armor: q * 3, resist: q },
            { proc: q * 2, speed: 3 },
            { healing: q * 2, speed: 2 },
            { pierce: q * 2, radius: q * 2 },
          ][k % 10];
  } else if (cat === 40 || cat === 41) {
    socket = cat === 40 ? "wrist" : "device";
    role = deviceRole[k % 10];
    label = cat === 40 ? "Наручный гаджет" : "Установка";
    bonus[socket] = n + 1;
  } else if (cat === 60 || cat === 61 || cat === 62) {
    socket = "mod";
    label = "Модуль";
    w = cat === 60 ? family[k % 10] : { 622: 9, 623: 5, 624: 7 }[k];
    const kind =
      cat === 62
        ? ["range", "weight", "range", "range", "range"][k % 10]
        : modTypes[k - 600];
    bonus[kind] =
      (n + 2) * (kind === "reserve" ? 10 : kind === "weight" ? 15 : 2);
    if (k === 612) bonus = { clip: 10 + n * 5, reloadPenalty: 5 + n * 2 };
    req = 10 + n * 5;
  } else if (cat === 80) {
    w = family[k % 10];
    socket = "ammo" + w;
    label = "Патроны";
    bonus.reserve = 5 + (n % 8) * 5;
  } else if (k === 810 || k === 811) {
    role = deviceRole[Math.floor(n / 100)];
    socket = k === 810 ? "wAmmo" : "dAmmo";
    label = k === 810 ? "Заряд наручного" : "Заряд установки";
    bonus[k === 810 ? "wrist" : "device"] = 1 + Math.floor((n % 100) / 2);
  } else if (k === 630) {
    socket = "tracer";
    label = "Трассер";
  } else continue;
  const text = Object.entries(bonus)
    .map(
      ([k, v]) =>
        names[k] + " +" + v + (["hp", "armor"].includes(k) ? "" : "%"),
    )
    .join("  ·  ");
  hardware.set(id, {
    id,
    name: item.NAME_RU,
    socket,
    label,
    role,
    w,
    req,
    bonus,
    text:
      text ||
      (k === 630 ? "Цвет вспышки при попадании" : "Цветовой акцент на броне"),
  });
}
export function normalizeGear(options, wristId, deviceId) {
  const result = {};
  for (const id of Object.values(options?.gear ?? {})) {
    const g = hardware.get(id);
    if (!g) continue;
    if (
      g.role != null &&
      g.role !== (g.socket.startsWith("w") ? wristId : deviceId)
    )
      continue;
    result[g.socket] = id;
  }
  return result;
}
export function equipGear(kit, id) {
  const g = hardware.get(id);
  if (!g || !fitsCharge(g, kit)) return kit;
  const gear = { ...kit.gear };
  if (gear[g.socket] === id) delete gear[g.socket];
  else gear[g.socket] = id;
  const next = { ...kit, gear };
  if (g.socket === "wrist") next.wristId = g.role;
  if (g.socket === "device") next.deviceId = g.role;
  return next;
}
export function equipmentStats(kit) {
  const stats = Object.fromEntries(Object.keys(names).map((k) => [k, 0]));
  const sets = new Map();
  for (const id of Object.values(kit.gear ?? {})) {
    const g = hardware.get(id);
    if (!g || g.w != null || g.socket === "mod") continue;
    for (const [k, n] of Object.entries(g.bonus))
      stats[k] = (stats[k] ?? 0) + n;
    if (id < 200000 && g.bonus.armor)
      sets.set(id % 1000, (sets.get(id % 1000) ?? 0) + 1);
  }
  for (const [id, n] of sets)
    if (n >= 3) {
      stats.armor = (stats.armor ?? 0) + 12;
      stats.setName = itemIndex.get(110000 + id)?.NAME_RU;
    }
  return stats;
}
export function fitsMod(mod, w, gun) {
  if (
    mod?.socket !== "mod" ||
    (mod.w != null && mod.w !== w) ||
    gun.Level > mod.req
  )
    return false;
  const k = Math.floor(mod.id / 1000);
  // Exceptions listed on module cards in original_items.tsv.
  if (k >= 611 && k <= 613 && w === 9) return false;
  if (k === 620 && [5, 7, 9].includes(w)) return false;
  return true;
}
export function fitsCharge(g, kit) {
  return g.socket === "wAmmo"
    ? g.role === kit.wristId
    : g.socket === "dAmmo"
      ? g.role === kit.deviceId
      : true;
}
export function modifyGun(kit, w, gun) {
  if (!kit?.gear) return gun;
  const mod = hardware.get(kit.gear.mod),
    ammo = hardware.get(kit.gear["ammo" + w]);
  const active = fitsMod(mod, w, gun);
  if (!active && !ammo) return gun;
  const b = active ? mod.bonus : {},
    m = (k) => 1 + (b[k] ?? 0) / 100;
  return {
    ...gun,
    Damage: gun.Damage * m("power"),
    FireRate: gun.FireRate / m("rate"),
    Weight: gun.Weight * (1 - (b.weight ?? 0) / 100),
    ReloadTime: (gun.ReloadTime * m("reloadPenalty")) / m("reload"),
    ClipSize: Math.ceil(gun.ClipSize * m("clip") - 1e-8),
    Range: gun.Range * m("range"),
    Density: gun.Density * m("precision"),
    radiusBonus: m("radius"),
    stockBonus: m("reserve") + (ammo?.bonus.reserve ?? 0) / 100,
  };
}
export function hardwareLabel(g) {
  return (
    g.label +
    (g.w != null ? " • " + familyNames[g.w] : "") +
    (g.req ? " • оружие до ур. " + g.req : "")
  );
}
