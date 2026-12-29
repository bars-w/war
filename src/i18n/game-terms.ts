import { getLocale, t } from './core';
import type { Locale } from './locale';

/** Localized hero ability title used by hero info tuples in data. */
export function heroTitle(hero: number, locale: Locale = getLocale()): string {
  switch (hero) {
    case 0:
      return t('hero.selin.title', undefined, locale);
    case 1:
      return t('hero.noel.title', undefined, locale);
    case 2:
      return t('hero.aira.title', undefined, locale);
    case 3:
      return t('hero.ren.title', undefined, locale);
    default:
      return '';
  }
}

/** Localized hero ability description used by hero info tuples in data. */
export function heroDescription(hero: number, locale: Locale = getLocale()): string {
  switch (hero) {
    case 0:
      return t('hero.selin.description', undefined, locale);
    case 1:
      return t('hero.noel.description', undefined, locale);
    case 2:
      return t('hero.aira.description', undefined, locale);
    case 3:
      return t('hero.ren.description', undefined, locale);
    default:
      return '';
  }
}

/** Localized wrist gadget label. */
export function wristName(id: number, locale: Locale = getLocale()): string {
  switch (id) {
    case 0:
      return t('wrist.rocket', undefined, locale);
    case 1:
      return t('wrist.dart', undefined, locale);
    case 2:
      return t('wrist.grenade', undefined, locale);
    case 3:
      return t('wrist.shield', undefined, locale);
    case 4:
      return t('wrist.heal', undefined, locale);
    default:
      return '';
  }
}

/** Localized deployed station label. */
export function stationName(id: number, locale: Locale = getLocale()): string {
  switch (id) {
    case 0:
      return t('station.turret', undefined, locale);
    case 1:
      return t('station.trap', undefined, locale);
    case 2:
      return t('station.mine', undefined, locale);
    case 3:
      return t('station.dome', undefined, locale);
    case 4:
      return t('station.med', undefined, locale);
    default:
      return '';
  }
}

const EN_LOOKALIKES: Readonly<Record<string, string>> = {
  А: 'A',
  В: 'B',
  Е: 'E',
  К: 'K',
  М: 'M',
  Н: 'N',
  О: 'O',
  Р: 'P',
  П: 'P',
  С: 'C',
  Т: 'T',
  У: 'U',
  Х: 'X',
  а: 'a',
  е: 'e',
  о: 'o',
  р: 'p',
  с: 'c',
  у: 'u',
  х: 'x',
};
const ANY_CYRILLIC = /[\u0400-\u04ff]/;

/**
 * Picks the catalog item's localized name. English rows occasionally contain
 * Cyrillic lookalike letters (for example Cyrillic М in model suffixes); those
 * are normalized to their Latin counterparts. Rows without a clean English
 * name fall back to Russian instead of showing mixed-script mojibake.
 */
export function catalogItemName(
  item: { readonly NAME_RU?: string; readonly NAME_EN?: string } | null | undefined,
  locale: Locale = getLocale(),
): string {
  if (!item) return '';
  if (locale === 'en') {
    const raw = (item.NAME_EN ?? '').trim();
    if (raw.length > 0) {
      const normalized = raw.replace(/[АВЕКМНОПРСТУХаеорсух]/g, (letter) => EN_LOOKALIKES[letter] ?? letter);
      if (!ANY_CYRILLIC.test(normalized) && /[A-Za-z]/.test(normalized)) return normalized;
    }
  }
  return (item.NAME_RU ?? '').trim();
}

/** Localized weapon family label; ids follow the canonical ten families order. */
export function weaponFamilyName(id: number, locale: Locale = getLocale()): string {
  switch (id) {
    case 0:
      return t('weapon.family.assault', undefined, locale);
    case 1:
      return t('weapon.family.rifle', undefined, locale);
    case 2:
      return t('weapon.family.shotgun', undefined, locale);
    case 3:
      return t('weapon.family.machinegun', undefined, locale);
    case 4:
      return t('weapon.family.pistol', undefined, locale);
    case 5:
      return t('weapon.family.charger', undefined, locale);
    case 6:
      return t('weapon.family.launcher', undefined, locale);
    case 7:
      return t('weapon.family.flamethrower', undefined, locale);
    case 8:
      return t('weapon.family.smg', undefined, locale);
    case 9:
      return t('weapon.family.melee', undefined, locale);
    default:
      return '';
  }
}

/** Localized display name of a v7 hero slot (0 Selin, 1 Noel, 2 Aira, 3 Ren). */
export function heroName(hero: number, locale: Locale = getLocale()): string {
  switch (hero) {
    case 0:
      return t('hero.selin.name', undefined, locale);
    case 1:
      return t('hero.noel.name', undefined, locale);
    case 2:
      return t('hero.aira.name', undefined, locale);
    case 3:
      return t('hero.ren.name', undefined, locale);
    default:
      return '';
  }
}
