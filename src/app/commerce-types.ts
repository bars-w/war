import type { CareerStore } from '../features/career/career.store';
import type { HangarCommerce } from '../ui/components/ui.types';

/** Inputs supplied by WarApp to the platform-selected commerce composition. */
export interface CommerceCreateOptions {
  readonly career: CareerStore;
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
 * Platform-selected commerce factory. Web/Android select a stub returning
 * null, so no commerce port, SDK or adapter can enter those artifacts.
 */
export type CreateWarCommerce = (options: CommerceCreateOptions) => WarCommerce | null;
