import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CAREER_BACKUP_KEY as STORE_BACKUP_KEY,
  CAREER_FALLBACK_KEYS as STORE_FALLBACK_KEYS,
  CAREER_PROFILE_KEY as STORE_PROFILE_KEY,
  CAREER_QUARANTINE_KEY as STORE_QUARANTINE_KEY,
  LEGACY_KIT_KEY as STORE_LEGACY_KIT_KEY,
} from '../../features/career/career.store';
import {
  VkPlatformError,
  VkStorageError,
  VkStorageFormatError,
  VkStoragePreloadError,
  VkStorageQuotaError,
} from './errors';
import {
  AUDIO_CHANNEL_KEYS,
  CAREER_BACKUP_KEY,
  CAREER_FALLBACK_KEYS,
  CAREER_PROFILE_KEY,
  SHAKE_STORAGE_KEY,
  SKIN_STORAGE_KEY,
  VK_STORAGE_RAW_VALUE_LIMIT_BYTES,
  VK_STORAGE_SERIALIZED_VALUE_LIMIT_CHARS,
  VK_SYNC_STORAGE_KEYS,
  VkSyncStorage,
  vkStorageKey,
} from './storage';
import type { VkLogger, VkStorageStatus, VkSyncStorageOptions } from './storage';
import { FakeVkBridge, deferred, settle } from './test-double';

const PROFILE_ALIAS = vkStorageKey(CAREER_PROFILE_KEY);
const SKIN_ALIAS = vkStorageKey(SKIN_STORAGE_KEY);
const ALLOWED_KEY = /^[A-Za-z0-9_-]{1,100}$/;
const MAX_STORED_VALUE_CHARS = VK_STORAGE_SERIALIZED_VALUE_LIMIT_CHARS;
const MAX_STORED_VALUE_BYTES = VK_STORAGE_RAW_VALUE_LIMIT_BYTES;

function createLogger(): VkLogger {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
}

function setupStorage(
  fake: FakeVkBridge = new FakeVkBridge(),
  keys: readonly string[] = VK_SYNC_STORAGE_KEYS,
  options: VkSyncStorageOptions = {},
) {
  const logger = createLogger();
  const storage = new VkSyncStorage(fake.asBridge(), keys, logger, {
    timeoutMs: 1000,
    ...options,
  });
  return { fake, logger, storage };
}

