import { createHash } from 'node:crypto';
import type { Server } from 'node:http';

import { describe, expect, it } from 'vitest';

import { createHttpServer } from '../../src/http';
import { startServer } from '../../src/main';
import { InMemoryVkOrderRepository } from '../../src/payments/in-memory-vk-order-repository';
import { parseVkPaymentsCatalog, type VkPaymentsCatalog } from '../../src/payments/vk-payments';
import { VkPaymentsService } from '../../src/payments/vk-payments-service';
import type { VkOrderRepository } from '../../src/payments/vk-order-repository';

const APP_ID = 12_345_678;
const SECRET = 'http-vk-payments-secret';
const ORIGIN = 'http://127.0.0.1:4173';

const CATALOG: VkPaymentsCatalog = parseVkPaymentsCatalog({
  version: 1,
  currency: 'VK',
  products: [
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
      photoUrl: 'https://cdn.example.test/credits.png',
      price: 7,
      expiration: 3600,
      grant: { kind: 'premium_currency', amount: 100 },
    },
  ],
});

function signature(params: Record<string, string>): string {
  const keys = Object.keys(params)
    .filter((key) => key !== 'sig')
    .sort();
  let payload = '';
  for (const key of keys) payload += `${key}=${params[key]}`;
  return createHash('md5')
    .update(payload + SECRET, 'utf8')
    .digest('hex');
}

function form(params: Record<string, string>): string {
  return new URLSearchParams({ ...params, sig: signature(params) }).toString();
}

function getItemParams(overrides: Record<string, string> = {}): Record<string, string> {
  return {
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
}

function orderParams(overrides: Record<string, string> = {}): Record<string, string> {
  return {
    app_id: String(APP_ID),
    date: '1798416000',
    item: 'paint_ember',
    item_discount: '3',
    item_id: 'vk-item-http-1',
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
}

async function listen(server: Server): Promise<string> {
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('expected TCP address');
  return `http://127.0.0.1:${address.port}`;
}

async function closeServer(server: Server): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    server.close((error) => {
      if (error) reject(error);
      else resolve();
    });
  });
}

interface HttpFixture {
  readonly baseUrl: string;
  readonly repo: InMemoryVkOrderRepository;
  readonly service: VkPaymentsService;
  post(path: string, body: string | Uint8Array, headers?: Record<string, string>): Promise<Response>;
}

async function withHttpApp(
  run: (app: HttpFixture) => Promise<void>,
  options: {
    prefix?: string;
    enabled?: boolean;
    repository?: VkOrderRepository;
    corsAllowedOrigins?: readonly string[];
  } = {},
): Promise<void> {
  const repo = new InMemoryVkOrderRepository({ players: ['vk-1', 'vk-2'] });
  const service = new VkPaymentsService({
    appId: APP_ID,
    appSecret: SECRET,
    catalog: CATALOG,
    repository: options.repository ?? repo,
  });
  const server = createHttpServer({
    readinessCheck: () => ({ ready: true }),
    ...(options.enabled === false
      ? {}
      : {
          vkPayments: service,
          ...(options.prefix !== undefined ? { vkPaymentsPathPrefix: options.prefix } : {}),
        }),
    corsAllowedOrigins: options.corsAllowedOrigins ?? [ORIGIN],
  });
  const baseUrl = await listen(server);
  try {
    await run({
      baseUrl,
      repo,
      service,
      post(path, body, headers = {}) {
        const requestHeaders: Record<string, string> = {
          'Content-Type': 'application/x-www-form-urlencoded',
          ...headers,
        };
        return fetch(`${baseUrl}${path}`, { method: 'POST', headers: requestHeaders, body });
      },
    });
  } finally {
    await closeServer(server);
  }
}

const DEFAULT_PATH = '/vk/payments';

