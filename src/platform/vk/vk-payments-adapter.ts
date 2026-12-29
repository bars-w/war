/**
 * VK Payments adapter (`PurchasesPort`) for VK Games.
 *
 * Security model (ADR 0019):
 * - The server is the source of truth. `VKWebAppShowOrderBox` returns only a
 *   UI outcome; a client `success`/`order_id` is NEVER a reason to grant.
 * - `listProducts()` reads the public server catalog (`GET <base>/vk/payments/catalog`)
 *   and maps only validated products. Prices are VK votes supplied by the
 *   catalog; they are displayed verbatim and never invented locally.
 * - `purchase(productId)` calls `VKWebAppShowOrderBox({type:'item', item})`
 *   exactly once (no payment retry). Only after a successful order box with a
 *   valid order id does it read the authenticated inventory
 *   (`GET <base>/vk/payments/inventory`, Bearer session token), polling for
 *   the order to become `chargeable` and for its entitlement/currency credit
 *   to appear. Grants are built only from validated authenticated inventory
 *   values and are tagged with idempotent `transactionId = vk-order-<orderId>`.
 * - `restore()` returns only live, chargeable orders with matching active
 *   entitlements / currency credits from the authenticated inventory. Refunds,
 *   duplicates and unknown/mismatched grants are skipped. It never opens an
 *   order box.
 * - `revocations()` exposes the latest authenticated inventory snapshot's
 *   `refunded` order transaction ids (`vk-order-<orderId>`) so the commerce
 *   controller can reconcile previously granted local purchases through the
 *   durable ledger. The snapshot is replaced after every valid inventory read
 *   (restore or purchase polling); failed/401/malformed reads never invent or
 *   clear revocations, and client order-box responses never populate it.
 * - `consume()` is always `not_applicable` (server ledger owns currency; there
 *   is no client-side consume).
 * - Session tokens come from the injected `api.getAccessToken` provider and
 *   are used only in the Authorization header. They are never stored, logged,
 *   returned or embedded in errors. All outcomes use fixed error codes.
 *
 * The only SDK import lives inside `src/platform/vk/**`; this module defaults
 * to the official `@vkontakte/vk-bridge@3.1.0` and accepts a narrow fake
 * bridge/fetch in tests. No DOM APIs are used.
 */

import officialBridge from '@vkontakte/vk-bridge';
import type {
  ConsumeStatus,
  PurchaseCapabilities,
  PurchaseGrant,
  PurchaseOutcome,
  PurchasesPort,
  ServiceStatus,
  StoreProduct,
} from '../contracts/commerce';
import { isRecord } from './transport';

/** Narrow structural bridge surface used by this adapter. */
export interface VkPaymentsBridge {
  send(
    method: 'VKWebAppShowOrderBox',
    props: { readonly type: 'item'; readonly item: string },
  ): Promise<unknown>;
}

/** Compile-time check that the installed official bridge still matches. */
const officialBridgeForPayments: VkPaymentsBridge = officialBridge;

export interface VkPaymentsApi {
  /** Own-server origin (or base path); `/vk/payments/*` is appended. */
  readonly baseUrl: string;
  /**
   * Returns the current own-server session token held in memory by the app,
   * or null when the player is not signed in. The adapter never persists it.
   */
  readonly getAccessToken: () => Promise<string | null> | string | null;
}

export interface VkPaymentsFetchResponse {
  readonly ok: boolean;
  readonly status: number;
  json(): Promise<unknown>;
}

export interface VkPaymentsFetchInit {
  readonly method: 'GET';
  readonly headers: Readonly<Record<string, string>>;
  readonly signal?: AbortSignal;
}

export type VkPaymentsFetch = (url: string, init: VkPaymentsFetchInit) => Promise<VkPaymentsFetchResponse>;

export interface VkPaymentsTimers {
  setTimeout(callback: () => void, delayMs: number): unknown;
  clearTimeout(handle: unknown): void;
}

export type VkPaymentsGrant =
  | { readonly kind: 'entitlement'; readonly entitlementId: string }
  | { readonly kind: 'premium_currency'; readonly amount: number };

export interface VkPaymentsAdapterOptions {
  /** Injected bridge (defaults to the official bundled `@vkontakte/vk-bridge`). */
  readonly bridge?: VkPaymentsBridge | null;
  /** Own-server API descriptor. Absent/null makes purchases unavailable. */
  readonly api?: VkPaymentsApi | null;
  /** Injectable fetch (defaults to global fetch); null disables network access. */
  readonly fetch?: VkPaymentsFetch | null;
  /** Delay before each inventory confirmation attempt. Default [0, 400, 800, 1500, 2500] ms. */
  readonly pollDelaysMs?: readonly number[];
  /** Overall polling deadline in milliseconds (injectable clock). Default 10 s. */
  readonly pollTimeoutMs?: number;
  /** Deadline for one catalog/inventory GET. Default 8 s. */
  readonly requestTimeoutMs?: number;
  /** Deadline for the order box Promise. Default 120 s. */
  readonly orderBoxTimeoutMs?: number;
  /** Injectable wall clock for polling; defaults to Date.now. */
  readonly now?: () => number;
  /** Injectable timers for deterministic polling tests. */
  readonly timers?: VkPaymentsTimers;
}

