import { afterEach, describe, expect, it, vi } from 'vitest';
import { AndroidPlatformError, AndroidStorageError, AndroidStoragePreloadError } from './errors';
import { ANDROID_SYNC_STORAGE_KEYS, AndroidSyncStorage, type AndroidStorageStatus } from './storage';
import { FakePreferences, createLogger, flushMicrotasks } from './test-double';

const EXPECTED_KEYS = [
  'sector07.career.v14',
  'sector07.career.v14.backup',
  'sector07.career.v14.quarantine',
  'sector07.career.v13',
  'sector07.career.v12',
  'sector07.career.v11',
  'sector07.career.v10',
  'sector07.career.v9',
  'sector07.career.v8',
  'sector07.career.v4',
  'dock3kit',
  'sector07.skin',
  'sector07.shake',
  'sector09.music',
  'sector09.sfx',
  'sector09.clicks',
  'sector07.online.recovery.v1',
  'sector07.ads.consent.v1',
];

function setup(initial: Record<string, string> = {}) {
  const preferences = new FakePreferences(initial);
  const logger = createLogger();
  const storage = new AndroidSyncStorage(preferences, ANDROID_SYNC_STORAGE_KEYS, logger);
  return { preferences, logger, storage };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('AndroidSyncStorage keys and preload', () => {
  it('preloads every app key in one pass, including guest recovery and ad-consent keys', async () => {
    expect(ANDROID_SYNC_STORAGE_KEYS).toEqual(EXPECTED_KEYS);
    expect(ANDROID_SYNC_STORAGE_KEYS).toHaveLength(18);
    expect(Object.isFrozen(ANDROID_SYNC_STORAGE_KEYS)).toBe(true);

    const { storage, preferences } = setup({
      'sector07.career.v14': '{"version":4}',
      'sector07.skin': 'named',
      'sector07.shake': 'off',
      'sector07.online.recovery.v1': 'guest-recovery-code',
      'sector09.music': '',
    });
    expect(storage.status).toMatchObject({ phase: 'idle', preloadedKeys: 0, durability: 'unconfirmed' });

    await storage.preload();

    expect(preferences.getCalls).toEqual(EXPECTED_KEYS);
    expect(preferences.setCalls).toEqual([]);
    expect(preferences.removeCalls).toEqual([]);
    expect(storage.getItem('sector07.career.v14')).toBe('{"version":4}');
    expect(storage.getItem('sector07.skin')).toBe('named');
    expect(storage.getItem('sector07.shake')).toBe('off');
    expect(storage.getItem('sector07.online.recovery.v1')).toBe('guest-recovery-code');
    expect(storage.getItem('sector09.music')).toBeNull();
    expect(storage.getItem('dock3kit')).toBeNull();
    expect(storage.status).toMatchObject({
      phase: 'ready',
      preloadedKeys: EXPECTED_KEYS.length,
      preloadError: null,
      pendingWrites: 0,
      acceptedWrites: 0,
      rejectedWrites: 0,
      lastWriteState: 'idle',
      lastRejectedKey: null,
      lastError: null,
      durability: 'unconfirmed',
    });
    expect(Object.isFrozen(storage.status)).toBe(true);

    await storage.preload();
    expect(preferences.getCalls).toEqual(EXPECTED_KEYS);
  });

  it('fails closed on a Preferences read rejection and rejects reads/writes afterwards', async () => {
    const { storage, preferences } = setup({ 'sector07.skin': 'named' });
    preferences.getHook = (key) => {
      if (key === 'sector07.shake') throw new Error('bridge unavailable');
      return { value: preferences.data.get(key) ?? null };
    };

    const failure = await storage.preload().catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(AndroidStoragePreloadError);
    expect(failure).toBeInstanceOf(AndroidStorageError);
    expect(failure).toBeInstanceOf(AndroidPlatformError);
    expect(failure).toMatchObject({ code: 'storage-preload-failed' });
    expect((failure as Error).message).toContain('bridge unavailable');
    expect(storage.status).toMatchObject({
      phase: 'failed',
      preloadedKeys: 0,
      pendingWrites: 0,
      durability: 'unconfirmed',
    });
    expect(storage.status.preloadError).toContain('bridge unavailable');
    expect(() => storage.getItem('sector07.skin')).toThrow(AndroidStorageError);
    expect(() => storage.setItem('sector07.skin', 'base')).toThrow(/unavailable/);
    expect(preferences.setCalls).toEqual([]);
  });

  it('rejects malformed Preferences responses without putting untrusted data in the cache', async () => {
    const { storage, preferences } = setup();
    preferences.getHook = (key) =>
      key === 'sector07.skin' ? { value: 42 } : { value: preferences.data.get(key) ?? null };

    const failure = await storage.preload().catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(AndroidStoragePreloadError);
    expect((failure as Error).message).toMatch(/malformed get result for key "sector07.skin"/);
    expect(storage.status.phase).toBe('failed');
    expect(storage.status.preloadedKeys).toBe(0);
    expect(() => storage.getItem('sector07.skin')).toThrow(AndroidStorageError);
  });

  it('rejects a second preload while the first one is still loading', async () => {
    const { storage, preferences } = setup();
    let releaseReads!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseReads = resolve;
    });
    preferences.getHook = async (key) => {
      await gate;
      return { value: preferences.data.get(key) ?? null };
    };

    const first = storage.preload();
    await expect(storage.preload()).rejects.toMatchObject({ code: 'storage-preload-failed' });
    releaseReads();
    await first;
    expect(storage.status.phase).toBe('ready');
    expect(preferences.getCalls).toHaveLength(EXPECTED_KEYS.length);
  });
});

