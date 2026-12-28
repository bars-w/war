/**
 * VK Games platform adapter for the isolated `dist/vk` artifact.
 *
 * The official `@vkontakte/vk-bridge@3.1.0` npm package is bundled into the
 * VK build only (the Vite `@platform` alias selects this module). No CDN
 * script is injected. VK runs games inside a VK iframe (Web) or WebView
 * (Android/iOS), so opening `dist/vk` as a standalone page honestly fails:
 * the official bridge reports `isEmbedded() === false` and would never
 * resolve its requests.
 *
 * Boot contract used by WarApp:
 * - `init()` checks the embedded runtime, then sends `VKWebAppInit` with `{}`
 *   and awaits its `{ result: true }` acknowledgement before issuing any
 *   other VK Bridge call. It then preloads all synchronously used keys from
 *   VK Storage. Rejections are typed `VkPlatformError`s; WarApp shows its
 *   loading failure panel and never starts with a fake empty profile.
 * - `ready()` is an idempotent local no-op: VK does not define a
 *   `game_ready` event for this flow (`VKWebAppInit` is the required startup
 *   event), so no invented API call is sent.
 * - Pause uses `VKWebAppViewHide` for VK mobile apps and
 *   `document.visibilitychange`/`pagehide` for Web and browser safety.
 *
 * This slice covers init, optional non-sensitive launch metadata, storage,
 * pause and an honest fullscreen limitation. Ads, payments, auth, server
 * profile sync, multiplayer, audio-state reactions and EN localization are
 * intentionally not wired here. No app id or secret is required or stored.
 */

import officialBridge, { parseURLSearchParamsForGetLaunchParams } from '@vkontakte/vk-bridge';
import type {
  WebPlatformCapabilities,
  WebPlatformContract,
  WebPlatformFullscreen,
  WebPlatformLifecycle,
} from '../contracts/web-platform';
import {
  VkBridgeInitError,
  VkFullscreenUnsupportedError,
  VkPlatformError,
  VkRuntimeUnavailableError,
  VkStoragePreloadError,
} from './errors';
import { DEFAULT_VK_REQUEST_TIMEOUT_MS, VK_SYNC_STORAGE_KEYS, VkSyncStorage } from './storage';
import type { VkLogger, VkStorageStatus } from './storage';
import { describeVkError, isRecord, withVkTimeout } from './transport';
import type { VkBridgeLike } from './transport';

/** Compile-time check that the real npm export still matches the adapter surface. */
const officialBridgeForAdapter: VkBridgeLike = officialBridge;

export type VkAdapterPhase = 'idle' | 'initializing' | 'ready' | 'failed';

export interface VkAdapterStatus {
  readonly phase: VkAdapterPhase;
  /** `vk_language` launch parameter, when present. EN UI is not wired yet. */
  readonly language: string | null;
  /** `vk_platform` launch parameter (for example `desktop_web`), when present. */
  readonly vkPlatform: string | null;
  /** Whether WarApp already called the local no-op `ready()`. */
  readonly readyCalled: boolean;
}

export interface VkPlatformOptions {
  /** Test seam. Omit in production to use the official bundled bridge. */
  readonly bridge?: VkBridgeLike | null;
  readonly logger?: VkLogger;
  /** Test seam for a subset of preloaded keys; defaults to every app key. */
  readonly storageKeys?: readonly string[];
  /** Bound for each VK Bridge request; defaults to 30 seconds. */
  readonly timeoutMs?: number;
}

export class VkPlatformAdapter implements WebPlatformContract {
  private readonly injectedBridge: VkBridgeLike | null | undefined;
  private readonly logger: VkLogger;
  private readonly storageKeys: readonly string[];
  private readonly timeoutMs: number;
  private phaseValue: VkAdapterPhase = 'idle';
  private initialization: Promise<void> | null = null;
  private vkInitialized = false;
  private bridgeRef: VkBridgeLike | null = null;
  private storageRef: VkSyncStorage | null = null;
  private languageValue: string | null = null;
  private vkPlatformValue: string | null = null;
  private readyCalledValue = false;

