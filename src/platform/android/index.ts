/**
 * Capacitor Android platform adapter for the isolated dist/android artifact.
 *
 * The official `@capacitor/core`, `@capacitor/preferences` and `@capacitor/app`
 * packages are imported lazily by `loadOfficialAndroidHost()`; tests inject a
 * structural fake host. Non-Android builds never import this module and the
 * build script/test suite asserts that no Capacitor code reaches dist/web,
 * dist/vk or dist/playgama.
 *
 * Boot contract used by WarApp:
 * - `init()` awaits the official runtime modules, verifies that Capacitor is
 *   running natively on Android with both Preferences and App available, then
 *   preloads all 17 app keys into memory. Standalone browser preview is
 *   rejected instead of silently falling back to Preferences' localStorage web
 *   implementation. Failures are typed `AndroidPlatformError`s so WarApp shows
 *   its loading failure panel rather than starting with an empty profile.
 * - Storage is a synchronous cache over `@capacitor/preferences`. Writes are
 *   queued asynchronously and expose pending/accepted/rejected state; durability
 *   stays honestly `'unconfirmed'` (Preferences uses SharedPreferences.apply()).
 * - Pause uses Capacitor App `appStateChange` (`isActive === false`) plus
 *   document visibility/pagehide safety. `onPause` returns an idempotent
 *   unsubscribe and `dispose()` removes every active listener.
 * - `ready()` is an idempotent local no-op. `fullscreen` is reported as
 *   unavailable (Capacitor WebView does not expose a game fullscreen toggle).
 *
 * Yandex Mobile Ads (РСЯ), MyTracker and billing are native Android concerns
 * and are NOT wired into this JS adapter yet. The native Gradle project only
 * declares dependencies and manifest permissions; no JS module pretends ads,
 * analytics or purchases succeed.
 */

import type {
  WebPlatformCapabilities,
  WebPlatformContract,
  WebPlatformFullscreen,
  WebPlatformLifecycle,
} from '../contracts/web-platform';
import {
  AndroidFullscreenUnsupportedError,
  AndroidPlatformError,
  AndroidStorageError,
  describeAndroidError,
  isRecord,
} from './errors';
import { loadOfficialAndroidHost } from './host';
import type { AndroidAppState, AndroidHost, AndroidPauseHandle } from './host';
import { ANDROID_SYNC_STORAGE_KEYS, AndroidSyncStorage } from './storage';
import type { AndroidLogger, AndroidStorageStatus } from './storage';

export type AndroidAdapterPhase = 'idle' | 'initializing' | 'ready' | 'failed' | 'disposed';

export interface AndroidAdapterStatus {
  readonly phase: AndroidAdapterPhase;
  /** Whether WarApp already called the local no-op `ready()`. */
  readonly readyCalled: boolean;
  /** Last asynchronous pause subscribe/unsubscribe failure, if any. */
  readonly lastLifecycleError: string | null;
}

export interface AndroidPlatformOptions {
  /** Test seam. Omit in production to lazily load the official Capacitor packages. */
  readonly host?: AndroidHost | null;
  readonly logger?: AndroidLogger;
  /** Test seam for a subset of preloaded keys; defaults to every Android app key. */
  readonly storageKeys?: readonly string[];
}

function isHostShape(host: unknown): host is AndroidHost {
  if (!isRecord(host)) return false;
  const { capacitor, preferences, app } = host;
  if (!isRecord(capacitor) || !isRecord(preferences) || !isRecord(app)) return false;
  return (
    typeof capacitor.getPlatform === 'function' &&
    typeof capacitor.isNativePlatform === 'function' &&
    typeof capacitor.isPluginAvailable === 'function' &&
    typeof preferences.get === 'function' &&
    typeof preferences.set === 'function' &&
    typeof preferences.remove === 'function' &&
    typeof app.addListener === 'function'
  );
}

export class AndroidPlatformAdapter implements WebPlatformContract {
  /** Android plays through the own server with guest registration/recovery. */
  readonly onlineTransport = 'own-server' as const;
  private readonly injectedHost: AndroidHost | null | undefined;
  private readonly logger: AndroidLogger;
  private readonly storageKeys: readonly string[];
  private readonly pauseCleanups = new Set<() => void>();
  private phaseValue: AndroidAdapterPhase = 'idle';
  private initialization: Promise<void> | null = null;
  private hostRef: AndroidHost | null = null;
  private storageRef: AndroidSyncStorage | null = null;
  private readyCalledValue = false;
  private lastLifecycleErrorValue: string | null = null;
  private disposedValue = false;

  constructor(options: AndroidPlatformOptions = {}) {
    this.injectedHost = options.host;
    this.logger = options.logger ?? console;
    this.storageKeys = Object.freeze([...(options.storageKeys ?? ANDROID_SYNC_STORAGE_KEYS)]);
  }

  get status(): AndroidAdapterStatus {
    return Object.freeze({
      phase: this.phaseValue,
      readyCalled: this.readyCalledValue,
      lastLifecycleError: this.lastLifecycleErrorValue,
    });
  }

