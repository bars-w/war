import { createHash } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { InMemoryVkOrderRepository } from '../../src/payments/in-memory-vk-order-repository';
import { parseVkPaymentsCatalog, type VkPaymentsCatalog } from '../../src/payments/vk-payments';
import { VkPaymentsService } from '../../src/payments/vk-payments-service';
import type { VkOrderRepository } from '../../src/payments/vk-order-repository';

const APP_ID = 12_345_678;
const SECRET = 'vk-payments-test-secret';
const START = new Date('2026-12-29T00:00:00.000Z');

function independentSignature(params: Record<string, string>): string {
  const keys = Object.keys(params)
    .filter((key) => key !== 'sig')
    .sort();
  let payload = '';
  for (const key of keys) payload += `${key}=${params[key]}`;
  return createHash('md5')
    .update(payload + SECRET, 'utf8')
    .digest('hex');
}

function signed(params: Record<string, string>): Record<string, string> {
  return { ...params, sig: independentSignature(params) };
}

function formBody(params: Record<string, string>): string {
  return new URLSearchParams(signed(params)).toString();
}

const CATALOG: VkPaymentsCatalog = parseVkPaymentsCatalog({
  version: 1,
  currency: 'VK',
  products: [
    {
      itemId: 'paint_aurora',
      title: 'Аврора',
      titles: { en_US: 'Aurora' },
      photoUrl: 'https://cdn.example.test/paint-aurora.png',
      price: 15,
      expiration: 3600,
      grant: { kind: 'entitlement', entitlementId: 'paint_aurora' },
    },
    {
      itemId: 'paint_ember',
      title: 'Закат',
      titles: { en_US: 'Ember' },
      photoUrl: 'https://cdn.example.test/paint-ember.png',
      price: 18,
      discount: 3,
      expiration: 3600,
      grant: { kind: 'entitlement', entitlementId: 'paint_ember' },
    },
    {
      itemId: 'premium_credits_100',
      title: '100 премиум-кредитов',
      titles: { en_US: '100 premium credits' },
      photoUrl: 'https://cdn.example.test/credits.png',
      price: 7,
      expiration: 3600,
      grant: { kind: 'premium_currency', amount: 100 },
    },
  ],
});

function getItemParams(overrides: Record<string, string | undefined> = {}): Record<string, string> {
  const raw: Record<string, string | undefined> = {
    app_id: String(APP_ID),
    item: 'paint_ember',
    lang: 'ru_RU',
    notification_type: 'get_item',
    order_id: '2044594',
    receiver_id: '1',
    user_id: '1',
    version: '5.132',
    ...overrides,
  };
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw)) if (value !== undefined) result[key] = value;
  return result;
}

function orderParams(overrides: Record<string, string | undefined> = {}): Record<string, string> {
  const raw: Record<string, string | undefined> = {
    app_id: String(APP_ID),
    date: '1798416000',
    item: 'paint_ember',
    item_discount: '3',
    item_id: 'vk-item-1',
    item_photo_url: 'https://cdn.example.test/paint-ember.png',
    item_price: '18',
    item_title: 'Закат',
    notification_type: 'order_status_change',
    order_id: '2044861',
    receiver_id: '1',
    status: 'chargeable',
    user_id: '1',
    version: '5.132',
    ...overrides,
  };
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw)) if (value !== undefined) result[key] = value;
  return result;
}

function premiumOrderParams(overrides: Record<string, string | undefined> = {}): Record<string, string> {
  return orderParams({
    item: 'premium_credits_100',
    item_discount: '0',
    item_id: 'vk-credits-item-1',
    item_photo_url: 'https://cdn.example.test/credits.png',
    item_price: '7',
    item_title: '100 премиум-кредитов',
    order_id: '2044862',
    ...overrides,
  });
}

function createFixture(options: { withPlayers?: boolean; now?: () => Date } = {}): {
  readonly repo: InMemoryVkOrderRepository;
  readonly service: VkPaymentsService;
  readonly now: { value: number };
} {
  const now = { value: START.getTime() };
  const repo = new InMemoryVkOrderRepository({
    players: options.withPlayers === false ? [] : ['vk-1', 'vk-2'],
    now: options.now ?? (() => new Date(now.value)),
  });
  const service = new VkPaymentsService({
    appId: APP_ID,
    appSecret: SECRET,
    catalog: CATALOG,
    repository: repo,
  });
  return { repo, service, now };
}

