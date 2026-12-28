import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import {
  CAREER_BACKUP_KEY as STORE_BACKUP_KEY,
  CAREER_FALLBACK_KEYS as STORE_FALLBACK_KEYS,
  CAREER_PROFILE_KEY as STORE_PROFILE_KEY,
  CAREER_QUARANTINE_KEY as STORE_QUARANTINE_KEY,
  LEGACY_KIT_KEY as STORE_LEGACY_KIT_KEY,
} from '../../features/career/career.store';
import type { WarPlatform } from '../../app/WarApp.types';
import {
  PlaygamaFullscreenUnsupportedError,
  PlaygamaPlatformAdapter,
  platform as defaultPlatform,
} from './index';
import type { PlaygamaBridgeLike, PlaygamaPlatformEventsApi } from './index';
import {
  AUDIO_CHANNEL_KEYS,
  CAREER_BACKUP_KEY,
  CAREER_FALLBACK_KEYS,
  CAREER_PROFILE_KEY,
  KEYBIND_STORAGE_KEY,
  PLAYGAMA_SYNC_STORAGE_KEYS,
  SHAKE_STORAGE_KEY,
  SKIN_STORAGE_KEY,
  SUBTITLE_STORAGE_KEY,
  describePlaygamaError,
} from './storage';
import type { PlaygamaBridgeStorage, PlaygamaLogger, PlaygamaStorageStatus } from './storage';

interface Deferred<T> {
  readonly promise: Promise<T>;
  resolve(value: T | PromiseLike<T>): void;
  reject(reason?: unknown): void;
}

function deferred<T>(): Deferred<T> {
  let resolve: (value: T | PromiseLike<T>) => void = () => undefined;
  let reject: (reason?: unknown) => void = () => undefined;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

interface GetCall {
  readonly keys: string[];
  readonly tryParseJson: boolean | undefined;
}

interface SetCall {
  readonly keys: string[];
  readonly values: unknown[];
}

/** In-memory fake mirroring the documented Bridge Storage 2.5.3 array shapes. */
class FakeStorage implements PlaygamaBridgeStorage {
  readonly values = new Map<string, unknown>();
  readonly getCalls: GetCall[] = [];
  readonly setCalls: SetCall[] = [];
  getError: Error | null = null;
  setError: Error | null = null;
  syncSetError: Error | null = null;
  /** When set, replaces the computed get() response (for malformed payload tests). */
  getResponse: unknown = undefined;
  /** When set, storage.set stays unsettled until this gate resolves or rejects. */
  setDeferred: Deferred<void> | null = null;

  constructor(private readonly events: string[]) {}

  get(keys: string[], tryParseJson?: boolean): Promise<unknown> {
    this.getCalls.push({ keys: [...keys], tryParseJson });
    this.events.push('storage.get');
    if (this.getError) return Promise.reject(this.getError);
    if (this.getResponse !== undefined) return Promise.resolve(this.getResponse);
    return Promise.resolve(
      keys.map((key) => {
        const stored = this.values.get(key);
        if (stored === undefined) return null;
        if (tryParseJson === false) return stored;
        if (typeof stored !== 'string') return stored;
        if (stored === '') return null;
        try {
          return JSON.parse(stored) as unknown;
        } catch {
          return stored;
        }
      }),
    );
  }

  set(keys: string[], values: unknown[]): Promise<void> {
    this.setCalls.push({ keys: [...keys], values: [...values] });
    this.events.push('storage.set');
    if (this.syncSetError) throw this.syncSetError;
    if (this.setError) return Promise.reject(this.setError);
    keys.forEach((key, index) => {
      const value = values[index];
      if (value === null || value === undefined || value === '') this.values.delete(key);
      else this.values.set(key, value);
    });
    if (this.setDeferred) return this.setDeferred.promise;
    return Promise.resolve();
  }
}

interface ListenCall {
  readonly eventName: string;
  readonly callback: (paused: boolean) => void;
}

class FakePlatform implements PlaygamaPlatformEventsApi {
  language = 'ru';
  id: string | undefined = 'playgama';
  isPaused = false;
  isAudioEnabled = true;
  readonly sendCalls: string[] = [];
  readonly onCalls: ListenCall[] = [];
  readonly offCalls: string[] = [];
  readonly listeners = new Map<string, Set<(paused: boolean) => void>>();
  messageHandler: ((message: string) => unknown) | null = null;
  /** Simulates a host runtime that rejects subscription to one event. */
  throwOnEvent: string | null = null;

  sendMessage(message: string): unknown {
    this.sendCalls.push(message);
    if (this.messageHandler) return this.messageHandler(message);
    return Promise.resolve();
  }

  on(eventName: string, callback: (paused: boolean) => void): void {
    this.onCalls.push({ eventName, callback });
    if (this.throwOnEvent === eventName) throw new Error('event subscription rejected');
    const listeners = this.listeners.get(eventName) ?? new Set<(paused: boolean) => void>();
    listeners.add(callback);
    this.listeners.set(eventName, listeners);
  }

  off(eventName: string, callback: (paused: boolean) => void): void {
    this.offCalls.push(eventName);
    this.listeners.get(eventName)?.delete(callback);
  }

  emit(eventName: string, paused: boolean): void {
    for (const callback of [...(this.listeners.get(eventName) ?? [])]) callback(paused);
  }

  listenerCount(eventName: string): number {
    return this.listeners.get(eventName)?.size ?? 0;
  }
}

class FakeBridge implements PlaygamaBridgeLike {
  readonly EVENT_NAME: {
    readonly PAUSE_STATE_CHANGED: string;
    readonly AUDIO_STATE_CHANGED?: string;
  };
  readonly events: string[] = [];
  initializeCalls = 0;
  initializeError: Error | null = null;
  initializeGate: Deferred<void> | null = null;
  readonly storage: FakeStorage;
  readonly platform = new FakePlatform();

  constructor(options: { readonly audioEvent?: boolean } = {}) {
    this.EVENT_NAME =
      options.audioEvent === true
        ? { PAUSE_STATE_CHANGED: 'pause_state_changed', AUDIO_STATE_CHANGED: 'audio_state_changed' }
        : { PAUSE_STATE_CHANGED: 'pause_state_changed' };
    this.storage = new FakeStorage(this.events);
  }

  async initialize(): Promise<void> {
    this.initializeCalls += 1;
    this.events.push('bridge.initialize:start');
    if (this.initializeError) throw this.initializeError;
    if (this.initializeGate) await this.initializeGate.promise;
    this.events.push('bridge.initialize:done');
  }
}

function createLogger(): PlaygamaLogger {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
}

function setup(fake: FakeBridge = new FakeBridge(), storageKeys?: readonly string[]) {
  const logger = createLogger();
  const adapter = new PlaygamaPlatformAdapter({ bridge: fake, logger, storageKeys });
  return { fake, logger, adapter };
}

async function settle(): Promise<void> {
  await new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });
}

