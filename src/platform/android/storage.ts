/**
 * Synchronous cache facade over Capacitor Preferences for the Android build.
 *
 * CareerStore, the hangar and the audio mixer read storage synchronously,
 * while Capacitor Preferences is asynchronous. `preload()` reads every app key
 * once through the official `@capacitor/preferences` plugin, holds the text
 * in memory, and `setItem()` forwards writes asynchronously.
 *
 * Native-only by design: the Android adapter rejects standalone browser
 * previews before constructing this facade. The Preferences web fallback uses
 * window.localStorage, so it is never an acceptable persistence path here.
 * No localStorage, sessionStorage or IndexedDB is read or written.
 *
 * Durability: verified in @capacitor/preferences 9.0.3 Android source,
 * `set`/`remove` call SharedPreferences.Editor.apply() and resolve right away.
 * `apply()` updates process memory immediately and schedules disk persistence
 * without a disk acknowledgement. `status.durability` therefore always stays
 * `'unconfirmed'`: an accepted write is not a save receipt. Pending writes,
 * rejections and the last rejected key are observable via `status`/`onChange`.
 *
 * The 17-key list matches VK and includes `sector07.online.recovery.v1`:
 * Android talks to the own server with guest registration/recovery, not
 * Playgama Bridge auth, so the recovery credential must survive restarts.
 */

import { AndroidStorageError, AndroidStoragePreloadError, describeAndroidError, isRecord } from './errors';
import type { AndroidPreferencesApi } from './host';

/** Logical keys read or written synchronously by CareerStore, the hangar and audio. */
export const CAREER_PROFILE_KEY = 'sector07.career.v14';
export const CAREER_BACKUP_KEY = 'sector07.career.v14.backup';
export const CAREER_QUARANTINE_KEY = 'sector07.career.v14.quarantine';
export const CAREER_FALLBACK_KEYS = [
  'sector07.career.v13',
  'sector07.career.v12',
  'sector07.career.v11',
  'sector07.career.v10',
  'sector07.career.v9',
  'sector07.career.v8',
  'sector07.career.v4',
] as const;
export const LEGACY_KIT_KEY = 'dock3kit';
export const SKIN_STORAGE_KEY = 'sector07.skin';
export const SHAKE_STORAGE_KEY = 'sector07.shake';
export const AUDIO_CHANNEL_KEYS = ['sector09.music', 'sector09.sfx', 'sector09.clicks'] as const;
/** Own-server guest recovery credential (never an access token). */
export const ONLINE_RECOVERY_STORAGE_KEY = 'sector07.online.recovery.v1';

/** Explicit, user-chosen ad/analytics consent decision for the Android build. */
export const ADS_CONSENT_STORAGE_KEY = 'sector07.ads.consent.v1';

/** Every logical key served by the synchronous facade, in preload order (no duplicates). */
export const ANDROID_SYNC_STORAGE_KEYS: readonly string[] = Object.freeze([
  CAREER_PROFILE_KEY,
  CAREER_BACKUP_KEY,
  CAREER_QUARANTINE_KEY,
  ...CAREER_FALLBACK_KEYS,
  LEGACY_KIT_KEY,
  SKIN_STORAGE_KEY,
  SHAKE_STORAGE_KEY,
  ...AUDIO_CHANNEL_KEYS,
  ONLINE_RECOVERY_STORAGE_KEY,
  ADS_CONSENT_STORAGE_KEY,
]);

/** Logging sink; tests inject a spy instead of touching the console. */
export interface AndroidLogger {
  readonly info: (message: string, ...args: unknown[]) => void;
  readonly warn: (message: string, ...args: unknown[]) => void;
  readonly error: (message: string, ...args: unknown[]) => void;
}

export type AndroidStoragePhase = 'idle' | 'loading' | 'ready' | 'failed';
export type AndroidWriteState = 'idle' | 'pending' | 'accepted' | 'rejected';
export type AndroidStorageDurability = 'unconfirmed';

