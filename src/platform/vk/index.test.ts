import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WarPlatform } from '../../app/WarApp.types';
import type { WebPlatformContract } from '../contracts/web-platform';
import {
  VkBridgeInitError,
  VkFullscreenUnsupportedError,
  VkPlatformError,
  VkRuntimeUnavailableError,
  VkStorageFormatError,
  VkStoragePreloadError,
} from './errors';
import { VkPlatformAdapter, platform as defaultPlatform } from './index';
import type { VkPlatformOptions } from './index';
import { VK_SYNC_STORAGE_KEYS, vkStorageKey } from './storage';
import type { VkLogger } from './storage';
import { FakeVkBridge, deferred } from './test-double';
import { describeVkError } from './transport';

function createLogger(): VkLogger {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
}

function setup(fake: FakeVkBridge = new FakeVkBridge(), options: Partial<VkPlatformOptions> = {}) {
  const logger = createLogger();
  const adapter = new VkPlatformAdapter({
    bridge: fake.asBridge(),
    logger,
    timeoutMs: 1000,
    ...options,
  });
  return { fake, logger, adapter };
}

function deferredNever(): Promise<void> {
  return new Promise<void>(() => undefined);
}

function methods(fake: FakeVkBridge): string[] {
  return fake.calls.map((call) => call.method);
}

