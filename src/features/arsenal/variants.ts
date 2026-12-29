import type { CatalogItemBase } from '../catalog/catalog.types';
import type { ArsenalWeapon } from './arsenal.types';
import { getLocale, type Locale } from '../../i18n';

// Stable numeric IDs reserved for Sector 07's curated arsenal. No imported weapon
// is unlocked simply because it exists in the underlying reference database.
export const variantIds: number[][] = Array.from({ length: 10 }, (_, family) =>
  Array.from(
    { length: family === 9 ? 6 : [5, 7].includes(family) ? 1 : 4 },
    (_, i) => 299100 + family * 10 + i,
  ),
);
export const variantKinds = ['standard', 'chemical', 'energy', 'fire'] as const;
const VARIANT_LABELS_RU = ['Стандарт', 'Химический', 'Энергетический', 'Огненный'] as const;
const VARIANT_LABELS_EN = ['Standard', 'Chemical', 'Energy', 'Fire'] as const;
/** Crafting variant labels; numeric indices are stable across languages. */
export const variantLabels: readonly string[] = new Proxy([...VARIANT_LABELS_RU] as string[], {
  get(target, property, receiver): unknown {
    if (typeof property === 'string' && /^[0-3]$/.test(property)) {
      const index = Number(property);
      return (getLocale() === 'en' ? VARIANT_LABELS_EN : VARIANT_LABELS_RU)[index];
    }
    return Reflect.get(target, property, receiver);
  },
});
export const baseNames = [
  'VLR-7 Такт',
  'ORION-SR Зенит',
  'KSR-4 Раскат',
  'MAR-12 Метроном',
  'PD-9 Шанс',
  'GPM-30 Лавина',
  'RKT-5 Комета',
  'FTL-6 Зарево',
  'OSA-9 Стриж',
  'K-1 Шип',
] as const;
export type VariantKind = (typeof variantKinds)[number];
type MeleeVariant = readonly [
  name: string,
  bullet: string,
  visualIndex: number,
  damage: number,
  speed: number,
  range: number,
];
const melee: readonly MeleeVariant[] = [
  ['K-1 Шип', 'Knife_Melee', 12, 1, 1, 1],
  ['KAGE-9 Разряд', 'Sword_Melee', 14, 1.22, 0.82, 1.15],
  ['S-2 Прилив', 'Fist_Melee', 13, 0.77, 1.3, 0.85],
  ['T-3 Обвал', 'Hammer_Melee', 15, 1.5, 0.67, 1.05],
  ['TS-5 Шокер', 'Taser_Melee', 16, 0.89, 1.12, 0.95],
  ['KAGE-X Сабля', 'Sword_Melee', 14, 1.1, 0.91, 1.1],
];
const EN_BASE_NAMES = [
  'VLR-7 Tact',
  'ORION-SR Zenith',
  'KSR-4 Rumble',
  'MAR-12 Metronome',
  'PD-9 Chance',
  'GPM-30 Avalanche',
  'RKT-5 Comet',
  'FTL-6 Afterglow',
  'OSA-9 Swift',
  'K-1 Thorn',
] as const;
const EN_MELEE_NAMES = [
  'K-1 Thorn',
  'KAGE-9 Discharge',
  'S-2 Tide',
  'T-3 Rockfall',
  'TS-5 Taser',
  'KAGE-X Saber',
] as const;
/** Display name of a crafted variant in the requested language; variants never fall back to mixed script. */
export function variantName(family: number, index: number, locale: Locale = getLocale()): string {
  if (family === 9) {
    return locale === 'en' ? (EN_MELEE_NAMES[index] ?? '') : (melee[index]?.[0] ?? '');
  }
  if (index < 0 || index > 3) return '';
  const base = (locale === 'en' ? EN_BASE_NAMES : baseNames)[family] ?? '';
  return base + (variantSuffix[index] ?? '');
}
const variantDamage = [1, 0.8, 1.25, 1.05] as const;
const variantSpeed = [1, 1.25, 0.8, 1] as const;
const variantTech = ['physical', 'chemical', 'energy', 'fire'] as const;
const variantSuffix = ['', ' · CH', ' · EN', ' · FX'] as const;
const variantRarity = [0, 2, 2, 5] as const;
const familyVisualIndex = [0, 3, 2, 4, 8, 5, 7, 6, 1] as const;
export function installVariants(
  byId: Map<number, ArsenalWeapon>,
  itemIndex: Map<number, CatalogItemBase>,
  baseIds: readonly number[],
): void {
  variantIds.forEach((ids, family) => {
    const baseId = baseIds[family];
    const source = baseId === undefined ? undefined : byId.get(baseId);
    if (!source) return;
    ids.forEach((id, i) => {
      const m = family === 9 ? melee[i] : undefined;
      const damage = m ? m[3] : (variantDamage[i] ?? 1);
      const speed = m ? m[4] : (variantSpeed[i] ?? 1);
      const tech = m
        ? 'physical'
        : [5, 7].includes(family)
          ? source.Technology
          : (variantTech[i] ?? 'physical');
      const nameRu = variantName(family, i, 'ru');
      const nameEn = variantName(family, i, 'en') || nameRu;
      const gun: ArsenalWeapon = {
        ...source,
        TypeId: id,
        Technology: tech,
        Damage: source.Damage * damage,
        FireRate: source.FireRate / speed,
        Range: source.Range * (m ? m[5] : 1),
        BulletDescription: m ? m[1] : source.BulletDescription,
        visualIndex: m ? m[2] : (familyVisualIndex[family] ?? 0),
        fixedVariant: true,
        Rarity: m ? (i ? 2 : 0) : (variantRarity[i] ?? 0),
        Level: 1,
      };
      byId.set(id, gun);
      itemIndex.set(id, { ID: id, NAME_RU: nameRu, NAME_EN: nameEn });
    });
  });
}
