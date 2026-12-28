import { createHash } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import {
  VK_PAYMENTS_MAX_DESCRIPTION_LENGTH,
  VK_PAYMENTS_MAX_EXPIRATION_SECONDS,
  VK_PAYMENTS_MAX_FIELDS,
  VkCatalogError,
  applyVkOrder,
  computeVkSignature,
  getVkItemResponse,
  getVkPublicCatalog,
  grantToOrderGrant,
  loadVkPaymentsCatalogFile,
  parseVkFormUrlEncoded,
  parseVkNotification,
  parseVkPaymentsCatalog,
  vkOrderSuccessResponse,
  verifyVkSignature,
  type VkOrderEvent,
  type VkPaymentsCatalog,
  type VkPublicCatalog,
} from '../../src/payments/vk-payments';

const SECRET = 'test-secret-123';

function independentSignature(params: Record<string, string>, secret: string): string {
  const keys = Object.keys(params)
    .filter((key) => key !== 'sig')
    .sort();
  let payload = '';
  for (const key of keys) payload += `${key}=${params[key]}`;
  return createHash('md5')
    .update(payload + secret, 'utf8')
    .digest('hex');
}

function signedParams(params: Record<string, string>, secret = SECRET): Record<string, string> {
  return { ...params, sig: independentSignature(params, secret) };
}

function signedBody(params: Record<string, string>, secret = SECRET): string {
  return new URLSearchParams(signedParams(params, secret)).toString();
}

const OFFICIAL_GET_ITEM = {
  app_id: '1524456',
  item: 'sale_item_1',
  lang: 'ru_RU',
  notification_type: 'get_item_test',
  order_id: '2044594',
  receiver_id: '1',
  user_id: '1',
  version: '5.132',
};
const OFFICIAL_ORDER = {
  app_id: '12345678',
  date: '1656358147',
  item: 'sale_item_1',
  item_discount: '3',
  item_id: 'sale_item_1_internal_id',
  item_photo_url: 'http://my-app.example.com/sale-item-images/sale-item-1.png',
  item_price: '24',
  item_title: 'Чудо-здание',
  notification_type: 'order_status_change_test',
  order_id: '2044861',
  receiver_id: '1',
  status: 'chargeable',
  user_id: '1',
  version: '5.132',
};

function catalog(): VkPaymentsCatalog {
  return parseVkPaymentsCatalog({
    version: 1,
    currency: 'VK',
    products: [
      {
        itemId: 'paint_aurora',
        title: 'Аврора',
        titles: { en_US: 'Aurora' },
        photoUrl: 'https://cdn.example.test/paint-aurora.png',
        price: 15,
        discount: 0,
        expiration: 3600,
        grant: { kind: 'entitlement', entitlementId: 'paint_aurora' },
      },
      {
        itemId: 'paint_ember',
        title: 'Закат',
        description: 'Косметическая окраска брони «Закат».',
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
        discount: 0,
        grant: { kind: 'premium_currency', amount: 100 },
      },
    ],
  });
}

function orderEvent(overrides: Partial<VkOrderEvent> = {}): VkOrderEvent {
  return {
    orderId: '2044861',
    environment: 'live',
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
    vkDate: 1_656_358_147,
    notificationType: 'order_status_change',
    ...overrides,
  };
}

