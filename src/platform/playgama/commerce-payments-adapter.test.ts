import { describe, expect, it, vi } from 'vitest';
import {
  applyPurchase,
  emptyMonetizationState,
  spendCurrency,
} from '../../features/monetization/entitlements';
import type { LedgerResult, MonetizationState } from '../../features/monetization/entitlements';
import { PlaygamaCommerceError } from './commerce-errors';
import { PlaygamaPaymentsAdapter } from './playgama-payments-adapter';
import type {
  PlaygamaCatalogProduct,
  PlaygamaGrantMap,
  PlaygamaPaymentsApi,
  PlaygamaPaymentsBridge,
  PlaygamaPurchase,
} from './playgama-payments-adapter';
import type { PurchaseGrant } from '../contracts/commerce';

class FakePayments implements PlaygamaPaymentsApi {
  isSupported = true;
  catalog: readonly PlaygamaCatalogProduct[] = [];
  purchases: readonly PlaygamaPurchase[] = [];
  catalogCalls = 0;
  purchaseCalls: string[] = [];
  getPurchasesCalls = 0;
  consumeCalls: string[] = [];
  catalogHandler: (() => Promise<readonly PlaygamaCatalogProduct[]>) | null = null;
  purchaseHandler: ((id: string, options?: unknown) => Promise<PlaygamaPurchase>) | null = null;
  purchasesHandler: (() => Promise<readonly PlaygamaPurchase[]>) | null = null;
  consumeHandler: ((id: string) => Promise<PlaygamaPurchase>) | null = null;

  getCatalog(): Promise<readonly PlaygamaCatalogProduct[]> {
    this.catalogCalls += 1;
    if (this.catalogHandler !== null) return this.catalogHandler();
    return Promise.resolve(this.catalog);
  }

  purchase(id: string, options?: unknown): Promise<PlaygamaPurchase> {
    this.purchaseCalls.push(id);
    if (this.purchaseHandler !== null) return this.purchaseHandler(id, options);
    return Promise.reject(new Error('purchase handler is not configured'));
  }

  getPurchases(): Promise<readonly PlaygamaPurchase[]> {
    this.getPurchasesCalls += 1;
    if (this.purchasesHandler !== null) return this.purchasesHandler();
    return Promise.resolve(this.purchases);
  }

  consumePurchase(id: string): Promise<PlaygamaPurchase> {
    this.consumeCalls.push(id);
    if (this.consumeHandler !== null) return this.consumeHandler(id);
    return Promise.resolve({ id });
  }
}

