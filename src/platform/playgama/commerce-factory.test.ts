import { describe, expect, it } from 'vitest';
import { createPlaygamaCommerce } from './commerce-factory';
import { PlaygamaAdsAdapter } from './playgama-ads-adapter';
import type { PlaygamaAdvertisementApi } from './playgama-ads-adapter';
import { PlaygamaPaymentsAdapter } from './playgama-payments-adapter';
import type { PlaygamaPaymentsApi } from './playgama-payments-adapter';

function createAdvertisement(): PlaygamaAdvertisementApi {
  return {
    isInterstitialSupported: true,
    isRewardedSupported: false,
    isBannerSupported: false,
    interstitialState: 'closed',
    rewardedState: 'closed',
    bannerState: 'hidden',
    on: () => {},
    off: () => {},
    showInterstitial: () => {},
    showRewarded: () => {},
    showBanner: () => {},
    hideBanner: () => {},
  };
}

function createPayments(isSupported = true): PlaygamaPaymentsApi {
  return {
    isSupported,
    getCatalog: () => Promise.resolve([]),
    purchase: () => Promise.reject(new Error('not called')),
    getPurchases: () => Promise.resolve([]),
    consumePurchase: (id) => Promise.resolve({ id }),
  };
}

describe('createPlaygamaCommerce', () => {
  it('constructs both port implementations over one injected bridge without initializing them', async () => {
    const commerce = createPlaygamaCommerce({
      bridge: { advertisement: createAdvertisement(), payments: createPayments() },
      grantMap: { fixture_sku: { kind: 'entitlement', entitlementId: 'fixture:entitlement' } },
      ads: { placements: { interstitial: 'fixture_placement' } },
    });

    expect(commerce.ads).toBeInstanceOf(PlaygamaAdsAdapter);
    expect(commerce.payments).toBeInstanceOf(PlaygamaPaymentsAdapter);
    expect(commerce.ads.status).toBe('unavailable');
    expect(commerce.payments.status).toBe('unavailable');

    await Promise.all([commerce.ads.initialize(), commerce.payments.initialize()]);
    expect(commerce.ads.status).toBe('ready');
    expect(commerce.ads.capabilities()).toEqual({ interstitial: true, rewarded: false, banner: false });
    expect(commerce.payments.status).toBe('ready');
    expect(commerce.payments.capabilities()).toEqual({
      catalog: true,
      purchase: true,
      restore: true,
      consume: true,
    });

    commerce.ads.dispose();
    commerce.payments.dispose();
    expect(commerce.ads.status).toBe('unavailable');
    expect(commerce.payments.status).toBe('unavailable');
  });

  it('reports unsupported payments honestly through the factory', async () => {
    const commerce = createPlaygamaCommerce({
      bridge: { advertisement: createAdvertisement(), payments: createPayments(false) },
      grantMap: { fixture_sku: { kind: 'entitlement', entitlementId: 'fixture:entitlement' } },
    });
    await commerce.payments.initialize();
    expect(commerce.payments.status).toBe('unavailable');
    expect(commerce.payments.capabilities()).toEqual({
      catalog: false,
      purchase: false,
      restore: false,
      consume: false,
    });
    await expect(commerce.payments.listProducts()).resolves.toEqual([]);
    await expect(commerce.payments.purchase('fixture_sku')).resolves.toEqual({
      status: 'unavailable',
      errorCode: 'unsupported',
    });
  });
});