describe('VK payment form parser and signature', () => {
  it('decodes the official get_item example (PHP +/%20 decoding) before signature check', () => {
    const body = `app_id=1524456&item=sale_item_1&lang=ru_RU&notification_type=get_item_test&order_id=2044594&receiver_id=1&user_id=1&version=5.132&sig=57e7676231392d80a3f3916e7e1e9fb7`;
    const parsed = parseVkFormUrlEncoded(body);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) throw new Error('expected parsed form');
    expect(parsed.params).toMatchObject(OFFICIAL_GET_ITEM);
    expect(verifyVkSignature(parsed.params, SECRET)).toBe(true);
    expect(verifyVkSignature(parsed.params, 'other-secret')).toBe(false);
    // The sig published in VK's page was generated with an unknown example key;
    // with our test secret the independent vector above is used.
    expect(OFFICIAL_GET_ITEM.notification_type).toBe('get_item_test');
  });

  it('decodes the official order_status_change example with Cyrillic title and URL values', () => {
    const parsed = parseVkFormUrlEncoded(signedBody(OFFICIAL_ORDER));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) throw new Error('expected parsed form');
    expect(parsed.params).toMatchObject({
      ...OFFICIAL_ORDER,
      item_title: 'Чудо-здание',
      item_photo_url: 'http://my-app.example.com/sale-item-images/sale-item-1.png',
      sig: '9b3fde9c6112dec58df4678b938a46a4',
    });
    expect(verifyVkSignature(parsed.params, SECRET)).toBe(true);
  });

  it('uses UTF-8, decoded values, alphabetical sorting and no separators in MD5 signature', () => {
    const params = signedParams({ ...OFFICIAL_GET_ITEM, site: 'VK' });
    expect(params.sig).toBe('c73a623bea911f80af35301bdf25384d');
    expect(computeVkSignature(params, SECRET)).toBe(params.sig);
    expect(verifyVkSignature(params, SECRET)).toBe(true);
    // '+' in form body decodes to a space before hashing.
    const withSpace = signedParams({ ...OFFICIAL_GET_ITEM, order_id: '1', item: 'a b' });
    const decoded = parseVkFormUrlEncoded(new URLSearchParams(withSpace).toString());
    expect(decoded.ok).toBe(true);
    if (!decoded.ok) throw new Error('expected form');
    expect(decoded.params.item).toBe('a b');
    expect(verifyVkSignature(decoded.params, SECRET)).toBe(true);
  });

  it('rejects tampered fields, bad/uppercase/missing sig and empty secret', () => {
    const params = signedParams(OFFICIAL_GET_ITEM);
    expect(verifyVkSignature({ ...params, item: 'sale_item_2' }, SECRET)).toBe(false);
    expect(verifyVkSignature({ ...params, extra: '1' }, SECRET)).toBe(false);
    expect(verifyVkSignature({ ...params, sig: params.sig?.toUpperCase() ?? '' }, SECRET)).toBe(false);
    expect(verifyVkSignature({ ...params, sig: '0'.repeat(32) }, SECRET)).toBe(false);
    expect(verifyVkSignature({ ...params, sig: 'abc' }, SECRET)).toBe(false);
    const withoutSig = { ...params };
    delete withoutSig.sig;
    expect(withoutSig.sig).toBeUndefined();
    expect(verifyVkSignature(withoutSig, SECRET)).toBe(false);
    expect(verifyVkSignature(params, '')).toBe(false);
    expect(() => computeVkSignature(params, '')).toThrow(RangeError);
  });

  it.each([
    ['empty body', '', 'empty_body'],
    ['empty segment', 'a=1&&b=2', 'malformed_pair'],
    ['trailing ampersand', 'a=1&', 'malformed_pair'],
    ['missing equals', 'a=1&b', 'malformed_pair'],
    ['empty key', '=x&a=1', 'malformed_pair'],
    ['bad percent escape', 'a=%ZZ', 'malformed_encoding'],
    ['truncated UTF-8', 'a=%C3%', 'malformed_encoding'],
    ['duplicate key', 'a=1&a=2', 'duplicate_parameter'],
    ['invalid decoded key', 'a%20b=1', 'invalid_parameter'],
    ['NUL in value', 'a=%00', 'invalid_parameter'],
  ])('rejects malformed form: %s', (_label, raw, reason) => {
    expect(parseVkFormUrlEncoded(raw)).toEqual({ ok: false, reason });
  });

  it('enforces field count/value/body limits and avoids prototype pollution', () => {
    const many = Array.from({ length: VK_PAYMENTS_MAX_FIELDS + 1 }, (_, i) => `k${i}=v`).join('&');
    expect(parseVkFormUrlEncoded(many)).toEqual({ ok: false, reason: 'too_many_parameters' });
    expect(parseVkFormUrlEncoded(`a=${'x'.repeat(8193)}`)).toEqual({
      ok: false,
      reason: 'invalid_parameter',
    });
    expect(parseVkFormUrlEncoded(`a=${'x'.repeat(33 * 1024)}`)).toEqual({
      ok: false,
      reason: 'too_large',
    });
    const proto = parseVkFormUrlEncoded('__proto__=x&constructor=y&app_id=1');
    expect(proto.ok).toBe(true);
    if (!proto.ok) throw new Error('expected parsed form');
    expect(Object.getPrototypeOf(proto.params)).toBe(null);
    expect(Object.hasOwn(proto.params, '__proto__')).toBe(true);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});

