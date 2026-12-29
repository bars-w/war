import { describe, expect, it } from 'vitest';
import { CAREER_PROFILE_KEY, CareerStore } from '../features/career/career.store';
import type { CareerStorage } from '../features/career/career.store';
import type { VkAdsBridge } from '../platform/vk/vk-ads-factory';
import type {
  VkPaymentsBridge,
  VkPaymentsFetch,
  VkPaymentsFetchInit,
  VkPaymentsFetchResponse,
} from '../platform/vk/vk-payments-factory';
import { renderCommerceSection } from '../ui/hangar/commerce-ui';
import { createVkCommerce } from './commerce-vk';
import type { VkCommerceRuntimeOverrides } from './commerce-vk';

const NOW = Date.UTC(2026, 11, 29, 0, 0, 0);
const BASE = 'https://online.test';
const CATALOG_PATH = BASE + '/vk/payments/catalog';
const INVENTORY_PATH = BASE + '/vk/payments/inventory';
const TOKEN = 'shared-session-secret-token-7c1d';

class MemoryStorage implements CareerStorage {
  readonly data = new Map<string, string>();
  getItem(key: string): string | null {
    return this.data.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.data.set(key, value);
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

class FakeAdsBridge implements VkAdsBridge {
  readonly calls: Array<{ readonly method: string; readonly props: unknown }> = [];
  rewardReply: () => unknown = () => ({ result: true });
  interstitialReply: () => unknown = () => ({ result: true });
  showReply: (props: Record<string, unknown>) => unknown = () => ({ result: true });

  send(method: string, props?: unknown): Promise<unknown> {
    this.calls.push({ method, props });
    const record = isRecord(props) ? props : {};
    try {
      if (method === 'VKWebAppCheckNativeAds') {
        return Promise.resolve(record.ad_format === 'reward' ? this.rewardReply() : this.interstitialReply());
      }
      return Promise.resolve(this.showReply(record));
    } catch (error: unknown) {
      return Promise.reject(error instanceof Error ? error : new Error('ads bridge error'));
    }
  }

  showCalls(format?: string): unknown[] {
    return this.calls
      .filter((call) => call.method === 'VKWebAppShowNativeAds')
      .map((call) => (isRecord(call.props) ? call.props.ad_format : undefined))
      .filter((entry) => format === undefined || entry === format);
  }
}

class FakePaymentsBridge implements VkPaymentsBridge {
  readonly calls: Array<{ readonly method: string; readonly props: unknown }> = [];
  handler: (props: { readonly type: 'item'; readonly item: string }) => unknown = () => ({
    status: 'success',
    order_id: '100',
  });

  send(
    method: 'VKWebAppShowOrderBox',
    props: { readonly type: 'item'; readonly item: string },
  ): Promise<unknown> {
    this.calls.push({ method, props });
    try {
      return Promise.resolve(this.handler(props));
    } catch (error: unknown) {
      return Promise.reject(error instanceof Error ? error : new Error('payments bridge error'));
    }
  }
}

class FakeFetch {
  readonly requests: Array<{ readonly url: string; readonly init: VkPaymentsFetchInit }> = [];
  handler: (
    url: string,
    init: VkPaymentsFetchInit,
  ) => Promise<VkPaymentsFetchResponse> | VkPaymentsFetchResponse = () => json({});

  readonly fetch: VkPaymentsFetch = (url, init) => {
    this.requests.push({ url, init });
    return Promise.resolve().then(() => this.handler(url, init));
  };

  inventoryRequests(): Array<{ readonly url: string; readonly init: VkPaymentsFetchInit }> {
    return this.requests.filter((request) => request.url === INVENTORY_PATH);
  }
}

function json(value: unknown, status = 200): VkPaymentsFetchResponse {
  return { ok: status >= 200 && status < 300, status, json: () => Promise.resolve(value) };
}

function emptyInventory(): Record<string, unknown> {
  return { playerId: 'vk-1', environment: 'live', orders: [], entitlements: [], currencyCredits: [] };
}

function order(
  orderId: number,
  itemId: string,
  status: 'chargeable' | 'refunded' = 'chargeable',
  amount = 15,
): Record<string, unknown> {
  return {
    orderId,
    itemId,
    status,
    amount,
    currency: 'VK',
    createdAt: '2026-12-29T00:00:00.000Z',
    updatedAt: '2026-12-29T00:00:00.000Z',
  };
}

function entitlement(orderId: number, itemId: string, entitlementId: string) {
  return { orderId, itemId, entitlementId, grantedAt: '2026-12-29T00:00:00.000Z' };
}

function credit(orderId: number, itemId: string, amount: number) {
  return { orderId, itemId, amount, grantedAt: '2026-12-29T00:00:00.000Z' };
}

function inventoryWith(
  orders: readonly unknown[] = [],
  entitlements: readonly unknown[] = [],
  currencyCredits: readonly unknown[] = [],
): Record<string, unknown> {
  return { playerId: 'vk-1', environment: 'live', orders, entitlements, currencyCredits };
}

const SERVER_CATALOG = {
  environment: 'live',
  currency: 'VK',
  products: [
    {
      itemId: 'paint_polar_night',
      title: 'Полярная ночь',
      description: 'Окраска брони «Полярная ночь».',
      price: 15,
      discount: 0,
      expiration: 3600,
      grant: { kind: 'entitlement', entitlementId: 'paint:polar_night' },
    },
    {
      itemId: 'premium_credits_100',
      title: '100 премиум-кредитов',
      description: 'Внутренние премиум-кредиты для косметики.',
      price: 7,
      discount: 0,
      expiration: 3600,
      grant: { kind: 'premium_currency', amount: 100 },
    },
  ],
};

interface ServerState {
  catalogStatus: number;
  catalog: unknown;
  inventory: Record<string, unknown>;
}

function createServer(initial: Partial<ServerState> = {}) {
  const state: ServerState = {
    catalogStatus: initial.catalogStatus ?? 200,
    catalog: initial.catalog ?? SERVER_CATALOG,
    inventory: initial.inventory ?? emptyInventory(),
  };
  const fetch = new FakeFetch();
  fetch.handler = (url) => {
    if (url === CATALOG_PATH) {
      return json(
        state.catalogStatus === 200 ? state.catalog : { error: 'unavailable' },
        state.catalogStatus,
      );
    }
    if (url === INVENTORY_PATH) return json(state.inventory);
    return json({}, 404);
  };
  return { state, fetch };
}

function createRuntime(
  options: {
    readonly storage?: MemoryStorage;
    readonly server?: ReturnType<typeof createServer>;
    readonly overrides?: Partial<VkCommerceRuntimeOverrides>;
    readonly adsBridge?: FakeAdsBridge;
    readonly paymentsBridge?: FakePaymentsBridge;
    readonly withPayments?: boolean;
    readonly getToken?: () => Promise<string | null> | string | null;
    readonly now?: () => number;
  } = {},
) {
  const storage = options.storage ?? new MemoryStorage();
  const career = new CareerStore(storage, { now: () => NOW });
  const server = options.server ?? createServer();
  const adsBridge = options.adsBridge ?? new FakeAdsBridge();
  const paymentsBridge = options.paymentsBridge ?? new FakePaymentsBridge();
  let requestCounter = 0;
  const withPayments = options.withPayments !== false;
  const runtime = createVkCommerce(
    { career, storage },
    {
      bridge: adsBridge,
      ...(withPayments
        ? {
            paymentsBridge,
            paymentsFetch: server.fetch.fetch,
            paymentsPollDelaysMs: [0, 0, 0],
            serverUrl: BASE,
            getSessionToken: options.getToken ?? (() => TOKEN),
          }
        : {}),
      ...(options.now !== undefined ? { now: options.now } : {}),
      createRequestId: () => 'req-' + String(++requestCounter),
      ...(options.overrides ?? {}),
    },
  );
  return { storage, career, server, adsBridge, paymentsBridge, runtime };
}

async function flush(rounds = 40): Promise<void> {
  for (let index = 0; index < rounds; index += 1) await Promise.resolve();
}

function deferred<T>(): { readonly promise: Promise<T>; resolve(value: T): void } {
  let resolveValue: (value: T | PromiseLike<T>) => void = () => {};
  const promise = new Promise<T>((resolve) => {
    resolveValue = resolve;
  });
  return { promise, resolve: resolveValue };
}

describe('VK commerce with server-confirmed payments', () => {
  it('keeps rewarded ads available while the payments catalog is still loading', async () => {
    const catalogGate = deferred<VkPaymentsFetchResponse>();
    const pendingFetch = new FakeFetch();
    pendingFetch.handler = (url) => {
      if (url === CATALOG_PATH) return catalogGate.promise;
      return json(emptyInventory());
    };
    const h = createRuntime({ overrides: { paymentsFetch: pendingFetch.fetch } });
    const started = h.runtime.start();
    await flush();
    const pendingView = h.runtime.ui.view();
    expect(pendingView).toMatchObject({
      visible: true,
      adsOnly: true,
      purchasesAvailable: false,
      catalog: 'unavailable',
      products: [],
      rewarded: { amount: 15, busy: false, canWatch: true },
    });
    const pendingHtml = renderCommerceSection(pendingView);
    expect(pendingHtml).toContain('data-commerce-reward');
    expect(pendingHtml).not.toContain('data-commerce-buy');

    // Rewarded works while the catalog request is still pending.
    h.runtime.ui.watchRewarded();
    await flush();
    expect(h.adsBridge.showCalls('reward')).toEqual(['reward']);
    expect(h.career.view.meta.crystals).toBe(15);

    catalogGate.resolve(json(SERVER_CATALOG));
    await started;
    await flush(60);
    expect(h.runtime.ui.view()).toMatchObject({
      visible: true,
      adsOnly: false,
      purchasesAvailable: true,
      catalog: 'ready',
    });
    expect(h.runtime.ui.view().products.map((product) => product.id)).toEqual([
      'paint_polar_night',
      'premium_credits_100',
    ]);
    expect(h.career.view.meta.crystals).toBe(15);
    expect(h.paymentsBridge.calls).toEqual([]);
    h.runtime.dispose();
  });

  it('maps the server catalog to the storefront while rewarded and interstitial ads still work', async () => {
    let now = 1_000_000;
    const h = createRuntime({ now: () => now });
    let changes = 0;
    h.runtime.ui.subscribe(() => {
      changes += 1;
    });
    await h.runtime.start();
    expect(h.server.fetch.requests.map((request) => request.url)).toEqual([CATALOG_PATH, INVENTORY_PATH]);
    expect(h.server.fetch.requests[0]?.init.headers.Authorization).toBeUndefined();
    expect(h.server.fetch.requests[1]?.init.headers.Authorization).toBe('Bearer ' + TOKEN);

    const view = h.runtime.ui.view();
    expect(view).toMatchObject({
      visible: true,
      status: 'ready',
      purchasesAvailable: true,
      catalog: 'ready',
      rewarded: { amount: 15, busy: false, canWatch: true },
      balance: 0,
    });
    expect(view.adsOnly).toBe(false);
    expect(view.products.map((product) => product.id)).toEqual(['paint_polar_night', 'premium_credits_100']);
    expect(view.products[0]).toMatchObject({
      title: 'Полярная ночь',
      description: 'Окраска брони «Полярная ночь».',
      price: '15',
      currencyCode: 'VK',
      kind: 'entitlement',
      benefit: 'Окраска «Полярная ночь»',
      owned: false,
      canBuy: true,
    });
    expect(view.products[1]).toMatchObject({
      title: '100 премиум-кредитов',
      price: '7',
      currencyCode: 'VK',
      kind: 'consumable',
      benefit: '+100 ◆',
      canBuy: true,
    });
    const html = renderCommerceSection(view);
    expect(html).toContain('data-commerce-product="paint_polar_night"');
    expect(html).toContain('data-commerce-product="premium_credits_100"');
    expect(html).toContain('data-commerce-buy="paint_polar_night"');
    expect(html).toContain('>Купить<');
    expect(html).toContain('Смотреть рекламу +15 ◆');
    expect(html).toContain('data-commerce-reward');
    expect(html).not.toContain('Покупка наборов');
    expect(html).not.toContain('crystals_80');
    expect(h.paymentsBridge.calls).toEqual([]);

    // Purchase paint: client success alone is not enough; inventory confirms.
    h.paymentsBridge.handler = () => {
      h.server.state.inventory = inventoryWith(
        [order(101, 'paint_polar_night')],
        [entitlement(101, 'paint_polar_night', 'paint:polar_night')],
      );
      return { status: 'success', order_id: '101' };
    };
    h.runtime.ui.buy('paint_polar_night');
    await flush();
    expect(h.paymentsBridge.calls).toEqual([
      { method: 'VKWebAppShowOrderBox', props: { type: 'item', item: 'paint_polar_night' } },
    ]);
    expect(h.career.view.owned).toContain(10);
    expect(h.career.view.commerce?.ownedEntitlements).toEqual(['paint:polar_night']);
    expect(h.career.view.commerce?.transactions).toEqual([
      {
        transactionId: 'vk-order-101',
        productId: 'paint_polar_night',
        status: 'applied',
        grant: { kind: 'entitlement', entitlementId: 'paint:polar_night' },
      },
    ]);
    expect(h.runtime.ui.view().notice).toEqual({
      tone: 'success',
      message: 'Окраска «Полярная ночь» добавлена в коллекцию.',
    });
    expect(h.runtime.ui.view().products[0]).toMatchObject({ owned: true, canBuy: false });
    expect(h.runtime.ui.view().products[1]?.canBuy).toBe(true);

    // Rewarded ad keep working alongside payments (+15 to the same wallet).
    h.runtime.ui.watchRewarded();
    await flush();
    expect(h.adsBridge.showCalls('reward')).toEqual(['reward']);
    expect(h.career.view.meta.crystals).toBe(15);
    expect(h.career.view.commerce?.transactions.map((tx) => tx.transactionId)).toEqual([
      'vk-order-101',
      'reward:req-1',
    ]);
    expect(h.runtime.ui.view().balance).toBe(15);

    // Interstitial natural break keeps working with the same gate/cooldown.
    h.runtime.notifyNaturalBreak?.();
    await flush();
    expect(h.adsBridge.showCalls('interstitial')).toEqual(['interstitial']);
    h.runtime.notifyNaturalBreak?.();
    await flush();
    expect(h.adsBridge.showCalls('interstitial')).toHaveLength(1);
    now += 180_000;
    h.runtime.notifyNaturalBreak?.();
    await flush();
    expect(h.adsBridge.showCalls('interstitial')).toHaveLength(2);
    expect(changes).toBeGreaterThan(0);
    h.runtime.dispose();
  });

  it('credits premium currency once from inventory, updates the wallet, and stays idempotent after reload/open', async () => {
    const storage = new MemoryStorage();
    const server = createServer();
    const first = createRuntime({ storage, server });
    await first.runtime.start();
    first.paymentsBridge.handler = (props) => {
      expect(props).toEqual({ type: 'item', item: 'premium_credits_100' });
      server.state.inventory = inventoryWith(
        [order(202, 'premium_credits_100', 'chargeable', 7)],
        [],
        [credit(202, 'premium_credits_100', 100)],
      );
      return { status: 'success', order_id: '202' };
    };
    first.runtime.ui.buy('premium_credits_100');
    await flush();
    expect(first.career.view.meta.crystals).toBe(100);
    expect(first.career.view.commerce?.transactions).toEqual([
      {
        transactionId: 'vk-order-202',
        productId: 'premium_credits_100',
        status: 'applied',
        grant: { kind: 'consumable', currency: 'premium', amount: 100 },
      },
    ]);
    expect(first.runtime.ui.view().notice).toEqual({ tone: 'success', message: 'Начислено +100 ◆.' });
    expect(first.runtime.ui.view().balance).toBe(100);
    expect(renderCommerceSection(first.runtime.ui.view())).toContain('◆</span> <b>100</b>');
    const saved = storage.getItem(CAREER_PROFILE_KEY) ?? '';
    expect(saved).toContain('vk-order-202');
    expect(saved).not.toContain(TOKEN);
    first.runtime.dispose();

    // Reload: startup restore reads the same confirmed inventory; the durable
    // ledger rejects a duplicate transaction and the order box is never called.
    const reloaded = createRuntime({ storage, server });
    await reloaded.runtime.start();
    expect(reloaded.paymentsBridge.calls).toEqual([]);
    expect(reloaded.career.view.meta.crystals).toBe(100);
    expect(reloaded.career.view.commerce?.transactions).toHaveLength(1);
    expect(reloaded.career.view.commerce?.accounts.premium.balance).toBe(100);
    reloaded.runtime.ui.open();
    await flush(60);
    expect(reloaded.career.view.meta.crystals).toBe(100);
    expect(reloaded.career.view.commerce?.transactions).toHaveLength(1);
    expect(reloaded.paymentsBridge.calls).toEqual([]);
    reloaded.runtime.dispose();
  });

  it('returns pending on an unconfirmed order, grants nothing, then restores it after the callback arrives', async () => {
    const h = createRuntime();
    await h.runtime.start();
    h.paymentsBridge.handler = () => ({ status: 'success', order_id: '303' });
    h.runtime.ui.buy('premium_credits_100');
    await flush();
    expect(h.paymentsBridge.calls).toHaveLength(1);
    expect(h.career.view.meta.crystals).toBe(0);
    expect(h.career.view.commerce).toBeUndefined();
    expect(h.runtime.ui.view().notice).toEqual({
      tone: 'info',
      message:
        'Оплата ещё обрабатывается. Если покупка завершится, она восстановится при следующем открытии магазина.',
    });
    expect(h.runtime.ui.view().products[1]).toMatchObject({ canBuy: true, busy: false });

    // Server callback arrives later: store open triggers restore, no order box.
    h.server.state.inventory = inventoryWith(
      [order(303, 'premium_credits_100', 'chargeable', 7)],
      [],
      [credit(303, 'premium_credits_100', 100)],
    );
    h.runtime.ui.open();
    await flush(60);
    expect(h.paymentsBridge.calls).toHaveLength(1);
    expect(h.career.view.meta.crystals).toBe(100);
    expect(h.career.view.commerce?.transactions).toEqual([
      {
        transactionId: 'vk-order-303',
        productId: 'premium_credits_100',
        status: 'applied',
        grant: { kind: 'consumable', currency: 'premium', amount: 100 },
      },
    ]);
    expect(h.runtime.ui.view().notice).toEqual({
      tone: 'success',
      message: 'Восстановлено покупок: 1.',
    });
    // Another open is idempotent.
    h.runtime.ui.open();
    await flush(60);
    expect(h.career.view.meta.crystals).toBe(100);
    expect(h.career.view.commerce?.transactions).toHaveLength(1);
    expect(h.paymentsBridge.calls).toHaveLength(1);
    h.runtime.dispose();
  });

  it('restores confirmed entitlements/credits on startup, skips refunds/mismatches and never opens an order box', async () => {
    const server = createServer({
      inventory: inventoryWith(
        [
          order(100, 'paint_polar_night'),
          order(102, 'premium_credits_100', 'chargeable', 7),
          order(103, 'paint_polar_night', 'refunded'),
          order(104, 'paint_polar_night'),
          order(105, 'premium_credits_100', 'refunded', 7),
        ],
        [
          entitlement(100, 'paint_polar_night', 'paint:polar_night'),
          entitlement(103, 'paint_polar_night', 'paint:polar_night'),
          entitlement(104, 'paint_polar_night', 'paint:magma'),
        ],
        [credit(102, 'premium_credits_100', 100), credit(105, 'premium_credits_100', 100)],
      ),
    });
    const h = createRuntime({ server });
    await h.runtime.start();
    expect(h.paymentsBridge.calls).toEqual([]);
    expect(h.server.fetch.inventoryRequests()).toHaveLength(1);
    expect(h.career.view.owned).toContain(10);
    expect(h.career.view.meta.crystals).toBe(100);
    expect(h.career.view.commerce?.transactions.map((tx) => tx.transactionId)).toEqual([
      'vk-order-100',
      'vk-order-102',
    ]);
    expect(h.career.view.commerce?.ownedEntitlements).toEqual(['paint:polar_night']);
    expect(h.runtime.ui.view().notice).toEqual({
      tone: 'success',
      message: 'Восстановлено покупок: 2.',
    });
    expect(h.runtime.ui.view().products[0]).toMatchObject({ owned: true, canBuy: false });
    expect(h.paymentsBridge.calls).toEqual([]);
    expect(h.adsBridge.showCalls()).toEqual([]);
    h.runtime.dispose();
  });

  it('reconciles server-confirmed refunds through the real adapter: removes a refunded paint and debits premium balance', async () => {
    const h = createRuntime();
    await h.runtime.start();
    const orders: unknown[] = [];
    const entitlements: unknown[] = [];
    const credits: unknown[] = [];
    let nextOrder = 101;
    h.paymentsBridge.handler = (props) => {
      const orderId = nextOrder;
      nextOrder += 1;
      orders.push(order(orderId, props.item, 'chargeable', props.item === 'premium_credits_100' ? 7 : 15));
      if (props.item === 'paint_polar_night') {
        entitlements.push(entitlement(orderId, 'paint_polar_night', 'paint:polar_night'));
      } else {
        credits.push(credit(orderId, 'premium_credits_100', 100));
      }
      h.server.state.inventory = inventoryWith(orders, entitlements, credits);
      return { status: 'success', order_id: String(orderId) };
    };

    h.runtime.ui.buy('paint_polar_night');
    await flush();
    h.runtime.ui.buy('premium_credits_100');
    await flush();
    expect(h.career.view.owned).toContain(10);
    expect(h.career.view.meta.crystals).toBe(100);
    expect(h.career.view.commerce?.transactions.map((tx) => [tx.transactionId, tx.status])).toEqual([
      ['vk-order-101', 'applied'],
      ['vk-order-102', 'applied'],
    ]);
    expect(h.runtime.ui.view().balance).toBe(100);

    // Both orders are refunded server-side; the inventory no longer projects
    // their entitlements/credits, only refunded order rows.
    h.server.state.inventory = inventoryWith(
      [order(101, 'paint_polar_night', 'refunded'), order(102, 'premium_credits_100', 'refunded', 7)],
      [],
      [],
    );
    h.runtime.ui.open();
    await flush(90);
    expect(h.paymentsBridge.calls).toHaveLength(2);
    expect(h.career.view.owned).not.toContain(10);
    expect(h.career.view.meta.crystals).toBe(0);
    expect(h.career.view.commerce?.ownedEntitlements).toEqual([]);
    expect(h.career.view.commerce?.accounts.premium).toEqual({ balance: 0, debt: 0 });
    expect(h.career.view.commerce?.transactions).toEqual([
      {
        transactionId: 'vk-order-101',
        productId: 'paint_polar_night',
        status: 'refunded',
        grant: { kind: 'entitlement', entitlementId: 'paint:polar_night' },
      },
      {
        transactionId: 'vk-order-102',
        productId: 'premium_credits_100',
        status: 'refunded',
        grant: { kind: 'consumable', currency: 'premium', amount: 100 },
      },
    ]);
    expect(h.runtime.ui.view().notice).toEqual({
      tone: 'info',
      message: 'Возврат покупок учтён: 2.',
    });
    expect(h.runtime.ui.view().balance).toBe(0);
    expect(h.runtime.ui.view().products[0]).toMatchObject({ owned: false, canBuy: true });

    // Reopening with the same refunded snapshot is idempotent.
    h.runtime.ui.open();
    await flush(90);
    expect(h.career.view.meta.crystals).toBe(0);
    expect(h.career.view.owned).not.toContain(10);
    expect(h.career.view.commerce?.transactions).toHaveLength(2);
    expect(h.paymentsBridge.calls).toHaveLength(2);
    h.runtime.dispose();
  });

  it('reconciles mixed active grants and refunds at startup through authenticated inventory', async () => {
    const server = createServer({
      inventory: inventoryWith(
        [
          order(505, 'premium_credits_100', 'refunded', 7),
          order(507, 'premium_credits_100', 'chargeable', 7),
          order(508, 'paint_polar_night', 'refunded'),
        ],
        [],
        [credit(507, 'premium_credits_100', 100)],
      ),
    });
    const h = createRuntime({ server });
    // Local ledger already granted the two purchases that the server now reports as refunded.
    expect(
      h.career.applyCommerceGrant(
        { id: 'vk_credits_100', kind: 'consumable', currency: 'premium', amount: 100 },
        'vk-order-505',
      ).applied,
    ).toBe(true);
    expect(
      h.career.applyCommerceGrant(
        { id: 'paint_magma', kind: 'permanent', entitlementId: 'paint:magma' },
        'vk-order-508',
      ).applied,
    ).toBe(true);
    expect(h.career.shopItem(11)).toBe(true);
    expect(h.career.view.owned).toContain(11);
    expect(h.career.view.equipped).toEqual([11]);
    expect(h.career.view.meta.crystals).toBe(100);

    await h.runtime.start();
    expect(h.paymentsBridge.calls).toEqual([]);
    // +100 active grant, -100 refunded credit => 100; refunded paint removed/unequipped.
    expect(h.career.view.meta.crystals).toBe(100);
    expect(h.career.view.commerce?.accounts.premium).toEqual({ balance: 100, debt: 0 });
    expect(h.career.view.owned).not.toContain(11);
    expect(h.career.view.equipped).not.toContain(11);
    expect(h.career.view.commerce?.transactions.map((tx) => [tx.transactionId, tx.status])).toEqual([
      ['vk-order-505', 'refunded'],
      ['vk-order-508', 'refunded'],
      ['vk-order-507', 'applied'],
    ]);
    expect(h.runtime.ui.view().notice).toEqual({
      tone: 'success',
      message: 'Восстановлено покупок: 1, возвратов учтено: 2.',
    });
    expect(h.runtime.ui.view().balance).toBe(100);
    expect(h.runtime.ui.view().products[0]).toMatchObject({ owned: false, canBuy: true });
    h.runtime.dispose();
  });

  it('falls back to the ads-only storefront when payments are disabled and retries the catalog on store open', async () => {
    const server = createServer({ catalogStatus: 404 });
    const h = createRuntime({ server });
    await h.runtime.start();
    let view = h.runtime.ui.view();
    expect(view).toMatchObject({
      visible: true,
      purchasesAvailable: false,
      catalog: 'unavailable',
      products: [],
      rewarded: { amount: 15, busy: false, canWatch: true },
    });
    expect(view.adsOnly).toBe(true);
    let html = renderCommerceSection(view);
    expect(html).toContain('data-commerce-reward');
    expect(html).not.toContain('data-commerce-buy');
    expect(html).not.toContain('commerce-card');
    expect(html).not.toContain('Премиум-валюта');
    expect(html).not.toContain('15 VK');
    expect(h.paymentsBridge.calls).toEqual([]);

    // Rewarded still works while payments are disabled.
    h.runtime.ui.watchRewarded();
    await flush();
    expect(h.adsBridge.showCalls('reward')).toEqual(['reward']);
    expect(h.career.view.meta.crystals).toBe(15);

    // Server enables payments later: opening the store retries catalog load.
    server.state.catalogStatus = 200;
    let changes = 0;
    h.runtime.ui.subscribe(() => {
      changes += 1;
    });
    h.runtime.ui.open();
    await flush(80);
    view = h.runtime.ui.view();
    expect(view.products.map((product) => product.id)).toEqual(['paint_polar_night', 'premium_credits_100']);
    expect(view.adsOnly).toBe(false);
    expect(view.purchasesAvailable).toBe(true);
    expect(view.catalog).toBe('ready');
    expect(changes).toBeGreaterThan(0);
    expect(h.server.fetch.requests.filter((request) => request.url === CATALOG_PATH)).toHaveLength(2);
    html = renderCommerceSection(view);
    expect(html).toContain('data-commerce-buy="paint_polar_night"');
    expect(html).toContain('Смотреть рекламу +15 ◆');
    h.runtime.dispose();
  });

  it('keeps the previous ads-only runtime when no server URL/token provider is supplied or payments are forced off', async () => {
    const h = createRuntime({ withPayments: false });
    await h.runtime.start();
    expect(h.server.fetch.requests).toEqual([]);
    expect(h.runtime.ui.view()).toMatchObject({
      visible: true,
      adsOnly: true,
      purchasesAvailable: false,
      products: [],
      rewarded: { amount: 15, canWatch: true },
    });
    h.runtime.ui.watchRewarded();
    await flush();
    expect(h.career.view.meta.crystals).toBe(15);
    expect(h.adsBridge.showCalls('reward')).toEqual(['reward']);
    expect(h.paymentsBridge.calls).toEqual([]);
    h.runtime.dispose();

    // Explicit payments:null disables payments even if serverUrl/token are set.
    const off = createRuntime({ overrides: { payments: null } });
    await off.runtime.start();
    expect(off.runtime.ui.view()).toMatchObject({ adsOnly: true, products: [], purchasesAvailable: false });
    expect(off.server.fetch.requests).toEqual([]);
    off.runtime.dispose();
  });

  it('shows real catalog products but grants nothing when the session token is missing at purchase time', async () => {
    const h = createRuntime({ getToken: () => null });
    await h.runtime.start();
    expect(h.runtime.ui.view()).toMatchObject({ purchasesAvailable: true, adsOnly: false });
    expect(h.runtime.ui.view().products).toHaveLength(2);
    h.runtime.ui.buy('premium_credits_100');
    await flush();
    expect(h.paymentsBridge.calls).toHaveLength(1);
    expect(h.server.state.inventory).toEqual(emptyInventory());
    expect(h.career.view.meta.crystals).toBe(0);
    expect(h.career.view.commerce).toBeUndefined();
    expect(h.runtime.ui.view().notice).toEqual({
      tone: 'info',
      message:
        'Оплата ещё обрабатывается. Если покупка завершится, она восстановится при следующем открытии магазина.',
    });
    // Rewarded still works without an own-server session token.
    h.runtime.ui.watchRewarded();
    await flush();
    expect(h.career.view.meta.crystals).toBe(15);
    h.runtime.dispose();
  });

  it('does not grant anything when inventory says refunded, mismatched or the order box is cancelled', async () => {
    const h = createRuntime();
    await h.runtime.start();

    // Cancelled order box: no inventory confirmation attempt, no grant.
    h.paymentsBridge.handler = () => ({ status: 'cancel', order_id: '404' });
    h.runtime.ui.buy('premium_credits_100');
    await flush();
    expect(h.career.view.meta.crystals).toBe(0);
    expect(h.career.view.commerce).toBeUndefined();
    expect(h.runtime.ui.view().notice).toEqual({
      tone: 'info',
      message: 'Покупка отменена. Кристаллы не начислены.',
    });
    expect(h.paymentsBridge.calls).toHaveLength(1);

    // Refunded order in inventory: cancelled without grant.
    h.paymentsBridge.handler = () => {
      h.server.state.inventory = inventoryWith(
        [order(405, 'premium_credits_100', 'refunded', 7)],
        [],
        [credit(405, 'premium_credits_100', 100)],
      );
      return { status: 'success', order_id: '405' };
    };
    h.runtime.ui.buy('premium_credits_100');
    await flush();
    expect(h.paymentsBridge.calls).toHaveLength(2);
    expect(h.career.view.meta.crystals).toBe(0);
    expect(h.career.view.commerce).toBeUndefined();
    expect(h.runtime.ui.view().notice).toEqual({
      tone: 'info',
      message: 'Покупка отменена. Кристаллы не начислены.',
    });
    h.runtime.dispose();
  });

  it('disposes ads and payments adapters together and stays silent afterward', async () => {
    const h = createRuntime();
    await h.runtime.start();
    h.paymentsBridge.handler = () => ({ status: 'cancel' });
    h.runtime.ui.watchRewarded();
    await flush();
    const adsBeforeDispose = h.adsBridge.showCalls('reward').length;
    h.runtime.dispose();
    h.runtime.dispose();
    h.runtime.ui.watchRewarded();
    h.runtime.ui.buy('premium_credits_100');
    h.runtime.notifyNaturalBreak?.();
    await flush();
    expect(h.adsBridge.showCalls('reward')).toHaveLength(adsBeforeDispose);
    expect(h.paymentsBridge.calls).toEqual([]);
    expect(h.runtime.ui.view().visible).toBe(false);
    expect(h.runtime.ui.view().rewarded).toBeNull();
  });
});