export const VK_PAYMENTS_CATALOG_PATH = '/vk/payments/catalog';
export const VK_PAYMENTS_INVENTORY_PATH = '/vk/payments/inventory';
export const VK_PAYMENT_TRANSACTION_PREFIX = 'vk-order-';
export const VK_PAYMENT_CURRENCY = 'VK';

export const DEFAULT_VK_PAYMENT_POLL_DELAYS_MS: readonly number[] = Object.freeze([0, 400, 800, 1500, 2500]);
export const DEFAULT_VK_PAYMENT_POLL_TIMEOUT_MS = 10_000;
export const DEFAULT_VK_PAYMENT_REQUEST_TIMEOUT_MS = 8_000;
export const DEFAULT_VK_ORDER_BOX_TIMEOUT_MS = 120_000;

const MAX_SAFE_VK_PRICE = 2_147_483_647;
const MAX_ORDER_ID_DIGITS = 30;
const MAX_TOKEN_LENGTH = 4096;
const MAX_POLL_ATTEMPTS = 20;
const ITEM_ID_PATTERN = /^[A-Za-z0-9._:-]{1,64}$/;
const GRANT_KEY_PATTERN = /^[A-Za-z0-9._:-]{1,64}$/;

const DEFAULT_TIMERS: VkPaymentsTimers = {
  setTimeout(callback: () => void, delayMs: number): unknown {
    return globalThis.setTimeout(callback, delayMs);
  },
  clearTimeout(handle: unknown): void {
    globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>);
  },
};

function defaultFetch(): VkPaymentsFetch | null {
  if (typeof globalThis.fetch !== 'function') return null;
  return (url, init) => globalThis.fetch(url, init);
}

function positiveTimeout(value: unknown, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return fallback;
  return Math.max(1, Math.floor(value));
}

function normalizeDelays(value: readonly number[] | undefined): readonly number[] {
  if (!Array.isArray(value) || value.length === 0) return DEFAULT_VK_PAYMENT_POLL_DELAYS_MS;
  const delays: number[] = [];
  for (const entry of value.slice(0, MAX_POLL_ATTEMPTS)) {
    if (typeof entry !== 'number' || !Number.isFinite(entry) || entry < 0) {
      return DEFAULT_VK_PAYMENT_POLL_DELAYS_MS;
    }
    delays.push(Math.min(Math.floor(entry), 600_000));
  }
  return delays.length > 0 ? Object.freeze(delays) : DEFAULT_VK_PAYMENT_POLL_DELAYS_MS;
}

function normalizeBaseUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (trimmed.length === 0) return null;
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (url.username.length > 0 || url.password.length > 0) return null;
  if (url.search.length > 0 || url.hash.length > 0) return null;
  const path = url.pathname.replace(/\/+$/, '');
  return url.origin + path;
}

function asItemId(value: unknown): string | null {
  return typeof value === 'string' && ITEM_ID_PATTERN.test(value) ? value : null;
}

function asGrantKey(value: unknown): string | null {
  return typeof value === 'string' && GRANT_KEY_PATTERN.test(value) ? value : null;
}

function hasControlCharacters(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

function asDisplayText(value: unknown, maxLength: number): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > maxLength || hasControlCharacters(trimmed)) return null;
  return trimmed;
}

function isHttpUrl(value: unknown): boolean {
  if (typeof value !== 'string' || value.length === 0 || value.length > 2048) return false;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  return url.protocol === 'https:' || url.protocol === 'http:';
}

/**
 * Canonical positive decimal order id. Strings are handled as decimal text
 * (no Number conversion, so >2^53 ids keep full precision); JSON numbers are
 * accepted only as positive safe integers. Leading zeros are canonicalized.
 */
export function normalizeVkOrderId(value: unknown): string | null {
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) && value > 0 ? String(value) : null;
  }
  if (typeof value !== 'string') return null;
  if (!/^[0-9]{1,32}$/.test(value)) return null;
  const canonical = value.replace(/^0+/, '');
  if (canonical.length === 0 || canonical.length > MAX_ORDER_ID_DIGITS) return null;
  return canonical;
}

export function vkOrderTransactionId(orderId: string): string {
  return VK_PAYMENT_TRANSACTION_PREFIX + orderId;
}

