import { names } from '../features/roster/cast';
import { heroDescription, heroName, heroTitle, stationName, wristName } from '../i18n/game-terms';
import { baseGuns, models, rack } from '../features/arsenal/arsenal';
import { validWeaponRole } from '../features/arsenal/access';
import { getLevel } from '../features/arena/config';
import type { WeaponRole } from '../features/arsenal/access';
import type { GunSummary, WeaponRack } from '../features/arsenal/arsenal';

export const W = getLevel(undefined).width,
  H = 1080,
  cl = (a: number, b: number, d: number): number => Math.max(b, Math.min(a, d)),
  blue = '#56efff',
  red = '#ff5261',
  gold = '#ffb04e',
  ink = '#030a11',
  white = '#eafaff';
export type BaseStat = readonly [hp: number, shield: number, power: number];
// v7 hero indexes are retained so existing profiles and rigs stay compatible.
export const baseStats: readonly BaseStat[] = [
  [100, 100, 100],
  [150, 100, 50],
  [100, 50, 150],
  [50, 150, 100],
];
export const vitality: readonly number[] = [300, 300, 300, 300],
  protection: number[] = baseStats.map(([, shield]) => Math.round(274 + (shield - 100) * 0.42)),
  pace: number[] = baseStats.map(([speed]) => Math.round(345 + (speed - 100) * 1.2));
export const floors = getLevel(undefined).floors;
export type FloorLine = readonly [x: number, y: number, X: number, Y: number, ...rest: unknown[]];
export function floorY([x, y, X, Y]: FloorLine, u: number): number {
  return y + ((Y - y) * (u - x)) / (X - x);
}
export const guns: readonly GunSummary[] = baseGuns;
export type HeroInfo = readonly [name: string, title: string, description: string];
function heroInfo(name: string, hero: number): HeroInfo {
  const base: [string, string, string] = [name, '', ''];
  return new Proxy(base, {
    get(target, property, receiver): unknown {
      if (property === '0') return heroName(hero);
      if (property === '1') return heroTitle(hero);
      if (property === '2') return heroDescription(hero);
      return Reflect.get(target, property, receiver);
    },
  });
}
export const info: readonly HeroInfo[] = [
  heroInfo(names[0] ?? '', 0),
  heroInfo(names[1] ?? '', 1),
  heroInfo(names[2] ?? '', 2),
  heroInfo(names[3] ?? '', 3),
];
export const mainWeapons: readonly number[] = [0, 1, 2, 3, 5, 6, 7, 8];
function namedList(
  size: 5,
  label: (index: number) => string,
): readonly [string, string, string, string, string];
function namedList(size: number, label: (index: number) => string): readonly string[];
function namedList(size: number, label: (index: number) => string): readonly string[] {
  const base = Array.from({ length: size }, () => '');
  return new Proxy(base, {
    get(target, property, receiver): unknown {
      if (typeof property === 'string' && /^\d+$/.test(property)) {
        const index = Number(property);
        if (index >= 0 && index < size) return label(index);
      }
      return Reflect.get(target, property, receiver);
    },
  });
}
/** Wrist gadget labels; entries follow the active UI locale. */
export const wrists: readonly [string, string, string, string, string] = namedList(5, wristName);
/** Deployed station labels; entries follow the active UI locale. */
export const stations: readonly [string, string, string, string, string] = namedList(5, stationName);
export const damageScale: number[] = baseStats.map(([, , power]) => power / 100);
export interface LoadoutOptions {
  main?: number;
  backup?: readonly number[] | null;
  models?: readonly number[] | null;
  wristId?: number;
  deviceId?: number;
  weaponRole?: unknown;
  basic?: boolean;
}
export interface Loadout {
  main: number;
  models: number[];
  backup: number[];
  weaponRole?: WeaponRole;
  side: 4;
  knife: 9;
  wristId: number;
  deviceId: number;
  wrist: string;
  device: string;
  basic: boolean;
}
export function loadout(options: LoadoutOptions = {}): Loadout {
  const weaponRole = validWeaponRole(options.weaponRole) ? options.weaponRole : undefined;
  const slots: WeaponRack = rack({
    main: options.main,
    backup: options.backup,
    weaponRole,
  });
  const main = slots[0];
  const wristChoice = options.wristId;
  const wristId =
    wristChoice !== undefined && Number.isInteger(wristChoice) && wrists[wristChoice] !== undefined
      ? wristChoice
      : 0;
  const deviceChoice = options.deviceId;
  const deviceId =
    deviceChoice !== undefined && Number.isInteger(deviceChoice) && stations[deviceChoice] !== undefined
      ? deviceChoice
      : 0;
  return {
    main,
    models: models(options.models),
    backup: slots.slice(3),
    ...(weaponRole !== undefined ? { weaponRole } : {}),
    side: 4,
    knife: 9,
    wristId,
    deviceId,
    wrist: wrists[wristId] ?? wrists[0],
    device: stations[deviceId] ?? stations[0],
    basic: options.basic !== false,
  };
}
