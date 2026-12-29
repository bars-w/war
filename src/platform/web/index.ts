import type { WebPlatformContract } from '../contracts/web-platform';
import { readLocalePreference } from '../../i18n/locale-preference';

/** Standalone browser adapter: localStorage, visibility pause and fullscreen only. */
class WebPlatformAdapter implements WebPlatformContract {
  async init(): Promise<void> {}

  /** Explicit web override (`?lang=en` or a stored preference); otherwise the app default applies. */
  get locale(): string | undefined {
    try {
      return readLocalePreference(window.localStorage, window.location.search);
    } catch {
      return undefined;
    }
  }

  ready(): void {}

  readonly storage = {
    getItem(key: string): string | null {
      return window.localStorage.getItem(key);
    },
    setItem(key: string, value: string): void {
      window.localStorage.setItem(key, value);
    },
  };

  readonly lifecycle = {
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
  };

  readonly fullscreen = {
    async toggle(): Promise<void> {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    },
    onChange(handler: (active: boolean) => void): void {
      document.addEventListener('fullscreenchange', () => handler(Boolean(document.fullscreenElement)));
    },
  };

  readonly capabilities = {
    get fullscreen(): boolean {
      return Boolean(document.fullscreenEnabled);
    },
  };
}

export function createPlatformAdapter(): WebPlatformContract {
  return new WebPlatformAdapter();
}

/** Shared browser adapter instance selected by the build-time @platform alias. */
export const platform: WebPlatformContract = createPlatformAdapter();
export default platform;
