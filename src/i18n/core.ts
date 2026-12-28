import { MESSAGES, type MessageKey } from './catalog';
import { DEFAULT_LOCALE, normalizeLocale, type Locale } from './locale';

/** Values accepted for `{name}` interpolation: plain strings or finite numbers. */
export type MessageParams = Readonly<Record<string, string | number>>;

export type MessageCatalog = Readonly<Record<string, string>>;
export type MessageCatalogs = Readonly<Record<Locale, MessageCatalog>>;

/** Translator facade bound to one locale; `t` keeps the key union type-safe. */
export interface Translator {
  readonly locale: Locale;
  t(key: MessageKey, params?: MessageParams): string;
}

// The active locale is pure module state (no DOM/SDK access). WarApp sets it
// once after platform.init(); UI modules and controllers call the free `t()`
// and therefore read the current app locale. Tests that call modules directly
// get `ru` by default, matching the pre-i18n behavior.
let activeLocale: Locale = DEFAULT_LOCALE;

/** Returns the active UI locale (`ru` until WarApp or a test calls setLocale). */
export function getLocale(): Locale {
  return activeLocale;
}

/**
 * Sets the active UI locale from any platform tag (`en-US`, `uk`, undefined…)
 * and returns the normalized supported locale. Unknown values fall back to `ru`.
 */
export function setLocale(locale: unknown): Locale {
  activeLocale = normalizeLocale(locale);
  return activeLocale;
}

/** Restores the default `ru` locale; intended for test isolation. */
export function resetLocale(): void {
  activeLocale = DEFAULT_LOCALE;
}

/**
 * Replaces `{name}` placeholders with string/number params. The substitution
 * is single-pass (inserted values are never re-expanded), HTML is NOT escaped
 * here (UI layers escape before inserting into markup), and a missing,
 * non-primitive or non-finite parameter leaves its placeholder untouched.
 */
export function interpolate(template: string, params?: MessageParams | null): string {
  if (params === undefined || params === null) return template;
  return template.replace(/\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (placeholder, name: string) => {
    if (!Object.prototype.hasOwnProperty.call(params, name)) return placeholder;
    const value = params[name];
    if (typeof value === 'string') return value;
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);
    return placeholder;
  });
}

/**
 * Resolves a raw message using the requested locale first, then the other
 * supported catalog, and returns undefined for unknown keys. Empty catalog
 * values are treated as missing so a fallback can still apply.
 */
export function selectMessage(catalogs: MessageCatalogs, locale: Locale, key: string): string | undefined {
  const order: readonly Locale[] = locale === 'en' ? ['en', 'ru'] : ['ru', 'en'];
  for (const candidate of order) {
    const value = catalogs[candidate][key];
    if (typeof value === 'string' && value.length > 0) return value;
  }
  return undefined;
}

/**
 * Pure translate function: `locale` is normalized defensively; the requested
 * catalog wins, then the other supported catalog, and an unknown/missing key is
 * returned verbatim as a visible fallback (never throws, never eval()).
 */
export function translate(locale: unknown, key: MessageKey, params?: MessageParams): string {
  return translateIn(MESSAGES, locale, key, params);
}

/**
 * Generic pure translate over an explicit catalog (base catalog or a
 * platform-specific overlay). Used by `translate()` and by overlay modules
 * whose keys must stay out of artifacts that never compose that platform.
 * Unknown keys are returned verbatim.
 */
export function translateIn(
  catalogs: MessageCatalogs,
  locale: unknown,
  key: string,
  params?: MessageParams,
): string {
  const normalized = normalizeLocale(locale);
  const template = selectMessage(catalogs, normalized, key);
  if (template === undefined) return key;
  return interpolate(template, params);
}

/**
 * Typed translator bound to an explicit locale. With no argument it binds the
 * current active locale at creation time; the free `t()` reads the active
 * locale on every call, so dynamic re-renders follow the latest app locale.
 */
export function createTranslator(locale: unknown = activeLocale): Translator {
  const resolved = normalizeLocale(locale);
  return {
    locale: resolved,
    t: (key, params) => translate(resolved, key, params),
  };
}

/**
 * Translates a typed catalog key. When `locale` is omitted the active locale
 * is used; an explicit tag is normalized (unsupported → `ru`). Missing
 * interpolation params remain visible as `{name}` placeholders.
 */
export function t(key: MessageKey, params?: MessageParams, locale?: string): string {
  const resolved = locale === undefined ? activeLocale : normalizeLocale(locale);
  return translate(resolved, key, params);
}
