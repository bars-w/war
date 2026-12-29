import { catalog, heroes } from '../catalog/catalog.data';
import type { CatalogEntry } from '../catalog/catalog.types';
import { heroName } from '../../i18n/game-terms';

// Profile IDs are gameplay slots. Preserve the movement, upgrades and saves of v13.
export const slots = ['Selin', 'Noel', 'Aira', 'Ren'] as const;
export type CastSlot = (typeof slots)[number];
const baseNames: readonly string[] = slots.map((slot) => heroes[slot]);
/** Display names of the four v7 hero slots; active UI locale wins over archived catalog names. */
export const names: readonly string[] = new Proxy([...baseNames], {
  get(target, property, receiver): unknown {
    if (typeof property === 'string' && /^[0-3]$/.test(property)) return heroName(Number(property));
    return Reflect.get(target, property, receiver);
  },
});
export interface CastState {
  skin: boolean;
}
export const cast: CastState = { skin: false };
export interface WeaponVisualSpec {
  readonly TypeId: number;
  readonly BulletDescription: string;
  readonly Technology: string;
  readonly visualIndex?: number;
}
export function weaponItem(family: number, spec: WeaponVisualSpec): CatalogEntry | undefined {
  if (typeof spec.visualIndex === 'number' && Number.isInteger(spec.visualIndex))
    return catalog[spec.visualIndex];
  const kind = spec.BulletDescription;
  if (family === 9) {
    if (kind.includes('Hammer')) return catalog[15];
    if (kind.includes('Sword')) return catalog[14];
    if (kind.includes('Knife')) return catalog[12];
    if (kind.includes('Fist')) return catalog[13];
    return catalog[16];
  }
  if (family === 4) {
    if (spec.Technology !== 'physical' && spec.Technology !== 'medium') return catalog[11];
    if ([210000, 210023, 210073, 210074, 210081].includes(spec.TypeId)) return catalog[9];
    if ([210007, 210033, 210034, 210040, 210041].includes(spec.TypeId)) return catalog[10];
    return catalog[8];
  }
  const index = [0, 3, 2, 4, null, 5, 7, 6, 1][family];
  return index === null || index === undefined ? undefined : catalog[index];
}
export function weaponKey(item: CatalogEntry): string {
  return item.id + (cast.skin && item.skin ? '_Skin' : '');
}
