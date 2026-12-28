/**
 * VK commerce composition (selected by the `@commerce` Vite alias only for
 * `GAMEKIT_PLATFORM=vk`): rewarded/interstitial ads plus optional VK Payments.
 *
 * - Ads: `VkAdsAdapter` (ADR 0012). Rewarded works exactly as before; the
 *   only paid/rewarded ad action remains an explicit rewarded click.
 * - Payments (ADR 0017 server contour, ADR 0019 client adapter): when an
 *   own-server origin and an in-memory session-token provider are supplied by
 *   WarApp (shared with the own-server online driver), the composition passes
 *   `VkPaymentsAdapter` as the optional purchases port. Products, prices and
 *   grants come only from the server catalog; grants are applied to the local
 *   profile only after the authenticated server inventory confirms a
 *   chargeable order (idempotent `vk-order-<orderId>`). Client order-box
 *   success never grants anything. Without a server/token provider, or while
 *   the catalog is unavailable, purchases stay absent/unavailable and the
 *   storefront falls back to the ads-only rewarded block (no fake products).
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
import type { AdsPort, PurchasesPort } from '../platform/contracts/commerce';
import type { CommerceGrantSpec } from '../features/monetization/commerce-config';
import { createVkPayments } from '../platform/vk/vk-payments-factory';
import type { VkPaymentsBridge, VkPaymentsFetch, VkPaymentsGrant } from '../platform/vk/vk-payments-factory';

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

/** Purchases surface used by this composition (VkPaymentsAdapter implements it). */
export type VkPaymentsRuntimePort = PurchasesPort & {
  initialize(): Promise<void>;
  dispose?(): void;
  /** Catalog grants (itemId → normalized server grant) for dynamic grantMap. */
  catalogGrants?(): ReadonlyMap<string, VkPaymentsGrant>;
};

/** Test seams; production uses the factory's official Bridge and constants above. */
export interface VkCommerceRuntimeOverrides {
  /** Fully injected ads port (fake adapter); overrides `bridge` when both are set. */
  readonly ads?: VkAdsRuntimePort;
  /** Fake bridge for the real `VkAdsAdapter` created by the VK ads factory. */
  readonly bridge?: VkAdsBridge | null;
  /** Fully injected payments port; `null` disables payments even if serverUrl/token exist. */
  readonly payments?: VkPaymentsRuntimePort | null;
  /** Fake order-box bridge for the real `VkPaymentsAdapter` created by the factory. */
  readonly paymentsBridge?: VkPaymentsBridge | null;
  /** Fake fetch for the real `VkPaymentsAdapter` (catalog/inventory GETs). */
  readonly paymentsFetch?: VkPaymentsFetch;
  /** Deterministic polling delays (production defaults: [0, 400, 800, 1500, 2500] ms). */
  readonly paymentsPollDelaysMs?: readonly number[];
  /** Own-server origin override (otherwise taken from CommerceCreateOptions.serverUrl). */
  readonly serverUrl?: string | null;
  /** Session token provider override (otherwise CommerceCreateOptions.getSessionToken). */
  readonly getSessionToken?: () => Promise<string | null> | string | null;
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
  const payments: VkPaymentsRuntimePort | null =
    overrides.payments !== undefined
      ? overrides.payments
      : (() => {
          const serverUrl =
            overrides.serverUrl !== undefined ? overrides.serverUrl : (options.serverUrl ?? null);
          const tokenProvider = overrides.getSessionToken ?? options.getSessionToken;
          if (serverUrl === null || serverUrl.trim().length === 0 || tokenProvider === undefined) {
            return null;
          }
          return createVkPayments({
            api: { baseUrl: serverUrl, getAccessToken: tokenProvider },
            ...(overrides.paymentsBridge !== undefined ? { bridge: overrides.paymentsBridge } : {}),
            ...(overrides.paymentsFetch !== undefined ? { fetch: overrides.paymentsFetch } : {}),
            ...(overrides.paymentsPollDelaysMs !== undefined
              ? { pollDelaysMs: overrides.paymentsPollDelaysMs }
              : {}),
            ...(overrides.now !== undefined ? { now: overrides.now } : {}),
          });
        })();
  // Mutable map shared with CommerceController: filled from the validated
  // server catalog after payments.initialize() and before controller.start().
  const grantMap: Record<string, CommerceGrantSpec> = {};
  const syncGrantMap = (): void => {
    for (const key of Object.keys(grantMap)) delete grantMap[key];
    const grants = payments?.catalogGrants?.();
    if (grants === undefined) return;
    for (const [productId, grant] of grants) {
      grantMap[productId] =
        grant.kind === 'entitlement'
          ? { kind: 'entitlement', entitlementId: grant.entitlementId }
          : { kind: 'consumable', currency: 'premium', amount: grant.amount };
    }
  };
  const rewarded = overrides.rewarded ?? VK_REWARDED_AD;
  const safeToShow = overrides.isSafeToShowRewarded ?? options.isSafeToShowRewarded;
  const safeToShowInterstitial = overrides.isSafeToShowInterstitial ?? options.isSafeToShowInterstitial;
  const onAdActivity = overrides.onAdActivity ?? options.onAdActivity;
  const controller = new CommerceController({
    ads,
    ...(payments !== null ? { purchases: payments } : {}),
    career: options.career,
    ...(payments !== null ? { grantMap } : {}),
    rewarded: { productId: rewarded.productId, amount: rewarded.amount },
    ...(overrides.createRequestId !== undefined ? { createRequestId: overrides.createRequestId } : {}),
    ...(safeToShow !== undefined ? { isSafeToShowRewarded: safeToShow } : {}),
    ...(safeToShowInterstitial !== undefined ? { isSafeToShowInterstitial: safeToShowInterstitial } : {}),
    interstitialCooldownMs: overrides.interstitialCooldownMs ?? DEFAULT_INTERSTITIAL_COOLDOWN_MS,
    ...(overrides.now !== undefined ? { now: overrides.now } : {}),
    ...(onAdActivity !== undefined ? { onAdActivity } : {}),
    onDispose: () => {
      try {
        ads.dispose?.();
      } finally {
        try {
          payments?.dispose?.();
        } catch {
          // Adapter disposal must not break teardown.
        }
      }
    },
  });
  let disposed = false;
  let startPromise: Promise<void> | null = null;
  let controllerStarted = false;