function parseGrant(raw: unknown): VkPaymentsGrant | null {
  if (!isRecord(raw)) return null;
  if (raw.kind === 'entitlement') {
    const entitlementId = asGrantKey(raw.entitlementId);
    return entitlementId === null ? null : { kind: 'entitlement', entitlementId };
  }
  if (raw.kind === 'premium_currency') {
    const amount = raw.amount;
    if (
      typeof amount !== 'number' ||
      !Number.isSafeInteger(amount) ||
      amount <= 0 ||
      amount > MAX_SAFE_VK_PRICE
    ) {
      return null;
    }
    return { kind: 'premium_currency', amount };
  }
  return null;
}

interface ParsedCatalog {
  readonly products: readonly StoreProduct[];
  readonly grants: ReadonlyMap<string, VkPaymentsGrant>;
}

/**
 * Strict catalog projection: wrong root shape fails the whole catalog; an
 * invalid product entry is filtered out (never shown or purchasable).
 */
function parsePublicCatalog(raw: unknown): ParsedCatalog | null {
  if (!isRecord(raw)) return null;
  if (raw.environment !== 'live' || raw.currency !== VK_PAYMENT_CURRENCY) return null;
  if (!Array.isArray(raw.products)) return null;
  const products: StoreProduct[] = [];
  const grants = new Map<string, VkPaymentsGrant>();
  for (const entry of raw.products) {
    if (!isRecord(entry)) continue;
    const itemId = asItemId(entry.itemId);
    if (itemId === null || grants.has(itemId)) continue;
    const title = asDisplayText(entry.title, 200);
    if (title === null) continue;
    if (
      entry.description !== undefined &&
      (typeof entry.description !== 'string' ||
        entry.description.length > 500 ||
        hasControlCharacters(entry.description))
    ) {
      continue;
    }
    const description =
      typeof entry.description === 'string' && entry.description.trim().length > 0
        ? entry.description.trim()
        : title;
    const price = entry.price;
    if (
      typeof price !== 'number' ||
      !Number.isSafeInteger(price) ||
      price <= 0 ||
      price > MAX_SAFE_VK_PRICE
    ) {
      continue;
    }
    const discount = entry.discount;
    if (
      typeof discount !== 'number' ||
      !Number.isSafeInteger(discount) ||
      discount < 0 ||
      discount > 1000 ||
      (discount > 0 && discount >= price)
    ) {
      continue;
    }
    if (
      entry.expiration !== undefined &&
      (typeof entry.expiration !== 'number' ||
        !Number.isSafeInteger(entry.expiration) ||
        entry.expiration <= 0 ||
        entry.expiration > 604_800)
    ) {
      continue;
    }
    if (entry.photoUrl !== undefined && !isHttpUrl(entry.photoUrl)) continue;
    const grant = parseGrant(entry.grant);
    if (grant === null) continue;
    grants.set(itemId, grant);
    products.push({
      id: itemId,
      title,
      description,
      // The catalog price is in VK votes. Discount is validated but the
      // displayed price is the untouched server price (no local arithmetic).
      price: String(price),
      currencyCode: VK_PAYMENT_CURRENCY,
      priceValue: price,
    });
  }
  return { products, grants };
}

interface ParsedOrderBox {
  readonly kind: 'success' | 'cancelled' | 'failed';
  readonly orderId: string | null;
}

function parseOrderBoxResult(raw: unknown): ParsedOrderBox | null {
  if (!isRecord(raw)) return null;
  if (raw.status === 'cancel') return { kind: 'cancelled', orderId: null };
  if (raw.status === 'fail') return { kind: 'failed', orderId: null };
  if (raw.status === 'success') {
    const orderId = normalizeVkOrderId(raw.order_id);
    return orderId === null ? null : { kind: 'success', orderId };
  }
  // Older official docs describe `{ success: boolean, order_id: string }`.
  // It is still only a UI acknowledgement; the server inventory decides grants.
  if (raw.status === undefined && typeof raw.success === 'boolean') {
    if (!raw.success) return { kind: 'failed', orderId: null };
    const orderId = normalizeVkOrderId(raw.order_id);
    return orderId === null ? null : { kind: 'success', orderId };
  }
  return null;
}

interface ParsedInventoryOrder {
  readonly orderId: string;
  readonly itemId: string;
  readonly status: 'chargeable' | 'refunded';
  readonly amount: number;
}

interface ParsedInventoryEntitlement {
  readonly orderId: string;
  readonly itemId: string;
  readonly entitlementId: string;
}

interface ParsedInventoryCredit {
  readonly orderId: string;
  readonly itemId: string;
  readonly amount: number;
}

interface ParsedInventory {
  readonly playerId: string;
  readonly orders: readonly ParsedInventoryOrder[];
  readonly entitlements: readonly ParsedInventoryEntitlement[];
  readonly currencyCredits: readonly ParsedInventoryCredit[];
}