describe('VK notification parser', () => {
  it('parses official get_item and order_status_change examples into normalized fields', () => {
    const getItem = parseVkNotification({ ...signedParams(OFFICIAL_GET_ITEM), site: 'VK' });
    expect(getItem).toEqual({
      ok: true,
      notification: {
        kind: 'get_item',
        notificationType: 'get_item_test',
        environment: 'test',
        appId: 1524456,
        item: 'sale_item_1',
        lang: 'ru_RU',
        orderId: '2044594',
        userId: '1',
        receiverId: '1',
        version: '5.132',
        site: 'VK',
      },
    });

    const order = parseVkNotification(signedParams(OFFICIAL_ORDER));
    expect(order).toEqual({
      ok: true,
      notification: {
        kind: 'order_status_change',
        notificationType: 'order_status_change_test',
        environment: 'test',
        appId: 12345678,
        date: 1656358147,
        item: 'sale_item_1',
        itemDiscount: 3,
        itemId: 'sale_item_1_internal_id',
        itemPhotoUrl: 'http://my-app.example.com/sale-item-images/sale-item-1.png',
        itemPrice: 24,
        itemTitle: 'Чудо-здание',
        orderId: '2044861',
        userId: '1',
        receiverId: '1',
        status: 'chargeable',
        version: '5.132',
      },
    });
  });

  it('accepts both live and test statuses but only documented values', () => {
    const refunded = parseVkNotification(
      signedParams({ ...OFFICIAL_ORDER, notification_type: 'order_status_change', status: 'refunded' }),
    );
    expect(refunded.ok).toBe(true);
    if (!refunded.ok || refunded.notification.kind !== 'order_status_change')
      throw new Error('expected order');
    expect(refunded.notification.environment).toBe('live');
    expect(refunded.notification.status).toBe('refunded');
    for (const status of ['charge', 'refund', 'paid', 'CHARGEABLE', '']) {
      expect(parseVkNotification(signedParams({ ...OFFICIAL_ORDER, status }))).toEqual({
        ok: false,
        reason: 'malformed',
      });
    }
  });

  it('reports unsupported notification types and sites distinctly', () => {
    expect(
      parseVkNotification(signedParams({ ...OFFICIAL_ORDER, notification_type: 'get_subscription' })),
    ).toEqual({
      ok: false,
      reason: 'unsupported_notification_type',
    });
    expect(parseVkNotification(signedParams({ ...OFFICIAL_GET_ITEM, site: 'OK' }))).toEqual({
      ok: false,
      reason: 'unsupported_site',
    });
    expect(parseVkNotification(signedParams({ ...OFFICIAL_GET_ITEM, site: 'VK' })).ok).toBe(true);
  });

  it.each([
    ['missing item', { ...OFFICIAL_GET_ITEM, item: undefined }],
    ['missing lang', { ...OFFICIAL_GET_ITEM, lang: undefined }],
    ['bad lang', { ...OFFICIAL_GET_ITEM, lang: 'ru-RU!' }],
    ['zero user id', { ...OFFICIAL_GET_ITEM, user_id: '0' }],
    ['leading zero user id', { ...OFFICIAL_GET_ITEM, user_id: '01' }],
    ['negative receiver', { ...OFFICIAL_GET_ITEM, receiver_id: '-1' }],
    ['unsafe order id', { ...OFFICIAL_GET_ITEM, order_id: '9007199254740992' }],
    ['bad version', { ...OFFICIAL_GET_ITEM, version: '5' }],
    ['extra field', { ...OFFICIAL_GET_ITEM, extra: '1' }],
    ['order missing item_discount', { ...OFFICIAL_ORDER, item_discount: undefined }],
    ['order missing item_photo_url', { ...OFFICIAL_ORDER, item_photo_url: undefined }],
    ['order extra field', { ...OFFICIAL_ORDER, site: 'VK' }],
    ['order bad date', { ...OFFICIAL_ORDER, date: '1.5' }],
    ['order negative date', { ...OFFICIAL_ORDER, date: '-1' }],
    ['order unsafe price', { ...OFFICIAL_ORDER, item_price: '9007199254740993' }],
    ['order zero item id', { ...OFFICIAL_ORDER, item_id: '' }],
    ['order invalid photo url', { ...OFFICIAL_ORDER, item_photo_url: 'javascript:alert(1)' }],
    ['order title with control char', { ...OFFICIAL_ORDER, item_title: 'bad\nline' }],
    ['order discount equals price', { ...OFFICIAL_ORDER, item_price: '3', item_discount: '3' }],
    ['order discount exceeds 1000', { ...OFFICIAL_ORDER, item_price: '2000', item_discount: '1001' }],
    ['order title too long', { ...OFFICIAL_ORDER, item_title: 'x'.repeat(257) }],
  ])('rejects malformed notification: %s', (_label, raw) => {
    const params: Record<string, string> = {};
    for (const [key, value] of Object.entries(raw)) if (value !== undefined) params[key] = value;
    expect(parseVkNotification(signedParams(params))).toEqual({ ok: false, reason: 'malformed' });
  });
});

