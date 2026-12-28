import { describe, expect, it, vi } from 'vitest';
import { CareerStore } from '../features/career/career.store';
import type { CareerStorage } from '../features/career/career.store';
import type { CommerceGrantMap } from '../features/monetization/commerce-config';
import type {
  AdCapabilities,
  AdOutcome,
  AdsPort,
  BannerOutcome,
  ConsumeStatus,
  PurchaseCapabilities,
  PurchaseGrant,
  PurchaseOutcome,
  PurchasesPort,
  ServiceStatus,
  StoreProduct,
} from '../platform/contracts/commerce';
import { CommerceController } from './commerce-controller';

const NOW = Date.UTC(2026, 11, 28, 12, 0, 0);
const grantMap: CommerceGrantMap = {
  crystals_80: { kind: 'consumable', currency: 'premium', amount: 80 },
  paint_polar_night: { kind: 'entitlement', entitlementId: 'paint:polar_night' },
};
const rewarded = { productId: 'rewarded_ad', amount: 15 };
const catalog: StoreProduct[] = [
  {
    id: 'crystals_80',
    title: 'Набор 80',
    description: 'Кристаллы для косметики',
    price: '99',
    currencyCode: 'RUB',
  },
  {
    id: 'paint_polar_night',
    title: 'Полярная ночь',
    description: 'Косметическая окраска',
    price: '199',
    currencyCode: 'RUB',
  },
  { id: 'unknown_sku', title: 'Чужой товар', description: '', price: '1', currencyCode: 'RUB' },
];

class MemoryStorage implements CareerStorage {
  readonly data = new Map<string, string>();
  getItem(key: string): string | null {
    return this.data.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.data.set(key, value);
  }
}

class FakePurchases implements PurchasesPort {
  status: ServiceStatus = 'ready';
  caps: PurchaseCapabilities = { catalog: true, purchase: true, restore: true, consume: true };
  products: readonly StoreProduct[] = catalog;
  listImpl: (() => Promise<readonly StoreProduct[]>) | null = null;
  purchaseImpl: (productId: string) => Promise<PurchaseOutcome> = () =>
    Promise.resolve({ status: 'failed', errorCode: 'unconfigured' });
  restoreImpl: () => Promise<readonly PurchaseGrant[]> = () => Promise.resolve([]);
  consumeImpl: (grant: PurchaseGrant) => Promise<ConsumeStatus> = () => Promise.resolve('consumed');
  readonly listCalls: number[] = [];
  readonly purchaseCalls: string[] = [];
  readonly restoreCalls: number[] = [];
  readonly consumeCalls: PurchaseGrant[] = [];

  capabilities(): PurchaseCapabilities {
    return this.caps;
  }
  listProducts(): Promise<readonly StoreProduct[]> {
    this.listCalls.push(1);
    return this.listImpl ? this.listImpl() : Promise.resolve(this.products);
  }
  purchase(productId: string): Promise<PurchaseOutcome> {
    this.purchaseCalls.push(productId);
    return this.purchaseImpl(productId);
  }
  restore(): Promise<readonly PurchaseGrant[]> {
    this.restoreCalls.push(1);
    return this.restoreImpl();
  }
  consume(grant: PurchaseGrant): Promise<ConsumeStatus> {
    this.consumeCalls.push(grant);
    return this.consumeImpl(grant);
  }
}

class FakeAds implements AdsPort {
  status: ServiceStatus = 'ready';
  caps: AdCapabilities = { interstitial: true, rewarded: true, banner: false };
  rewardedImpl: (requestId: string) => Promise<AdOutcome> = (requestId) =>
    Promise.resolve({ requestId, status: 'completed' });
  readonly rewardedCalls: string[] = [];
  readonly interstitialCalls: string[] = [];

  capabilities(): AdCapabilities {
    return this.caps;
  }
  showInterstitial(requestId: string): Promise<AdOutcome> {
    this.interstitialCalls.push(requestId);
    return Promise.resolve({ requestId, status: 'unavailable' });
  }
  showRewarded(requestId: string): Promise<AdOutcome> {
    this.rewardedCalls.push(requestId);
    return this.rewardedImpl(requestId);
  }
  showBanner(): Promise<BannerOutcome> {
    return Promise.resolve({ status: 'unavailable' });
  }
  hideBanner(): Promise<void> {
    return Promise.resolve();
  }
}