function fnv1a(bytes: Uint8Array): string {
  let hash = 0x811c9dc5;
  for (const byte of bytes) {
    hash ^= byte;
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

function singleEnvelopeFromBytes(bytes: Uint8Array): string {
  return `s07s1:${bytes.length}:${fnv1a(bytes)}:${Buffer.from(bytes).toString('base64url')}`;
}

function singleEnvelope(value: string): string {
  return singleEnvelopeFromBytes(Buffer.from(value, 'utf8'));
}

interface ManifestInfo {
  readonly generation: string;
  readonly chunks: number;
  readonly partKeys: string[];
}

function readManifest(rootAlias: string, value: string | undefined): ManifestInfo {
  const match = /^s07m1:([a-z0-9]+):(\d+):(\d+):([0-9a-f]{8}):(\d+)$/.exec(value ?? '');
  if (!match) throw new Error('Expected a VK storage manifest');
  const generation = match[1] ?? '';
  const chunks = Number(match[2]);
  return {
    generation,
    chunks,
    partKeys: Array.from({ length: chunks }, (_unused, index) => `${rootAlias}_${generation}_${index}`),
  };
}

function partValues(fake: FakeVkBridge, manifest: ManifestInfo): string[] {
  return manifest.partKeys.map((key) => {
    const value = fake.values.get(key);
    if (value === undefined) throw new Error(`Missing fake part ${key}`);
    return value;
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('VK storage keys and envelopes', () => {
  it('preloads exactly the keys used by CareerStore, the hangar and the audio mixer', () => {
    expect([...VK_SYNC_STORAGE_KEYS]).toEqual([
      STORE_PROFILE_KEY,
      STORE_BACKUP_KEY,
      STORE_QUARANTINE_KEY,
      ...STORE_FALLBACK_KEYS,
      STORE_LEGACY_KIT_KEY,
      'sector07.skin',
      'sector07.shake',
      ...AUDIO_CHANNEL_KEYS,
      'sector07.online.recovery.v1',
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
    expect(VK_SYNC_STORAGE_KEYS).toHaveLength(17);
    expect(new Set(VK_SYNC_STORAGE_KEYS).size).toBe(VK_SYNC_STORAGE_KEYS.length);
  });

  it('maps dotted application keys to valid, injective VK variable names', () => {
    const aliases = VK_SYNC_STORAGE_KEYS.map(vkStorageKey);
    expect(aliases.every((alias) => ALLOWED_KEY.test(alias))).toBe(true);
    expect(new Set(aliases).size).toBe(aliases.length);
    expect(vkStorageKey(CAREER_PROFILE_KEY)).toBe('s07_c2VjdG9yMDcuY2FyZWVyLnYxNA');
    expect(vkStorageKey('a.b')).not.toBe(vkStorageKey('a_b'));
    expect(vkStorageKey('кириллица')).toMatch(ALLOWED_KEY);
    expect(vkStorageKey(SKIN_STORAGE_KEY)).toMatch(ALLOWED_KEY);
    expect(VK_SYNC_STORAGE_KEYS.some((key) => key.includes('.'))).toBe(true);
  });

  it('rejects invalid storage options early', () => {
    const fake = new FakeVkBridge();
    expect(
      () => new VkSyncStorage(fake.asBridge(), VK_SYNC_STORAGE_KEYS, createLogger(), { timeoutMs: 0 }),
    ).toThrow(RangeError);
    expect(
      () => new VkSyncStorage(fake.asBridge(), VK_SYNC_STORAGE_KEYS, createLogger(), { maxVariables: 0 }),
    ).toThrow(RangeError);
    expect(() => new VkSyncStorage(fake.asBridge(), ['x'.repeat(100)], createLogger())).toThrow(
      /VK variable name/,
    );
  });
});

describe('VK storage preload and synchronous cache', () => {
  it('reads all root aliases in one VKWebAppStorageGet call and serves raw cached text synchronously', async () => {
    const fake = new FakeVkBridge();
    fake.values.set(PROFILE_ALIAS, singleEnvelope('{"version":4,"level":7}'));
    fake.values.set(SKIN_ALIAS, singleEnvelope('named'));
    const { storage, logger } = setupStorage(fake);

    await storage.preload();
    expect(fake.getCalls).toEqual([VK_SYNC_STORAGE_KEYS.map(vkStorageKey)]);
    expect(fake.setCalls).toHaveLength(0);
    expect(storage.getItem(CAREER_PROFILE_KEY)).toBe('{"version":4,"level":7}');
    expect(storage.getItem(SKIN_STORAGE_KEY)).toBe('named');
    expect(storage.getItem(CAREER_BACKUP_KEY)).toBeNull();
    expect(storage.getItem('not.preloaded')).toBeNull();
    expect(storage.status).toEqual({
      phase: 'ready',
      preloadedKeys: 17,
      preloadedChunks: 0,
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
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('has a typed unusable state before preload and allows retry after a failed read', async () => {
    const fake = new FakeVkBridge();
    fake.getError = new Error('network offline');
    const { storage, logger } = setupStorage(fake);

    expect(() => storage.getItem(SHAKE_STORAGE_KEY)).toThrow(VkStorageError);
    expect(() => storage.setItem(SHAKE_STORAGE_KEY, 'off')).toThrow(VkStorageError);
    expect(fake.calls).toHaveLength(0);

    const failure = await storage.preload().catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(VkStoragePreloadError);
    expect(failure).toBeInstanceOf(VkPlatformError);
    expect((failure as Error).message).toMatch(/refusing to start with an empty profile: network offline/);
    expect(storage.status).toMatchObject({
      phase: 'failed',
      preloadedKeys: 0,
      preloadedChunks: 0,
      durability: 'unconfirmed',
    });
    expect(storage.status.preloadError).toContain('network offline');
    expect(() => storage.getItem(SKIN_STORAGE_KEY)).toThrow(/VK storage is unavailable:.*network offline/);
    expect(logger.error).not.toHaveBeenCalled();
    expect(fake.setCalls).toHaveLength(0);

    fake.getError = null;
    fake.values.set(vkStorageKey(SHAKE_STORAGE_KEY), singleEnvelope('off'));
    await storage.preload();
    expect(storage.status.phase).toBe('ready');
    expect(storage.getItem(SHAKE_STORAGE_KEY)).toBe('off');
    expect(fake.getCalls).toHaveLength(2);
    await storage.preload();
    expect(fake.getCalls).toHaveLength(2);
  });

  it('times out a silent storage read with a typed preload error', async () => {
    const fake = new FakeVkBridge();
    fake.getGate = new Promise<void>(() => undefined);
    const { storage } = setupStorage(fake, VK_SYNC_STORAGE_KEYS, { timeoutMs: 20 });
    const failure = await storage.preload().catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(VkStoragePreloadError);
    expect((failure as Error).message).toMatch(
      /VKWebAppStorageGet timed out after 20 ms|timed out after 20 ms/,
    );
    expect(storage.status.phase).toBe('failed');
  });

  it.each([
    ['a null response', null, /non-object|malformed/i],
    ['a non-array keys field', { keys: 'bad' }, /keys.*array|malformed/i],
    ['a non-string value', { keys: [{ key: SKIN_ALIAS, value: 42 }] }, /value.*string|malformed/i],
    [
      'an unrequested key',
      { keys: [{ key: 's07_unknown', value: 'x' }] },
      /unexpected|unrequested|malformed/i,
    ],
    [
      'a duplicate key',
      {
        keys: [
          { key: SKIN_ALIAS, value: singleEnvelope('base') },
          { key: SKIN_ALIAS, value: singleEnvelope('named') },
        ],
      },
      /duplicate/i,
    ],
  ])('rejects a malformed VKWebAppStorageGet response: %s', async (_name, response, pattern) => {
    const fake = new FakeVkBridge();
    fake.getResponseOverride = response;
    const { storage, logger } = setupStorage(fake);
    const failure = await storage.preload().catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(VkStorageFormatError);
    expect((failure as Error).message).toMatch(pattern);
    expect(storage.status.phase).toBe('failed');
    expect(() => storage.getItem(SKIN_STORAGE_KEY)).toThrow(VkStorageError);
    expect(fake.setCalls).toHaveLength(0);
    expect(logger.error).not.toHaveBeenCalled();
  });

  it.each([
    ['an unknown envelope', 'raw-untagged-secret-value', /unsupported|malformed|format/i],
    ['a checksum mismatch', `s07s1:3:00000000:${Buffer.from('abc').toString('base64url')}`, /checksum/i],
    [
      'a byte-length mismatch',
      `s07s1:99:${fnv1a(Buffer.from('abc'))}:${Buffer.from('abc').toString('base64url')}`,
      /length/i,
    ],
    ['invalid base64url characters', 's07s1:3:00000000:****', /base64url|malformed/i],
    ['a non-UTF-8 payload', singleEnvelopeFromBytes(Uint8Array.from([0xff, 0xfe, 0xfd])), /UTF-8/i],
  ])('rejects stored data with %s without logging the payload', async (_name, stored, pattern) => {
    const fake = new FakeVkBridge();
    fake.values.set(SKIN_ALIAS, stored);
    const { storage, logger } = setupStorage(fake);
    const failure = await storage.preload().catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(VkStorageFormatError);
    expect((failure as Error).message).toMatch(pattern);
    expect((failure as Error).message).not.toContain(stored);
    expect(storage.status.phase).toBe('failed');
    expect(storage.status.preloadError).not.toContain(stored);
    expect(logger.error).not.toHaveBeenCalled();
  });
});

describe('VK storage writes', () => {
  it('writes small values to VK Storage, updates cache synchronously and stays off browser persistence', async () => {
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
    const fake = new FakeVkBridge();
    fake.values.set(SKIN_ALIAS, singleEnvelope('base'));
    const { storage, logger } = setupStorage(fake);
    await storage.preload();
    const gate = deferred<void>();
    fake.setGate = gate.promise;
    const notifications: VkStorageStatus[] = [];
    const unsubscribe = storage.onChange((status) => notifications.push(status));

    storage.setItem(SKIN_STORAGE_KEY, 'named');
    expect(storage.getItem(SKIN_STORAGE_KEY)).toBe('named');
    expect(storage.status).toMatchObject({
      pendingWrites: 1,
      lastWriteState: 'pending',
      durability: 'unconfirmed',
    });
    await settle();
    expect(fake.setCalls).toHaveLength(1);
    const sent = fake.setCalls[0];
    expect(sent?.key).toBe(SKIN_ALIAS);
    expect(sent?.value).toMatch(/^s07s1:\d+:[0-9a-f]{8}:[A-Za-z0-9_-]+$/);
    expect(sent?.value).not.toContain('named');
    expect(ALLOWED_KEY.test(sent?.key ?? '')).toBe(true);
    expect((sent?.value ?? '').length).toBeLessThanOrEqual(MAX_STORED_VALUE_CHARS);
    expect(Buffer.byteLength(sent?.value ?? '', 'utf8')).toBeLessThanOrEqual(MAX_STORED_VALUE_BYTES);
    expect(storage.status.pendingWrites).toBe(1);
    expect(storage.status.durability).toBe('unconfirmed');

    gate.resolve();
    await settle();
    expect(storage.status).toMatchObject({
      phase: 'ready',
      pendingWrites: 0,
      acceptedWrites: 1,
      rejectedWrites: 0,
      lastWriteState: 'accepted',
      lastRejectedKey: null,
      lastError: null,
      durability: 'confirmed',
    });
    expect(notifications.length).toBeGreaterThan(0);
    expect(notifications.at(-1)).toEqual(storage.status);
    expect(logger.error).not.toHaveBeenCalled();
    unsubscribe();
  });

  it.each([
    ['plain ASCII', 'named'],
    ['JSON with quotes and newlines', '{"callsign":"Пилот «07»","note":"line1\\nline2"}'],
    ['Cyrillic and emoji', 'Профиль 🚀 αβγ — тест'],
    ['empty deletion', ''],
  ])('round-trips %s through VK Storage without losing bytes', async (_name, value) => {
    const { fake, storage } = setupStorage(new FakeVkBridge(), [SKIN_STORAGE_KEY]);
    await storage.preload();
    storage.setItem(SKIN_STORAGE_KEY, value);
    await settle();
    const sent = fake.setCalls[0];
    expect(sent?.key).toBe(SKIN_ALIAS);
    if (value === '') {
      expect(storage.getItem(SKIN_STORAGE_KEY)).toBeNull();
      expect(sent?.value).toBe('');
      expect(fake.values.has(SKIN_ALIAS)).toBe(false);
    } else {
      expect(storage.getItem(SKIN_STORAGE_KEY)).toBe(value);
      expect(sent?.value.startsWith('s07s1:')).toBe(true);
      expect(fake.values.get(SKIN_ALIAS)).toBe(sent?.value);
      expect(sent?.value).not.toContain(value);
    }
    expect(storage.status).toMatchObject({
      acceptedWrites: 1,
      durability: 'confirmed',
    });
    const reloaded = setupStorage(fake, [SKIN_STORAGE_KEY]).storage;
    await reloaded.preload();
    expect(reloaded.getItem(SKIN_STORAGE_KEY)).toBe(value === '' ? null : value);
  });

  it('chunks large values, writes the manifest last and reconstructs them through another VK session', async () => {
    const fake = new FakeVkBridge();
    const { storage, logger } = setupStorage(fake);
    await storage.preload();
    const large = 'Профиль 🚀 αβγ — большие данные; '.repeat(600);
    expect(Buffer.byteLength(large, 'utf8')).toBeGreaterThan(20_000);

    storage.setItem(CAREER_PROFILE_KEY, large);
    expect(storage.getItem(CAREER_PROFILE_KEY)).toBe(large);
    expect(storage.status.pendingWrites).toBe(1);
    await settle();

    const manifestValue = fake.values.get(PROFILE_ALIAS);
    const manifest = readManifest(PROFILE_ALIAS, manifestValue);
    expect(manifest.chunks).toBeGreaterThan(1);
    expect(fake.setCalls).toHaveLength(manifest.chunks + 1);
    const partCalls = fake.setCalls.slice(0, manifest.chunks);
    const manifestCall = fake.setCalls.at(-1);
    expect(manifestCall?.key).toBe(PROFILE_ALIAS);
    expect(manifestCall?.value).toBe(manifestValue);
    expect(manifestValue).toMatch(/^s07m1:[a-z0-9]+:\d+:\d+:[0-9a-f]{8}:\d+$/);
    for (const [index, call] of partCalls.entries()) {
      expect(call.key).toBe(manifest.partKeys[index]);
      expect(call.value).toMatch(new RegExp(`^s07c1:${manifest.generation}:[A-Za-z0-9_-]+$`));
      expect(call.value.length).toBeLessThanOrEqual(MAX_STORED_VALUE_CHARS);
      expect(Buffer.byteLength(call.value, 'utf8')).toBeLessThanOrEqual(MAX_STORED_VALUE_BYTES);
    }
    for (const call of fake.setCalls) {
      expect(ALLOWED_KEY.test(call.key)).toBe(true);
      expect(call.value.length).toBeLessThanOrEqual(MAX_STORED_VALUE_CHARS);
      expect(Buffer.byteLength(call.value, 'utf8')).toBeLessThanOrEqual(MAX_STORED_VALUE_BYTES);
    }
    expect([...fake.values.keys()].sort()).toEqual([PROFILE_ALIAS, ...manifest.partKeys].sort());
    expect([...fake.values.keys()].some((key) => key.includes('.'))).toBe(false);
    expect(storage.status).toMatchObject({
      pendingWrites: 0,
      acceptedWrites: 1,
      rejectedWrites: 0,
      lastWriteState: 'accepted',
      durability: 'confirmed',
    });
    expect(logger.error).not.toHaveBeenCalled();

    fake.getCalls.length = 0;
    const reloaded = setupStorage(fake).storage;
    await reloaded.preload();
    expect(reloaded.getItem(CAREER_PROFILE_KEY)).toBe(large);
    expect(fake.getCalls).toHaveLength(2);
    expect(fake.getCalls[0]).toEqual(VK_SYNC_STORAGE_KEYS.map(vkStorageKey));
    expect(fake.getCalls[1]).toEqual(manifest.partKeys);
    expect(reloaded.status.preloadedChunks).toBe(manifest.chunks);
    expect(reloaded.status.acceptedWrites).toBe(0);
    expect(reloaded.status.durability).toBe('unconfirmed');
  });

  it.each([1, 2, 3, 4, 1535, 1536, 1537, 3071, 3072, 3073, 4095, 4096, 4097, 65_536])(
    'round-trips a %i-byte value across the single/chunk boundary',
    async (size) => {
      const fake = new FakeVkBridge();
      const { storage } = setupStorage(fake, [CAREER_PROFILE_KEY]);
      await storage.preload();
      const value = 'a'.repeat(size);
      storage.setItem(CAREER_PROFILE_KEY, value);
      await settle();
      expect(storage.status).toMatchObject({
        acceptedWrites: 1,
        rejectedWrites: 0,
        pendingWrites: 0,
        durability: 'confirmed',
      });
      if (size <= 1536) {
        expect(fake.setCalls).toHaveLength(1);
        expect(fake.setCalls[0]?.value.startsWith('s07s1:')).toBe(true);
      } else {
        const manifest = readManifest(PROFILE_ALIAS, fake.values.get(PROFILE_ALIAS));
        expect(manifest.chunks).toBeGreaterThan(1);
        expect(fake.setCalls).toHaveLength(manifest.chunks + 1);
        expect(fake.setCalls.at(-1)?.key).toBe(PROFILE_ALIAS);
        expect(fake.setCalls.at(-1)?.value).toBe(fake.values.get(PROFILE_ALIAS));
      }
      fake.getCalls.length = 0;
      const reloaded = setupStorage(fake, [CAREER_PROFILE_KEY]).storage;
      await reloaded.preload();
      expect(reloaded.getItem(CAREER_PROFILE_KEY)).toBe(value);
      expect(fake.getCalls).toHaveLength(size <= 1536 ? 1 : 2);
    },
  );

  it('commits a new generation, then removes the previous generation parts', async () => {
    const fake = new FakeVkBridge();
    const { storage } = setupStorage(fake);
    await storage.preload();
    const first = 'Первый профиль 🚀 '.repeat(700);
    storage.setItem(CAREER_PROFILE_KEY, first);
    await settle();
    const oldManifest = readManifest(PROFILE_ALIAS, fake.values.get(PROFILE_ALIAS));
    const oldParts = partValues(fake, oldManifest);

    const start = fake.setCalls.length;
    const second = 'Второй профиль — короче. '.repeat(350);
    storage.setItem(CAREER_PROFILE_KEY, second);
    await settle();
    const newManifest = readManifest(PROFILE_ALIAS, fake.values.get(PROFILE_ALIAS));
    const secondCalls = fake.setCalls.slice(start);
    expect(newManifest.generation).not.toBe(oldManifest.generation);
    expect(newManifest.chunks).toBeGreaterThan(1);
    expect(secondCalls).toHaveLength(newManifest.chunks + 1 + oldManifest.chunks);
    expect(secondCalls.slice(0, newManifest.chunks).every((call) => call.value.startsWith('s07c1:'))).toBe(
      true,
    );
    expect(secondCalls[newManifest.chunks]?.key).toBe(PROFILE_ALIAS);
    expect(secondCalls[newManifest.chunks]?.value.startsWith('s07m1:')).toBe(true);
    const deletions = secondCalls.slice(newManifest.chunks + 1);
    expect(deletions.map((call) => call.key)).toEqual(oldManifest.partKeys);
    expect(deletions.every((call) => call.value === '')).toBe(true);
    expect(oldManifest.partKeys.every((key) => !fake.values.has(key))).toBe(true);
    expect([...fake.values.keys()].sort()).toEqual([PROFILE_ALIAS, ...newManifest.partKeys].sort());
    expect(storage.status).toMatchObject({
      acceptedWrites: 2,
      rejectedWrites: 0,
      pendingWrites: 0,
      lastWriteState: 'accepted',
      durability: 'confirmed',
    });
    expect(newManifest.partKeys).not.toEqual(oldManifest.partKeys);
    expect(oldParts.length).toBe(oldManifest.chunks);

    const reloaded = setupStorage(fake).storage;
    await reloaded.preload();
    expect(reloaded.getItem(CAREER_PROFILE_KEY)).toBe(second);
  });

  it('switches from chunked to a small value in place, removes old parts and still deletes fully', async () => {
    const fake = new FakeVkBridge();
    const { storage } = setupStorage(fake);
    await storage.preload();
    storage.setItem(CAREER_PROFILE_KEY, 'Большой профиль 🚀 '.repeat(700));
    await settle();
    const largeManifest = readManifest(PROFILE_ALIAS, fake.values.get(PROFILE_ALIAS));

    let start = fake.setCalls.length;
    storage.setItem(CAREER_PROFILE_KEY, 'short');
    expect(storage.getItem(CAREER_PROFILE_KEY)).toBe('short');
    await settle();
    let calls = fake.setCalls.slice(start);
    expect(calls[0]?.key).toBe(PROFILE_ALIAS);
    expect(calls[0]?.value.startsWith('s07s1:')).toBe(true);
    expect(calls.slice(1).map((call) => call.key)).toEqual(largeManifest.partKeys);
    expect(calls.slice(1).every((call) => call.value === '')).toBe(true);
    expect([...fake.values.keys()]).toEqual([PROFILE_ALIAS]);
    const smallReload = setupStorage(fake).storage;
    await smallReload.preload();
    expect(smallReload.getItem(CAREER_PROFILE_KEY)).toBe('short');
    expect(smallReload.status.preloadedChunks).toBe(0);

    storage.setItem(CAREER_PROFILE_KEY, 'Большой снова 🚀 '.repeat(700));
    await settle();
    const secondManifest = readManifest(PROFILE_ALIAS, fake.values.get(PROFILE_ALIAS));
    start = fake.setCalls.length;
    storage.setItem(CAREER_PROFILE_KEY, '');
    expect(storage.getItem(CAREER_PROFILE_KEY)).toBeNull();
    await settle();
    calls = fake.setCalls.slice(start);
    expect(calls).toHaveLength(secondManifest.chunks + 1);
    expect(calls[0]).toEqual({ key: PROFILE_ALIAS, value: '' });
    expect(calls.slice(1).map((call) => call.key)).toEqual(secondManifest.partKeys);
    expect(fake.values.size).toBe(0);
    expect(storage.status).toMatchObject({ acceptedWrites: 4, rejectedWrites: 0, durability: 'confirmed' });
    const emptyReload = setupStorage(fake).storage;
    await emptyReload.preload();
    expect(emptyReload.getItem(CAREER_PROFILE_KEY)).toBeNull();
    expect(fake.getCalls.at(-1)).toEqual(VK_SYNC_STORAGE_KEYS.map(vkStorageKey));
  });

  it('serializes rapid writes to the same key in call order and confirms only after VK acknowledges', async () => {
    const fake = new FakeVkBridge();
    const { storage } = setupStorage(fake);
    await storage.preload();
    const gate = deferred<void>();
    fake.setGate = gate.promise;

    storage.setItem(SKIN_STORAGE_KEY, 'first');
    storage.setItem(SKIN_STORAGE_KEY, 'second');
    expect(storage.getItem(SKIN_STORAGE_KEY)).toBe('second');
    expect(storage.status).toMatchObject({ pendingWrites: 2, durability: 'unconfirmed' });
    await settle();
    expect(fake.setCalls).toHaveLength(1);
    expect(storage.status.pendingWrites).toBe(2);
    gate.resolve();
    await settle();

    expect(fake.setCalls).toHaveLength(2);
    expect(fake.setCalls[0]?.value).not.toBe(fake.setCalls[1]?.value);
    expect(storage.status).toMatchObject({
      pendingWrites: 0,
      acceptedWrites: 2,
      rejectedWrites: 0,
      lastWriteState: 'accepted',
      durability: 'confirmed',
    });
    const reloaded = setupStorage(fake).storage;
    await reloaded.preload();
    expect(reloaded.getItem(SKIN_STORAGE_KEY)).toBe('second');
  });

  it('does not commit a manifest when a chunk write fails, cleans uncommitted parts and reloads the old value', async () => {
    const fake = new FakeVkBridge();
    const { storage, logger } = setupStorage(fake);
    await storage.preload();
    const oldValue = 'Старый профиль 🚀 '.repeat(700);
    storage.setItem(CAREER_PROFILE_KEY, oldValue);
    await settle();
    const oldManifest = readManifest(PROFILE_ALIAS, fake.values.get(PROFILE_ALIAS));
    const oldManifestValue = fake.values.get(PROFILE_ALIAS);
    const newValue = 'Новый профиль 🚀 '.repeat(800);
    let partAttempts = 0;
    fake.setErrorFor = (key) => {
      if (key.startsWith(`${PROFILE_ALIAS}_`)) {
        partAttempts += 1;
        if (partAttempts === 2) {
          return {
            error_type: 'api_error',
            error_data: { error_code: 9, error_msg: 'Flood control: too many requests in one hour' },
          };
        }
      }
      return null;
    };
    const start = fake.setCalls.length;

    storage.setItem(CAREER_PROFILE_KEY, newValue);
    expect(storage.getItem(CAREER_PROFILE_KEY)).toBe(newValue);
    await settle();

    expect(storage.status).toMatchObject({
      pendingWrites: 0,
      acceptedWrites: 1,
      rejectedWrites: 1,
      lastWriteState: 'rejected',
      lastRejectedKey: CAREER_PROFILE_KEY,
      durability: 'unconfirmed',
    });
    expect(storage.status.lastError).toContain('api_error (9): Flood control');
    expect(logger.error).toHaveBeenCalledWith(
      expect.stringContaining(`[vk] storage write rejected for key "${CAREER_PROFILE_KEY}"`),
    );
    expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('api_error (9): Flood control'));
    expect(String((logger.error as ReturnType<typeof vi.fn>).mock.calls[0]?.[0])).not.toContain(
      'Новый профиль',
    );
    const attemptCalls = fake.setCalls.slice(start);
    expect(attemptCalls.some((call) => call.key === PROFILE_ALIAS)).toBe(false);
    expect(fake.values.get(PROFILE_ALIAS)).toBe(oldManifestValue);
    expect(fake.values.has(oldManifest.partKeys[0] ?? '')).toBe(true);
    expect([...fake.values.keys()].sort()).toEqual([PROFILE_ALIAS, ...oldManifest.partKeys].sort());
    expect(storage.getItem(CAREER_PROFILE_KEY)).toBe(newValue);

    const reloaded = setupStorage(fake).storage;
    await reloaded.preload();
    expect(reloaded.getItem(CAREER_PROFILE_KEY)).toBe(oldValue);
    fake.setErrorFor = null;
    storage.setItem(CAREER_PROFILE_KEY, 'Следующая попытка');
    await settle();
    expect(storage.status).toMatchObject({
      acceptedWrites: 2,
      rejectedWrites: 1,
      lastWriteState: 'accepted',
      lastError: null,
      durability: 'confirmed',
    });
  });

  it('keeps the previous committed value when the manifest write is rejected and removes new parts', async () => {
    const fake = new FakeVkBridge();
    const { storage, logger } = setupStorage(fake);
    await storage.preload();
    storage.setItem(SKIN_STORAGE_KEY, 'base');
    await settle();
    const oldRoot = fake.values.get(SKIN_ALIAS);
    fake.setErrorFor = (_key, value) =>
      value.startsWith('s07m1:')
        ? { error_type: 'client_error', error_data: { error_code: 13, error_reason: 'Custom error' } }
        : null;
    const start = fake.setCalls.length;
    storage.setItem(SKIN_STORAGE_KEY, 'named '.repeat(400));
    await settle();

    expect(storage.status).toMatchObject({
      pendingWrites: 0,
      acceptedWrites: 1,
      rejectedWrites: 1,
      lastWriteState: 'rejected',
      lastRejectedKey: SKIN_STORAGE_KEY,
      durability: 'unconfirmed',
    });
    expect(fake.values.get(SKIN_ALIAS)).toBe(oldRoot);
    expect([...fake.values.keys()]).toEqual([SKIN_ALIAS]);
    const calls = fake.setCalls.slice(start);
    expect(calls.some((call) => call.key === SKIN_ALIAS && call.value.startsWith('s07m1:'))).toBe(true);
    expect(calls.filter((call) => call.value === '').length).toBeGreaterThan(0);
    expect(logger.error).toHaveBeenCalledTimes(1);
    const reloaded = setupStorage(fake).storage;
    await reloaded.preload();
    expect(reloaded.getItem(SKIN_STORAGE_KEY)).toBe('base');
  });

  it('treats old-chunk cleanup as best effort after the new value is committed', async () => {
    const fake = new FakeVkBridge();
    const { storage, logger } = setupStorage(fake);
    await storage.preload();
    storage.setItem(CAREER_PROFILE_KEY, 'Большой профиль 🚀 '.repeat(700));
    await settle();
    const oldManifest = readManifest(PROFILE_ALIAS, fake.values.get(PROFILE_ALIAS));
    fake.setErrorFor = (_key, value) => (value === '' ? new Error('cleanup unavailable') : null);

    storage.setItem(CAREER_PROFILE_KEY, 'short');
    await settle();
    expect(storage.status).toMatchObject({
      pendingWrites: 0,
      acceptedWrites: 2,
      rejectedWrites: 0,
      lastWriteState: 'accepted',
      durability: 'confirmed',
    });
    expect(fake.values.has(PROFILE_ALIAS)).toBe(true);
    expect(oldManifest.partKeys.every((key) => fake.values.has(key))).toBe(true);
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('failed to remove'));
    expect(storage.getItem(CAREER_PROFILE_KEY)).toBe('short');
    const reloaded = setupStorage(fake).storage;
    await reloaded.preload();
    expect(reloaded.getItem(CAREER_PROFILE_KEY)).toBe('short');
    expect(reloaded.status.preloadedChunks).toBe(0);
  });

  it('reports result:false or rejected VKWebAppStorageSet promises and never claims durability', async () => {
    const fake = new FakeVkBridge();
    fake.setResponseFor = () => ({ result: false });
    const { storage, logger } = setupStorage(fake, [SKIN_STORAGE_KEY]);
    await storage.preload();
    expect(() => {
      storage.setItem(SKIN_STORAGE_KEY, 'named');
    }).not.toThrow();
    expect(storage.getItem(SKIN_STORAGE_KEY)).toBe('named');
    await settle();
    expect(storage.status).toMatchObject({
      pendingWrites: 0,
      acceptedWrites: 0,
      rejectedWrites: 1,
      lastWriteState: 'rejected',
      lastRejectedKey: SKIN_STORAGE_KEY,
      durability: 'unconfirmed',
    });
    expect(storage.status.lastError).toMatch(/did not return result: true/);
    expect(fake.values.has(SKIN_ALIAS)).toBe(false);
    expect(logger.error).toHaveBeenCalledTimes(1);
    const unreloaded = setupStorage(fake, [SKIN_STORAGE_KEY]).storage;
    await unreloaded.preload();
    expect(unreloaded.getItem(SKIN_STORAGE_KEY)).toBeNull();

    fake.setResponseFor = null;
    fake.setError = {
      error_type: 'api_error',
      error_data: { error_code: 9, error_msg: 'Flood control: too many requests in one hour' },
    };
    storage.setItem(SKIN_STORAGE_KEY, 'base');
    await settle();
    expect(storage.status).toMatchObject({
      pendingWrites: 0,
      acceptedWrites: 0,
      rejectedWrites: 2,
      lastWriteState: 'rejected',
      durability: 'unconfirmed',
    });
    expect(storage.status.lastError).toContain('api_error (9): Flood control: too many requests in one hour');
    expect(storage.getItem(SKIN_STORAGE_KEY)).toBe('base');
    expect(logger.error).toHaveBeenCalledTimes(2);
  });

  it('times out an unacknowledged VKWebAppStorageSet and exposes the failure asynchronously', async () => {
    const fake = new FakeVkBridge();
    fake.setGate = new Promise<void>(() => undefined);
    const { storage, logger } = setupStorage(fake, [SHAKE_STORAGE_KEY], { timeoutMs: 20 });
    await storage.preload();
    storage.setItem(SHAKE_STORAGE_KEY, 'off');
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 35);
    });
    expect(storage.status).toMatchObject({
      pendingWrites: 0,
      acceptedWrites: 0,
      rejectedWrites: 1,
      lastWriteState: 'rejected',
      lastRejectedKey: SHAKE_STORAGE_KEY,
      durability: 'unconfirmed',
    });
    expect(storage.status.lastError).toMatch(/timed out after 20 ms/);
    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(fake.values.has(vkStorageKey(SHAKE_STORAGE_KEY))).toBe(false);
  });

  it('rejects writes that would exceed the configured VK variable budget without calling VK', async () => {
    const fake = new FakeVkBridge();
    fake.values.set(PROFILE_ALIAS, singleEnvelope('base'));
    const { storage, logger } = setupStorage(fake, VK_SYNC_STORAGE_KEYS, { maxVariables: 3 });
    await storage.preload();
    expect(storage.status.phase).toBe('ready');
    const tooLarge = 'x'.repeat(4000);

    expect(() => {
      storage.setItem(CAREER_PROFILE_KEY, tooLarge);
    }).toThrow(VkStorageQuotaError);
    expect(() => {
      storage.setItem(CAREER_PROFILE_KEY, tooLarge);
    }).toThrow(/VK Storage limit is 3/);
    expect(storage.getItem(CAREER_PROFILE_KEY)).toBe('base');
    await settle();
    expect(fake.setCalls).toHaveLength(0);
    expect(storage.status).toMatchObject({
      pendingWrites: 0,
      acceptedWrites: 0,
      rejectedWrites: 2,
      lastWriteState: 'rejected',
      lastRejectedKey: CAREER_PROFILE_KEY,
      durability: 'unconfirmed',
    });
    expect(storage.status.lastError).toContain('VK storage quota');
    expect(logger.error).toHaveBeenCalledTimes(2);

    storage.setItem(CAREER_PROFILE_KEY, 'ok');
    await settle();
    expect(storage.status).toMatchObject({
      pendingWrites: 0,
      acceptedWrites: 1,
      rejectedWrites: 2,
      lastWriteState: 'accepted',
      lastError: null,
      durability: 'confirmed',
    });
    expect(fake.setCalls).toHaveLength(1);
  });

  it('rejects unknown keys and non-string values before touching VK or changing status', async () => {
    const fake = new FakeVkBridge();
    const { storage } = setupStorage(fake);
    await storage.preload();
    expect(() => {
      storage.setItem('sector07.unknown', 'value');
    }).toThrow(/was not preloaded/);
    expect(() => {
      storage.setItem(SKIN_STORAGE_KEY, 42 as unknown as string);
    }).toThrow(/must be a string/);
    expect(() => {
      storage.setItem('', 'value');
    }).toThrow(/non-empty string/);
    expect(() => storage.getItem('')).not.toThrow();
    expect(storage.getItem('')).toBeNull();
    expect(storage.status).toMatchObject({
      pendingWrites: 0,
      acceptedWrites: 0,
      rejectedWrites: 0,
      lastWriteState: 'idle',
    });
    expect(fake.setCalls).toHaveLength(0);
  });

  it('rejects malformed chunked values during preload with a typed error', async () => {
    const fake = new FakeVkBridge();
    const writer = setupStorage(fake).storage;
    await writer.preload();
    writer.setItem(CAREER_PROFILE_KEY, 'Большой профиль 🚀 '.repeat(700));
    await settle();
    const manifest = readManifest(PROFILE_ALIAS, fake.values.get(PROFILE_ALIAS));
    const firstPartKey = manifest.partKeys[0] ?? '';
    const firstPart = fake.values.get(firstPartKey) ?? '';
    fake.values.delete(firstPartKey);
    const missing = setupStorage(fake).storage;
    const missingFailure = await missing.preload().catch((error: unknown) => error);
    expect(missingFailure).toBeInstanceOf(VkStorageFormatError);
    expect((missingFailure as Error).message).toMatch(/missing chunk 0/);
    expect((missingFailure as Error).message).not.toContain('Большой профиль');
    expect(missing.status.phase).toBe('failed');

    fake.values.set(firstPartKey, firstPart.replace(/^s07c1:[a-z0-9]+:/, 's07c1:othergen:'));
    const wrongGeneration = setupStorage(fake).storage;
    const generationFailure = await wrongGeneration.preload().catch((error: unknown) => error);
    expect(generationFailure).toBeInstanceOf(VkStorageFormatError);
    expect((generationFailure as Error).message).toMatch(/generation|chunk/i);
  });
});
