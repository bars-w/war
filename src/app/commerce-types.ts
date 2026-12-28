import type { CareerStorage, CareerStore } from '../features/career/career.store';
import type { HangarCommerce } from '../ui/components/ui.types';

/** Inputs supplied by WarApp to the platform-selected commerce composition. */
export interface CommerceCreateOptions {
  readonly career: CareerStore;
  /**
   * Platform storage owned by the app (already preloaded by `platform.init()`).
   * Android's ads-only composition uses it for the explicit ad-consent key;
   * VK/Playgama compositions do not need it.
   */
  readonly storage?: CareerStorage;
  /**
   * Own-server origin for authenticated platform payments (VK). Absent/null
   * when the server is not configured or the platform has no own-server payments.
   */
  readonly serverUrl?: string | null;
  /**
   * Returns the current own-server session token held in memory by the app
   * (VK: shared OnlineController session). The composition never persists or
   * logs it; without a provider VK purchases stay unavailable while ads work.
   */
  readonly getSessionToken?: () => Promise<string | null> | string | null;
  /** True only while the hangar menu is visible and not paused/loading. */
  readonly isSafeToShowRewarded?: () => boolean;
  /**
   * True only while the app is in the menu, not paused and not loading. The
   * natural-break interstitial is never requested outside this gate.
   */
  readonly isSafeToShowInterstitial?: () => boolean;
  /**
   * Called exactly once with `true` when a fullscreen ad starts and once with
   * `false` when it ends (any outcome, error or disposal). WarApp uses it to
   * temporarily suppress game audio without touching the user's mute setting.
   */
  readonly onAdActivity?: (active: boolean) => void;
}

/** Runtime owned by WarApp; `ui` is handed to the hangar storefront. */
export interface WarCommerce {
  readonly ui: HangarCommerce;
  /** Initializes platform adapters, loads the catalog and restores purchases. */
  start(): Promise<void>;
  /**
   * Natural break: a match has finished and the app is back in the menu.
   * Platform compositions may show a rate-limited interstitial; failures are
   * swallowed and must never delay or block returning to the menu.
   */
  notifyNaturalBreak?(): void;
  dispose(): void;
}

/**
 * Platform-selected commerce factory. Web selects a stub returning null, so
 * no commerce port, SDK or adapter can enter that artifact. Android selects
 * the isolated ads-only composition.
 */
export type CreateWarCommerce = (options: CommerceCreateOptions) => WarCommerce | null;