interface Deferred<T> {
  readonly promise: Promise<T>;
  resolve(value: T): void;
  reject(reason?: unknown): void;
}
function deferred<T>(): Deferred<T> {
  let resolve: (value: T) => void = () => {};
  let reject: (reason?: unknown) => void = () => {};
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function flush(): Promise<void> {
  for (let index = 0; index < 12; index += 1) await Promise.resolve();
}

function setup(
  overrides: {
    purchases?: FakePurchases;
    ads?: FakeAds;
    career?: CareerStore;
    storage?: MemoryStorage;
    ids?: string[];
    safe?: () => boolean;
    onDispose?: () => void;
  } = {},
) {
  const storage = overrides.storage ?? new MemoryStorage();
  const career = overrides.career ?? new CareerStore(storage, { now: () => NOW });
  const purchases = overrides.purchases ?? new FakePurchases();
  const ads = overrides.ads ?? new FakeAds();
  const ids = overrides.ids ? [...overrides.ids] : ['req-1', 'req-2', 'req-3', 'req-4', 'req-5'];
  let nextId = 0;
  const controller = new CommerceController({
    ads,
    purchases,
    career,
    grantMap,
    rewarded,
    createRequestId: () => ids[Math.min(nextId++, ids.length - 1)] ?? 'req-fallback',
    ...(overrides.safe ? { isSafeToShowRewarded: overrides.safe } : {}),
    ...(overrides.onDispose ? { onDispose: overrides.onDispose } : {}),
  });
  return { storage, career, purchases, ads, controller };
}

const bought80 = (transactionId: string): PurchaseOutcome => ({
  status: 'purchased',
  grant: {
    kind: 'consumable',
    productId: 'crystals_80',
    currency: 'premium',
    amount: 80,
    transactionId,
  },
});

describe('CommerceController catalog and purchases', () => {
  it('loads SDK catalog products, filters unknown SKUs and never calls purchase/ads on start', async () => {
    const { controller, purchases, ads, career } = setup();
    expect(controller.view().visible).toBe(false);
    const started = controller.start();
    await started;
    expect(purchases.listCalls).toHaveLength(1);
    expect(purchases.restoreCalls).toHaveLength(1);
    expect(purchases.purchaseCalls).toEqual([]);
    expect(ads.rewardedCalls).toEqual([]);
    expect(purchases.consumeCalls).toEqual([]);
    const view = controller.view();
    expect(view.visible).toBe(true);
    expect(view.status).toBe('ready');
    expect(view.catalog).toBe('ready');
    expect(view.products.map((item) => item.id)).toEqual(['crystals_80', 'paint_polar_night']);
    expect(view.products[0]).toMatchObject({
      title: 'Набор 80',
      price: '99',
      currencyCode: 'RUB',
      kind: 'consumable',
      benefit: '+80 ◆',
      canBuy: true,
      owned: false,
      busy: false,
    });
    expect(view.rewarded).toEqual({ amount: 15, busy: false, canWatch: true });
    expect(view.balance).toBe(0);
    expect(career.view.meta.crystals).toBe(0);
  });

  it('credits a confirmed premium purchase once, consumes it and refreshes wallet/buttons', async () => {
    const { controller, purchases, career } = setup();
    await controller.start();
    purchases.purchaseImpl = (productId) =>
      Promise.resolve(productId === 'crystals_80' ? bought80('tx-1') : { status: 'failed' });
    controller.buy('crystals_80');
    const busyView = controller.view();
    expect(busyView.products.find((item) => item.id === 'crystals_80')).toMatchObject({
      busy: true,
      canBuy: false,
    });
    expect(busyView.notice).toEqual({ tone: 'busy', message: 'Покупка обрабатывается…' });
    await flush();
    expect(purchases.purchaseCalls).toEqual(['crystals_80']);
    expect(career.view.meta.crystals).toBe(80);
    expect(career.view.commerce?.transactions).toHaveLength(1);
    expect(purchases.consumeCalls).toHaveLength(1);
    expect(purchases.consumeCalls[0]?.transactionId).toBe('tx-1');
    const done = controller.view();
    expect(done.balance).toBe(80);
    expect(done.products[0]).toMatchObject({ busy: false, canBuy: true });
    expect(done.notice).toEqual({ tone: 'success', message: 'Начислено +80 ◆.' });

    purchases.purchaseImpl = () => Promise.resolve(bought80('tx-2'));
    controller.buy('crystals_80');
    await flush();
    expect(career.view.meta.crystals).toBe(160);
    expect(career.view.commerce?.transactions).toHaveLength(2);
  });

  it('shows safe statuses and never credits on pending/cancelled/failed/unavailable outcomes', async () => {
    const { controller, purchases, career } = setup();
    await controller.start();
    const cases: Array<{ outcome: PurchaseOutcome; tone: string; text: string }> = [
      {
        outcome: { status: 'pending', errorCode: 'sdk_pending' },
        tone: 'info',
        text: 'Оплата ещё обрабатывается',
      },
      {
        outcome: { status: 'cancelled', errorCode: 'sdk_cancelled' },
        tone: 'info',
        text: 'Покупка отменена',
      },
      {
        outcome: { status: 'unavailable', errorCode: 'unsupported' },
        tone: 'info',
        text: 'Покупки сейчас недоступны',
      },
      {
        outcome: { status: 'failed', errorCode: 'purchase_failed' },
        tone: 'error',
        text: 'Покупка не подтверждена',
      },
      {
        outcome: { status: 'failed', errorCode: 'missing_transaction_id' },
        tone: 'error',
        text: 'идентификатор покупки',
      },
      {
        outcome: { status: 'failed', errorCode: 'busy' },
        tone: 'error',
        text: 'Повторите через несколько секунд',
      },
    ];
    for (const testCase of cases) {
      purchases.purchaseImpl = () => Promise.resolve(testCase.outcome);
      controller.buy('crystals_80');
      await flush();
      expect(career.view.meta.crystals).toBe(0);
      expect(career.view.commerce).toBeUndefined();
      expect(purchases.consumeCalls).toHaveLength(0);
      const view = controller.view();
      expect(view.notice?.tone).toBe(testCase.tone);
      expect(view.notice?.message).toContain(testCase.text);
      expect(view.products[0]).toMatchObject({ busy: false, canBuy: true });
    }
  });

  it('rejects unknown products, mismatched grants and concurrent duplicate clicks', async () => {
    const { controller, purchases, career, ads } = setup();
    await controller.start();
    controller.buy('unknown_sku');
    controller.buy('crystals_80');
    expect(purchases.purchaseCalls).not.toContain('unknown_sku');
    // The second call happened while the first op was busy only if it started synchronously;
    // ensure a fresh controller for deterministic concurrency below.
    await flush();
    expect(purchases.purchaseCalls.filter((id) => id === 'crystals_80').length).toBeLessThanOrEqual(1);

    const mismatch = setup();
    await mismatch.controller.start();
    mismatch.purchases.purchaseImpl = () =>
      Promise.resolve({
        status: 'purchased',
        grant: {
          kind: 'consumable',
          productId: 'crystals_80',
          currency: 'premium',
          amount: 9999,
          transactionId: 'tx-bad',
        },
      });
    mismatch.controller.buy('crystals_80');
    await flush();
    expect(mismatch.career.view.meta.crystals).toBe(0);
    expect(mismatch.purchases.consumeCalls).toHaveLength(0);
    expect(mismatch.controller.view().notice?.tone).toBe('error');
    expect(mismatch.ads.rewardedCalls).toEqual([]);
    expect(career.view.meta.crystals).toBe(0);
    expect(ads.rewardedCalls).toEqual([]);

    const pending = deferred<PurchaseOutcome>();
    const concurrent = setup();
    await concurrent.controller.start();
    concurrent.purchases.purchaseImpl = () => pending.promise;
    concurrent.controller.buy('crystals_80');
    concurrent.controller.buy('crystals_80');
    expect(concurrent.purchases.purchaseCalls).toHaveLength(1);
    pending.resolve(bought80('tx-pending'));
    await flush();
    expect(concurrent.career.view.meta.crystals).toBe(80);
    expect(concurrent.purchases.consumeCalls).toHaveLength(1);
  });

  it('grants a permanent cosmetic entitlement and disables its buy button once owned', async () => {
    const { controller, purchases, career } = setup();
    await controller.start();
    purchases.purchaseImpl = () =>
      Promise.resolve({
        status: 'purchased',
        grant: {
          kind: 'entitlement',
          productId: 'paint_polar_night',
          entitlementId: 'paint:polar_night',
          transactionId: 'tx-paint',
        },
      });
    controller.buy('paint_polar_night');
    await flush();
    expect(career.view.owned).toContain(10);
    expect(career.view.commerce?.ownedEntitlements).toEqual(['paint:polar_night']);
    const item = controller.view().products.find((product) => product.id === 'paint_polar_night');
    expect(item).toMatchObject({ kind: 'entitlement', owned: true, canBuy: false });
    expect(controller.view().notice).toEqual({
      tone: 'success',
      message: 'Окраска «Полярная ночь» добавлена в коллекцию.',
    });
    expect(purchases.consumeCalls).toHaveLength(0);
    // Owned entitlement button is disabled in the controller; even a forced
    // call cannot reach the adapter because the purchase guard only allows UI
    // actions for products, not because fake port is blocked here.
  });

  it('restores paid entitlements and consumables on start and idempotently on store open', async () => {
    const restoreGrants: PurchaseGrant[] = [
      {
        kind: 'consumable',
        productId: 'crystals_80',
        currency: 'premium',
        amount: 80,
        transactionId: 'restore-tx-1',
      },
      {
        kind: 'entitlement',
        productId: 'paint_polar_night',
        entitlementId: 'paint:polar_night',
        transactionId: 'restore-tx-2',
      },
    ];
    const { controller, purchases, career } = setup();
    purchases.restoreImpl = () => Promise.resolve(restoreGrants);
    await controller.start();
    expect(career.view.meta.crystals).toBe(80);
    expect(career.view.owned).toContain(10);
    expect(career.view.commerce?.transactions).toHaveLength(2);
    expect(purchases.consumeCalls.map((grant) => grant.transactionId)).toEqual(['restore-tx-1']);
    expect(controller.view().notice).toEqual({ tone: 'success', message: 'Восстановлено покупок: 2.' });

    controller.open();
    await flush();
    expect(purchases.restoreCalls.length).toBeGreaterThanOrEqual(2);
    expect(career.view.meta.crystals).toBe(80);
    expect(career.view.owned.filter((id) => id === 10)).toHaveLength(1);
    expect(career.view.commerce?.transactions).toHaveLength(2);

    // A reloaded store replays the same platform grants without double-crediting.
    const storage = new MemoryStorage();
    const first = setup({ storage });
    first.purchases.restoreImpl = () => Promise.resolve(restoreGrants);
    await first.controller.start();
    first.controller.dispose();
    const reloaded = setup({ storage });
    reloaded.purchases.restoreImpl = () => Promise.resolve(restoreGrants);
    await reloaded.controller.start();
    expect(reloaded.career.view.meta.crystals).toBe(80);
    expect(reloaded.career.view.owned).toContain(10);
    expect(reloaded.career.view.commerce?.transactions).toHaveLength(2);
  });

  it('keeps catalog usable when restore fails and retries cleanly on open', async () => {
    const { controller, purchases, career } = setup();
    purchases.restoreImpl = () => Promise.reject(new Error('restore failed'));
    await controller.start();
    expect(controller.view().catalog).toBe('ready');
    expect(controller.view().products).toHaveLength(2);
    expect(controller.view().notice?.tone).toBe('error');
    expect(controller.view().notice?.message).toContain('Не удалось проверить ранее оформленные покупки');
    expect(career.view.meta.crystals).toBe(0);

    purchases.restoreImpl = () => Promise.resolve([bought80('retry-tx').grant as PurchaseGrant]);
    controller.open();
    await flush();
    expect(career.view.meta.crystals).toBe(80);
    expect(controller.view().notice).toEqual({ tone: 'success', message: 'Восстановлено покупок: 1.' });
  });

  it('turns catalog failure into an honest error state without crashing and retries on open', async () => {
    const { controller, purchases } = setup();
    let fail = true;
    purchases.listImpl = () => (fail ? Promise.reject(new Error('catalog down')) : Promise.resolve(catalog));
    await controller.start();
    const failed = controller.view();
    expect(failed.visible).toBe(true);
    expect(failed.catalog).toBe('error');
    expect(failed.products).toEqual([]);
    expect(failed.notice).toBeNull();
    expect(controller.view().rewarded?.canWatch).toBe(true);

    fail = false;
    controller.open();
    await flush();
    expect(controller.view().catalog).toBe('ready');
    expect(controller.view().products).toHaveLength(2);
  });

  it('keeps the storefront hidden when payments and ads are unsupported', async () => {
    const purchases = new FakePurchases();
    purchases.status = 'unavailable';
    purchases.caps = { catalog: false, purchase: false, restore: false, consume: false };
    const ads = new FakeAds();
    ads.status = 'unavailable';
    ads.caps = { interstitial: false, rewarded: false, banner: false };
    const { controller, career } = setup({ purchases, ads });
    await controller.start();
    const view = controller.view();
    expect(view.visible).toBe(false);
    expect(view.status).toBe('unavailable');
    expect(view.purchasesAvailable).toBe(false);
    expect(view.catalog).toBe('unavailable');
    expect(view.products).toEqual([]);
    expect(view.rewarded).toBeNull();
    expect(purchases.listCalls).toEqual([]);
    expect(purchases.restoreCalls).toEqual([]);
    controller.open();
    controller.buy('crystals_80');
    controller.watchRewarded();
    await flush();
    expect(purchases.purchaseCalls).toEqual([]);
    expect(ads.rewardedCalls).toEqual([]);
    expect(career.view.meta.crystals).toBe(0);
  });
});

describe('CommerceController rewarded ads', () => {
  it('grants +N once on confirmed completion with the matching request id and idempotent key', async () => {
    const { controller, ads, career } = setup({ ids: ['req-fixed'] });
    await controller.start();
    expect(ads.rewardedCalls).toEqual([]);
    ads.rewardedImpl = (requestId) => Promise.resolve({ requestId, status: 'completed' });
    controller.watchRewarded();
    expect(controller.view().rewarded).toMatchObject({ busy: true, canWatch: false });
    expect(controller.view().notice).toEqual({ tone: 'busy', message: 'Показ рекламы…' });
    await flush();
    expect(ads.rewardedCalls).toEqual(['req-fixed']);
    expect(career.view.meta.crystals).toBe(15);
    expect(career.view.commerce?.transactions).toEqual([
      {
        transactionId: 'reward:req-fixed',
        productId: 'rewarded_ad',
        status: 'applied',
        grant: { kind: 'consumable', currency: 'premium', amount: 15 },
      },
    ]);
    expect(controller.view().notice).toEqual({ tone: 'success', message: 'Награда +15 ◆ начислена.' });
    expect(controller.view().balance).toBe(15);
    expect(controller.view().rewarded).toMatchObject({ busy: false, canWatch: true });

    // Replaying the same requestId (fixed generator) must not credit again.
    ads.rewardedImpl = (requestId) => Promise.resolve({ requestId, status: 'completed' });
    controller.watchRewarded();
    await flush();
    expect(career.view.meta.crystals).toBe(15);
    expect(controller.view().notice).toEqual({
      tone: 'info',
      message: 'Награда за этот запрос уже начислена.',
    });

    // Explicit new requests earn once each; closing early/failing earns nothing.
    ads.rewardedImpl = (requestId) => Promise.resolve({ requestId, status: 'dismissed' });
    controller.watchRewarded();
    await flush();
    expect(career.view.meta.crystals).toBe(15);
    expect(controller.view().notice).toEqual({
      tone: 'info',
      message: 'Реклама закрыта досрочно. Награда не начислена.',
    });
    ads.rewardedImpl = (requestId) =>
      Promise.resolve({ requestId, status: 'failed', errorCode: 'sdk_failed' });
    controller.watchRewarded();
    await flush();
    expect(career.view.meta.crystals).toBe(15);
    expect(controller.view().notice?.tone).toBe('error');
    expect(controller.view().notice?.message).toContain('Награда не начислена');
    ads.rewardedImpl = (requestId) =>
      Promise.resolve({ requestId, status: 'unavailable', errorCode: 'unsupported' });
    controller.watchRewarded();
    await flush();
    expect(career.view.meta.crystals).toBe(15);
    expect(controller.view().notice).toEqual({
      tone: 'info',
      message: 'Реклама сейчас недоступна. Награда не начислена.',
    });
  });

  it('grants nothing for a mismatched request id and ignores non-completed outcomes', async () => {
    const { controller, ads, career } = setup({ ids: ['req-a', 'req-b', 'req-c'] });
    await controller.start();
    ads.rewardedImpl = () => Promise.resolve({ requestId: 'other-request', status: 'completed' });
    controller.watchRewarded();
    await flush();
    expect(career.view.meta.crystals).toBe(0);
    expect(controller.view().notice?.tone).toBe('error');
    ads.rewardedImpl = (requestId) => Promise.resolve({ requestId, status: 'dismissed' });
    controller.watchRewarded();
    await flush();
    expect(career.view.meta.crystals).toBe(0);
    expect(career.view.commerce).toBeUndefined();
  });

  it('blocks concurrent rewarded requests and respects the app safety gate', async () => {
    const gate = deferred<AdOutcome>();
    let safe = true;
    const { controller, ads, career } = setup({ safe: () => safe });
    await controller.start();
    ads.rewardedImpl = (requestId) => {
      void requestId;
      return gate.promise;
    };
    controller.watchRewarded();
    controller.watchRewarded();
    expect(ads.rewardedCalls).toHaveLength(1);
    expect(controller.view().rewarded).toMatchObject({ busy: true, canWatch: false });
    gate.resolve({ requestId: 'req-1', status: 'completed' });
    await flush();
    expect(career.view.meta.crystals).toBe(15);

    safe = false;
    expect(controller.view().rewarded).toMatchObject({ busy: false, canWatch: false });
    controller.watchRewarded();
    await flush();
    expect(ads.rewardedCalls).toHaveLength(1);
    expect(career.view.meta.crystals).toBe(15);
  });

  it('ignores late rewarded and purchase outcomes after dispose and releases listeners', async () => {
    const adGate = deferred<AdOutcome>();
    const onDispose = vi.fn();
    const first = setup({ onDispose });
    await first.controller.start();
    first.ads.rewardedImpl = () => adGate.promise;
    const adListener = vi.fn();
    first.controller.subscribe(adListener);
    first.controller.watchRewarded();
    const adCallsBefore = adListener.mock.calls.length;
    first.controller.dispose();
    first.controller.dispose();
    expect(onDispose).toHaveBeenCalledTimes(1);
    adGate.resolve({ requestId: 'req-1', status: 'completed' });
    await flush();
    expect(first.career.view.meta.crystals).toBe(0);
    expect(adListener.mock.calls.length).toBe(adCallsBefore);

    const purchaseGate = deferred<PurchaseOutcome>();
    const second = setup();
    await second.controller.start();
    second.purchases.purchaseImpl = () => purchaseGate.promise;
    const purchaseListener = vi.fn();
    second.controller.subscribe(purchaseListener);
    second.controller.buy('crystals_80');
    expect(second.purchases.purchaseCalls).toContain('crystals_80');
    const purchaseCallsBefore = purchaseListener.mock.calls.length;
    second.controller.dispose();
    second.controller.dispose();
    purchaseGate.resolve(bought80('tx-late'));
    await flush();
    expect(second.career.view.meta.crystals).toBe(0);
    expect(second.purchases.consumeCalls).toEqual([]);
    expect(purchaseListener.mock.calls.length).toBe(purchaseCallsBefore);
    second.controller.buy('crystals_80');
    second.controller.watchRewarded();
    expect(second.purchases.purchaseCalls.filter((id) => id === 'crystals_80')).toHaveLength(1);
  });

  it('publishes state changes to subscribers until they unsubscribe', async () => {
    const { controller } = setup();
    const listener = vi.fn();
    const unsubscribe = controller.subscribe(listener);
    await controller.start();
    expect(listener).toHaveBeenCalled();
    const count = listener.mock.calls.length;
    unsubscribe();
    controller.open();
    await flush();
    expect(listener.mock.calls.length).toBe(count);
  });
});
