import { describe, expect, it } from 'vitest';
import { DEFAULT_LOCALE, SUPPORTED_LOCALES, detectLocale, normalizeLocale } from './index';

describe('i18n locale policy', () => {
  it('normalizes English tags to en', () => {
    for (const tag of ['en', 'EN', 'en-US', 'en_GB', ' en-AU ', 'En-us']) {
      expect(normalizeLocale(tag)).toBe('en');
    }
    expect(SUPPORTED_LOCALES).toEqual(['ru', 'en']);
    expect(DEFAULT_LOCALE).toBe('ru');
  });

  it('normalizes Russian and East Slavic tags to ru', () => {
    for (const tag of ['ru', 'RU', 'ru-RU', 'ru_RU', ' uk ', 'uk-UA', 'ua', 'be', 'be-BY']) {
      expect(normalizeLocale(tag)).toBe('ru');
    }
  });

  it('falls back to ru for unsupported, empty, malformed and non-string tags', () => {
    for (const tag of ['de-DE', 'fr', 'kk', 'english', '', '   ', null, undefined, 42, {}, []]) {
      expect(normalizeLocale(tag)).toBe('ru');
    }
  });

  it('detects the first supported candidate and skips unsupported or malformed ones', () => {
    expect(detectLocale([])).toBe('ru');
    expect(detectLocale(null)).toBe('ru');
    expect(detectLocale(undefined)).toBe('ru');
    expect(detectLocale(['en'])).toBe('en');
    expect(detectLocale(['en-US', 'ru'])).toBe('en');
    expect(detectLocale(['ru', 'en'])).toBe('ru');
    expect(detectLocale(['uk', 'en'])).toBe('ru');
    expect(detectLocale(['fr-FR', 'de', 'en-GB'])).toBe('en');
    expect(detectLocale(['de', 'fr'])).toBe('ru');
    expect(detectLocale([undefined, 7, null, '', 'EN-us'])).toBe('en');
    expect(detectLocale(new Set(['de', 'ru-RU', 'en']))).toBe('ru');
  });
});
