import type { AdvertisementPort } from './advertisement';
import type { PurchasePort } from './commerce';
import type { AuthenticationPort, LeaderboardPort, SaveStoragePort } from './player';
import type { AnalyticsPort, LocalizationPort, SharingPort } from './services';

export type PlatformId = string;
export type Unsubscribe = () => void;

export type PlatformLifecycleEvent =
  'ready' | 'focus-lost' | 'focus-gained' | 'hidden' | 'visible' | 'pause' | 'resume';

export type PlatformIntegration = 'production' | 'testing' | 'template';

export interface PlatformCapabilities {
  readonly localSaves: boolean;
  readonly cloudSaves: boolean;
  readonly rewardedAds: boolean;
  readonly interstitialAds: boolean;
  readonly authentication: boolean;
  readonly purchases: boolean;
  readonly leaderboards: boolean;
  readonly localization: boolean;
  readonly analytics: boolean;
  readonly sharing: boolean;
}

export const NO_CAPABILITIES: PlatformCapabilities = Object.freeze({
  localSaves: false,
  cloudSaves: false,
  rewardedAds: false,
  interstitialAds: false,
  authentication: false,
  purchases: false,
  leaderboards: false,
  localization: false,
  analytics: false,
  sharing: false,
});

export interface PlatformInitOptions {
  readonly timeoutMs?: number;
  readonly locale?: string;
  readonly signal?: AbortSignal;
}

export interface PlatformLifecycle {
  on(listener: (event: PlatformLifecycleEvent) => void): Unsubscribe;
}

/** The only surface the game sees. Direct SDK access is forbidden outside adapters. */
export interface PlatformAdapter {
  readonly id: PlatformId;
  readonly integration: PlatformIntegration;
  init(options?: PlatformInitOptions): Promise<void>;
  getCapabilities(): PlatformCapabilities;
  readonly lifecycle?: PlatformLifecycle;
  readonly ads?: AdvertisementPort;
  readonly saves?: SaveStoragePort;
  readonly auth?: AuthenticationPort;
  readonly purchases?: PurchasePort;
  readonly leaderboards?: LeaderboardPort;
  readonly localization?: LocalizationPort;
  readonly analytics?: AnalyticsPort;
  readonly sharing?: SharingPort;
  dispose(): void | Promise<void>;
}

export class PlatformInitError extends Error {
  readonly code: 'timeout' | 'aborted' | 'failed';

  constructor(code: 'timeout' | 'aborted' | 'failed', message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'PlatformInitError';
    this.code = code;
  }
}
