import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WarPlatform } from '../../app/WarApp.types';
import type { WebPlatformContract } from '../contracts/web-platform';
import { AndroidFullscreenUnsupportedError, AndroidPlatformError, AndroidStorageError } from './errors';
import { AndroidPlatformAdapter, platform as defaultPlatform } from './index';
import type { AndroidPlatformOptions } from './index';
import type { AndroidHost } from './host';
import { ANDROID_SYNC_STORAGE_KEYS } from './storage';
import { createFakeHost, createLogger, flushMicrotasks } from './test-double';

function setup(initial: Record<string, string> = {}, options: Omit<AndroidPlatformOptions, 'host'> = {}) {
  const fixture = createFakeHost(initial);
  const logger = createLogger();
  const adapter = new AndroidPlatformAdapter({ host: fixture.host, logger, ...options });
  return { ...fixture, logger, adapter };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Android platform adapter bootstrap', () => {
  it('satisfies WarPlatform and WebPlatformContract and declares own-server transport', () => {
    const adapter = new AndroidPlatformAdapter({ host: null });
    const war: WarPlatform = adapter;
    const web: WebPlatformContract = adapter;
    expect(war).toBeInstanceOf(AndroidPlatformAdapter);
    expect(web).toBe(adapter);
    expect(adapter.onlineTransport).toBe('own-server');
    expect(defaultPlatform).toBeInstanceOf(AndroidPlatformAdapter);
    expect(defaultPlatform.onlineTransport).toBe('own-server');
    expect('getOnlineLaunchParams' in adapter).toBe(false);
  });

  it('preloads all 17 keys through Preferences before becoming ready', async () => {
    const { adapter, preferences, logger } = setup({
      'sector07.career.v14': '{"version":4,"credits":7}',
      'sector07.skin': 'named',
      'sector07.shake': 'off',
      'sector07.online.recovery.v1': 'guest-recovery-code',
    });
    expect(adapter.status).toMatchObject({ phase: 'idle', readyCalled: false });
    expect(() => adapter.storage).toThrow(expect.objectContaining({ code: 'storage-not-ready' }));
    expect(() => adapter.storageStatus).toThrow(expect.objectContaining({ code: 'storage-not-ready' }));

    await adapter.init();

    expect(preferences.getCalls).toEqual([...ANDROID_SYNC_STORAGE_KEYS]);
    expect(adapter.storage.getItem('sector07.career.v14')).toBe('{"version":4,"credits":7}');
    expect(adapter.storage.getItem('sector07.skin')).toBe('named');
    expect(adapter.storage.getItem('sector07.shake')).toBe('off');
    expect(adapter.storage.getItem('sector07.online.recovery.v1')).toBe('guest-recovery-code');
    expect(adapter.storage.getItem('sector07.career.v4')).toBeNull();
    expect(adapter.status).toMatchObject({ phase: 'ready', readyCalled: false, lastLifecycleError: null });
    expect(adapter.storageStatus).toMatchObject({
      phase: 'ready',
      preloadedKeys: ANDROID_SYNC_STORAGE_KEYS.length,
      pendingWrites: 0,
      acceptedWrites: 0,
      rejectedWrites: 0,
      durability: 'unconfirmed',
    });
    expect(Object.isFrozen(adapter.storageStatus)).toBe(true);
    expect(logger.info).toHaveBeenCalledTimes(1);
    expect(logger.info).toHaveBeenCalledWith(
      expect.stringContaining(`preloadedKeys=${ANDROID_SYNC_STORAGE_KEYS.length}`),
    );
  });

  it('shares one preload between concurrent and repeated init calls', async () => {
    const { adapter, preferences } = setup();

    const first = adapter.init();
    const second = adapter.init();
    expect(adapter.status.phase).toBe('initializing');
    await Promise.all([first, second]);
    await adapter.init();

    expect(preferences.getCalls).toHaveLength(ANDROID_SYNC_STORAGE_KEYS.length);
    expect(adapter.status.phase).toBe('ready');
  });

  it('rejects a non-native Capacitor/browser preview with a typed error before touching Preferences', async () => {
    const { adapter, preferences, capacitor, logger } = setup();
    capacitor.native = false;
    capacitor.platform = 'web';

    const failure = await adapter.init().catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(AndroidPlatformError);
    expect(failure).toMatchObject({ code: 'runtime-unavailable' });
    expect((failure as Error).message).toMatch(/Capacitor native Android runtime is unavailable/);
    expect(adapter.status.phase).toBe('failed');
    expect(preferences.getCalls).toEqual([]);
    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(defaultPlatform).not.toBe(adapter);
  });

  it('rejects non-Android native platforms with a typed error', async () => {
    const { adapter, preferences, capacitor } = setup();
    capacitor.platform = 'ios';

    const failure = await adapter.init().catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(AndroidPlatformError);
    expect(failure).toMatchObject({ code: 'runtime-unavailable' });
    expect((failure as Error).message).toMatch(/Android runtime/);
    expect(adapter.status.phase).toBe('failed');
    expect(preferences.getCalls).toEqual([]);
  });

  it.each(['Preferences', 'App'])(
    'fails closed when the official Capacitor %s plugin is unavailable',
    async (plugin) => {
      const { adapter, preferences, capacitor } = setup();
      capacitor.availablePlugins.delete(plugin);

      const failure = await adapter.init().catch((error: unknown) => error);
      expect(failure).toBeInstanceOf(AndroidPlatformError);
      expect(failure).toMatchObject({ code: 'plugin-unavailable' });
      expect((failure as Error).message).toContain(plugin);
      expect(adapter.status.phase).toBe('failed');
      expect(preferences.getCalls).toEqual([]);
    },
  );

  it('wraps a throwing native runtime probe as an unavailable runtime', async () => {
    const { adapter, preferences, capacitor } = setup();
    capacitor.probeError = new Error('bridge missing');

    const failure = await adapter.init().catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(AndroidPlatformError);
    expect(failure).toMatchObject({ code: 'runtime-unavailable' });
    expect((failure as Error).message).toContain('bridge missing');
    expect(adapter.status.phase).toBe('failed');
    expect(preferences.getCalls).toEqual([]);
  });

  it('default lazy official host rejects in non-native Node with a typed error', async () => {
    const logger = createLogger();
    const adapter = new AndroidPlatformAdapter({ logger });

    const failure = await adapter.init().catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(AndroidPlatformError);
    expect(failure).toMatchObject({ code: 'runtime-unavailable' });
    expect(adapter.status.phase).toBe('failed');
    expect(logger.error).toHaveBeenCalledTimes(1);
  });

  it('initializes and writes while hostile browser storage getters throw', async () => {
    const names = ['localStorage', 'sessionStorage', 'indexedDB'] as const;
    const descriptors = new Map(
      names.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]),
    );
    for (const name of names) {
      Object.defineProperty(globalThis, name, {
        configurable: true,
        get() {
          throw new Error(`browser storage ${name} must not be touched`);
        },
      });
    }
    try {
      const { adapter, preferences } = setup({ 'sector07.skin': 'base' });
      await adapter.init();
      adapter.storage.setItem('sector07.skin', 'named');
      expect(adapter.storage.getItem('sector07.skin')).toBe('named');
      await flushMicrotasks();
      expect(adapter.storage.getItem('sector07.skin')).toBe('named');
      expect(preferences.setCalls).toEqual([{ key: 'sector07.skin', value: 'named' }]);
    } finally {
      for (const name of names) {
        const descriptor = descriptors.get(name);
        if (descriptor) Object.defineProperty(globalThis, name, descriptor);
        else Reflect.deleteProperty(globalThis, name);
      }
    }
  });

  it('fails clearly when the injected host is null or incomplete', async () => {
    const nullAdapter = new AndroidPlatformAdapter({ host: null, logger: createLogger() });
    const nullFailure = await nullAdapter.init().catch((error: unknown) => error);
    expect(nullFailure).toBeInstanceOf(AndroidPlatformError);
    expect(nullFailure).toMatchObject({ code: 'runtime-unavailable' });
    expect((nullFailure as Error).message).toMatch(/host is unavailable/);

    const incomplete = { capacitor: {}, preferences: {}, app: {} } as unknown as AndroidHost;
    const malformedAdapter = new AndroidPlatformAdapter({
      host: incomplete,
      logger: createLogger(),
    });
    const malformedFailure = await malformedAdapter.init().catch((error: unknown) => error);
    expect(malformedFailure).toBeInstanceOf(AndroidPlatformError);
    expect(malformedFailure).toMatchObject({ code: 'runtime-unavailable' });
  });

  it('rejects typed preload failure, refuses an empty cache, and permits an explicit retry', async () => {
    const { adapter, preferences, logger } = setup({ 'sector07.skin': 'named' });
    preferences.getHook = (key) => {
      if (key === 'sector07.career.v14') throw new Error('plugin call failed');
      return { value: preferences.data.get(key) ?? null };
    };

    const failure = await adapter.init().catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(AndroidStorageError);
    expect(failure).toBeInstanceOf(AndroidPlatformError);
    expect(failure).toMatchObject({ code: 'storage-preload-failed' });
    expect((failure as Error).message).toContain('refusing to start with an empty profile');
    expect(adapter.status.phase).toBe('failed');
    expect(() => adapter.storageStatus).toThrow(expect.objectContaining({ code: 'storage-not-ready' }));
    expect(() => adapter.storage.getItem('sector07.skin')).toThrow(AndroidStorageError);
    expect(preferences.setCalls).toEqual([]);
    expect(logger.error).toHaveBeenCalledTimes(1);

    preferences.getHook = null;
    await adapter.init();
    expect(adapter.status.phase).toBe('ready');
    expect(adapter.storage.getItem('sector07.skin')).toBe('named');
    expect(preferences.getCalls).toHaveLength(ANDROID_SYNC_STORAGE_KEYS.length * 2);
  });

  it('uses a subset of preload keys only when explicitly injected by a test seam', async () => {
    const { adapter, preferences } = setup(
      { 'sector07.skin': 'named', 'sector07.shake': 'off' },
      {
        storageKeys: ['sector07.skin'],
      },
    );

    await adapter.init();

    expect(preferences.getCalls).toEqual(['sector07.skin']);
    expect(adapter.storage.getItem('sector07.skin')).toBe('named');
    expect(() => adapter.storage.setItem('sector07.shake', 'on')).toThrow(
      expect.objectContaining({ code: 'invalid-key' }),
    );
  });
});

