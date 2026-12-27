import {
  NO_CAPABILITIES,
  type PlatformAdapter,
  type PlatformCapabilities,
  type PlatformInitOptions,
  type PlatformLifecycle,
  type PlatformLifecycleEvent,
  type SaveStoragePort,
  type Unsubscribe,
} from '../contracts';

class WebLifecycle implements PlatformLifecycle {
  private readonly listeners = new Set<(event: PlatformLifecycleEvent) => void>();
  private interrupted = false;
  private attached = false;

  constructor() {
    this.attach();
  }

  on(listener: (event: PlatformLifecycleEvent) => void): Unsubscribe {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  dispose(): void {
    if (!this.attached) return;
    this.attached = false;
    window.removeEventListener('focus', this.handleFocus);
    window.removeEventListener('blur', this.handleBlur);
    document.removeEventListener('visibilitychange', this.handleVisibility);
    this.listeners.clear();
  }

  private attach(): void {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    this.attached = true;
    window.addEventListener('focus', this.handleFocus);
    window.addEventListener('blur', this.handleBlur);
    document.addEventListener('visibilitychange', this.handleVisibility);
    this.interrupted = document.hidden || !document.hasFocus();
  }

  private readonly handleFocus = (): void => {
    this.evaluate();
  };

  private readonly handleBlur = (): void => {
    this.evaluate();
  };

  private readonly handleVisibility = (): void => {
    this.emit(document.hidden ? 'hidden' : 'visible');
    this.evaluate();
  };

  private evaluate(): void {
    if (typeof document === 'undefined') return;
    const nowInterrupted = document.hidden || !document.hasFocus();
    if (nowInterrupted === this.interrupted) return;
    this.interrupted = nowInterrupted;
    this.emit(nowInterrupted ? 'focus-lost' : 'focus-gained');
  }

  private emit(event: PlatformLifecycleEvent): void {
    for (const listener of [...this.listeners]) listener(event);
  }
}

function createLocalStoragePort(): SaveStoragePort {
  return {
    read(key: string): Promise<string | null> {
      try {
        return Promise.resolve(window.localStorage.getItem(key));
      } catch (error: unknown) {
        return Promise.reject(error instanceof Error ? error : new Error('Local storage is unavailable'));
      }
    },
    write(key: string, value: string): Promise<void> {
      try {
        window.localStorage.setItem(key, value);
        return Promise.resolve();
      } catch (error: unknown) {
        return Promise.reject(error instanceof Error ? error : new Error('Local storage write failed'));
      }
    },
  };
}

/** Built-in production adapter for a standalone web build. No third-party SDK. */
export class WebPlatformAdapter implements PlatformAdapter {
  readonly id = 'web';
  readonly integration = 'production';
  private readonly webLifecycle = new WebLifecycle();
  readonly lifecycle: PlatformLifecycle = this.webLifecycle;
  readonly saves: SaveStoragePort = createLocalStoragePort();
  private initialized = false;

  init(_options?: PlatformInitOptions): Promise<void> {
    this.initialized = true;
    return Promise.resolve();
  }

  getCapabilities(): PlatformCapabilities {
    return { ...NO_CAPABILITIES, localSaves: true };
  }

  dispose(): void {
    this.initialized = false;
    this.webLifecycle.dispose();
  }

  get isInitialized(): boolean {
    return this.initialized;
  }
}

export function createPlatformAdapter(): PlatformAdapter {
  return new WebPlatformAdapter();
}

/**
 * Legacy-shaped view of the same web adapter while the upstream runtime is
 * migrated. New code must use createPlatformAdapter() and the typed ports.
 */
export const platform = {
  async init(): Promise<void> {},
  ready(): void {},
  storage: {
    getItem(key: string): string | null {
      return window.localStorage.getItem(key);
    },
    setItem(key: string, value: string): void {
      window.localStorage.setItem(key, value);
    },
  },
  lifecycle: {
    onPause(handler: () => void): () => void {
      const onVisibility = (): void => {
        if (document.hidden) handler();
      };
      document.addEventListener('visibilitychange', onVisibility);
      window.addEventListener('pagehide', handler);
      return () => {
        document.removeEventListener('visibilitychange', onVisibility);
        window.removeEventListener('pagehide', handler);
      };
    },
  },
  fullscreen: {
    async toggle(): Promise<void> {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    },
    onChange(handler: (active: boolean) => void): void {
      document.addEventListener('fullscreenchange', () => handler(Boolean(document.fullscreenElement)));
    },
  },
  capabilities: {
    ads: false,
    payments: false,
    auth: false,
    get fullscreen(): boolean {
      return Boolean(document.fullscreenEnabled);
    },
  },
};

export default platform;