function singleEnvelope(value: string): string {
  const bytes = Buffer.from(value, 'utf8');
  let hash = 0x811c9dc5;
  for (const byte of bytes) {
    hash ^= byte;
    hash = Math.imul(hash, 0x01000193);
  }
  return `s07s1:${bytes.length}:${(hash >>> 0).toString(16).padStart(8, '0')}:${bytes.toString('base64url')}`;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('VK platform adapter bootstrap', () => {
  it('satisfies the WarPlatform and WebPlatformContract surfaces', () => {
    const adapter = new VkPlatformAdapter({ bridge: null });
    const war: WarPlatform = adapter;
    const web: WebPlatformContract = adapter;
    expect(war).toBeInstanceOf(VkPlatformAdapter);
    expect(web).toBe(adapter);
  });

  it('sends VKWebAppInit first, awaits its acknowledgement, then preloads storage', async () => {
    const fake = new FakeVkBridge();
    const gate = deferred<void>();
    fake.initGate = gate.promise;
    fake.values.set(vkStorageKey('sector07.skin'), singleEnvelope('named'));
    const { adapter, logger } = setup(fake);

    const initialization = adapter.init();
    expect(fake.calls).toEqual([{ method: 'VKWebAppInit', props: {} }]);
    expect(fake.getCalls).toHaveLength(0);
    expect(adapter.status).toMatchObject({ phase: 'initializing' });
    expect(() => adapter.storage).toThrow(/unavailable before init/);
    expect(() => adapter.storageStatus).toThrow(/unavailable before init/);

    gate.resolve();
    await initialization;

    expect(methods(fake)).toEqual(['VKWebAppInit', 'VKWebAppStorageGet']);
    expect(fake.events).toEqual([
      'VKWebAppInit:start',
      'VKWebAppInit:ack',
      'VKWebAppStorageGet:start',
      'VKWebAppStorageGet:ack',
    ]);
    expect(fake.getCalls).toEqual([VK_SYNC_STORAGE_KEYS.map(vkStorageKey)]);
    expect(adapter.storage.getItem('sector07.skin')).toBe('named');
    expect(adapter.storage.getItem('sector07.shake')).toBeNull();
    expect(adapter.status).toMatchObject({ phase: 'ready', readyCalled: false });
    expect(adapter.storageStatus).toMatchObject({
      phase: 'ready',
      preloadedKeys: VK_SYNC_STORAGE_KEYS.length,
      preloadedChunks: 0,
      preloadError: null,
      pendingWrites: 0,
      acceptedWrites: 0,
      rejectedWrites: 0,
      lastWriteState: 'idle',
      durability: 'unconfirmed',
    });
    expect(Object.isFrozen(adapter.storageStatus)).toBe(true);
    expect(logger.info).toHaveBeenCalledTimes(1);
    expect(logger.info).toHaveBeenCalledWith(
      expect.stringContaining(`preloadedKeys=${VK_SYNC_STORAGE_KEYS.length} preloadedChunks=0`),
    );
  });

  it('shares one initialization between concurrent and repeated calls', async () => {
    const fake = new FakeVkBridge();
    const gate = deferred<void>();
    fake.initGate = gate.promise;
    const { adapter } = setup(fake);

    const first = adapter.init();
    const second = adapter.init();
    gate.resolve();
    await Promise.all([first, second]);
    await adapter.init();

    expect(methods(fake)).toEqual(['VKWebAppInit', 'VKWebAppStorageGet']);
    expect(adapter.status.phase).toBe('ready');
  });

  it('reports VKWebAppInit rejection as a typed error without touching storage', async () => {
    const fake = new FakeVkBridge();
    fake.initError = {
      error_type: 'client_error',
      error_data: {
        error_code: 6,
        error_reason: 'Unsupported platform',
        error_description: 'access_token=must-not-be-logged',
      },
      request_id: '42_abc',
    };
    const { adapter, logger } = setup(fake);

    const failure = await adapter.init().catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(VkBridgeInitError);
    expect(failure).toBeInstanceOf(VkPlatformError);
    expect((failure as Error).message).toMatch(/VKWebAppInit failed: client_error/);
    expect((failure as Error).message).toContain('Unsupported platform');
    expect((failure as Error).message).toMatch(/registered VK Games/);
    expect((failure as Error).message).not.toContain('must-not-be-logged');
    expect(adapter.status.phase).toBe('failed');
    expect(fake.getCalls).toHaveLength(0);
    expect(fake.setCalls).toHaveLength(0);
    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(String((logger.error as ReturnType<typeof vi.fn>).mock.calls[0]?.[0])).not.toContain(
      'must-not-be-logged',
    );
  });

  it('rejects a false VKWebAppInit result instead of pretending initialization succeeded', async () => {
    const fake = new FakeVkBridge();
    fake.initResponse = { result: false };
    const { adapter } = setup(fake);

    await expect(adapter.init()).rejects.toBeInstanceOf(VkBridgeInitError);
    await expect(adapter.init()).rejects.toThrow(/did not confirm initialization|result/);
    expect(adapter.status.phase).toBe('failed');
    expect(fake.getCalls).toHaveLength(0);
  });

  it('times out a silent VKWebAppInit acknowledgement with a typed error', async () => {
    const fake = new FakeVkBridge();
    fake.initGate = deferredNever();
    const { adapter } = setup(fake, { timeoutMs: 20 });

    const failure = await adapter.init().catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(VkBridgeInitError);
    expect((failure as Error).message).toMatch(/VKWebAppInit timed out after 20 ms/);
    expect(adapter.status.phase).toBe('failed');
    expect(fake.getCalls).toHaveLength(0);
  });

  it('allows a retry after storage failure without sending VKWebAppInit twice', async () => {
    const fake = new FakeVkBridge();
    fake.getError = new Error('network offline');
    const { adapter, logger } = setup(fake);

    const failure = await adapter.init().catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(VkStoragePreloadError);
    expect((failure as Error).message).toMatch(/refusing to start with an empty profile/);
    expect((failure as Error).message).toContain('network offline');
    expect(adapter.status.phase).toBe('failed');
    expect(() => adapter.storage).toThrow(/unavailable before init/);
    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(fake.setCalls).toHaveLength(0);

    fake.getError = null;
    fake.values.set(vkStorageKey('sector07.shake'), singleEnvelope('off'));
    await adapter.init();
    expect(methods(fake).filter((method) => method === 'VKWebAppInit')).toHaveLength(1);
    expect(fake.getCalls).toHaveLength(2);
    expect(adapter.status.phase).toBe('ready');
    expect(adapter.storage.getItem('sector07.shake')).toBe('off');
  });

  it('propagates typed envelope corruption from storage preload', async () => {
    const fake = new FakeVkBridge();
    fake.values.set(vkStorageKey('sector07.skin'), 'raw-untagged-value');
    const { adapter, logger } = setup(fake);

    const failure = await adapter.init().catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(VkStorageFormatError);
    expect(failure).toBeInstanceOf(VkPlatformError);
    expect((failure as Error).message).toMatch(/refusing to start with an empty profile/);
    expect((failure as Error).message).not.toContain('raw-untagged-value');
    expect(adapter.status.phase).toBe('failed');
    expect(logger.error).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['null bridge', { bridge: null }, /VK Bridge runtime is unavailable/],
    [
      'missing send',
      { bridge: { isEmbedded: () => true } as never },
      /VK Bridge API is incomplete|runtime is unavailable/,
    ],
  ])('fails clearly for %s', async (_name, options, pattern) => {
    const logger = createLogger();
    const adapter = new VkPlatformAdapter({ logger, ...options });
    const failure = await adapter.init().catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(VkPlatformError);
    expect((failure as Error).message).toMatch(pattern);
    expect(adapter.status.phase).toBe('failed');
    expect(logger.error).toHaveBeenCalledTimes(1);
  });

  it('refuses to send any VK API call outside an embedded VK runtime', async () => {
    const fake = new FakeVkBridge();
    fake.embedded = false;
    const { adapter, logger } = setup(fake);

    const failure = await adapter.init().catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(VkRuntimeUnavailableError);
    expect((failure as Error).message).toMatch(/not running inside VK/);
    expect(fake.calls).toHaveLength(0);
    expect(fake.getCalls).toHaveLength(0);
    expect(adapter.status.phase).toBe('failed');
    expect(logger.error).toHaveBeenCalledTimes(1);
  });

  it('keeps the production default export inert until init and fails clearly without VK', async () => {
    expect(typeof defaultPlatform.init).toBe('function');
    expect(defaultPlatform.language).toBeNull();
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const failure = await defaultPlatform.init().catch((error: unknown) => error);
      expect(failure).toBeInstanceOf(VkRuntimeUnavailableError);
      expect((failure as Error).message).toMatch(/not running inside VK/);
      expect(defaultPlatform.status.phase).toBe('failed');
      expect(() => defaultPlatform.storage).toThrow(/unavailable before init/);
      expect(errorSpy).toHaveBeenCalled();
    } finally {
      errorSpy.mockRestore();
    }
  });

  it('reads only vk_language and vk_platform from launch params and never logs the sign', async () => {
    vi.stubGlobal('location', {
      search: '?vk_platform=desktop_web&vk_language=ru&sign=private-sign&vk_user_id=987654321',
    });
    const { adapter, logger } = setup();
    expect(adapter.language).toBeNull();
    expect(adapter.vkPlatform).toBeNull();

    await adapter.init();
    expect(adapter.language).toBe('ru');
    expect(adapter.vkPlatform).toBe('desktop_web');
    expect(adapter.status).toMatchObject({ language: 'ru', vkPlatform: 'desktop_web' });
    const logged = JSON.stringify((logger.info as ReturnType<typeof vi.fn>).mock.calls);
    expect(logged).not.toContain('private-sign');
    expect(logged).not.toContain('987654321');
  });

  it('leaves launch metadata empty when VK did not provide it', async () => {
    const { adapter } = setup();
    await adapter.init();
    expect(adapter.language).toBeNull();
    expect(adapter.vkPlatform).toBeNull();
  });

  it('exposes normalized locale from vk_language with safe ru defaults and no extra VK call', async () => {
    vi.stubGlobal('location', {
      search: '?vk_platform=desktop_web&vk_language=en&sign=private-sign',
    });
    const english = new FakeVkBridge();
    const enSetup = setup(english);
    expect(enSetup.adapter.locale).toBe('ru');
    await enSetup.adapter.init();
    expect(enSetup.adapter.locale).toBe('en');
    expect(enSetup.adapter.language).toBe('en');
    expect(methods(english)).toEqual(['VKWebAppInit', 'VKWebAppStorageGet']);
    expect(methods(english)).not.toContain('VKWebAppGetLaunchParams');
    expect(english.getCalls).toHaveLength(1);

    vi.stubGlobal('location', { search: '?vk_language=uk&sign=private-sign' });
    const ukrainian = new FakeVkBridge();
    const ukAdapter = setup(ukrainian).adapter;
    await ukAdapter.init();
    expect(ukAdapter.language).toBe('uk');
    expect(ukAdapter.locale).toBe('ru');

    vi.stubGlobal('location', { search: '' });
    const missing = new FakeVkBridge();
    const missingAdapter = setup(missing).adapter;
    expect(missingAdapter.locale).toBe('ru');
    await missingAdapter.init();
    expect(missingAdapter.language).toBeNull();
    expect(missingAdapter.locale).toBe('ru');
    expect(methods(missing)).toEqual(['VKWebAppInit', 'VKWebAppStorageGet']);
    expect(methods(missing)).not.toContain('VKWebAppGetLaunchParams');
  });
});