  /**
   * Resolves only after Capacitor is verified as native Android, both official
   * plugins are available, and every key is preloaded. Concurrent callers share
   * one attempt; a rejected attempt leaves the adapter failed until an explicit
   * retry. After `dispose()` init rejects with code `disposed`.
   */
  init(): Promise<void> {
    if (this.disposedValue) {
      return Promise.reject(new AndroidPlatformError('disposed', 'Android platform adapter is disposed'));
    }
    if (this.phaseValue === 'ready') return Promise.resolve();
    if (this.initialization) return this.initialization;
    this.phaseValue = 'initializing';
    const attempt = this.bootstrap().then(
      () => {
        if (this.disposedValue) {
          throw new AndroidPlatformError(
            'disposed',
            'Android platform initialization was aborted by dispose()',
          );
        }
        this.phaseValue = 'ready';
      },
      (error: unknown) => {
        this.initialization = null;
        if (this.disposedValue) {
          this.phaseValue = 'disposed';
          throw error instanceof AndroidPlatformError && error.code === 'disposed'
            ? error
            : new AndroidPlatformError(
                'disposed',
                'Android platform initialization was aborted by dispose()',
                { cause: error },
              );
        }
        this.phaseValue = 'failed';
        const wrapped =
          error instanceof AndroidPlatformError
            ? error
            : new AndroidPlatformError(
                'init-failed',
                `Android platform initialization failed: ${describeAndroidError(error)}`,
                { cause: error },
              );
        this.logger.error(`[android] ${wrapped.message}`);
        throw wrapped;
      },
    );
    this.initialization = attempt;
    return attempt;
  }

  private async bootstrap(): Promise<void> {
    const host = await this.resolveHost();
    if (this.disposedValue) {
      throw new AndroidPlatformError('disposed', 'Android platform initialization was aborted by dispose()');
    }
    if (!isHostShape(host)) {
      throw new AndroidPlatformError(
        'runtime-unavailable',
        'Capacitor Android host is unavailable: the official Capacitor API surface is incomplete',
      );
    }
    this.assertNativeRuntime(host);

    const storage = new AndroidSyncStorage(host.preferences, this.storageKeys, this.logger);
    await storage.preload();
    if (this.disposedValue) {
      throw new AndroidPlatformError('disposed', 'Android platform initialization was aborted by dispose()');
    }
    this.hostRef = host;
    this.storageRef = storage;
    this.readyCalledValue = false;
    this.lastLifecycleErrorValue = null;
    this.logger.info(
      `[android] Capacitor initialized: platform=android preloadedKeys=${storage.status.preloadedKeys} durability=${storage.status.durability}`,
    );
  }

  private resolveHost(): Promise<AndroidHost> {
    if (this.injectedHost === null) {
      return Promise.reject(
        new AndroidPlatformError(
          'runtime-unavailable',
          'Capacitor Android host is unavailable: refusing to start without native Capacitor',
        ),
      );
    }
    if (this.injectedHost !== undefined) return Promise.resolve(this.injectedHost);
    return loadOfficialAndroidHost();
  }

  private assertNativeRuntime(host: AndroidHost): void {
    let native: boolean;
    let platformName: string;
    try {
      native = host.capacitor.isNativePlatform();
      platformName = host.capacitor.getPlatform();
    } catch (error: unknown) {
      throw new AndroidPlatformError(
        'runtime-unavailable',
        `Capacitor native Android runtime is unavailable: ${describeAndroidError(error)}`,
        { cause: error },
      );
    }
    if (!native) {
      throw new AndroidPlatformError(
        'runtime-unavailable',
        'Capacitor native Android runtime is unavailable: refusing browser storage fallback. Open dist/android inside the Android app (npm run android:sync), not in a standalone browser preview.',
      );
    }
    if (platformName !== 'android') {
      throw new AndroidPlatformError(
        'runtime-unavailable',
        `Capacitor Android runtime is required, but the current native platform is "${platformName}"`,
      );
    }
    for (const plugin of ['Preferences', 'App'] as const) {
      let available: boolean;
      try {
        available = host.capacitor.isPluginAvailable(plugin);
      } catch (error: unknown) {
        throw new AndroidPlatformError(
          'runtime-unavailable',
          `Capacitor native Android runtime probe failed for ${plugin}: ${describeAndroidError(error)}`,
          { cause: error },
        );
      }
      if (!available) {
        throw new AndroidPlatformError(
          'plugin-unavailable',
          `Capacitor plugin ${plugin} is unavailable on Android. Run npm run android:sync and rebuild the Android app.`,
        );
      }
    }
  }

  /** Synchronous cache over Capacitor Preferences. Throws a typed error until ready. */
  get storage(): AndroidSyncStorage {
    if (this.disposedValue) {
      throw new AndroidPlatformError('disposed', 'Android platform adapter is disposed');
    }
    if (!this.storageRef) {
      throw new AndroidStorageError(
        'storage-not-ready',
        'Android storage is unavailable before init() completes',
      );
    }
    return this.storageRef;
  }

