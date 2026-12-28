/** Minimal typed host surface required by the standalone desktop web build. */
export interface WebPlatformStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface WebPlatformLifecycle {
  /** Registers a pause callback and returns an unsubscribe function. */
  onPause(handler: () => void): () => void;
}

export interface WebPlatformFullscreen {
  toggle(): Promise<void>;
  onChange(handler: (active: boolean) => void): void;
}

export interface WebPlatformCapabilities {
  readonly fullscreen: boolean;
}

/**
 * Optional host-controlled audio state. The host may mute the game (for
 * example while an ad is on screen or from its own player toggle); the game
 * silences itself without changing the user's mute preference. The port is
 * platform-neutral: web/VK adapters simply omit it and the game stays audible.
 */
export interface WebPlatformAudioState {
  /** Last known host state; `false` means the game must be silent. */
  isEnabled(): boolean;
  /**
   * Subscribes to host state changes. The initial value is not replayed: read
   * `isEnabled()` once after initialization, then subscribe. The returned
   * unsubscribe function is idempotent.
   */
  subscribe(listener: (enabled: boolean) => void): () => void;
}

export interface WebPlatformContract {
  init(): Promise<void>;
  ready(): void;
  /**
   * Optional UI locale tag reported by the host after `init()` (BCP-47-ish,
   * for example `en`, `en-US`, `ru`, `uk`). Consumers normalize it through
   * `src/i18n` (`en*` → `en`, `ru/uk/be*` → `ru`, anything else → `ru`).
   * Adapters without host language information simply omit it (or return the
   * safe default `ru`); it never affects initialization.
   */
  readonly locale?: string;
  readonly storage: WebPlatformStorage;
  readonly lifecycle: WebPlatformLifecycle;
  readonly fullscreen: WebPlatformFullscreen;
  readonly capabilities: WebPlatformCapabilities;
  readonly audioState?: WebPlatformAudioState;
}
