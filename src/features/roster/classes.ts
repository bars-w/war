import { CLASS_WEAPONS, validWeaponRole, rangedForRole } from '../arsenal/access';
import { loadout, mainWeapons } from '../../data/data';
import type { Loadout, LoadoutOptions } from '../../data/data';
import { getLocale, t, type Locale } from '../../i18n';

// Class IDs follow the wrist and emplacement tables. Free builds never infer a class.
export const FREE = -1,
  ASSAULT = 0,
  INFILTRATOR = 1,
  DESTROYER = 2,
  DEFENDER = 3,
  MEDIC = 4;
export type ClassId = 0 | 1 | 2 | 3 | 4;
export type RoleState = ClassId | typeof FREE;
export interface RoleInfo {
  readonly name: string;
  readonly icon: string;
  readonly tint: string;
  readonly perk: string;
  readonly weapons: readonly number[];
  readonly schools?: readonly number[];
}
export interface RoleWithSchools extends RoleInfo {
  readonly schools: readonly number[];
}
export interface CareerPreset {
  role: number;
  kit: Loadout;
  equipped: number[];
}
export interface ArmoryProfile {
  hero: number;
  role: number;
  kit: Loadout;
  custom: Loadout | null;
  presets: Array<CareerPreset | null>;
  meta?: unknown;
}
export interface BonusHealing {
  readonly healing?: number;
}
export interface RepairTarget {
  r: number;
  dead: number;
  max: number;
  hp: number;
  shieldCap: number;
  shield: number;
}
export interface RepairSource extends RepairTarget {
  bonus?: BonusHealing | null;
  support: number;
  assistAmount: number;
  assistTime: number;
}

type RoleSeed = readonly [icon: string, tint: string, schools: readonly number[]];
const roleSeeds: readonly RoleSeed[] = [
  ['assault', '#ffc369', [0, 1, 2]],
  ['aim', '#cfabff', [4, 0, 2]],
  ['blast', '#ff9373', [3, 0, 4]],
  ['shield', '#6edfff', [1, 3, 4]],
  ['medic', '#62f4b2', [2, 1, 3]],
];

function roleName(id: number, locale: Locale): string {
  switch (id) {
    case 0:
      return t('role.assault.name', undefined, locale);
    case 1:
      return t('role.infiltrator.name', undefined, locale);
    case 2:
      return t('role.destroyer.name', undefined, locale);
    case 3:
      return t('role.defender.name', undefined, locale);
    case 4:
      return t('role.medic.name', undefined, locale);
    default:
      return t('role.free.name', undefined, locale);
  }
}

function rolePerk(id: number, locale: Locale): string {
  switch (id) {
    case 0:
      return t('role.assault.perk', undefined, locale);
    case 1:
      return t('role.infiltrator.perk', undefined, locale);
    case 2:
      return t('role.destroyer.perk', undefined, locale);
    case 3:
      return t('role.defender.perk', undefined, locale);
    case 4:
      return t('role.medic.perk', undefined, locale);
    default:
      return t('role.free.perk', undefined, locale);
  }
}