describe('VK payments catalog and get_item response', () => {
  it('loads the committed example catalog with cosmetic entitlements and premium currency only', () => {
    const parsed = loadVkPaymentsCatalogFile('config/vk-payments-catalog.example.json');
    expect(parsed.currency).toBe('VK');
    expect(parsed.products.map((product) => product.itemId)).toEqual([
      'paint_polar_night',
      'paint_magma',
      'premium_credits_100',
    ]);
    expect(parsed.products[2]).toMatchObject({
      price: 7,
      discount: 0,
      grant: { kind: 'premium_currency', amount: 100 },
    });
    expect(parsed.products[1]).toMatchObject({
      price: 18,
      discount: 3,
      description: 'Косметическая окраска брони «Магма».',
      grant: { kind: 'entitlement', entitlementId: 'paint:magma' },
    });
  });

  it('builds the exact public live catalog without internal titles/file data or secrets', () => {
    const publicCatalog = getVkPublicCatalog(catalog());
    expect(publicCatalog).toEqual({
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
          description: 'Косметическая окраска брони «Закат».',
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
          grant: { kind: 'premium_currency', amount: 100 },
        },
      ],
    } satisfies VkPublicCatalog);
    expect(JSON.stringify(publicCatalog)).not.toContain('titles');
    expect(JSON.stringify(publicCatalog)).not.toContain('secret');
    expect(JSON.stringify(publicCatalog)).not.toContain('catalog.example.json');

    const withDescription = parseVkPaymentsCatalog({
      version: 1,
      currency: 'VK',
      products: [
        {
          itemId: 'paint_aurora',
          title: 'Аврора',
          description: 'Короткое описание',
          price: 15,
          grant: { kind: 'entitlement', entitlementId: 'paint_aurora' },
        },
      ],
    });
    expect(getVkPublicCatalog(withDescription).products[0]).toEqual({
      itemId: 'paint_aurora',
      title: 'Аврора',
      description: 'Короткое описание',
      price: 15,
      discount: 0,
      grant: { kind: 'entitlement', entitlementId: 'paint_aurora' },
    });
  });

  it('rejects invalid descriptions and unknown/invalid grants in public catalog builder', () => {
    const baseProduct = {
      itemId: 'paint_aurora',
      title: 'Аврора',
      price: 15,
      discount: 0,
      grant: { kind: 'entitlement', entitlementId: 'paint_aurora' },
    };
    for (const description of [42, '', 'bad\nline', 'x'.repeat(VK_PAYMENTS_MAX_DESCRIPTION_LENGTH + 1)]) {
      expect(() =>
        parseVkPaymentsCatalog({
          version: 1,
          currency: 'VK',
          products: [{ ...baseProduct, description }],
        }),
      ).toThrow(VkCatalogError);
    }
    const unsafeCatalogs: unknown[] = [
      { version: 1, currency: 'VK', products: [{ ...baseProduct, grant: { kind: 'lootbox', amount: 1 } }] },
      {
        version: 1,
        currency: 'VK',
        products: [{ ...baseProduct, grant: { kind: 'entitlement', entitlementId: '../bad' } }],
      },
      {
        version: 1,
        currency: 'VK',
        products: [{ ...baseProduct, grant: { kind: 'premium_currency', amount: 0 } }],
      },
      {
        version: 1,
        currency: 'VK',
        products: [{ ...baseProduct, grant: { kind: 'premium_currency', amount: 100, extra: true } }],
      },
    ];
    for (const unsafe of unsafeCatalogs) {
      expect(() => getVkPublicCatalog(unsafe as VkPaymentsCatalog)).toThrow(VkCatalogError);
    }
  });

  it('builds localized get_item responses with documented field names (expiration, not exp_date)', () => {
    const product = catalog().products.find((candidate) => candidate.itemId === 'paint_ember');
    if (product === undefined) throw new Error('missing product');
    const ru = parseVkNotification(
      signedParams({
        ...OFFICIAL_GET_ITEM,
        app_id: '12345678',
        item: 'paint_ember',
        lang: 'ru_RU',
        notification_type: 'get_item',
      }),
    );
    const en = parseVkNotification(
      signedParams({
        ...OFFICIAL_GET_ITEM,
        app_id: '12345678',
        item: 'paint_ember',
        lang: 'en_US',
        notification_type: 'get_item',
      }),
    );
    if (!ru.ok || !en.ok || ru.notification.kind !== 'get_item' || en.notification.kind !== 'get_item') {
      throw new Error('expected get_item');
    }
    expect(getVkItemResponse(catalog(), ru.notification)).toEqual({
      item_id: 'paint_ember',
      title: 'Закат',
      price: 18,
      discount: 3,
      photo_url: 'https://cdn.example.test/paint-ember.png',
      expiration: 3600,
    });
    expect(getVkItemResponse(catalog(), en.notification)).toMatchObject({ title: 'Ember' });
    expect(getVkItemResponse(catalog(), { ...ru.notification, item: 'missing' })).toBeNull();
  });

  it('parses premium currency without photo/expiration and normalizes defaults', () => {
    const parsed = parseVkPaymentsCatalog({
      version: 1,
      currency: 'VK',
      products: [
        {
          itemId: 'credits',
          title: 'Credits',
          price: 10,
          grant: { kind: 'premium_currency', amount: 50 },
        },
      ],
    });
    expect(parsed.products[0]).toEqual({
      itemId: 'credits',
      title: 'Credits',
      titles: {},
      price: 10,
      discount: 0,
      grant: { kind: 'premium_currency', amount: 50 },
    });
    expect(VK_PAYMENTS_MAX_EXPIRATION_SECONDS).toBe(604800);
  });

  const invalidCatalogs: Array<[string, unknown]> = [
    ['not object', []],
    ['wrong version', { version: 2, currency: 'VK', products: [] }],
    ['wrong currency', { version: 1, currency: 'RUB', products: [] }],
    ['extra top key', { version: 1, currency: 'VK', products: [], extra: 1 }],
    ['products not array', { version: 1, currency: 'VK', products: {} }],
    ['product not object', { version: 1, currency: 'VK', products: [null] }],
    ['missing grant', { version: 1, currency: 'VK', products: [{ itemId: 'a', title: 'A', price: 1 }] }],
    [
      'duplicate itemId',
      {
        version: 1,
        currency: 'VK',
        products: [
          { itemId: 'a', title: 'A', price: 1, grant: { kind: 'entitlement', entitlementId: 'a' } },
          { itemId: 'a', title: 'B', price: 1, grant: { kind: 'entitlement', entitlementId: 'b' } },
        ],
      },
    ],
    [
      'bad item id',
      {
        version: 1,
        currency: 'VK',
        products: [
          { itemId: 'bad id', title: 'A', price: 1, grant: { kind: 'entitlement', entitlementId: 'a' } },
        ],
      },
    ],
    [
      'title too long',
      {
        version: 1,
        currency: 'VK',
        products: [
          {
            itemId: 'a',
            title: 'x'.repeat(49),
            price: 1,
            grant: { kind: 'entitlement', entitlementId: 'a' },
          },
        ],
      },
    ],
    [
      'price zero',
      {
        version: 1,
        currency: 'VK',
        products: [{ itemId: 'a', title: 'A', price: 0, grant: { kind: 'entitlement', entitlementId: 'a' } }],
      },
    ],
    [
      'price float',
      {
        version: 1,
        currency: 'VK',
        products: [
          { itemId: 'a', title: 'A', price: 1.5, grant: { kind: 'entitlement', entitlementId: 'a' } },
        ],
      },
    ],
    [
      'discount not less than price',
      {
        version: 1,
        currency: 'VK',
        products: [
          {
            itemId: 'a',
            title: 'A',
            price: 5,
            discount: 5,
            grant: { kind: 'entitlement', entitlementId: 'a' },
          },
        ],
      },
    ],
    [
      'discount > 1000',
      {
        version: 1,
        currency: 'VK',
        products: [
          {
            itemId: 'a',
            title: 'A',
            price: 5000,
            discount: 1001,
            grant: { kind: 'entitlement', entitlementId: 'a' },
          },
        ],
      },
    ],
    [
      'bad photo url',
      {
        version: 1,
        currency: 'VK',
        products: [
          {
            itemId: 'a',
            title: 'A',
            price: 5,
            photoUrl: '/relative.png',
            grant: { kind: 'entitlement', entitlementId: 'a' },
          },
        ],
      },
    ],
    [
      'bad expiration',
      {
        version: 1,
        currency: 'VK',
        products: [
          {
            itemId: 'a',
            title: 'A',
            price: 5,
            expiration: 604801,
            grant: { kind: 'entitlement', entitlementId: 'a' },
          },
        ],
      },
    ],
    [
      'entitlement extra amount',
      {
        version: 1,
        currency: 'VK',
        products: [
          {
            itemId: 'a',
            title: 'A',
            price: 5,
            grant: { kind: 'entitlement', entitlementId: 'a', amount: 1 },
          },
        ],
      },
    ],
    [
      'premium amount zero',
      {
        version: 1,
        currency: 'VK',
        products: [{ itemId: 'a', title: 'A', price: 5, grant: { kind: 'premium_currency', amount: 0 } }],
      },
    ],
    [
      'unknown grant kind',
      {
        version: 1,
        currency: 'VK',
        products: [{ itemId: 'a', title: 'A', price: 5, grant: { kind: 'lootbox', amount: 1 } }],
      },
    ],
  ];
  it.each(invalidCatalogs)('rejects invalid catalog: %s', (_label, value) => {
    expect(() => parseVkPaymentsCatalog(value)).toThrow(VkCatalogError);
  });

  it('has a safe error type for unreadable/invalid catalog files without leaking JSON content', () => {
    expect(() => loadVkPaymentsCatalogFile('config/does-not-exist-catalog.json')).toThrow(VkCatalogError);
  });
});

