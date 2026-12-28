/**
 * Playgama platform adapter for the isolated Playgama artifact.
 *
 * The official local runtime (`playgama-bridge.js`, copied by the official
 * `@playgama/bridge/vite` plugin) must load before this module. The npm import
 * is a typed proxy over `window.bridge`; no SDK code is fetched from a CDN.
 *
 * Boot contract used by WarApp:
 * - `init()` awaits `bridge.initialize()` and only then preloads all storage
 *   keys in one Bridge Storage read. Failures reject with an actionable error,
 *   so WarApp shows its loading failure panel instead of a blank or a fake
 *   fresh profile.
 * - `ready()` reports `game_ready` to the host; WarApp calls it after the first
 *   playable hangar frame is rendered.
 *
 * This module covers init, language capture, storage, pause, host audio state
 * and an honest fullscreen limitation. Playgama multiplayer and rating UI are
 * composed in app/online-playgama.ts + playgama-online-driver.ts through the
 * separate Bridge-only adapters. Ads and payments are composed in
 * app/commerce-playgama.ts after `init()` resolved; the commerce journal is
 * stored inside the synced profile. The host language is exposed as the
 * normalized `locale` (safe default `ru`); a missing or throwing language
 * property never fails initialization.
 *
 * Host audio state: after `initialize()` the adapter reads
 * `platform.isAudioEnabled` and subscribes to
 * `EVENT_NAME.AUDIO_STATE_CHANGED` (Bridge 2.5.3 emits the aggregated enabled
 * boolean, including host mute, visibility and fullscreen-ad state). The typed
 * `audioState` port is optional on the platform contract; a missing event or
 * property safely defaults to `enabled = true` and never fails initialization.
 * The adapter owns the single Bridge listener and releases it in `dispose()`.
 */

import officialBridge from '@playgama/bridge';
import { DEFAULT_LOCALE, normalizeLocale, type Locale } from '../../i18n';
import type {
  WebPlatformCapabilities,
  WebPlatformAudioState,
  WebPlatformContract,
  WebPlatformFullscreen,
  WebPlatformLifecycle,
} from '../contracts/web-platform';
import { PLAYGAMA_SYNC_STORAGE_KEYS, PlaygamaSyncStorage, describePlaygamaError } from './storage';
import type { PlaygamaBridgeStorage, PlaygamaLogger, PlaygamaStorageStatus } from './storage';

/** Published pause event payload used by the adapter. */
export interface PlaygamaPlatformEventsApi {
  readonly language: string;
  readonly id?: string;
  readonly isPaused?: boolean;
  readonly isAudioEnabled?: boolean;
  sendMessage(message: string): unknown;
  on(eventName: string, callback: (paused: boolean) => void): void;
  off(eventName: string, callback: (paused: boolean) => void): void;
}

/**
 * Structural Bridge surface used by this adapter. The official typed Bridge
 * instance satisfies it; unit tests inject a fake with the same public shape.
 */
export interface PlaygamaBridgeLike {
  readonly EVENT_NAME: {
    readonly PAUSE_STATE_CHANGED: string;
    /** Optional on minimal fakes; the official 2.5.3 runtime always exposes it. */
    readonly AUDIO_STATE_CHANGED?: string;
  };
  initialize(): Promise<void>;
  readonly storage: PlaygamaBridgeStorage;
  readonly platform: PlaygamaPlatformEventsApi;
}

/** Compile-time check that the real 2.5.3 instance still matches the adapter surface. */
const officialBridgeForAdapter: PlaygamaBridgeLike = officialBridge;

export type PlaygamaAdapterPhase = 'idle' | 'initializing' | 'ready' | 'failed';
export type PlaygamaReadyState = 'idle' | 'pending' | 'sent' | 'failed';

export interface PlaygamaAdapterStatus {
  readonly phase: PlaygamaAdapterPhase;
  readonly language: string | null;
  readonly platformId: string | null;
  readonly readyState: PlaygamaReadyState;
  readonly readyError: string | null;
}

export class PlaygamaPlatformError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'PlaygamaPlatformError';
  }
}

export class PlaygamaFullscreenUnsupportedError extends PlaygamaPlatformError {
  constructor() {
    super('Playgama Bridge 2.5.3 exposes no fullscreen API; fullscreen is controlled by the host player');
    this.name = 'PlaygamaFullscreenUnsupportedError';
  }
}

export interface PlaygamaPlatformOptions {
  /** Test seam. Omit in production to use the official `@playgama/bridge` export. */
  readonly bridge?: PlaygamaBridgeLike | null;
  readonly logger?: PlaygamaLogger;
  /** Test seam for a subset of preloaded keys; defaults to every app key. */
  readonly storageKeys?: readonly string[];
}