export const roles: readonly RoleWithSchools[] = roleSeeds.map(([icon, tint, schools], id) => ({
  get name(): string {
    return roleName(id, getLocale());
  },
  icon,
  tint,
  get perk(): string {
    return rolePerk(id, getLocale());
  },
  schools,
  weapons: CLASS_WEAPONS[id] ?? [],
}));
export const freeBuild: RoleInfo = {
  get name(): string {
    return roleName(-1, getLocale());
  },
  icon: 'slots',
  tint: '#c0d5e9',
  get perk(): string {
    return rolePerk(-1, getLocale());
  },
  weapons: mainWeapons,
};
export const roleInfo = (id: number): RoleInfo => roles[id] ?? freeBuild;
const unavailable: readonly number[] = [MEDIC, DESTROYER, DEFENDER, INFILTRATOR];
export function allowed(hero: unknown, id: unknown): id is ClassId {
  return (
    typeof hero === 'number' &&
    Number.isInteger(hero) &&
    unavailable[hero] !== undefined &&
    typeof id === 'number' &&
    Number.isInteger(id) &&
    roles[id] !== undefined &&
    unavailable[hero] !== id
  );
}
function fitsGadgets(id: unknown, kit: Loadout): boolean {
  return (
    typeof id === 'number' &&
    Number.isInteger(id) &&
    roles[id] !== undefined &&
    kit.wristId === id &&
    kit.deviceId === id
  );
}
export function fits(id: number, kit: Loadout): boolean {
  if (!fitsGadgets(id, kit)) return false;
  // The unmarked loadout is the legacy/reference sandbox. The real career
  // always has a weaponRole, stamped from the selected role after migration.
  const role = kit.weaponRole;
  if (!validWeaponRole(role)) return mainWeapons.includes(kit.main);
  const backup = kit.backup;
  if (!backup || backup.length !== 2) return false;
  return (
    role === id &&
    rangedForRole(id).includes(kit.main) &&
    new Set([kit.main, ...backup]).size === 3 &&
    backup.every((w) => rangedForRole(id).includes(w))
  );
}
export function activeRole(h: number, id: number, kit: Loadout): RoleState {
  return allowed(h, id) && fits(id, kit) ? id : FREE;
}
// Rebuild all five active slots without touching the model collection.
export function classKit(kit: LoadoutOptions | Loadout | null | undefined, role: unknown): Loadout {
  const id: ClassId = validWeaponRole(role) ? role : ASSAULT;
  return loadout({ ...(kit ?? {}), weaponRole: id, wristId: id, deviceId: id });
}
export function careerRole(hero: unknown, role: unknown): ClassId {
  return allowed(hero, role) ? role : ASSAULT;
}
export function normalizeCareerArmory<P extends ArmoryProfile>(p: P): P {
  p.role = careerRole(p.hero, p.role);
  p.kit = classKit(p.kit, p.role);
  p.custom = null;
  for (const entry of p.presets)
    if (entry) {
      const role = entry.role;
      entry.role = validWeaponRole(role) ? role : ASSAULT;
      entry.kit = classKit(entry.kit, entry.role);
    }
  return p;
}
export function chooseRole(p: ArmoryProfile, id: number): boolean {
  if (p.meta) {
    if (!allowed(p.hero, id)) return false;
    p.role = id;
    p.custom = null;
    p.kit = classKit(p.kit, id);
    return true;
  }

  if (id === FREE) {
    if (p.role !== FREE && p.custom)
      p.kit = loadout({
        ...p.custom,
        basic: p.kit.basic,
      });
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
// Career players always retain a named class. An unavailable hero class falls back to Assault.
export function checkClass(p: ArmoryProfile): boolean {
  const before = p.role;
  p.kit = loadout(p.kit);
  if (p.meta) {
    p.role = careerRole(p.hero, p.role);
    p.kit = classKit(p.kit, p.role);
    p.custom = null;
    return p.role === before;
  }
  if (p.role === FREE || activeRole(p.hero, p.role, p.kit) === p.role) return true;
  p.role = FREE;
  p.custom = null;
  return false;
}
// Base shield capacity by class, with the historical value as fallback.
export const classShield = (id: number, base: number): number => [274, 261, 261, 303, 274][id] ?? base;
export function repair(source: RepairSource, target: RepairTarget, health: number, shield: number): number {
  if (target.dead || target.r !== source.r) return 0;
  const factor = source.bonus?.healing ?? 1;
  const hp = Math.min(target.max - target.hp, health * factor);
  const restored = Math.min(target.shieldCap - target.shield, shield * factor);
  target.hp += hp;
  target.shield += restored;
  if (source !== target && hp + restored > 0) {
    source.support += hp + restored;
    source.assistAmount = (source.assistTime > 0 ? source.assistAmount : 0) + hp + restored;
    source.assistTime = 0.9;
  }
  return hp + restored;
}
