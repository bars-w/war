import { createHash } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { PostgresVkOrderRepository } from '../../src/payments/postgres-vk-order-repository';
import { parseVkPaymentsCatalog, type VkPaymentsCatalog } from '../../src/payments/vk-payments';
import { VkPaymentsService } from '../../src/payments/vk-payments-service';
import { createTransactionalPgMem, interceptPool, type TransactionalPgMem } from '../helpers/pg-mem-harness';

const APP_ID = 12_345_678;
const SECRET = 'postgres-vk-payments-test-secret';
const START_MS = Date.parse('2026-12-29T00:00:00.000Z');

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

function formBody(params: Record<string, string>): string {
  return new URLSearchParams({ ...params, sig: independentSignature(params) }).toString();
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
    item_id: 'vk-credits-1',
    item_photo_url: 'https://cdn.example.test/credits.png',
    item_price: '7',
    item_title: '100 премиум-кредитов',
    order_id: '2044862',
    ...overrides,
  });
}

const CATALOG: VkPaymentsCatalog = parseVkPaymentsCatalog({
  version: 1,
  currency: 'VK',
  products: [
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
      grant: { kind: 'premium_currency', amount: 100 },
    },
  ],
});

async function addVkAccount(harness: TransactionalPgMem, vkUserId: string): Promise<string> {
  const playerId = `vk-${vkUserId}`;
  await harness.rawQuery('INSERT INTO rating_players (player_id) VALUES ($1)', [playerId]);
  await harness.rawQuery("INSERT INTO auth_accounts (player_id, provider) VALUES ($1, 'vk')", [playerId]);
  return playerId;
}

interface PgFixture {
  readonly harness: TransactionalPgMem;
  readonly repo: PostgresVkOrderRepository;
  readonly service: VkPaymentsService;
  readonly now: { value: number };
}

async function fixture(
  options: { players?: string[]; repoPool?: TransactionalPgMem['pool'] } = {},
): Promise<PgFixture> {
  const harness = createTransactionalPgMem();
  for (const vkUserId of options.players ?? ['1', '2']) await addVkAccount(harness, vkUserId);
  const now = { value: START_MS };
  const repo = new PostgresVkOrderRepository(options.repoPool ?? harness.pool, {
    now: () => new Date(now.value),
  });
  const service = new VkPaymentsService({
    appId: APP_ID,
    appSecret: SECRET,
    catalog: CATALOG,
    repository: repo,
  });
  return { harness, repo, service, now };
}

async function countRows(harness: TransactionalPgMem, table: string): Promise<number> {
  const result = await harness.rawQuery<{ count: string | number }>(`SELECT COUNT(*) AS count FROM ${table}`);
  return Number(result.rows[0]?.count ?? 0);
}

type ServiceResponse = Awaited<ReturnType<VkPaymentsService['handleFormBody']>>;

function expectOrderResponse(response: ServiceResponse): { order_id: number; app_order_id: number } {
  if (!('response' in response) || !('app_order_id' in response.response)) {
    throw new Error('expected order success response');
  }
  return {
    order_id: response.response.order_id,
    app_order_id: response.response.app_order_id,
  };
}

