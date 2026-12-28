/**
 * VK ads-only commerce composition (selected by the `@commerce` Vite alias
 * only for `GAMEKIT_PLATFORM=vk`).
 *
 * - VK Payments (order box + server `get_item` / `order_status_change` with
 *   signature checks) are a separate server-backed contour (ADR 0012). This
 *   runtime therefore passes NO purchases port to `CommerceController`: there
 *   is no catalog, restore, purchase or consume call and the storefront
 *   renders only the rewarded section.
 * - The only paid/rewarded action is an explicit rewarded-ad click:
 *   `VKWebAppShowNativeAds({ ad_format: 'reward' })` through `VkAdsAdapter`.
 *   VK Bridge exposes no separate "watched to the end" signal, so `completed`
 *   means `result: true` ("ad shown"). Only that outcome grants
 *   `rewarded_ad` = +15 premium crystals, recorded through
 *   `CareerStore.applyCommerceGrant` with idempotent transaction id
 *   `reward:<requestId>` (same convention and amount as Playgama's
 *   `rewarded_crystals` placement; VK Bridge has no placement parameter, the
 *   exported placement string is documentation parity only).
 * - `initialize()` is started by `start()` after `WarApp` awaited
 *   `platform.init()`/`VKWebAppInit`. It never rejects and never blocks boot:
 *   while it runs, or when it ends `failed`/`unavailable`, capabilities are
 *   false and the rewarded UI stays hidden. Opening the store after a
 *   failed/unavailable probe retries `initialize()` (VK may have preloaded
 *   materials by then); a ready adapter's `initialize()` is a no-op.
 * - Interstitial goes through the existing `notifyNaturalBreak()` hook and
 *   the same cooldown/menu gates as Playgama. Outcomes and errors are
 *   swallowed and never disturb returning to the menu.
 * - No VK consent API is invented: `VkAdsAdapter.initialize()` only calls
 *   `VKWebAppCheckNativeAds`.
 */

import { CommerceController, DEFAULT_INTERSTITIAL_COOLDOWN_MS } from './commerce-controller';
import type { CommerceCreateOptions, CreateWarCommerce, WarCommerce } from './commerce-types';
import { createVkAds } from '../platform/vk/vk-ads-factory';
import type { VkAdsBridge } from '../platform/vk/vk-ads-factory';
import type { AdsPort } from '../platform/contracts/commerce';

/**
 * Rewarded configuration for VK. The placement/product id/amount mirror the
 * Playgama rewarded configuration so the ledger sees the same product and
 * reward; `placement` is not sent to VK Bridge.
 */
export const VK_REWARDED_AD = Object.freeze({
  placement: 'rewarded_crystals',
  productId: 'rewarded_ad',
  amount: 15,
});

export interface VkRewardedAdConfig {
  readonly placement: string;
  readonly productId: string;
  readonly amount: number;
}

/** Ads port surface used by this composition (VkAdsAdapter implements it). */
export type VkAdsRuntimePort = AdsPort & {
  initialize(): Promise<void>;
  dispose?(): void;
};

/** Test seams; production uses the factory's official Bridge and constants above. */
export interface VkCommerceRuntimeOverrides {
  /** Fully injected ads port (fake adapter); overrides `bridge` when both are set. */
  readonly ads?: VkAdsRuntimePort;
  /** Fake bridge for the real `VkAdsAdapter` created by the VK ads factory. */
  readonly bridge?: VkAdsBridge | null;
  readonly rewarded?: VkRewardedAdConfig;
  readonly createRequestId?: () => string;
  readonly isSafeToShowRewarded?: () => boolean;
  readonly isSafeToShowInterstitial?: () => boolean;
  readonly interstitialCooldownMs?: number;
  readonly now?: () => number;
  readonly onAdActivity?: (active: boolean) => void;
}

export function createVkCommerce(
  options: CommerceCreateOptions,
  overrides: VkCommerceRuntimeOverrides = {},
): WarCommerce {
  // Banners are not part of this slice: bannerEnabled:false keeps the
  // adapter honest (status unavailable when VK confirms no fullscreen format).
  const ads: VkAdsRuntimePort =
    overrides.ads ?? createVkAds({ bridge: overrides.bridge, bannerEnabled: false });
  const rewarded = overrides.rewarded ?? VK_REWARDED_AD;
  const safeToShow = overrides.isSafeToShowRewarded ?? options.isSafeToShowRewarded;
  const safeToShowInterstitial = overrides.isSafeToShowInterstitial ?? options.isSafeToShowInterstitial;
  const onAdActivity = overrides.onAdActivity ?? options.onAdActivity;
  const controller = new CommerceController({
    ads,
    career: options.career,
    // No grantMap/products: omission is intentional (no purchases port).
    rewarded: { productId: rewarded.productId, amount: rewarded.amount },
    ...(overrides.createRequestId !== undefined ? { createRequestId: overrides.createRequestId } : {}),
    ...(safeToShow !== undefined ? { isSafeToShowRewarded: safeToShow } : {}),
    ...(safeToShowInterstitial !== undefined ? { isSafeToShowInterstitial: safeToShowInterstitial } : {}),
    interstitialCooldownMs: overrides.interstitialCooldownMs ?? DEFAULT_INTERSTITIAL_COOLDOWN_MS,
    ...(overrides.now !== undefined ? { now: overrides.now } : {}),
    ...(onAdActivity !== undefined ? { onAdActivity } : {}),
    onDispose: () => {
      ads.dispose?.();
    },
  });
  let disposed = false;
  let startPromise: Promise<void> | null = null;
  let controllerStarted = false;

  /**
   * Runs (or shares) one ads capability probe, then starts the controller the
   * first time. Never rejects: optional ads must not break boot or opening
   * the store. A repeated call after `failed`/`unavailable` retries the probe
   * (the adapter supports that); a ready adapter resolves immediately.
   */
  const begin = (): Promise<void> => {
    if (disposed) return Promise.resolve();
    if (startPromise !== null) return startPromise;
    const task = (async () => {
      try {
        await ads.initialize();
      } catch {
        // VkAdsAdapter.initialize never rejects; an injected port must not break boot either.
      }
      if (disposed) return;
      const retry = controllerStarted;
      try {
        await controller.start();
      } catch {
        // Optional commerce must not break the game boot or opening the store.
      }
      controllerStarted = true;
      // `start()` emits only on the first call; on a retry the view must be
      // refreshed once the capability probe changed the ads status.
      if (retry && !disposed) controller.refresh();
    })();
    startPromise = task;
    const clear = (): void => {
      if (startPromise === task) startPromise = null;
    };
    void task.then(clear, clear);
    return task;
  };

  return {
    ui: {
      view: () => controller.view(),
      subscribe: (listener) => controller.subscribe(listener),
      open: () => {
        if (disposed) return;
        // Ready → no-op probe + refresh; failed/unavailable → deliberate retry.
        void begin().then(() => {
          if (!disposed) controller.open();
        });
      },
      buy: (productId) => controller.buy(productId),
      watchRewarded: () => controller.watchRewarded(),
    },
    start: begin,
    notifyNaturalBreak: () => {
      if (disposed) return;
      controller.notifyNaturalBreak();
    },
    dispose: () => {
      if (disposed) return;
      disposed = true;
      controller.dispose();
    },
  };
}

/** Build-time entry selected for the VK artifact through the `@commerce` alias. */
export const createWarCommerce: CreateWarCommerce = (options) => createVkCommerce(options);