/** Observable state of the synchronous facade. Snapshots are frozen. */
export interface AndroidStorageStatus {
  readonly phase: AndroidStoragePhase;
  /** Number of app keys read by the preload. */
  readonly preloadedKeys: number;
  readonly preloadError: string | null;
  /** Preferences calls queued or in flight; queued writes are counted until settled. */
  readonly pendingWrites: number;
  /** Writes whose Preferences.set/remove promise resolved. Not a disk durability receipt. */
  readonly acceptedWrites: number;
  /** Writes whose Preferences.set/remove promise or synchronous bridge call failed. */
  readonly rejectedWrites: number;
  readonly lastWriteState: AndroidWriteState;
  readonly lastRejectedKey: string | null;
  readonly lastError: string | null;
  /** Always `'unconfirmed'`: Capacitor Preferences uses apply(), not a disk fsync/commit. */
  readonly durability: AndroidStorageDurability;
}

export type AndroidStorageStatusListener = (status: AndroidStorageStatus) => void;

export class AndroidSyncStorage {
  private readonly keys: readonly string[];
  private readonly keySet: ReadonlySet<string>;
  private readonly cache = new Map<string, string>();
  private readonly inFlight = new Map<string, number>();
  private readonly writeQueues = new Map<string, Promise<void>>();
  private readonly listeners = new Set<AndroidStorageStatusListener>();
  private phase: AndroidStoragePhase = 'idle';
  private preloadedKeys = 0;
  private preloadError: string | null = null;
  private acceptedWrites = 0;
  private rejectedWrites = 0;
  private lastWriteState: AndroidWriteState = 'idle';
  private lastRejectedKey: string | null = null;
  private lastError: string | null = null;

  constructor(
    private readonly api: AndroidPreferencesApi,
    keys: readonly string[] = ANDROID_SYNC_STORAGE_KEYS,
    private readonly logger: AndroidLogger = console,
  ) {
    this.keys = Object.freeze([...keys]);
    this.keySet = new Set(this.keys);
  }

  get status(): AndroidStorageStatus {
    let pendingWrites = 0;
    for (const count of this.inFlight.values()) pendingWrites += count;
    return Object.freeze({
      phase: this.phase,
      preloadedKeys: this.preloadedKeys,
      preloadError: this.preloadError,
      pendingWrites,
      acceptedWrites: this.acceptedWrites,
      rejectedWrites: this.rejectedWrites,
      lastWriteState: this.lastWriteState,
      lastRejectedKey: this.lastRejectedKey,
      lastError: this.lastError,
      durability: 'unconfirmed' as const,
    });
  }