  /** Full status of the synchronous storage facade, including background writes. */
  get storageStatus(): AndroidStorageStatus {
    if (this.disposedValue) {
      throw new AndroidPlatformError('disposed', 'Android platform adapter is disposed');
    }
    if (!this.storageRef) {
      throw new AndroidStorageError(
        'storage-not-ready',
        'Android storage is unavailable before init() completes',
      );
    }
    return this.storageRef.status;
  }

  /**
   * Reports the first playable frame. Capacitor's WebView needs no host
   * "game ready" call, so this is an idempotent local no-op and never invents
   * an SDK event. After dispose it does nothing.
   */
  ready(): void {
    if (this.disposedValue) return;
    this.readyCalledValue = true;
  }

  readonly lifecycle: WebPlatformLifecycle = {
    onPause: (handler: () => void): (() => void) => {
      if (this.disposedValue) {
        throw new AndroidPlatformError('disposed', 'Android platform adapter is disposed');
      }
      if (this.phaseValue !== 'ready' || !this.hostRef) {
        throw new AndroidPlatformError('not-ready', 'Android lifecycle.onPause() requires completed init()');
      }
      const host = this.hostRef;
      let active = true;
      let nativeHandle: AndroidPauseHandle | null = null;
      const reportLifecycleError = (context: string, error: unknown): void => {
        const described = describeAndroidError(error);
        if (!this.disposedValue) this.lastLifecycleErrorValue = described;
        this.logger.error(`[android] ${context}: ${described}`);
      };
      const removeNative = (handle: AndroidPauseHandle): void => {
        try {
          void Promise.resolve(handle.remove()).catch((error: unknown) => {
            reportLifecycleError('pause unsubscribe failed', error);
          });
        } catch (error: unknown) {
          reportLifecycleError('pause unsubscribe failed', error);
        }
      };
      const onVisibility = (): void => {
        if (typeof document !== 'undefined' && document.hidden === true) handler();
      };
      const onPageHide = (): void => {
        handler();
      };
      const hasDocument = typeof document !== 'undefined' && typeof document.addEventListener === 'function';
      const hasWindow = typeof window !== 'undefined' && typeof window.addEventListener === 'function';
      const cleanup = (): void => {
        if (!active) return;
        active = false;
        this.pauseCleanups.delete(cleanup);
        if (hasDocument) document.removeEventListener('visibilitychange', onVisibility);
        if (hasWindow) window.removeEventListener('pagehide', onPageHide);
        const handle = nativeHandle;
        nativeHandle = null;
        if (handle) removeNative(handle);
      };
      try {
        if (hasDocument) document.addEventListener('visibilitychange', onVisibility);
        if (hasWindow) window.addEventListener('pagehide', onPageHide);
        this.pauseCleanups.add(cleanup);
        const listener = (state: AndroidAppState): void => {
          if (state.isActive === false) handler();
        };
        const adding = host.app.addListener('appStateChange', listener);
        void Promise.resolve(adding).then(
          (handle) => {
            if (!active) {
              removeNative(handle);
              return;
            }
            nativeHandle = handle;
          },
          (error: unknown) => {
            if (active) reportLifecycleError('pause subscription failed', error);
          },
        );
      } catch (error: unknown) {
        cleanup();
        throw new AndroidPlatformError(
          'runtime-unavailable',
          `Android pause subscription failed: ${describeAndroidError(error)}`,
          { cause: error },
        );
      }
      return cleanup;
    },
  };

  /**
   * Capacitor's WebView fullscreen is owned by the native activity/system UI;
   * no Capacitor StatusBar package is installed and it does not implement this
   * contract. Rejecting honestly lets the settings UI show "fullscreen
   * unavailable"; `onChange` never reports an active state.
   */
  readonly fullscreen: WebPlatformFullscreen = {
    toggle: (): Promise<void> => Promise.reject(new AndroidFullscreenUnsupportedError()),
    onChange: (_handler: (active: boolean) => void): void => undefined,
  };

  readonly capabilities: WebPlatformCapabilities = {
    get fullscreen(): boolean {
      return false;
    },
  };

  /**
   * Releases every active pause subscription (native handles and DOM
   * listeners), drops host/storage references and makes further init/onPause/
   * storage calls fail with code `disposed`. Idempotent.
   */
  dispose(): void {
    if (this.disposedValue) return;
    this.disposedValue = true;
    for (const cleanup of [...this.pauseCleanups]) cleanup();
    this.pauseCleanups.clear();
    this.initialization = null;
    this.hostRef = null;
    this.storageRef = null;
    this.phaseValue = 'disposed';
  }
}

export function createPlatformAdapter(options: AndroidPlatformOptions = {}): AndroidPlatformAdapter {
  return new AndroidPlatformAdapter(options);
}

/** Shared Android adapter instance selected by the build-time @platform alias. */
export const platform: AndroidPlatformAdapter = createPlatformAdapter();
export default platform;