interface Deferred<T> {
  readonly promise: Promise<T>;
  readonly resolve: (value: T) => void;
  readonly reject: (reason?: unknown) => void;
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

async function rejectionOf(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error('Expected the promise to reject');
}

const GRANT_MAP: PlaygamaGrantMap = {
  skin_aurora_pack: { kind: 'entitlement', entitlementId: 'skin:selin:aurora' },
  crystals_small: { kind: 'consumable', currency: 'premium', amount: 120 },
  crystals_large: { kind: 'consumable', currency: 'premium', amount: 650 },
};

function createAdapter(
  payments: FakePayments,
  grantMap: PlaygamaGrantMap = GRANT_MAP,
): PlaygamaPaymentsAdapter {
  return new PlaygamaPaymentsAdapter({ bridge: { payments }, grantMap });
}

async function readyAdapter(
  payments: FakePayments,
  grantMap: PlaygamaGrantMap = GRANT_MAP,
): Promise<PlaygamaPaymentsAdapter> {
  const adapter = createAdapter(payments, grantMap);
  await adapter.initialize();
  return adapter;
}

function paidPurchase(id: string, fields: Record<string, unknown> = {}): PlaygamaPurchase {
  return { id, status: 'PAID', ...fields };
}

const SMALL_GRANT: PurchaseGrant = {
  kind: 'consumable',
  productId: 'crystals_small',
  currency: 'premium',
  amount: 120,
  transactionId: 'ext-small-1',
};

function applyGrantToLedger(state: MonetizationState, grant: PurchaseGrant): LedgerResult {
  if (grant.kind === 'entitlement') {
    return applyPurchase(
      state,
      { id: grant.productId, kind: 'permanent', entitlementId: grant.entitlementId },
      grant.transactionId,
    );
  }
  return applyPurchase(
    state,
    { id: grant.productId, kind: 'consumable', currency: grant.currency, amount: grant.amount },
    grant.transactionId,
  );
}

describe('PlaygamaPaymentsAdapter initialization and lifecycle', () => {
  it('is unavailable before initialize and gates every operation with typed results', async () => {
    const fake = new FakePayments();
    const adapter = createAdapter(fake);

    expect(adapter.status).toBe('unavailable');
    expect(adapter.capabilities()).toEqual({
      catalog: false,
      purchase: false,
      restore: false,
      consume: false,
    });
    await expect(adapter.listProducts()).resolves.toEqual([]);
    await expect(adapter.purchase('skin_aurora_pack')).resolves.toEqual({
      status: 'unavailable',
      errorCode: 'not_initialized',
    });
    await expect(adapter.purchase('unknown_sku')).resolves.toEqual({
      status: 'failed',
      errorCode: 'unknown_product',
    });
    await expect(adapter.restore()).resolves.toEqual([]);
    await expect(adapter.consume(SMALL_GRANT)).resolves.toBe('failed');
    expect(fake.catalogCalls).toBe(0);
    expect(fake.purchaseCalls).toHaveLength(0);
    expect(fake.getPurchasesCalls).toBe(0);
    expect(fake.consumeCalls).toHaveLength(0);
  });

  it('reports unsupported payments honestly with all capabilities false and no SDK calls', async () => {
    const fake = new FakePayments();
    fake.isSupported = false;
    const adapter = await readyAdapter(fake);

    expect(adapter.status).toBe('unavailable');
    expect(adapter.capabilities()).toEqual({
      catalog: false,
      purchase: false,
      restore: false,
      consume: false,
    });
    await expect(adapter.listProducts()).resolves.toEqual([]);
    await expect(adapter.purchase('skin_aurora_pack')).resolves.toEqual({
      status: 'unavailable',
      errorCode: 'unsupported',
    });
    await expect(adapter.restore()).resolves.toEqual([]);
    await expect(adapter.consume(SMALL_GRANT)).resolves.toBe('failed');
    await expect(
      adapter.consume({
        kind: 'entitlement',
        productId: 'skin_aurora_pack',
        entitlementId: 'x',
        transactionId: 't',
      }),
    ).resolves.toBe('not_applicable');
    expect(fake.catalogCalls).toBe(0);
    expect(fake.purchaseCalls).toHaveLength(0);
    expect(fake.getPurchasesCalls).toBe(0);
    expect(fake.consumeCalls).toHaveLength(0);
  });

  it('becomes ready with all capabilities true when payments are supported and initialize is idempotent', async () => {
    const fake = new FakePayments();
    const adapter = createAdapter(fake);

    await adapter.initialize();
    await adapter.initialize();
    expect(adapter.status).toBe('ready');
    expect(adapter.capabilities()).toEqual({ catalog: true, purchase: true, restore: true, consume: true });
    expect(fake.purchaseCalls).toHaveLength(0);
    expect(fake.catalogCalls).toBe(0);
  });

  it('turns a throwing bridge getter into failed status without rejecting initialize', async () => {
    const brokenBridge: PlaygamaPaymentsBridge = {
      get payments(): PlaygamaPaymentsApi {
        throw new Error('runtime not loaded');
      },
    };
    const adapter = new PlaygamaPaymentsAdapter({ bridge: brokenBridge, grantMap: GRANT_MAP });

    await expect(adapter.initialize()).resolves.toBeUndefined();
    expect(adapter.status).toBe('failed');
    expect(adapter.capabilities()).toEqual({
      catalog: false,
      purchase: false,
      restore: false,
      consume: false,
    });
    await expect(adapter.listProducts()).resolves.toEqual([]);
    await expect(adapter.purchase('skin_aurora_pack')).resolves.toEqual({
      status: 'unavailable',
      errorCode: 'adapter_failed',
    });
    await expect(adapter.restore()).resolves.toEqual([]);
    await expect(adapter.consume(SMALL_GRANT)).resolves.toBe('failed');
  });

  it('dispose prevents new operations and hides capabilities; in-flight paid results still settle truthfully', async () => {
    const fake = new FakePayments();
    const adapter = await readyAdapter(fake);
    const pendingPurchase = deferred<PlaygamaPurchase>();
    fake.purchaseHandler = () => pendingPurchase.promise;

    const purchase = adapter.purchase('skin_aurora_pack');
    adapter.dispose();
    adapter.dispose();
    expect(adapter.status).toBe('unavailable');
    expect(adapter.capabilities()).toEqual({
      catalog: false,
      purchase: false,
      restore: false,
      consume: false,
    });

    pendingPurchase.resolve(paidPurchase('skin_aurora_pack', { externalId: 'ext-after-dispose' }));
    await expect(purchase).resolves.toEqual({
      status: 'purchased',
      grant: {
        kind: 'entitlement',
        productId: 'skin_aurora_pack',
        entitlementId: 'skin:selin:aurora',
        transactionId: 'ext-after-dispose',
      },
    });
    expect(fake.purchaseCalls).toHaveLength(1);

    await expect(adapter.listProducts()).resolves.toEqual([]);
    await expect(adapter.purchase('skin_aurora_pack')).resolves.toEqual({
      status: 'unavailable',
      errorCode: 'disposed',
    });
    await expect(adapter.restore()).resolves.toEqual([]);
    await expect(adapter.consume(SMALL_GRANT)).resolves.toBe('failed');
    expect(fake.purchaseCalls).toHaveLength(1);
    expect(fake.catalogCalls).toBe(0);
    expect(fake.getPurchasesCalls).toBe(0);
    expect(fake.consumeCalls).toHaveLength(0);
    await adapter.initialize();
    expect(adapter.status).toBe('unavailable');
  });
});

describe('PlaygamaPaymentsAdapter catalog', () => {
  it('maps SDK catalog fields, uses safe display fallbacks, filters unknown/invalid entries and never caches', async () => {
    const fake = new FakePayments();
    fake.catalog = [
      {
        id: 'skin_aurora_pack',
        title: '  Полярное сияние  ',
        description: '  Косметический образ  ',
        price: '  199 ₽  ',
        priceCurrencyCode: ' RUB ',
        priceValue: 199,
        imageURI: 'https://ignored.example/image.png',
      },
      { id: 'crystals_small', name: ' Кристаллы (малый набор) ', price: 99, priceCurrencyCode: 'GAM' },
      { id: 'crystals_large', price: '650 Gam', priceCurrencyCode: 'Gam', priceValue: 650 },
      { id: 'skin_aurora_pack', title: 'Duplicate', price: '1 ₽', priceCurrencyCode: 'RUB' },
      { id: 'unknown_sku', title: 'Not purchased', price: '5 ₽', priceCurrencyCode: 'RUB' },
      { id: 'skin_aurora_pack', title: '   ', description: 42, price: '10 ₽', priceCurrencyCode: 'RUB' },
    ];
    const adapter = await readyAdapter(fake);

    const products = await adapter.listProducts();
    expect(products).toEqual([
      {
        id: 'skin_aurora_pack',
        title: 'Полярное сияние',
        description: 'Косметический образ',
        price: '199 ₽',
        currencyCode: 'RUB',
        priceValue: 199,
      },
      {
        id: 'crystals_small',
        title: 'Кристаллы (малый набор)',
        description: '',
        price: '99',
        currencyCode: 'GAM',
      },
      {
        id: 'crystals_large',
        title: 'crystals_large',
        description: '',
        price: '650 Gam',
        currencyCode: 'Gam',
        priceValue: 650,
      },
    ]);
    expect(Object.hasOwn(products[1] ?? {}, 'priceValue')).toBe(false);
    expect(JSON.stringify(products)).not.toContain('ignored.example');

    await adapter.listProducts();
    expect(fake.catalogCalls).toBe(2);
  });

  it('omits products without a valid SDK price/currency and never fabricates prices from priceValue', async () => {
    const fake = new FakePayments();
    const malformed: unknown[] = [
      { id: 'skin_aurora_pack', priceValue: 199, priceCurrencyCode: 'USD' },
      { id: 'skin_aurora_pack', price: '', priceValue: 199, priceCurrencyCode: 'USD' },
      { id: 'skin_aurora_pack', price: '   ', priceValue: 199, priceCurrencyCode: 'USD' },
      { id: 'skin_aurora_pack', price: Number.NaN, priceValue: 199, priceCurrencyCode: 'USD' },
      { id: 'skin_aurora_pack', price: Number.POSITIVE_INFINITY, priceValue: 199, priceCurrencyCode: 'USD' },
      { id: 'skin_aurora_pack', price: 199, priceCurrencyCode: '' },
      { id: 'skin_aurora_pack', price: 199, priceCurrencyCode: '   ' },
      { id: 'skin_aurora_pack', price: 199, priceCurrencyCode: 42 },
      { id: 'skin_aurora_pack', price: '199 ₽' },
      { id: '', title: 'Empty id', price: '1 ₽', priceCurrencyCode: 'RUB' },
      { id: 'bad\nid', title: 'Control id', price: '1 ₽', priceCurrencyCode: 'RUB' },
      { id: 'x'.repeat(161), title: 'Long id', price: '1 ₽', priceCurrencyCode: 'RUB' },
      { title: 'No id', price: '1 ₽', priceCurrencyCode: 'RUB' },
      null,
      undefined,
      'string-entry',
      42,
      ['array-entry'],
    ];
    fake.catalog = malformed as unknown as PlaygamaCatalogProduct[];
    const adapter = await readyAdapter(fake);

    await expect(adapter.listProducts()).resolves.toEqual([]);
    expect(fake.catalogCalls).toBe(1);
  });

  it('keeps valid products while ignoring non-finite priceValue metadata', async () => {
    const fake = new FakePayments();
    fake.catalog = [
      {
        id: 'crystals_small',
        title: 'Crystals',
        price: 120,
        priceCurrencyCode: 'USD',
        priceValue: Number.NaN,
      },
      { id: 'crystals_large', price: 0, priceCurrencyCode: 'USD', priceValue: Number.POSITIVE_INFINITY },
    ];
    const adapter = await readyAdapter(fake);

    const products = await adapter.listProducts();
    expect(products).toEqual([
      { id: 'crystals_small', title: 'Crystals', description: '', price: '120', currencyCode: 'USD' },
      { id: 'crystals_large', title: 'crystals_large', description: '', price: '0', currencyCode: 'USD' },
    ]);
    expect(products.every((product) => !Object.hasOwn(product, 'priceValue'))).toBe(true);
  });

  it('throws typed catalog_failed for rejected, synchronously throwing and malformed responses without leaking SDK text', async () => {
    const fake = new FakePayments();
    const adapter = await readyAdapter(fake);

    fake.catalogHandler = () => Promise.reject(new Error('vendor-secret-token'));
    const rejected = await rejectionOf(adapter.listProducts());
    expect(rejected).toBeInstanceOf(PlaygamaCommerceError);
    expect(rejected).toMatchObject({
      name: 'PlaygamaCommerceError',
      code: 'catalog_failed',
      message: 'Playgama payments catalog could not be read',
    });
    expect((rejected as Error).message).not.toContain('vendor-secret-token');
    expect(adapter.status).toBe('ready');

    fake.catalogHandler = () => {
      throw new Error('sync-sdk-secret');
    };
    const syncThrown = await rejectionOf(adapter.listProducts());
    expect(syncThrown).toBeInstanceOf(PlaygamaCommerceError);
    expect(syncThrown).toMatchObject({ code: 'catalog_failed' });

    fake.catalogHandler = () => Promise.resolve(null as unknown as readonly PlaygamaCatalogProduct[]);
    const malformed = await rejectionOf(adapter.listProducts());
    expect(malformed).toBeInstanceOf(PlaygamaCommerceError);
    expect(malformed).toMatchObject({ code: 'catalog_failed' });

    // A catalog failure is operation-level: the adapter stays ready and can retry explicitly.
    fake.catalogHandler = null;
    fake.catalog = [{ id: 'crystals_small', price: '120 Gam', priceCurrencyCode: 'Gam' }];
    await expect(adapter.listProducts()).resolves.toEqual([
      {
        id: 'crystals_small',
        title: 'crystals_small',
        description: '',
        price: '120 Gam',
        currencyCode: 'Gam',
      },
    ]);
    expect(adapter.status).toBe('ready');
  });
});

describe('PlaygamaPaymentsAdapter purchase', () => {
  it('rejects unknown or invalid product ids before touching the SDK', async () => {
    const fake = new FakePayments();
    fake.purchaseHandler = () => {
      throw new Error('must not be called');
    };
    const adapter = await readyAdapter(fake);

    for (const productId of [
      'unknown_sku',
      '',
      '   ',
      'bad\nid',
      'x'.repeat(161),
      'constructor',
      '__proto__',
    ]) {
      await expect(adapter.purchase(productId)).resolves.toEqual({
        status: 'failed',
        errorCode: 'unknown_product',
      });
    }
    expect(fake.purchaseCalls).toHaveLength(0);
  });

  it('ignores invalid grantMap entries at runtime and keeps valid ones usable', async () => {
    const fake = new FakePayments();
    fake.purchaseHandler = (id) => Promise.resolve(paidPurchase(id, { externalId: 'ext-good' }));
    const invalidMap = {
      bad_amount_zero: { kind: 'consumable', currency: 'premium', amount: 0 },
      bad_amount_negative: { kind: 'consumable', currency: 'premium', amount: -5 },
      bad_amount_float: { kind: 'consumable', currency: 'premium', amount: 1.5 },
      bad_amount_string: { kind: 'consumable', currency: 'premium', amount: '100' },
      bad_currency: { kind: 'consumable', currency: 'soft', amount: 10 },
      bad_entitlement: { kind: 'entitlement', entitlementId: '   ' },
      'bad\nkey': { kind: 'entitlement', entitlementId: 'ok' },
      good: { kind: 'entitlement', entitlementId: 'skin:ok' },
    } as unknown as PlaygamaGrantMap;
    const adapter = await readyAdapter(fake, invalidMap);

    for (const productId of [
      'bad_amount_zero',
      'bad_amount_negative',
      'bad_amount_float',
      'bad_amount_string',
      'bad_currency',
      'bad_entitlement',
      'bad\nkey',
    ]) {
      await expect(adapter.purchase(productId)).resolves.toEqual({
        status: 'failed',
        errorCode: 'unknown_product',
      });
    }
    expect(fake.purchaseCalls).toHaveLength(0);

    await expect(adapter.purchase('good')).resolves.toEqual({
      status: 'purchased',
      grant: { kind: 'entitlement', productId: 'good', entitlementId: 'skin:ok', transactionId: 'ext-good' },
    });
    expect(fake.purchaseCalls).toEqual(['good']);
  });

  it('maps an entitlement purchase to a stable grant and does not expose receipt tokens', async () => {
    const fake = new FakePayments();
    fake.purchaseHandler = (id, options) => {
      expect(id).toBe('skin_aurora_pack');
      expect(options).toBeUndefined();
      return Promise.resolve(
        paidPurchase(id, {
          orderId: 'order-1',
          externalId: 'ext-skin-1',
          purchaseToken: 'receipt-secret-token',
        }),
      );
    };
    const adapter = await readyAdapter(fake);

    const outcome = await adapter.purchase('skin_aurora_pack');
    expect(outcome).toEqual({
      status: 'purchased',
      grant: {
        kind: 'entitlement',
        productId: 'skin_aurora_pack',
        entitlementId: 'skin:selin:aurora',
        transactionId: 'ext-skin-1',
      },
    });
    expect(JSON.stringify(outcome)).not.toContain('receipt-secret-token');
    expect(JSON.stringify(outcome)).not.toContain('order-1');
    expect(fake.purchaseCalls).toEqual(['skin_aurora_pack']);
  });

  it('maps a consumable purchase to a premium currency grant using the purchase externalId', async () => {
    const fake = new FakePayments();
    fake.purchaseHandler = (id) =>
      Promise.resolve(
        paidPurchase(id, {
          orderId: 'order-small',
          externalId: 'ext-small-1',
          purchaseToken: 'secret-receipt',
        }),
      );
    const adapter = await readyAdapter(fake);

    const outcome = await adapter.purchase('crystals_small');
    expect(outcome).toEqual({
      status: 'purchased',
      grant: {
        kind: 'consumable',
        productId: 'crystals_small',
        currency: 'premium',
        amount: 120,
        transactionId: 'ext-small-1',
      },
    });
    expect(JSON.stringify(outcome)).not.toContain('secret-receipt');
    expect(JSON.stringify(outcome)).not.toContain('purchaseToken');
  });

  it('resolves transaction ids from externalId, orderId, generic ids or a distinct purchase.id and rejects missing ids', async () => {
    const cases: {
      readonly label: string;
      readonly record: PlaygamaPurchase;
      readonly expected?: string;
    }[] = [
      {
        label: 'externalId preferred over orderId and generic ids',
        record: paidPurchase('crystals_small', {
          externalId: 'ext-1',
          orderId: 'order-1',
          transactionId: 'generic-1',
          purchaseId: 'purchase-1',
        }),
        expected: 'ext-1',
      },
      {
        label: 'orderId when externalId is absent',
        record: paidPurchase('crystals_small', { orderId: 'order-2' }),
        expected: 'order-2',
      },
      {
        label: 'generic transactionId',
        record: paidPurchase('crystals_small', { transactionId: 'generic-3' }),
        expected: 'generic-3',
      },
      {
        label: 'generic purchaseId',
        record: paidPurchase('crystals_small', { purchaseId: 'purchase-4' }),
        expected: 'purchase-4',
      },
      {
        label: 'numeric safe integer orderId',
        record: paidPurchase('crystals_small', { orderId: 12345 }),
        expected: '12345',
      },
      {
        label: 'invalid externalId falls through to orderId',
        record: paidPurchase('crystals_small', { externalId: 'bad\nid', orderId: 'order-5' }),
        expected: 'order-5',
      },
      {
        label: 'distinct purchase.id is treated as an opaque purchase id',
        record: { id: 'opaque-purchase-6', status: 'PAID' },
        expected: 'opaque-purchase-6',
      },
    ];

    for (const testCase of cases) {
      const fake = new FakePayments();
      fake.purchaseHandler = () => Promise.resolve(testCase.record);
      const adapter = await readyAdapter(fake);
      const outcome = await adapter.purchase('crystals_small');
      expect(outcome.status, testCase.label).toBe('purchased');
      expect(outcome.grant?.transactionId, testCase.label).toBe(testCase.expected);
    }

    const missingCases: readonly PlaygamaPurchase[] = [
      { id: 'crystals_small', status: 'PAID' },
      { id: 'crystals_small', status: 'PAID', externalId: '   ', orderId: '', transactionId: 'bad\nid' },
      { id: 'crystals_small', status: 'PAID', orderId: Number.NaN },
      { id: 'crystals_small', status: 'PAID', externalId: { value: 'not-an-id' }, orderId: true },
      { id: 'crystals_small', status: 'PAID', purchaseToken: 'receipt-token-never-used' },
    ];
    for (const record of missingCases) {
      const fake = new FakePayments();
      fake.purchaseHandler = () => Promise.resolve(record);
      const adapter = await readyAdapter(fake);
      const outcome = await adapter.purchase('crystals_small');
      expect(outcome).toEqual({ status: 'failed', errorCode: 'missing_transaction_id' });
      expect(outcome.grant).toBeUndefined();
      expect(JSON.stringify(outcome)).not.toContain('receipt-token');
    }
  });

  it('maps pending/cancelled/unavailable/failed resolution statuses without granting', async () => {
    const cases: readonly { readonly status: string; readonly expected: string; readonly code: string }[] = [
      { status: 'PENDING', expected: 'pending', code: 'sdk_pending' },
      { status: 'PROCESSING', expected: 'pending', code: 'sdk_pending' },
      { status: 'CANCELLED', expected: 'cancelled', code: 'sdk_cancelled' },
      { status: 'USER_CANCELED', expected: 'cancelled', code: 'sdk_cancelled' },
      { status: 'UNAVAILABLE', expected: 'unavailable', code: 'sdk_unavailable' },
      { status: 'BILLING_UNAVAILABLE', expected: 'unavailable', code: 'sdk_unavailable' },
      { status: 'NOT_SUPPORTED', expected: 'unavailable', code: 'sdk_unavailable' },
      { status: 'FAILED', expected: 'failed', code: 'purchase_failed' },
      { status: 'REFUNDED', expected: 'failed', code: 'purchase_failed' },
      { status: 'SOMETHING_NEW', expected: 'failed', code: 'purchase_failed' },
    ];
    for (const testCase of cases) {
      const fake = new FakePayments();
      fake.purchaseHandler = () =>
        Promise.resolve({ id: 'crystals_small', externalId: 'ext-status', status: testCase.status });
      const adapter = await readyAdapter(fake);
      const outcome = await adapter.purchase('crystals_small');
      expect(outcome).toEqual({ status: testCase.expected, errorCode: testCase.code });
      expect(outcome.grant).toBeUndefined();
    }
  });

  it('maps SDK rejections to typed non-granting outcomes and never copies raw error text', async () => {
    const cases: readonly { readonly error: unknown; readonly expected: string; readonly code: string }[] = [
      { error: { status: 'PENDING' }, expected: 'pending', code: 'sdk_pending' },
      { error: { code: 'PROCESSING' }, expected: 'pending', code: 'sdk_pending' },
      { error: new Error('Purchase canceled/closed'), expected: 'cancelled', code: 'sdk_cancelled' },
      { error: 'USER_CANCELED', expected: 'cancelled', code: 'sdk_cancelled' },
      { error: { code: 'BILLING_UNAVAILABLE' }, expected: 'unavailable', code: 'sdk_unavailable' },
      {
        error: new Error('Payments not supported on this device'),
        expected: 'unavailable',
        code: 'sdk_unavailable',
      },
      { error: new Error('network secret-token-123 failed'), expected: 'failed', code: 'purchase_failed' },
      {
        error: new Error('Error depending on network transport'),
        expected: 'failed',
        code: 'purchase_failed',
      },
      {
        error: new Error('Purchase is still pending confirmation'),
        expected: 'pending',
        code: 'sdk_pending',
      },
      { error: { code: 'PURCHASE_FAILED' }, expected: 'failed', code: 'purchase_failed' },
      { error: undefined, expected: 'failed', code: 'purchase_failed' },
      { error: null, expected: 'failed', code: 'purchase_failed' },
    ];
    for (const testCase of cases) {
      const fake = new FakePayments();
      fake.purchaseHandler = () => Promise.reject(testCase.error as Error);
      const adapter = await readyAdapter(fake);
      const outcome = await adapter.purchase('skin_aurora_pack');
      expect(outcome).toEqual({ status: testCase.expected, errorCode: testCase.code });
      expect(outcome.grant).toBeUndefined();
      expect(JSON.stringify(outcome)).not.toContain('secret-token');
      expect(JSON.stringify(outcome)).not.toContain('network');
    }
  });

  it('treats non-object resolved purchases as invalid and never throws synchronously', async () => {
    const fake = new FakePayments();
    const adapter = await readyAdapter(fake);

    for (const value of [null, undefined, 'purchase', 42, []]) {
      fake.purchaseHandler = () => Promise.resolve(value as unknown as PlaygamaPurchase);
      await expect(adapter.purchase('skin_aurora_pack')).resolves.toEqual({
        status: 'failed',
        errorCode: 'invalid_purchase',
      });
    }

    fake.purchaseHandler = () => {
      throw new Error('sync secret-token-456');
    };
    await expect(adapter.purchase('skin_aurora_pack')).resolves.toEqual({
      status: 'failed',
      errorCode: 'purchase_failed',
    });
    expect(fake.purchaseCalls).toHaveLength(6);
  });

  it('does not retry a failed purchase automatically and releases the busy lock after failure', async () => {
    const fake = new FakePayments();
    let attempts = 0;
    fake.purchaseHandler = (id) => {
      attempts += 1;
      if (attempts === 1) return Promise.reject(new Error('temporary network failure'));
      return Promise.resolve(paidPurchase(id, { externalId: 'ext-retry-ok' }));
    };
    const adapter = await readyAdapter(fake);

    await expect(adapter.purchase('crystals_small')).resolves.toEqual({
      status: 'failed',
      errorCode: 'purchase_failed',
    });
    expect(fake.purchaseCalls).toEqual(['crystals_small']);
    expect(attempts).toBe(1);

    await expect(adapter.purchase('crystals_small')).resolves.toEqual({
      status: 'purchased',
      grant: {
        kind: 'consumable',
        productId: 'crystals_small',
        currency: 'premium',
        amount: 120,
        transactionId: 'ext-retry-ok',
      },
    });
    expect(fake.purchaseCalls).toEqual(['crystals_small', 'crystals_small']);
  });

  it('serialises payment operations: concurrent purchase is busy and restore/consume do not touch the SDK', async () => {
    const fake = new FakePayments();
    const pending = deferred<PlaygamaPurchase>();
    fake.purchaseHandler = () => pending.promise;
    const adapter = await readyAdapter(fake);

    const first = adapter.purchase('skin_aurora_pack');
    await expect(adapter.purchase('crystals_small')).resolves.toEqual({
      status: 'failed',
      errorCode: 'busy',
    });
    await expect(adapter.purchase('skin_aurora_pack')).resolves.toEqual({
      status: 'failed',
      errorCode: 'busy',
    });
    await expect(adapter.restore()).resolves.toEqual([]);
    await expect(adapter.consume(SMALL_GRANT)).resolves.toBe('failed');
    expect(fake.purchaseCalls).toHaveLength(1);
    expect(fake.getPurchasesCalls).toBe(0);
    expect(fake.consumeCalls).toHaveLength(0);

    pending.resolve(paidPurchase('skin_aurora_pack', { externalId: 'ext-first' }));
    await expect(first).resolves.toMatchObject({ status: 'purchased' });

    fake.purchaseHandler = (id) => Promise.resolve(paidPurchase(id, { orderId: 'order-second' }));
    await expect(adapter.purchase('crystals_small')).resolves.toEqual({
      status: 'purchased',
      grant: {
        kind: 'consumable',
        productId: 'crystals_small',
        currency: 'premium',
        amount: 120,
        transactionId: 'order-second',
      },
    });
  });

  it('never logs receipt tokens or SDK error messages to the console', async () => {
    const spies = [
      vi.spyOn(console, 'log').mockImplementation(() => {}),
      vi.spyOn(console, 'warn').mockImplementation(() => {}),
      vi.spyOn(console, 'error').mockImplementation(() => {}),
    ];
    try {
      const fake = new FakePayments();
      const adapter = await readyAdapter(fake);
      fake.purchaseHandler = () =>
        Promise.resolve(
          paidPurchase('crystals_small', { externalId: 'ext-1', purchaseToken: 'receipt-secret-789' }),
        );
      await adapter.purchase('crystals_small');
      fake.purchaseHandler = () => Promise.reject(new Error('vendor-secret-789'));
      await adapter.purchase('crystals_small');
      fake.catalogHandler = () => Promise.reject(new Error('catalog-secret-789'));
      await expect(adapter.listProducts()).rejects.toBeInstanceOf(PlaygamaCommerceError);
      fake.purchasesHandler = () => Promise.reject(new Error('restore-secret-789'));
      await expect(adapter.restore()).rejects.toBeInstanceOf(PlaygamaCommerceError);
      for (const spy of spies) expect(spy).not.toHaveBeenCalled();
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
  });
});

describe('PlaygamaPaymentsAdapter restore', () => {
  it('returns only known valid grants with stable transaction ids, deduplicates and never consumes', async () => {
    const fake = new FakePayments();
    fake.purchases = [
      { id: 'skin_aurora_pack', status: 'PAID', externalId: 'ext-skin', orderId: 'order-skin' },
      { id: 'crystals_small', status: 'PAID', orderId: 'order-small', purchaseToken: 'receipt-secret' },
      { id: 'crystals_small', externalId: 'ext-small-2' },
      { id: 'crystals_small', externalId: 'ext-small-2' },
      { id: 'crystals_large' },
      { id: 'unknown_sku', externalId: 'ext-unknown' },
      { id: 'skin_aurora_pack', status: 'PENDING', externalId: 'ext-pending' },
      { id: 'skin_aurora_pack', status: 'REFUNDED', externalId: 'ext-refunded' },
      { id: 'crystals_large', purchaseToken: 'token-only-never-used' },
      { id: 'crystals_large', externalId: 'bad\nid' },
      { id: 42, externalId: 'ext-numeric-id' },
      { id: 'crystals_large', externalId: 777 },
      null,
      'oops',
    ] as unknown as readonly PlaygamaPurchase[];
    const adapter = await readyAdapter(fake);

    const expected: readonly PurchaseGrant[] = [
      {
        kind: 'entitlement',
        productId: 'skin_aurora_pack',
        entitlementId: 'skin:selin:aurora',
        transactionId: 'ext-skin',
      },
      {
        kind: 'consumable',
        productId: 'crystals_small',
        currency: 'premium',
        amount: 120,
        transactionId: 'order-small',
      },
      {
        kind: 'consumable',
        productId: 'crystals_small',
        currency: 'premium',
        amount: 120,
        transactionId: 'ext-small-2',
      },
      {
        kind: 'consumable',
        productId: 'crystals_large',
        currency: 'premium',
        amount: 650,
        transactionId: '777',
      },
    ];
    const first = await adapter.restore();
    expect(first).toEqual(expected);
    expect(JSON.stringify(first)).not.toContain('receipt-secret');
    expect(JSON.stringify(first)).not.toContain('token-only-never-used');
    expect(fake.getPurchasesCalls).toBe(1);
    expect(fake.consumeCalls).toHaveLength(0);
    expect(adapter.status).toBe('ready');

    // Idempotent across calls: same SDK purchases, same transaction ids.
    await expect(adapter.restore()).resolves.toEqual(expected);
    expect(fake.getPurchasesCalls).toBe(2);
    expect(fake.consumeCalls).toHaveLength(0);
  });

  it('returns an empty list for unsupported/not-ready adapters and busy operations without calling the SDK', async () => {
    const unsupported = new FakePayments();
    unsupported.isSupported = false;
    const unsupportedAdapter = await readyAdapter(unsupported);
    await expect(unsupportedAdapter.restore()).resolves.toEqual([]);
    expect(unsupported.getPurchasesCalls).toBe(0);

    const fake = new FakePayments();
    const adapter = await readyAdapter(fake);
    const pendingPurchase = deferred<PlaygamaPurchase>();
    fake.purchaseHandler = () => pendingPurchase.promise;
    const pending = adapter.purchase('skin_aurora_pack');
    await expect(adapter.restore()).resolves.toEqual([]);
    expect(fake.getPurchasesCalls).toBe(0);
    pendingPurchase.resolve(paidPurchase('skin_aurora_pack', { externalId: 'ext-late' }));
    await expect(pending).resolves.toMatchObject({ status: 'purchased' });
    expect(fake.purchaseCalls).toHaveLength(1);
  });

  it('throws typed restore_failed for rejected, synchronously throwing and malformed responses, then releases the lock', async () => {
    const fake = new FakePayments();
    const adapter = await readyAdapter(fake);

    fake.purchasesHandler = () => Promise.reject(new Error('restore-secret-token'));
    const rejected = await rejectionOf(adapter.restore());
    expect(rejected).toBeInstanceOf(PlaygamaCommerceError);
    expect(rejected).toMatchObject({
      name: 'PlaygamaCommerceError',
      code: 'restore_failed',
      message: 'Playgama purchases could not be restored',
    });
    expect((rejected as Error).message).not.toContain('restore-secret-token');
    expect(adapter.status).toBe('ready');

    fake.purchasesHandler = () => {
      throw new Error('sync restore secret');
    };
    const syncThrown = await rejectionOf(adapter.restore());
    expect(syncThrown).toBeInstanceOf(PlaygamaCommerceError);
    expect(syncThrown).toMatchObject({ code: 'restore_failed' });

    fake.purchasesHandler = () => Promise.resolve(null as unknown as readonly PlaygamaPurchase[]);
    const malformed = await rejectionOf(adapter.restore());
    expect(malformed).toBeInstanceOf(PlaygamaCommerceError);
    expect(malformed).toMatchObject({ code: 'restore_failed' });

    fake.purchasesHandler = null;
    fake.purchases = [{ id: 'crystals_small', externalId: 'ext-after-failure' }];
    await expect(adapter.restore()).resolves.toEqual([
      {
        kind: 'consumable',
        productId: 'crystals_small',
        currency: 'premium',
        amount: 120,
        transactionId: 'ext-after-failure',
      },
    ]);
  });

  it('integrates with the pure entitlements ledger: same grant twice applies once, distinct purchases accumulate', async () => {
    const fake = new FakePayments();
    fake.purchases = [
      { id: 'skin_aurora_pack', externalId: 'ext-skin-ledger', status: 'PAID' },
      { id: 'crystals_small', externalId: 'ext-small-ledger', status: 'PAID' },
      { id: 'crystals_small', orderId: 'order-small-2', status: 'PAID' },
      { id: 'crystals_large', externalId: 'ext-large-ledger', status: 'PAID' },
    ];
    const adapter = await readyAdapter(fake);
    const grants = await adapter.restore();
    expect(grants).toHaveLength(4);

    let state = emptyMonetizationState();
    for (const grant of grants) {
      const result = applyGrantToLedger(state, grant);
      expect(result.applied).toBe(true);
      state = result.state;
    }
    expect(state.ownedEntitlements).toEqual(['skin:selin:aurora']);
    expect(state.accounts.premium).toEqual({ balance: 120 + 120 + 650, debt: 0 });
    expect(state.transactions).toHaveLength(4);

    const snapshot = JSON.stringify(state);
    // Replaying the same restored grants (same transactionIds) changes nothing.
    for (const grant of grants) {
      const result = applyGrantToLedger(state, grant);
      expect(result.applied).toBe(false);
      expect(result.reason).toBe('duplicate_transaction');
      state = result.state;
    }
    expect(JSON.stringify(state)).toBe(snapshot);

    // Distinct purchases of the same consumable SKU were both granted.
    const nextSpend = spendCurrency(state, 'premium', 120);
    expect(nextSpend.applied).toBe(true);
    expect(nextSpend.state.accounts.premium.balance).toBe(770);
  });
});

describe('PlaygamaPaymentsAdapter consume', () => {
  it('returns not_applicable for entitlements without calling the SDK', async () => {
    const fake = new FakePayments();
    const adapter = await readyAdapter(fake);
    const entitlement: PurchaseGrant = {
      kind: 'entitlement',
      productId: 'skin_aurora_pack',
      entitlementId: 'skin:selin:aurora',
      transactionId: 'ext-skin',
    };

    await expect(adapter.consume(entitlement)).resolves.toBe('not_applicable');
    await expect(
      adapter.consume({ kind: 'entitlement', productId: '', entitlementId: '', transactionId: '' }),
    ).resolves.toBe('not_applicable');
    expect(fake.consumeCalls).toHaveLength(0);
  });

  it('consumes with the SDK purchase id (not the transactionId) and removes the mapping after success', async () => {
    const fake = new FakePayments();
    fake.purchaseHandler = (id) =>
      Promise.resolve(paidPurchase(id, { externalId: 'ext-consumable', orderId: 'order-consumable' }));
    let consumedId: string | null = null;
    fake.consumeHandler = (id) => {
      consumedId = id;
      return Promise.resolve({ id });
    };
    const adapter = await readyAdapter(fake);

    const outcome = await adapter.purchase('crystals_small');
    expect(outcome.status).toBe('purchased');
    if (outcome.grant === undefined) throw new Error('Expected a grant');
    await expect(adapter.consume(outcome.grant)).resolves.toBe('consumed');
    expect(fake.consumeCalls).toEqual(['crystals_small']);
    expect(consumedId).toBe('crystals_small');
    expect(consumedId).not.toBe('ext-consumable');
    expect(consumedId).not.toBe('order-consumable');
  });

  it('uses the Purchase.id remembered from purchase when it differs from the catalog product id', async () => {
    const fake = new FakePayments();
    fake.purchaseHandler = () =>
      Promise.resolve({ id: 'opaque-purchase-handle', status: 'PAID', externalId: 'ext-handle' });
    fake.consumeHandler = (id) => Promise.resolve({ id });
    const adapter = await readyAdapter(fake);

    const outcome = await adapter.purchase('crystals_small');
    if (outcome.grant === undefined) throw new Error('Expected a grant');
    await expect(adapter.consume(outcome.grant)).resolves.toBe('consumed');
    expect(fake.consumeCalls).toEqual(['opaque-purchase-handle']);
  });

  it('consumes a restored grant by its known catalog purchase id and maps failure/success safely', async () => {
    const fake = new FakePayments();
    fake.purchases = [{ id: 'crystals_small', externalId: 'ext-restored', status: 'PAID' }];
    const adapter = await readyAdapter(fake);
    const grants = await adapter.restore();
    const grant = grants[0];
    if (grant === undefined) throw new Error('Expected a restored grant');

    fake.consumeHandler = () => Promise.reject(new Error('network down'));
    await expect(adapter.consume(grant)).resolves.toBe('failed');
    expect(fake.consumeCalls).toEqual(['crystals_small']);

    fake.consumeHandler = () => {
      throw new Error('sync consume failure');
    };
    await expect(adapter.consume(grant)).resolves.toBe('failed');
    expect(fake.consumeCalls).toEqual(['crystals_small', 'crystals_small']);

    fake.consumeHandler = null;
    await expect(adapter.consume(grant)).resolves.toBe('consumed');
    expect(fake.consumeCalls).toEqual(['crystals_small', 'crystals_small', 'crystals_small']);
  });

  it('rejects forged, unknown, empty or mismatched grants before calling the SDK', async () => {
    const fake = new FakePayments();
    fake.consumeHandler = () => {
      throw new Error('must not be called');
    };
    const adapter = await readyAdapter(fake);
    const forged: readonly unknown[] = [
      { kind: 'consumable', productId: 'unknown_sku', currency: 'premium', amount: 120, transactionId: 'tx' },
      {
        kind: 'consumable',
        productId: 'skin_aurora_pack',
        currency: 'premium',
        amount: 120,
        transactionId: 'tx',
      },
      { kind: 'consumable', productId: 'crystals_small', currency: 'soft', amount: 120, transactionId: 'tx' },
      {
        kind: 'consumable',
        productId: 'crystals_small',
        currency: 'premium',
        amount: 121,
        transactionId: 'tx',
      },
      {
        kind: 'consumable',
        productId: 'crystals_small',
        currency: 'premium',
        amount: -1,
        transactionId: 'tx',
      },
      {
        kind: 'consumable',
        productId: 'crystals_small',
        currency: 'premium',
        amount: 120,
        transactionId: '',
      },
      {
        kind: 'consumable',
        productId: 'crystals_small',
        currency: 'premium',
        amount: 120,
        transactionId: '   ',
      },
      {
        kind: 'consumable',
        productId: 'crystals_small',
        currency: 'premium',
        amount: 120,
        transactionId: 'bad\nid',
      },
      {
        kind: 'consumable',
        productId: 'crystals_small',
        currency: 'premium',
        amount: 120,
        transactionId: 'x'.repeat(161),
      },
      { kind: 'consumable', productId: '', currency: 'premium', amount: 120, transactionId: 'tx' },
      { kind: 'other', productId: 'crystals_small', currency: 'premium', amount: 120, transactionId: 'tx' },
      null,
      undefined,
      'grant',
    ];
    for (const grant of forged) {
      await expect(adapter.consume(grant as PurchaseGrant)).resolves.toBe('failed');
    }
    expect(fake.consumeCalls).toHaveLength(0);
  });

  it('never calls the SDK when the adapter is not ready, unsupported or disposed', async () => {
    const fake = new FakePayments();
    const idle = createAdapter(fake);
    await expect(idle.consume(SMALL_GRANT)).resolves.toBe('failed');
    expect(fake.consumeCalls).toHaveLength(0);

    fake.isSupported = false;
    const unsupported = await readyAdapter(fake);
    await expect(unsupported.consume(SMALL_GRANT)).resolves.toBe('failed');
    expect(fake.consumeCalls).toHaveLength(0);

    fake.isSupported = true;
    const ready = await readyAdapter(fake);
    ready.dispose();
    await expect(ready.consume(SMALL_GRANT)).resolves.toBe('failed');
    expect(fake.consumeCalls).toHaveLength(0);
  });

  it('returns failed without touching the SDK for a valid-looking grant while another payment operation is in flight', async () => {
    const fake = new FakePayments();
    const restoreDeferred = deferred<readonly PlaygamaPurchase[]>();
    fake.purchasesHandler = () => restoreDeferred.promise;
    const adapter = await readyAdapter(fake);

    const restoring = adapter.restore();
    await expect(adapter.consume(SMALL_GRANT)).resolves.toBe('failed');
    expect(fake.consumeCalls).toHaveLength(0);

    restoreDeferred.resolve([{ id: 'crystals_small', externalId: 'ext-busy-restore' }]);
    await expect(restoring).resolves.toEqual([
      {
        kind: 'consumable',
        productId: 'crystals_small',
        currency: 'premium',
        amount: 120,
        transactionId: 'ext-busy-restore',
      },
    ]);
  });
});
