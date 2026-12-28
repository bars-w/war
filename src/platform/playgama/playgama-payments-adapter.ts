/**
 * Playgama Bridge 2.5.3 payments adapter (`PurchasesPort`).
 *
 * Only this directory (plus the Playgama-only app composition) may import
 * `@playgama/bridge`. `app/commerce-playgama.ts` supplies the real business
 * `grantMap` (catalog ids from Playgama Cabinet) and calls `initialize()` after
 * `bridge.initialize()` has resolved; web/VK never import this adapter.
 *
 * Verified SDK 2.5.3 surface (`bridge.payments`, `PaymentsModule`):
 * - `isSupported: boolean`
 * - `getCatalog(): Promise<CatalogProduct[]>` where `CatalogProduct = { id,
 *   price?, priceValue?, priceCurrencyCode?, [key: string]: unknown }`
 * - `purchase(id: string, options?: unknown): Promise<Purchase>`
 * - `getPurchases(): Promise<Purchase[]>`
 * - `consumePurchase(id: string): Promise<Purchase>`
 * - `Purchase = { id: string, [key: string]: unknown }`.
 *
 * Runtime finding for the Playgama platform bridge (module `6483`):
 * - `paymentsPurchase(id)` builds `{ id, ...inGamePaymentsApi.purchase(...) }`
 *   where `id` is the requested catalog product id. On a non-`PAID` result the
 *   SDK rejects with `result.error`. The platform SDK's result carries the
 *   order/transaction fields (`orderId`, `externalId`, `status: 'PAID'`);
 *   Bridge itself generates `externalId` (`<productId>_<timestamp>_<random>`)
 *   when the caller did not pass one, sends it to `inGamePaymentsApi.purchase`
 *   and receives it back. `getPurchases()` maps `bridgeId` back to `id` and
 *   returns the remaining purchase fields. Therefore `Purchase.id` is the
 *   product SKU in Bridge 2.5.3, NOT a unique purchase id, and it is never used
 *   as `transactionId`. The stable transaction id resolves in this order:
 *   `externalId`, `orderId`, generic `transactionId`, generic `purchaseId`.
 *   Only if none is present and `purchase.id` differs from the requested SKU
 *   (i.e. it is not the product id returned by Bridge) is `purchase.id` used as
 *   an opaque purchase id; a purchase whose only id equals the SKU is rejected
 *   with `failed`/`missing_transaction_id` rather than inventing a transaction
 *   id. Receipt tokens (`purchaseToken` etc.) are never read into ports.
 * - `consumePurchase(id)` expects the SDK purchase's `Purchase.id` from
 *   `getPurchases()`/`purchase()` (Playgama runtime matches `_paymentsPurchases
 *   .find(t => t.id === e)` and then uses its `orderId` + `externalId`
 *   internally). Passing `externalId`/`orderId` directly fails. The adapter
 *   remembers `transactionId -> purchase.id` from successful `purchase()` and
 *   `restore()` calls and falls back to the catalog SKU (`productId`), which is
 *   what `Purchase.id` is in the Playgama runtime. Consuming never passes a
 *   token to callers or logs.
 *
 * Error policy:
 * - `purchase()` never rejects: known purchase outcomes are returned as plain
 *   `PurchaseOutcome` values. Unknown SDK errors become `failed` with
 *   `purchase_failed`; no raw SDK message/token is copied into `errorCode`.
 *   Structured pending/cancelled/unavailable signals are mapped only when the
 *   SDK rejection (or a resolved purchase's `status`) explicitly carries such
 *   a token; the real Playgama runtime resolves only `status === 'PAID'` and
 *   rejects other results with an opaque error, so generic rejections are
 *   `failed`.
 * - `listProducts()` has no error channel in the port: unsupported/not-ready
 *   adapters return `[]`; a ready adapter throws the typed fixed-message
 *   `PlaygamaCommerceError` with code `catalog_failed` when the SDK call fails
 *   (the adapter stays `ready`; the error is operation-level).
 * - `restore()` returns `[]` for unsupported/not-ready/busy adapters and only
 *   known, paid, transaction-addressed SKUs. A failed SDK `getPurchases()`
 *   throws typed `PlaygamaCommerceError('restore_failed')`. Grants are never
 *   consumed by `restore()`; repeated calls are idempotent and the pure ledger
 *   (`applyPurchase`) deduplicates by `transactionId`.
 * - One payment operation (`purchase`/`restore`/`consume`) runs at a time.
 *   Concurrent `purchase()` is `failed`/`busy` without calling the SDK, because
 *   the SDK reuses one in-flight purchase promise for concurrent calls and the
 *   second product could otherwise receive the first product's grant.
 * - `dispose()` prevents new operations; in-flight SDK calls still settle with
 *   their real result so a paid purchase is never silently dropped.
 *
 * Catalog mapping:
 * - `title` comes from optional SDK `title` or `name`, else the product id;
 *   `description` from optional SDK `description`, else `''`.
 * - `price` is the SDK's `price` string (trimmed) or finite numeric `price`
 *   stringified; no price/currency formatting is invented. `priceCurrencyCode`
 *   is copied as `currencyCode`. `priceValue` is copied when finite. Catalog
 *   entries without a valid id, SDK price, currency code, a valid `grantMap`
 *   entry, or with duplicate ids are omitted rather than fabricated.
 */

