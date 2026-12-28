/**
 * Public i18n surface. Pure TypeScript: no DOM, platform SDK, Three.js or
 * storage. See docs/adr/0017-i18n-online-foundation.md for the slice boundary.
 */
export { DEFAULT_LOCALE, SUPPORTED_LOCALES, detectLocale, normalizeLocale, type Locale } from './locale';
export { EN_MESSAGES, MESSAGES, RU_MESSAGES, type MessageKey } from './catalog';
export {
  createTranslator,
  getLocale,
  interpolate,
  resetLocale,
  selectMessage,
  setLocale,
  t,
  translate,
  type MessageCatalog,
  type MessageCatalogs,
  type MessageParams,
  type Translator,
} from './core';
