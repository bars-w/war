import { RANGED, rangedForRole, validWeaponRole, permitsSlot } from './access';
import { installVariants } from './variants';
import { modifyGun } from './equipment';
import { items, weapons, itemIndex, familyNames } from '../catalog/catalog.lookup';
import type { GearSource } from './equipment';
import type { ArsenalWeapon } from './arsenal.types';
export { items, weapons, itemIndex, familyNames };
export type { ArsenalWeapon } from './arsenal.types';

export interface WeaponKit extends GearSource {
  models?: readonly number[] | null;
}
export interface RackOptions {
  main?: number;
  backup?: readonly number[] | null;
  weaponRole?: unknown;
}
export interface ArmoryKit extends RackOptions {
  models: number[];
}
export interface AmmoCarrier extends WeaponKit {
  models: readonly number[];
  ammo: number[];
  reserve: number[];
  reload: number;
}
export type WeaponRack = [number, number, number, ...number[]];
export type GunSummary = readonly [
  family: string,
  clipSize: number,
  fireRate: number,
  damage: number,
  bulletSpeed: number,
  reloadTime: number,
];

export const baseIds = [
  240000, 250000, 220001, 260000, 210048, 290000, 270000, 280001, 230064, 200000,
] as const;
export const families = [
  'assaultrifle',
  'rifle',
  'shotgun',
  'machinegun',
  'handgun',
  'support',
  'launcher',
  'sprayer',
  'smg',
  'melee',
] as const;
const familyList: readonly string[] = families;
export const byId: Map<number, ArsenalWeapon> = new Map(
  weapons.map((w): [number, ArsenalWeapon] => [w.TypeId, w]),
);
installVariants(byId, itemIndex, baseIds);
export const weaponSlot = (w: Pick<ArsenalWeapon, 'subclass'>): number => familyList.indexOf(w.subclass);
export const playable = (id: unknown): id is number =>
  typeof id === 'number' && Number.isInteger(id) && id >= 200000 && id < 300000 && byId.has(id);
function requireWeapon(id: number | undefined): ArsenalWeapon {
  const weapon = id === undefined ? undefined : byId.get(id);
  if (!weapon) throw new Error('Unknown weapon id: ' + String(id));
  return weapon;
}
export const models = (ids?: readonly number[] | null): number[] =>
  baseIds.map((base, i) => {
    const id = ids?.[i];
    if (!playable(id)) return base;
    const weapon = byId.get(id);
    return weapon !== undefined && weaponSlot(weapon) === i ? id : base;
  });
export const model = (kit: WeaponKit | null | undefined, family: number): ArsenalWeapon =>
  modifyGun(kit, family, requireWeapon(kit?.models?.[family] ?? baseIds[family]));
export const modelName = (kit: WeaponKit | null | undefined, family: number): string => {
  const gun = model(kit, family);
  return itemIndex.get(gun.TypeId)?.NAME_RU ?? '';
};
export const baseGuns: readonly GunSummary[] = baseIds.map((id, i) => {
  const w = requireWeapon(id);
  const name = familyNames[i];
  if (name === undefined) throw new Error('Unknown weapon family index: ' + i);
  return [name, w.ClipSize, w.FireRate, w.Damage, w.BulletSpeed, w.ReloadTime] as const;
});
// One source unit is three arena units. Preserve time of flight and weapon DPS.
export const unit = 3;
export const reserveSize = (gun: Pick<ArsenalWeapon, 'subclass' | 'ClipSize'>): number =>
  gun.subclass === 'melee' ? 39 : gun.ClipSize * 4;
export function replenish(a: AmmoCarrier): void {
  a.ammo = a.models.map((_, i) => model(a, i).ClipSize);
  a.reserve = a.models.map((id, w) =>
    Math.round(reserveSize(requireWeapon(id)) * (model(a, w).stockBonus ?? 1)),
  );
  a.reload = 0;
}
const isNumberArray = (value: unknown): value is readonly number[] => Array.isArray(value);
export function rack(kit: RackOptions): WeaponRack {
  const role = kit.weaponRole;
  const restricted = validWeaponRole(role);
  const allowedFamilies = restricted ? rangedForRole(role) : RANGED;
  const main = kit.main !== undefined && allowedFamilies.includes(kit.main) ? kit.main : allowedFamilies[0];
  const backup = isNumberArray(kit.backup) ? kit.backup : [];
  const rest = [...new Set([...backup, ...(restricted ? allowedFamilies : [1, 2, 0, 3])])].filter(
    (w) => w !== main && allowedFamilies.includes(w),
  );
  return [main, 4, 9, ...rest.slice(0, 2)];
}
export function arm(kit: ArmoryKit, id: number, slot = 1): boolean {
  if (!playable(id)) return false;
  const family = weaponSlot(requireWeapon(id));
  if (validWeaponRole(kit.weaponRole) && !permitsSlot(kit.weaponRole, family, slot)) return false;
  kit.models = [...kit.models];
  kit.models[family] = id;
  if (family !== 4 && family !== 9) {
    const slots = rack(kit),
      dest = slot === 4 || slot === 5 ? slot - 1 : 0;
    if (slots.includes(family)) {
      const target = slots.indexOf(family);
      const displaced = slots[dest];
      if (displaced !== undefined) slots[target] = displaced;
    }
    slots[dest] = family;
    const first = slots[0];
    if (first !== undefined) kit.main = first;
    kit.backup = slots.slice(3);
  }
  return true;
}
export const technology: Readonly<Record<string, string>> = {
  physical: 'Физическая',
  medium: 'Физическая',
  energy: 'Энергетическая',
  chemical: 'Химическая',
  plasma: 'Плазма',
  fire: 'Огонь',
  ion: 'Ионная',
  lightenergy: 'Лёгкая энергия',
  electro: 'Электричество',
  demon: 'Демон',
  angel: 'Ангел',
  cleartech: 'Техника',
};
export const group = (id: number): string => {
  if (playable(id)) return 'Оружие';
  const prefix = Math.floor(id / 10000);
  if (prefix >= 11 && prefix <= 19) return 'Броня и облик';
  if (prefix === 40 || prefix === 41) return 'Гаджеты';
  if (prefix >= 50 && prefix <= 53) return 'Импланты';
  if (prefix >= 60 && prefix <= 62) return 'Модули';
  if ([63, 80, 81].includes(prefix)) return 'Боеприпасы';
  if ([70, 71].includes(prefix)) return 'Ресурсы';
  return 'Прочее';
};