import officialBridge from '@playgama/bridge';
import type {
  ConsumeStatus,
  PurchaseCapabilities,
  PurchaseGrant,
  PurchaseOutcome,
  PurchasesPort,
  ServiceStatus,
  StoreProduct,
} from '../contracts/commerce';
import { PlaygamaCommerceError } from './commerce-errors';

/**
 * Runtime `CatalogProduct` from `@playgama/bridge` 2.5.3 plus optional display
 * fields some bridge platforms attach (`title`, `name`, `description`).
 */
export interface PlaygamaCatalogProduct {
  readonly id: string;
  readonly price?: string | number;
  readonly priceValue?: number;
  readonly priceCurrencyCode?: string;
  readonly title?: unknown;
  readonly description?: unknown;
  readonly name?: unknown;
  readonly [key: string]: unknown;
}

/** Runtime `Purchase` from `@playgama/bridge` 2.5.3 (`id` is the product id). */
export interface PlaygamaPurchase {
  readonly id: string;
  readonly [key: string]: unknown;
}

/** Narrow structural Bridge Payments surface used by this adapter. */
export interface PlaygamaPaymentsApi {
  readonly isSupported: boolean;
  getCatalog(): Promise<readonly PlaygamaCatalogProduct[]>;
  purchase(id: string, options?: unknown): Promise<PlaygamaPurchase>;
  getPurchases(): Promise<readonly PlaygamaPurchase[]>;
  consumePurchase(id: string): Promise<PlaygamaPurchase>;
}

/** Minimal injectable bridge; the official 2.5.3 bridge satisfies it. */
export interface PlaygamaPaymentsBridge {
  readonly payments: PlaygamaPaymentsApi;
}

/** Business meaning of one platform SKU. The adapter never guesses rewards. */
export type PlaygamaProductGrantSpec =
  | { readonly kind: 'entitlement'; readonly entitlementId: string }
  | { readonly kind: 'consumable'; readonly currency: 'premium'; readonly amount: number };

/** Map from real Playgama catalog product id (SKU) to its granted value. */
export type PlaygamaGrantMap = Readonly<Record<string, PlaygamaProductGrantSpec>>;

export interface PlaygamaPaymentsAdapterOptions {
  /** Injected bridge, defaults to the official `@playgama/bridge` proxy. */
  readonly bridge?: PlaygamaPaymentsBridge;
  /** Real SKUs from Playgama Cabinet/config mapped to entitlement or premium currency. */
  readonly grantMap: PlaygamaGrantMap;
}

export type PlaygamaPurchaseErrorCode =
  | 'unknown_product'
  | 'not_initialized'
  | 'adapter_failed'
  | 'unsupported'
  | 'disposed'
  | 'busy'
  | 'purchase_failed'
  | 'sdk_pending'
  | 'sdk_cancelled'
  | 'sdk_unavailable'
  | 'missing_transaction_id'
  | 'invalid_purchase';

type NormalizedGrantSpec =
  | { readonly kind: 'entitlement'; readonly entitlementId: string }
  | { readonly kind: 'consumable'; readonly currency: 'premium'; readonly amount: number };

type FailureClass = 'pending' | 'cancelled' | 'unavailable' | 'failed';
type PurchaseStatusClass = 'success' | FailureClass | null;

