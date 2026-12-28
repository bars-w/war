/**
 * Own-server-only online UI messages (web and VK artifacts only).
 *
 * Kept in a separate module so artifacts that never compose this platform do
 * not bundle its brand-specific strings (verified by platform build tests).
 * Shape mirrors src/i18n/catalog.ts: RU is the source of the key union and EN
 * is an exhaustive record checked by tsc.
 */
import { getLocale, translateIn, type MessageParams } from './core';
export const OWN_SERVER_RU_MESSAGES = {
  'online.notice.serverNotConfigured':
    'Онлайн-сервер не настроен. Укажите адрес сервера при сборке (VITE_ONLINE_SERVER_URL).',
} as const;

export type OwnServerMessageKey = keyof typeof OWN_SERVER_RU_MESSAGES;

export const OWN_SERVER_EN_MESSAGES: Readonly<Record<OwnServerMessageKey, string>> = {
  'online.notice.serverNotConfigured':
    'Online server is not configured. Set the server URL at build time (VITE_ONLINE_SERVER_URL).',
};

const OWN_SERVER_MESSAGES = Object.freeze({
  ru: OWN_SERVER_RU_MESSAGES,
  en: OWN_SERVER_EN_MESSAGES,
});

/** Pure overlay translator: requested locale → the other overlay locale → key. */
export function translateOwnServer(
  locale: unknown,
  key: OwnServerMessageKey,
  params?: MessageParams,
): string {
  return translateIn(OWN_SERVER_MESSAGES, locale, key, params);
}

/** Typed own-server overlay translator using the active app locale unless one is given. */
export function ownServerT(key: OwnServerMessageKey, params?: MessageParams, locale?: string): string {
  return translateOwnServer(locale === undefined ? getLocale() : locale, key, params);
}
