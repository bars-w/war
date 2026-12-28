/**
 * Synchronous storage facade over Playgama Bridge Storage.
 *
 * Bridge Storage is asynchronous, while CareerStore, the hangar and the audio
 * mixer read synchronously. The adapter therefore preloads every key this
 * facade may serve in ONE `storage.get(keys, false)` call, keeps the raw text
 * in memory and forwards writes to `storage.set([key], [value])`.
 *
 * This file deliberately knows nothing about browser-side persistence outside
 * Bridge. On the Playgama artifact Bridge is the only persistence boundary.
 *
 * Durability caveat (verified against @playgama/bridge 2.5.3):
 * - `storage.set` resolves after the value entered Bridge's write queue; its
 *   flush is scheduled later (5 s by default, also on hide/pagehide).
 * - The queue retries failed platform writes internally and `storage.flush()`
 *   does not reject when a platform write fails. The public Bridge API exposes
 *   no per-key durable acknowledgement, so this facade reports `durability:
 *   'unconfirmed'` and never turns an accepted queue entry into a save receipt.
 */

/** Keys read or written synchronously by CareerStore, the hangar and audio. */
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
/**
 * Every key served by the synchronous facade, in preload order (no duplicates).
 *
 * The Playgama artifact has no own-server guest auth, so its recovery key is
 * deliberately not preloaded or bundled here. The personal rating snapshot is
 * loaded asynchronously by the Bridge rating adapter instead.
 */
export const PLAYGAMA_SYNC_STORAGE_KEYS: readonly string[] = Object.freeze([
  CAREER_PROFILE_KEY,
  CAREER_BACKUP_KEY,
  CAREER_QUARANTINE_KEY,
  ...CAREER_FALLBACK_KEYS,
  LEGACY_KIT_KEY,
  SKIN_STORAGE_KEY,
  SHAKE_STORAGE_KEY,
  ...AUDIO_CHANNEL_KEYS,
]);

/** Minimal Bridge Storage surface used by the facade (matches @playgama/bridge 2.5.3). */
export interface PlaygamaBridgeStorage {
  get(keys: string[], tryParseJson?: boolean): Promise<unknown>;
  set(keys: string[], values: unknown[]): Promise<void>;
}

/** Logging sink; tests inject a spy instead of touching the console. */
export interface PlaygamaLogger {
  readonly info: (message: string, ...args: unknown[]) => void;
  readonly warn: (message: string, ...args: unknown[]) => void;
  readonly error: (message: string, ...args: unknown[]) => void;
}

export type PlaygamaStoragePhase = 'idle' | 'loading' | 'ready' | 'failed';
export type PlaygamaWriteState = 'idle' | 'pending' | 'accepted' | 'rejected';

/** Observable state of the synchronous facade. Snapshots are frozen. */
export interface PlaygamaStorageStatus {
  readonly phase: PlaygamaStoragePhase;
  /** Number of keys requested by the single preload read. */
  readonly preloadedKeys: number;
  readonly preloadError: string | null;
  /** `storage.set` promises that have not settled yet. */
  readonly pendingWrites: number;
  /** Writes Bridge accepted into its queue. This is NOT a durability receipt. */
  readonly acceptedWrites: number;
  /** Writes whose `storage.set` promise or synchronous call failed. */
  readonly rejectedWrites: number;
  readonly lastWriteState: PlaygamaWriteState;
  readonly lastRejectedKey: string | null;
  readonly lastError: string | null;
  /**
   * Public Bridge 2.5.3 API cannot confirm a platform/cloud save. This stays
   * `'unconfirmed'` even after `set` and `flush` resolve.
   */
  readonly durability: 'unconfirmed';
}

export type PlaygamaStorageStatusListener = (status: PlaygamaStorageStatus) => void;

/** Human-readable error text without dumping arbitrary payloads or saved values. */
export function describePlaygamaError(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'string') return error;
  if (typeof error === 'number' || typeof error === 'boolean') return String(error);
  return 'unknown error';
}

/**
 * Bridge returns JSON-parsed values by default. The facade asks for raw text
 * (`tryParseJson = false`), but still normalizes a non-string response so a
 * wrapper that ignores that flag cannot turn a profile into "[object Object]".
 * Empty strings mean "missing": Bridge maps '' to null on both read and write.
 */
function storedText(value: unknown, key: string): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') return value === '' ? null : value;
  try {
    const text = JSON.stringify(value);
    if (text === undefined) throw new Error('value is not JSON-serializable');
    return text === '' ? null : text;
  } catch (error: unknown) {
    throw new Error(`Playgama storage value for key "${key}" is neither text nor JSON-serializable`, {
      cause: error,
    });
  }
}