  /** Resolves when the controller's catalog/restore attempt triggered by open() settles (bounded). */
  const settleStore = (): Promise<void> => {
    if (payments === null || payments.status !== 'ready') return Promise.resolve();
    const settled = (): boolean => {
      const view = controller.view();
      return view.catalog !== 'loading' && !view.restoring;
    };
    if (settled()) return Promise.resolve();
    return new Promise<void>((resolve) => {
      let finished = false;
      let timer: ReturnType<typeof setTimeout> | null = null;
      let unsubscribe: () => void = () => {};
      const finish = (): void => {
        if (finished) return;
        finished = true;
        unsubscribe();
        if (timer !== null) clearTimeout(timer);
        resolve();
      };
      unsubscribe = controller.subscribe(() => {
        if (settled()) finish();
      });
      timer = setTimeout(finish, 15_000);
      if (settled()) finish();
    });
  };

  /**
   * Runs (or shares) one ads capability probe, then starts the controller the
   * first time so rewarded/interstitial ads are usable even while the
   * payments catalog is still loading (or unavailable). Payments are optional:
   * their catalog load never blocks ads or the game boot. A repeated call
   * after `failed`/`unavailable` retries the respective probe (the adapters
   * support that); ready adapters resolve immediately.
   */
  const begin = (): Promise<void> => {
    if (disposed) return Promise.resolve();
    if (startPromise !== null) return startPromise;
    const task = (async () => {
      // 1. Ads first; controller start emits the rewarded UI without waiting
      //    for the own-server catalog/inventory requests.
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

      // 2. Payments catalog/inventory, optional and never blocking ads.
      if (payments !== null) {
        try {
          await payments.initialize();
        } catch {
          // Payments are optional: a disabled/failed catalog never blocks ads or boot.
        }
        if (disposed) return;
        syncGrantMap();
        if (payments.status === 'ready') {
          try {
            controller.open();
          } catch {
            // Optional purchases must not break the storefront or boot.
          }
          if (!disposed) controller.refresh();
          await settleStore();
        } else {
          controller.refresh();
        }
      }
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
      view: () => {
        const view = controller.view();
        // While payments are unavailable/disabled/failed, keep the compact
        // ads-only storefront (no catalog/purchase markup, no fake products).
        if (payments !== null && payments.status !== 'ready' && view.products.length === 0) {
          return { ...view, adsOnly: true };
        }
        return view;
      },
      subscribe: (listener) => controller.subscribe(listener),
      open: () => {
        if (disposed) return;
        // begin() opens/restores the store when payments are ready and retries
        // failed/unavailable probes; ready adapters resolve immediately.
        void begin();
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
