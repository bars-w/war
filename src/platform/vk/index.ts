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
 * This slice covers init, optional non-sensitive launch metadata (including
 * the normalized host `locale` from `vk_language`), storage, pause and an
 * honest fullscreen limitation. Ads, payments, auth, server profile sync,
 * multiplayer and audio-state reactions are composed elsewhere. No app id or
 * secret is required or stored.
 */

import officialBridge, { parseURLSearchParamsForGetLaunchParams } from '@vkontakte/vk-bridge';
import { DEFAULT_LOCALE, normalizeLocale, type Locale } from '../../i18n';
import type {
  WebPlatformCapabilities,
  WebPlatformContract,
  WebPlatformFullscreen,
  WebPlatformLifecycle,
} from '../contracts/web-platform';
import {
  VkBridgeInitError,
  VkFullscreenUnsupportedError,
  VkLaunchParamsError,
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
  /** `vk_language` launch parameter, when present (raw VK value). */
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
  private disposedValue = false;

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

  /**
   * Normalized UI locale from `vk_language` launch metadata: `en*` → `en`,
   * `ru/uk/be*` → `ru`, missing/unsupported → `ru`. The metadata comes from
   * the launch URL already read once after init; no extra VK call is made.
   */
  get locale(): Locale {
    return this.languageValue === null ? DEFAULT_LOCALE : normalizeLocale(this.languageValue);
  }

  /** Non-sensitive `vk_platform` launch metadata captured after init. */
  get vkPlatform(): string | null {
    return this.vkPlatformValue;
  }

  get readyCalled(): boolean {
    return this.readyCalledValue;
  }

  /**
   * Releases the adapter. Idempotent; after it, `init()` and
   * `getOnlineLaunchParams()` reject with typed errors and no VK call is made.
   */
  dispose(): void {
    if (this.disposedValue) return;
    this.disposedValue = true;
    this.initialization = null;
    this.bridgeRef = null;
    this.storageRef = null;
    this.phaseValue = 'failed';
  }

  /**
   * Resolves after VKWebAppInit was acknowledged and the storage cache is
   * fully preloaded. Concurrent callers share one attempt. A rejection leaves
   * the adapter failed until a later explicit retry; if VKWebAppInit already
   * succeeded, a retry only repeats storage preload (Web clients process only
   * the first VKWebAppInit call).
   */
  init(): Promise<void> {
    if (this.disposedValue) return Promise.reject(new VkPlatformError('VK platform adapter is disposed'));
    if (this.phaseValue === 'ready') return Promise.resolve();
    if (this.initialization) return this.initialization;
    this.phaseValue = 'initializing';
    const attempt = this.bootstrap().then(
      () => {
        if (this.disposedValue) {
          this.phaseValue = 'failed';
          throw new VkPlatformError('VK platform adapter is disposed');
        }
        this.phaseValue = 'ready';
      },
      (error: unknown) => {
        this.phaseValue = 'failed';
        this.initialization = null;
        if (this.disposedValue) {
          throw error instanceof VkPlatformError
            ? error
            : new VkPlatformError('VK platform adapter is disposed', { cause: error });
        }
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

  /**
   * Fetches signed launch parameters from VK Bridge for own-server auth.
   * Requires completed `init()` and a live, undisposed adapter. Only string
   * values for `sign` and `vk_*` keys are returned; numeric VK fields are
   * stringified and any other keys are dropped. The result is not cached,
   * logged or persisted by this adapter; each call asks VK for fresh params.
   */
  async getOnlineLaunchParams(): Promise<Record<string, string>> {
    if (this.disposedValue) throw new VkPlatformError('VK platform adapter is disposed');
    if (this.phaseValue !== 'ready' || this.bridgeRef === null) {
      throw new VkPlatformError('VK launch params are unavailable until init() completes');
    }
    const bridge = this.bridgeRef;
    let response: unknown;
    try {
      response = await withVkTimeout(
        () => bridge.send('VKWebAppGetLaunchParams', {}),
        this.timeoutMs,
        () =>
          new VkLaunchParamsError(
            `VKWebAppGetLaunchParams timed out after ${this.timeoutMs} ms waiting for VK. Open the build through a registered VK Games app over HTTPS.`,
          ),
      );
    } catch (error: unknown) {
      if (error instanceof VkLaunchParamsError) throw error;
      throw new VkLaunchParamsError(
        `VKWebAppGetLaunchParams failed: ${describeVkLaunchTransferError(error)}`,
      );
    }
    if (this.disposedValue) throw new VkPlatformError('VK platform adapter is disposed');
    return normalizeVkLaunchParams(response);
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

const MAX_ONLINE_LAUNCH_PARAMS = 64;
const MAX_ONLINE_LAUNCH_TOTAL_LENGTH = 8192;
const MAX_ONLINE_LAUNCH_KEY_LENGTH = 64;
const MAX_ONLINE_LAUNCH_VALUE_LENGTH = 4096;
const MAX_ONLINE_SIGN_LENGTH = 512;
const ONLINE_LAUNCH_KEY_PATTERN = /^vk_[a-z0-9_]+$/;

function hasControlCharacters(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

function invalidOnlineLaunchParams(detail: string): VkLaunchParamsError {
  return new VkLaunchParamsError(`VKWebAppGetLaunchParams returned ${detail}`);
}

/**
 * Strict, secret-free description of a VK Bridge rejection. Unlike generic
 * init errors it never echoes an arbitrary error message, because a bridge
 * adapter failure could carry launch-parameter values.
 */
function describeVkLaunchTransferError(error: unknown): string {
  if (isRecord(error) && typeof error.error_type === 'string') {
    const type = error.error_type.replace(/[^A-Za-z0-9_]/g, '').slice(0, 64) || 'vk_error';
    const data = isRecord(error.error_data) ? error.error_data : null;
    const code =
      data !== null && typeof data.error_code === 'number' && Number.isFinite(data.error_code)
        ? ` (${data.error_code})`
        : '';
    return `${type}${code}`;
  }
  return 'request rejected';
}

/**
 * Converts the VK Bridge launch-params object into the string-only,
 * `vk_*`/`sign`-only map expected by our server. Numeric VK fields are
 * stringified, unrelated keys are dropped, and malformed/oversized data is
 * rejected without echoing values.
 */
function normalizeVkLaunchParams(raw: unknown): Record<string, string> {
  if (!isRecord(raw)) throw invalidOnlineLaunchParams('an invalid response');
  let keys: string[];
  try {
    keys = Object.keys(raw);
  } catch {
    throw invalidOnlineLaunchParams('an unreadable response');
  }
  if (keys.length > MAX_ONLINE_LAUNCH_PARAMS) {
    throw invalidOnlineLaunchParams('too many launch parameters');
  }
  const params: Record<string, string> = {};
  let signedCount = 0;
  let totalLength = 0;
  for (const key of keys) {
    let value: unknown;
    try {
      value = raw[key];
    } catch {
      throw invalidOnlineLaunchParams('an unreadable launch parameter');
    }
    const isSign = key === 'sign';
    const isVk = key.startsWith('vk_');
    if (!isSign && !isVk) continue;
    if (isSign) {
      if (typeof value !== 'string') {
        throw invalidOnlineLaunchParams('an unsupported launch parameter value');
      }
      if (value.length === 0 || value.length > MAX_ONLINE_SIGN_LENGTH || hasControlCharacters(value)) {
        throw invalidOnlineLaunchParams('an invalid sign');
      }
      params.sign = value;
      continue;
    }
    let text: string;
    if (typeof value === 'string') text = value;
    else if (typeof value === 'number' && Number.isSafeInteger(value)) text = String(value);
    else throw invalidOnlineLaunchParams('an unsupported launch parameter value');
    if (
      key.length > MAX_ONLINE_LAUNCH_KEY_LENGTH ||
      !ONLINE_LAUNCH_KEY_PATTERN.test(key) ||
      text.length > MAX_ONLINE_LAUNCH_VALUE_LENGTH ||
      hasControlCharacters(text)
    ) {
      throw invalidOnlineLaunchParams('an invalid launch parameter');
    }
    totalLength += key.length + text.length + 2;
    if (totalLength > MAX_ONLINE_LAUNCH_TOTAL_LENGTH) {
      throw invalidOnlineLaunchParams('oversized launch parameters');
    }
    params[key] = text;
    signedCount += 1;
  }
  if (params.sign === undefined) throw invalidOnlineLaunchParams('a response without sign');
  if (signedCount === 0) throw invalidOnlineLaunchParams('a response without vk_ parameters');
  return params;
}

export function createPlatformAdapter(options: VkPlatformOptions = {}): VkPlatformAdapter {
  return new VkPlatformAdapter(options);
}

/** Shared VK adapter instance selected by the build-time @platform alias. */
export const platform: VkPlatformAdapter = createPlatformAdapter();
export default platform;
