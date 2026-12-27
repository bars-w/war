// Stable family IDs from the arsenal table. The order also gives deterministic
// replacements when a previously equipped family is unavailable to a new class.
export type WeaponRole = 0 | 1 | 2 | 3 | 4;
export type RangedFamilies = readonly [number, ...number[]];

export const CLASS_WEAPONS = Object.freeze([
  Object.freeze([0, 2, 8, 3] as const),
  Object.freeze([1, 8, 0, 2] as const),
  Object.freeze([6, 7, 2, 0] as const),
  Object.freeze([3, 2, 0, 5] as const),
  Object.freeze([5, 8, 0, 2] as const),
] as const);
export const RANGED = Object.freeze([0, 1, 2, 3, 5, 6, 7, 8] as const);

export const validWeaponRole = (role: unknown): role is WeaponRole =>
  typeof role === 'number' && Number.isInteger(role) && role >= 0 && role < CLASS_WEAPONS.length;

export const rangedForRole = (role: number): RangedFamilies => CLASS_WEAPONS[role] ?? CLASS_WEAPONS[0];

export const permitsFamily = (role: number, family: number): boolean =>
  family === 4 || family === 9 || rangedForRole(role).includes(family);

export function permitsSlot(role: number, family: number, slot: number): boolean {
  if (!validWeaponRole(role)) return false;
  if (slot === 2) return family === 4;
  if (slot === 3) return family === 9;
  return [1, 4, 5].includes(slot) && rangedForRole(role).includes(family);
}