const MAX_IDENTIFIER_LENGTH = 160;
const SUCCESS_STATUSES: ReadonlySet<string> = new Set([
  'PAID',
  'COMPLETED',
  'PURCHASED',
  'SUCCESS',
  'SUCCEEDED',
  'APPROVED',
]);
const TRANSACTION_ID_FIELDS = ['externalId', 'orderId', 'transactionId', 'purchaseId'] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isIdentifier(value: unknown): value is string {
  if (typeof value !== 'string' || value.trim().length === 0 || value.length > MAX_IDENTIFIER_LENGTH) {
    return false;
  }
  for (let index = 0; index < value.length; index++) {
    const code = value.charCodeAt(index);
    if (code < 0x20 || code === 0x7f) return false;
  }
  return true;
}

function identifierFromValue(value: unknown): string | null {
  if (typeof value === 'string') return isIdentifier(value) ? value : null;
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) return String(value);
  return null;
}

/**
 * Resolves a stable, opaque transaction id. `Purchase.id` is the product SKU
 * in Bridge 2.5.3 and is deliberately not used when it equals `productId`.
 */
function resolveTransactionId(purchase: Record<string, unknown>, productId: string): string | null {
  for (const field of TRANSACTION_ID_FIELDS) {
    const id = identifierFromValue(purchase[field]);
    if (id !== null) return id;
  }
  const purchaseId = purchase.id;
  if (typeof purchaseId === 'string' && purchaseId !== productId && isIdentifier(purchaseId)) {
    return purchaseId;
  }
  return null;
}

