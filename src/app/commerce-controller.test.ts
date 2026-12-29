import { describe, expect, it, vi } from 'vitest';
import { CareerStore } from '../features/career/career.store';
import type { CareerStorage } from '../features/career/career.store';
import type { CommerceGrantMap } from '../features/monetization/commerce-config';
import type { ProductDefinition } from '../features/monetization/entitlements';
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
import { CommerceController, DEFAULT_INTERSTITIAL_COOLDOWN_MS } from './commerce-controller';
import { resetLocale, setLocale } from '../i18n';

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
  revocationsImpl: () => readonly string[] = () => [];
  readonly listCalls: number[] = [];
  readonly purchaseCalls: string[] = [];
  readonly restoreCalls: number[] = [];
  readonly consumeCalls: PurchaseGrant[] = [];
  revocationsCalls = 0;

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
  revocations(): readonly string[] {
    this.revocationsCalls += 1;
    return this.revocationsImpl();
  }
}

class FakeAds implements AdsPort {
  status: ServiceStatus = 'ready';
  caps: AdCapabilities = { interstitial: true, rewarded: true, banner: false };
  rewardedImpl: (requestId: string) => Promise<AdOutcome> = (requestId) =>
    Promise.resolve({ requestId, status: 'completed' });
  interstitialImpl: (requestId: string) => Promise<AdOutcome> = (requestId) =>
    Promise.resolve({ requestId, status: 'completed' });
  readonly rewardedCalls: string[] = [];
  readonly interstitialCalls: string[] = [];