describe('VK ready, pause and fullscreen', () => {
  it('implements ready() as an idempotent local no-op that sends no VK API call', async () => {
    const fake = new FakeVkBridge();
    const { adapter } = setup(fake);

    expect(() => {
      adapter.ready();
      adapter.ready();
    }).not.toThrow();
    expect(fake.calls).toHaveLength(0);
    expect(adapter.readyCalled).toBe(true);

    await adapter.init();
    const callsAfterInit = fake.calls.length;
    adapter.ready();
    adapter.ready();
    expect(fake.calls).toHaveLength(callsAfterInit);
    expect(methods(fake).filter((method) => method === 'game_ready')).toEqual([]);
    expect(adapter.status.readyCalled).toBe(true);
  });

  it('subscribes onPause to VKWebAppViewHide after init and unsubscribes idempotently', async () => {
    const fake = new FakeVkBridge();
    const handler = vi.fn();
    const { adapter } = setup(fake);

    expect(() => adapter.lifecycle.onPause(handler)).toThrow(/requires completed init/);
    expect(fake.listenerCount()).toBe(0);
    await adapter.init();

    const unsubscribe = adapter.lifecycle.onPause(handler);
    expect(fake.listenerCount()).toBe(1);
    fake.emit('VKWebAppViewHide');
    expect(handler).toHaveBeenCalledTimes(1);
    fake.emit('VKWebAppViewRestore');
    fake.emit('VKWebAppUpdateConfig', { app_id: '1' });
    expect(handler).toHaveBeenCalledTimes(1);

    unsubscribe();
    unsubscribe();
    expect(fake.listenerCount()).toBe(0);
    fake.emit('VKWebAppViewHide');
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it('wraps a bridge.subscribe failure in a typed platform error', async () => {
    const fake = new FakeVkBridge();
    fake.subscribeError = new Error('listener rejected');
    const { adapter } = setup(fake);
    await adapter.init();

    expect(() => adapter.lifecycle.onPause(vi.fn())).toThrow(VkPlatformError);
    expect(() => adapter.lifecycle.onPause(vi.fn())).toThrow(/pause subscription failed: listener rejected/);
  });

  it('pauses on document visibilitychange while hidden and on pagehide, then removes listeners', async () => {
    class FakeTarget {
      hidden = false;
      readonly listeners = new Map<string, Set<() => void>>();
      addEventListener(type: string, listener: () => void): void {
        const bucket = this.listeners.get(type) ?? new Set<() => void>();
        bucket.add(listener);
        this.listeners.set(type, bucket);
      }
      removeEventListener(type: string, listener: () => void): void {
        this.listeners.get(type)?.delete(listener);
      }
      dispatch(type: string): void {
        for (const listener of [...(this.listeners.get(type) ?? [])]) listener();
      }
      count(type: string): number {
        return this.listeners.get(type)?.size ?? 0;
      }
    }
    const fakeDocument = new FakeTarget();
    const fakeWindow = new FakeTarget();
    vi.stubGlobal('document', fakeDocument);
    vi.stubGlobal('window', fakeWindow);
    const { adapter, fake } = setup();
    const handler = vi.fn();
    await adapter.init();

    const unsubscribe = adapter.lifecycle.onPause(handler);
    expect(fakeDocument.count('visibilitychange')).toBe(1);
    expect(fakeWindow.count('pagehide')).toBe(1);
    expect(fake.listenerCount()).toBe(1);

    fakeDocument.dispatch('visibilitychange');
    expect(handler).not.toHaveBeenCalled();
    fakeDocument.hidden = true;
    fakeDocument.dispatch('visibilitychange');
    fakeDocument.dispatch('visibilitychange');
    expect(handler).toHaveBeenCalledTimes(2);
    fakeWindow.dispatch('pagehide');
    expect(handler).toHaveBeenCalledTimes(3);
    fake.emit('VKWebAppViewHide');
    expect(handler).toHaveBeenCalledTimes(4);

    unsubscribe();
    expect(fakeDocument.count('visibilitychange')).toBe(0);
    expect(fakeWindow.count('pagehide')).toBe(0);
    expect(fake.listenerCount()).toBe(0);
    fakeDocument.dispatch('visibilitychange');
    fakeWindow.dispatch('pagehide');
    fake.emit('VKWebAppViewHide');
    expect(handler).toHaveBeenCalledTimes(4);
  });

  it('reports fullscreen unavailable instead of faking success', async () => {
    const { adapter, fake } = setup();
    const onChange = vi.fn();
    expect(adapter.capabilities.fullscreen).toBe(false);
    adapter.fullscreen.onChange(onChange);
    const failure = await adapter.fullscreen.toggle().catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(VkFullscreenUnsupportedError);
    expect((failure as Error).message).toMatch(/no documented fullscreen API/i);
    expect(onChange).not.toHaveBeenCalled();
    expect(fake.calls).toHaveLength(0);
  });

  it('never references browser persistence APIs in the production adapter sources', () => {
    const sources = ['errors.ts', 'transport.ts', 'storage.ts', 'index.ts']
      .map((file) => readFileSync(new URL(`./${file}`, import.meta.url), 'utf8'))
      .join('\n');
    expect(sources).not.toMatch(/\b(?:localStorage|sessionStorage|indexedDB|document\s*\.\s*cookie)\b/i);
    expect(sources).not.toMatch(/\bcookie\b/i);
  });

  it('describes only safe fields from VK error objects', () => {
    expect(describeVkError(new Error('network down'))).toBe('network down');
    expect(describeVkError('plain failure')).toBe('plain failure');
    expect(describeVkError(42)).toBe('42');
    expect(describeVkError({ secret: 'access_token=abc' })).toBe('unknown error');
    const described = describeVkError({
      error_type: 'api_error',
      error_data: {
        error_code: 9,
        error_msg: 'Flood control: too many requests in one hour',
        request_params: ['access_token', 'secret-value'],
      },
      access_token: 'secret-value',
    });
    expect(described).toBe('api_error (9): Flood control: too many requests in one hour');
    expect(described).not.toContain('secret-value');
  });
});