  constructor(options: VkPlatformOptions = {}) {
    const timeoutMs = options.timeoutMs ?? DEFAULT_VK_REQUEST_TIMEOUT_MS;
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
      throw new RangeError('VK platform timeoutMs must be a positive finite number');
    }
    this.injectedBridge = options.bridge;
    this.logger = options.logger ?? console;
    this.storageKeys = Object.freeze([...(options.storageKeys ?? VK_SYNC_STORAGE_KEYS)]);
    this.timeoutMs = timeoutMs;
  }

  get status(): VkAdapterStatus {
    return Object.freeze({
      phase: this.phaseValue,
      language: this.languageValue,
      vkPlatform: this.vkPlatformValue,
      readyCalled: this.readyCalledValue,
    });
  }

  /** Non-sensitive `vk_language` launch metadata captured after init. */
  get language(): string | null {
    return this.languageValue;
  }

  /** Non-sensitive `vk_platform` launch metadata captured after init. */
  get vkPlatform(): string | null {
    return this.vkPlatformValue;
  }

  get readyCalled(): boolean {
    return this.readyCalledValue;
  }

  /**
   * Resolves after VKWebAppInit was acknowledged and the storage cache is
   * fully preloaded. Concurrent callers share one attempt. A rejection leaves
   * the adapter failed until a later explicit retry; if VKWebAppInit already
   * succeeded, a retry only repeats storage preload (Web clients process only
   * the first VKWebAppInit call).
   */
  init(): Promise<void> {
    if (this.phaseValue === 'ready') return Promise.resolve();
    if (this.initialization) return this.initialization;
    this.phaseValue = 'initializing';
    const attempt = this.bootstrap().then(
      () => {
        this.phaseValue = 'ready';
      },
      (error: unknown) => {
        this.phaseValue = 'failed';
        this.initialization = null;
        const wrapped =
          error instanceof VkPlatformError
            ? error
            : new VkPlatformError(`VK platform initialization failed: ${describeVkError(error)}`, {
                cause: error,
              });
        this.logger.error(`[vk] ${wrapped.message}`);
        throw wrapped;
      },
    );
    this.initialization = attempt;
    return attempt;
  }

  private async bootstrap(): Promise<void> {
    const bridge = this.resolveBridge();
    if (!this.vkInitialized) await this.initializeBridge(bridge);

    let storage: VkSyncStorage;
    try {
      storage = new VkSyncStorage(bridge, this.storageKeys, this.logger, {
        timeoutMs: this.timeoutMs,
      });
    } catch (error: unknown) {
      if (error instanceof VkPlatformError) throw error;
      throw new VkStoragePreloadError(
        `VK storage is unavailable; refusing to start with an empty profile: ${describeVkError(error)}`,
        { cause: error },
      );
    }
    try {
      await storage.preload();
    } catch (error: unknown) {
      if (error instanceof VkPlatformError) throw error;
      throw new VkStoragePreloadError(
        `VK storage is unavailable; refusing to start with an empty profile: ${describeVkError(error)}`,
        { cause: error },
      );
    }

    const metadata = this.readLaunchMetadata();
    this.bridgeRef = bridge;
    this.storageRef = storage;
    this.languageValue = metadata.language;
    this.vkPlatformValue = metadata.vkPlatform;
    this.logger.info(
      `[vk] Bridge initialized: vkPlatform=${this.vkPlatformValue ?? 'unknown'} language=${this.languageValue ?? 'unknown'} preloadedKeys=${storage.status.preloadedKeys} preloadedChunks=${storage.status.preloadedChunks}`,
    );
  }

  private async initializeBridge(bridge: VkBridgeLike): Promise<void> {
    try {
      const response: unknown = await withVkTimeout(
        () => bridge.send('VKWebAppInit', {}),
        this.timeoutMs,
        () =>
          new VkBridgeInitError(
            `VKWebAppInit timed out after ${this.timeoutMs} ms waiting for VK acknowledgement. Open the build through a registered VK Games app over HTTPS.`,
          ),
      );
      if (!isRecord(response) || response.result !== true) {
        throw new VkBridgeInitError(
          'VKWebAppInit failed: VK did not confirm initialization (expected { result: true }). Open the build through a registered VK Games app over HTTPS.',
        );
      }
    } catch (error: unknown) {
      if (error instanceof VkBridgeInitError) throw error;
      throw new VkBridgeInitError(
        `VKWebAppInit failed: ${describeVkError(error)}. Open the build through a registered VK Games app over HTTPS; VK must accept the first initialization event.`,
        { cause: error },
      );
    }
    this.vkInitialized = true;
  }

  private resolveBridge(): VkBridgeLike {
    const bridge = this.injectedBridge === undefined ? officialBridgeForAdapter : this.injectedBridge;
    if (!bridge || (typeof bridge !== 'object' && typeof bridge !== 'function')) {
      throw new VkRuntimeUnavailableError(
        'VK Bridge runtime is unavailable. The official @vkontakte/vk-bridge package must be bundled into the VK build (npm run build:vk) and opened inside VK.',
      );
    }
    if (
      typeof bridge.send !== 'function' ||
      typeof bridge.subscribe !== 'function' ||
      typeof bridge.unsubscribe !== 'function' ||
      typeof bridge.isEmbedded !== 'function'
    ) {
      throw new VkRuntimeUnavailableError(
        'VK Bridge runtime is unavailable: VK Bridge API is incomplete (send/subscribe/unsubscribe/isEmbedded required).',
      );
    }
    let embedded: boolean;
    try {
      embedded = bridge.isEmbedded();
    } catch (error: unknown) {
      throw new VkRuntimeUnavailableError(
        `VK Bridge runtime is unavailable: runtime detection failed: ${describeVkError(error)}`,
        { cause: error },
      );
    }
    if (!embedded) {
      throw new VkRuntimeUnavailableError(
        'VK Bridge runtime is unavailable: the app is not running inside VK (expected a VK iframe or mobile WebView). Open the build through a registered VK Games HTTPS URL; standalone browser preview is not supported.',
      );
    }
    return bridge;
  }

  private readLaunchMetadata(): { language: string | null; vkPlatform: string | null } {
    try {
      const search = typeof location === 'undefined' ? '' : location.search;
      const params = parseURLSearchParamsForGetLaunchParams(search);
      const language =
        typeof params.vk_language === 'string' && params.vk_language.length > 0 ? params.vk_language : null;
      const vkPlatform =
        typeof params.vk_platform === 'string' && params.vk_platform.length > 0 ? params.vk_platform : null;
      return { language, vkPlatform };
    } catch {
      return { language: null, vkPlatform: null };
    }
  }

  /** Synchronous cache over VK Storage. Throws until `init()` succeeded. */
  get storage(): VkSyncStorage {
    if (!this.storageRef) {
      throw new VkPlatformError('VK storage is unavailable before init() completes');
    }
    return this.storageRef;
  }

  /** Full status of the synchronous storage facade, including background writes. */
  get storageStatus(): VkStorageStatus {
    if (!this.storageRef) {
      throw new VkPlatformError('VK storage is unavailable before init() completes');
    }
    return this.storageRef.status;
  }

  /**
   * Idempotent local no-op. VK requires VKWebAppInit (already sent by init);
   * there is no game_ready event in the documented VK Bridge API. This flag is
   * only for local observability and never pretends an event was sent.
   */
  ready(): void {
    this.readyCalledValue = true;
  }

  readonly lifecycle: WebPlatformLifecycle = {
    onPause: (handler: () => void): (() => void) => {
      if (this.phaseValue !== 'ready' || !this.bridgeRef) {
        throw new VkPlatformError('VK lifecycle.onPause() requires completed init()');
      }
      const bridge = this.bridgeRef;
      const onBridgeEvent: Parameters<VkBridgeLike['subscribe']>[0] = (event) => {
        if (event.detail.type === 'VKWebAppViewHide') handler();
      };
      try {
        bridge.subscribe(onBridgeEvent);
      } catch (error: unknown) {
        throw new VkPlatformError(`VK pause subscription failed: ${describeVkError(error)}`, {
          cause: error,
        });
      }
      const hasDocument = typeof document !== 'undefined' && typeof document.addEventListener === 'function';
      const hasWindow = typeof window !== 'undefined' && typeof window.addEventListener === 'function';
      const onVisibility = (): void => {
        if (document.hidden) handler();
      };
      const onPageHide = (): void => {
        handler();
      };
      let addedDocument = false;
      let addedWindow = false;
      try {
        if (hasDocument) {
          document.addEventListener('visibilitychange', onVisibility);
          addedDocument = true;
        }
        if (hasWindow) {
          window.addEventListener('pagehide', onPageHide);
          addedWindow = true;
        }
      } catch (error: unknown) {
        if (addedDocument) document.removeEventListener('visibilitychange', onVisibility);
        if (addedWindow) window.removeEventListener('pagehide', onPageHide);
        try {
          bridge.unsubscribe(onBridgeEvent);
        } catch (unsubscribeError: unknown) {
          this.logger.error(`[vk] pause unsubscribe failed: ${describeVkError(unsubscribeError)}`);
        }
        throw new VkPlatformError(`VK pause subscription failed: ${describeVkError(error)}`, {
          cause: error,
        });
      }
      let subscribed = true;
      return () => {
        if (!subscribed) return;
        subscribed = false;
        try {
          bridge.unsubscribe(onBridgeEvent);
        } catch (error: unknown) {
          this.logger.error(`[vk] pause unsubscribe failed: ${describeVkError(error)}`);
        }
        if (hasDocument) document.removeEventListener('visibilitychange', onVisibility);
        if (hasWindow) window.removeEventListener('pagehide', onPageHide);
      };
    },
  };

  /**
   * VK Bridge 3.1.0 has no documented game fullscreen event. Rejecting lets
   * the settings UI show its honest "fullscreen unavailable" toast. `onChange`
   * is a no-op and never reports an active state.
   */
  readonly fullscreen: WebPlatformFullscreen = {
    toggle: (): Promise<void> => Promise.reject(new VkFullscreenUnsupportedError()),
    onChange: (_handler: (active: boolean) => void): void => undefined,
  };

  readonly capabilities: WebPlatformCapabilities = {
    get fullscreen(): boolean {
      return false;
    },
  };
}

export function createPlatformAdapter(options: VkPlatformOptions = {}): VkPlatformAdapter {
  return new VkPlatformAdapter(options);
}

/** Shared VK adapter instance selected by the build-time @platform alias. */
export const platform: VkPlatformAdapter = createPlatformAdapter();
export default platform;
