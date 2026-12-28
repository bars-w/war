import { describe, expect, it } from 'vitest';
import type {
  AdsPort,
  BannerOutcome,
  PurchaseGrant,
  PurchaseOutcome,
  PurchasesPort,
  StoreProduct,
} from './commerce';

const ads: AdsPort = {
  status: 'ready',
  capabilities: () => ({ interstitial: true, rewarded: true, banner: false }),
  showInterstitial: (requestId) => Promise.resolve({ requestId, status: 'completed' }),
  showRewarded: (requestId) => Promise.resolve({ requestId, status: 'dismissed' }),
  showBanner: (): Promise<BannerOutcome> => Promise.resolve({ status: 'unavailable' }),
  hideBanner: () => Promise.resolve(),
};

const product: StoreProduct = {
  id: 'skin_selin_aurora',
  title: 'Полярное сияние',
  description: 'Косметический образ',
  price: '199 ₽',
  currencyCode: 'RUB',
};

const grant: PurchaseGrant = {
  kind: 'entitlement',
  productId: product.id,
  entitlementId: 'skin:selin:aurora',
  transactionId: 'order-1',
};

const purchases: PurchasesPort = {
  status: 'ready',
  capabilities: () => ({ catalog: true, purchase: true, restore: true, consume: false }),
  listProducts: () => Promise.resolve([product]),
  purchase: (): Promise<PurchaseOutcome> => Promise.resolve({ status: 'cancelled' }),
  restore: () => Promise.resolve([grant]),
  consume: () => Promise.resolve('not_applicable'),
};

describe('platform commerce contracts', () => {
  it('keep ads outcomes explicit and carry the request id', async () => {
    await expect(ads.showInterstitial('solo-result')).resolves.toEqual({
      requestId: 'solo-result',
      status: 'completed',
    });
    await expect(ads.showRewarded('double-reward')).resolves.toEqual({
      requestId: 'double-reward',
      status: 'dismissed',
    });
    expect(ads.capabilities().banner).toBe(false);
  });

  it('separate catalog, purchase, restore and consume operations', async () => {
    await expect(purchases.listProducts()).resolves.toEqual([product]);
    await expect(purchases.purchase(product.id)).resolves.toEqual({ status: 'cancelled' });
    await expect(purchases.restore()).resolves.toEqual([grant]);
    await expect(purchases.consume(grant)).resolves.toBe('not_applicable');
  });
});
