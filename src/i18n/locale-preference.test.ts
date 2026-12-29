import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  LOCALE_STORAGE_KEY,
  readLocalePreference,
  writeLocalePreference,
  type LocalePreferenceStorage,
} from './locale-preference';
import { createPlatformAdapter } from '../platform/web';

afterEach(() => vi.unstubAllGlobals());

function memory(
  initial: Record<string, string> = {},
): LocalePreferenceStorage & { readonly values: Record<string, string> } {
  const values: Record<string, string> = { ...initial };
  return {
    values,
    getItem: (key) => (key in values ? (values[key] ?? null) : null),
    setItem: (key, value) => {
      values[key] = value;
    },
  };
}

describe('web UI language preference', () => {
  it('returns undefined when no explicit supported preference exists', () => {
    expect(readLocalePreference(memory())).toBeUndefined();
    expect(readLocalePreference(memory(), '')).toBeUndefined();
    expect(readLocalePreference(null)).toBeUndefined();
    expect(readLocalePreference(undefined)).toBeUndefined();
    expect(readLocalePreference(memory({ [LOCALE_STORAGE_KEY]: '' }))).toBeUndefined();
    expect(readLocalePreference(memory({ [LOCALE_STORAGE_KEY]: 'de' }))).toBeUndefined();
  });

  it('reads stored English and Russian tags, including regional variants', () => {
    expect(readLocalePreference(memory({ [LOCALE_STORAGE_KEY]: 'en' }))).toBe('en');
    expect(readLocalePreference(memory({ [LOCALE_STORAGE_KEY]: 'en-US' }))).toBe('en');
    expect(readLocalePreference(memory({ [LOCALE_STORAGE_KEY]: 'en_GB' }))).toBe('en');
    expect(readLocalePreference(memory({ [LOCALE_STORAGE_KEY]: 'ru' }))).toBe('ru');
    expect(readLocalePreference(memory({ [LOCALE_STORAGE_KEY]: 'ru-RU' }))).toBe('ru');
    expect(readLocalePreference(memory({ [LOCALE_STORAGE_KEY]: 'be' }))).toBe('ru');
    expect(readLocalePreference(memory({ [LOCALE_STORAGE_KEY]: 'de-AT' }))).toBeUndefined();
  });

  it('uses ?lang= as an override over the stored preference and ignores unsupported query values', () => {
    const storage = memory({ [LOCALE_STORAGE_KEY]: 'ru' });
    expect(readLocalePreference(storage, '?lang=en')).toBe('en');
    expect(readLocalePreference(storage, '?platform=vk&lang=en-US')).toBe('en');
    expect(readLocalePreference(storage, '?lang=de')).toBe('ru');
    expect(readLocalePreference(memory({ [LOCALE_STORAGE_KEY]: 'en' }), '?lang=ru')).toBe('ru');
    expect(readLocalePreference(memory({ [LOCALE_STORAGE_KEY]: 'en' }), '?lang=xx')).toBe('en');
  });

  it('survives a throwing storage and still honors the query override', () => {
    const broken: LocalePreferenceStorage = {
      getItem: () => {
        throw new Error('storage denied');
      },
      setItem: () => {
        throw new Error('storage denied');
      },
    };
    expect(readLocalePreference(broken)).toBeUndefined();
    expect(readLocalePreference(broken, '?lang=en')).toBe('en');
    expect(writeLocalePreference(broken, 'en')).toBe(false);
  });

  it('writes normalized values under the stable preference key', () => {
    const storage = memory();
    expect(writeLocalePreference(storage, 'en')).toBe(true);
    expect(storage.values[LOCALE_STORAGE_KEY]).toBe('en');
    expect(readLocalePreference(storage)).toBe('en');
    expect(writeLocalePreference(storage, 'ru')).toBe(true);
    expect(storage.values[LOCALE_STORAGE_KEY]).toBe('ru');
    expect(readLocalePreference(storage)).toBe('ru');
    expect(Object.keys(storage.values)).toEqual([LOCALE_STORAGE_KEY]);
  });

  it('is consumed by the standalone web platform adapter without changing its default', () => {
    const values: Record<string, string> = {};
    vi.stubGlobal('window', {
      localStorage: {
        getItem: (key: string) => values[key] ?? null,
        setItem: (key: string, value: string) => {
          values[key] = value;
        },
      },
      location: { search: '' },
    });
    const adapter = createPlatformAdapter();
    expect(adapter.locale).toBeUndefined();
    expect(adapter.storage.getItem(LOCALE_STORAGE_KEY)).toBeNull();
    writeLocalePreference(adapter.storage, 'en');
    expect(adapter.locale).toBe('en');
    (window as unknown as { location: { search: string } }).location.search = '?lang=ru';
    expect(adapter.locale).toBe('ru');
  });
});