describe('migration 0003 VK payments schema (pg-mem emulator)', () => {
  it('creates orders/events/entitlements/currency ledger with constraints and FKs', async () => {
    const harness = createTransactionalPgMem();
    try {
      expect(await countRows(harness, 'server_purchase_orders')).toBe(0);
      expect(await countRows(harness, 'server_purchase_order_events')).toBe(0);
      expect(await countRows(harness, 'server_entitlements')).toBe(0);
      expect(await countRows(harness, 'server_currency_ledger')).toBe(0);
      await addVkAccount(harness, '1');
      const insertOrder = `INSERT INTO server_purchase_orders (
        environment, order_id, player_id, vk_user_id, item_id, vk_item_id, item_title, item_photo_url,
        item_price, item_discount, amount, currency, status, grant_kind, grant_key, grant_amount,
        vk_date, notification_type, created_at, updated_at, charged_at, refunded_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22)`;
      const valid = [
        'live',
        '1',
        'vk-1',
        '1',
        'paint_ember',
        'vk-item-1',
        'Закат',
        'https://cdn.example.test/paint-ember.png',
        18,
        3,
        18,
        'VK',
        'chargeable',
        'entitlement',
        'paint_ember',
        0,
        1798416000,
        'order_status_change',
        '2026-12-29T00:00:00.000Z',
        '2026-12-29T00:00:00.000Z',
        '2026-12-29T00:00:00.000Z',
        null,
      ];
      await harness.rawQuery(insertOrder, valid);
      const order = await harness.rawQuery('SELECT app_order_id, status, amount FROM server_purchase_orders');
      expect(order.rows).toEqual([expect.objectContaining({ status: 'chargeable', amount: 18 })]);

      // Duplicate (environment, order_id) and explicit duplicate app_order_id.
      await expect(harness.rawQuery(insertOrder, valid)).rejects.toThrow();
      await expect(
        harness.rawQuery(insertOrder, [
          'test',
          '1',
          'vk-1',
          '1',
          'paint_ember',
          'vk-item',
          'T',
          'https://x.test/p.png',
          18,
          0,
          18,
          'VK',
          'chargeable',
          'entitlement',
          'paint_ember',
          0,
          1798416000,
          'order_status_change_test',
          '2026-12-29T00:00:00.000Z',
          '2026-12-29T00:00:00.000Z',
          '2026-12-29T00:00:00.000Z',
          null,
        ]),
      ).resolves.toBeDefined();

      // amount negative, status unknown, bad environment, unknown player, bad grant, bad timestamps.
      for (const [index, override] of [
        { index: 10, value: -1 },
        { index: 12, value: 'paid' },
        { index: 0, value: 'sandbox' },
        { index: 2, value: 'vk-unknown' },
        { index: 13, value: 'lootbox' },
        { index: 21, value: '2026-12-28T23:59:59.000Z' },
        { index: 20, value: null },
      ].entries()) {
        const args = [...valid];
        args[override.index] = override.value;
        args[1] = `bad-${index}`;
        await expect(harness.rawQuery(insertOrder, args), JSON.stringify(override)).rejects.toThrow();
      }

      const insertEvent = `INSERT INTO server_purchase_order_events
        (environment, order_id, status, notification_type, vk_date, received_at)
        VALUES ($1,$2,$3,$4,$5,$6)`;
      const eventArgs = [
        'live',
        '1',
        'chargeable',
        'order_status_change',
        1798416000,
        '2026-12-29T00:00:00.000Z',
      ];
      await harness.rawQuery(insertEvent, eventArgs);
      await expect(harness.rawQuery(insertEvent, eventArgs)).rejects.toThrow();
      await expect(
        harness.rawQuery(insertEvent, [
          'live',
          'missing',
          'chargeable',
          'order_status_change',
          1,
          '2026-12-29T00:00:00.000Z',
        ]),
      ).rejects.toThrow();

      const insertEntitlement = `INSERT INTO server_entitlements
        (environment, order_id, player_id, entitlement_id, granted_at, revoked_at)
        VALUES ($1,$2,$3,$4,$5,$6)`;
      await harness.rawQuery(insertEntitlement, [
        'live',
        '1',
        'vk-1',
        'paint_ember',
        '2026-12-29T00:00:00.000Z',
        null,
      ]);
      await expect(
        harness.rawQuery(insertEntitlement, [
          'live',
          '1',
          'vk-1',
          'paint_ember',
          '2026-12-29T00:00:00.000Z',
          null,
        ]),
      ).rejects.toThrow();
      await expect(
        harness.rawQuery(insertEntitlement, [
          'live',
          '1',
          'vk-1',
          'paint_ember',
          '2026-12-29T00:00:00.000Z',
          '2026-12-28T00:00:00.000Z',
        ]),
      ).rejects.toThrow();

      const insertCurrency = `INSERT INTO server_currency_ledger
        (environment, order_id, direction, player_id, currency, amount, created_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7)`;
      await harness.rawQuery(insertCurrency, [
        'live',
        '1',
        'credit',
        'vk-1',
        'premium_currency',
        1,
        '2026-12-29T00:00:00.000Z',
      ]);
      await expect(
        harness.rawQuery(insertCurrency, [
          'live',
          '1',
          'credit',
          'vk-1',
          'premium_currency',
          1,
          '2026-12-29T00:00:00.000Z',
        ]),
      ).rejects.toThrow();
      await expect(
        harness.rawQuery(insertCurrency, [
          'live',
          '1',
          'debit',
          'vk-1',
          'premium_currency',
          0,
          '2026-12-29T00:00:00.000Z',
        ]),
      ).rejects.toThrow();
      await expect(
        harness.rawQuery(insertCurrency, [
          'live',
          '1',
          'debit',
          'vk-1',
          'gold',
          1,
          '2026-12-29T00:00:00.000Z',
        ]),
      ).rejects.toThrow();
    } finally {
      await harness.end();
    }
  });
});