export class PlaygamaPlatformAdapter implements WebPlatformContract {
  /**
   * Playgama is a Bridge-only artifact: it must never receive own-server
   * credentials or a VITE_ONLINE_SERVER_URL in deps. Its multiplayer path is
   * the Bridge SDK (see the separate Playgama online adapter).
   */
  readonly onlineTransport = 'playgama' as const;
  private readonly injectedBridge: PlaygamaBridgeLike | null | undefined;
  private readonly logger: PlaygamaLogger;
  private readonly storageKeys: readonly string[];
  private phaseValue: PlaygamaAdapterPhase = 'idle';
  private initialization: Promise<void> | null = null;
  private platformRef: PlaygamaPlatformEventsApi | null = null;
  private pauseEventName = '';
  private storageRef: PlaygamaSyncStorage | null = null;
  private languageValue: string | null = null;
  private localeValue: Locale = DEFAULT_LOCALE;
  private platformIdValue: string | null = null;
  private readyStateValue: PlaygamaReadyState = 'idle';
  private readyErrorValue: string | null = null;
  private audioEventName = '';
  private audioEnabledValue = true;
  private audioBridgeListener: ((enabled: boolean) => void) | null = null;
  private audioDisposed = false;
  private readonly audioListeners = new Set<(enabled: boolean) => void>();

  constructor(options: PlaygamaPlatformOptions = {}) {
    this.injectedBridge = options.bridge;
    this.logger = options.logger ?? console;
    this.storageKeys = Object.freeze([...(options.storageKeys ?? PLAYGAMA_SYNC_STORAGE_KEYS)]);
  }

  get status(): PlaygamaAdapterStatus {
    return Object.freeze({
      phase: this.phaseValue,
      language: this.languageValue,
      platformId: this.platformIdValue,
      readyState: this.readyStateValue,
      readyError: this.readyErrorValue,
    });
  }

  /** Language reported by `bridge.platform.language` after initialization. */
  get language(): string | null {
    return this.languageValue;
  }

  /**
   * Normalized UI locale for this platform: `bridge.platform.language` mapped
   * through `normalizeLocale` (`en*` → `en`, `ru/uk/be*` → `ru`, anything
   * else → `ru`). Before init and on any missing/unreadable value it is `ru`.
   */
  get locale(): Locale {
    return this.localeValue;
  }

  /** Host platform id reported by Bridge (`playgama`, `qa_tool`, ...). */
  get platformId(): string | null {
    return this.platformIdValue;
  }

  get readyState(): PlaygamaReadyState {
    return this.readyStateValue;
  }