/**
 * Validates the authenticated inventory projection. A malformed root returns
 * null (no grants). Malformed individual rows are ignored, never trusted.
 */
function parseInventory(raw: unknown): ParsedInventory | null {
  if (!isRecord(raw)) return null;
  if (typeof raw.playerId !== 'string' || raw.playerId.length === 0) return null;
  if (raw.environment !== 'live') return null;
  if (!Array.isArray(raw.orders) || !Array.isArray(raw.entitlements) || !Array.isArray(raw.currencyCredits)) {
    return null;
  }
  const orders = new Map<string, ParsedInventoryOrder>();
  for (const entry of raw.orders) {
    if (!isRecord(entry)) continue;
    const orderId = normalizeVkOrderId(entry.orderId);
    const itemId = asItemId(entry.itemId);
    const status = entry.status;
    const amount = entry.amount;
    if (orderId === null || itemId === null || (status !== 'chargeable' && status !== 'refunded')) continue;
    if (typeof amount !== 'number' || !Number.isSafeInteger(amount) || amount <= 0) continue;
    if (entry.currency !== VK_PAYMENT_CURRENCY) continue;
    const existing = orders.get(orderId);
    // If duplicate rows disagree, a refunded status always wins (never grant).
    if (existing === undefined || (existing.status === 'chargeable' && status === 'refunded')) {
      orders.set(orderId, { orderId, itemId, status, amount });
    }
  }
  const entitlements: ParsedInventoryEntitlement[] = [];
  for (const entry of raw.entitlements) {
    if (!isRecord(entry)) continue;
    const orderId = normalizeVkOrderId(entry.orderId);
    const itemId = asItemId(entry.itemId);
    const entitlementId = asGrantKey(entry.entitlementId);
    if (orderId === null || itemId === null || entitlementId === null) continue;
    entitlements.push({ orderId, itemId, entitlementId });
  }
  const currencyCredits: ParsedInventoryCredit[] = [];
  for (const entry of raw.currencyCredits) {
    if (!isRecord(entry)) continue;
    const orderId = normalizeVkOrderId(entry.orderId);
    const itemId = asItemId(entry.itemId);
    const amount = entry.amount;
    if (
      orderId === null ||
      itemId === null ||
      typeof amount !== 'number' ||
      !Number.isSafeInteger(amount) ||
      amount <= 0 ||
      amount > MAX_SAFE_VK_PRICE
    ) {
      continue;
    }
    currencyCredits.push({ orderId, itemId, amount });
  }
  return { playerId: raw.playerId, orders: [...orders.values()], entitlements, currencyCredits };
}

interface ConfirmedGrantResult {
  readonly grant: PurchaseGrant;
}

/**
 * Builds one grant for a chargeable order from authenticated inventory rows
 * that exactly match the loaded catalog grant. Any mismatch rejects the grant.
 */
function grantForChargeableOrder(
  inventory: ParsedInventory,
  order: ParsedInventoryOrder,
  spec: VkPaymentsGrant,
  productId: string,
): ConfirmedGrantResult | null {
  if (order.status !== 'chargeable' || order.itemId !== productId) return null;
  const transactionId = vkOrderTransactionId(order.orderId);
  if (spec.kind === 'entitlement') {
    const rows = inventory.entitlements.filter((entry) => entry.orderId === order.orderId);
    if (rows.length === 0) return null;
    for (const row of rows) {
      if (row.itemId !== productId || row.entitlementId !== spec.entitlementId) return null;
    }
    return {
      grant: {
        kind: 'entitlement',
        productId,
        entitlementId: spec.entitlementId,
        transactionId,
      },
    };
  }
  const rows = inventory.currencyCredits.filter((entry) => entry.orderId === order.orderId);
  if (rows.length === 0) return null;
  for (const row of rows) {
    if (row.itemId !== productId || row.amount !== spec.amount) return null;
  }
  return {
    grant: {
      kind: 'consumable',
      productId,
      currency: 'premium',
      amount: spec.amount,
      transactionId,
    },
  };
}

type ManagedResult<T> =
  | { readonly kind: 'value'; readonly value: T }
  | { readonly kind: 'error'; readonly error: unknown }
  | { readonly kind: 'timeout' }
  | { readonly kind: 'cancelled' };

type JsonResponse =
  | { readonly kind: 'ok'; readonly value: unknown }
  | { readonly kind: 'http'; readonly status: number }
  | { readonly kind: 'unavailable' };