describe('PostgresVkOrderRepository: idempotency, grants and refunds on pg-mem', () => {
  it('charges an entitlement once, returns a stable app_order_id, records events and revokes once', async () => {
    const { harness, repo, service, now } = await fixture();
    try {
      expect(await repo.playerExists('vk-1')).toBe(true);
      expect(await repo.playerExists('vk-unknown')).toBe(false);
      const chargeBody = formBody(orderParams());

      const firstResponse = expectOrderResponse(await service.handleFormBody(chargeBody));
      expect(firstResponse.order_id).toBe(2044861);
      const appOrderId = firstResponse.app_order_id;
      expect(appOrderId).toBeGreaterThan(0);
      const first = { response: firstResponse };
      const order = await repo.getOrder('live', '2044861');
      expect(order).toMatchObject({
        orderId: '2044861',
        environment: 'live',
        appOrderId,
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
        createdAt: new Date(START_MS).toISOString(),
        updatedAt: new Date(START_MS).toISOString(),
        chargedAt: new Date(START_MS).toISOString(),
        refundedAt: null,
      });
      expect(await repo.listOrderEvents('live', '2044861')).toEqual([
        {
          environment: 'live',
          orderId: '2044861',
          status: 'chargeable',
          notificationType: 'order_status_change',
          vkDate: 1_798_416_000,
          receivedAt: new Date(START_MS).toISOString(),
        },
      ]);
      expect(await repo.listEntitlements('vk-1')).toEqual([
        {
          environment: 'live',
          playerId: 'vk-1',
          entitlementId: 'paint_ember',
          orderId: '2044861',
          grantedAt: new Date(START_MS).toISOString(),
          revokedAt: null,
        },
      ]);
      expect(await repo.listEntitlements('vk-1', 'test')).toEqual([]);
      expect(await repo.getPremiumCurrencyBalance('vk-1')).toBe(0);
      expect(await countRows(harness, 'server_purchase_orders')).toBe(1);
      expect(await countRows(harness, 'server_purchase_order_events')).toBe(1);
      expect(await countRows(harness, 'server_entitlements')).toBe(1);

      now.value += 60_000;
      expect(await service.handleFormBody(chargeBody)).toEqual(first);
      expect(await repo.getOrder('live', '2044861')).toEqual(order);
      expect(await countRows(harness, 'server_purchase_order_events')).toBe(1);
      expect(await countRows(harness, 'server_entitlements')).toBe(1);

      const refund = await service.handleFormBody(formBody(orderParams({ status: 'refunded' })));
      expect(refund).toEqual(first);
      const refundedAt = new Date(START_MS + 60_000).toISOString();
      expect(await repo.getOrder('live', '2044861')).toMatchObject({
        status: 'refunded',
        chargedAt: new Date(START_MS).toISOString(),
        refundedAt,
        updatedAt: refundedAt,
      });
      expect(await repo.listEntitlements('vk-1')).toMatchObject([
        { entitlementId: 'paint_ember', revokedAt: refundedAt },
      ]);
      expect(await repo.listOrderEvents('live', '2044861')).toHaveLength(2);

      now.value += 60_000;
      expect(await service.handleFormBody(formBody(orderParams({ status: 'refunded' })))).toEqual(first);
      expect(await countRows(harness, 'server_purchase_order_events')).toBe(2);
      expect((await repo.getOrder('live', '2044861'))?.refundedAt).toBe(refundedAt);
      expect(await service.handleFormBody(chargeBody)).toEqual({
        error: { error_code: 100, error_msg: 'Order has already been refunded', critical: true },
      });
      expect(await repo.listEntitlements('vk-1')).toHaveLength(1);
    } finally {
      await harness.end();
    }
  });

  it('credits/reverses premium currency with a ledger and handles test/live order-id collisions', async () => {
    const { harness, repo, service, now } = await fixture();
    try {
      const liveBody = formBody(premiumOrderParams({ order_id: '777' }));
      const testBody = formBody(
        premiumOrderParams({ order_id: '777', notification_type: 'order_status_change_test' }),
      );
      const live = { response: expectOrderResponse(await service.handleFormBody(liveBody)) };
      const test = { response: expectOrderResponse(await service.handleFormBody(testBody)) };
      expect(live.response.order_id).toBe(777);
      expect(test.response.order_id).toBe(777);
      expect(live.response.app_order_id).toBeGreaterThan(0);
      expect(test.response.app_order_id).toBeGreaterThan(0);
      expect(test.response.app_order_id).not.toBe(live.response.app_order_id);
      expect(await repo.getPremiumCurrencyBalance('vk-1', 'live')).toBe(100);
      expect(await repo.getPremiumCurrencyBalance('vk-1', 'test')).toBe(100);
      expect(await countRows(harness, 'server_currency_ledger')).toBe(2);

      expect(await service.handleFormBody(liveBody)).toEqual(live);
      expect(await repo.getPremiumCurrencyBalance('vk-1', 'live')).toBe(100);
      expect(await countRows(harness, 'server_currency_ledger')).toBe(2);

      now.value += 10_000;
      const refundLive = await service.handleFormBody(
        formBody(premiumOrderParams({ order_id: '777', status: 'refunded' })),
      );
      expect(refundLive).toEqual(live);
      expect(await repo.getPremiumCurrencyBalance('vk-1', 'live')).toBe(0);
      expect(await repo.getPremiumCurrencyBalance('vk-1', 'test')).toBe(100);
      const ledger = await harness.rawQuery<{ environment: string; direction: string; amount: number }>(
        'SELECT environment, direction, amount FROM server_currency_ledger ORDER BY environment, direction',
      );
      expect(ledger.rows).toEqual([
        { environment: 'live', direction: 'credit', amount: 100 },
        { environment: 'live', direction: 'debit', amount: 100 },
        { environment: 'test', direction: 'credit', amount: 100 },
      ]);
      expect(await repo.getPremiumCurrencyBalance('vk-1', 'live')).toBe(0);
      expect(await repo.getOrder('test', '777')).toMatchObject({ status: 'chargeable' });
    } finally {
      await harness.end();
    }
  });

  it('serializes concurrent duplicate charges/refunds and charge/refund races without double grant', async () => {
    const { harness, repo, service } = await fixture();
    try {
      const charge = formBody(premiumOrderParams({ order_id: '555' }));
      const results = await Promise.all(Array.from({ length: 6 }, () => service.handleFormBody(charge)));
      const first = results[0];
      for (const result of results) expect(result).toEqual(first);
      expect(await repo.getPremiumCurrencyBalance('vk-1')).toBe(100);
      expect(await countRows(harness, 'server_purchase_orders')).toBe(1);
      expect(await countRows(harness, 'server_purchase_order_events')).toBe(1);
      expect(await countRows(harness, 'server_currency_ledger')).toBe(1);

      const refund = formBody(premiumOrderParams({ order_id: '555', status: 'refunded' }));
      const refundResults = await Promise.all(
        Array.from({ length: 6 }, () => service.handleFormBody(refund)),
      );
      for (const result of refundResults) expect(result).toEqual(first);
      expect(await repo.getPremiumCurrencyBalance('vk-1')).toBe(0);
      expect(await countRows(harness, 'server_currency_ledger')).toBe(2);

      for (let index = 0; index < 5; index += 1) {
        const orderId = String(9000 + index);
        const chargeBody = formBody(premiumOrderParams({ order_id: orderId }));
        const refundBody = formBody(premiumOrderParams({ order_id: orderId, status: 'refunded' }));
        await Promise.all([service.handleFormBody(chargeBody), service.handleFormBody(refundBody)]);
        expect(await repo.getOrder('live', orderId)).toMatchObject({ status: 'refunded' });
        const state = await repo.getOrder('live', orderId);
        if (state === null) throw new Error('missing race order');
        expect(await repo.getPremiumCurrencyBalance('vk-1')).toBe(0);
        const events = await repo.listOrderEvents('live', orderId);
        expect(events.map((event) => event.status).sort()).toEqual(
          events.some((event) => event.status === 'chargeable') ? ['chargeable', 'refunded'] : ['refunded'],
        );
      }
    } finally {
      await harness.end();
    }
  });

  it('rolls back all order/event/grant writes when an insert fails mid-transaction and retry succeeds', async () => {
    const harness = createTransactionalPgMem();
    try {
      await addVkAccount(harness, '1');
      let failOnce = true;
      const intercepted = interceptPool(harness.pool, (call) => {
        if (failOnce && call.text.includes('INSERT INTO server_purchase_order_events')) {
          failOnce = false;
          return { kind: 'fail', error: new Error('simulated event insert failure') };
        }
        return { kind: 'pass' };
      });
      let nowMs = START_MS;
      const repo = new PostgresVkOrderRepository(intercepted, { now: () => new Date(nowMs) });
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
      for (const table of [
        'server_purchase_orders',
        'server_purchase_order_events',
        'server_entitlements',
        'server_currency_ledger',
      ]) {
        expect(await countRows(harness, table), table).toBe(0);
      }
      expect(await repo.getOrder('live', '2044861')).toBeNull();

      nowMs += 1000;
      const retry = expectOrderResponse(await service.handleFormBody(body));
      expect(retry.order_id).toBe(2044861);
      expect(retry.app_order_id).toBeGreaterThan(0);
      expect(await countRows(harness, 'server_purchase_orders')).toBe(1);
      expect(await countRows(harness, 'server_purchase_order_events')).toBe(1);
      expect(await countRows(harness, 'server_entitlements')).toBe(1);
      expect(await repo.listEntitlements('vk-1')).toMatchObject([{ revokedAt: null }]);
    } finally {
      await harness.end();
    }
  });

  it('rolls back a failure during currency credit and returns non-critical error 2', async () => {
    const harness = createTransactionalPgMem();
    try {
      await addVkAccount(harness, '1');
      let failOnce = true;
      const intercepted = interceptPool(harness.pool, (call) => {
        if (failOnce && call.text.includes('INSERT INTO server_currency_ledger')) {
          failOnce = false;
          return { kind: 'fail', error: new Error('simulated ledger failure') };
        }
        return { kind: 'pass' };
      });
      const repo = new PostgresVkOrderRepository(intercepted, { now: () => new Date(START_MS) });
      const service = new VkPaymentsService({
        appId: APP_ID,
        appSecret: SECRET,
        catalog: CATALOG,
        repository: repo,
      });
      const body = formBody(premiumOrderParams());
      expect(await service.handleFormBody(body)).toEqual({
        error: { error_code: 2, error_msg: 'Temporary server error', critical: false },
      });
      for (const table of [
        'server_purchase_orders',
        'server_purchase_order_events',
        'server_currency_ledger',
      ]) {
        expect(await countRows(harness, table), table).toBe(0);
      }
      const retry = expectOrderResponse(await service.handleFormBody(body));
      expect(retry.order_id).toBe(2044862);
      expect(retry.app_order_id).toBeGreaterThan(0);
      expect(await repo.getPremiumCurrencyBalance('vk-1')).toBe(100);
      expect(await countRows(harness, 'server_currency_ledger')).toBe(1);
    } finally {
      await harness.end();
    }
  });

  it('rejects direct repository events for unknown players without writes', async () => {
    const { harness, repo } = await fixture({ players: ['1'] });
    try {
      const result = await repo.applyOrderEvent({
        orderId: '888',
        environment: 'live',
        playerId: 'vk-999',
        vkUserId: '999',
        itemId: 'paint_ember',
        vkItemId: 'vk-item',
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
      });
      expect(result).toEqual({ ok: false, reason: 'unknown_player', message: 'player is not registered' });
      expect(await countRows(harness, 'server_purchase_orders')).toBe(0);
    } finally {
      await harness.end();
    }
  });
});