describe('VkPaymentsService: get_item', () => {
  it('serves localized get_item for get_item and get_item_test with documented fields', async () => {
    const { service, repo } = createFixture();
    const response = await service.handleFormBody(formBody(getItemParams()));
    expect(response).toEqual({
      response: {
        item_id: 'paint_ember',
        title: 'Закат',
        price: 18,
        discount: 3,
        photo_url: 'https://cdn.example.test/paint-ember.png',
        expiration: 3600,
      },
    });
    expect(await service.handleFormBody(formBody(getItemParams({ lang: 'en_US' })))).toMatchObject({
      response: { title: 'Ember' },
    });
    expect(
      await service.handleFormBody(formBody(getItemParams({ notification_type: 'get_item_test' }))),
    ).toEqual(response);
    expect(JSON.stringify(response)).not.toContain(SECRET);
    expect(await repo.listOrderEvents('live', '2044594')).toEqual([]);
  });

  it('returns documented error 20 for unknown items and error 100 for app/site mismatch', async () => {
    const { service } = createFixture();
    expect(await service.handleFormBody(formBody(getItemParams({ item: 'missing_item' })))).toEqual({
      error: { error_code: 20, error_msg: 'Item does not exist', critical: true },
    });
    expect(await service.handleFormBody(formBody(getItemParams({ app_id: '999' })))).toEqual({
      error: { error_code: 100, error_msg: 'Application mismatch', critical: true },
    });
    expect(await service.handleFormBody(formBody(getItemParams({ site: 'OK' })))).toEqual({
      error: { error_code: 100, error_msg: 'Unsupported payment site', critical: true },
    });
    expect(await service.handleFormBody(formBody(getItemParams({ site: 'VK' })))).toMatchObject({
      response: { item_id: 'paint_ember' },
    });
  });
});

describe('VkPaymentsService: signature, malformed input and error format', () => {
  it('rejects missing/tampered signature with documented code 10 and never leaks secret/sig', async () => {
    const { service, repo } = createFixture();
    const body = formBody(orderParams());
    const tampered = body.replace('item_price=18', 'item_price=17');
    const response = await service.handleFormBody(tampered);
    expect(response).toEqual({
      error: { error_code: 10, error_msg: 'Signature mismatch', critical: true },
    });
    expect(JSON.stringify(response)).not.toContain(SECRET);
    expect(JSON.stringify(response)).not.toContain('sig');
    expect(await repo.getOrder('live', '2044861')).toBeNull();
    expect(
      await service.handleNotificationParams({
        ...Object.fromEntries(new URLSearchParams(body)),
        sig: '',
      }),
    ).toEqual({ error: { error_code: 10, error_msg: 'Signature mismatch', critical: true } });
  });

  it('returns code 11 for malformed forms/fields and 100 for unsupported notification types', async () => {
    const { service, repo } = createFixture();
    const malformed = [
      '',
      'app_id=1&app_id=2',
      'app_id=%ZZ',
      'app_id=1&&user_id=1',
      formBody(orderParams({ app_id: '0' })),
      formBody(orderParams({ item_discount: undefined })),
      formBody(orderParams({ item_price: 'not-a-number' })),
      formBody(orderParams({ extra: 'field' })),
      formBody(getItemParams({ lang: undefined })),
    ];
    for (const body of malformed) {
      expect(await service.handleFormBody(body), body.slice(0, 70)).toEqual({
        error: { error_code: 11, error_msg: 'Invalid request parameters', critical: true },
      });
    }
    expect(
      await service.handleFormBody(formBody({ ...getItemParams(), notification_type: 'get_subscription' })),
    ).toEqual({
      error: { error_code: 100, error_msg: 'Unsupported notification type', critical: true },
    });
    expect(await repo.getOrder('live', '2044861')).toBeNull();
  });

  it('rejects signature-invalid bodies before looking at notification fields', async () => {
    const { service } = createFixture();
    // Unknown notification_type + bad signature => signature error 10 first.
    const body = `${new URLSearchParams({ notification_type: 'unknown_type', sig: '0'.repeat(32) }).toString()}`;
    expect(await service.handleFormBody(body)).toEqual({
      error: { error_code: 10, error_msg: 'Signature mismatch', critical: true },
    });
  });
});