describe('Playgama platform adapter bootstrap', () => {
  it('satisfies the WarPlatform contract consumed by WarApp', () => {
    const contract: WarPlatform = new PlaygamaPlatformAdapter({ bridge: null });
    expect(contract).toBeInstanceOf(PlaygamaPlatformAdapter);
  });

  it('awaits bridge.initialize before any storage access and preloads once', async () => {
    const fake = new FakeBridge();
    const gate = deferred<void>();
    fake.initializeGate = gate;
    fake.storage.values.set(CAREER_PROFILE_KEY, '{"version":4,"level":7}');
    const { adapter, logger } = setup(fake);

    const initialization = adapter.init();
    expect(fake.initializeCalls).toBe(1);
    expect(fake.storage.getCalls).toHaveLength(0);
    expect(adapter.status.phase).toBe('initializing');
    expect(() => adapter.storage).toThrow(/unavailable before init/);
    expect(() => adapter.storageStatus).toThrow(/unavailable before init/);

    gate.resolve();
    await initialization;

    expect(fake.events).toEqual(['bridge.initialize:start', 'bridge.initialize:done', 'storage.get']);
    expect(fake.storage.getCalls).toHaveLength(1);
    expect(fake.storage.getCalls[0]?.keys).toEqual([...PLAYGAMA_SYNC_STORAGE_KEYS]);
    expect(fake.storage.getCalls[0]?.tryParseJson).toBe(false);
    expect(adapter.status).toEqual({
      phase: 'ready',
      language: 'ru',
      platformId: 'playgama',
      readyState: 'idle',
      readyError: null,
    });
    expect(adapter.storage.getItem(CAREER_PROFILE_KEY)).toBe('{"version":4,"level":7}');
    expect(adapter.storage.getItem(CAREER_BACKUP_KEY)).toBeNull();
    expect(adapter.storage.status).toMatchObject({
      phase: 'ready',
      preloadedKeys: PLAYGAMA_SYNC_STORAGE_KEYS.length,
      preloadError: null,
      pendingWrites: 0,
      acceptedWrites: 0,
      rejectedWrites: 0,
      durability: 'unconfirmed',
    });
    expect(logger.info).toHaveBeenCalledWith(
      `[playgama] Bridge initialized: platform=playgama language=ru preloadedKeys=${PLAYGAMA_SYNC_STORAGE_KEYS.length}`,
    );
  });

  it('shares one initialization between concurrent and repeated init() calls', async () => {
    const fake = new FakeBridge();
    const gate = deferred<void>();
    fake.initializeGate = gate;
    const { adapter } = setup(fake);

    const first = adapter.init();
    const second = adapter.init();
    gate.resolve();
    await Promise.all([first, second]);
    await adapter.init();

    expect(fake.initializeCalls).toBe(1);
    expect(fake.storage.getCalls).toHaveLength(1);
    expect(adapter.status.phase).toBe('ready');
  });

  it('preloads exactly the keys used by CareerStore, the hangar, controls and the audio mixer', () => {
    expect([...PLAYGAMA_SYNC_STORAGE_KEYS]).toEqual([
      STORE_PROFILE_KEY,
      STORE_BACKUP_KEY,
      STORE_QUARANTINE_KEY,
      ...STORE_FALLBACK_KEYS,
      STORE_LEGACY_KIT_KEY,
      SKIN_STORAGE_KEY,
      SHAKE_STORAGE_KEY,
      KEYBIND_STORAGE_KEY,
      SUBTITLE_STORAGE_KEY,
      ...AUDIO_CHANNEL_KEYS,
    ]);
    expect([...CAREER_FALLBACK_KEYS]).toEqual([
      'sector07.career.v13',
      'sector07.career.v12',
      'sector07.career.v11',
      'sector07.career.v10',
      'sector07.career.v9',
      'sector07.career.v8',
      'sector07.career.v4',
    ]);
    expect([...AUDIO_CHANNEL_KEYS]).toEqual(['sector09.music', 'sector09.sfx', 'sector09.clicks']);
    expect(PLAYGAMA_SYNC_STORAGE_KEYS).toHaveLength(18);
    expect(new Set(PLAYGAMA_SYNC_STORAGE_KEYS).size).toBe(PLAYGAMA_SYNC_STORAGE_KEYS.length);
    // The personal rating snapshot is loaded/saved asynchronously by its own Bridge adapter.
    expect(PLAYGAMA_SYNC_STORAGE_KEYS).not.toContain('sector07.playgamaRating.v1');
    // Own-server guest auth is not part of the Playgama artifact.
    expect(PLAYGAMA_SYNC_STORAGE_KEYS).not.toContain('sector07.online.recovery.v1');
  });

  it('keeps raw profile text, JSON-encodes parsed values and treats empty strings as missing', async () => {
    const fake = new FakeBridge();
    fake.storage.values.set(CAREER_PROFILE_KEY, { version: 4, level: 3 });
    fake.storage.values.set(SKIN_STORAGE_KEY, 'named');
    fake.storage.values.set(CAREER_BACKUP_KEY, '');
    const { adapter } = setup(fake);
    await adapter.init();

    expect(adapter.storage.getItem(CAREER_PROFILE_KEY)).toBe('{"version":4,"level":3}');
    expect(adapter.storage.getItem(SKIN_STORAGE_KEY)).toBe('named');
    expect(adapter.storage.getItem(CAREER_BACKUP_KEY)).toBeNull();
    expect(adapter.storage.getItem(SHAKE_STORAGE_KEY)).toBeNull();
  });

  it('rejects initialization with a clear error when the storage preload fails', async () => {
    const fake = new FakeBridge();
    fake.storage.getError = new Error('network offline');
    const { adapter, logger } = setup(fake);

    await expect(adapter.init()).rejects.toThrow(
      /storage is unavailable; refusing to start with an empty profile: Playgama storage preload failed: network offline/,
    );
    expect(adapter.status.phase).toBe('failed');
    expect(() => adapter.storage).toThrow(/unavailable before init/);
    expect(fake.initializeCalls).toBe(1);
    expect(fake.storage.getCalls).toHaveLength(1);
    expect(fake.storage.setCalls).toHaveLength(0);
    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(logger.error).toHaveBeenCalledWith(
      expect.stringContaining('refusing to start with an empty profile'),
    );

    // An explicit retry is allowed and restores the real saved value.
    fake.storage.getError = null;
    fake.storage.values.set(SHAKE_STORAGE_KEY, 'off');
    await adapter.init();
    expect(adapter.status.phase).toBe('ready');
    expect(adapter.storage.getItem(SHAKE_STORAGE_KEY)).toBe('off');
    expect(fake.initializeCalls).toBe(2);
    expect(fake.storage.getCalls).toHaveLength(2);
  });

  it.each([
    ['a non-array response', { 'sector07.skin': 'named' }, /non-array response/],
    ['a response with the wrong length', ['named'], /returned 1 values for 2 preloaded keys/],
    ['a non-JSON-serializable value', [() => undefined, null], /neither text nor JSON-serializable/],
  ])('rejects initialization on %s', async (_name, response, pattern) => {
    const fake = new FakeBridge();
    fake.storage.getResponse = response;
    const { adapter } = setup(fake, [SKIN_STORAGE_KEY, SHAKE_STORAGE_KEY]);

    await expect(adapter.init()).rejects.toThrow(/refusing to start with an empty profile/);
    await expect(adapter.init()).rejects.toThrow(pattern);
    expect(adapter.status.phase).toBe('failed');
    expect(() => adapter.storage).toThrow(/unavailable/);
    expect(fake.storage.setCalls).toHaveLength(0);
  });

  it('wraps bridge.initialize rejection with an actionable error and never reads storage', async () => {
    const fake = new FakeBridge();
    fake.initializeError = new Error('config 404');
    const { adapter, logger } = setup(fake);

    await expect(adapter.init()).rejects.toThrow(
      /Playgama Bridge initialization failed.*playgama-bridge\.js must be loaded.*config 404/,
    );
    expect(adapter.status.phase).toBe('failed');
    expect(fake.storage.getCalls).toHaveLength(0);
    expect(logger.error).toHaveBeenCalledTimes(1);
  });

  it('fails clearly when the bridge runtime or its initialize method is missing', async () => {
    const logger = createLogger();
    const noRuntime = new PlaygamaPlatformAdapter({ bridge: null, logger });
    await expect(noRuntime.init()).rejects.toThrow(/Playgama Bridge runtime is unavailable/);
    expect(noRuntime.status.phase).toBe('failed');

    const fake = new FakeBridge();
    Object.defineProperty(fake, 'initialize', { value: undefined, configurable: true });
    const broken = setup(fake);
    await expect(broken.adapter.init()).rejects.toThrow(
      /Playgama Bridge initialization failed.*playgama-bridge\.js must be loaded/,
    );
    expect(fake.storage.getCalls).toHaveLength(0);
  });

  it('rejects an incomplete API after initialize without starting storage', async () => {
    const fake = new FakeBridge();
    Object.defineProperty(fake, 'storage', { value: undefined, configurable: true });
    const { adapter, logger } = setup(fake);

    await expect(adapter.init()).rejects.toThrow(/Playgama Bridge Storage API is unavailable/);
    expect(adapter.status.phase).toBe('failed');
    expect(logger.error).toHaveBeenCalledTimes(1);
  });

  it('captures platform.language and platform.id after initialization', async () => {
    const fake = new FakeBridge();
    fake.platform.language = 'en';
    fake.platform.id = 'qa_tool';
    const { adapter } = setup(fake);
    expect(adapter.language).toBeNull();
    expect(adapter.platformId).toBeNull();

    await adapter.init();
    expect(adapter.language).toBe('en');
    expect(adapter.platformId).toBe('qa_tool');
    expect(adapter.status.language).toBe('en');
    expect(adapter.status.platformId).toBe('qa_tool');
  });

  it('normalizes the host language into a supported locale while keeping the raw language value', async () => {
    const enUs = new FakeBridge();
    enUs.platform.language = 'en-US';
    const en = setup(enUs).adapter;
    expect(en.locale).toBe('ru');
    await en.init();
    expect(en.locale).toBe('en');
    expect(en.language).toBe('en-US');
    expect(en.status.language).toBe('en-US');

    const english = new FakeBridge();
    english.platform.language = 'en';
    const enAdapter = setup(english).adapter;
    await enAdapter.init();
    expect(enAdapter.locale).toBe('en');

    const russian = new FakeBridge();
    russian.platform.language = 'ru-RU';
    const ruAdapter = setup(russian).adapter;
    await ruAdapter.init();
    expect(ruAdapter.locale).toBe('ru');

    const ukrainian = new FakeBridge();
    ukrainian.platform.language = 'uk';
    const ukAdapter = setup(ukrainian).adapter;
    await ukAdapter.init();
    expect(ukAdapter.locale).toBe('ru');

    const unsupported = new FakeBridge();
    unsupported.platform.language = 'de-DE';
    const deAdapter = setup(unsupported).adapter;
    await deAdapter.init();
    expect(deAdapter.locale).toBe('ru');
  });

  it('keeps init resilient and defaults locale to ru when the host language is missing, empty or throws', async () => {
    const missing = new FakeBridge();
    Object.defineProperty(missing.platform, 'language', { value: undefined, configurable: true });
    const missingAdapter = setup(missing).adapter;
    await expect(missingAdapter.init()).resolves.toBeUndefined();
    expect(missingAdapter.locale).toBe('ru');
    expect(missingAdapter.language).toBe('unknown');
    expect(missingAdapter.status.phase).toBe('ready');

    const empty = new FakeBridge();
    empty.platform.language = '   ';
    const emptyAdapter = setup(empty).adapter;
    await expect(emptyAdapter.init()).resolves.toBeUndefined();
    expect(emptyAdapter.locale).toBe('ru');
    expect(emptyAdapter.language).toBe('unknown');

    const throwing = new FakeBridge();
    Object.defineProperty(throwing.platform, 'language', {
      configurable: true,
      get(): string {
        throw new Error('language blocked');
      },
    });
    const throwingAdapter = setup(throwing).adapter;
    await expect(throwingAdapter.init()).resolves.toBeUndefined();
    expect(throwingAdapter.locale).toBe('ru');
    expect(throwingAdapter.language).toBe('unknown');
    expect(throwingAdapter.status.phase).toBe('ready');
    expect(throwingAdapter.storage.getItem(CAREER_PROFILE_KEY)).toBeNull();
    expect(throwing.storage.getCalls).toHaveLength(1);
  });

  it('keeps the production default export inert until init and fails clearly without a runtime', async () => {
    expect(typeof defaultPlatform.init).toBe('function');
    expect(defaultPlatform.language).toBeNull();
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      await expect(defaultPlatform.init()).rejects.toThrow(
        /Playgama Bridge initialization failed.*playgama-bridge\.js must be loaded before the game/,
      );
      expect(defaultPlatform.status.phase).toBe('failed');
      expect(() => defaultPlatform.storage).toThrow(/unavailable before init/);
      expect(errorSpy).toHaveBeenCalled();
    } finally {
      errorSpy.mockRestore();
    }
  });
});

