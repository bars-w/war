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
