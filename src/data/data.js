import { names } from "./cast.js";
import { normalizeGear } from "../game/equipment/equipment.js";
import { baseGuns, models, rack } from "../game/equipment/arsenal.js";
import { validWeaponRole } from "../game/equipment/access.js";
import { getLevel } from "./levels.js";
export const W = getLevel().width,
  H = 1080,
  cl = (a, b, d) => Math.max(b, Math.min(a, d)),
  blue = "#56efff",
  red = "#ff5261",
  gold = "#ffb04e",
  ink = "#030a11",
  white = "#eafaff";
// v7 hero indexes are retained so existing profiles and rigs stay compatible.
export const baseStats = [
  [100, 100, 100],
  [150, 100, 50],
  [100, 50, 150],
  [50, 150, 100],
];
export const vitality = [300, 300, 300, 300],
  protection = baseStats.map(([, armor]) =>
    Math.round(274 + (armor - 100) * 0.42),
  ),
  pace = baseStats.map(([speed]) => Math.round(345 + (speed - 100) * 1.2));
export const floors = getLevel().floors;
export function floorY([x, y, X, Y], u) {
  return y + ((Y - y) * (u - x)) / (X - x);
}
export const guns = baseGuns;
export const info = [
  [
    names[0],
    "Крылья",
    "Удерживай прыжок для полёта. Отпусти, чтобы восстановить тягу.",
  ],
  [
    names[1],
    "Двойной прыжок",
    "Нажми прыжок повторно в воздухе. Прижмись к боковой стене, чтобы зацепиться и оттолкнуться.",
  ],
  [
    names[2],
    "Рывок",
    "Повторный прыжок в воздухе — рывок по направлению движения или прицела.",
  ],
  [
    names[3],
    "Антигравитация",
    "Удерживай прыжок для подъёма. Зажми S во время полёта, чтобы зависнуть.",
  ],
];
export const mainWeapons = [0, 1, 2, 3, 5, 6, 7, 8];
export const wrists = ["Ракета", "Дротик", "Граната", "Щит", "Леч. граната"];
export const stations = ["Турель", "Ловушка", "Мина", "Купол", "Медстанция"];
export const damageScale = baseStats.map(([, , power]) => power / 100);
export function loadout(options = {}) {
  const weaponRole = validWeaponRole(options.weaponRole)
    ? options.weaponRole
    : undefined;
  const slots = rack({
    main: options.main,
    backup: options.backup,
    weaponRole,
  });
  const main = slots[0];
  const wristId =
    Number.isInteger(options.wristId) && wrists[options.wristId]
      ? options.wristId
      : 0;
  const deviceId =
    Number.isInteger(options.deviceId) && stations[options.deviceId]
      ? options.deviceId
      : 0;
  return {
    main,
    models: models(options.models),
    backup: slots.slice(3),
    ...(weaponRole !== undefined ? { weaponRole } : {}),
    gear: normalizeGear(options, wristId, deviceId),
    side: 4,
    knife: 9,
    wristId,
    deviceId,
    wrist: wrists[wristId],
    device: stations[deviceId],
    basic: options.basic !== false,
  };
}
