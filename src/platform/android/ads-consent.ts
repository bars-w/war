/**
 * Synchronous ad-consent store and policy for the Android build.
 *
 * Only one fixed key and two literal values are ever written:
 * - `granted` — the user explicitly granted ad/analytics consent;
 * - `denied`  — the user explicitly declined;
 * - unset (absent/null/empty) — no decision yet, the UI must ask.
 *
 * Any other stored text (legacy/corrupt/foreign data) reads as `invalid`, never
 * as consent. `resolve()` is the fail-closed policy helper for the game and
 * adapter: only the literal `granted` returns true; `denied`, `unset`,
 * `invalid` or an unreadable store return false. No default acceptance, no PII
 * and no timestamps are stored. Writes are synchronous through `setItem`;
 * clearing writes an empty string, which `AndroidSyncStorage` turns into
 * `Preferences.remove` (matching the VK/Playgama clear convention).
 *
 * The key is part of ANDROID_SYNC_STORAGE_KEYS (18 keys) so AndroidSyncStorage
 * accepts it through the normal preload/queue path. UI consent collection is
 * still a separate composition step.
 */

import { ADS_CONSENT_STORAGE_KEY, type AndroidSyncStorage } from './storage';
export { ADS_CONSENT_STORAGE_KEY };

/** Persisted literal values. Nothing else is ever written. */
export type AdsConsentDecision = 'granted' | 'denied';

/** Result of reading the fixed key. `invalid` marks unrecognised stored data. */
export type AdsConsentState = AdsConsentDecision | 'unset' | 'invalid';

/** Minimal synchronous storage surface; structurally satisfied by `AndroidSyncStorage`. */
export interface AdsConsentStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export class AdsConsentStore {
  constructor(private readonly storage: AdsConsentStorage) {}

  /**
   * Reads the fixed key and strictly classifies it. Storage exceptions
   * propagate; use `resolve()` where a fail-closed boolean is needed.
   */
  read(): AdsConsentState {
    const raw: unknown = this.storage.getItem(ADS_CONSENT_STORAGE_KEY);
    if (raw === null || raw === undefined || raw === '') return 'unset';
    if (raw === 'granted') return 'granted';
    if (raw === 'denied') return 'denied';
    return 'invalid';
  }

  /**
   * Persists an explicit decision. Only the two literal strings are accepted;
   * anything else (including `'unset'`, booleans and numbers at runtime) throws
   * before touching storage. Storage write failures propagate so the caller
   * can retry or surface the failure.
   */
  write(decision: AdsConsentDecision): void {
    if (decision !== 'granted' && decision !== 'denied') {
      throw new TypeError('AdsConsentStore.write accepts only "granted" or "denied"');
    }
    this.storage.setItem(ADS_CONSENT_STORAGE_KEY, decision);
  }

  /** Resets the decision to unset by writing an empty value (remove in Android Preferences). */
  clear(): void {
    this.storage.setItem(ADS_CONSENT_STORAGE_KEY, '');
  }

  /**
   * Fail-closed consent check: true only for the literal stored `granted`.
   * `unset`/`invalid` mean the UI still has to ask; a throwing store is treated
   * as no consent. Never guesses and never writes.
   */
  resolve(): boolean {
    try {
      return this.read() === 'granted';
    } catch {
      return false;
    }
  }

  /** True while the UI must ask the user (`unset`, `invalid` or unreadable store). */
  requiresPrompt(): boolean {
    try {
      const state = this.read();
      return state !== 'granted' && state !== 'denied';
    } catch {
      return true;
    }
  }
}

export function createAdsConsentStore(storage: AdsConsentStorage | AndroidSyncStorage): AdsConsentStore {
  return new AdsConsentStore(storage);
}
