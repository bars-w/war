import { createHash } from 'node:crypto';
import type { Server } from 'node:http';

import { describe, expect, it } from 'vitest';

import { AuthService } from '../../src/auth/auth-service';
import { InMemoryAuthRepository } from '../../src/auth/in-memory-auth-repository';
import { createHttpServer } from '../../src/http';
import { InMemoryRatingRepository } from '../../src/in-memory-rating-repository';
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
  readonly authService: AuthService;
  readonly tokens: ReadonlyMap<string, string>;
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
  const ratings = new InMemoryRatingRepository();
  const authService = new AuthService(new InMemoryAuthRepository(ratings), ratings);
  const tokens = new Map<string, string>();
  for (const vkUserId of [1, 2]) {
    const session = await authService.signInVk({
      vk_user_id: vkUserId,
      vk_app_id: APP_ID,
      vk_ts: null,
      vk_platform: null,
      vk_language: null,
      params: {},
    });
    tokens.set(session.playerId, session.token);
  }
  const server = createHttpServer({
    readinessCheck: () => ({ ready: true }),
    auth: { authService },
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
      authService,
      tokens,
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
      listOrders: () => Promise.resolve([]),
      listActiveEntitlements: () => Promise.resolve([]),
      listConfirmedCurrencyCredits: () => Promise.resolve([]),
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
        item: 'paint_polar_night',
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
          item_id: 'paint_polar_night',
          title: 'Polar Night',
          price: 15,
          discount: 0,
          photo_url: 'https://example.com/war/vk-payments/polar-night.png',
          expiration: 3600,
        },
      });
    } finally {
      await started.close();
    }
  });
});