describe('VkPaymentsService: order_status_change charge/refund/idempotency', () => {
  it('charges an entitlement exactly once, records event/order/entitlement and returns stable app_order_id', async () => {
    const { service, repo } = createFixture();
    const body = formBody(orderParams());

    const first = await service.handleFormBody(body);
    expect(first).toEqual({ response: { order_id: 2044861, app_order_id: 1 } });
    const order = await repo.getOrder('live', '2044861');
    expect(order).toMatchObject({
      orderId: '2044861',
      environment: 'live',
      appOrderId: 1,
      playerId: 'vk-1',
      vkUserId: '1',
      itemId: 'paint_ember',
      vkItemId: 'vk-item-1',
      itemTitle: 'Закат',
      itemPhotoUrl: 'https://cdn.example.test/paint-ember.png',
      itemPrice: 18,
      itemDiscount: 3,
      amount: 18,
      currency: 'VK',
      status: 'chargeable',
      grant: { kind: 'entitlement', key: 'paint_ember', amount: 0 },
      vkDate: 1_798_416_000,
      notificationType: 'order_status_change',
      createdAt: START.toISOString(),
      updatedAt: START.toISOString(),
      chargedAt: START.toISOString(),
      refundedAt: null,
    });
    expect(await repo.listOrderEvents('live', '2044861')).toEqual([
      {
        environment: 'live',
        orderId: '2044861',
        status: 'chargeable',
        notificationType: 'order_status_change',
        vkDate: 1_798_416_000,
        receivedAt: START.toISOString(),
      },
    ]);
    expect(await repo.listEntitlements('vk-1')).toEqual([
      {
        environment: 'live',
        playerId: 'vk-1',
        entitlementId: 'paint_ember',
        orderId: '2044861',
        grantedAt: START.toISOString(),
        revokedAt: null,
      },
    ]);
    expect(await repo.getPremiumCurrencyBalance('vk-1')).toBe(0);

    // Exact duplicate: same response, no second event/grant; later timestamp is not written.
    expect(await repo.getOrder('live', '2044861')).toEqual(order);
    const duplicate = await service.handleFormBody(body);
    expect(duplicate).toEqual(first);
    expect(await repo.getOrder('live', '2044861')).toEqual(order);
    expect(await repo.listOrderEvents('live', '2044861')).toHaveLength(1);
    expect(await repo.listEntitlements('vk-1')).toHaveLength(1);
  });

  it('credits premium currency exactly once and reverses it once on refund', async () => {
    const fixture = createFixture();
    const { repo, service, now } = fixture;
    const body = formBody(premiumOrderParams());
    expect(await service.handleFormBody(body)).toEqual({ response: { order_id: 2044862, app_order_id: 1 } });
    expect(await repo.getPremiumCurrencyBalance('vk-1')).toBe(100);
    expect(await repo.listEntitlements('vk-1')).toEqual([]);
    expect((await repo.getOrder('live', '2044862'))?.grant).toEqual({
      kind: 'premium_currency',
      key: 'premium_currency',
      amount: 100,
    });
    expect(await service.handleFormBody(body)).toEqual({ response: { order_id: 2044862, app_order_id: 1 } });
    expect(await repo.getPremiumCurrencyBalance('vk-1')).toBe(100);
    expect(await repo.listOrderEvents('live', '2044862')).toHaveLength(1);

    now.value = START.getTime() + 60_000;
    const refund = await service.handleFormBody(formBody(premiumOrderParams({ status: 'refunded' })));
    expect(refund).toEqual({ response: { order_id: 2044862, app_order_id: 1 } });
    expect(await repo.getPremiumCurrencyBalance('vk-1')).toBe(0);
    const refunded = await repo.getOrder('live', '2044862');
    expect(refunded).toMatchObject({
      status: 'refunded',
      chargedAt: START.toISOString(),
      refundedAt: new Date(START.getTime() + 60_000).toISOString(),
    });
    expect(await repo.listOrderEvents('live', '2044862')).toHaveLength(2);

    // Duplicate refund and later repeated refund are idempotent: no second debit.
    const duplicateRefund = await service.handleFormBody(
      formBody(premiumOrderParams({ status: 'refunded' })),
    );
    expect(duplicateRefund).toEqual(refund);
    expect(await repo.getPremiumCurrencyBalance('vk-1')).toBe(0);
    expect(await repo.getOrder('live', '2044862')).toEqual(refunded);
    expect(await repo.listOrderEvents('live', '2044862')).toHaveLength(2);

    // A charge after refund is rejected and grants nothing.
    expect(await service.handleFormBody(body)).toEqual({
      error: { error_code: 100, error_msg: 'Order has already been refunded', critical: true },
    });
    expect(await repo.getPremiumCurrencyBalance('vk-1')).toBe(0);
    expect((await repo.getOrder('live', '2044862'))?.status).toBe('refunded');
  });

  it('revokes an entitlement once on refund and keeps refund idempotent and post-refund charge rejected', async () => {
    const { service, repo, now } = createFixture();
    const chargeBody = formBody(orderParams());
    expect(await service.handleFormBody(chargeBody)).toEqual({
      response: { order_id: 2044861, app_order_id: 1 },
    });
    now.value = START.getTime() + 30_000;
    const refundBody = formBody(orderParams({ status: 'refunded' }));
    expect(await service.handleFormBody(refundBody)).toEqual({
      response: { order_id: 2044861, app_order_id: 1 },
    });
    const refundedAt = new Date(START.getTime() + 30_000).toISOString();
    expect(await repo.listEntitlements('vk-1')).toEqual([
      {
        environment: 'live',
        playerId: 'vk-1',
        entitlementId: 'paint_ember',
        orderId: '2044861',
        grantedAt: START.toISOString(),
        revokedAt: refundedAt,
      },
    ]);
    expect(await repo.listOrderEvents('live', '2044861')).toHaveLength(2);
    expect(await repo.getOrder('live', '2044861')).toMatchObject({
      status: 'refunded',
      chargedAt: START.toISOString(),
      refundedAt,
    });

    now.value += 30_000;
    expect(await service.handleFormBody(refundBody)).toEqual({
      response: { order_id: 2044861, app_order_id: 1 },
    });
    expect(await repo.listEntitlements('vk-1')).toEqual([expect.objectContaining({ revokedAt: refundedAt })]);
    expect(await repo.listOrderEvents('live', '2044861')).toHaveLength(2);

    expect(await service.handleFormBody(chargeBody)).toEqual({
      error: { error_code: 100, error_msg: 'Order has already been refunded', critical: true },
    });
    expect(await repo.listEntitlements('vk-1')).toHaveLength(1);
    expect(await repo.listEntitlements('vk-1')).toMatchObject([{ revokedAt: refundedAt }]);
  });

  it('handles refund-before-charge without a grant and rejects later charge', async () => {
    const { service, repo } = createFixture();
    const refund = await service.handleFormBody(formBody(orderParams({ status: 'refunded' })));
    expect(refund).toEqual({ response: { order_id: 2044861, app_order_id: 1 } });
    expect(await repo.getOrder('live', '2044861')).toMatchObject({
      status: 'refunded',
      chargedAt: null,
      refundedAt: START.toISOString(),
    });
    expect(await repo.listEntitlements('vk-1')).toEqual([]);
    expect(await repo.listOrderEvents('live', '2044861')).toMatchObject([{ status: 'refunded' }]);
    expect(await service.handleFormBody(formBody(orderParams()))).toEqual({
      error: { error_code: 100, error_msg: 'Order has already been refunded', critical: true },
    });
    expect(await repo.listEntitlements('vk-1')).toEqual([]);
  });

  it('rejects conflicting duplicate order fields without mutating the original grant', async () => {
    const { service, repo } = createFixture();
    const originalBody = formBody(orderParams());
    expect(await service.handleFormBody(originalBody)).toEqual({
      response: { order_id: 2044861, app_order_id: 1 },
    });
    const conflicting = [
      orderParams({ item_id: 'different-vk-item' }),
      orderParams({ item_title: 'Changed title', status: 'refunded' }),
      orderParams({ item_photo_url: 'https://cdn.example.test/other.png', status: 'refunded' }),
    ];
    for (const params of conflicting) {
      expect(await service.handleFormBody(formBody(params))).toEqual({
        error: {
          error_code: 100,
          error_msg: 'Order conflicts with a previous notification',
          critical: true,
        },
      });
    }
    // Same amount with a different user also conflicts inside the repository.
    expect(await service.handleFormBody(formBody(orderParams({ user_id: '2', receiver_id: '2' })))).toEqual({
      error: {
        error_code: 100,
        error_msg: 'Order conflicts with a previous notification',
        critical: true,
      },
    });
    expect(await repo.listEntitlements('vk-1')).toMatchObject([{ revokedAt: null }]);
    expect(await repo.listOrderEvents('live', '2044861')).toHaveLength(1);
  });
});

