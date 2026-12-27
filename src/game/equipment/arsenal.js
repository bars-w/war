import {
  RANGED,
  rangedForRole,
  validWeaponRole,
  permitsSlot,
} from "./access.js";
import { installVariants } from "./variants.js";
import { modifyGun } from "./equipment.js";
import { items, weapons, itemIndex, familyNames } from "../../data/items.js";
export { items, weapons, itemIndex, familyNames };
export const baseIds = [
  240000, 250000, 220001, 260000, 210048, 290000, 270000, 280001, 230064,
  200000,
];
export const families = [
  "assaultrifle",
  "rifle",
  "shotgun",
  "machinegun",
  "handgun",
  "support",
  "launcher",
  "sprayer",
  "smg",
  "melee",
];
export const byId = new Map(weapons.map((w) => [w.TypeId, w]));
installVariants(byId, itemIndex, baseIds);
export const weaponSlot = (w) => families.indexOf(w.subclass);
export const playable = (id) =>
  Number.isInteger(id) && id >= 200000 && id < 300000 && byId.has(id);
export const models = (ids) =>
  baseIds.map((base, i) => {
    const id = ids?.[i];
    return playable(id) && weaponSlot(byId.get(id)) === i ? id : base;
  });
export const model = (kit, family) =>
  modifyGun(kit, family, byId.get(kit?.models?.[family] ?? baseIds[family]));
export const modelName = (kit, family) =>
  itemIndex.get(model(kit, family).TypeId).NAME_RU;
export const baseGuns = baseIds.map((id, i) => {
  const w = byId.get(id);
  return [
    familyNames[i],
    w.ClipSize,
    w.FireRate,
    w.Damage,
    w.BulletSpeed,
    w.ReloadTime,
  ];
});
// One source unit is three arena units. Preserve time of flight and weapon DPS.
export const unit = 3;
export const reserveSize = (gun) =>
  gun.subclass === "melee" ? 39 : gun.ClipSize * 4;
export function replenish(a) {
  a.ammo = a.models.map((_, i) => model(a, i).ClipSize);
  a.reserve = a.models.map((id, w) =>
    Math.round(reserveSize(byId.get(id)) * (model(a, w).stockBonus ?? 1)),
  );
  a.reload = 0;
}
export function rack(kit) {
  const restricted = validWeaponRole(kit.weaponRole);
  const families = restricted ? rangedForRole(kit.weaponRole) : RANGED;
  const main = families.includes(kit.main) ? kit.main : families[0];
  const rest = [
    ...new Set([
      ...(Array.isArray(kit.backup) ? kit.backup : []),
      ...(restricted ? families : [1, 2, 0, 3]),
    ]),
  ].filter((w) => w !== main && families.includes(w));
  return [main, 4, 9, ...rest.slice(0, 2)];
}
export function arm(kit, id, slot = 1) {
  if (!playable(id)) return false;
  const family = weaponSlot(byId.get(id));
  if (
    validWeaponRole(kit.weaponRole) &&
    !permitsSlot(kit.weaponRole, family, slot)
  )
    return false;
  kit.models = [...kit.models];
  kit.models[family] = id;
  if (family !== 4 && family !== 9) {
    const slots = rack(kit),
      dest = slot === 4 || slot === 5 ? slot - 1 : 0;
    if (slots.includes(family)) slots[slots.indexOf(family)] = slots[dest];
    slots[dest] = family;
    kit.main = slots[0];
    kit.backup = slots.slice(3);
  }
  return true;
}
export const technology = {
  physical: "Физическая",
  medium: "Физическая",
  energy: "Энергетическая",
  chemical: "Химическая",
  plasma: "Плазма",
  fire: "Огонь",
  ion: "Ионная",
  lightenergy: "Лёгкая энергия",
  electro: "Электричество",
  demon: "Демон",
  angel: "Ангел",
  cleartech: "Техника",
};
export const group = (id) => {
  if (playable(id)) return "Оружие";
  const prefix = Math.floor(id / 10000);
  if (prefix >= 11 && prefix <= 19) return "Броня и облик";
  if (prefix === 40 || prefix === 41) return "Гаджеты";
  if (prefix >= 50 && prefix <= 53) return "Импланты";
  if (prefix >= 60 && prefix <= 62) return "Модули";
  if ([63, 80, 81].includes(prefix)) return "Боеприпасы";
  if ([70, 71].includes(prefix)) return "Ресурсы";
  return "Прочее";
};