describe('Playgama Sync Storage', () => {
  it('updates the cache synchronously, calls bridge.storage.set([key], [value]) and avoids browser storage', async () => {
    const forbidden = new Proxy(
      {},
      {
        get() {
          throw new Error('Direct browser storage access is forbidden');
        },
      },
    );
    vi.stubGlobal('localStorage', forbidden);
    vi.stubGlobal('sessionStorage', forbidden);
    vi.stubGlobal('indexedDB', forbidden);
    try {
      const fake = new FakeBridge();
      fake.storage.values.set(SKIN_STORAGE_KEY, 'base');
      const { adapter, logger } = setup(fake);
      await adapter.init();
      const gate = deferred<void>();
      fake.storage.setDeferred = gate;
      const notifications: PlaygamaStorageStatus[] = [];
      const unsubscribe = adapter.storage.onChange((status) => notifications.push(status));

      adapter.storage.setItem(SKIN_STORAGE_KEY, 'named');
      expect(adapter.storage.getItem(SKIN_STORAGE_KEY)).toBe('named');
      expect(fake.storage.setCalls).toEqual([{ keys: [SKIN_STORAGE_KEY], values: ['named'] }]);
      expect(fake.storage.setCalls).toHaveLength(1);
      expect(adapter.storage.status.pendingWrites).toBe(1);
      expect(adapter.storage.status.lastWriteState).toBe('pending');
      expect(notifications.length).toBeGreaterThan(0);

      gate.resolve();
      await settle();
      const status = adapter.storage.status;
      expect(status).toMatchObject({
        phase: 'ready',
        pendingWrites: 0,
        acceptedWrites: 1,
        rejectedWrites: 0,
        lastWriteState: 'accepted',
        lastError: null,
        durability: 'unconfirmed',
      });
      expect(Object.isFrozen(status)).toBe(true);
      expect(notifications.at(-1)).toEqual(status);
      expect(logger.error).not.toHaveBeenCalled();
      unsubscribe();
      expect(logger.info).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('never references browser storage APIs in the adapter or its storage facade', () => {
    const adapterSource = readFileSync(new URL('./index.ts', import.meta.url), 'utf8');
    const storageSource = readFileSync(new URL('./storage.ts', import.meta.url), 'utf8');
    expect(`${adapterSource}\n${storageSource}`).not.toMatch(
      /\b(?:localStorage|sessionStorage|indexedDB|document\s*\.\s*cookie)\b/i,
    );
  });

  it('throws before initialization for synchronous reads and writes', () => {
    const { adapter, fake } = setup();
    expect(() => adapter.storage.getItem(SHAKE_STORAGE_KEY)).toThrow(/unavailable before init/);
    expect(() => adapter.storage.setItem(SHAKE_STORAGE_KEY, 'off')).toThrow(/unavailable before init/);
    expect(fake.storage.getCalls).toHaveLength(0);
    expect(fake.storage.setCalls).toHaveLength(0);
  });

  it('rejects keys that were not preloaded and non-string values without touching Bridge', async () => {
    const { adapter, fake } = setup();
    await adapter.init();
    expect(() => adapter.storage.setItem('sector07.unknown', 'value')).toThrow(/was not preloaded/);
    expect(() => adapter.storage.setItem(SKIN_STORAGE_KEY, 42 as unknown as string)).toThrow(
      /must be a string/,
    );
    expect(() => adapter.storage.getItem('')).not.toThrow();
    expect(adapter.storage.getItem('sector07.unknown')).toBeNull();
    expect(fake.storage.setCalls).toHaveLength(0);
    expect(adapter.storage.status.rejectedWrites).toBe(0);
  });

  it('mirrors Bridge empty-string deletion semantics for writes', async () => {
    const fake = new FakeBridge();
    fake.storage.values.set(SHAKE_STORAGE_KEY, 'on');
    const { adapter } = setup(fake);
    await adapter.init();

    adapter.storage.setItem(SHAKE_STORAGE_KEY, '');
    expect(adapter.storage.getItem(SHAKE_STORAGE_KEY)).toBeNull();
    expect(fake.storage.setCalls).toEqual([{ keys: [SHAKE_STORAGE_KEY], values: [''] }]);
    await settle();
    expect(fake.storage.values.has(SHAKE_STORAGE_KEY)).toBe(false);
    expect(adapter.storage.status.acceptedWrites).toBe(1);
  });

  it('logs and exposes asynchronous background write failures without claiming durability', async () => {
    const fake = new FakeBridge();
    fake.storage.values.set(SHAKE_STORAGE_KEY, 'on');
    const { adapter, logger } = setup(fake);
    await adapter.init();
    const notifications: PlaygamaStorageStatus[] = [];
    const unsubscribe = adapter.storage.onChange((status) => notifications.push(status));
    const gate = deferred<void>();
    fake.storage.setDeferred = gate;

    expect(() => {
      adapter.storage.setItem(SHAKE_STORAGE_KEY, 'off');
    }).not.toThrow();
    expect(adapter.storage.getItem(SHAKE_STORAGE_KEY)).toBe('off');
    expect(adapter.storage.status.pendingWrites).toBe(1);

    gate.reject(new Error('quota exceeded'));
    await settle();
    const status = adapter.storage.status;
    expect(status).toMatchObject({
      pendingWrites: 0,
      acceptedWrites: 0,
      rejectedWrites: 1,
      lastWriteState: 'rejected',
      lastRejectedKey: SHAKE_STORAGE_KEY,
      lastError: 'quota exceeded',
      durability: 'unconfirmed',
    });
    expect(logger.error).toHaveBeenCalledWith(
      '[playgama] storage write rejected for key "sector07.shake": quota exceeded',
    );
    expect(notifications.at(-1)).toEqual(status);
    // The current session keeps its optimistic cache; readers are never told it is durable.
    expect(adapter.storage.getItem(SHAKE_STORAGE_KEY)).toBe('off');

    fake.storage.setDeferred = null;
    adapter.storage.setItem(SHAKE_STORAGE_KEY, 'on');
    await settle();
    expect(adapter.storage.status).toMatchObject({
      pendingWrites: 0,
      acceptedWrites: 1,
      rejectedWrites: 1,
      lastWriteState: 'accepted',
      lastRejectedKey: SHAKE_STORAGE_KEY,
      lastError: null,
      durability: 'unconfirmed',
    });
    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(fake.storage.values.get(SHAKE_STORAGE_KEY)).toBe('on');
    unsubscribe();
  });

  it('propagates synchronous bridge.storage.set failures, restores no fake cache value and reports them', async () => {
    const fake = new FakeBridge();
    fake.storage.values.set(SKIN_STORAGE_KEY, 'base');
    const { adapter, logger } = setup(fake);
    await adapter.init();
    fake.storage.syncSetError = new Error('transport down');

    expect(() => {
      adapter.storage.setItem(SKIN_STORAGE_KEY, 'named');
    }).toThrow(/Playgama storage rejected write for key "sector07.skin": transport down/);
    expect(adapter.storage.getItem(SKIN_STORAGE_KEY)).toBe('base');
    expect(adapter.storage.status).toMatchObject({
      pendingWrites: 0,
      acceptedWrites: 0,
      rejectedWrites: 1,
      lastWriteState: 'rejected',
      lastRejectedKey: SKIN_STORAGE_KEY,
      lastError: 'transport down',
      durability: 'unconfirmed',
    });
    expect(logger.error).toHaveBeenCalledWith(
      '[playgama] storage write rejected for key "sector07.skin": transport down',
    );
  });

  it('normalizes unknown errors without exposing arbitrary payloads', () => {
    expect(describePlaygamaError(new Error('read failed'))).toBe('read failed');
    expect(describePlaygamaError('plain')).toBe('plain');
    expect(describePlaygamaError(42)).toBe('42');
    expect(describePlaygamaError({ secret: 'value' })).toBe('unknown error');
  });
});

describe('Playgama ready, pause and fullscreen', () => {
  it('never calls sendMessage before init and sends game_ready exactly once at the playable frame', async () => {
    const fake = new FakeBridge();
    const gate = deferred<void>();
    fake.initializeGate = gate;
    const { adapter, logger } = setup(fake);

    adapter.ready();
    expect(fake.platform.sendCalls).toEqual([]);
    expect(adapter.readyState).toBe('failed');
    expect(adapter.status.readyError).toMatch(/init\(\) has not completed/);
    expect(logger.error).toHaveBeenCalledWith(
      expect.stringContaining('game_ready was not sent: init() has not completed'),
    );

    gate.resolve();
    await adapter.init();
    expect(adapter.readyState).toBe('idle');
    expect(adapter.status.readyError).toBeNull();

    adapter.ready();
    adapter.ready();
    expect(fake.platform.sendCalls).toEqual(['game_ready']);
    expect(adapter.readyState).toBe('pending');
    await settle();
    expect(adapter.readyState).toBe('sent');
    expect(adapter.status.readyError).toBeNull();

    adapter.ready();
    expect(fake.platform.sendCalls).toEqual(['game_ready']);
  });

  it('reports a rejected game_ready and allows an explicit retry', async () => {
    const fake = new FakeBridge();
    fake.platform.messageHandler = () => Promise.reject(new Error('host busy'));
    const { adapter, logger } = setup(fake);
    await adapter.init();

    adapter.ready();
    await settle();
    expect(adapter.readyState).toBe('failed');
    expect(adapter.status.readyError).toBe('host busy');
    expect(logger.error).toHaveBeenCalledWith('[playgama] game_ready was not accepted: host busy');

    fake.platform.messageHandler = () => Promise.resolve();
    adapter.ready();
    await settle();
    expect(fake.platform.sendCalls).toEqual(['game_ready', 'game_ready']);
    expect(adapter.readyState).toBe('sent');
    expect(adapter.status.readyError).toBeNull();
  });

  it('turns a synchronous sendMessage failure into an observable ready error, not a crash', async () => {
    const fake = new FakeBridge();
    fake.platform.messageHandler = () => {
      throw new Error('bridge disposed');
    };
    const { adapter, logger } = setup(fake);
    await adapter.init();

    expect(() => {
      adapter.ready();
    }).not.toThrow();
    expect(adapter.readyState).toBe('failed');
    expect(adapter.status.readyError).toBe('bridge disposed');
    expect(logger.error).toHaveBeenCalledWith('[playgama] game_ready was not accepted: bridge disposed');
  });

  it('subscribes onPause to pause_state_changed after init and unsubscribes idempotently', async () => {
    const fake = new FakeBridge();
    const handler = vi.fn();
    const { adapter } = setup(fake);

    expect(() => adapter.lifecycle.onPause(handler)).toThrow(/requires completed init/);
    expect(fake.platform.onCalls).toHaveLength(0);
    await adapter.init();

    const unsubscribe = adapter.lifecycle.onPause(handler);
    expect(fake.platform.onCalls).toHaveLength(1);
    expect(fake.platform.onCalls[0]?.eventName).toBe('pause_state_changed');
    expect(fake.platform.onCalls[0]?.eventName).toBe(fake.EVENT_NAME.PAUSE_STATE_CHANGED);
    expect(fake.platform.listenerCount('pause_state_changed')).toBe(1);

    fake.platform.emit('pause_state_changed', true);
    expect(handler).toHaveBeenCalledTimes(1);
    fake.platform.emit('pause_state_changed', false);
    expect(handler).toHaveBeenCalledTimes(1);
    fake.platform.emit('unrelated_event', true);
    expect(handler).toHaveBeenCalledTimes(1);

    unsubscribe();
    unsubscribe();
    expect(fake.platform.listenerCount('pause_state_changed')).toBe(0);
    expect(fake.platform.offCalls).toEqual(['pause_state_changed']);
    fake.platform.emit('pause_state_changed', true);
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it('reports fullscreen as unavailable instead of faking success', async () => {
    const { adapter, fake } = setup();
    const onChange = vi.fn();
    expect(adapter.capabilities.fullscreen).toBe(false);
    adapter.fullscreen.onChange(onChange);
    await expect(adapter.fullscreen.toggle()).rejects.toBeInstanceOf(PlaygamaFullscreenUnsupportedError);
    await expect(adapter.fullscreen.toggle()).rejects.toThrow(/no fullscreen API/i);
    expect(onChange).not.toHaveBeenCalled();
    expect(fake.platform.sendCalls).toEqual([]);
    expect(fake.platform.onCalls).toEqual([]);
  });
});

describe('Playgama host audio state', () => {
  it('reads isAudioEnabled after init, forwards AUDIO_STATE_CHANGED and unsubscribes cleanly', async () => {
    const fake = new FakeBridge({ audioEvent: true });
    fake.platform.isAudioEnabled = false;
    const { adapter } = setup(fake);
    expect(adapter.audioState.isEnabled()).toBe(true);

    await adapter.init();
    expect(adapter.audioState.isEnabled()).toBe(false);
    expect(fake.platform.onCalls.filter((call) => call.eventName === 'audio_state_changed')).toHaveLength(1);
    expect(fake.platform.listenerCount('audio_state_changed')).toBe(1);

    const listener = vi.fn();
    const unsubscribe = adapter.audioState.subscribe(listener);
    expect(listener).not.toHaveBeenCalled();

    fake.platform.emit('audio_state_changed', true);
    expect(adapter.audioState.isEnabled()).toBe(true);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenLastCalledWith(true);
    fake.platform.emit('audio_state_changed', true);
    expect(listener).toHaveBeenCalledTimes(1);

    // A throwing game listener must not break the Bridge emitter or other subscribers.
    adapter.audioState.subscribe(() => {
      throw new Error('bad listener');
    });
    const second = vi.fn();
    adapter.audioState.subscribe(second);
    fake.platform.emit('audio_state_changed', false);
    expect(adapter.audioState.isEnabled()).toBe(false);
    expect(listener).toHaveBeenCalledTimes(2);
    expect(listener).toHaveBeenLastCalledWith(false);
    expect(second).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenLastCalledWith(false);

    fake.platform.emit('audio_state_changed', 'not-a-boolean' as unknown as boolean);
    expect(adapter.audioState.isEnabled()).toBe(false);
    expect(listener).toHaveBeenCalledTimes(2);

    unsubscribe();
    unsubscribe();
    fake.platform.emit('audio_state_changed', true);
    expect(listener).toHaveBeenCalledTimes(2);
    expect(adapter.audioState.isEnabled()).toBe(true);
    expect(second).toHaveBeenLastCalledWith(true);

    // Pause handling keeps working alongside the audio-state listener.
    const pause = vi.fn();
    const stopPause = adapter.lifecycle.onPause(pause);
    fake.platform.emit('pause_state_changed', true);
    expect(pause).toHaveBeenCalledTimes(1);
    stopPause();
    adapter.dispose();
  });

  it('dispose removes the Bridge audio listener and ignores later events or subscriptions', async () => {
    const fake = new FakeBridge({ audioEvent: true });
    const { adapter } = setup(fake);
    await adapter.init();
    const listener = vi.fn();
    adapter.audioState.subscribe(listener);

    adapter.dispose();
    adapter.dispose();
    expect(fake.platform.offCalls).toContain('audio_state_changed');
    expect(fake.platform.listenerCount('audio_state_changed')).toBe(0);
    expect(adapter.audioState.isEnabled()).toBe(true);

    fake.platform.emit('audio_state_changed', false);
    expect(listener).not.toHaveBeenCalled();
    const late = vi.fn();
    const unsubscribe = adapter.audioState.subscribe(late);
    unsubscribe();
    fake.platform.emit('audio_state_changed', false);
    expect(late).not.toHaveBeenCalled();
    expect(adapter.audioState.isEnabled()).toBe(true);
  });

  it('defaults safely when the audio event is unavailable or the property is missing', async () => {
    const plain = new FakeBridge();
    plain.platform.isAudioEnabled = false;
    const { adapter } = setup(plain);
    await adapter.init();
    expect(adapter.audioState.isEnabled()).toBe(false);
    expect(plain.platform.onCalls.filter((call) => call.eventName === 'audio_state_changed')).toEqual([]);
    const listener = vi.fn();
    adapter.audioState.subscribe(listener);
    plain.platform.isAudioEnabled = true;
    plain.platform.emit('audio_state_changed', true);
    expect(listener).not.toHaveBeenCalled();
    expect(adapter.audioState.isEnabled()).toBe(false);
    adapter.dispose();

    const missing = new FakeBridge({ audioEvent: true });
    Object.defineProperty(missing.platform, 'isAudioEnabled', {
      get: () => undefined,
      configurable: true,
    });
    const second = setup(missing);
    await expect(second.adapter.init()).resolves.toBeUndefined();
    expect(second.adapter.audioState.isEnabled()).toBe(true);
    second.adapter.dispose();
  });

  it('does not fail init when audio subscription throws or the property getter is unreadable', async () => {
    const throwing = new FakeBridge({ audioEvent: true });
    throwing.platform.throwOnEvent = 'audio_state_changed';
    const first = setup(throwing);
    await expect(first.adapter.init()).resolves.toBeUndefined();
    expect(first.adapter.status.phase).toBe('ready');
    expect(first.adapter.audioState.isEnabled()).toBe(true);
    expect(first.logger.warn).toHaveBeenCalled();
    expect(throwing.platform.listenerCount('audio_state_changed')).toBe(0);
    expect(() => {
      first.adapter.dispose();
    }).not.toThrow();

    const unreadable = new FakeBridge({ audioEvent: true });
    Object.defineProperty(unreadable.platform, 'isAudioEnabled', {
      get: () => {
        throw new Error('blocked');
      },
      configurable: true,
    });
    const second = setup(unreadable);
    await expect(second.adapter.init()).resolves.toBeUndefined();
    expect(second.adapter.audioState.isEnabled()).toBe(true);
    unreadable.platform.emit('audio_state_changed', false);
    expect(second.adapter.audioState.isEnabled()).toBe(false);
    second.adapter.dispose();
  });
});
