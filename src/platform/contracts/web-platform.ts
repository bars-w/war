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

export interface WebPlatformContract {
  init(): Promise<void>;
  ready(): void;
  readonly storage: WebPlatformStorage;
  readonly lifecycle: WebPlatformLifecycle;
  readonly fullscreen: WebPlatformFullscreen;
  readonly capabilities: WebPlatformCapabilities;
}