describe('PostgresVkOrderRepository: client inventory read queries on pg-mem', () => {
  it('returns live orders, active entitlements and confirmed credits only, with refunds and test isolation', async () => {
    const { harness, repo, service, now } = await fixture({ players: ['1', '2'] });
    try {
      expect(await service.getInventoryForPlayer('vk-1')).toEqual({
        playerId: 'vk-1',
        environment: 'live',
        orders: [],
        entitlements: [],
        currencyCredits: [],
      });
      const entitlementCharge = expectOrderResponse(
        await service.handleFormBody(formBody(orderParams({ order_id: '2044861' }))),
      );
      const premiumCharge = expectOrderResponse(
        await service.handleFormBody(formBody(premiumOrderParams({ order_id: '2044862' }))),
      );
      // Duplicate entitlement charge is idempotent and must not duplicate inventory rows.
      expect(
        expectOrderResponse(await service.handleFormBody(formBody(orderParams({ order_id: '2044861' })))),
      ).toEqual(entitlementCharge);
      // Another player's purchase must not appear in vk-1 inventory.
      const otherCharge = expectOrderResponse(
        await service.handleFormBody(
          formBody(
            premiumOrderParams({
              order_id: '2044864',
              user_id: '2',
              receiver_id: '2',
              item_id: 'vk-other-read',
            }),
          ),
        ),
      );
      // Test-mode charge with the same order id lives in the separate test environment.
      const testCharge = expectOrderResponse(
        await service.handleFormBody(
          formBody(
            orderParams({
              order_id: '2044861',
              notification_type: 'order_status_change_test',
              item_id: 'vk-test-read',
            }),
          ),
        ),
      );
      expect(testCharge.app_order_id).not.toBe(entitlementCharge.app_order_id);

      expect(await repo.listOrders('vk-1')).toHaveLength(2);
      expect(await repo.listOrders('vk-1', 'test')).toHaveLength(1);
      expect(await repo.listActiveEntitlements('vk-1')).toEqual([
        {
          environment: 'live',
          playerId: 'vk-1',
          orderId: '2044861',
          itemId: 'paint_ember',
          entitlementId: 'paint_ember',
          grantedAt: new Date(START_MS).toISOString(),
          revokedAt: null,
        },
      ]);
      expect(await repo.listActiveEntitlements('vk-1', 'test')).toHaveLength(1);
      expect(await repo.listConfirmedCurrencyCredits('vk-1')).toEqual([
        {
          environment: 'live',
          playerId: 'vk-1',
          orderId: '2044862',
          itemId: 'premium_credits_100',
          amount: 100,
          grantedAt: new Date(START_MS).toISOString(),
        },
      ]);
      expect(await repo.listConfirmedCurrencyCredits('vk-2')).toEqual([
        {
          environment: 'live',
          playerId: 'vk-2',
          orderId: '2044864',
          itemId: 'premium_credits_100',
          amount: 100,
          grantedAt: new Date(START_MS).toISOString(),
        },
      ]);

      const initial = await service.getInventoryForPlayer('vk-1');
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
            createdAt: new Date(START_MS).toISOString(),
            updatedAt: new Date(START_MS).toISOString(),
          },
          {
            orderId: 2044862,
            itemId: 'premium_credits_100',
            status: 'chargeable',
            amount: 7,
            currency: 'VK',
            createdAt: new Date(START_MS).toISOString(),
            updatedAt: new Date(START_MS).toISOString(),
          },
        ],
        entitlements: [
          {
            orderId: 2044861,
            itemId: 'paint_ember',
            entitlementId: 'paint_ember',
            grantedAt: new Date(START_MS).toISOString(),
          },
        ],
        currencyCredits: [
          {
            orderId: 2044862,
            itemId: 'premium_credits_100',
            amount: 100,
            grantedAt: new Date(START_MS).toISOString(),
          },
        ],
      });
      const otherInventory = await service.getInventoryForPlayer('vk-2');
      expect(otherInventory.orders).toMatchObject([{ orderId: 2044864, itemId: 'premium_credits_100' }]);
      expect(otherInventory.entitlements).toEqual([]);
      expect(otherInventory.currencyCredits).toMatchObject([{ orderId: 2044864, amount: 100 }]);
      expect(JSON.stringify(otherInventory)).not.toContain('2044861');
      expect(JSON.stringify(otherInventory)).not.toContain('2044862');
      expect(JSON.stringify(initial)).not.toContain('vk-test-read');

      now.value += 60_000;
      expect(
        await service.handleFormBody(formBody(orderParams({ order_id: '2044861', status: 'refunded' }))),
      ).toEqual({ response: entitlementCharge });
      now.value += 60_000;
      expect(
        await service.handleFormBody(
          formBody(premiumOrderParams({ order_id: '2044862', status: 'refunded' })),
        ),
      ).toEqual({ response: premiumCharge });

      expect(await repo.listActiveEntitlements('vk-1')).toEqual([]);
      expect(await repo.listConfirmedCurrencyCredits('vk-1')).toEqual([]);
      expect(await repo.listConfirmedCurrencyCredits('vk-2')).toHaveLength(1);
      expect(await repo.listActiveEntitlements('vk-1', 'test')).toHaveLength(1);
      expect(await repo.getPremiumCurrencyBalance('vk-1', 'live')).toBe(0);
      const afterRefunds = await service.getInventoryForPlayer('vk-1');
      expect(afterRefunds.orders).toMatchObject([
        { orderId: 2044861, status: 'refunded', updatedAt: new Date(START_MS + 60_000).toISOString() },
        { orderId: 2044862, status: 'refunded', updatedAt: new Date(START_MS + 120_000).toISOString() },
      ]);
      expect(afterRefunds.entitlements).toEqual([]);
      expect(afterRefunds.currencyCredits).toEqual([]);

      // Refund-before-charge: order visible as refunded, never appears as credit.
      const refundFirst = expectOrderResponse(
        await service.handleFormBody(
          formBody(premiumOrderParams({ order_id: '2044865', status: 'refunded' })),
        ),
      );
      expect(refundFirst.order_id).toBe(2044865);
      const afterRefundFirst = await service.getInventoryForPlayer('vk-1');
      expect(afterRefundFirst.orders.at(-1)).toMatchObject({
        orderId: 2044865,
        itemId: 'premium_credits_100',
        status: 'refunded',
        amount: 7,
        currency: 'VK',
      });
      expect(afterRefundFirst.currencyCredits).toEqual([]);
      expect(otherCharge.order_id).toBe(2044864);
    } finally {
      await harness.end();
    }
  });
});
