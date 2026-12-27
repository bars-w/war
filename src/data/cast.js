import { catalog, heroes } from "./catalog.mjs";

// Profile IDs are gameplay slots. Preserve the movement, upgrades and saves of v13.
export const slots = ["Selin", "Noel", "Aira", "Ren"];
export const names = slots.map((slot) => heroes[slot]);
export const cast = { skin: false };
export function weaponItem(family, spec) {
  if (Number.isInteger(spec.visualIndex)) return catalog[spec.visualIndex];
  const kind = spec.BulletDescription;
  if (family === 9) {
    if (kind.includes("Hammer")) return catalog[15];
    if (kind.includes("Sword")) return catalog[14];
    if (kind.includes("Knife")) return catalog[12];
    if (kind.includes("Fist")) return catalog[13];
    return catalog[16];
  }
  if (family === 4) {
    if (spec.Technology !== "physical" && spec.Technology !== "medium")
      return catalog[11];
    if ([210000, 210023, 210073, 210074, 210081].includes(spec.TypeId))
      return catalog[9];
    if ([210007, 210033, 210034, 210040, 210041].includes(spec.TypeId))
      return catalog[10];
    return catalog[8];
  }
  return catalog[[0, 3, 2, 4, null, 5, 7, 6, 1][family]];
}
export function weaponKey(item) {
  return item.id + (cast.skin && item.skin ? "_Skin" : "");
}