describe('VkPaymentsService: validation, test-mode isolation and failures', () => {
  it('rejects mismatched amount/discount, unknown item/player, receiver mismatch and wrong app', async () => {
    const { service, repo } = createFixture();
    const cases: Array<[Record<string, string>, number]> = [
      [orderParams({ item_price: '17' }), 100],
      [orderParams({ item_discount: '0' }), 100],
      [
        orderParams({
          item: 'paint_aurora',
          item_price: '15',
          item_discount: '0',
          item_title: 'Аврора',
          item_photo_url: 'https://cdn.example.test/paint-aurora.png',
        }),
        100,
      ], // amount matches but vk_item differs only after order? fresh order_id needed below
      [orderParams({ item: 'unknown_item' }), 20],
      [orderParams({ receiver_id: '2' }), 100],
      [orderParams({ user_id: '999', receiver_id: '999' }), 22],
      [orderParams({ app_id: '999' }), 100],
      [orderParams({ status: 'charge' }), 11],
    ];
    for (const [index, [params, code]] of cases.entries()) {
      if (index === 2) continue; // paint_aurora is valid on a fresh order; checked separately.
      const response = await service.handleFormBody(
        formBody({ ...params, order_id: String(3000000 + index) }),
      );
      expect(response, JSON.stringify(params)).toMatchObject({
        error: { error_code: code, critical: true },
      });
      expect(await repo.getOrder('live', String(3000000 + index))).toBeNull();
    }
    // A valid paint_aurora purchase is fine (price 15, discount 0).
    expect(
      await service.handleFormBody(
        formBody(
          orderParams({
            order_id: '3000002',
            item: 'paint_aurora',
            item_price: '15',
            item_discount: '0',
            item_title: 'Аврора',
            item_photo_url: 'https://cdn.example.test/paint-aurora.png',
          }),
        ),
      ),
    ).toEqual({ response: { order_id: 3000002, app_order_id: 1 } });
    expect(await repo.listEntitlements('vk-1')).toMatchObject([{ entitlementId: 'paint_aurora' }]);
  });

  it('isolates test-mode and live orders that share the same documented order_id', async () => {
    const { service, repo } = createFixture();
    const live = await service.handleFormBody(
      formBody(premiumOrderParams({ order_id: '777', status: 'chargeable' })),
    );
    const test = await service.handleFormBody(
      formBody(
        premiumOrderParams({
          order_id: '777',
          status: 'chargeable',
          notification_type: 'order_status_change_test',
        }),
      ),
    );
    expect(live).toEqual({ response: { order_id: 777, app_order_id: 1 } });
    expect(test).toEqual({ response: { order_id: 777, app_order_id: 2 } });
    expect(await repo.getOrder('live', '777')).toMatchObject({ environment: 'live', appOrderId: 1 });
    expect(await repo.getOrder('test', '777')).toMatchObject({ environment: 'test', appOrderId: 2 });
    expect(await repo.getPremiumCurrencyBalance('vk-1', 'live')).toBe(100);
    expect(await repo.getPremiumCurrencyBalance('vk-1', 'test')).toBe(100);

    expect(
      await service.handleFormBody(formBody(premiumOrderParams({ order_id: '777', status: 'refunded' }))),
    ).toEqual({ response: { order_id: 777, app_order_id: 1 } });
    expect(await repo.getPremiumCurrencyBalance('vk-1', 'live')).toBe(0);
    expect(await repo.getPremiumCurrencyBalance('vk-1', 'test')).toBe(100);
    expect((await repo.getOrder('test', '777'))?.status).toBe('chargeable');
  });

  it('maps repository failures to temporary non-critical code 2 without leaking errors', async () => {
    const throwing: VkOrderRepository = {
      playerExists: () => Promise.resolve(true),
      applyOrderEvent: () => Promise.reject(new Error(`db failed with ${SECRET}`)),
      getOrder: () => Promise.resolve(null),
      listOrderEvents: () => Promise.resolve([]),
      listEntitlements: () => Promise.resolve([]),
      getPremiumCurrencyBalance: () => Promise.resolve(0),
      listOrders: () => Promise.resolve([]),
      listActiveEntitlements: () => Promise.resolve([]),
      listConfirmedCurrencyCredits: () => Promise.resolve([]),
    };
    const service = new VkPaymentsService({
      appId: APP_ID,
      appSecret: SECRET,
      catalog: CATALOG,
      repository: throwing,
    });
    const response = await service.handleFormBody(formBody(orderParams()));
    expect(response).toEqual({
      error: { error_code: 2, error_msg: 'Temporary server error', critical: false },
    });
    expect(JSON.stringify(response)).not.toContain(SECRET);

    const failingLookup = new VkPaymentsService({
      appId: APP_ID,
      appSecret: SECRET,
      catalog: CATALOG,
      repository: { ...throwing, playerExists: () => Promise.reject(new Error('lookup down')) },
    });
    expect(await failingLookup.handleFormBody(formBody(orderParams()))).toEqual({
      error: { error_code: 2, error_msg: 'Temporary server error', critical: false },
    });
  });

  it('InMemory repository leaves no order/grant behind when its clock fails before mutation', async () => {
    let failClock = true;
    const repo = new InMemoryVkOrderRepository({
      players: ['vk-1'],
      now: () => {
        if (failClock) {
          failClock = false;
          throw new Error('simulated clock failure before mutation');
        }
        return new Date(START.getTime());
      },
    });
    const service = new VkPaymentsService({
      appId: APP_ID,
      appSecret: SECRET,
      catalog: CATALOG,
      repository: repo,
    });
    const body = formBody(orderParams());
    expect(await service.handleFormBody(body)).toEqual({
      error: { error_code: 2, error_msg: 'Temporary server error', critical: false },
    });
    expect(await repo.getOrder('live', '2044861')).toBeNull();
    expect(await repo.listOrderEvents('live', '2044861')).toEqual([]);
    expect(await repo.listEntitlements('vk-1')).toEqual([]);
    expect(await service.handleFormBody(body)).toEqual({ response: { order_id: 2044861, app_order_id: 1 } });
    expect(await repo.listEntitlements('vk-1')).toHaveLength(1);
    expect(await repo.getOrder('live', '2044861')).toMatchObject({ status: 'chargeable' });
  });

  it('handles concurrent duplicate charges/refunds with exactly one grant and one reversal', async () => {
    const { service, repo } = createFixture();
    const charge = formBody(premiumOrderParams());
    const charges = await Promise.all(Array.from({ length: 8 }, () => service.handleFormBody(charge)));
    for (const response of charges)
      expect(response).toEqual({ response: { order_id: 2044862, app_order_id: 1 } });
    expect(await repo.getPremiumCurrencyBalance('vk-1')).toBe(100);
    expect(await repo.listOrderEvents('live', '2044862')).toHaveLength(1);

    const refund = formBody(premiumOrderParams({ status: 'refunded' }));
    const refunds = await Promise.all(Array.from({ length: 8 }, () => service.handleFormBody(refund)));
    for (const response of refunds)
      expect(response).toEqual({ response: { order_id: 2044862, app_order_id: 1 } });
    expect(await repo.getPremiumCurrencyBalance('vk-1')).toBe(0);
    expect(await repo.listOrderEvents('live', '2044862')).toHaveLength(2);
    expect(await repo.getOrder('live', '2044862')).toMatchObject({ status: 'refunded' });
  });

  it('handles concurrent charge/refund race without leaving a positive net grant', async () => {
    for (let index = 0; index < 12; index += 1) {
      const { service, repo } = createFixture();
      const chargeBody = formBody(premiumOrderParams({ order_id: String(9000 + index) }));
      const refundBody = formBody(premiumOrderParams({ order_id: String(9000 + index), status: 'refunded' }));
      const responses = await Promise.all([
        service.handleFormBody(chargeBody),
        service.handleFormBody(refundBody),
      ]);
      const order = await repo.getOrder('live', String(9000 + index));
      expect(order?.status).toBe('refunded');
      expect(await repo.getPremiumCurrencyBalance('vk-1')).toBe(0);
      const events = await repo.listOrderEvents('live', String(9000 + index));
      expect(events.map((event) => event.status).sort()).toEqual(
        events.some((event) => event.status === 'chargeable') ? ['chargeable', 'refunded'] : ['refunded'],
      );
      for (const response of responses) {
        expect('response' in response || 'error' in response).toBe(true);
      }
    }
  });
});