export class VkPaymentsAdapter implements PurchasesPort {
  private readonly bridge: VkPaymentsBridge | null;
  private readonly getAccessToken: (() => Promise<string | null> | string | null) | null;
  private readonly baseUrl: string | null;
  private readonly fetchImpl: VkPaymentsFetch | null;
  private readonly pollDelaysMs: readonly number[];
  private readonly pollTimeoutMs: number;
  private readonly requestTimeoutMs: number;
  private readonly orderBoxTimeoutMs: number;
  private readonly now: () => number;
  private readonly timers: VkPaymentsTimers;
  private readonly cancelers = new Set<() => void>();

  private phase: 'idle' | 'initializing' | 'ready' | 'unavailable' | 'failed' = 'idle';
  private disposed = false;
  private catalogPromise: Promise<void> | null = null;
  private catalogLoaded = false;
  private products: readonly StoreProduct[] = [];
  private grants: ReadonlyMap<string, VkPaymentsGrant> = new Map();
  private revokedTransactions: readonly string[] = Object.freeze([]);
  private purchaseInFlight = false;

  constructor(options: VkPaymentsAdapterOptions = {}) {
    this.bridge = options.bridge === undefined ? officialBridgeForPayments : options.bridge;
    const api = options.api ?? null;
    this.baseUrl = api === null ? null : normalizeBaseUrl(api.baseUrl);
    this.getAccessToken =
      api !== null && typeof api.getAccessToken === 'function' ? api.getAccessToken.bind(api) : null;
    this.fetchImpl =
      options.fetch === undefined ? defaultFetch() : options.fetch === null ? null : options.fetch;
    this.pollDelaysMs = normalizeDelays(options.pollDelaysMs);
    this.pollTimeoutMs = positiveTimeout(options.pollTimeoutMs, DEFAULT_VK_PAYMENT_POLL_TIMEOUT_MS);
    this.requestTimeoutMs = positiveTimeout(options.requestTimeoutMs, DEFAULT_VK_PAYMENT_REQUEST_TIMEOUT_MS);
    this.orderBoxTimeoutMs = positiveTimeout(options.orderBoxTimeoutMs, DEFAULT_VK_ORDER_BOX_TIMEOUT_MS);
    this.now = options.now ?? (() => Date.now());
    this.timers = options.timers ?? DEFAULT_TIMERS;
  }

  get status(): ServiceStatus {
    if (this.disposed) return 'unavailable';
    if (this.phase === 'initializing') return 'initializing';
    if (this.phase === 'ready' && this.catalogLoaded) return 'ready';
    if (this.phase === 'failed') return 'failed';
    return 'unavailable';
  }

  capabilities(): PurchaseCapabilities {
    const ready = this.status === 'ready' && this.baseUrl !== null && this.fetchImpl !== null;
    const authenticated = ready && this.getAccessToken !== null;
    return {
      catalog: ready,
      purchase: authenticated && this.bridge !== null,
      restore: authenticated,
      consume: false,
    };
  }

  /**
   * Loads the public server catalog. Idempotent; never rejects. A 404/disabled
   * backend yields `unavailable`, other failures `failed`; both clear
   * capabilities and allow a later explicit retry (`initialize()` again).
   */
  initialize(): Promise<void> {
    if (this.disposed || (this.phase === 'ready' && this.catalogLoaded)) return Promise.resolve();
    if (this.catalogPromise !== null) return this.catalogPromise;
    const attempt = this.loadCatalog();
    this.catalogPromise = attempt;
    const clear = (): void => {
      if (this.catalogPromise === attempt) this.catalogPromise = null;
    };
    void attempt.then(clear, clear);
    return attempt;
  }

  /** Snapshot of catalog grants (itemId → normalized server grant). */
  catalogGrants(): ReadonlyMap<string, VkPaymentsGrant> {
    return new Map(this.grants);
  }

  async listProducts(): Promise<readonly StoreProduct[]> {
    if (this.disposed) return [];
    if (!this.catalogLoaded && this.phase === 'idle') await this.initialize();
    else if (this.catalogPromise !== null) await this.catalogPromise;
    if (this.disposed || this.status !== 'ready') return [];
    return [...this.products];
  }

