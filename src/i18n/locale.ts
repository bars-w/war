/**
 * Pure locale policy for WAR UI. No DOM, platform SDK, renderer or storage.
 *
 * Supported UI locales are Russian and English. The game's primary audience is
 * Russian-speaking, so every unrecognized/unsupported tag falls back to `ru`
 * rather than failing or showing a half-translated shell.
 */
export type Locale = 'ru' | 'en';

export const DEFAULT_LOCALE: Locale = 'ru';
export const SUPPORTED_LOCALES: readonly Locale[] = Object.freeze(['ru', 'en']);

/**
 * Tags that resolve to Russian: `ru*`, plus the East Slavic locales whose
 * speakers are served by the Russian catalog (`uk`/`ua`, `be`). Matching is
 * case-insensitive and only looks at the primary subtag, so `en-US`, `en_GB`
 * and `EN` all become `en`.
 */
const RUSSIAN_PRIMARY_SUBTAGS: ReadonlySet<string> = new Set(['ru', 'uk', 'ua', 'be']);

/**
 * Normalizes a platform/BCP-47 style tag to a supported UI locale.
 * Unknown, empty, malformed or non-string input returns the default `ru`.
 */
export function normalizeLocale(tag: unknown): Locale {
  if (typeof tag !== 'string') return DEFAULT_LOCALE;
  const primary = tag.trim().toLowerCase().split(/[-_]/, 1)[0] ?? '';
  if (primary === 'en') return 'en';
  if (RUSSIAN_PRIMARY_SUBTAGS.has(primary)) return 'ru';
  return DEFAULT_LOCALE;
}

/**
 * Picks the first candidate tag that resolves to a supported locale family
 * (`en*` or `ru*`/`uk*`/`ua*`/`be*`); unsupported tags are skipped so that a
 * later supported preference can still win. Returns `ru` when none match.
 */
export function detectLocale(candidates: Iterable<unknown> | null | undefined): Locale {
  if (candidates === null || candidates === undefined) return DEFAULT_LOCALE;
  for (const candidate of candidates) {
    if (typeof candidate !== 'string') continue;
    const primary = candidate.trim().toLowerCase().split(/[-_]/, 1)[0] ?? '';
    if (primary === 'en') return 'en';
    if (RUSSIAN_PRIMARY_SUBTAGS.has(primary)) return 'ru';
  }
  return DEFAULT_LOCALE;
}