describe('VkPaymentsService: client read projections', () => {
  it('returns the client-safe live public catalog without internal titles or secrets', () => {
    const { service } = createFixture();
    const catalog = service.getPublicCatalog();
    expect(catalog).toEqual({
      environment: 'live',
      currency: 'VK',
      products: [
        {
          itemId: 'paint_aurora',
          title: 'Аврора',
          photoUrl: 'https://cdn.example.test/paint-aurora.png',
          price: 15,
          discount: 0,
          expiration: 3600,
          grant: { kind: 'entitlement', entitlementId: 'paint_aurora' },
        },
        {
          itemId: 'paint_ember',
          title: 'Закат',
          photoUrl: 'https://cdn.example.test/paint-ember.png',
          price: 18,
          discount: 3,
          expiration: 3600,
          grant: { kind: 'entitlement', entitlementId: 'paint_ember' },
        },
        {
          itemId: 'premium_credits_100',
          title: '100 премиум-кредитов',
          photoUrl: 'https://cdn.example.test/credits.png',
          price: 7,
          discount: 0,
          expiration: 3600,
          grant: { kind: 'premium_currency', amount: 100 },
        },
      ],
    });
    const json = JSON.stringify(catalog);
    expect(json).not.toContain('titles');
    expect(json).not.toContain(SECRET);
    expect(json).not.toContain('config/');
    expect(json).not.toContain('appSecret');
  });

  it('returns an empty live inventory for an authenticated player with no purchases', async () => {
    const { service } = createFixture();
    expect(await service.getInventoryForPlayer('vk-1')).toEqual({
      playerId: 'vk-1',
      environment: 'live',
      orders: [],
      entitlements: [],
      currencyCredits: [],
    });
  });

  it('projects only live orders, active entitlements and confirmed credits with refunds and test isolation', async () => {
    const { service, repo, now } = createFixture();
    const paintAurora = orderParams({
      item: 'paint_aurora',
      item_discount: '0',
      item_id: 'vk-aurora-item',
      item_photo_url: 'https://cdn.example.test/paint-aurora.png',
      item_price: '15',
      item_title: 'Аврора',
      order_id: '2044863',
    });
    expect(await service.handleFormBody(formBody(orderParams()))).toEqual({
      response: { order_id: 2044861, app_order_id: 1 },
    });
    expect(await service.handleFormBody(formBody(premiumOrderParams()))).toEqual({
      response: { order_id: 2044862, app_order_id: 2 },
    });
    expect(await service.handleFormBody(formBody(paintAurora))).toEqual({
      response: { order_id: 2044863, app_order_id: 3 },
    });
    // Duplicate charge and another player's order must not duplicate/leak.
    expect(await service.handleFormBody(formBody(orderParams()))).toEqual({
      response: { order_id: 2044861, app_order_id: 1 },
    });
    expect(
      await service.handleFormBody(
        formBody(
          premiumOrderParams({
            order_id: '2044864',
            user_id: '2',
            receiver_id: '2',
            item_id: 'vk-other-player',
          }),
        ),
      ),
    ).toEqual({ response: { order_id: 2044864, app_order_id: 4 } });
    // Test-mode order with the same numeric id as a live order stays out of live inventory.
    expect(
      await service.handleFormBody(
        formBody(
          orderParams({
            notification_type: 'order_status_change_test',
            order_id: '2044861',
            item_id: 'vk-test-item',
          }),
        ),
      ),
    ).toMatchObject({ response: { order_id: 2044861 } });

    const initial = await service.getInventoryForPlayer('vk-1');
    expect(Object.keys(initial).sort()).toEqual([
      'currencyCredits',
      'entitlements',
      'environment',
      'orders',
      'playerId',
    ]);
    expect(initial).toEqual({
      playerId: 'vk-1',
      environment: 'live',
      orders: [
        {
          orderId: 2044861,
          itemId: 'paint_ember',
          status: 'chargeable',
          amount: 18,
          currency: 'VK',
          createdAt: START.toISOString(),
          updatedAt: START.toISOString(),
        },
        {
          orderId: 2044862,
          itemId: 'premium_credits_100',
          status: 'chargeable',
          amount: 7,
          currency: 'VK',
          createdAt: START.toISOString(),
          updatedAt: START.toISOString(),
        },
        {
          orderId: 2044863,
          itemId: 'paint_aurora',
          status: 'chargeable',
          amount: 15,
          currency: 'VK',
          createdAt: START.toISOString(),
          updatedAt: START.toISOString(),
        },
      ],
      entitlements: [
        {
          orderId: 2044861,
          itemId: 'paint_ember',
          entitlementId: 'paint_ember',
          grantedAt: START.toISOString(),
        },
        {
          orderId: 2044863,
          itemId: 'paint_aurora',
          entitlementId: 'paint_aurora',
          grantedAt: START.toISOString(),
        },
      ],
      currencyCredits: [
        {
          orderId: 2044862,
          itemId: 'premium_credits_100',
          amount: 100,
          grantedAt: START.toISOString(),
        },
      ],
    });

    const other = await service.getInventoryForPlayer('vk-2');
    expect(other.orders).toMatchObject([{ orderId: 2044864, itemId: 'premium_credits_100' }]);
    expect(other.entitlements).toEqual([]);
    expect(other.currencyCredits).toMatchObject([{ orderId: 2044864, amount: 100 }]);
    expect(JSON.stringify(other)).not.toContain('2044861');
    expect(JSON.stringify(other)).not.toContain('2044862');
    expect(JSON.stringify(other)).not.toContain('2044863');

    // Refund the entitlement order: order remains in history as refunded, active entitlement is gone.
    now.value = START.getTime() + 60_000;
    const refundedAt = new Date(now.value).toISOString();
    expect(await service.handleFormBody(formBody(orderParams({ status: 'refunded' })))).toEqual({
      response: { order_id: 2044861, app_order_id: 1 },
    });
    expect(await service.handleFormBody(formBody(orderParams({ status: 'refunded' })))).toEqual({
      response: { order_id: 2044861, app_order_id: 1 },
    });
    // Refund the premium credit: order stays refunded, but confirmed credit disappears.
    now.value += 60_000;
    expect(await service.handleFormBody(formBody(premiumOrderParams({ status: 'refunded' })))).toEqual({
      response: { order_id: 2044862, app_order_id: 2 },
    });

    const afterRefunds = await service.getInventoryForPlayer('vk-1');
    expect(afterRefunds.orders).toEqual([
      {
        orderId: 2044861,
        itemId: 'paint_ember',
        status: 'refunded',
        amount: 18,
        currency: 'VK',
        createdAt: START.toISOString(),
        updatedAt: refundedAt,
      },
      {
        orderId: 2044862,
        itemId: 'premium_credits_100',
        status: 'refunded',
        amount: 7,
        currency: 'VK',
        createdAt: START.toISOString(),
        updatedAt: new Date(START.getTime() + 120_000).toISOString(),
      },
      {
        orderId: 2044863,
        itemId: 'paint_aurora',
        status: 'chargeable',
        amount: 15,
        currency: 'VK',
        createdAt: START.toISOString(),
        updatedAt: START.toISOString(),
      },
    ]);
    expect(afterRefunds.entitlements).toEqual([
      {
        orderId: 2044863,
        itemId: 'paint_aurora',
        entitlementId: 'paint_aurora',
        grantedAt: START.toISOString(),
      },
    ]);
    expect(afterRefunds.currencyCredits).toEqual([]);
    expect(await repo.getPremiumCurrencyBalance('vk-1', 'live')).toBe(0);

    // Refund-before-charge appears as a refunded order with no entitlement/credit.
    const refundFirst = orderParams({
      order_id: '2044865',
      item: 'premium_credits_100',
      item_discount: '0',
      item_id: 'vk-refund-first',
      item_photo_url: 'https://cdn.example.test/credits.png',
      item_price: '7',
      item_title: '100 премиум-кредитов',
      status: 'refunded',
    });
    expect(await service.handleFormBody(formBody(refundFirst))).toEqual({
      response: { order_id: 2044865, app_order_id: 6 },
    });
    expect(await service.handleFormBody(formBody({ ...refundFirst, status: 'chargeable' }))).toEqual({
      error: { error_code: 100, error_msg: 'Order has already been refunded', critical: true },
    });
    const afterRefundFirst = await service.getInventoryForPlayer('vk-1');
    expect(afterRefundFirst.orders.at(-1)).toEqual({
      orderId: 2044865,
      itemId: 'premium_credits_100',
      status: 'refunded',
      amount: 7,
      currency: 'VK',
      createdAt: new Date(START.getTime() + 120_000).toISOString(),
      updatedAt: new Date(START.getTime() + 120_000).toISOString(),
    });
    expect(afterRefundFirst.currencyCredits).toEqual([]);
    // Test ledger still exists in the repository under 'test', isolated from live read model.
    expect(await repo.listOrders('vk-1', 'test')).toMatchObject([
      { orderId: '2044861', itemId: 'paint_ember', environment: 'test' },
    ]);
    expect(await repo.listActiveEntitlements('vk-1', 'test')).toHaveLength(1);
  });
});