export class PlaygamaSyncStorage {
  private readonly cache = new Map<string, string>();
  private readonly inFlight = new Map<string, number>();
  private readonly listeners = new Set<PlaygamaStorageStatusListener>();
  private phase: PlaygamaStoragePhase = 'idle';
  private preloadedKeys = 0;
  private preloadError: string | null = null;
  private acceptedWrites = 0;
  private rejectedWrites = 0;
  private lastWriteState: PlaygamaWriteState = 'idle';
  private lastRejectedKey: string | null = null;
  private lastError: string | null = null;

  constructor(
    private readonly api: PlaygamaBridgeStorage,
    private readonly keys: readonly string[] = PLAYGAMA_SYNC_STORAGE_KEYS,
    private readonly logger: PlaygamaLogger = console,
  ) {}

  get status(): PlaygamaStorageStatus {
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

  /** Observe status changes (including rejected background writes). */
  onChange(listener: PlaygamaStorageStatusListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /**
   * Reads every facade-owned key once and fills the cache. Any read error or
   * malformed response rejects and leaves the facade unusable: the caller must
   * not continue with an empty profile that would later overwrite real saves.
   */
  async preload(): Promise<void> {
    if (this.phase === 'ready') return;
    if (this.phase === 'loading') {
      throw new Error('Playgama storage preload is already in progress');
    }
    this.phase = 'loading';
    this.preloadError = null;
    this.notify();
    try {
      // ONE batched read, raw text mode (no JSON parsing round trip).
      const response: unknown = await this.api.get([...this.keys], false);
      const loaded = this.decode(response);
      this.cache.clear();
      for (const [key, value] of loaded) this.cache.set(key, value);
      this.preloadedKeys = this.keys.length;
      this.phase = 'ready';
      this.notify();
    } catch (error: unknown) {
      this.phase = 'failed';
      this.preloadError = describePlaygamaError(error);
      this.preloadedKeys = 0;
      this.cache.clear();
      this.notify();
      throw new Error(`Playgama storage preload failed: ${this.preloadError}`, { cause: error });
    }
  }

  /** Synchronous cache read. Throws instead of pretending storage is empty. */
  getItem(key: string): string | null {
    this.assertReady();
    return this.cache.get(key) ?? null;
  }

  /**
   * Updates the in-memory cache and queues one Bridge write. Synchronous
   * callers get their value immediately; asynchronous `storage.set` failures
   * are logged and exposed through `status`/`onChange`. The cache is kept for
   * the current session so synchronous readers stay consistent, but an
   * accepted or rejected background write is never reported as durable.
   */
  setItem(key: string, value: string): void {
    this.assertReady();
    if (typeof key !== 'string' || key.length === 0) {
      throw new Error('Playgama storage key must be a non-empty string');
    }
    if (!this.keys.includes(key)) {
      throw new Error(
        `Playgama storage key "${key}" was not preloaded; add it to PLAYGAMA_SYNC_STORAGE_KEYS`,
      );
    }
    if (typeof value !== 'string') {
      throw new Error(`Playgama storage value for key "${key}" must be a string`);
    }

    this.markPending(key);
    let write: Promise<void>;
    try {
      write = Promise.resolve(this.api.set([key], [value]));
    } catch (error: unknown) {
      this.recordRejected(key, error);
      throw new Error(`Playgama storage rejected write for key "${key}": ${describePlaygamaError(error)}`, {
        cause: error,
      });
    }
    // Bridge treats '' as a deletion; mirror that in the cache.
    if (value === '') this.cache.delete(key);
    else this.cache.set(key, value);

    write.then(
      () => {
        this.recordAccepted(key);
      },
      (error: unknown) => {
        this.recordRejected(key, error);
      },
    );
  }

  private decode(response: unknown): Map<string, string> {
    if (!Array.isArray(response)) {
      throw new Error('Playgama storage returned a non-array response for the batched preload');
    }
    const values: readonly unknown[] = response;
    if (values.length !== this.keys.length) {
      throw new Error(
        `Playgama storage returned ${values.length} values for ${this.keys.length} preloaded keys`,
      );
    }
    const loaded = new Map<string, string>();
    this.keys.forEach((key, index) => {
      const text = storedText(values[index], key);
      if (text !== null) loaded.set(key, text);
    });
    return loaded;
  }

  private assertReady(): void {
    if (this.phase === 'ready') return;
    if (this.phase === 'failed') {
      throw new Error(`Playgama storage is unavailable: ${this.preloadError ?? 'preload failed'}`);
    }
    if (this.phase === 'loading') throw new Error('Playgama storage is still loading');
    throw new Error('Playgama storage has not been initialized');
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
    this.lastError = describePlaygamaError(error);
    this.logger.error(`[playgama] storage write rejected for key "${key}": ${this.lastError}`);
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
        this.logger.error(`[playgama] storage status listener failed: ${describePlaygamaError(error)}`);
      }
    }
  }
}
