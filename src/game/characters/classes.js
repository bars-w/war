import { loadout, mainWeapons } from "../../data/data.js";

// Class IDs follow the wrist and emplacement tables. Free builds never infer a class.
export const FREE = -1,
  ASSAULT = 0,
  INFILTRATOR = 1,
  DESTROYER = 2,
  DEFENDER = 3,
  MEDIC = 4;
export const roles = [
  [
    "Штурмовик",
    "assault",
    "#ffc369",
    "Ракета и турель для огневой поддержки",
    [0, 1, 2],
  ],
  [
    "Диверсант",
    "aim",
    "#cfabff",
    "Дротик отравляет, ловушка обездвиживает",
    [4, 0, 2],
  ],
  [
    "Разрушитель",
    "blast",
    "#ff9373",
    "Граната и мина с уроном по площади",
    [3, 0, 4],
  ],
  [
    "Защитник",
    "shield",
    "#6edfff",
    "Направленный щит и защитный купол",
    [1, 3, 4],
  ],
  [
    "Медик",
    "medic",
    "#62f4b2",
    "Граната и станция восстанавливают щиты",
    [2, 1, 3],
  ],
].map(([name, icon, tint, perk, schools]) => ({
  name,
  icon,
  tint,
  perk,
  schools,
  weapons: mainWeapons,
}));
export const freeBuild = {
  name: "Свободный",
  icon: "slots",
  tint: "#c0d5e9",
  perk: "Независимый выбор любых двух гаджетов",
};
export const roleInfo = (id) => roles[id] ?? freeBuild;
const unavailable = [MEDIC, DESTROYER, DEFENDER, INFILTRATOR];
export function allowed(hero, id) {
  return (
    Number.isInteger(hero) &&
    unavailable[hero] !== undefined &&
    Number.isInteger(id) &&
    !!roles[id] &&
    unavailable[hero] !== id
  );
}
export function fits(id, kit) {
  return (
    Number.isInteger(id) &&
    !!roles[id] &&
    kit.wristId === id &&
    kit.deviceId === id &&
    roles[id].weapons.includes(kit.main)
  );
}
export function activeRole(h, id, kit) {
  return allowed(h, id) && fits(id, kit) ? id : FREE;
}
export function chooseRole(p, id) {
  if (id === FREE) {
    if (p.role !== FREE && p.custom)
      p.kit = loadout({ ...p.custom, basic: p.kit.basic });
    p.custom = null;
  } else {
    if (!allowed(p.hero, id)) return false;
    if (p.role === FREE) p.custom = { ...p.kit };

    p.kit = loadout({
      ...p.kit,
      wristId: id,
      deviceId: id,
    });
  }
  p.role = id;
  return true;
}
// An incompatible change keeps the current gear, including the user's edit.
export function checkGear(p) {
  p.kit = loadout(p.kit);
  if (p.role === FREE || activeRole(p.hero, p.role, p.kit) === p.role)
    return true;
  p.role = FREE;
  p.custom = null;
  return false;
}
// Level-one PvP equipment values from the audit, with the assault default for the medic.
export const classArmor = (id, base) => [274, 261, 261, 303, 274][id] ?? base;
export function repair(source, target, health, shield) {
  if (target.dead || target.r !== source.r) return 0;
  const factor = source.bonus?.healing ?? 1;
  const hp = Math.min(target.max - target.hp, health * factor);
  const armor = Math.min(target.cap - target.armor, shield * factor);
  target.hp += hp;
  target.armor += armor;
  if (source !== target && hp + armor > 0) {
    source.support += hp + armor;
    source.assistAmount =
      (source.assistTime > 0 ? source.assistAmount : 0) + hp + armor;
    source.assistTime = 0.9;
  }
  return hp + armor;
}