describe('Android platform lifecycle and capabilities', () => {
  it('pauses on Capacitor appStateChange isActive=false and dispatches multiple subscribers', async () => {
    const { adapter, app } = setup();
    await adapter.init();
    const first = vi.fn();
    const second = vi.fn();

    const offFirst = adapter.lifecycle.onPause(first);
    adapter.lifecycle.onPause(second);

    expect(app.addCalls).toEqual(['appStateChange', 'appStateChange']);
    app.emitState(true);
    expect(first).not.toHaveBeenCalled();
    expect(second).not.toHaveBeenCalled();
    app.emitState(false);
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(1);

    offFirst();
    offFirst();
    await flushMicrotasks();
    expect(app.removedIds).toEqual([1]);
    app.emitState(false);
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(2);
  });

  it('requires completed init(), removal is idempotent and a late addListener handle is removed', async () => {
    const { adapter, app } = setup();
    expect(() => adapter.lifecycle.onPause(vi.fn())).toThrow(expect.objectContaining({ code: 'not-ready' }));
    await adapter.init();
    app.mode = 'deferred';
    const handler = vi.fn();

    const unsubscribe = adapter.lifecycle.onPause(handler);
    expect(app.deferredAdds).toHaveLength(1);
    unsubscribe();
    unsubscribe();
    const pendingAdd = app.deferredAdds[0];
    if (!pendingAdd) throw new Error('missing deferred addListener');
    pendingAdd.resolve();
    await flushMicrotasks();

    expect(app.removedIds).toEqual([1]);
    expect(app.listeners.size).toBe(0);
    app.emitState(false);
    expect(handler).not.toHaveBeenCalled();
  });

  it('exposes an App addListener rejection via status/logger instead of throwing asynchronously', async () => {
    const { adapter, app, logger } = setup();
    await adapter.init();
    app.mode = 'reject';
    app.addError = new Error('listener registration refused');
    const handler = vi.fn();

    const unsubscribe = adapter.lifecycle.onPause(handler);
    await flushMicrotasks();

    expect(adapter.status.lastLifecycleError).toContain('listener registration refused');
    expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('pause subscription failed'));
    expect(() => unsubscribe()).not.toThrow();
    expect(app.removedIds).toEqual([]);
  });

  it('also pauses on document visibilitychange when hidden and on window pagehide', async () => {
    const { adapter } = setup();
    await adapter.init();
    const documentListeners = new Map<string, Set<() => void>>();
    const windowListeners = new Map<string, Set<() => void>>();
    const documentStub = {
      hidden: false,
      addEventListener(type: string, listener: () => void) {
        const set = documentListeners.get(type) ?? new Set<() => void>();
        set.add(listener);
        documentListeners.set(type, set);
      },
      removeEventListener(type: string, listener: () => void) {
        documentListeners.get(type)?.delete(listener);
      },
    };
    const windowStub = {
      addEventListener(type: string, listener: () => void) {
        const set = windowListeners.get(type) ?? new Set<() => void>();
        set.add(listener);
        windowListeners.set(type, set);
      },
      removeEventListener(type: string, listener: () => void) {
        windowListeners.get(type)?.delete(listener);
      },
    };
    vi.stubGlobal('document', documentStub);
    vi.stubGlobal('window', windowStub);
    const handler = vi.fn();

    const unsubscribe = adapter.lifecycle.onPause(handler);
    const fire = (map: Map<string, Set<() => void>>, type: string) => {
      for (const listener of [...(map.get(type) ?? [])]) listener();
    };

    documentStub.hidden = false;
    fire(documentListeners, 'visibilitychange');
    expect(handler).not.toHaveBeenCalled();
    documentStub.hidden = true;
    fire(documentListeners, 'visibilitychange');
    expect(handler).toHaveBeenCalledTimes(1);
    fire(windowListeners, 'pagehide');
    expect(handler).toHaveBeenCalledTimes(2);
    expect(documentListeners.get('visibilitychange')?.size).toBe(1);
    expect(windowListeners.get('pagehide')?.size).toBe(1);

    unsubscribe();
    expect(documentListeners.get('visibilitychange')?.size).toBe(0);
    expect(windowListeners.get('pagehide')?.size).toBe(0);
    fire(windowListeners, 'pagehide');
    fire(documentListeners, 'visibilitychange');
    expect(handler).toHaveBeenCalledTimes(2);
  });

  it('dispose removes every active native/visibility listener, is idempotent and blocks further use', async () => {
    const { adapter, app, preferences } = setup();
    await adapter.init();
    const documentListeners = new Set<() => void>();
    vi.stubGlobal('document', {
      hidden: true,
      addEventListener: (_type: string, listener: () => void) => documentListeners.add(listener),
      removeEventListener: (_type: string, listener: () => void) => documentListeners.delete(listener),
    });
    const first = vi.fn();
    const second = vi.fn();
    adapter.lifecycle.onPause(first);
    adapter.lifecycle.onPause(second);
    expect(app.listeners.size).toBe(2);
    expect(documentListeners.size).toBe(2);

    adapter.dispose();
    adapter.dispose();
    await flushMicrotasks();

    expect(app.removedIds).toEqual([1, 2]);
    expect(app.listeners.size).toBe(0);
    expect(documentListeners.size).toBe(0);
    app.emitState(false);
    expect(first).not.toHaveBeenCalled();
    expect(second).not.toHaveBeenCalled();
    expect(adapter.status.phase).toBe('disposed');
    expect(() => adapter.storage).toThrow(expect.objectContaining({ code: 'disposed' }));
    expect(() => adapter.storageStatus).toThrow(expect.objectContaining({ code: 'disposed' }));
    expect(() => adapter.lifecycle.onPause(vi.fn())).toThrow(expect.objectContaining({ code: 'disposed' }));
    await expect(adapter.init()).rejects.toMatchObject({ code: 'disposed' });

    adapter.ready();
    expect(adapter.status.readyCalled).toBe(false);
    expect(preferences.setCalls).toEqual([]);
  });

  it('dispose during initialization rejects init and never becomes ready or writes storage', async () => {
    const fixture = createFakeHost();
    const pendingReads: Array<() => void> = [];
    fixture.preferences.getHook = (key) =>
      new Promise<{ value: string | null }>((resolve) => {
        pendingReads.push(() => resolve({ value: fixture.preferences.data.get(key) ?? null }));
      });
    const adapter = new AndroidPlatformAdapter({ host: fixture.host, logger: createLogger() });

    const initialization = adapter.init();
    await flushMicrotasks();
    expect(pendingReads.length).toBeGreaterThan(0);
    adapter.dispose();
    for (const release of pendingReads) release();

    const failure = await initialization.catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(AndroidPlatformError);
    expect(failure).toMatchObject({ code: 'disposed' });
    expect(adapter.status.phase).toBe('disposed');
    expect(fixture.preferences.setCalls).toEqual([]);
    expect(fixture.app.addCalls).toEqual([]);
  });

  it('reports fullscreen as unsupported and ready() as a local no-op', async () => {
    const { adapter, app, preferences } = setup();
    await adapter.init();
    expect(adapter.capabilities.fullscreen).toBe(false);
    await expect(adapter.fullscreen.toggle()).rejects.toBeInstanceOf(AndroidFullscreenUnsupportedError);
    await expect(adapter.fullscreen.toggle()).rejects.toMatchObject({
      name: 'AndroidFullscreenUnsupportedError',
      code: 'fullscreen-unsupported',
    });
    expect(() => adapter.fullscreen.onChange(vi.fn())).not.toThrow();
    adapter.ready();
    adapter.ready();
    expect(adapter.status.readyCalled).toBe(true);
    expect(app.addCalls).toEqual([]);
    expect(preferences.setCalls).toEqual([]);
    expect(Object.isFrozen(adapter.status)).toBe(true);
  });
});