  /**
   * Resolves only after Bridge initialization AND the single batched storage
   * preload succeeded. Concurrent calls share one initialization. A rejected
   * initialization leaves the adapter unusable until a later explicit retry.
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
          error instanceof PlaygamaPlatformError
            ? error
            : new PlaygamaPlatformError(
                `Playgama platform initialization failed: ${describePlaygamaError(error)}`,
                { cause: error },
              );
        this.logger.error(`[playgama] ${wrapped.message}`);
        throw wrapped;
      },
    );
    this.initialization = attempt;
    return attempt;
  }

  private async bootstrap(): Promise<void> {
    const bridge = this.resolveBridge();
    // No bridge.* API is touched before initialize() resolves. Accessing any
    // property of the npm proxy without the local runtime throws, which is
    // turned into an actionable load error below.
    try {
      await bridge.initialize();
    } catch (error: unknown) {
      throw new PlaygamaPlatformError(
        'Playgama Bridge initialization failed. The local playgama-bridge.js must be loaded before the game and playgama-bridge-config.json must be served next to index.html (build with npm run build:playgama): ' +
          describePlaygamaError(error),
        { cause: error },
      );
    }

    let storageApi: PlaygamaBridgeStorage;
    let platformApi: PlaygamaPlatformEventsApi;
    let pauseEventName: string;
    let platformId: string;
    try {
      storageApi = bridge.storage;
      platformApi = bridge.platform;
      pauseEventName = bridge.EVENT_NAME.PAUSE_STATE_CHANGED;
      platformId = typeof platformApi.id === 'string' ? platformApi.id : 'unknown';
    } catch (error: unknown) {
      throw new PlaygamaPlatformError(
        `Playgama Bridge API is incomplete after initialization: ${describePlaygamaError(error)}`,
        { cause: error },
      );
    }
    if (!storageApi || typeof storageApi.get !== 'function' || typeof storageApi.set !== 'function') {
      throw new PlaygamaPlatformError('Playgama Bridge Storage API is unavailable');
    }
    if (
      !platformApi ||
      typeof platformApi.sendMessage !== 'function' ||
      typeof platformApi.on !== 'function' ||
      typeof platformApi.off !== 'function'
    ) {
      throw new PlaygamaPlatformError('Playgama Bridge Platform lifecycle API is unavailable');
    }
    if (typeof pauseEventName !== 'string' || pauseEventName.length === 0) {
      throw new PlaygamaPlatformError('Playgama Bridge pause event name is unavailable');
    }

    const storage = new PlaygamaSyncStorage(storageApi, this.storageKeys, this.logger);
    try {
      await storage.preload();
    } catch (error: unknown) {
      throw new PlaygamaPlatformError(
        `Playgama storage is unavailable; refusing to start with an empty profile: ${describePlaygamaError(error)}`,
        { cause: error },
      );
    }

    this.platformRef = platformApi;
    this.pauseEventName = pauseEventName;
    this.storageRef = storage;
    // Host language is optional metadata: read it defensively so a missing,
    // malformed or throwing getter keeps the safe default `ru` and never fails init.
    let language: string | null = null;
    try {
      const raw: unknown = platformApi.language;
      if (typeof raw === 'string' && raw.trim().length > 0) language = raw.trim();
    } catch {
      language = null;
    }
    this.languageValue = language ?? 'unknown';
    this.localeValue = language === null ? DEFAULT_LOCALE : normalizeLocale(language);
    this.platformIdValue = platformId;
    this.readyStateValue = 'idle';
    this.readyErrorValue = null;
    this.attachAudioState(bridge, platformApi);
    this.logger.info(
      `[playgama] Bridge initialized: platform=${platformId} language=${this.languageValue} preloadedKeys=${storage.status.preloadedKeys}`,
    );
  }

  /**
   * Reads the initial host audio state and subscribes to changes. Optional by
   * design: a missing property/event or a throwing subscription leaves the
   * adapter fully usable with the safe default `enabled = true`.
   */
  private attachAudioState(bridge: PlaygamaBridgeLike, platform: PlaygamaPlatformEventsApi): void {
    if (this.audioDisposed) return;
    let enabled = true;
    let eventName = '';
    try {
      const initial: unknown = platform.isAudioEnabled;
      if (typeof initial === 'boolean') enabled = initial;
    } catch {
      // Unreadable host property: keep the safe default.
    }
    try {
      const candidate: unknown = bridge.EVENT_NAME.AUDIO_STATE_CHANGED;
      if (typeof candidate === 'string' && candidate.length > 0) eventName = candidate;
    } catch {
      // Event names unavailable: initial state still applies, updates are skipped.
    }
    this.audioEnabledValue = enabled;
    this.audioEventName = eventName;
    if (eventName.length === 0) return;
    const listener = (next: boolean): void => {
      if (this.audioDisposed) return;
      // Bridge 2.5.3 emits a boolean; ignore malformed payloads defensively.
      if (typeof next === 'boolean') this.updateAudioEnabled(next);
    };
    try {
      platform.on(eventName, listener);
      this.audioBridgeListener = listener;
    } catch (error: unknown) {
      this.logger.warn(`[playgama] audio state subscription failed: ${describePlaygamaError(error)}`);
    }
  }

  private updateAudioEnabled(next: boolean): void {
    if (this.audioEnabledValue === next) return;
    this.audioEnabledValue = next;
    for (const listener of [...this.audioListeners]) {
      try {
        listener(next);
      } catch {
        // A game listener must never break the Bridge event emitter.
      }
    }
  }

