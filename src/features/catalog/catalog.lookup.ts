import { decodePackedGzipBase64 } from './catalog.inflate';
import { catalogPackedGzipBase64 } from './catalog.packed';
import type { CatalogItem, CatalogItemBase, WeaponRow } from './catalog.types';

const data = JSON.parse(decodePackedGzipBase64(catalogPackedGzipBase64)) as {
  readonly items: readonly CatalogItem[];
  readonly weapons: readonly WeaponRow[];
};
export const items: readonly CatalogItem[] = data.items;
export const weapons: readonly WeaponRow[] = data.weapons;
export const itemIndex: Map<number, CatalogItemBase> = new Map(
  items.map((item): [number, CatalogItemBase] => [item.ID, item]),
);
export const familyNames = [
  'Автомат',
  'Винтовка',
  'Дробовик',
  'Пулемёт',
  'Пистолет',
  'Зарядник',
  'Ракетница',
  'Огнемёт',
  'ПП',
  'Ближний бой',
] as const;
