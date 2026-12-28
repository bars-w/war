/**
 * Playgama commerce composition (selected by the `@commerce` Vite alias only
 * for GAMEKIT_PLATFORM=playgama). The platform adapter already awaited
 * `bridge.initialize()` before WarApp calls this factory.
 *
 * Real SKU ids, placements and reward numbers live here as composition
 * configuration. Prices/titles always come from the SDK catalog; adapter
 * classes contain no product ids. The provisional ids below must exist in the
 * Playgama developer cabinet before real payments/ads can succeed.
 */
import { CommerceController, DEFAULT_INTERSTITIAL_COOLDOWN_MS } from './commerce-controller';
import type { CommerceCreateOptions, CreateWarCommerce, WarCommerce } from './commerce-types';
import {
  createPlaygamaCommerce,
  officialPlaygamaCommerceBridge,
} from '../platform/playgama/commerce-factory';
import type { PlaygamaCommerceBridge } from '../platform/playgama/commerce-factory';
import type { PlaygamaGrantMap } from '../platform/playgama/playgama-payments-adapter';
import type { CommerceView } from '../ui/components/ui.types';

/**
 * Provisional Playgama catalog ids: create matching products in the Playgama
 * cabinet (or edit this map). Values are grants, never prices.
 */
export const PLAYGAMA_GRANT_MAP: PlaygamaGrantMap = Object.freeze({
  crystals_80: Object.freeze({ kind: 'consumable', currency: 'premium', amount: 80 }),
  crystals_240: Object.freeze({ kind: 'consumable', currency: 'premium', amount: 240 }),
  crystals_600: Object.freeze({ kind: 'consumable', currency: 'premium', amount: 600 }),
  paint_polar_night: Object.freeze({ kind: 'entitlement', entitlementId: 'paint:polar_night' }),
});

/** Provisional rewarded placement and +15 crystals for one confirmed completion. */
export const PLAYGAMA_REWARDED_AD = Object.freeze({
  placement: 'rewarded_crystals',
  productId: 'rewarded_ad',
  amount: 15,
});

export interface PlaygamaCommerceRewardedConfig {
  readonly placement: string;
  readonly productId: string;
  readonly amount: number;
}

/** Test seams; production uses the official Bridge and the constants above. */
export interface PlaygamaCommerceRuntimeOverrides {
  readonly bridge?: PlaygamaCommerceBridge | null;
  readonly grantMap?: PlaygamaGrantMap;
  readonly rewarded?: PlaygamaCommerceRewardedConfig;
  readonly createRequestId?: () => string;
  readonly isSafeToShowRewarded?: () => boolean;
  readonly isSafeToShowInterstitial?: () => boolean;
  readonly interstitialCooldownMs?: number;
  readonly now?: () => number;
  readonly onAdActivity?: (active: boolean) => void;
}

const EMPTY_VIEW: CommerceView = {
  visible: false,
  status: 'unavailable',
  purchasesAvailable: false,
  catalog: 'unavailable',
  products: [],
  rewarded: null,
  notice: null,
  restoring: false,
  balance: 0,
};

function unavailableRuntime(): WarCommerce {
  return {
    ui: {
      view: () => EMPTY_VIEW,
      subscribe: () => () => {},
      open: () => {},
      buy: () => {},
      watchRewarded: () => {},
    },
    start: () => Promise.resolve(),
    notifyNaturalBreak: () => {},
    dispose: () => {},
  };
}

export function createPlaygamaCommerceRuntime(
  options: CommerceCreateOptions,
  overrides: PlaygamaCommerceRuntimeOverrides = {},
): WarCommerce {
  const bridge = overrides.bridge === undefined ? officialPlaygamaCommerceBridge() : overrides.bridge;
  if (bridge === null) return unavailableRuntime();
  const grantMap = overrides.grantMap ?? PLAYGAMA_GRANT_MAP;
  const rewarded = overrides.rewarded ?? PLAYGAMA_REWARDED_AD;
  const { ads, payments } = createPlaygamaCommerce({
    bridge,
    grantMap,
    ads: { placements: { rewarded: rewarded.placement } },
  });
  const safeToShow = overrides.isSafeToShowRewarded ?? options.isSafeToShowRewarded;
  const safeToShowInterstitial = overrides.isSafeToShowInterstitial ?? options.isSafeToShowInterstitial;
  const onAdActivity = overrides.onAdActivity ?? options.onAdActivity;
  const controller = new CommerceController({
    ads,
    purchases: payments,
    career: options.career,
    grantMap,
    rewarded: { productId: rewarded.productId, amount: rewarded.amount },
    ...(overrides.createRequestId !== undefined ? { createRequestId: overrides.createRequestId } : {}),
    ...(safeToShow !== undefined ? { isSafeToShowRewarded: safeToShow } : {}),
    ...(safeToShowInterstitial !== undefined ? { isSafeToShowInterstitial: safeToShowInterstitial } : {}),
    interstitialCooldownMs: overrides.interstitialCooldownMs ?? DEFAULT_INTERSTITIAL_COOLDOWN_MS,
    ...(overrides.now !== undefined ? { now: overrides.now } : {}),
    ...(onAdActivity !== undefined ? { onAdActivity } : {}),
    onDispose: () => {
      try {
        ads.dispose();
      } finally {
        try {
          payments.dispose();
        } catch {
          // Adapter disposal must not break teardown.
        }
      }
    },
  });
  let disposed = false;
  let begin: Promise<void> | null = null;
  const beginInit = (): Promise<void> => {
    if (begin !== null) return begin;
    begin = (async () => {
      try {
        await Promise.all([ads.initialize(), payments.initialize()]);
        if (disposed) return;
        await controller.start();
      } catch {
        // Optional services must never break game boot; the storefront hides itself.
      }
    })();
    return begin;
  };
  return {
    ui: {
      view: () => controller.view(),
      subscribe: (listener) => controller.subscribe(listener),
      open: () => {
        if (disposed) return;
        if (begin === null) {
          void beginInit();
          return;
        }
        void begin.then(() => {
          if (!disposed) controller.open();
        });
      },
      buy: (productId) => controller.buy(productId),
      watchRewarded: () => controller.watchRewarded(),
    },
    start: beginInit,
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

/** Build-time entry selected for the Playgama artifact through the `@commerce` alias. */
export const createWarCommerce: CreateWarCommerce = (options) => createPlaygamaCommerceRuntime(options);
