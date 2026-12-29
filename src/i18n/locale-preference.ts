/**
 * Persisted UI language preference for hosts without their own language API
 * (the standalone web build). Platform language (VK/Playgama) remains the
 * default when no stored/query preference exists.
 */
export const LOCALE_STORAGE_KEY = 'sector07.locale';

export interface LocalePreferenceStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function supportedLocaleTag(value: unknown): 'ru' | 'en' | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (/^en([-_].*)?$/i.test(trimmed)) return 'en';
  if (/^(ru|uk|be)([-_].*)?$/i.test(trimmed)) return 'ru';
  return undefined;
}

/**
 * Resolves an explicit language override for the web build. The `?lang=`
 * query wins over the stored preference; unsupported or unreadable values are
 * ignored so the host/default locale remains in charge.
 */
export function readLocalePreference(
  storage: Partial<LocalePreferenceStorage> | null | undefined,
  search = '',
): 'ru' | 'en' | undefined {
  let stored: string | null = null;
  try {
    stored = storage?.getItem?.(LOCALE_STORAGE_KEY) ?? null;
  } catch {
    // Unavailable storage leaves the host/default locale in charge.
  }
  let query: string | null = null;
  try {
    query = new URLSearchParams(search).get('lang');
  } catch {
    // Malformed search strings are ignored like unsupported values.
  }
  return supportedLocaleTag(query) ?? supportedLocaleTag(stored);
}

/** Stores a normalized supported language ('ru' or 'en') for the next launch. */
export function writeLocalePreference(storage: LocalePreferenceStorage, locale: 'ru' | 'en'): boolean {
  try {
    storage.setItem(LOCALE_STORAGE_KEY, locale);
    return true;
  } catch {
    return false;
  }
}
