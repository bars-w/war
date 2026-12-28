import { describe, expect, it } from 'vitest';
import { CareerStore } from '../features/career/career.store';
import type { CareerStorage } from '../features/career/career.store';
import type { MonetizationState } from '../features/monetization/entitlements';
import { resolveCosmeticPaint } from '../features/monetization/cosmetics';
import type { PlaygamaCommerceBridge } from '../platform/playgama/commerce-factory';
import type {
  PlaygamaAdvertisementApi,
  PlaygamaAdStateListener,
} from '../platform/playgama/playgama-ads-adapter';
import type {
  PlaygamaCatalogProduct,
  PlaygamaPaymentsApi,
  PlaygamaPurchase,
} from '../platform/playgama/playgama-payments-adapter';
import { PLAYGAMA_GRANT_MAP, PLAYGAMA_REWARDED_AD, createPlaygamaCommerceRuntime } from './commerce-playgama';
import type { PlaygamaCommerceRuntimeOverrides } from './commerce-playgama';
import { createWarCommerce } from './commerce-none';
import { CAREER_PROFILE_KEY } from '../features/career/career.store';

const NOW = Date.UTC(2026, 11, 28, 12, 0, 0);

class MemoryStorage implements CareerStorage {
  readonly data = new Map<string, string>();
  getItem(key: string): string | null {
    return this.data.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.data.set(key, value);
  }
}

class FakeAdvertisement implements PlaygamaAdvertisementApi {
  isInterstitialSupported = false;
  isRewardedSupported = true;
  isBannerSupported = false;
  interstitialState: PlaygamaAdvertisementApi['interstitialState'] = 'closed';
  rewardedState: PlaygamaAdvertisementApi['rewardedState'] = 'closed';
  bannerState: PlaygamaAdvertisementApi['bannerState'] = 'hidden';
  readonly interstitialPlacements: Array<string | null | undefined> = [];
  readonly rewardedPlacements: Array<string | null | undefined> = [];
  private readonly listeners = new Map<string, Set<PlaygamaAdStateListener>>();
  rewardMode: 'rewarded' | 'dismissed' | 'failed' | 'silent' = 'rewarded';
  interstitialMode: 'completed' | 'failed' | 'silent' = 'completed';

  on(eventName: string, listener: PlaygamaAdStateListener): void {
    const set = this.listeners.get(eventName) ?? new Set<PlaygamaAdStateListener>();
    set.add(listener);
    this.listeners.set(eventName, set);
  }
  off(eventName: string, listener: PlaygamaAdStateListener): void {
    this.listeners.get(eventName)?.delete(listener);
  }
  listenerCount(eventName: string): number {
    return this.listeners.get(eventName)?.size ?? 0;
  }
  emit(eventName: string, state: string): void {
    for (const listener of [...(this.listeners.get(eventName) ?? [])]) listener(state);
  }
  showInterstitial(placement?: string | null): void {
    this.interstitialPlacements.push(placement);
    if (this.interstitialMode === 'silent') return;
    if (this.interstitialMode === 'failed') {
      this.interstitialState = 'failed';
      this.emit('interstitial_state_changed', 'failed');
      this.interstitialState = 'closed';
      return;
    }
    this.interstitialState = 'opened';
    this.emit('interstitial_state_changed', 'opened');
    this.interstitialState = 'closed';
    this.emit('interstitial_state_changed', 'closed');
  }
  showRewarded(placement?: string | null): void {
    this.rewardedPlacements.push(placement);
    if (this.rewardMode === 'silent') return;
    if (this.rewardMode === 'rewarded') {
      this.rewardedState = 'rewarded';
      this.emit('rewarded_state_changed', 'rewarded');
      // Real SDK emits `closed` after `rewarded`; the adapter already detached.
      this.rewardedState = 'closed';
    } else if (this.rewardMode === 'dismissed') {
      this.rewardedState = 'closed';
      this.emit('rewarded_state_changed', 'closed');
    } else {
      this.rewardedState = 'failed';
      this.emit('rewarded_state_changed', 'failed');
      this.rewardedState = 'closed';
    }
  }
  showBanner(): void {
    this.emit('banner_state_changed', 'failed');
  }
  hideBanner(): void {}
}