describe('AndroidSyncStorage synchronous facade', () => {
  it('throws typed errors before preload and for invalid keys or values', async () => {
    const { storage, preferences } = setup();
    expect(() => storage.getItem('sector07.skin')).toThrow(
      expect.objectContaining({ code: 'storage-not-ready' }),
    );
    expect(() => storage.setItem('sector07.skin', 'named')).toThrow(
      expect.objectContaining({ code: 'storage-not-ready' }),
    );
    expect(preferences.setCalls).toEqual([]);

    await storage.preload();
    expect(() => storage.setItem('', 'x')).toThrow(expect.objectContaining({ code: 'invalid-key' }));
    expect(() => storage.setItem('unknown.key', 'x')).toThrow(
      expect.objectContaining({ code: 'invalid-key' }),
    );
    expect(() => storage.setItem('sector07.skin', 42 as unknown as string)).toThrow(
      expect.objectContaining({ code: 'invalid-value' }),
    );
    expect(preferences.setCalls).toEqual([]);
    expect(storage.status).toMatchObject({ pendingWrites: 0, lastWriteState: 'idle' });
  });

  it('updates the cache synchronously, writes through Preferences.set and reports unconfirmed durability', async () => {
    const { storage, preferences, logger } = setup();
    await storage.preload();
    const statuses: AndroidStorageStatus[] = [];
    const unsubscribe = storage.onChange((status) => {
      statuses.push(status);
    });

    storage.setItem('sector07.skin', 'named');

    expect(storage.getItem('sector07.skin')).toBe('named');
    expect(storage.status).toMatchObject({
      phase: 'ready',
      pendingWrites: 1,
      acceptedWrites: 0,
      rejectedWrites: 0,
      lastWriteState: 'pending',
      durability: 'unconfirmed',
    });
    expect(Object.isFrozen(statuses[0])).toBe(true);

    await flushMicrotasks();

    expect(preferences.setCalls).toEqual([{ key: 'sector07.skin', value: 'named' }]);
    expect(preferences.data.get('sector07.skin')).toBe('named');
    expect(preferences.removeCalls).toEqual([]);
    expect(storage.getItem('sector07.skin')).toBe('named');
    expect(storage.status).toMatchObject({
      pendingWrites: 0,
      acceptedWrites: 1,
      rejectedWrites: 0,
      lastWriteState: 'accepted',
      lastRejectedKey: null,
      lastError: null,
      durability: 'unconfirmed',
    });
    expect(statuses.map((status) => status.lastWriteState)).toEqual(['pending', 'accepted']);
    expect(statuses.every((status) => status.durability === 'unconfirmed')).toBe(true);
    expect(logger.error).not.toHaveBeenCalled();

    unsubscribe();
    storage.setItem('sector07.shake', 'off');
    await flushMicrotasks();
    expect(statuses).toHaveLength(2);
    expect(preferences.data.get('sector07.shake')).toBe('off');
  });

  it('treats an empty string as deletion and clears cache only through Preferences.remove', async () => {
    const { storage, preferences } = setup({ 'sector07.online.recovery.v1': 'guest-code' });
    await storage.preload();
    expect(storage.getItem('sector07.online.recovery.v1')).toBe('guest-code');

    storage.setItem('sector07.online.recovery.v1', '');

    expect(storage.getItem('sector07.online.recovery.v1')).toBeNull();
    expect(storage.status.pendingWrites).toBe(1);
    await flushMicrotasks();
    expect(preferences.removeCalls).toEqual(['sector07.online.recovery.v1']);
    expect(preferences.setCalls).toEqual([]);
    expect(preferences.data.has('sector07.online.recovery.v1')).toBe(false);
    expect(storage.status).toMatchObject({
      pendingWrites: 0,
      acceptedWrites: 1,
      rejectedWrites: 0,
      lastWriteState: 'accepted',
      durability: 'unconfirmed',
    });
  });

  it('serializes per-key writes and surfaces a rejected Preferences.set without breaking later saves', async () => {
    const { storage, preferences, logger } = setup();
    await storage.preload();
    preferences.manualWrites = true;

    storage.setItem('sector07.skin', 'first');
    storage.setItem('sector07.skin', 'second');

    expect(storage.getItem('sector07.skin')).toBe('second');
    expect(storage.status).toMatchObject({ pendingWrites: 2, lastWriteState: 'pending' });
    await flushMicrotasks();
    expect(preferences.setCalls).toEqual([{ key: 'sector07.skin', value: 'first' }]);

    const first = preferences.pendingWrites[0];
    if (!first) throw new Error('missing first queued write');
    first.settle(new Error('disk quota exceeded'));
    await flushMicrotasks();

    expect(preferences.setCalls).toEqual([
      { key: 'sector07.skin', value: 'first' },
      { key: 'sector07.skin', value: 'second' },
    ]);
    expect(storage.status).toMatchObject({
      pendingWrites: 1,
      acceptedWrites: 0,
      rejectedWrites: 1,
      lastWriteState: 'rejected',
      lastRejectedKey: 'sector07.skin',
      lastError: 'disk quota exceeded',
      durability: 'unconfirmed',
    });
    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(String((logger.error as ReturnType<typeof vi.fn>).mock.calls[0]?.[0])).toContain('sector07.skin');
    expect(String((logger.error as ReturnType<typeof vi.fn>).mock.calls[0]?.[0])).not.toContain('second');

    const second = preferences.pendingWrites[1];
    if (!second) throw new Error('missing second queued write');
    second.settle();
    await flushMicrotasks();

    expect(preferences.data.get('sector07.skin')).toBe('second');
    expect(storage.getItem('sector07.skin')).toBe('second');
    expect(storage.status).toMatchObject({
      pendingWrites: 0,
      acceptedWrites: 1,
      rejectedWrites: 1,
      lastWriteState: 'accepted',
      lastRejectedKey: 'sector07.skin',
      lastError: null,
      durability: 'unconfirmed',
    });
  });

  it('records a failed Preferences.remove as rejected and keeps durability unconfirmed', async () => {
    const { storage, preferences, logger } = setup({ 'sector07.skin': 'named' });
    await storage.preload();
    preferences.removeError = new Error('native remove failed');

    storage.setItem('sector07.skin', '');
    await flushMicrotasks();

    expect(storage.getItem('sector07.skin')).toBeNull();
    expect(storage.status).toMatchObject({
      pendingWrites: 0,
      acceptedWrites: 0,
      rejectedWrites: 1,
      lastWriteState: 'rejected',
      lastRejectedKey: 'sector07.skin',
      lastError: 'native remove failed',
      durability: 'unconfirmed',
    });
    expect(preferences.data.get('sector07.skin')).toBe('named');
    expect(logger.error).toHaveBeenCalledTimes(1);
  });

  it('isolates throwing status listeners and reports them through the logger', async () => {
    const { storage, logger } = setup();
    await storage.preload();
    const seen: string[] = [];
    storage.onChange(() => {
      throw new Error('listener exploded');
    });
    storage.onChange((status) => {
      seen.push(status.lastWriteState);
    });

    expect(() => storage.setItem('sector07.skin', 'named')).not.toThrow();
    await flushMicrotasks();

    expect(seen).toEqual(['pending', 'accepted']);
    expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('listener exploded'));
    expect(storage.getItem('sector07.skin')).toBe('named');
  });
});