describe('VK payments HTTP callbacks', () => {
  it('serves URL-encoded get_item and localized item info without Bearer or Origin', async () => {
    await withHttpApp(async (app) => {
      const response = await app.post(`${DEFAULT_PATH}/get_item`, form(getItemParams()), {
        'Content-Type': 'application/x-www-form-urlencoded; charset=utf-8',
      });
      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toBe('application/json; charset=utf-8');
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(await response.json()).toEqual({
        response: {
          item_id: 'paint_ember',
          title: 'Закат',
          price: 18,
          discount: 3,
          photo_url: 'https://cdn.example.test/paint-ember.png',
          expiration: 3600,
        },
      });
      const localized = await app.post(
        `${DEFAULT_PATH}/get_item`,
        form(getItemParams({ lang: 'en_US', notification_type: 'get_item_test' })),
      );
      expect(localized.status).toBe(200);
      expect(await localized.json()).toMatchObject({ response: { title: 'Ember' } });
    });
  });

  it('serves chargeable/duplicate/refund order callbacks with VK JSON responses and server ledger', async () => {
    await withHttpApp(async (app) => {
      const chargeBody = form(orderParams());
      const first = await app.post(`${DEFAULT_PATH}/order_status_change`, chargeBody);
      expect(first.status).toBe(200);
      const firstJson = (await first.json()) as { response: { order_id: number; app_order_id: number } };
      expect(firstJson).toMatchObject({ response: { order_id: 2044861 } });
      expect(firstJson.response.app_order_id).toBeGreaterThan(0);
      expect(await app.repo.listEntitlements('vk-1')).toEqual([
        expect.objectContaining({ entitlementId: 'paint_ember', revokedAt: null }),
      ]);

      const duplicate = await app.post(`${DEFAULT_PATH}/order_status_change`, chargeBody);
      expect(duplicate.status).toBe(200);
      expect(await duplicate.json()).toEqual(firstJson);
      expect(await app.repo.listEntitlements('vk-1')).toHaveLength(1);
      expect(await app.repo.listOrderEvents('live', '2044861')).toHaveLength(1);

      const refund = await app.post(
        `${DEFAULT_PATH}/order_status_change`,
        form(orderParams({ status: 'refunded' })),
      );
      expect(refund.status).toBe(200);
      expect(await refund.json()).toEqual(firstJson);
      const revokedEntitlements = await app.repo.listEntitlements('vk-1');
      expect(revokedEntitlements).toMatchObject([{ entitlementId: 'paint_ember' }]);
      expect(revokedEntitlements[0]?.revokedAt).not.toBeNull();
      expect(await app.repo.listOrderEvents('live', '2044861')).toHaveLength(2);

      const currency = await app.post(
        `${DEFAULT_PATH}/order_status_change`,
        form(
          orderParams({
            item: 'premium_credits_100',
            item_discount: '0',
            item_id: 'vk-credits-http',
            item_photo_url: 'https://cdn.example.test/credits.png',
            item_price: '7',
            item_title: '100 премиум-кредитов',
            order_id: '2044862',
          }),
        ),
      );
      expect(currency.status).toBe(200);
      expect(await app.repo.getPremiumCurrencyBalance('vk-1')).toBe(100);
    });
  });

  it('returns VK JSON errors for bad signature/tampering, invalid form, unknown item/player/amount', async () => {
    await withHttpApp(async (app) => {
      const signedBody = form(orderParams());
      const tampered = signedBody.replace('item_price=18', 'item_price=17');
      const invalidSignature = await app.post(`${DEFAULT_PATH}/order_status_change`, tampered);
      expect(invalidSignature.status).toBe(200);
      expect(await invalidSignature.json()).toEqual({
        error: { error_code: 10, error_msg: 'Signature mismatch', critical: true },
      });
      expect(await app.repo.getOrder('live', '2044861')).toBeNull();
      expect(await app.repo.listEntitlements('vk-1')).toEqual([]);

      const invalidForm = await app.post(`${DEFAULT_PATH}/get_item`, 'app_id=1&app_id=2&bad=%ZZ');
      expect(invalidForm.status).toBe(200);
      expect(await invalidForm.json()).toEqual({
        error: { error_code: 11, error_msg: 'Invalid request parameters', critical: true },
      });

      const invalidUtf8 = await app.post(`${DEFAULT_PATH}/get_item`, new Uint8Array([0x61, 0x3d, 0xff]));
      expect(invalidUtf8.status).toBe(200);
      expect(await invalidUtf8.json()).toEqual({
        error: { error_code: 11, error_msg: 'Invalid request parameters', critical: true },
      });

      const unknownItem = await app.post(
        `${DEFAULT_PATH}/get_item`,
        form(getItemParams({ item: 'missing' })),
      );
      expect(unknownItem.status).toBe(200);
      expect(await unknownItem.json()).toEqual({
        error: { error_code: 20, error_msg: 'Item does not exist', critical: true },
      });

      const unknownPlayer = await app.post(
        `${DEFAULT_PATH}/order_status_change`,
        form(orderParams({ user_id: '999', receiver_id: '999' })),
      );
      expect(await unknownPlayer.json()).toEqual({
        error: { error_code: 22, error_msg: 'User does not exist', critical: true },
      });

      const wrongAmount = await app.post(
        `${DEFAULT_PATH}/order_status_change`,
        form(orderParams({ item_price: '17' })),
      );
      expect(await wrongAmount.json()).toEqual({
        error: { error_code: 100, error_msg: 'Order amount does not match catalog', critical: true },
      });

      const unsupportedType = await app.post(
        `${DEFAULT_PATH}/get_item`,
        form({ ...getItemParams(), notification_type: 'get_subscription' }),
      );
      expect(await unsupportedType.json()).toEqual({
        error: { error_code: 100, error_msg: 'Unsupported notification type', critical: true },
      });
    });
  });

  it('enforces form Content-Type, body size, POST method and enabled route prefix', async () => {
    await withHttpApp(async (app) => {
      const json = await app.post(`${DEFAULT_PATH}/get_item`, JSON.stringify(getItemParams()), {
        'Content-Type': 'application/json',
      });
      expect(json.status).toBe(415);
      expect(await json.json()).toEqual({ error: 'unsupported_media_type' });

      const oversized = await app.post(`${DEFAULT_PATH}/get_item`, `x=${'y'.repeat(33 * 1024)}`);
      expect(oversized.status).toBe(413);
      expect(await oversized.json()).toEqual({ error: 'payload_too_large' });

      const get = await fetch(`${app.baseUrl}${DEFAULT_PATH}/get_item`);
      expect(get.status).toBe(405);
      expect(get.headers.get('allow')).toBe('POST');
      expect(await get.json()).toEqual({ error: 'method_not_allowed' });
    });

    await withHttpApp(
      async (app) => {
        const defaultPath = await app.post(`${DEFAULT_PATH}/get_item`, form(getItemParams()));
        expect(defaultPath.status).toBe(404);
        expect(await defaultPath.json()).toEqual({ error: 'not_found' });

        const custom = await app.post('/hooks/vk-payments/get_item', form(getItemParams()));
        expect(custom.status).toBe(200);
        expect(await custom.json()).toMatchObject({ response: { item_id: 'paint_ember' } });

        const preflight = await fetch(`${app.baseUrl}/hooks/vk-payments/get_item`, {
          method: 'OPTIONS',
          headers: {
            Origin: ORIGIN,
            'Access-Control-Request-Method': 'POST',
            'Access-Control-Request-Headers': 'content-type',
          },
        });
        expect(preflight.status).toBe(204);
        expect(preflight.headers.get('access-control-allow-origin')).toBe(ORIGIN);
      },
      { prefix: '/hooks/vk-payments' },
    );

    await withHttpApp(
      async (app) => {
        const disabled = await app.post(`${DEFAULT_PATH}/get_item`, form(getItemParams()));
        expect(disabled.status).toBe(404);
        expect(await disabled.json()).toEqual({ error: 'not_found' });
      },
      { enabled: false },
    );
  });

  it('maps repository failure to VK non-critical code 2 and does not log secrets', async () => {
    const failing: VkOrderRepository = {
      playerExists: () => Promise.resolve(true),
      applyOrderEvent: () => Promise.reject(new Error(`database error includes ${SECRET}`)),
      getOrder: () => Promise.resolve(null),
      listOrderEvents: () => Promise.resolve([]),
      listEntitlements: () => Promise.resolve([]),
      getPremiumCurrencyBalance: () => Promise.resolve(0),
    };
    await withHttpApp(
      async (app) => {
        const response = await app.post(`${DEFAULT_PATH}/order_status_change`, form(orderParams()));
        expect(response.status).toBe(200);
        const text = await response.text();
        expect(JSON.parse(text)).toEqual({
          error: { error_code: 2, error_msg: 'Temporary server error', critical: false },
        });
        expect(text).not.toContain(SECRET);
      },
      { repository: failing },
    );
  });

  it('main starts with VK payments enabled and serves signed get_item from the configured catalog file', async () => {
    const started = await startServer({
      HOST: '127.0.0.1',
      PORT: '0',
      DATABASE_URL: 'postgres://vk_payments_test:local@127.0.0.1:1/unused',
      VK_APP_ID: String(APP_ID),
      VK_APP_SECRET: SECRET,
      VK_PAYMENTS_ENABLED: 'true',
      VK_PAYMENTS_CATALOG_FILE: 'config/vk-payments-catalog.example.json',
      VK_PAYMENTS_PATH_PREFIX: '/vk/payments',
    });
    try {
      const params = {
        app_id: String(APP_ID),
        item: 'paint_aurora',
        lang: 'en_US',
        notification_type: 'get_item',
        order_id: '2044594',
        receiver_id: '1',
        user_id: '1',
        version: '5.132',
      };
      const response = await fetch(`http://127.0.0.1:${started.port}/vk/payments/get_item`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: form(params),
      });
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({
        response: {
          item_id: 'paint_aurora',
          title: 'Aurora',
          price: 15,
          discount: 0,
          photo_url: 'https://example.com/war/vk-payments/paint-aurora.png',
          expiration: 3600,
        },
      });
    } finally {
      await started.close();
    }
  });
});