  /**
   * Explicit user purchase. The order box is called at most once per attempt;
   * a returned grant exists only when the authenticated server inventory shows
   * the chargeable order with the exact catalog-matched grant.
   */
  async purchase(productId: string): Promise<PurchaseOutcome> {
    if (this.disposed) return { status: 'unavailable', errorCode: 'disposed' };
    if (this.status !== 'ready' || !this.catalogLoaded) {
      return { status: 'unavailable', errorCode: 'not_ready' };
    }
    const spec = this.grants.get(productId);
    if (spec === undefined || asItemId(productId) === null) {
      return { status: 'failed', errorCode: 'unknown_product' };
    }
    const bridge = this.bridge;
    const baseUrl = this.baseUrl;
    if (bridge === null || baseUrl === null || this.fetchImpl === null) {
      return { status: 'unavailable', errorCode: 'unsupported' };
    }
    if (this.purchaseInFlight) return { status: 'failed', errorCode: 'busy' };
    this.purchaseInFlight = true;
    try {
      let boxResult: ManagedResult<unknown>;
      try {
        boxResult = await this.runManaged(
          () => bridge.send('VKWebAppShowOrderBox', { type: 'item', item: productId }),
          this.orderBoxTimeoutMs,
        );
      } catch {
        return { status: 'failed', errorCode: 'sdk_error' };
      }
      if (this.disposed || boxResult.kind === 'cancelled') {
        return { status: 'failed', errorCode: 'disposed' };
      }
      if (boxResult.kind === 'timeout') return { status: 'failed', errorCode: 'timeout' };
      if (boxResult.kind === 'error') return { status: 'failed', errorCode: 'sdk_error' };
      const box = parseOrderBoxResult(boxResult.value);
      if (box === null) return { status: 'failed', errorCode: 'invalid_response' };
      if (box.kind === 'cancelled') return { status: 'cancelled', errorCode: 'sdk_cancelled' };
      if (box.kind === 'failed') return { status: 'failed', errorCode: 'order_failed' };
      const orderId = box.orderId;
      if (orderId === null) return { status: 'failed', errorCode: 'invalid_order' };
      const token = await this.readAccessToken();
      if (this.disposed) return { status: 'failed', errorCode: 'disposed' };
      if (token === null) return { status: 'pending', errorCode: 'auth_required' };
      return await this.confirmOrder(baseUrl, token, productId, orderId, spec);
    } finally {
      this.purchaseInFlight = false;
    }
  }

  /**
   * Confirmed purchases from the authenticated inventory only. Never calls the
   * order box. Any error/401/malformed response yields an empty list.
   */
  async restore(): Promise<readonly PurchaseGrant[]> {
    if (this.disposed) return [];
    if (!this.catalogLoaded && this.phase === 'idle') await this.initialize();
    else if (this.catalogPromise !== null) await this.catalogPromise;
    if (this.disposed || this.status !== 'ready') return [];
    const baseUrl = this.baseUrl;
    if (baseUrl === null || this.fetchImpl === null) return [];
    const token = await this.readAccessToken();
    if (token === null || this.disposed) return [];
    let response: JsonResponse;
    try {
      response = await this.requestJson(baseUrl + VK_PAYMENTS_INVENTORY_PATH, {
        Accept: 'application/json',
        Authorization: 'Bearer ' + token,
      });
    } catch {
      return [];
    }
    if (this.disposed || response.kind !== 'ok') return [];
    const inventory = parseInventory(response.value);
    if (inventory === null) return [];
    this.applyInventoryRevocations(inventory);
    return this.buildRestoreGrants(inventory);
  }

  /**
   * Transaction ids of live orders whose last successfully read authenticated
   * inventory status is `refunded` (`vk-order-<canonicalOrderId>`). Returns a
   * defensive copy; an empty list means no confirmed refunds in the latest
   * snapshot (or no successful inventory read yet).
   */
  revocations(): readonly string[] {
    return [...this.revokedTransactions];
  }

  /** VK currency is granted by the server ledger; the client never consumes. */
  consume(_grant: PurchaseGrant): Promise<ConsumeStatus> {
    return Promise.resolve('not_applicable');
  }