class FakePayments implements PlaygamaPaymentsApi {
  isSupported = true;
  catalog: readonly PlaygamaCatalogProduct[] = [
    {
      id: 'crystals_80',
      title: 'Набор 80',
      description: 'Кристаллы',
      price: '149 ₽',
      priceCurrencyCode: 'RUB',
    },
    {
      id: 'crystals_240',
      name: 'Набор 240',
      price: '399 ₽',
      priceCurrencyCode: 'RUB',
    },
    { id: 'crystals_600', price: 899, priceCurrencyCode: 'RUB' },
    {
      id: 'paint_polar_night',
      title: 'Полярная ночь',
      price: '249 ₽',
      priceCurrencyCode: 'RUB',
    },
    { id: 'unlisted_sku', title: 'Нет в grantMap', price: '1 ₽', priceCurrencyCode: 'RUB' },
    { id: 'crystals_80_dup', title: 'Без цены', priceCurrencyCode: 'RUB' },
  ];
  readonly purchases: PlaygamaPurchase[] = [];
  readonly purchaseCalls: string[] = [];
  readonly consumeCalls: string[] = [];
  catalogCalls = 0;
  purchasesCalls = 0;
  catalogError: Error | null = null;
  private sequence = 0;

  getCatalog(): Promise<readonly PlaygamaCatalogProduct[]> {
    this.catalogCalls += 1;
    if (this.catalogError) return Promise.reject(this.catalogError);
    return Promise.resolve(this.catalog);
  }
  getPurchases(): Promise<readonly PlaygamaPurchase[]> {
    this.purchasesCalls += 1;
    return Promise.resolve([...this.purchases]);
  }
  purchase(id: string): Promise<PlaygamaPurchase> {
    this.purchaseCalls.push(id);
    this.sequence += 1;
    const order: PlaygamaPurchase = {
      id,
      orderId: 'order-' + this.sequence,
      externalId: 'ext-' + this.sequence,
      status: 'PAID',
      purchaseToken: 'SECRET-TOKEN-SHOULD-NOT-BE-STORED',
    };
    this.purchases.push(order);
    return Promise.resolve(order);
  }
  consumePurchase(id: string): Promise<PlaygamaPurchase> {
    this.consumeCalls.push(id);
    const index = this.purchases.findIndex((entry) => entry.id === id);
    if (index < 0) return Promise.reject(new Error('no such purchase'));
    const [removed] = this.purchases.splice(index, 1);
    return Promise.resolve(removed ?? { id });
  }
}

class FakeBridge implements PlaygamaCommerceBridge {
  readonly advertisement = new FakeAdvertisement();
  readonly payments = new FakePayments();
}

async function flush(): Promise<void> {
  for (let index = 0; index < 20; index += 1) await Promise.resolve();
}

function setup(
  storage = new MemoryStorage(),
  bridge = new FakeBridge(),
  overrides: Partial<PlaygamaCommerceRuntimeOverrides> = {},
) {
  const career = new CareerStore(storage, { now: () => NOW });
  let requestCounter = 0;
  const runtime = createPlaygamaCommerceRuntime(
    { career },
    {
      bridge,
      createRequestId: () => 'req-' + String(++requestCounter),
      ...overrides,
    },
  );
  return { storage, bridge, career, runtime, controller: runtime.ui };
}