describe('Android adapter source isolation', () => {
  const stripComments = (source: string): string =>
    source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

  it('never uses browser storage APIs in adapter, host, storage or error modules', () => {
    const directory = fileURLToPath(new URL('.', import.meta.url));
    for (const file of ['index.ts', 'host.ts', 'storage.ts', 'errors.ts']) {
      const source = stripComments(readFileSync(resolve(directory, file), 'utf8'));
      expect(source, file).not.toMatch(/\blocalStorage\b|\bsessionStorage\b|\bindexedDB\b/);
    }
  });

  it('default host loader imports only official Capacitor modules, lazily', () => {
    const directory = fileURLToPath(new URL('.', import.meta.url));
    const hostSource = stripComments(readFileSync(resolve(directory, 'host.ts'), 'utf8'));
    expect(hostSource).toMatch(/import\('@capacitor\/core'\)/);
    expect(hostSource).toMatch(/import\('@capacitor\/preferences'\)/);
    expect(hostSource).toMatch(/import\('@capacitor\/app'\)/);
    expect(hostSource).not.toMatch(
      /^\s*import\s+(?!type\b)[^;]*from\s+['"]@capacitor\/(?:core|preferences|app)['"]/m,
    );
    const indexSource = stripComments(readFileSync(resolve(directory, 'index.ts'), 'utf8'));
    expect(indexSource).not.toMatch(
      /from\s+['"]@capacitor\/(?:core|preferences|app)['"]|import\('@capacitor\/(?:core|preferences|app)'\)/,
    );
  });
});