  /** Cancels pending timers/fetches/waiters. Idempotent and terminal. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.phase = 'unavailable';
    this.catalogLoaded = false;
    this.products = [];
    this.grants = new Map();
    this.revokedTransactions = Object.freeze([]);
    const pending = [...this.cancelers];
    this.cancelers.clear();
    for (const cancel of pending) {
      try {
        cancel();
      } catch {
        // Cancellation callbacks are adapter-owned and must not break teardown.
      }
    }
  }

  private async loadCatalog(): Promise<void> {
    if (this.disposed) return;
    const baseUrl = this.baseUrl;
    if (baseUrl === null || this.fetchImpl === null) {
      this.failCatalog('unavailable');
      return;
    }
    this.phase = 'initializing';
    let response: JsonResponse;
    try {
      response = await this.requestJson(baseUrl + VK_PAYMENTS_CATALOG_PATH, {
        Accept: 'application/json',
      });
    } catch {
      if (!this.disposed) this.failCatalog('failed');
      return;
    }
    if (this.disposed) return;
    if (response.kind === 'http' && response.status === 404) {
      this.failCatalog('unavailable');
      return;
    }
    if (response.kind !== 'ok') {
      this.failCatalog('failed');
      return;
    }
    let parsed: ParsedCatalog | null;
    try {
      parsed = parsePublicCatalog(response.value);
    } catch {
      parsed = null;
    }
    if (parsed === null) {
      this.failCatalog('failed');
      return;
    }
    this.products = Object.freeze([...parsed.products]);
    this.grants = new Map(parsed.grants);
    this.catalogLoaded = true;
    this.phase = 'ready';
  }

  private failCatalog(phase: 'unavailable' | 'failed'): void {
    this.catalogLoaded = false;
    this.products = [];
    this.grants = new Map();
    this.phase = phase;
  }

  private async readAccessToken(): Promise<string | null> {
    const provider = this.getAccessToken;
    if (provider === null || this.disposed) return null;
    try {
      const raw = await provider();
      if (typeof raw !== 'string') return null;
      const token = raw.trim();
      if (token.length === 0 || token.length > MAX_TOKEN_LENGTH) return null;
      if (hasControlCharacters(token)) return null;
      return token;
    } catch {
      return null;
    }
  }

  private async confirmOrder(
    baseUrl: string,
    token: string,
    productId: string,
    orderId: string,
    spec: VkPaymentsGrant,
  ): Promise<PurchaseOutcome> {
    const startedAt = this.readNow();
    let lastError = 'confirmation_timeout';
    for (const delay of this.pollDelaysMs) {
      if (this.disposed) return { status: 'failed', errorCode: 'disposed' };
      if (this.readNow() - startedAt > this.pollTimeoutMs) break;
      if (delay > 0) {
        const waited = await this.waitDelay(delay);
        if (!waited || this.disposed) return { status: 'failed', errorCode: 'disposed' };
      }
      if (this.readNow() - startedAt > this.pollTimeoutMs) break;
      let response: JsonResponse;
      try {
        response = await this.requestJson(baseUrl + VK_PAYMENTS_INVENTORY_PATH, {
          Accept: 'application/json',
          Authorization: 'Bearer ' + token,
        });
      } catch {
        response = { kind: 'unavailable' };
      }
      if (this.disposed) return { status: 'failed', errorCode: 'disposed' };
      if (response.kind === 'http') {
        if (response.status === 401 || response.status === 403) {
          return { status: 'pending', errorCode: 'unauthorized' };
        }
        if (response.status === 404) {
          return { status: 'pending', errorCode: 'inventory_unavailable' };
        }
        lastError = 'inventory_unavailable';
        continue;
      }
      if (response.kind !== 'ok') {
        lastError = 'inventory_unavailable';
        continue;
      }
      const inventory = parseInventory(response.value);
      if (inventory === null) {
        lastError = 'invalid_inventory';
        continue;
      }
      this.applyInventoryRevocations(inventory);
      const order = inventory.orders.find((entry) => entry.orderId === orderId);
      if (order === undefined) {
        lastError = 'confirmation_timeout';
        continue;
      }
      if (order.itemId !== productId) return { status: 'failed', errorCode: 'grant_mismatch' };
      if (order.status === 'refunded') return { status: 'cancelled', errorCode: 'order_refunded' };
      const confirmed = grantForChargeableOrder(inventory, order, spec, productId);
      if (confirmed === null) return { status: 'failed', errorCode: 'grant_mismatch' };
      return { status: 'purchased', grant: confirmed.grant };
    }
    return { status: 'pending', errorCode: lastError };
  }

  /**
   * Replaces the revocation snapshot from one validated, authenticated live
   * inventory projection. Only `refunded` orders contribute; duplicates are
   * collapsed and order is deterministic (inventory order, canonical ids).
   */
  private applyInventoryRevocations(inventory: ParsedInventory): void {
    const revoked: string[] = [];
    const seen = new Set<string>();
    for (const order of inventory.orders) {
      if (order.status !== 'refunded') continue;
      const transactionId = vkOrderTransactionId(order.orderId);
      if (seen.has(transactionId)) continue;
      seen.add(transactionId);
      revoked.push(transactionId);
    }
    this.revokedTransactions = Object.freeze(revoked);
  }

  private buildRestoreGrants(inventory: ParsedInventory): PurchaseGrant[] {
    const orders = new Map(inventory.orders.map((order) => [order.orderId, order]));
    const grants: PurchaseGrant[] = [];
    const seenTransactions = new Set<string>();
    for (const entry of inventory.entitlements) {
      const transactionId = vkOrderTransactionId(entry.orderId);
      if (seenTransactions.has(transactionId)) continue;
      const order = orders.get(entry.orderId);
      if (order === undefined || order.status !== 'chargeable' || order.itemId !== entry.itemId) continue;
      const spec = this.grants.get(entry.itemId);
      if (spec === undefined || spec.kind !== 'entitlement' || spec.entitlementId !== entry.entitlementId) {
        continue;
      }
      seenTransactions.add(transactionId);
      grants.push({
        kind: 'entitlement',
        productId: entry.itemId,
        entitlementId: entry.entitlementId,
        transactionId,
      });
    }
    for (const entry of inventory.currencyCredits) {
      const transactionId = vkOrderTransactionId(entry.orderId);
      if (seenTransactions.has(transactionId)) continue;
      const order = orders.get(entry.orderId);
      if (order === undefined || order.status !== 'chargeable' || order.itemId !== entry.itemId) continue;
      const spec = this.grants.get(entry.itemId);
      if (spec === undefined || spec.kind !== 'premium_currency' || spec.amount !== entry.amount) continue;
      seenTransactions.add(transactionId);
      grants.push({
        kind: 'consumable',
        productId: entry.itemId,
        currency: 'premium',
        amount: entry.amount,
        transactionId,
      });
    }
    return grants;
  }