describe('Playgama commerce composition', () => {
  it('keeps the Playgama config as explicit grant/placement configuration', () => {
    expect(Object.keys(PLAYGAMA_GRANT_MAP)).toEqual([
      'crystals_80',
      'crystals_240',
      'crystals_600',
      'paint_polar_night',
    ]);
    for (const spec of Object.values(PLAYGAMA_GRANT_MAP)) {
      if (spec.kind === 'consumable') {
        expect(spec.currency).toBe('premium');
        expect(Number.isSafeInteger(spec.amount)).toBe(true);
        expect(spec.amount).toBeGreaterThan(0);
      } else {
        expect(resolveCosmeticPaint(spec.entitlementId)).not.toBeNull();
      }
    }
    expect(PLAYGAMA_REWARDED_AD).toEqual({
      placement: 'rewarded_crystals',
      productId: 'rewarded_ad',
      amount: 15,
    });
    expect(createWarCommerce({ career: {} as CareerStore })).toBeNull();
  });

  it('creates adapters inert and reads the SDK catalog only after start', async () => {
    const { bridge, career, runtime } = setup();
    expect(runtime.ui.view().visible).toBe(false);
    expect(bridge.payments.catalogCalls).toBe(0);
    expect(bridge.payments.purchasesCalls).toBe(0);
    await runtime.start();
    expect(bridge.payments.catalogCalls).toBe(1);
    expect(bridge.payments.purchasesCalls).toBe(1);
    const view = runtime.ui.view();
    expect(view.visible).toBe(true);
    expect(view.products.map((product) => product.id)).toEqual([
      'crystals_80',
      'crystals_240',
      'crystals_600',
      'paint_polar_night',
    ]);
    expect(view.products[0]).toMatchObject({
      title: 'Набор 80',
      description: 'Кристаллы',
      price: '149 ₽',
      currencyCode: 'RUB',
      benefit: '+80 ◆',
      canBuy: true,
    });
    expect(view.products[1]).toMatchObject({ title: 'Набор 240', price: '399 ₽', benefit: '+240 ◆' });
    expect(view.products[2]).toMatchObject({ price: '899', currencyCode: 'RUB', benefit: '+600 ◆' });
    expect(view.products[3]).toMatchObject({
      kind: 'entitlement',
      title: 'Полярная ночь',
      benefit: 'Окраска «Полярная ночь»',
      price: '249 ₽',
      owned: false,
    });
    expect(view.products.some((product) => product.id === 'unlisted_sku')).toBe(false);
    expect(view.rewarded).toEqual({ amount: 15, busy: false, canWatch: true });
    expect(career.view.meta.crystals).toBe(0);
    expect(bridge.payments.purchaseCalls).toEqual([]);
    expect(bridge.advertisement.rewardedPlacements).toEqual([]);
  });

  it('purchases, consumes and persists a crystal pack, and does not re-credit on reload/restore', async () => {
    const storage = new MemoryStorage();
    const bridge = new FakeBridge();
    const first = setup(storage, bridge);
    await first.runtime.start();
    first.runtime.ui.buy('crystals_80');
    await flush();
    expect(first.career.view.meta.crystals).toBe(80);
    expect(first.career.view.commerce?.transactions).toHaveLength(1);
    expect(first.bridge.payments.purchaseCalls).toEqual(['crystals_80']);
    expect(first.bridge.payments.consumeCalls).toEqual(['crystals_80']);
    expect(first.runtime.ui.view().notice).toEqual({ tone: 'success', message: 'Начислено +80 ◆.' });
    expect(first.runtime.ui.view().balance).toBe(80);
    const savedRaw = storage.getItem(CAREER_PROFILE_KEY) ?? '';
    expect(savedRaw).toContain('ext-1');
    expect(savedRaw).not.toContain('SECRET-TOKEN-SHOULD-NOT-BE-STORED');
    expect(savedRaw).not.toContain('purchaseToken');
    expect(savedRaw).not.toContain('order-1');
    first.runtime.dispose();
    expect(bridge.advertisement.listenerCount('rewarded_state_changed')).toBe(0);

    // Reload the profile and simulate the platform still returning the paid
    // purchase during restore: the processed transaction id blocks re-credit.
    bridge.payments.purchases.push({
      id: 'crystals_80',
      orderId: 'order-1',
      externalId: 'ext-1',
      status: 'PAID',
    });
    const reloaded = setup(storage, bridge);
    await reloaded.runtime.start();
    expect(reloaded.career.view.meta.crystals).toBe(80);
    expect(reloaded.career.view.commerce?.transactions).toHaveLength(1);
    expect(reloaded.career.view.commerce?.accounts.premium.balance).toBe(80);
    // Best-effort consume is repeated for a confirmed duplicate consumable.
    expect(bridge.payments.consumeCalls.filter((id) => id === 'crystals_80').length).toBe(2);
    reloaded.runtime.dispose();
  });

  it('grants a permanent cosmetic entitlement from the catalog once and adds it to owned paints', async () => {
    const { bridge, career, runtime } = setup();
    await runtime.start();
    runtime.ui.buy('paint_polar_night');
    await flush();
    expect(career.view.owned).toContain(10);
    expect(career.view.commerce?.ownedEntitlements).toEqual(['paint:polar_night']);
    expect(bridge.payments.consumeCalls).toEqual([]);
    const item = runtime.ui.view().products.find((product) => product.id === 'paint_polar_night');
    expect(item).toMatchObject({ owned: true, canBuy: false });
    expect(runtime.ui.view().notice).toEqual({
      tone: 'success',
      message: 'Окраска «Полярная ночь» добавлена в коллекцию.',
    });
  });

  it('shows rewarded ads only on explicit click, passes configured placement and credits +15 once', async () => {
    const { bridge, career, runtime } = setup();
    await runtime.start();
    expect(bridge.advertisement.rewardedPlacements).toEqual([]);
    runtime.ui.watchRewarded();
    await flush();
    expect(bridge.advertisement.rewardedPlacements).toEqual(['rewarded_crystals']);
    expect(career.view.meta.crystals).toBe(15);
    expect(career.view.commerce?.transactions).toEqual([
      {
        transactionId: 'reward:req-1',
        productId: 'rewarded_ad',
        status: 'applied',
        grant: { kind: 'consumable', currency: 'premium', amount: 15 },
      },
    ]);
    expect(runtime.ui.view().notice).toEqual({ tone: 'success', message: 'Награда +15 ◆ начислена.' });

    bridge.advertisement.rewardMode = 'dismissed';
    runtime.ui.watchRewarded();
    await flush();
    expect(career.view.meta.crystals).toBe(15);
    expect(runtime.ui.view().notice).toEqual({
      tone: 'info',
      message: 'Реклама закрыта досрочно. Награда не начислена.',
    });
    bridge.advertisement.rewardMode = 'failed';
    runtime.ui.watchRewarded();
    await flush();
    expect(career.view.meta.crystals).toBe(15);
    expect(runtime.ui.view().notice?.tone).toBe('error');
    expect(bridge.advertisement.listenerCount('rewarded_state_changed')).toBe(0);
    bridge.advertisement.rewardMode = 'silent';
    runtime.ui.watchRewarded();
    expect(bridge.advertisement.listenerCount('rewarded_state_changed')).toBe(1);
    runtime.dispose();
    expect(bridge.advertisement.listenerCount('rewarded_state_changed')).toBe(0);
  });

  it('degrades without fake products when payments and rewarded ads are unsupported (preview without token)', async () => {
    const bridge = new FakeBridge();
    bridge.payments.isSupported = false;
    bridge.advertisement.isRewardedSupported = false;
    const { career, runtime, storage } = setup(new MemoryStorage(), bridge);
    await runtime.start();
    const view = runtime.ui.view();
    expect(view.visible).toBe(false);
    expect(view.products).toEqual([]);
    expect(view.rewarded).toBeNull();
    expect(view.purchasesAvailable).toBe(false);
    expect(view.notice).toBeNull();
    expect(bridge.payments.catalogCalls).toBe(0);
    expect(bridge.payments.purchasesCalls).toBe(0);
    expect(bridge.payments.purchaseCalls).toEqual([]);
    runtime.ui.open();
    runtime.ui.buy('crystals_80');
    runtime.ui.watchRewarded();
    await flush();
    expect(bridge.payments.purchaseCalls).toEqual([]);
    expect(bridge.advertisement.rewardedPlacements).toEqual([]);
    expect(career.view.meta.crystals).toBe(0);
    expect(career.view.commerce).toBeUndefined();
    const saved = JSON.parse(storage.getItem(CAREER_PROFILE_KEY) ?? '{}') as {
      commerce?: MonetizationState;
    };
    expect(saved.commerce).toBeUndefined();
    runtime.dispose();
  });

  it('keeps catalog failures safe and restores/retries on open without crashing the game', async () => {
    const { bridge, runtime, career } = setup();
    bridge.payments.catalogError = new Error('catalog unavailable');
    await runtime.start();
    expect(runtime.ui.view().visible).toBe(true);
    expect(runtime.ui.view().catalog).toBe('error');
    expect(runtime.ui.view().products).toEqual([]);
    expect(runtime.ui.view().rewarded?.canWatch).toBe(true);

    bridge.payments.catalogError = null;
    // A paid entitlement is listed on the next restore attempt.
    bridge.payments.purchases.push({
      id: 'paint_polar_night',
      orderId: 'order-restore',
      externalId: 'ext-restore',
      status: 'PAID',
    });
    runtime.ui.open();
    await flush();
    expect(runtime.ui.view().catalog).toBe('ready');
    expect(runtime.ui.view().products).toHaveLength(4);
    expect(runtime.ui.view().products.find((p) => p.id === 'paint_polar_night')?.owned).toBe(true);
    expect(career.view.owned).toContain(10);
    expect(career.view.commerce?.transactions).toHaveLength(1);
    runtime.dispose();
  });

  it('never calls SDK purchase/show methods before explicit actions and reports a null bridge safely', async () => {
    const { bridge, runtime } = setup();
    await runtime.start();
    expect(bridge.payments.purchaseCalls).toEqual([]);
    expect(bridge.advertisement.rewardedPlacements).toEqual([]);
    expect(bridge.advertisement.interstitialState).toBe('closed');
    const noBridge = createPlaygamaCommerceRuntime({ career: {} as CareerStore }, { bridge: null });
    await noBridge.start();
    expect(noBridge.ui.view().visible).toBe(false);
    noBridge.ui.buy('crystals_80');
    noBridge.ui.watchRewarded();
    noBridge.dispose();
    runtime.dispose();
  });

  it('shows the interstitial only on natural breaks, respects cooldown and reports ad activity', async () => {
    let now = 2_000_000;
    const activity: boolean[] = [];
    const { bridge, runtime } = setup(new MemoryStorage(), new FakeBridge(), {
      now: () => now,
      onAdActivity: (active) => activity.push(active),
    });
    bridge.advertisement.isInterstitialSupported = true;
    await runtime.start();
    expect(bridge.advertisement.interstitialPlacements).toEqual([]);
    expect(activity).toEqual([]);

    runtime.ui.open();
    runtime.ui.watchRewarded();
    await flush();
    expect(bridge.advertisement.rewardedPlacements).toEqual(['rewarded_crystals']);
    expect(bridge.advertisement.interstitialPlacements).toEqual([]);
    expect(activity).toEqual([true, false]);
    activity.length = 0;

    runtime.notifyNaturalBreak?.();
    await flush();
    expect(bridge.advertisement.interstitialPlacements).toEqual([undefined]);
    expect(bridge.advertisement.interstitialState).toBe('closed');
    expect(activity).toEqual([true, false]);
    expect(runtime.ui.view().notice).toEqual({ tone: 'success', message: 'Награда +15 ◆ начислена.' });

    runtime.notifyNaturalBreak?.();
    await flush();
    expect(bridge.advertisement.interstitialPlacements).toHaveLength(1);
    expect(activity).toEqual([true, false]);

    now += 179_999;
    runtime.notifyNaturalBreak?.();
    await flush();
    expect(bridge.advertisement.interstitialPlacements).toHaveLength(1);
    now += 1;
    runtime.notifyNaturalBreak?.();
    await flush();
    expect(bridge.advertisement.interstitialPlacements).toHaveLength(2);
    expect(activity).toEqual([true, false, true, false]);
    runtime.dispose();
  });

  it('threads the WarApp interstitial gate and ad activity callback through composition', async () => {
    const activity: boolean[] = [];
    let safe = false;
    const bridge = new FakeBridge();
    bridge.advertisement.isInterstitialSupported = true;
    const career = new CareerStore(new MemoryStorage(), { now: () => NOW });
    let counter = 0;
    const runtime = createPlaygamaCommerceRuntime(
      {
        career,
        isSafeToShowInterstitial: () => safe,
        onAdActivity: (active) => activity.push(active),
      },
      { bridge, createRequestId: () => 'req-' + String(++counter) },
    );
    await runtime.start();
    runtime.notifyNaturalBreak?.();
    await flush();
    expect(bridge.advertisement.interstitialPlacements).toEqual([]);
    expect(activity).toEqual([]);
    safe = true;
    runtime.notifyNaturalBreak?.();
    await flush();
    expect(bridge.advertisement.interstitialPlacements).toEqual([undefined]);
    expect(activity).toEqual([true, false]);
    runtime.dispose();
  });

  it('swallows failed interstitials quietly, keeps the storefront usable and still consumes cooldown', async () => {
    let now = 5_000;
    const activity: boolean[] = [];
    const { bridge, runtime } = setup(new MemoryStorage(), new FakeBridge(), {
      now: () => now,
      onAdActivity: (active) => activity.push(active),
    });
    bridge.advertisement.isInterstitialSupported = true;
    bridge.advertisement.interstitialMode = 'failed';
    await runtime.start();
    runtime.notifyNaturalBreak?.();
    await flush();
    expect(bridge.advertisement.interstitialPlacements).toHaveLength(1);
    expect(activity).toEqual([true, false]);
    expect(runtime.ui.view().notice).toBeNull();
    expect(runtime.ui.view().rewarded).toMatchObject({ busy: false, canWatch: true });
    runtime.notifyNaturalBreak?.();
    await flush();
    expect(bridge.advertisement.interstitialPlacements).toHaveLength(1);
    now += 180_000;
    bridge.advertisement.interstitialMode = 'completed';
    runtime.notifyNaturalBreak?.();
    await flush();
    expect(bridge.advertisement.interstitialPlacements).toHaveLength(2);
    expect(activity).toEqual([true, false, true, false]);
    runtime.dispose();
  });

  it('does nothing on natural break when interstitial is unsupported or the bridge is null', async () => {
    const activity: boolean[] = [];
    const { bridge, runtime } = setup(new MemoryStorage(), new FakeBridge(), {
      onAdActivity: (active) => activity.push(active),
    });
    await runtime.start();
    runtime.notifyNaturalBreak?.();
    await flush();
    expect(bridge.advertisement.interstitialPlacements).toEqual([]);
    expect(activity).toEqual([]);
    expect(() => runtime.notifyNaturalBreak?.()).not.toThrow();
    const noBridge = createPlaygamaCommerceRuntime({ career: {} as CareerStore }, { bridge: null });
    expect(() => noBridge.notifyNaturalBreak?.()).not.toThrow();
    noBridge.dispose();
    runtime.dispose();
  });
});