  private subscribeAudioState(listener: (enabled: boolean) => void): () => void {
    if (this.audioDisposed || typeof listener !== 'function') return () => {};
    this.audioListeners.add(listener);
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      this.audioListeners.delete(listener);
    };
  }

  /**
   * Host audio state port consumed by WarApp. `isEnabled()` is `true` before
   * init and after a missing-property read; `subscribe` does not replay the
   * current value (read `isEnabled()` once after init, then subscribe).
   */
  readonly audioState: WebPlatformAudioState = {
    isEnabled: (): boolean => this.audioEnabledValue,
    subscribe: (listener: (enabled: boolean) => void): (() => void) => this.subscribeAudioState(listener),
  };

  /**
   * Releases the Bridge audio-state listener and local subscribers. Safe to
   * call repeatedly and before/after init; the adapter otherwise stays inert.
   */
  dispose(): void {
    if (this.audioDisposed) return;
    this.audioDisposed = true;
    const listener = this.audioBridgeListener;
    this.audioBridgeListener = null;
    const platform = this.platformRef;
    if (listener !== null && platform && this.audioEventName.length > 0) {
      try {
        platform.off(this.audioEventName, listener);
      } catch (error: unknown) {
        this.logger.warn(`[playgama] audio state unsubscribe failed: ${describePlaygamaError(error)}`);
      }
    }
    this.audioListeners.clear();
    this.audioEnabledValue = true;
  }

  private resolveBridge(): PlaygamaBridgeLike {
    const bridge = this.injectedBridge === undefined ? officialBridgeForAdapter : this.injectedBridge;
    if (!bridge || (typeof bridge !== 'object' && typeof bridge !== 'function')) {
      throw new PlaygamaPlatformError(
        'Playgama Bridge runtime is unavailable. The local playgama-bridge.js must be loaded before the game (build with npm run build:playgama)',
      );
    }
    return bridge;
  }

  /** Synchronous cache over Bridge Storage. Throws until `init()` succeeded. */
  get storage(): PlaygamaSyncStorage {
    if (!this.storageRef) {
      throw new PlaygamaPlatformError('Playgama storage is unavailable before init() completes');
    }
    return this.storageRef;
  }

  /** Full status of the synchronous storage facade (including background write failures). */
  get storageStatus(): PlaygamaStorageStatus {
    if (!this.storageRef) {
      throw new PlaygamaPlatformError('Playgama storage is unavailable before init() completes');
    }
    return this.storageRef.status;
  }

  /**
   * Reports the first playable frame to the host. Safe before/after init:
   * before init it only records an error and never touches Bridge. Repeated
   * calls are sent once; a rejected send is logged, reported in `status`, and
   * may be retried by another explicit `ready()` call.
   */
  ready(): void {
    if (this.readyStateValue === 'sent' || this.readyStateValue === 'pending') return;
    const platform = this.platformRef;
    if (this.phaseValue !== 'ready' || !platform) {
      this.readyStateValue = 'failed';
      this.readyErrorValue = 'game_ready was not sent: init() has not completed';
      this.logger.error(`[playgama] ${this.readyErrorValue}`);
      return;
    }
    this.readyStateValue = 'pending';
    this.readyErrorValue = null;
    let result: unknown;
    try {
      result = platform.sendMessage('game_ready');
    } catch (error: unknown) {
      this.failReady(error);
      return;
    }
    void Promise.resolve(result).then(
      () => {
        this.readyStateValue = 'sent';
      },
      (error: unknown) => {
        this.failReady(error);
      },
    );
  }

  private failReady(error: unknown): void {
    this.readyStateValue = 'failed';
    this.readyErrorValue = describePlaygamaError(error);
    this.logger.error(`[playgama] game_ready was not accepted: ${this.readyErrorValue}`);
  }

  readonly lifecycle: WebPlatformLifecycle = {
    onPause: (handler: () => void): (() => void) => {
      if (this.phaseValue !== 'ready' || !this.platformRef) {
        throw new PlaygamaPlatformError('Playgama lifecycle.onPause() requires completed init()');
      }
      const platform = this.platformRef;
      const eventName = this.pauseEventName;
      const listener = (paused: boolean): void => {
        if (paused === true) handler();
      };
      try {
        platform.on(eventName, listener);
      } catch (error: unknown) {
        throw new PlaygamaPlatformError(
          `Playgama pause subscription failed: ${describePlaygamaError(error)}`,
          { cause: error },
        );
      }
      let subscribed = true;
      return () => {
        if (!subscribed) return;
        subscribed = false;
        try {
          platform.off(eventName, listener);
        } catch (error: unknown) {
          this.logger.error(`[playgama] pause unsubscribe failed: ${describePlaygamaError(error)}`);
        }
      };
    },
  };

  /**
   * Bridge 2.5.3 has no documented fullscreen method on PlatformModule (or any
   * other module). Rejecting instead of silently pretending success lets the
   * existing settings UI show its "fullscreen unavailable" toast. `onChange`
   * is a documented no-op: it never reports an active state.
   */
  readonly fullscreen: WebPlatformFullscreen = {
    toggle: (): Promise<void> => Promise.reject(new PlaygamaFullscreenUnsupportedError()),
    onChange: (_handler: (active: boolean) => void): void => {},
  };

  readonly capabilities: WebPlatformCapabilities = {
    get fullscreen(): boolean {
      return false;
    },
  };
}

export function createPlatformAdapter(options: PlaygamaPlatformOptions = {}): PlaygamaPlatformAdapter {
  return new PlaygamaPlatformAdapter(options);
}

/** Shared Playgama adapter instance selected by the build-time @platform alias. */
export const platform: PlaygamaPlatformAdapter = createPlatformAdapter();
export default platform;