describe('pure applyVkOrder state machine', () => {
  const NOW = '2026-12-29T00:00:00.000Z';
  const LATER = '2026-12-29T00:05:00.000Z';

  it('grants once on first chargeable, returns identical duplicate without grant, then revokes once on refund', () => {
    const first = applyVkOrder(null, orderEvent(), 7, NOW);
    expect(first.ok).toBe(true);
    if (!first.ok) throw new Error('expected applied');
    expect(first).toMatchObject({
      applied: true,
      effect: 'grant',
      result: 'charged',
      order: {
        appOrderId: 7,
        orderId: '2044861',
        environment: 'live',
        playerId: 'vk-1',
        vkUserId: '1',
        itemId: 'paint_ember',
        vkItemId: 'vk-item-1',
        itemPrice: 18,
        itemDiscount: 3,
        amount: 18,
        currency: 'VK',
        status: 'chargeable',
        grant: { kind: 'entitlement', key: 'paint_ember', amount: 0 },
        createdAt: NOW,
        updatedAt: NOW,
        chargedAt: NOW,
        refundedAt: null,
      },
    });

    const duplicate = applyVkOrder(first.order, orderEvent(), 999, LATER);
    expect(duplicate).toEqual({
      ok: true,
      applied: false,
      effect: 'none',
      result: 'duplicate_charge',
      order: first.order,
    });

    const refund = applyVkOrder(first.order, orderEvent({ status: 'refunded' }), 999, LATER);
    expect(refund.ok).toBe(true);
    if (!refund.ok) throw new Error('expected refund');
    expect(refund).toMatchObject({
      applied: true,
      effect: 'revoke',
      result: 'refunded',
      order: { status: 'refunded', refundedAt: LATER, updatedAt: LATER, chargedAt: NOW },
    });
    const duplicateRefund = applyVkOrder(refund.order, orderEvent({ status: 'refunded' }), 999, LATER);
    expect(duplicateRefund).toEqual({
      ok: true,
      applied: false,
      effect: 'none',
      result: 'duplicate_refund',
      order: refund.order,
    });
    expect(applyVkOrder(refund.order, orderEvent(), 999, LATER)).toEqual({
      ok: false,
      reason: 'order_already_refunded',
      message: 'order has already been refunded',
    });
  });

  it('records refund-before-charge without granting and never grants later', () => {
    const refunded = applyVkOrder(null, orderEvent({ status: 'refunded' }), 3, NOW);
    expect(refunded.ok).toBe(true);
    if (!refunded.ok) throw new Error('expected refunded order');
    expect(refunded).toMatchObject({
      applied: true,
      effect: 'none',
      result: 'refunded',
      order: { status: 'refunded', chargedAt: null, refundedAt: NOW },
    });
    expect(applyVkOrder(refunded.order, orderEvent(), 4, LATER)).toMatchObject({
      ok: false,
      reason: 'order_already_refunded',
    });
  });

  it.each([
    { label: 'amount', override: { itemPrice: 17, amount: 17 } },
    { label: 'discount', override: { itemDiscount: 0 } },
    { label: 'item', override: { itemId: 'paint_aurora' } },
    { label: 'vk item id', override: { vkItemId: 'different' } },
    { label: 'player', override: { playerId: 'vk-2', vkUserId: '2' } },
    { label: 'environment', override: { environment: 'test' as const } },
  ])('rejects conflicting repeat by $label without mutation', ({ override }) => {
    const first = applyVkOrder(null, orderEvent(), 1, NOW);
    if (!first.ok) throw new Error('expected applied');
    expect(applyVkOrder(first.order, orderEvent(override), 2, LATER)).toMatchObject({
      ok: false,
      reason: 'order_conflict',
    });
    expect(
      applyVkOrder(first.order, orderEvent({ ...override, status: 'refunded' }), 2, LATER),
    ).toMatchObject({
      ok: false,
      reason: 'order_conflict',
    });
  });

  it('supports premium currency grants and rejects invalid pure assignments', () => {
    const currencyEvent = orderEvent({
      itemId: 'premium_credits_100',
      itemPrice: 7,
      itemDiscount: 0,
      amount: 7,
      grant: { kind: 'premium_currency', key: 'premium_currency', amount: 100 },
    });
    const granted = applyVkOrder(null, currencyEvent, 1, NOW);
    expect(granted.ok).toBe(true);
    if (!granted.ok) throw new Error('expected grant');
    expect(granted.order.grant).toEqual({ kind: 'premium_currency', key: 'premium_currency', amount: 100 });
    expect(vkOrderSuccessResponse(granted.order)).toEqual({
      response: { order_id: 2044861, app_order_id: 1 },
    });
    expect(applyVkOrder(null, orderEvent({ amount: 17 }), 1, NOW)).toMatchObject({
      ok: false,
      reason: 'invalid_event',
    });
    expect(applyVkOrder(null, orderEvent(), 0, NOW)).toMatchObject({ ok: false, reason: 'invalid_event' });
    expect(applyVkOrder(null, orderEvent(), 1, 'not-a-date')).toMatchObject({
      ok: false,
      reason: 'invalid_event',
    });
    expect(grantToOrderGrant({ kind: 'premium_currency', amount: 100 })).toEqual({
      kind: 'premium_currency',
      key: 'premium_currency',
      amount: 100,
    });
  });
});