describe('VK payments client read API: catalog and inventory', () => {
  it('serves the exact public live catalog without auth or Origin, with JSON/no-store/CORS and no secrets', async () => {
    await withHttpApp(async (app) => {
      const response = await fetch(`${app.baseUrl}${DEFAULT_PATH}/catalog`);
      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toBe('application/json; charset=utf-8');
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(response.headers.get('x-content-type-options')).toBe('nosniff');
      const text = await response.text();
      expect(JSON.parse(text)).toEqual({
        environment: 'live',
        currency: 'VK',
        products: [
          {
            itemId: 'paint_ember',
            title: CATALOG.products[0]?.title,
            photoUrl: 'https://cdn.example.test/paint-ember.png',
            price: 18,
            discount: 3,
            expiration: 3600,
            grant: { kind: 'entitlement', entitlementId: 'paint_ember' },
          },
          {
            itemId: 'premium_credits_100',
            title: CATALOG.products[1]?.title,
            photoUrl: 'https://cdn.example.test/credits.png',
            price: 7,
            discount: 0,
            expiration: 3600,
            grant: { kind: 'premium_currency', amount: 100 },
          },
        ],
      });
      expect(text).not.toContain(SECRET);
      expect(text).not.toContain('titles');
      expect(text).not.toContain('En_US');
      expect(text).not.toContain('Ember');
      expect(text).not.toContain('config/');
      expect(text).not.toContain('sig');

      const withOrigin = await fetch(`${app.baseUrl}${DEFAULT_PATH}/catalog`, {
        headers: { Origin: ORIGIN },
      });
      expect(withOrigin.status).toBe(200);
      expect(withOrigin.headers.get('access-control-allow-origin')).toBe(ORIGIN);
      expect(withOrigin.headers.get('vary')).toBe('Origin');

      const preflight = await fetch(`${app.baseUrl}${DEFAULT_PATH}/catalog`, {
        method: 'OPTIONS',
        headers: {
          Origin: ORIGIN,
          'Access-Control-Request-Method': 'GET',
          'Access-Control-Request-Headers': 'authorization',
        },
      });
      expect(preflight.status).toBe(204);
      expect(preflight.headers.get('access-control-allow-origin')).toBe(ORIGIN);
      expect(preflight.headers.get('access-control-allow-methods')).toBe('GET,POST,OPTIONS');

      const wrongMethod = await app.post(`${DEFAULT_PATH}/catalog`, 'ignored');
      expect(wrongMethod.status).toBe(405);
      expect(wrongMethod.headers.get('allow')).toBe('GET');
      expect(await wrongMethod.json()).toEqual({ error: 'method_not_allowed' });
    });
  });

  it('respects custom prefix and keeps catalog/inventory at 404 when payments are disabled', async () => {
    await withHttpApp(
      async (app) => {
        expect((await fetch(`${app.baseUrl}${DEFAULT_PATH}/catalog`)).status).toBe(404);
        const custom = await fetch(`${app.baseUrl}/hooks/vk-payments/catalog`);
        expect(custom.status).toBe(200);
        expect(await custom.json()).toMatchObject({ environment: 'live', currency: 'VK' });
        const inventory = await fetch(`${app.baseUrl}/hooks/vk-payments/inventory`);
        expect(inventory.status).toBe(401);
      },
      { prefix: '/hooks/vk-payments' },
    );

    await withHttpApp(
      async (app) => {
        const catalog = await fetch(`${app.baseUrl}${DEFAULT_PATH}/catalog`);
        expect(catalog.status).toBe(404);
        expect(await catalog.json()).toEqual({ error: 'not_found' });
        const inventory = await fetch(`${app.baseUrl}${DEFAULT_PATH}/inventory`, {
          headers: { Authorization: `Bearer ${app.tokens.get('vk-1') ?? ''}` },
        });
        expect(inventory.status).toBe(404);
        expect(await inventory.json()).toEqual({ error: 'not_found' });
      },
      { enabled: false },
    );
  });

  it('requires a valid Bearer session for inventory with existing 401 JSON/CORS format', async () => {
    await withHttpApp(async (app) => {
      const noToken = await fetch(`${app.baseUrl}${DEFAULT_PATH}/inventory`, {
        headers: { Origin: ORIGIN },
      });
      expect(noToken.status).toBe(401);
      expect(noToken.headers.get('www-authenticate')).toBe('Bearer');
      expect(noToken.headers.get('content-type')).toBe('application/json; charset=utf-8');
      expect(noToken.headers.get('cache-control')).toBe('no-store');
      expect(noToken.headers.get('access-control-allow-origin')).toBe(ORIGIN);
      expect(noToken.headers.get('vary')).toBe('Origin');
      expect(await noToken.json()).toEqual({ error: 'unauthorized' });

      for (const authorization of [
        'Bearer broken',
        'Basic abc',
        'Bearer AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
      ]) {
        const response = await fetch(`${app.baseUrl}${DEFAULT_PATH}/inventory`, {
          headers: { Authorization: authorization },
        });
        expect(response.status, authorization).toBe(401);
        expect(await response.json()).toEqual({ error: 'unauthorized' });
      }

      // Revoked (even syntactically valid) bearer session is rejected.
      const extraSession = await app.authService.signInVk({
        vk_user_id: 1,
        vk_app_id: APP_ID,
        vk_ts: null,
        vk_platform: null,
        vk_language: null,
        params: {},
      });
      expect(await app.authService.revokeSession(extraSession.token)).toBe(true);
      const revoked = await fetch(`${app.baseUrl}${DEFAULT_PATH}/inventory`, {
        headers: { Authorization: `Bearer ${extraSession.token}` },
      });
      expect(revoked.status).toBe(401);
      const revokedBody = await revoked.text();
      expect(JSON.parse(revokedBody)).toEqual({ error: 'unauthorized' });
      expect(revokedBody).not.toContain(extraSession.token);

      const vk1Token = app.tokens.get('vk-1');
      if (vk1Token === undefined) throw new Error('missing vk-1 session');
      const empty = await fetch(`${app.baseUrl}${DEFAULT_PATH}/inventory`, {
        headers: { Authorization: `Bearer ${vk1Token}`, Origin: ORIGIN },
      });
      expect(empty.status).toBe(200);
      expect(empty.headers.get('content-type')).toBe('application/json; charset=utf-8');
      expect(empty.headers.get('cache-control')).toBe('no-store');
      expect(empty.headers.get('access-control-allow-origin')).toBe(ORIGIN);
      expect(await empty.json()).toEqual({
        playerId: 'vk-1',
        environment: 'live',
        orders: [],
        entitlements: [],
        currencyCredits: [],
      });
    });
  });

  it('returns only confirmed live orders/entitlements/credits for the session player across duplicates/refunds/test/other player', async () => {
    await withHttpApp(async (app) => {
      const vk1Token = app.tokens.get('vk-1');
      const vk2Token = app.tokens.get('vk-2');
      if (vk1Token === undefined || vk2Token === undefined) throw new Error('missing sessions');
      const getInventory = async (token: string): Promise<Record<string, unknown>> => {
        const response = await fetch(`${app.baseUrl}${DEFAULT_PATH}/inventory`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        expect(response.status).toBe(200);
        expect(response.headers.get('cache-control')).toBe('no-store');
        const text = await response.text();
        expect(text).not.toContain(token);
        expect(text).not.toContain(SECRET);
        expect(text).not.toContain('sig');
        return JSON.parse(text) as Record<string, unknown>;
      };

      const chargeEntitlement = form(orderParams({ order_id: '2044861' }));
      const chargePremium = form(
        orderParams({
          order_id: '2044862',
          item: 'premium_credits_100',
          item_discount: '0',
          item_id: 'vk-http-credits',
          item_photo_url: 'https://cdn.example.test/credits.png',
          item_price: '7',
          item_title: '100 премиум-кредитов',
        }),
      );
      for (const body of [chargeEntitlement, chargePremium, chargeEntitlement, chargePremium]) {
        const response = await app.post(`${DEFAULT_PATH}/order_status_change`, body);
        expect(response.status).toBe(200);
      }
      // Another player's purchase and a test-mode order with the same id as live 2044861.
      await app.post(
        `${DEFAULT_PATH}/order_status_change`,
        form(
          orderParams({
            order_id: '2044864',
            user_id: '2',
            receiver_id: '2',
            item: 'premium_credits_100',
            item_discount: '0',
            item_id: 'vk-other-http',
            item_photo_url: 'https://cdn.example.test/credits.png',
            item_price: '7',
            item_title: '100 премиум-кредитов',
          }),
        ),
      );
      await app.post(
        `${DEFAULT_PATH}/order_status_change`,
        form(
          orderParams({
            order_id: '2044861',
            notification_type: 'order_status_change_test',
            item_id: 'vk-test-http',
          }),
        ),
      );

      const initial = await getInventory(vk1Token);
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
          expect.objectContaining({
            orderId: 2044861,
            itemId: 'paint_ember',
            status: 'chargeable',
            amount: 18,
            currency: 'VK',
          }),
          expect.objectContaining({
            orderId: 2044862,
            itemId: 'premium_credits_100',
            status: 'chargeable',
            amount: 7,
            currency: 'VK',
          }),
        ],
        entitlements: [
          expect.objectContaining({
            orderId: 2044861,
            itemId: 'paint_ember',
            entitlementId: 'paint_ember',
          }),
        ],
        currencyCredits: [
          expect.objectContaining({
            orderId: 2044862,
            itemId: 'premium_credits_100',
            amount: 100,
          }),
        ],
      });
      // Exact order row shape must not leak raw fields (vkUserId, grant internals, notificationType...).
      const orders = initial.orders as Array<Record<string, unknown>>;
      expect(Object.keys(orders[0] ?? {}).sort()).toEqual([
        'amount',
        'createdAt',
        'currency',
        'itemId',
        'orderId',
        'status',
        'updatedAt',
      ]);
      expect(JSON.stringify(initial)).not.toContain('2044864');
      expect(JSON.stringify(initial)).not.toContain('vk-test-http');
      expect(JSON.stringify(initial)).not.toContain('vk-2');

      // Refund the entitlement: history shows refunded order, active entitlement disappears.
      await app.post(
        `${DEFAULT_PATH}/order_status_change`,
        form(orderParams({ order_id: '2044861', status: 'refunded' })),
      );
      const afterEntitlementRefund = await getInventory(vk1Token);
      expect(afterEntitlementRefund.orders).toMatchObject([
        { orderId: 2044861, status: 'refunded', amount: 18, currency: 'VK' },
        { orderId: 2044862, status: 'chargeable', amount: 7, currency: 'VK' },
      ]);
      expect(afterEntitlementRefund.entitlements).toEqual([]);
      expect(afterEntitlementRefund.currencyCredits).toMatchObject([{ orderId: 2044862, amount: 100 }]);

      // Refund the premium credit: confirmed credit disappears and order stays refunded.
      await app.post(
        `${DEFAULT_PATH}/order_status_change`,
        form(
          orderParams({
            order_id: '2044862',
            item: 'premium_credits_100',
            item_discount: '0',
            item_id: 'vk-http-credits',
            item_photo_url: 'https://cdn.example.test/credits.png',
            item_price: '7',
            item_title: '100 премиум-кредитов',
            status: 'refunded',
          }),
        ),
      );
      await app.post(
        `${DEFAULT_PATH}/order_status_change`,
        form(
          orderParams({
            order_id: '2044862',
            item: 'premium_credits_100',
            item_discount: '0',
            item_id: 'vk-http-credits',
            item_photo_url: 'https://cdn.example.test/credits.png',
            item_price: '7',
            item_title: '100 премиум-кредитов',
            status: 'refunded',
          }),
        ),
      );
      const afterAllRefunds = await getInventory(vk1Token);
      expect(afterAllRefunds.orders).toMatchObject([
        { orderId: 2044861, status: 'refunded' },
        { orderId: 2044862, status: 'refunded' },
      ]);
      expect(afterAllRefunds.entitlements).toEqual([]);
      expect(afterAllRefunds.currencyCredits).toEqual([]);

      // Refund-before-charge appears as refunded order only, never as a credit.
      await app.post(
        `${DEFAULT_PATH}/order_status_change`,
        form(
          orderParams({
            order_id: '2044865',
            item: 'premium_credits_100',
            item_discount: '0',
            item_id: 'vk-http-refund-first',
            item_photo_url: 'https://cdn.example.test/credits.png',
            item_price: '7',
            item_title: '100 премиум-кредитов',
            status: 'refunded',
          }),
        ),
      );
      const afterRefundFirst = await getInventory(vk1Token);
      expect(afterRefundFirst.orders).toMatchObject([
        { orderId: 2044861, status: 'refunded' },
        { orderId: 2044862, status: 'refunded' },
        { orderId: 2044865, status: 'refunded', itemId: 'premium_credits_100' },
      ]);
      expect(afterRefundFirst.currencyCredits).toEqual([]);

      // The other player still sees only their own confirmed live inventory.
      const other = await getInventory(vk2Token);
      expect(other).toMatchObject({
        playerId: 'vk-2',
        environment: 'live',
        orders: [
          expect.objectContaining({ orderId: 2044864, itemId: 'premium_credits_100', status: 'chargeable' }),
        ],
        entitlements: [],
        currencyCredits: [
          expect.objectContaining({ orderId: 2044864, itemId: 'premium_credits_100', amount: 100 }),
        ],
      });
      expect(JSON.stringify(other)).not.toContain('2044861');
      expect(JSON.stringify(other)).not.toContain('2044862');

      // The test order was stored separately, not part of live inventory.
      expect(await app.repo.listOrders('vk-1', 'test')).toMatchObject([
        { orderId: '2044861', itemId: 'paint_ember', environment: 'test' },
      ]);
      expect(await app.repo.listOrders('vk-1', 'live')).toHaveLength(3);
    });
  });
});
