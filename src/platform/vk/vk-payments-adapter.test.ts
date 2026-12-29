import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_VK_PAYMENT_POLL_DELAYS_MS,
  VK_PAYMENTS_CATALOG_PATH,
  VK_PAYMENTS_INVENTORY_PATH,
  VkPaymentsAdapter,
  normalizeVkOrderId,
  vkOrderTransactionId,
} from './vk-payments-adapter';
import type {
  VkPaymentsAdapterOptions,
  VkPaymentsApi,
  VkPaymentsBridge,
  VkPaymentsFetch,
  VkPaymentsFetchInit,
  VkPaymentsFetchResponse,
  VkPaymentsTimers,
} from './vk-payments-adapter';

const TOKEN = 'session-secret-token-9f3a';
const BASE = 'https://online.test';
const CATALOG_PATH = BASE + VK_PAYMENTS_CATALOG_PATH;
const INVENTORY_PATH = BASE + VK_PAYMENTS_INVENTORY_PATH;

const CATALOG = {
  environment: 'live',
  currency: 'VK',
  products: [
    {
      itemId: 'paint_polar_night',
      title: 'Полярная ночь',
      description: 'Окраска брони «Полярная ночь».',
      photoUrl: 'https://cdn.example.test/paint.png',
      price: 15,
      discount: 0,
      expiration: 3600,
      grant: { kind: 'entitlement', entitlementId: 'paint:polar_night' },
    },
    {
      itemId: 'premium_credits_100',
      title: '100 премиум-кредитов',
      price: 7,
      discount: 2,
      grant: { kind: 'premium_currency', amount: 100 },
    },
    {
      itemId: 'tiny_pack',
      title: 'Tiny pack',
      description: '',
      price: 3,
      discount: 0,
      grant: { kind: 'premium_currency', amount: 5 },
    },
  ],
};

interface RecordedFetch {
  readonly url: string;
  readonly init: VkPaymentsFetchInit;
}

class FakeFetch {
  readonly requests: RecordedFetch[] = [];
  handler: (
    url: string,
    init: VkPaymentsFetchInit,
  ) => Promise<VkPaymentsFetchResponse> | VkPaymentsFetchResponse = () => json({});

  readonly fetch: VkPaymentsFetch = (url, init) => {
    this.requests.push({ url, init });
    return Promise.resolve().then(() => this.handler(url, init));
  };

  inventoryRequests(): RecordedFetch[] {
    return this.requests.filter((request) => request.url === INVENTORY_PATH);
  }

  catalogRequests(): RecordedFetch[] {
    return this.requests.filter((request) => request.url === CATALOG_PATH);
  }
}

function json(value: unknown, status = 200): VkPaymentsFetchResponse {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: () => Promise.resolve(value),
  };
}

function routedFetch(catalog: unknown = CATALOG, catalogStatus = 200, inventory: unknown = emptyInventory()) {
  const fetch = new FakeFetch();
  fetch.handler = (url) => {
    if (url === CATALOG_PATH) {
      return json(catalogStatus === 200 ? catalog : { error: 'failure' }, catalogStatus);
    }
    if (url === INVENTORY_PATH) return json(inventory);
    return json({}, 404);
  };
  return fetch;
}

function emptyInventory(): Record<string, unknown> {
  return { playerId: 'vk-1', environment: 'live', orders: [], entitlements: [], currencyCredits: [] };
}