  /**
   * Runs one SDK/fetch operation with a deadline and cancellation on dispose.
   * Never rejects; late settlements after timeout/cancel/dispose are ignored.
   */
  private runManaged<T>(
    invoke: (signal: AbortSignal | undefined) => Promise<T>,
    timeoutMs: number,
  ): Promise<ManagedResult<T>> {
    if (this.disposed) return Promise.resolve({ kind: 'cancelled' });
    return new Promise<ManagedResult<T>>((resolve) => {
      let settled = false;
      let timer: unknown = null;
      const controller = typeof AbortController === 'function' ? new AbortController() : null;
      const clearTimer = (): void => {
        if (timer === null) return;
        try {
          this.timers.clearTimeout(timer);
        } catch {
          // Timer cleanup failures must not leak into outcomes.
        }
        timer = null;
      };
      const finish = (result: ManagedResult<T>): void => {
        if (settled) return;
        settled = true;
        clearTimer();
        this.cancelers.delete(cancel);
        resolve(result);
      };
      const cancel = (): void => {
        try {
          controller?.abort();
        } catch {
          // Abort is best-effort; the outcome is already cancellation.
        }
        finish({ kind: 'cancelled' });
      };
      this.cancelers.add(cancel);
      try {
        timer = this.timers.setTimeout(() => {
          timer = null;
          try {
            controller?.abort();
          } catch {
            // Abort is best-effort.
          }
          finish({ kind: 'timeout' });
        }, timeoutMs);
      } catch {
        timer = null;
      }
      let pending: Promise<T>;
      try {
        pending = invoke(controller?.signal);
      } catch (error: unknown) {
        finish({ kind: 'error', error });
        return;
      }
      void pending.then(
        (value: T) => {
          finish({ kind: 'value', value });
        },
        (error: unknown) => {
          finish({ kind: 'error', error });
        },
      );
    });
  }

  private waitDelay(delayMs: number): Promise<boolean> {
    if (delayMs <= 0) return Promise.resolve(!this.disposed);
    if (this.disposed) return Promise.resolve(false);
    return new Promise<boolean>((resolve) => {
      let settled = false;
      let timer: unknown = null;
      const finish = (ok: boolean): void => {
        if (settled) return;
        settled = true;
        if (timer !== null) {
          try {
            this.timers.clearTimeout(timer);
          } catch {
            // Timer cleanup failures must not leak into outcomes.
          }
          timer = null;
        }
        this.cancelers.delete(cancel);
        resolve(ok);
      };
      const cancel = (): void => {
        finish(false);
      };
      this.cancelers.add(cancel);
      try {
        timer = this.timers.setTimeout(() => {
          timer = null;
          finish(true);
        }, delayMs);
      } catch {
        timer = null;
        finish(false);
      }
    });
  }

  private async requestJson(url: string, headers: Readonly<Record<string, string>>): Promise<JsonResponse> {
    const fetchImpl = this.fetchImpl;
    if (fetchImpl === null) return { kind: 'unavailable' };
    const outcome = await this.runManaged((signal) => {
      const init: VkPaymentsFetchInit = {
        method: 'GET',
        headers: { ...headers },
        ...(signal !== undefined ? { signal } : {}),
      };
      return fetchImpl(url, init);
    }, this.requestTimeoutMs);
    if (outcome.kind !== 'value') return { kind: 'unavailable' };
    const response = outcome.value;
    if (
      typeof response !== 'object' ||
      response === null ||
      typeof response.ok !== 'boolean' ||
      typeof response.status !== 'number' ||
      typeof response.json !== 'function'
    ) {
      return { kind: 'unavailable' };
    }
    if (response.ok !== true) return { kind: 'http', status: response.status };
    try {
      const value: unknown = await response.json();
      return { kind: 'ok', value };
    } catch {
      return { kind: 'unavailable' };
    }
  }

  private readNow(): number {
    try {
      const value = this.now();
      return typeof value === 'number' && Number.isFinite(value) ? value : Date.now();
    } catch {
      return Date.now();
    }
  }
}