  /** Observe status changes, including rejected background writes. */
  onChange(listener: AndroidStorageStatusListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /**
   * Reads every facade-owned key from Capacitor Preferences. Any read error or
   * malformed response rejects and leaves the cache empty and unusable: the
   * game never starts with a fake fresh profile that could overwrite progress.
   */
  async preload(): Promise<void> {
    if (this.phase === 'ready') return;
    if (this.phase === 'loading') {
      throw new AndroidStoragePreloadError('Android storage preload is already in progress');
    }
    this.phase = 'loading';
    this.preloadError = null;
    this.notify();
    try {
      const entries = await Promise.all(
        this.keys.map(async (key): Promise<readonly [string, string | null]> => {
          let result: unknown;
          try {
            result = await this.api.get({ key });
          } catch (error: unknown) {
            throw new AndroidStoragePreloadError(
              `Android storage preload failed for key "${key}"; refusing to start with an empty profile: ${describeAndroidError(error)}`,
              { cause: error },
            );
          }
          if (!isRecord(result) || !('value' in result)) {
            throw new AndroidStoragePreloadError(
              `Android storage returned a malformed get result for key "${key}"; refusing to start with an empty profile`,
            );
          }
          const value: unknown = result.value;
          if (value !== null && typeof value !== 'string') {
            throw new AndroidStoragePreloadError(
              `Android storage returned a malformed get result for key "${key}"; refusing to start with an empty profile`,
            );
          }
          return [key, value] as const;
        }),
      );
      const nextCache = new Map<string, string>();
      for (const [key, value] of entries) {
        // Empty strings mean "cleared" everywhere else in the game. setItem('')
        // removes through Preferences.remove; legacy empty rows read as absent.
        if (typeof value === 'string' && value !== '') nextCache.set(key, value);
      }
      this.cache.clear();
      for (const [key, value] of nextCache) this.cache.set(key, value);
      this.preloadedKeys = this.keys.length;
      this.phase = 'ready';
      this.notify();
    } catch (error: unknown) {
      const described = describeAndroidError(error);
      this.phase = 'failed';
      this.preloadError = described;
      this.preloadedKeys = 0;
      this.cache.clear();
      this.notify();
      if (error instanceof AndroidStoragePreloadError) throw error;
      throw new AndroidStoragePreloadError(
        `Android storage preload failed; refusing to start with an empty profile: ${described}`,
        { cause: error },
      );
    }
  }

  /** Synchronous cache read. Throws a typed error until storage is ready. */
  getItem(key: string): string | null {
    this.assertReady();
    return this.cache.get(key) ?? null;
  }

  /**
   * Updates the cache immediately and queues one Preferences.set/remove call
   * per write, serialized per key. An empty value deletes through
   * Preferences.remove (matching VK/Playgama clear semantics). Rejections never
   * throw from this synchronous method; they are logged and exposed through
   * `status`/`onChange`. The optimistic cache value is retained for the
   * current session, but durability always remains `'unconfirmed'`.
   */
  setItem(key: string, value: string): void {
    this.assertReady();
    if (typeof key !== 'string' || key.length === 0) {
      throw new AndroidStorageError('invalid-key', 'Android storage key must be a non-empty string');
    }
    if (!this.keySet.has(key)) {
      throw new AndroidStorageError(
        'invalid-key',
        `Android storage key "${key}" was not preloaded; add it to ANDROID_SYNC_STORAGE_KEYS`,
      );
    }
    if (typeof value !== 'string') {
      throw new AndroidStorageError(
        'invalid-value',
        `Android storage value for key "${key}" must be a string`,
      );
    }
    this.markPending(key);
    if (value === '') this.cache.delete(key);
    else this.cache.set(key, value);

    const previous = this.writeQueues.get(key) ?? Promise.resolve();
    const task = previous.then(() => this.performWrite(key, value));
    this.writeQueues.set(key, task);
    void task.then(() => {
      if (this.writeQueues.get(key) === task) this.writeQueues.delete(key);
    });
  }

  private async performWrite(key: string, value: string): Promise<void> {
    try {
      if (value === '') await this.api.remove({ key });
      else await this.api.set({ key, value });
      this.recordAccepted(key);
    } catch (error: unknown) {
      this.recordRejected(key, error);
    }
  }

  private assertReady(): void {
    if (this.phase === 'ready') return;
    if (this.phase === 'failed') {
      throw new AndroidStorageError(
        'storage-not-ready',
        `Android storage is unavailable: ${this.preloadError ?? 'preload failed'}`,
      );
    }
    if (this.phase === 'loading') {
      throw new AndroidStorageError('storage-not-ready', 'Android storage is still loading');
    }
    throw new AndroidStorageError('storage-not-ready', 'Android storage has not been initialized');
  }

  private markPending(key: string): void {
    this.inFlight.set(key, (this.inFlight.get(key) ?? 0) + 1);
    this.lastWriteState = 'pending';
    this.notify();
  }

  private recordAccepted(key: string): void {
    this.decrementInFlight(key);
    this.acceptedWrites += 1;
    this.lastWriteState = 'accepted';
    this.lastError = null;
    this.notify();
  }

  private recordRejected(key: string, error: unknown): void {
    this.decrementInFlight(key);
    this.rejectedWrites += 1;
    this.lastWriteState = 'rejected';
    this.lastRejectedKey = key;
    this.lastError = describeAndroidError(error);
    this.logger.error(`[android] storage write rejected for key "${key}": ${this.lastError}`);
    this.notify();
  }

  private decrementInFlight(key: string): void {
    const count = this.inFlight.get(key) ?? 0;
    if (count <= 1) this.inFlight.delete(key);
    else this.inFlight.set(key, count - 1);
  }

  private notify(): void {
    if (this.listeners.size === 0) return;
    const snapshot = this.status;
    for (const listener of [...this.listeners]) {
      try {
        listener(snapshot);
      } catch (error: unknown) {
        this.logger.error(`[android] storage status listener failed: ${describeAndroidError(error)}`);
      }
    }
  }
}