function normalizeToken(value: string): string {
  return value
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

/**
 * Matches whole status words/phrases, never arbitrary substrings of a message
 * (for example "depending" must not be classified as "pending").
 */
function classifyFailureToken(normalized: string): FailureClass {
  if (/(?:^|_)(?:PENDING|PROCESSING|IN_PROGRESS|DEFERRED)(?:_|$)/.test(normalized)) return 'pending';
  if (/(?:^|_)CANCEL[A-Z]*(?:_|$)/.test(normalized)) return 'cancelled';
  if (/(?:^|_)(?:UNSUPPORTED|UNAVAILABLE|NOT_SUPPORTED|NOT_AVAILABLE)(?:_|$)/.test(normalized)) {
    return 'unavailable';
  }
  return 'failed';
}

function classifyPurchaseStatus(value: unknown): PurchaseStatusClass {
  if (typeof value !== 'string' || value.trim() === '') return null;
  const token = normalizeToken(value);
  if (SUCCESS_STATUSES.has(token)) return 'success';
  return classifyFailureToken(token);
}

function classifyRejection(error: unknown): FailureClass {
  if (typeof error === 'string') return classifyFailureToken(normalizeToken(error));
  if (!isRecord(error)) return 'failed';
  for (const field of ['status', 'code', 'errorCode', 'reason', 'type'] as const) {
    const value = error[field];
    if (typeof value !== 'string' || value.trim() === '') continue;
    const result = classifyFailureToken(normalizeToken(value));
    if (result !== 'failed') return result;
  }
  const message = error.message;
  if (typeof message === 'string' && message.trim() !== '') {
    return classifyFailureToken(normalizeToken(message));
  }
  return 'failed';
}

function failureOutcome(kind: FailureClass): PurchaseOutcome {
  switch (kind) {
    case 'pending':
      return { status: 'pending', errorCode: 'sdk_pending' };
    case 'cancelled':
      return { status: 'cancelled', errorCode: 'sdk_cancelled' };
    case 'unavailable':
      return { status: 'unavailable', errorCode: 'sdk_unavailable' };
    case 'failed':
      return { status: 'failed', errorCode: 'purchase_failed' };
  }
}

function buildGrantSpecs(map: PlaygamaGrantMap): ReadonlyMap<string, NormalizedGrantSpec> {
  const result = new Map<string, NormalizedGrantSpec>();
  const rawMap: unknown = map;
  if (!isRecord(rawMap)) return result;
  for (const productId of Object.keys(rawMap)) {
    if (!isIdentifier(productId)) continue;
    const raw = rawMap[productId];
    if (!isRecord(raw)) continue;
    if (raw.kind === 'entitlement') {
      if (isIdentifier(raw.entitlementId)) {
        result.set(productId, Object.freeze({ kind: 'entitlement', entitlementId: raw.entitlementId }));
      }
      continue;
    }
    if (raw.kind === 'consumable') {
      const amount = raw.amount;
      if (
        raw.currency === 'premium' &&
        typeof amount === 'number' &&
        Number.isSafeInteger(amount) &&
        amount > 0
      ) {
        result.set(productId, Object.freeze({ kind: 'consumable', currency: 'premium', amount }));
      }
    }
  }
  return result;
}

function buildGrant(productId: string, spec: NormalizedGrantSpec, transactionId: string): PurchaseGrant {
  if (spec.kind === 'entitlement') {
    return { kind: 'entitlement', productId, entitlementId: spec.entitlementId, transactionId };
  }
  return { kind: 'consumable', productId, currency: spec.currency, amount: spec.amount, transactionId };
}

function displayText(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function sdkPrice(value: unknown): string | null {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) return String(value);
  return null;
}

export class PlaygamaPaymentsAdapter implements PurchasesPort {
  private readonly bridge: PlaygamaPaymentsBridge;
  private readonly grants: ReadonlyMap<string, NormalizedGrantSpec>;
  private phase: 'idle' | 'ready' | 'unavailable' | 'failed' = 'idle';
  private disposed = false;
  private payments: PlaygamaPaymentsApi | null = null;
  private operationInFlight = false;
  private readonly purchaseIdsByTransaction = new Map<string, string>();

  constructor(options: PlaygamaPaymentsAdapterOptions) {
    this.bridge = options.bridge ?? officialBridge;
    this.grants = buildGrantSpecs(options.grantMap);
  }

  get status(): ServiceStatus {
    if (this.disposed) return 'unavailable';
    if (this.phase === 'ready' && this.payments !== null) return 'ready';
    if (this.phase === 'failed') return 'failed';
    return 'unavailable';
  }

  /**
   * Reads `bridge.payments.isSupported`. Never rejects; an unsupported or
   * absent payments module yields `'unavailable'`, an unexpected SDK failure
   * yields `'failed'`.
   */
  initialize(): Promise<void> {
    if (this.disposed || this.phase === 'ready') return Promise.resolve();
    try {
      const payments = this.bridge.payments;
      if (!payments || payments.isSupported !== true) {
        this.payments = null;
        this.phase = 'unavailable';
        return Promise.resolve();
      }
      if (
        typeof payments.getCatalog !== 'function' ||
        typeof payments.purchase !== 'function' ||
        typeof payments.getPurchases !== 'function' ||
        typeof payments.consumePurchase !== 'function'
      ) {
        this.payments = null;
        this.phase = 'failed';
        return Promise.resolve();
      }
      this.payments = payments;
      this.phase = 'ready';
    } catch {
      this.payments = null;
      this.phase = 'failed';
    }
    return Promise.resolve();
  }

  capabilities(): PurchaseCapabilities {
    const ready = this.status === 'ready';
    return { catalog: ready, purchase: ready, restore: ready, consume: ready };
  }

  async listProducts(): Promise<readonly StoreProduct[]> {
    if (this.readinessError() !== null) return [];
    const payments = this.payments;
    if (payments === null) return [];
    let raw: unknown;
    try {
      raw = await payments.getCatalog();
    } catch {
      throw new PlaygamaCommerceError('catalog_failed');
    }
    if (!Array.isArray(raw)) throw new PlaygamaCommerceError('catalog_failed');
    if (this.disposed) return [];
    return this.mapCatalog(raw);
  }

  async purchase(productId: string): Promise<PurchaseOutcome> {
    const spec = isIdentifier(productId) ? this.grants.get(productId) : undefined;
    if (spec === undefined) return { status: 'failed', errorCode: 'unknown_product' };
    const blocked = this.readinessError();
    if (blocked !== null) return { status: 'unavailable', errorCode: blocked };
    const payments = this.payments;
    if (payments === null) return { status: 'unavailable', errorCode: 'unsupported' };
    if (this.operationInFlight) return { status: 'failed', errorCode: 'busy' };

    this.operationInFlight = true;
    try {
      let raw: unknown;
      try {
        raw = await payments.purchase(productId);
      } catch (error) {
        return failureOutcome(classifyRejection(error));
      }
      if (!isRecord(raw)) return { status: 'failed', errorCode: 'invalid_purchase' };
      const status = classifyPurchaseStatus(raw.status);
      if (status !== null && status !== 'success') return failureOutcome(status);
      const transactionId = resolveTransactionId(raw, productId);
      if (transactionId === null) return { status: 'failed', errorCode: 'missing_transaction_id' };
      const purchaseId = raw.id;
      if (spec.kind === 'consumable' && typeof purchaseId === 'string' && isIdentifier(purchaseId)) {
        this.purchaseIdsByTransaction.set(transactionId, purchaseId);
      }
      return { status: 'purchased', grant: buildGrant(productId, spec, transactionId) };
    } finally {
      this.operationInFlight = false;
    }
  }

  async restore(): Promise<readonly PurchaseGrant[]> {
    if (this.readinessError() !== null) return [];
    const payments = this.payments;
    if (payments === null) return [];
    if (this.operationInFlight) return [];

    this.operationInFlight = true;
    try {
      let raw: unknown;
      try {
        raw = await payments.getPurchases();
      } catch {
        throw new PlaygamaCommerceError('restore_failed');
      }
      if (!Array.isArray(raw)) throw new PlaygamaCommerceError('restore_failed');
      const entries: readonly unknown[] = raw;
      const grants: PurchaseGrant[] = [];
      const seenTransactions = new Set<string>();
      for (const entry of entries) {
        if (!isRecord(entry)) continue;
        const productId = entry.id;
        if (!isIdentifier(productId)) continue;
        const spec = this.grants.get(productId);
        if (spec === undefined) continue;
        const status = classifyPurchaseStatus(entry.status);
        if (status !== null && status !== 'success') continue;
        const transactionId = resolveTransactionId(entry, productId);
        if (transactionId === null || seenTransactions.has(transactionId)) continue;
        seenTransactions.add(transactionId);
        if (spec.kind === 'consumable') {
          this.purchaseIdsByTransaction.set(transactionId, productId);
        }
        grants.push(buildGrant(productId, spec, transactionId));
      }
      return grants;
    } finally {
      this.operationInFlight = false;
    }
  }

  async consume(grant: PurchaseGrant): Promise<ConsumeStatus> {
    const raw: unknown = grant;
    if (!isRecord(raw)) return 'failed';
    if (raw.kind === 'entitlement') return 'not_applicable';
    if (raw.kind !== 'consumable') return 'failed';
    const productId = raw.productId;
    const transactionId = raw.transactionId;
    if (!isIdentifier(productId) || !isIdentifier(transactionId)) return 'failed';
    const spec = this.grants.get(productId);
    if (spec === undefined || spec.kind !== 'consumable') return 'failed';
    if (raw.currency !== spec.currency || raw.amount !== spec.amount) return 'failed';
    if (this.readinessError() !== null) return 'failed';
    const payments = this.payments;
    if (payments === null) return 'failed';
    if (this.operationInFlight) return 'failed';

    const sdkPurchaseId = this.purchaseIdsByTransaction.get(transactionId) ?? productId;
    if (!isIdentifier(sdkPurchaseId)) return 'failed';
    this.operationInFlight = true;
    try {
      try {
        await payments.consumePurchase(sdkPurchaseId);
      } catch {
        return 'failed';
      }
      if (this.purchaseIdsByTransaction.get(transactionId) === sdkPurchaseId) {
        this.purchaseIdsByTransaction.delete(transactionId);
      }
      return 'consumed';
    } finally {
      this.operationInFlight = false;
    }
  }

  /** Prevents new operations; already-started SDK calls still settle truthfully. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.payments = null;
    this.phase = 'unavailable';
  }

  private readinessError(): PlaygamaPurchaseErrorCode | null {
    if (this.disposed) return 'disposed';
    if (this.phase === 'idle') return 'not_initialized';
    if (this.phase === 'failed') return 'adapter_failed';
    if (this.phase !== 'ready' || this.payments === null) return 'unsupported';
    return null;
  }

  private mapCatalog(entries: readonly unknown[]): StoreProduct[] {
    const products: StoreProduct[] = [];
    const seen = new Set<string>();
    for (const entry of entries) {
      if (!isRecord(entry)) continue;
      const id = entry.id;
      if (!isIdentifier(id) || seen.has(id) || !this.grants.has(id)) continue;
      const price = sdkPrice(entry.price);
      if (price === null) continue;
      const currencyCode = typeof entry.priceCurrencyCode === 'string' ? entry.priceCurrencyCode.trim() : '';
      if (currencyCode.length === 0) continue;
      const title = displayText(entry.title) ?? displayText(entry.name) ?? id;
      const description = displayText(entry.description) ?? '';
      const priceValue = entry.priceValue;
      const product: StoreProduct =
        typeof priceValue === 'number' && Number.isFinite(priceValue)
          ? { id, title, description, price, currencyCode, priceValue }
          : { id, title, description, price, currencyCode };
      seen.add(id);
      products.push(product);
    }
    return products;
  }
}