function order(
  orderId: number | string,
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

function entitlement(orderId: number | string, itemId: string, entitlementId: string) {
  return { orderId, itemId, entitlementId, grantedAt: '2026-12-29T00:00:00.000Z' };
}

function credit(orderId: number | string, itemId: string, amount: number) {
  return { orderId, itemId, amount, grantedAt: '2026-12-29T00:00:00.000Z' };
}

function inventoryWith(
  orders: readonly unknown[] = [],
  entitlements: readonly unknown[] = [],
  currencyCredits: readonly unknown[] = [],
): Record<string, unknown> {
  return { playerId: 'vk-1', environment: 'live', orders, entitlements, currencyCredits };
}

class FakePaymentsBridge implements VkPaymentsBridge {
  readonly calls: Array<{ readonly method: string; readonly props: unknown }> = [];
  handler: (props: { readonly type: 'item'; readonly item: string }) => unknown = (props) => ({
    status: 'success',
    order_id: String(100 + (props.item.length % 10)),
  });

  send(
    method: 'VKWebAppShowOrderBox',
    props: { readonly type: 'item'; readonly item: string },
  ): Promise<unknown> {
    this.calls.push({ method, props });
    try {
      return Promise.resolve(this.handler(props));
    } catch (error: unknown) {
      return Promise.reject(error instanceof Error ? error : new Error('bridge failure'));
    }
  }
}

class FakeTimers implements VkPaymentsTimers {
  private nextId = 1;
  readonly tasks = new Map<number, { readonly callback: () => void; readonly delayMs: number }>();

  setTimeout(callback: () => void, delayMs: number): unknown {
    const id = this.nextId;
    this.nextId += 1;
    this.tasks.set(id, { callback, delayMs });
    return id;
  }

  clearTimeout(handle: unknown): void {
    if (typeof handle === 'number') this.tasks.delete(handle);
  }

  fireAll(): void {
    const pending = [...this.tasks.entries()];
    this.tasks.clear();
    for (const [, task] of pending) task.callback();
  }
}

function baseApi(overrides: Partial<VkPaymentsApi> = {}): VkPaymentsApi {
  return { baseUrl: BASE, getAccessToken: () => TOKEN, ...overrides };
}

function makeAdapter(
  fetch: FakeFetch,
  options: Partial<VkPaymentsAdapterOptions> = {},
  bridge: VkPaymentsBridge | null = new FakePaymentsBridge(),
): VkPaymentsAdapter {
  return new VkPaymentsAdapter({
    bridge,
    api: baseApi(),
    fetch: fetch.fetch,
    ...options,
  });
}

async function flush(rounds = 20): Promise<void> {
  for (let index = 0; index < rounds; index += 1) await Promise.resolve();
}

function deferred<T>(): {
  readonly promise: Promise<T>;
  resolve(value: T): void;
  reject(reason: unknown): void;
} {
  let resolveValue: (value: T | PromiseLike<T>) => void = () => {};
  let rejectValue: (reason?: unknown) => void = () => {};
  const promise = new Promise<T>((resolve, reject) => {
    resolveValue = resolve;
    rejectValue = reject;
  });
  return { promise, resolve: resolveValue, reject: rejectValue };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('VkPaymentsAdapter catalog and capabilities', () => {
  it('exposes the default polling schedule and canonical order transaction ids', () => {
    expect(DEFAULT_VK_PAYMENT_POLL_DELAYS_MS).toEqual([0, 400, 800, 1500, 2500]);
    expect(normalizeVkOrderId('000123')).toBe('123');
    expect(normalizeVkOrderId('9007199254740993')).toBe('9007199254740993');
    expect(normalizeVkOrderId(9007199254740991)).toBe('9007199254740991');
    expect(normalizeVkOrderId('0')).toBeNull();
    expect(normalizeVkOrderId('12a')).toBeNull();
    expect(normalizeVkOrderId(-1)).toBeNull();
    expect(normalizeVkOrderId(9007199254740992)).toBeNull();
    expect(vkOrderTransactionId('123')).toBe('vk-order-123');
  });

  it('is inert before initialize and loads only the public catalog without Authorization', async () => {
    const fetch = routedFetch();
    const adapter = makeAdapter(fetch);
    expect(adapter.status).toBe('unavailable');
    expect(adapter.capabilities()).toEqual({
      catalog: false,
      purchase: false,
      restore: false,
      consume: false,
    });
    expect(fetch.requests).toEqual([]);

    await adapter.initialize();
    expect(adapter.status).toBe('ready');
    expect(adapter.capabilities()).toEqual({ catalog: true, purchase: true, restore: true, consume: false });
    expect(fetch.requests).toHaveLength(1);
    const request = fetch.requests[0];
    expect(request?.url).toBe(CATALOG_PATH);
    expect(request?.init.method).toBe('GET');
    expect(request?.init.headers).toEqual({ Accept: 'application/json' });
    expect(JSON.stringify(request?.init)).not.toContain(TOKEN);

    const products = await adapter.listProducts();
    expect(products.map((item) => item.id)).toEqual([
      'paint_polar_night',
      'premium_credits_100',
      'tiny_pack',
    ]);
    expect(products[0]).toEqual({
      id: 'paint_polar_night',
      title: 'Полярная ночь',
      description: 'Окраска брони «Полярная ночь».',
      price: '15',
      currencyCode: 'VK',
      priceValue: 15,
    });
    // Discount is validated but never subtracted from the displayed price.
    expect(products[1]).toEqual({
      id: 'premium_credits_100',
      title: '100 премиум-кредитов',
      description: '100 премиум-кредитов',
      price: '7',
      currencyCode: 'VK',
      priceValue: 7,
    });
    expect(products[2]).toMatchObject({ id: 'tiny_pack', description: 'Tiny pack', price: '3' });
    expect(adapter.catalogGrants().get('paint_polar_night')).toEqual({
      kind: 'entitlement',
      entitlementId: 'paint:polar_night',
    });
    expect(adapter.catalogGrants().get('premium_credits_100')).toEqual({
      kind: 'premium_currency',
      amount: 100,
    });
    // initialize is idempotent: cached catalog, no new request.
    await adapter.initialize();
    expect(fetch.requests).toHaveLength(1);
  });

  it('supports a direct listProducts() call and returns a defensive copy', async () => {
    const fetch = routedFetch();
    const adapter = makeAdapter(fetch);
    const products = await adapter.listProducts();
    expect(products).toHaveLength(3);
    expect(adapter.status).toBe('ready');
    (products as unknown[]).length = 0;
    expect(await adapter.listProducts()).toHaveLength(3);
  });

  it('filters malformed, duplicated or unsafe products instead of inventing anything', async () => {
    const fetch = routedFetch({
      environment: 'live',
      currency: 'VK',
      products: [
        CATALOG.products[0],
        { ...CATALOG.products[0], title: 'Duplicate skipped' },
        {
          itemId: 'bad title',
          title: 'Bad',
          price: 5,
          discount: 0,
          grant: { kind: 'premium_currency', amount: 5 },
        },
        { itemId: 'no_title', price: 5, discount: 0, grant: { kind: 'premium_currency', amount: 5 } },
        {
          itemId: 'zero_price',
          title: 'Zero',
          price: 0,
          discount: 0,
          grant: { kind: 'premium_currency', amount: 5 },
        },
        {
          itemId: 'bad_discount',
          title: 'Disc',
          price: 5,
          discount: 5,
          grant: { kind: 'premium_currency', amount: 5 },
        },
        { itemId: 'bad_grant', title: 'Grant', price: 5, discount: 0, grant: { kind: 'lootbox' } },
        {
          itemId: 'bad_ent',
          title: 'Ent',
          price: 5,
          discount: 0,
          grant: { kind: 'entitlement', entitlementId: 'bad id!' },
        },
        {
          itemId: 'bad_photo',
          title: 'Photo',
          price: 5,
          discount: 0,
          photoUrl: 'javascript:alert(1)',
          grant: { kind: 'premium_currency', amount: 5 },
        },
        {
          itemId: 'good_credit',
          title: 'Good',
          price: 9,
          discount: 1,
          grant: { kind: 'premium_currency', amount: 50 },
        },
      ],
    });
    const adapter = makeAdapter(fetch);
    await adapter.initialize();
    const products = await adapter.listProducts();
    expect(products.map((item) => item.id)).toEqual(['paint_polar_night', 'good_credit']);
    expect(adapter.catalogGrants().size).toBe(2);
    expect(adapter.capabilities()).toMatchObject({
      catalog: true,
      purchase: true,
      restore: true,
      consume: false,
    });
  });

  it('fails closed on malformed catalog roots, 404/disabled backend and missing transport', async () => {
    for (const badRoot of [
      null,
      [],
      { environment: 'test', currency: 'VK', products: [] },
      { environment: 'live', currency: 'RUB', products: [] },
      { environment: 'live', currency: 'VK', products: 'nope' },
    ]) {
      const fetch = routedFetch(badRoot);
      const adapter = makeAdapter(fetch);
      await expect(adapter.initialize()).resolves.toBeUndefined();
      expect(adapter.status).toBe('failed');
      expect(adapter.capabilities()).toEqual({
        catalog: false,
        purchase: false,
        restore: false,
        consume: false,
      });
      expect(await adapter.listProducts()).toEqual([]);
    }

    const disabledFetch = routedFetch(CATALOG, 404);
    const disabled = makeAdapter(disabledFetch);
    await disabled.initialize();
    expect(disabled.status).toBe('unavailable');
    expect(disabled.capabilities()).toEqual({
      catalog: false,
      purchase: false,
      restore: false,
      consume: false,
    });
    expect(await disabled.listProducts()).toEqual([]);

    const serverErrorFetch = routedFetch(CATALOG, 503);
    const broken = makeAdapter(serverErrorFetch);
    await broken.initialize();
    expect(broken.status).toBe('failed');
    expect(await broken.listProducts()).toEqual([]);

    const noTransportFetch = routedFetch();
    const noApi = new VkPaymentsAdapter({
      bridge: new FakePaymentsBridge(),
      api: null,
      fetch: noTransportFetch.fetch,
    });
    expect(noApi.status).toBe('unavailable');
    await noApi.initialize();
    expect(noApi.status).toBe('unavailable');
    expect(await noApi.listProducts()).toEqual([]);

    const badUrlFetch = routedFetch();
    const badUrl = new VkPaymentsAdapter({
      bridge: new FakePaymentsBridge(),
      api: { baseUrl: 'ftp://bad', getAccessToken: () => TOKEN },
      fetch: badUrlFetch.fetch,
    });
    await badUrl.initialize();
    expect(badUrl.status).toBe('unavailable');
    expect(badUrlFetch.requests).toEqual([]);
  });

  it('allows an explicit retry after failed/unavailable catalog load', async () => {
    const fetch = routedFetch(CATALOG, 503);
    const adapter = makeAdapter(fetch);
    await adapter.initialize();
    expect(adapter.status).toBe('failed');
    expect(await adapter.listProducts()).toEqual([]);
    fetch.handler = (url) => (url === CATALOG_PATH ? json(CATALOG) : json(emptyInventory()));
    await adapter.initialize();
    expect(adapter.status).toBe('ready');
    expect((await adapter.listProducts()).map((item) => item.id)).toContain('paint_polar_night');
    expect(fetch.catalogRequests()).toHaveLength(2);
  });

  it('derives capabilities from catalog readiness and available bridge/token providers', async () => {
    const fetch = routedFetch();
    const noBridge = makeAdapter(fetch, {}, null);
    await noBridge.initialize();
    expect(noBridge.status).toBe('ready');
    expect(noBridge.capabilities()).toEqual({
      catalog: true,
      purchase: false,
      restore: true,
      consume: false,
    });
    expect(
      await noBridge.consume({ kind: 'entitlement', productId: 'x', entitlementId: 'y', transactionId: 'z' }),
    ).toBe('not_applicable');

    const noTokenFetch = routedFetch();
    const noToken = new VkPaymentsAdapter({
      bridge: new FakePaymentsBridge(),
      api: { baseUrl: BASE, getAccessToken: null as unknown as VkPaymentsApi['getAccessToken'] },
      fetch: noTokenFetch.fetch,
    });
    await noToken.initialize();
    expect(noToken.status).toBe('ready');
    expect(noToken.capabilities()).toEqual({
      catalog: true,
      purchase: false,
      restore: false,
      consume: false,
    });
  });
});

describe('VkPaymentsAdapter purchase confirmation', () => {
  it('opens the order box once and grants an entitlement only from chargeable inventory', async () => {
    const fetch = routedFetch();
    const bridge = new FakePaymentsBridge();
    let inventory = inventoryWith();
    fetch.handler = (url) => {
      if (url === CATALOG_PATH) return json(CATALOG);
      return json(inventory);
    };
    bridge.handler = () => {
      inventory = inventoryWith(
        [order(101, 'paint_polar_night')],
        [entitlement(101, 'paint_polar_night', 'paint:polar_night')],
      );
      return { status: 'success', order_id: '101' };
    };
    const adapter = makeAdapter(fetch, { pollDelaysMs: [0] }, bridge);
    await adapter.initialize();
    const outcome = await adapter.purchase('paint_polar_night');
    expect(outcome).toEqual({
      status: 'purchased',
      grant: {
        kind: 'entitlement',
        productId: 'paint_polar_night',
        entitlementId: 'paint:polar_night',
        transactionId: 'vk-order-101',
      },
    });
    expect(bridge.calls).toEqual([
      { method: 'VKWebAppShowOrderBox', props: { type: 'item', item: 'paint_polar_night' } },
    ]);
    const inventoryRequests = fetch.inventoryRequests();
    expect(inventoryRequests).toHaveLength(1);
    expect(inventoryRequests[0]).toMatchObject({
      url: INVENTORY_PATH,
      init: {
        method: 'GET',
        headers: { Accept: 'application/json', Authorization: 'Bearer ' + TOKEN },
      },
    });
    expect(inventoryRequests[0]?.url).not.toContain(TOKEN);
  });

  it('grants premium currency from a later inventory poll after a delayed server callback', async () => {
    const fetch = routedFetch();
    const bridge = new FakePaymentsBridge();
    let polls = 0;
    fetch.handler = (url) => {
      if (url === CATALOG_PATH) return json(CATALOG);
      polls += 1;
      if (polls === 1) return json(emptyInventory());
      return json(
        inventoryWith(
          [order(202, 'premium_credits_100', 'chargeable', 7)],
          [],
          [credit(202, 'premium_credits_100', 100)],
        ),
      );
    };
    bridge.handler = () => ({ status: 'success', order_id: '202' });
    const adapter = makeAdapter(fetch, { pollDelaysMs: [0, 0, 0] }, bridge);
    await adapter.initialize();
    const outcome = await adapter.purchase('premium_credits_100');
    expect(outcome).toEqual({
      status: 'purchased',
      grant: {
        kind: 'consumable',
        productId: 'premium_credits_100',
        currency: 'premium',
        amount: 100,
        transactionId: 'vk-order-202',
      },
    });
    expect(polls).toBe(2);
    expect(bridge.calls).toHaveLength(1);
  });

  it('normalizes VK string order ids against numeric server inventory without precision loss', async () => {
    const fetch = routedFetch();
    const bridge = new FakePaymentsBridge();
    const big = '9007199254740993';
    fetch.handler = (url, init) => {
      if (url === CATALOG_PATH) return json(CATALOG);
      expect(init.headers.Authorization).toBe('Bearer ' + TOKEN);
      return json(
        inventoryWith(
          [order(Number(big), 'premium_credits_100')],
          [],
          [credit(Number(big), 'premium_credits_100', 100)],
        ),
      );
    };
    bridge.handler = () => ({ status: 'success', order_id: big });
    const adapter = makeAdapter(fetch, { pollDelaysMs: [0] }, bridge);
    await adapter.initialize();
    // Number(big) is not a safe integer, so the server row is rejected rather
    // than silently rounded; the result stays pending with no grant.
    const unsafe = await adapter.purchase('premium_credits_100');
    expect(unsafe).toEqual({ status: 'pending', errorCode: 'confirmation_timeout' });

    fetch.handler = (url) => {
      if (url === CATALOG_PATH) return json(CATALOG);
      return json(
        inventoryWith(
          [order(9007199254740991, 'premium_credits_100')],
          [],
          [credit(9007199254740991, 'premium_credits_100', 100)],
        ),
      );
    };
    bridge.handler = () => ({ status: 'success', order_id: '0009007199254740991' });
    const safe = await adapter.purchase('premium_credits_100');
    expect(safe).toEqual({
      status: 'purchased',
      grant: {
        kind: 'consumable',
        productId: 'premium_credits_100',
        currency: 'premium',
        amount: 100,
        transactionId: 'vk-order-9007199254740991',
      },
    });
  });

  it('accepts the legacy official {success:true, order_id} acknowledgement but still requires inventory', async () => {
    const fetch = routedFetch();
    const bridge = new FakePaymentsBridge();
    let inventory = inventoryWith();
    fetch.handler = (url) => (url === CATALOG_PATH ? json(CATALOG) : json(inventory));
    bridge.handler = () => {
      inventory = inventoryWith(
        [order(77, 'premium_credits_100')],
        [],
        [credit(77, 'premium_credits_100', 100)],
      );
      return { success: true, order_id: '77' };
    };
    const adapter = makeAdapter(fetch, { pollDelaysMs: [0] }, bridge);
    await adapter.initialize();
    expect(await adapter.purchase('premium_credits_100')).toEqual({
      status: 'purchased',
      grant: {
        kind: 'consumable',
        productId: 'premium_credits_100',
        currency: 'premium',
        amount: 100,
        transactionId: 'vk-order-77',
      },
    });
  });

  it('returns pending when the order never appears in inventory, with no grant and no payment retry', async () => {
    const fetch = routedFetch();
    const bridge = new FakePaymentsBridge();
    bridge.handler = () => ({ status: 'success', order_id: '555' });
    const adapter = makeAdapter(fetch, { pollDelaysMs: [0, 0, 0] }, bridge);
    await adapter.initialize();
    const outcome = await adapter.purchase('premium_credits_100');
    expect(outcome).toEqual({ status: 'pending', errorCode: 'confirmation_timeout' });
    expect(bridge.calls).toHaveLength(1);
    expect(fetch.inventoryRequests()).toHaveLength(3);
  });

  it('stops polling on the injected clock deadline before later attempts', async () => {
    const fetch = routedFetch();
    const bridge = new FakePaymentsBridge();
    bridge.handler = () => ({ status: 'success', order_id: '556' });
    const timers = new FakeTimers();
    let now = 1_000;
    const adapter = makeAdapter(
      fetch,
      {
        pollDelaysMs: [0, 500, 500],
        pollTimeoutMs: 600,
        now: () => now,
        timers,
      },
      bridge,
    );
    await adapter.initialize();
    const pending = adapter.purchase('premium_credits_100');
    await flush();
    expect(fetch.inventoryRequests()).toHaveLength(1);
    expect(timers.tasks.size).toBe(1);
    now += 700;
    timers.fireAll();
    const outcome = await pending;
    expect(outcome).toEqual({ status: 'pending', errorCode: 'confirmation_timeout' });
    expect(fetch.inventoryRequests()).toHaveLength(1);
    expect(timers.tasks.size).toBe(0);
  });

  it('never opens the order box for an unknown, not-yet-loaded or disposed adapter state', async () => {
    const fetch = routedFetch();
    const bridge = new FakePaymentsBridge();
    const adapter = makeAdapter(fetch, { pollDelaysMs: [0] }, bridge);
    // Not initialized yet.
    expect(await adapter.purchase('paint_polar_night')).toEqual({
      status: 'unavailable',
      errorCode: 'not_ready',
    });
    expect(bridge.calls).toEqual([]);
    await adapter.initialize();
    expect(await adapter.purchase('unknown_sku')).toEqual({
      status: 'failed',
      errorCode: 'unknown_product',
    });
    expect(await adapter.purchase('painter')).toEqual({ status: 'failed', errorCode: 'unknown_product' });
    expect(bridge.calls).toEqual([]);
    adapter.dispose();
    expect(await adapter.purchase('paint_polar_night')).toEqual({
      status: 'unavailable',
      errorCode: 'disposed',
    });
    expect(bridge.calls).toEqual([]);
  });

  it('maps cancel/fail/reject/malformed order box without polling, token use or a second call', async () => {
    const cases: Array<{
      readonly name: string;
      readonly handler: FakePaymentsBridge['handler'];
      readonly expected: { readonly status: string; readonly errorCode: string };
      readonly legacyFalse?: boolean;
    }> = [
      {
        name: 'cancel',
        handler: () => ({ status: 'cancel', order_id: '1' }),
        expected: { status: 'cancelled', errorCode: 'sdk_cancelled' },
      },
      {
        name: 'fail',
        handler: () => ({ status: 'fail', order_id: '1' }),
        expected: { status: 'failed', errorCode: 'order_failed' },
      },
      {
        name: 'reject',
        handler: () => Promise.reject(new Error('platform declined SECRET')),
        expected: { status: 'failed', errorCode: 'sdk_error' },
      },
      {
        name: 'malformed',
        handler: () => 'nope',
        expected: { status: 'failed', errorCode: 'invalid_response' },
      },
      {
        name: 'missing order id',
        handler: () => ({ status: 'success' }),
        expected: { status: 'failed', errorCode: 'invalid_response' },
      },
      {
        name: 'legacy false',
        handler: () => ({ success: false, order_id: '1' }),
        expected: { status: 'failed', errorCode: 'order_failed' },
      },
    ];
    for (const testCase of cases) {
      const fetch = routedFetch();
      const bridge = new FakePaymentsBridge();
      bridge.handler = testCase.handler;
      let tokenCalls = 0;
      const adapter = new VkPaymentsAdapter({
        bridge,
        api: baseApi({
          getAccessToken: () => {
            tokenCalls += 1;
            return TOKEN;
          },
        }),
        fetch: fetch.fetch,
        pollDelaysMs: [0],
      });
      await adapter.initialize();
      const outcome = await adapter.purchase('premium_credits_100');
      expect(outcome, testCase.name).toEqual(testCase.expected);
      expect(bridge.calls, testCase.name).toHaveLength(1);
      expect(fetch.inventoryRequests(), testCase.name).toHaveLength(0);
      expect(tokenCalls, testCase.name).toBe(0);
      expect(JSON.stringify(outcome)).not.toContain('SECRET');
    }
  });

  it('handles a synchronous bridge.send throw as a safe failure', async () => {
    const fetch = routedFetch();
    const throwingBridge: VkPaymentsBridge = {
      send(): Promise<unknown> {
        throw new Error('sync throw');
      },
    };
    const adapter = makeAdapter(fetch, { pollDelaysMs: [0] }, throwingBridge);
    await adapter.initialize();
    expect(await adapter.purchase('premium_credits_100')).toEqual({
      status: 'failed',
      errorCode: 'sdk_error',
    });
    expect(fetch.inventoryRequests()).toHaveLength(0);
  });

  it('returns pending without inventory access when no usable session token is available after order success', async () => {
    const providers: Array<{
      readonly name: string;
      readonly provider: () => Promise<string | null> | string | null;
    }> = [
      { name: 'null', provider: () => null },
      { name: 'empty', provider: () => '   ' },
      { name: 'control', provider: () => 'token\nX-Evil: 1' },
      {
        name: 'throw',
        provider: () => {
          throw new Error('provider failed with SECRET');
        },
      },
      { name: 'reject', provider: () => Promise.reject(new Error('provider rejected SECRET')) },
    ];
    for (const testCase of providers) {
      const fetch = routedFetch();
      const bridge = new FakePaymentsBridge();
      bridge.handler = () => ({ status: 'success', order_id: '909' });
      const adapter = new VkPaymentsAdapter({
        bridge,
        api: baseApi({ getAccessToken: testCase.provider }),
        fetch: fetch.fetch,
        pollDelaysMs: [0],
      });
      await adapter.initialize();
      const outcome = await adapter.purchase('premium_credits_100');
      expect(outcome, testCase.name).toEqual({ status: 'pending', errorCode: 'auth_required' });
      expect(fetch.inventoryRequests(), testCase.name).toHaveLength(0);
      expect(bridge.calls, testCase.name).toHaveLength(1);
      expect(JSON.stringify(outcome), testCase.name).not.toContain('SECRET');
    }
  });

  it('maps inventory 401/network/malformed/refunded/mismatched states to no grant', async () => {
    const run = async (
      fetch: FakeFetch,
      bridge: FakePaymentsBridge,
      productId = 'premium_credits_100',
      delays: readonly number[] = [0, 0],
    ) => {
      const adapter = makeAdapter(fetch, { pollDelaysMs: delays }, bridge);
      await adapter.initialize();
      return adapter.purchase(productId);
    };
    const successBridge = () => {
      const bridge = new FakePaymentsBridge();
      bridge.handler = () => ({ status: 'success', order_id: '808' });
      return bridge;
    };

    const unauthorized = routedFetch(CATALOG, 200, {});
    unauthorized.handler = (url) => (url === CATALOG_PATH ? json(CATALOG) : json({}, 401));
    const unauthOutcome = await run(unauthorized, successBridge());
    expect(unauthOutcome).toEqual({ status: 'pending', errorCode: 'unauthorized' });
    expect(unauthorized.inventoryRequests()).toHaveLength(1);

    const network = routedFetch();
    network.handler = (url) => {
      if (url === CATALOG_PATH) return json(CATALOG);
      throw new Error('network error with ' + TOKEN);
    };
    const networkOutcome = await run(network, successBridge());
    expect(networkOutcome).toEqual({ status: 'pending', errorCode: 'inventory_unavailable' });
    expect(JSON.stringify(networkOutcome)).not.toContain(TOKEN);
    expect(network.inventoryRequests()).toHaveLength(2);

    const malformed = routedFetch(CATALOG, 200, {
      playerId: 'vk-1',
      environment: 'live',
      orders: 'bad',
      entitlements: [],
      currencyCredits: [],
    });
    const malformedOutcome = await run(malformed, successBridge());
    expect(malformedOutcome).toEqual({ status: 'pending', errorCode: 'invalid_inventory' });

    const refunded = routedFetch(
      CATALOG,
      200,
      inventoryWith(
        [order(808, 'premium_credits_100', 'refunded', 7)],
        [],
        [credit(808, 'premium_credits_100', 100)],
      ),
    );
    expect(await run(refunded, successBridge())).toEqual({
      status: 'cancelled',
      errorCode: 'order_refunded',
    });

    const missingGrant = routedFetch(CATALOG, 200, inventoryWith([order(808, 'premium_credits_100')]));
    expect(await run(missingGrant, successBridge())).toEqual({
      status: 'failed',
      errorCode: 'grant_mismatch',
    });

    const wrongItem = routedFetch(
      CATALOG,
      200,
      inventoryWith([order(808, 'paint_polar_night')], [], [credit(808, 'paint_polar_night', 100)]),
    );
    expect(await run(wrongItem, successBridge())).toEqual({ status: 'failed', errorCode: 'grant_mismatch' });

    const wrongCredit = routedFetch(
      CATALOG,
      200,
      inventoryWith([order(808, 'premium_credits_100')], [], [credit(808, 'premium_credits_100', 1000)]),
    );
    expect(await run(wrongCredit, successBridge())).toEqual({
      status: 'failed',
      errorCode: 'grant_mismatch',
    });

    const entitlementBridge = new FakePaymentsBridge();
    entitlementBridge.handler = () => ({ status: 'success', order_id: '809' });
    const wrongEntitlement = routedFetch(
      CATALOG,
      200,
      inventoryWith(
        [order(809, 'paint_polar_night')],
        [entitlement(809, 'paint_polar_night', 'paint:magma')],
      ),
    );
    expect(await run(wrongEntitlement, entitlementBridge, 'paint_polar_night')).toEqual({
      status: 'failed',
      errorCode: 'grant_mismatch',
    });

    const mismatchedCreditItem = routedFetch(
      CATALOG,
      200,
      inventoryWith([order(808, 'premium_credits_100')], [], [credit(808, 'paint_polar_night', 100)]),
    );
    expect(await run(mismatchedCreditItem, successBridge())).toEqual({
      status: 'failed',
      errorCode: 'grant_mismatch',
    });

    const unknownOrderItem = routedFetch(CATALOG, 200, inventoryWith([order(808, 'unlisted_item')]));
    expect(await run(unknownOrderItem, successBridge())).toEqual({
      status: 'failed',
      errorCode: 'grant_mismatch',
    });
  });

  it('rejects a concurrent purchase with busy and never calls the order box twice', async () => {
    const fetch = routedFetch();
    const bridge = new FakePaymentsBridge();
    const pendingBox = deferred<unknown>();
    bridge.handler = () => pendingBox.promise;
    const adapter = makeAdapter(fetch, { pollDelaysMs: [0] }, bridge);
    await adapter.initialize();

    const first = adapter.purchase('paint_polar_night');
    await flush();
    expect(bridge.calls).toHaveLength(1);
    expect(await adapter.purchase('premium_credits_100')).toEqual({ status: 'failed', errorCode: 'busy' });
    expect(bridge.calls).toHaveLength(1);

    pendingBox.resolve({ status: 'cancel' });
    expect(await first).toEqual({ status: 'cancelled', errorCode: 'sdk_cancelled' });
    // After settle, a new explicit attempt is allowed (still one bridge call per attempt).
    bridge.handler = () => ({ status: 'fail' });
    expect(await adapter.purchase('premium_credits_100')).toEqual({
      status: 'failed',
      errorCode: 'order_failed',
    });
    expect(bridge.calls).toHaveLength(2);
  });

  it('cancels polling timers on dispose and resolves the pending purchase without a grant', async () => {
    const fetch = routedFetch();
    const bridge = new FakePaymentsBridge();
    bridge.handler = () => ({ status: 'success', order_id: '1234' });
    const timers = new FakeTimers();
    const adapter = makeAdapter(fetch, { pollDelaysMs: [0, 5_000, 5_000], now: () => 0, timers }, bridge);
    await adapter.initialize();
    const pending = adapter.purchase('premium_credits_100');
    await flush();
    expect(fetch.inventoryRequests()).toHaveLength(1);
    expect(timers.tasks.size).toBe(1);
    adapter.dispose();
    expect(await pending).toEqual({ status: 'failed', errorCode: 'disposed' });
    expect(timers.tasks.size).toBe(0);
    await flush();
    expect(timers.tasks.size).toBe(0);
    expect(fetch.inventoryRequests()).toHaveLength(1);
    expect(bridge.calls).toHaveLength(1);
    // Idempotent terminal dispose.
    expect(() => adapter.dispose()).not.toThrow();
    expect(adapter.status).toBe('unavailable');
    expect(adapter.capabilities()).toEqual({
      catalog: false,
      purchase: false,
      restore: false,
      consume: false,
    });
  });

  it('disposing during a pending order box settles safely and cancels the managed wait', async () => {
    const fetch = routedFetch();
    const bridge = new FakePaymentsBridge();
    const box = deferred<unknown>();
    bridge.handler = () => box.promise;
    const adapter = makeAdapter(fetch, { pollDelaysMs: [0] }, bridge);
    await adapter.initialize();
    const pending = adapter.purchase('premium_credits_100');
    await flush();
    adapter.dispose();
    expect(await pending).toEqual({ status: 'failed', errorCode: 'disposed' });
    box.resolve({ status: 'success', order_id: '99' });
    await flush();
    expect(fetch.inventoryRequests()).toHaveLength(0);
  });

  it('never logs or returns the session token or raw SDK errors', async () => {
    const logs = {
      log: vi.spyOn(console, 'log').mockImplementation(() => {}),
      warn: vi.spyOn(console, 'warn').mockImplementation(() => {}),
      error: vi.spyOn(console, 'error').mockImplementation(() => {}),
      info: vi.spyOn(console, 'info').mockImplementation(() => {}),
    };
    const fetch = routedFetch();
    const bridge = new FakePaymentsBridge();
    bridge.handler = () => ({ status: 'success', order_id: '4242' });
    fetch.handler = (url) => {
      if (url === CATALOG_PATH) return json(CATALOG);
      return json(
        inventoryWith([order(4242, 'premium_credits_100')], [], [credit(4242, 'premium_credits_100', 100)]),
      );
    };
    const adapter = makeAdapter(fetch, { pollDelaysMs: [0] }, bridge);
    await adapter.initialize();
    const outcome = await adapter.purchase('premium_credits_100');
    expect(JSON.stringify(outcome)).not.toContain(TOKEN);
    expect(JSON.stringify(outcome)).not.toContain('paint:polar_night');
    for (const spy of Object.values(logs)) expect(spy).not.toHaveBeenCalled();
    for (const request of fetch.requests) {
      expect(request.url).not.toContain(TOKEN);
      expect(JSON.stringify(request.init.headers)).not.toContain('Cookie');
    }
  });
});

describe('VkPaymentsAdapter restore and consume', () => {
  it('restores entitlements and credits only from live chargeable inventory matching the catalog', async () => {
    const fetch = routedFetch();
    const bridge = new FakePaymentsBridge();
    const inventory = inventoryWith(
      [
        order(101, 'paint_polar_night'),
        order(102, 'premium_credits_100', 'chargeable', 7),
        order(103, 'paint_polar_night', 'refunded'),
        order(104, 'paint_polar_night'),
        order(106, 'premium_credits_100', 'refunded', 7),
      ],
      [
        entitlement(101, 'paint_polar_night', 'paint:polar_night'),
        entitlement(101, 'paint_polar_night', 'paint:polar_night'),
        entitlement(103, 'paint_polar_night', 'paint:polar_night'),
        entitlement(104, 'paint_polar_night', 'paint:magma'),
        entitlement(999, 'paint_polar_night', 'paint:polar_night'),
      ],
      [
        credit(102, 'premium_credits_100', 100),
        credit(102, 'premium_credits_100', 100),
        credit(106, 'premium_credits_100', 100),
        credit(107, 'premium_credits_100', 999),
        credit(108, 'tiny_pack', 10),
      ],
    );
    fetch.handler = (url) => (url === CATALOG_PATH ? json(CATALOG) : json(inventory));
    const adapter = makeAdapter(fetch, {}, bridge);
    await adapter.initialize();
    const grants = await adapter.restore();
    expect(grants).toEqual([
      {
        kind: 'entitlement',
        productId: 'paint_polar_night',
        entitlementId: 'paint:polar_night',
        transactionId: 'vk-order-101',
      },
      {
        kind: 'consumable',
        productId: 'premium_credits_100',
        currency: 'premium',
        amount: 100,
        transactionId: 'vk-order-102',
      },
    ]);
    expect(bridge.calls).toEqual([]);
    expect(fetch.catalogRequests()).toHaveLength(1);
    expect(fetch.inventoryRequests()).toHaveLength(1);
    expect(fetch.inventoryRequests()[0]?.init.headers).toEqual({
      Accept: 'application/json',
      Authorization: 'Bearer ' + TOKEN,
    });
  });

  it('restore works before explicit initialize and dedupes by transaction id', async () => {
    const fetch = routedFetch();
    fetch.handler = (url) => {
      if (url === CATALOG_PATH) return json(CATALOG);
      return json(
        inventoryWith(
          [order(50, 'premium_credits_100'), order(50, 'premium_credits_100')],
          [],
          [credit(50, 'premium_credits_100', 100), credit('00050', 'premium_credits_100', 100)],
        ),
      );
    };
    const adapter = makeAdapter(fetch);
    const grants = await adapter.restore();
    expect(grants).toHaveLength(1);
    expect(grants[0]).toMatchObject({ transactionId: 'vk-order-50', amount: 100 });
    expect(adapter.status).toBe('ready');
  });

  it('returns no restore grants on missing token, 401, network error, malformed inventory or unavailable catalog', async () => {
    // Missing token: no authenticated inventory call at all.
    const noTokenFetch = routedFetch();
    const noToken = new VkPaymentsAdapter({
      bridge: new FakePaymentsBridge(),
      api: baseApi({ getAccessToken: () => null }),
      fetch: noTokenFetch.fetch,
    });
    expect(await noToken.restore()).toEqual([]);
    expect(noTokenFetch.inventoryRequests()).toHaveLength(0);

    // 401/network/malformed.
    const cases: Array<{ readonly name: string; readonly handler: FakeFetch['handler'] }> = [
      { name: '401', handler: (url) => (url === CATALOG_PATH ? json(CATALOG) : json({}, 401)) },
      { name: '403', handler: (url) => (url === CATALOG_PATH ? json(CATALOG) : json({}, 403)) },
      {
        name: 'network',
        handler: (url) => {
          if (url === CATALOG_PATH) return json(CATALOG);
          throw new Error('network failed SECRET');
        },
      },
      {
        name: 'malformed root',
        handler: (url) => (url === CATALOG_PATH ? json(CATALOG) : json({ orders: [] })),
      },
      {
        name: 'wrong env',
        handler: (url) =>
          url === CATALOG_PATH ? json(CATALOG) : json({ ...emptyInventory(), environment: 'test' }),
      },
    ];
    for (const testCase of cases) {
      const fetch = new FakeFetch();
      fetch.handler = testCase.handler;
      const adapter = makeAdapter(fetch);
      expect(await adapter.restore(), testCase.name).toEqual([]);
    }

    const failedCatalog = routedFetch(CATALOG, 404);
    const unavailable = makeAdapter(failedCatalog);
    expect(await unavailable.restore()).toEqual([]);
    expect(failedCatalog.inventoryRequests()).toHaveLength(0);
  });

  it('consume is always not_applicable and never calls bridge or fetch', async () => {
    const fetch = routedFetch();
    const bridge = new FakePaymentsBridge();
    const adapter = makeAdapter(fetch, {}, bridge);
    await adapter.initialize();
    expect(
      await adapter.consume({
        kind: 'entitlement',
        productId: 'paint_polar_night',
        entitlementId: 'paint:polar_night',
        transactionId: 'vk-order-101',
      }),
    ).toBe('not_applicable');
    expect(
      await adapter.consume({
        kind: 'consumable',
        productId: 'premium_credits_100',
        currency: 'premium',
        amount: 100,
        transactionId: 'vk-order-102',
      }),
    ).toBe('not_applicable');
    expect(bridge.calls).toEqual([]);
    expect(fetch.requests).toHaveLength(1);
  });
});

describe('VkPaymentsAdapter refund reconciliation snapshot', () => {
  it('exposes refunded order transaction ids from authenticated live inventory on restore', async () => {
    const fetch = routedFetch();
    const bridge = new FakePaymentsBridge();
    fetch.handler = (url) => {
      if (url === CATALOG_PATH) return json(CATALOG);
      return json(
        inventoryWith(
          [
            order(101, 'paint_polar_night'),
            order(405, 'paint_polar_night', 'refunded'),
            order(102, 'premium_credits_100', 'chargeable', 7),
            order('000405', 'paint_polar_night', 'refunded'),
            order('9007199254740993', 'premium_credits_100', 'refunded', 7),
          ],
          [entitlement(101, 'paint_polar_night', 'paint:polar_night')],
          [credit(102, 'premium_credits_100', 100)],
        ),
      );
    };
    const adapter = makeAdapter(fetch, {}, bridge);
    expect(adapter.revocations()).toEqual([]);
    await adapter.initialize();
    // The public catalog never populates or confirms refunds.
    expect(adapter.revocations()).toEqual([]);
    const grants = await adapter.restore();
    expect(grants.map((grant) => grant.transactionId)).toEqual(['vk-order-101', 'vk-order-102']);
    expect(adapter.revocations()).toEqual(['vk-order-405', 'vk-order-9007199254740993']);
    expect(fetch.inventoryRequests()).toHaveLength(1);
    expect(fetch.inventoryRequests()[0]?.init.headers.Authorization).toBe('Bearer ' + TOKEN);
    expect(bridge.calls).toEqual([]);
    // Defensive copy: caller mutation cannot alter the snapshot.
    const copy = adapter.revocations() as string[];
    copy.push('vk-order-tamper');
    expect(adapter.revocations()).toEqual(['vk-order-405', 'vk-order-9007199254740993']);
  });

  it('never invents or clears revocations on 401, network error or malformed inventory', async () => {
    const freshFetch = routedFetch(CATALOG, 200, {});
    freshFetch.handler = (url) => (url === CATALOG_PATH ? json(CATALOG) : json({}, 401));
    const fresh = makeAdapter(freshFetch);
    expect(await fresh.restore()).toEqual([]);
    expect(fresh.revocations()).toEqual([]);

    const fetch = routedFetch(
      CATALOG,
      200,
      inventoryWith([order(500, 'premium_credits_100', 'refunded', 7)]),
    );
    const adapter = makeAdapter(fetch);
    expect(await adapter.restore()).toEqual([]);
    expect(adapter.revocations()).toEqual(['vk-order-500']);

    fetch.handler = (url) => (url === CATALOG_PATH ? json(CATALOG) : json({}, 401));
    expect(await adapter.restore()).toEqual([]);
    expect(adapter.revocations()).toEqual(['vk-order-500']);

    fetch.handler = (url) => {
      if (url === CATALOG_PATH) return json(CATALOG);
      throw new Error('network failed SECRET');
    };
    expect(await adapter.restore()).toEqual([]);
    expect(adapter.revocations()).toEqual(['vk-order-500']);

    fetch.handler = (url) =>
      url === CATALOG_PATH
        ? json(CATALOG)
        : json({
            playerId: 'vk-1',
            environment: 'live',
            orders: 'bad',
            entitlements: [],
            currencyCredits: [],
          });
    expect(await adapter.restore()).toEqual([]);
    expect(adapter.revocations()).toEqual(['vk-order-500']);

    // A valid newer snapshot without refunds replaces (clears) the list.
    fetch.handler = (url) => (url === CATALOG_PATH ? json(CATALOG) : json(emptyInventory()));
    expect(await adapter.restore()).toEqual([]);
    expect(adapter.revocations()).toEqual([]);

    // A newer snapshot with a different refunded order replaces, not accumulates.
    fetch.handler = (url) =>
      url === CATALOG_PATH
        ? json(CATALOG)
        : json(inventoryWith([order(600, 'premium_credits_100', 'refunded', 7)]));
    await adapter.restore();
    expect(adapter.revocations()).toEqual(['vk-order-600']);
    fetch.handler = (url) =>
      url === CATALOG_PATH
        ? json(CATALOG)
        : json(inventoryWith([order(700, 'paint_polar_night', 'refunded')]));
    await adapter.restore();
    expect(adapter.revocations()).toEqual(['vk-order-700']);
  });

  it('registers a refund observed during purchase polling and never grants the refunded order', async () => {
    const fetch = routedFetch();
    const bridge = new FakePaymentsBridge();
    bridge.handler = () => ({ status: 'success', order_id: '808' });
    fetch.handler = (url) =>
      url === CATALOG_PATH
        ? json(CATALOG)
        : json(
            inventoryWith(
              [order(808, 'premium_credits_100', 'refunded', 7)],
              [],
              [credit(808, 'premium_credits_100', 100)],
            ),
          );
    const adapter = makeAdapter(fetch, { pollDelaysMs: [0, 0] }, bridge);
    await adapter.initialize();
    expect(await adapter.purchase('premium_credits_100')).toEqual({
      status: 'cancelled',
      errorCode: 'order_refunded',
    });
    expect(adapter.revocations()).toEqual(['vk-order-808']);
    expect(bridge.calls).toHaveLength(1);
    expect(fetch.inventoryRequests()).toHaveLength(1);
  });

  it('replaces the snapshot from a valid purchase-poll inventory while confirming another active order', async () => {
    const fetch = routedFetch();
    const bridge = new FakePaymentsBridge();
    bridge.handler = () => ({ status: 'success', order_id: '909' });
    fetch.handler = (url) =>
      url === CATALOG_PATH
        ? json(CATALOG)
        : json(
            inventoryWith(
              [
                order(700, 'paint_polar_night', 'refunded'),
                order(909, 'premium_credits_100', 'chargeable', 7),
              ],
              [],
              [credit(909, 'premium_credits_100', 100)],
            ),
          );
    const adapter = makeAdapter(fetch, { pollDelaysMs: [0] }, bridge);
    await adapter.initialize();
    expect(await adapter.purchase('premium_credits_100')).toEqual({
      status: 'purchased',
      grant: {
        kind: 'consumable',
        productId: 'premium_credits_100',
        currency: 'premium',
        amount: 100,
        transactionId: 'vk-order-909',
      },
    });
    expect(adapter.revocations()).toEqual(['vk-order-700']);

    // A malformed or unauthorized next poll must not invent/clear the previous snapshot.
    bridge.handler = () => ({ status: 'success', order_id: '910' });
    fetch.handler = (url) =>
      url === CATALOG_PATH
        ? json(CATALOG)
        : json({
            playerId: 'vk-1',
            environment: 'live',
            orders: 'bad',
            entitlements: [],
            currencyCredits: [],
          });
    expect(await adapter.purchase('premium_credits_100')).toEqual({
      status: 'pending',
      errorCode: 'invalid_inventory',
    });
    expect(adapter.revocations()).toEqual(['vk-order-700']);
    fetch.handler = (url) => (url === CATALOG_PATH ? json(CATALOG) : json({}, 401));
    expect(await adapter.purchase('premium_credits_100')).toEqual({
      status: 'pending',
      errorCode: 'unauthorized',
    });
    expect(adapter.revocations()).toEqual(['vk-order-700']);
  });

  it('clears the revocation snapshot on terminal dispose', async () => {
    const fetch = routedFetch(CATALOG, 200, inventoryWith([order(42, 'paint_polar_night', 'refunded')]));
    const adapter = makeAdapter(fetch);
    await adapter.restore();
    expect(adapter.revocations()).toEqual(['vk-order-42']);
    adapter.dispose();
    expect(adapter.revocations()).toEqual([]);
    expect(() => adapter.dispose()).not.toThrow();
  });
});