  capabilities(): AdCapabilities {
    return this.caps;
  }
  showInterstitial(requestId: string): Promise<AdOutcome> {
    this.interstitialCalls.push(requestId);
    return this.interstitialImpl(requestId);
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
    safeInterstitial?: () => boolean;
    cooldownMs?: number;
    now?: () => number;
    onAdActivity?: (active: boolean) => void;
    interstitialImpl?: (requestId: string) => Promise<AdOutcome>;
    onDispose?: () => void;
  } = {},
) {
  const storage = overrides.storage ?? new MemoryStorage();
  const career = overrides.career ?? new CareerStore(storage, { now: () => NOW });
  const purchases = overrides.purchases ?? new FakePurchases();
  const ads = overrides.ads ?? new FakeAds();
  if (overrides.interstitialImpl) ads.interstitialImpl = overrides.interstitialImpl;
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
    ...(overrides.safeInterstitial ? { isSafeToShowInterstitial: overrides.safeInterstitial } : {}),
    ...(overrides.cooldownMs !== undefined ? { interstitialCooldownMs: overrides.cooldownMs } : {}),
    ...(overrides.now ? { now: overrides.now } : {}),
    ...(overrides.onAdActivity ? { onAdActivity: overrides.onAdActivity } : {}),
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

describe('CommerceController natural-break interstitial', () => {
  it('never shows on start/open and shows the first interstitial only after a natural break', async () => {
    const activity: boolean[] = [];
    const { controller, ads } = setup({ onAdActivity: (active) => activity.push(active) });
    expect(DEFAULT_INTERSTITIAL_COOLDOWN_MS).toBe(180_000);

    controller.notifyNaturalBreak();
    await controller.start();
    controller.open();
    await flush();
    expect(ads.interstitialCalls).toEqual([]);
    expect(activity).toEqual([]);
    expect(controller.view().notice).toBeNull();

    let release: ((outcome: AdOutcome) => void) | undefined;
    ads.interstitialImpl = () =>
      new Promise<AdOutcome>((resolve) => {
        release = resolve;
      });
    controller.notifyNaturalBreak();
    expect(ads.interstitialCalls).toEqual(['req-1']);
    expect(activity).toEqual([true]);
    expect(controller.view().rewarded).toMatchObject({ busy: true, canWatch: false });
    // A second break while the first ad is still open is ignored.
    controller.notifyNaturalBreak();
    expect(ads.interstitialCalls).toEqual(['req-1']);
    expect(activity).toEqual([true]);

    release?.({ requestId: 'req-1', status: 'completed' });
    await flush();
    expect(activity).toEqual([true, false]);
    expect(controller.view().rewarded).toMatchObject({ busy: false, canWatch: true });
    expect(controller.view().notice).toBeNull();
  });

  it('enforces the cooldown between interstitial attempts and uses fresh request ids', async () => {
    let now = 1_000_000;
    const activity: boolean[] = [];
    const { controller, ads } = setup({
      now: () => now,
      onAdActivity: (active) => activity.push(active),
      ids: ['int-1', 'int-2', 'int-3'],
    });
    await controller.start();

    controller.notifyNaturalBreak();
    await flush();
    expect(ads.interstitialCalls).toEqual(['int-1']);
    expect(activity).toEqual([true, false]);

    now += DEFAULT_INTERSTITIAL_COOLDOWN_MS - 1;
    controller.notifyNaturalBreak();
    await flush();
    expect(ads.interstitialCalls).toEqual(['int-1']);

    now += 1;
    controller.notifyNaturalBreak();
    await flush();
    expect(ads.interstitialCalls).toEqual(['int-1', 'int-2']);
    expect(activity).toEqual([true, false, true, false]);

    now += 1_000;
    controller.notifyNaturalBreak();
    await flush();
    expect(ads.interstitialCalls).toHaveLength(2);
  });

  it('accepts a custom cooldown and falls back to the default for invalid values', async () => {
    let now = 50_000;
    const custom = setup({ now: () => now, cooldownMs: 500 });
    await custom.controller.start();
    custom.controller.notifyNaturalBreak();
    await flush();
    now += 499;
    custom.controller.notifyNaturalBreak();
    await flush();
    expect(custom.ads.interstitialCalls).toHaveLength(1);
    now += 1;
    custom.controller.notifyNaturalBreak();
    await flush();
    expect(custom.ads.interstitialCalls).toHaveLength(2);

    for (const invalid of [-1, Number.NaN, Number.POSITIVE_INFINITY]) {
      let clock = 10_000;
      const fallback = setup({ now: () => clock, cooldownMs: invalid });
      await fallback.controller.start();
      fallback.controller.notifyNaturalBreak();
      await flush();
      clock += DEFAULT_INTERSTITIAL_COOLDOWN_MS - 1;
      fallback.controller.notifyNaturalBreak();
      await flush();
      expect(fallback.ads.interstitialCalls, String(invalid)).toHaveLength(1);
      clock += 1;
      fallback.controller.notifyNaturalBreak();
      await flush();
      expect(fallback.ads.interstitialCalls, String(invalid)).toHaveLength(2);
    }
  });

  it('settles dismissed, failed, unavailable and rejected outcomes quietly and consumes the cooldown', async () => {
    let now = 0;
    const activity: boolean[] = [];
    let status: AdOutcome['status'] = 'dismissed';
    const { controller, ads } = setup({
      now: () => now,
      onAdActivity: (active) => activity.push(active),
      interstitialImpl: (requestId) => Promise.resolve({ requestId, status, errorCode: 'sdk_failed' }),
    });
    await controller.start();

    for (const next of ['dismissed', 'failed', 'unavailable', 'completed'] as const) {
      status = next;
      controller.notifyNaturalBreak();
      await flush();
      expect(controller.view().notice).toBeNull();
      expect(controller.view().rewarded).toMatchObject({ busy: false, canWatch: true });
      // Immediate retry is blocked by cooldown even after a non-completed ad.
      const calls = ads.interstitialCalls.length;
      controller.notifyNaturalBreak();
      await flush();
      expect(ads.interstitialCalls).toHaveLength(calls);
      now += DEFAULT_INTERSTITIAL_COOLDOWN_MS;
    }
    expect(ads.interstitialCalls).toHaveLength(4);
    expect(activity.filter((_, index) => index % 2 === 0)).toEqual([true, true, true, true]);
    expect(activity.filter((_, index) => index % 2 === 1)).toEqual([false, false, false, false]);

    ads.interstitialImpl = () => Promise.reject(new Error('port exploded'));
    expect(() => {
      controller.notifyNaturalBreak();
    }).not.toThrow();
    await flush();
    expect(activity.slice(-2)).toEqual([true, false]);
    expect(controller.view().notice).toBeNull();
    expect(controller.view().rewarded).toMatchObject({ busy: false, canWatch: true });
    const callsAfterReject = ads.interstitialCalls.length;
    controller.notifyNaturalBreak();
    await flush();
    expect(ads.interstitialCalls).toHaveLength(callsAfterReject);
  });

  it('skips without side effects when not ready, unsupported, gated, failing closed or given an invalid id', async () => {
    const activity: boolean[] = [];
    let allowed = false;
    const { controller, ads } = setup({
      onAdActivity: (active) => activity.push(active),
      safeInterstitial: () => allowed,
      now: () => 1_000,
    });
    controller.notifyNaturalBreak();
    await flush();
    expect(ads.interstitialCalls).toEqual([]);

    await controller.start();
    ads.caps = { interstitial: false, rewarded: true, banner: false };
    controller.notifyNaturalBreak();
    await flush();
    expect(ads.interstitialCalls).toEqual([]);
    expect(activity).toEqual([]);

    ads.caps = { interstitial: true, rewarded: true, banner: false };
    ads.status = 'initializing';
    controller.notifyNaturalBreak();
    await flush();
    expect(ads.interstitialCalls).toEqual([]);
    ads.status = 'ready';

    controller.notifyNaturalBreak();
    await flush();
    expect(ads.interstitialCalls).toEqual([]);
    expect(activity).toEqual([]);

    allowed = true;
    // None of the skipped transitions consumed the cooldown: the first real
    // attempt is allowed immediately.
    controller.notifyNaturalBreak();
    await flush();
    expect(ads.interstitialCalls).toEqual(['req-1']);
    expect(activity).toEqual([true, false]);

    const invalidId = setup({ ids: [''] });
    await invalidId.controller.start();
    invalidId.controller.notifyNaturalBreak();
    await flush();
    expect(invalidId.ads.interstitialCalls).toEqual([]);

    let throws = true;
    const throwingGate = setup({
      safeInterstitial: () => {
        if (throws) throw new Error('gate failed');
        return true;
      },
    });
    await throwingGate.controller.start();
    expect(() => {
      throwingGate.controller.notifyNaturalBreak();
    }).not.toThrow();
    await flush();
    expect(throwingGate.ads.interstitialCalls).toEqual([]);
    throws = false;
    throwingGate.controller.notifyNaturalBreak();
    await flush();
    expect(throwingGate.ads.interstitialCalls).toEqual(['req-1']);

    const badClock = setup({
      now: () => {
        throw new Error('clock failed');
      },
    });
    await badClock.controller.start();
    expect(() => {
      badClock.controller.notifyNaturalBreak();
    }).not.toThrow();
    await flush();
    expect(badClock.ads.interstitialCalls).toEqual([]);
  });

  it('does not interrupt an active purchase or rewarded ad and blocks overlapping storefront actions', async () => {
    let now = 0;
    const activity: boolean[] = [];
    const { controller, ads, purchases, career } = setup({
      now: () => now,
      onAdActivity: (active) => activity.push(active),
    });
    await controller.start();

    const purchaseGate = deferred<PurchaseOutcome>();
    purchases.purchaseImpl = () => purchaseGate.promise;
    controller.buy('crystals_80');
    expect(controller.view().rewarded).toMatchObject({ canWatch: false });
    controller.notifyNaturalBreak();
    await flush();
    expect(ads.interstitialCalls).toEqual([]);
    expect(activity).toEqual([]);
    purchaseGate.resolve(bought80('tx-busy'));
    await flush();
    expect(career.view.meta.crystals).toBe(80);
    expect(controller.view().rewarded).toMatchObject({ canWatch: true });

    const rewardGate = deferred<AdOutcome>();
    ads.rewardedImpl = () => rewardGate.promise;
    controller.watchRewarded();
    expect(activity).toEqual([true]);
    now += 180_000;
    controller.notifyNaturalBreak();
    await flush();
    expect(ads.interstitialCalls).toEqual([]);
    controller.buy('crystals_80');
    expect(purchases.purchaseCalls).toHaveLength(1);
    rewardGate.resolve({ requestId: 'req-1', status: 'completed' });
    await flush();
    expect(activity).toEqual([true, false]);
    expect(career.view.meta.crystals).toBe(95);

    const interstitialGate = deferred<AdOutcome>();
    ads.interstitialImpl = () => interstitialGate.promise;
    controller.notifyNaturalBreak();
    expect(ads.interstitialCalls).toHaveLength(1);
    expect(activity).toEqual([true, false, true]);
    controller.buy('crystals_80');
    controller.watchRewarded();
    expect(purchases.purchaseCalls).toHaveLength(1);
    expect(ads.rewardedCalls).toHaveLength(1);
    expect(controller.view().products.find((item) => item.id === 'crystals_80')).toMatchObject({
      canBuy: false,
    });
    interstitialGate.resolve({ requestId: 'req-2', status: 'completed' });
    await flush();
    expect(activity).toEqual([true, false, true, false]);
    expect(controller.view().rewarded).toMatchObject({ busy: false, canWatch: true });
  });

  it('ignores late interstitial outcomes after dispose and emits the end of ad activity exactly once', async () => {
    const gate = deferred<AdOutcome>();
    const activity: boolean[] = [];
    const onDispose = vi.fn();
    const { controller, ads, career } = setup({
      onAdActivity: (active) => activity.push(active),
      onDispose,
      interstitialImpl: () => gate.promise,
    });
    await controller.start();
    controller.notifyNaturalBreak();
    expect(ads.interstitialCalls).toEqual(['req-1']);
    expect(activity).toEqual([true]);

    controller.dispose();
    controller.dispose();
    expect(activity).toEqual([true, false]);
    expect(onDispose).toHaveBeenCalledTimes(1);
    gate.resolve({ requestId: 'req-1', status: 'completed' });
    await flush();
    expect(activity).toEqual([true, false]);
    expect(controller.view().notice).toBeNull();
    controller.notifyNaturalBreak();
    await flush();
    expect(ads.interstitialCalls).toHaveLength(1);
    expect(career.view.meta.crystals).toBe(0);
  });

  it('emits exactly one activity pair for rewarded ads including failures and disposal', async () => {
    const activity: boolean[] = [];
    const { controller, ads } = setup({ onAdActivity: (active) => activity.push(active) });
    await controller.start();

    ads.rewardedImpl = () => Promise.reject(new Error('port exploded'));
    expect(() => {
      controller.watchRewarded();
    }).not.toThrow();
    expect(activity).toEqual([true]);
    await flush();
    expect(activity).toEqual([true, false]);
    expect(controller.view().notice?.tone).toBe('error');
    expect(controller.view().rewarded).toMatchObject({ busy: false, canWatch: true });

    const gate = deferred<AdOutcome>();
    ads.rewardedImpl = () => gate.promise;
    controller.watchRewarded();
    controller.watchRewarded();
    expect(ads.rewardedCalls).toHaveLength(2);
    expect(activity).toEqual([true, false, true]);
    controller.notifyNaturalBreak();
    await flush();
    expect(ads.interstitialCalls).toEqual([]);

    controller.dispose();
    expect(activity).toEqual([true, false, true, false]);
    gate.resolve({ requestId: 'req-2', status: 'completed' });
    await flush();
    expect(activity).toEqual([true, false, true, false]);
  });

  it('keeps ad flows and state consistent when the activity callback throws', async () => {
    const { controller, ads, career } = setup({
      onAdActivity: () => {
        throw new Error('audio failed');
      },
    });
    await controller.start();
    controller.watchRewarded();
    await flush();
    expect(career.view.meta.crystals).toBe(15);
    expect(controller.view().rewarded).toMatchObject({ busy: false, canWatch: true });
    controller.notifyNaturalBreak();
    await flush();
    expect(ads.interstitialCalls).toHaveLength(1);
    expect(controller.view().rewarded).toMatchObject({ busy: false, canWatch: true });
    expect(controller.view().notice).toEqual({ tone: 'success', message: 'Награда +15 ◆ начислена.' });
  });
});

describe('CommerceController refund reconciliation', () => {
  const pack100: ProductDefinition = {
    id: 'vk_credits_100',
    kind: 'consumable',
    currency: 'premium',
    amount: 100,
  };
  const magma: ProductDefinition = {
    id: 'paint_magma',
    kind: 'permanent',
    entitlementId: 'paint:magma',
  };
  const polarNight: ProductDefinition = {
    id: 'paint_polar_night',
    kind: 'permanent',
    entitlementId: 'paint:polar_night',
  };

  it('revokes a refunded entitlement, unequips its paint and emits a refresh; a repeated restore is idempotent', async () => {
    const { controller, career, purchases } = setup();
    career.applyCommerceGrant(polarNight, 'vk-order-101');
    expect(career.shopItem(10)).toBe(true);
    expect(career.view.owned).toContain(10);
    expect(career.view.equipped).toEqual([10]);
    purchases.revocationsImpl = () => ['vk-order-101'];
    const revokeSpy = vi.spyOn(career, 'applyCommerceRevoke');
    let changes = 0;
    controller.subscribe(() => {
      changes += 1;
    });

    await controller.start();
    await flush();
    expect(revokeSpy).toHaveBeenCalledTimes(1);
    expect(career.view.owned).not.toContain(10);
    expect(career.view.equipped).not.toContain(10);
    expect(career.view.commerce?.ownedEntitlements).toEqual([]);
    expect(career.view.commerce?.transactions).toEqual([
      {
        transactionId: 'vk-order-101',
        productId: 'paint_polar_night',
        status: 'refunded',
        grant: { kind: 'entitlement', entitlementId: 'paint:polar_night' },
      },
    ]);
    expect(controller.view().notice).toEqual({
      tone: 'info',
      message: 'Возврат покупок учтён: 1.',
    });
    expect(changes).toBeGreaterThan(0);

    controller.open();
    await flush();
    expect(revokeSpy).toHaveBeenCalledTimes(2);
    expect(career.view.owned).not.toContain(10);
    expect(career.view.equipped).not.toContain(10);
    expect(career.view.commerce?.transactions).toHaveLength(1);
    expect(career.view.commerce?.transactions[0]?.status).toBe('refunded');
    revokeSpy.mockRestore();
  });

  it('revokes a refunded premium grant, reduces the wallet and records debt when crystals were spent, without double debit', async () => {
    const { controller, career, purchases, storage } = setup();
    career.applyCommerceGrant(pack100, 'vk-order-201');
    // Spend 50 crystals on Quartz: 50 remain, then the refund of +100 creates debt 50.
    expect(career.shopItem(12)).toBe(true);
    expect(career.view.meta.crystals).toBe(50);
    purchases.revocationsImpl = () => ['vk-order-201'];

    await controller.start();
    await flush();
    expect(career.view.meta.crystals).toBe(0);
    expect(career.view.commerce?.accounts.premium).toEqual({ balance: 0, debt: 50 });
    expect(career.view.commerce?.transactions).toEqual([
      {
        transactionId: 'vk-order-201',
        productId: 'vk_credits_100',
        status: 'refunded',
        grant: { kind: 'consumable', currency: 'premium', amount: 100 },
      },
    ]);
    expect(controller.view().balance).toBe(0);
    expect(controller.view().notice).toEqual({
      tone: 'info',
      message: 'Возврат покупок учтён: 1.',
    });
    // Debt blocks further crystal spending until a new confirmed grant covers it.
    expect(career.shopItem(13)).toBe(false);

    controller.open();
    await flush();
    expect(career.view.meta.crystals).toBe(0);
    expect(career.view.commerce?.accounts.premium).toEqual({ balance: 0, debt: 50 });
    expect(career.view.commerce?.transactions).toHaveLength(1);

    const reloaded = new CareerStore(storage, { now: () => NOW });
    expect(reloaded.view.meta.crystals).toBe(0);
    expect(reloaded.view.commerce?.accounts.premium).toEqual({ balance: 0, debt: 50 });
  });

  it('applies active grants and several refunds together, ignores unknown ids and shows a combined notice', async () => {
    const { controller, career, purchases } = setup();
    career.applyCommerceGrant(pack100, 'vk-order-301');
    career.applyCommerceGrant(magma, 'vk-order-303');
    purchases.restoreImpl = () =>
      Promise.resolve([
        {
          kind: 'consumable',
          productId: 'crystals_80',
          currency: 'premium',
          amount: 80,
          transactionId: 'vk-order-302',
        },
        {
          kind: 'entitlement',
          productId: 'paint_polar_night',
          entitlementId: 'paint:polar_night',
          transactionId: 'vk-order-304',
        },
      ]);
    purchases.revocationsImpl = () => ['vk-order-303', 'vk-order-303', 'vk-order-301', 'vk-order-999'];

    await controller.start();
    await flush();
    // 100 (refunded grant) + 80 (active grant) - 100 (refund) = 80.
    expect(career.view.meta.crystals).toBe(80);
    expect(career.view.owned).toContain(10);
    expect(career.view.owned).not.toContain(11);
    expect(career.view.commerce?.ownedEntitlements).toEqual(['paint:polar_night']);
    expect(career.view.commerce?.transactions.map((tx) => [tx.transactionId, tx.status])).toEqual([
      ['vk-order-301', 'refunded'],
      ['vk-order-303', 'refunded'],
      ['vk-order-302', 'applied'],
      ['vk-order-304', 'applied'],
    ]);
    expect(controller.view().notice).toEqual({
      tone: 'success',
      message: 'Восстановлено покупок: 2, возвратов учтено: 2.',
    });
    expect(controller.view().balance).toBe(80);
    expect(controller.view().products.find((item) => item.id === 'paint_polar_night')?.owned).toBe(true);

    controller.open();
    await flush();
    expect(career.view.meta.crystals).toBe(80);
    expect(career.view.owned).toContain(10);
    expect(career.view.owned).not.toContain(11);
    expect(career.view.commerce?.transactions.filter((tx) => tx.status === 'refunded')).toHaveLength(2);
  });

  it('does not count a refund when storage is unavailable, reports it and retries on the next restore', async () => {
    const { controller, career, purchases } = setup();
    career.applyCommerceGrant(pack100, 'vk-order-401');
    purchases.revocationsImpl = () => ['vk-order-401'];
    const originalRevoke = career.applyCommerceRevoke.bind(career);
    let failFirst = true;
    const revokeSpy = vi.spyOn(career, 'applyCommerceRevoke').mockImplementation((transactionId: string) => {
      if (failFirst) {
        failFirst = false;
        return { applied: false, reason: 'storage_unavailable', persisted: false };
      }
      return originalRevoke(transactionId);
    });

    await controller.start();
    await flush();
    expect(revokeSpy).toHaveBeenCalledTimes(1);
    expect(career.view.meta.crystals).toBe(100);
    expect(career.view.commerce?.transactions[0]?.status).toBe('applied');
    expect(controller.view().notice).toEqual({
      tone: 'error',
      message:
        'Возврат покупок подтверждён, но профиль сейчас нельзя сохранить. Возврат применится при следующем открытии магазина.',
    });
    expect(controller.view().balance).toBe(100);

    // The adapter snapshot still contains the refund, so open() retries it.
    controller.open();
    await flush();
    expect(revokeSpy).toHaveBeenCalledTimes(2);
    expect(career.view.meta.crystals).toBe(0);
    expect(career.view.commerce?.transactions[0]?.status).toBe('refunded');
    expect(controller.view().notice).toEqual({
      tone: 'info',
      message: 'Возврат покупок учтён: 1.',
    });
    expect(controller.view().balance).toBe(0);
    revokeSpy.mockRestore();
  });

  it('keeps refund reconciliation optional on failed restores and isolates a throwing revocations accessor', async () => {
    const { controller, career, purchases } = setup();
    purchases.restoreImpl = () => Promise.reject(new Error('inventory unavailable'));
    purchases.revocationsImpl = () => {
      throw new Error('revocations must not be read after failed restore');
    };
    await controller.start();
    await flush();
    expect(purchases.revocationsCalls).toBe(0);
    expect(controller.view().notice).toEqual({
      tone: 'error',
      message: 'Не удалось проверить ранее оформленные покупки. Попробуйте открыть магазин ещё раз.',
    });
    expect(career.view.commerce).toBeUndefined();

    // A successful restore with a broken optional accessor still credits grants.
    purchases.restoreImpl = () =>
      Promise.resolve([
        {
          kind: 'consumable',
          productId: 'crystals_80',
          currency: 'premium',
          amount: 80,
          transactionId: 'vk-order-501',
        },
      ]);
    purchases.revocationsImpl = () => {
      throw new Error('adapter bug');
    };
    controller.open();
    await flush();
    expect(career.view.meta.crystals).toBe(80);
    expect(controller.view().notice).toEqual({
      tone: 'success',
      message: 'Восстановлено покупок: 1.',
    });
  });

  it('localizes refund and combined restore notices in English', async () => {
    setLocale('en');
    try {
      const first = setup();
      first.career.applyCommerceGrant(pack100, 'vk-order-601');
      first.purchases.revocationsImpl = () => ['vk-order-601'];
      await first.controller.start();
      await flush();
      expect(first.controller.view().notice).toEqual({
        tone: 'info',
        message: 'Refunds applied: 1.',
      });
      expect(first.career.view.meta.crystals).toBe(0);

      const second = setup();
      second.career.applyCommerceGrant(pack100, 'vk-order-602');
      second.purchases.restoreImpl = () =>
        Promise.resolve([
          {
            kind: 'consumable',
            productId: 'crystals_80',
            currency: 'premium',
            amount: 80,
            transactionId: 'vk-order-603',
          },
        ]);
      second.purchases.revocationsImpl = () => ['vk-order-602'];
      await second.controller.start();
      await flush();
      expect(second.controller.view().notice).toEqual({
        tone: 'success',
        message: 'Restored purchases: 1; refunds applied: 1.',
      });
      expect(second.career.view.meta.crystals).toBe(80);
    } finally {
      resetLocale();
    }
  });
});
