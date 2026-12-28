import type { CareerStore } from '../features/career/career.store';
import type { HangarCommerce } from '../ui/components/ui.types';

/** Inputs supplied by WarApp to the platform-selected commerce composition. */
export interface CommerceCreateOptions {
  readonly career: CareerStore;
  /** True only while the hangar menu is visible and not paused/loading. */
  readonly isSafeToShowRewarded?: () => boolean;
}

/** Runtime owned by WarApp; `ui` is handed to the hangar storefront. */
export interface WarCommerce {
  readonly ui: HangarCommerce;
  /** Initializes platform adapters, loads the catalog and restores purchases. */
  start(): Promise<void>;
  dispose(): void;
}

/**
 * Platform-selected commerce factory. Web/VK select a stub returning null, so
 * no commerce port, SDK or adapter can enter those artifacts.
 */
export type CreateWarCommerce = (options: CommerceCreateOptions) => WarCommerce | null;
