/**
 * Pure VK Games payments protocol, catalog and order state machine.
 *
 * Official sources (checked 2026-12-29):
 * - https://dev.vk.ru/ru/api/payments/notifications/vk (form body, signature, error format/codes)
 * - https://dev.vk.ru/ru/api/payments/notifications/get-item
 * - https://dev.vk.ru/ru/api/payments/notifications/order-status-change
 * - https://dev.vk.ru/ru/api/payments/virtual-goods/vk
 * - https://dev.vk.ru/ru/api/payments/testing (*_test notifications; order_id namespaces may overlap)
 * - https://dev.vk.ru/ru/bridge/VKWebAppShowOrderBox
 *
 * No sockets, DB, timers or logging live here. MD5 is used only because VK
 * specifies MD5(sorted decoded key=value pairs + app secret) for callback
 * authenticity; it is not used for password hashing or storage.
 */
import { createHash, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';

export const VK_PAYMENTS_CURRENCY = 'VK' as const;
export const VK_PAYMENTS_MAX_BODY_BYTES = 32 * 1024;
export const VK_PAYMENTS_MAX_FIELDS = 64;
export const VK_PAYMENTS_MAX_FIELD_VALUE_LENGTH = 8192;
export const VK_PAYMENTS_MAX_ITEM_LENGTH = 64;
export const VK_PAYMENTS_MAX_TITLE_LENGTH = 48;
export const VK_PAYMENTS_MAX_DESCRIPTION_LENGTH = 160;
export const VK_PAYMENTS_MAX_PRICE = 2_147_483_647;
export const VK_PAYMENTS_MAX_EXPIRATION_SECONDS = 604_800;
export const VK_PAYMENTS_DEFAULT_EXPIRATION_SECONDS = 3_600;
export const VK_PAYMENTS_MAX_CATALOG_BYTES = 1024 * 1024;

export type VkOrderEnvironment = 'live' | 'test';
export type VkOrderStatus = 'chargeable' | 'refunded';
export type VkOrderNotificationType = 'order_status_change' | 'order_status_change_test';
export type VkGetItemNotificationType = 'get_item' | 'get_item_test';
export type VkNotificationType = VkGetItemNotificationType | VkOrderNotificationType;

export interface VkNotificationParams {
  readonly [key: string]: string;
}

export interface VkGetItemNotification {
  readonly kind: 'get_item';
  readonly notificationType: VkGetItemNotificationType;
  readonly environment: VkOrderEnvironment;
  readonly appId: number;
  readonly item: string;
  readonly lang: string;
  readonly orderId: string;
  readonly userId: string;
  readonly receiverId: string;
  readonly version: string;
  readonly site?: string;
}

export interface VkOrderStatusNotification {
  readonly kind: 'order_status_change';
  readonly notificationType: VkOrderNotificationType;
  readonly environment: VkOrderEnvironment;
  readonly appId: number;
  readonly date: number;
  readonly item: string;
  readonly itemDiscount: number;
  readonly itemId: string;
  readonly itemPhotoUrl: string;
  readonly itemPrice: number;
  readonly itemTitle: string;
  readonly orderId: string;
  readonly userId: string;
  readonly receiverId: string;
  readonly status: VkOrderStatus;
  readonly version: string;
}

export type VkNotification = VkGetItemNotification | VkOrderStatusNotification;

export interface VkApiError {
  readonly error_code: number;
  readonly error_msg: string;
  readonly critical: boolean;
}

export interface VkErrorResponse {
  readonly error: VkApiError;
}

export interface VkGetItemResult {
  readonly item_id: string;
  readonly title: string;
  readonly price: number;
  readonly photo_url?: string;
  readonly discount: number;
  readonly expiration?: number;
}

export interface VkGetItemSuccessResponse {
  readonly response: VkGetItemResult;
}

export interface VkOrderSuccessResponse {
  readonly response: {
    readonly order_id: number;
    readonly app_order_id: number;
  };
}

export type VkNotificationResponse = VkGetItemSuccessResponse | VkOrderSuccessResponse | VkErrorResponse;

export interface VkEntitlementGrant {
  readonly kind: 'entitlement';
  readonly entitlementId: string;
}

export interface VkPremiumCurrencyGrant {
  readonly kind: 'premium_currency';
  readonly amount: number;
}

export type VkGrant = VkEntitlementGrant | VkPremiumCurrencyGrant;

export interface VkProduct {
  readonly itemId: string;
  readonly title: string;
  readonly description?: string;
  readonly titles: Readonly<Record<string, string>>;
  readonly photoUrl?: string;
  readonly price: number;
  readonly discount: number;
  readonly expiration?: number;
  readonly grant: VkGrant;
}

export interface VkPaymentsCatalog {
  readonly version: 1;
  readonly currency: typeof VK_PAYMENTS_CURRENCY;
  readonly products: readonly VkProduct[];
}

/** Public catalog product returned by GET <prefix>/catalog (client-safe subset). */
export interface VkPublicCatalogProduct {
  readonly itemId: string;
  readonly title: string;
  readonly description?: string;
  readonly photoUrl?: string;
  readonly price: number;
  readonly discount: number;
  readonly expiration?: number;
  readonly grant: VkGrant;
}

export interface VkPublicCatalog {
  readonly environment: 'live';
  readonly currency: typeof VK_PAYMENTS_CURRENCY;
  readonly products: readonly VkPublicCatalogProduct[];
}

export interface VkInventoryOrder {
  readonly orderId: number;
  readonly itemId: string;
  readonly status: VkOrderStatus;
  readonly amount: number;
  readonly currency: typeof VK_PAYMENTS_CURRENCY;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface VkInventoryEntitlement {
  readonly orderId: number;
  readonly itemId: string;
  readonly entitlementId: string;
  readonly grantedAt: string;
}

export interface VkInventoryCurrencyCredit {
  readonly orderId: number;
  readonly itemId: string;
  readonly amount: number;
  readonly grantedAt: string;
}

export interface VkInventoryResponse {
  readonly playerId: string;
  readonly environment: 'live';
  readonly orders: readonly VkInventoryOrder[];
  readonly entitlements: readonly VkInventoryEntitlement[];
  readonly currencyCredits: readonly VkInventoryCurrencyCredit[];
}

/** Normalized grant snapshot stored on an order. */
export interface VkOrderGrant {
  readonly kind: 'entitlement' | 'premium_currency';
  readonly key: string;
  readonly amount: number;
}

/** Internal PurchaseOrder persisted by order repositories. */
export interface VkPurchaseOrder {
  readonly orderId: string;
  readonly environment: VkOrderEnvironment;
  readonly appOrderId: number;
  readonly playerId: string;
  readonly vkUserId: string;
  readonly itemId: string;
  readonly vkItemId: string;
  readonly itemTitle: string;
  readonly itemPhotoUrl: string;
  readonly itemPrice: number;
  readonly itemDiscount: number;
  /** Documented item_price in VK votes; discount is tracked separately rather than guessing final charge. */
  readonly amount: number;
  readonly currency: typeof VK_PAYMENTS_CURRENCY;
  readonly status: VkOrderStatus;
  readonly grant: VkOrderGrant;
  readonly vkDate: number;
  readonly notificationType: VkOrderNotificationType;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly chargedAt: string | null;
  readonly refundedAt: string | null;
}

/** Validated incoming order event passed from the service to the order repository. */
export interface VkOrderEvent {
  readonly orderId: string;
  readonly environment: VkOrderEnvironment;
  readonly playerId: string;
  readonly vkUserId: string;
  readonly itemId: string;
  readonly vkItemId: string;
  readonly itemTitle: string;
  readonly itemPhotoUrl: string;
  readonly itemPrice: number;
  readonly itemDiscount: number;
  readonly amount: number;
  readonly currency: typeof VK_PAYMENTS_CURRENCY;
  readonly status: VkOrderStatus;
  readonly grant: VkOrderGrant;
  readonly vkDate: number;
  readonly notificationType: VkOrderNotificationType;
}

export type VkOrderApplyResult =
  | {
      readonly ok: true;
      readonly applied: boolean;
      readonly effect: 'none' | 'grant' | 'revoke';
      readonly result: 'charged' | 'refunded' | 'duplicate_charge' | 'duplicate_refund';
      readonly order: VkPurchaseOrder;
    }
  | {
      readonly ok: false;
      readonly reason: 'order_conflict' | 'order_already_refunded' | 'invalid_event' | 'unknown_player';
      readonly message: string;
    };

export class VkCatalogError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'VkCatalogError';
  }
}

export function vkError(errorCode: number, errorMsg: string, critical: boolean): VkErrorResponse {
  return { error: { error_code: errorCode, error_msg: errorMsg, critical } };
}

type FormParseFailure =
  | 'empty_body'
  | 'too_large'
  | 'malformed_pair'
  | 'malformed_encoding'
  | 'duplicate_parameter'
  | 'too_many_parameters'
  | 'invalid_parameter';

export type VkFormParseResult =
  | { readonly ok: true; readonly params: Readonly<Record<string, string>> }
  | { readonly ok: false; readonly reason: FormParseFailure };

function decodeFormComponent(value: string): string | null {
  try {
    return decodeURIComponent(value.replace(/\+/g, ' '));
  } catch {
    return null;
  }
}

const FORM_KEY_PATTERN = /^[A-Za-z0-9_.-]{1,64}$/;

/**
 * Strict application/x-www-form-urlencoded parser using PHP-compatible '+'
 * and percent decoding. Values are decoded before signature verification as
 * required by VK documentation. Duplicate keys, bad percent/UTF-8 escapes
 * and excessively large/many fields are rejected.
 */
export function parseVkFormUrlEncoded(raw: string): VkFormParseResult {
  if (raw.length === 0) return { ok: false, reason: 'empty_body' };
  if (Buffer.byteLength(raw, 'utf8') > VK_PAYMENTS_MAX_BODY_BYTES) {
    return { ok: false, reason: 'too_large' };
  }
  const parts = raw.split('&');
  if (parts.length > VK_PAYMENTS_MAX_FIELDS) return { ok: false, reason: 'too_many_parameters' };
  const params: Record<string, string> = Object.create(null) as Record<string, string>;
  for (const part of parts) {
    if (part.length === 0) return { ok: false, reason: 'malformed_pair' };
    const separator = part.indexOf('=');
    if (separator <= 0) return { ok: false, reason: 'malformed_pair' };
    const key = decodeFormComponent(part.slice(0, separator));
    const value = decodeFormComponent(part.slice(separator + 1));
    if (key === null || value === null) return { ok: false, reason: 'malformed_encoding' };
    if (!FORM_KEY_PATTERN.test(key)) return { ok: false, reason: 'invalid_parameter' };
    if (value.length > VK_PAYMENTS_MAX_FIELD_VALUE_LENGTH || value.includes('\0')) {
      return { ok: false, reason: 'invalid_parameter' };
    }
    if (Object.hasOwn(params, key)) return { ok: false, reason: 'duplicate_parameter' };
    params[key] = value;
  }
  return { ok: true, params };
}

/**
 * VK callback signature: MD5 over alphabetically sorted key=value pairs
 * (all parameters except sig, already URL-decoded), concatenated with no
 * separators, followed by the VK application secret; lowercase hex.
 */
export function computeVkSignature(params: VkNotificationParams, secret: string): string {
  if (typeof secret !== 'string' || secret.length === 0) {
    throw new RangeError('VK app secret must not be empty');
  }
  const keys = Object.keys(params)
    .filter((key) => key !== 'sig')
    .sort();
  let payload = '';
  for (const key of keys) {
    const value = params[key];
    if (typeof value !== 'string') throw new TypeError(`VK notification parameter ${key} must be a string`);
    payload += `${key}=${value}`;
  }
  return createHash('md5').update(`${payload}${secret}`, 'utf8').digest('hex');
}

export function verifyVkSignature(params: VkNotificationParams, secret: string): boolean {
  const sig = params.sig;
  if (typeof sig !== 'string' || !/^[0-9a-f]{32}$/.test(sig)) return false;
  if (typeof secret !== 'string' || secret.length === 0) return false;
  let expected: string;
  try {
    expected = computeVkSignature(params, secret);
  } catch {
    return false;
  }
  const expectedBytes = Buffer.from(expected, 'hex');
  const providedBytes = Buffer.from(sig, 'hex');
  return expectedBytes.length === providedBytes.length && timingSafeEqual(expectedBytes, providedBytes);
}

export type VkNotificationParseResult =
  | { readonly ok: true; readonly notification: VkNotification }
  | {
      readonly ok: false;
      readonly reason: 'malformed' | 'unsupported_notification_type' | 'unsupported_site';
    };

const GET_ITEM_REQUIRED = [
  'app_id',
  'item',
  'lang',
  'notification_type',
  'order_id',
  'receiver_id',
  'user_id',
  'version',
  'sig',
] as const;
const GET_ITEM_ALLOWED = new Set<string>([...GET_ITEM_REQUIRED, 'site']);

const ORDER_REQUIRED = [
  'app_id',
  'date',
  'item',
  'item_discount',
  'item_id',
  'item_photo_url',
  'item_price',
  'item_title',
  'notification_type',
  'order_id',
  'receiver_id',
  'status',
  'user_id',
  'version',
  'sig',
] as const;
const ORDER_ALLOWED = new Set<string>(ORDER_REQUIRED);

function parsePositiveSafeInt(text: string, allowZero = false): number | null {
  const pattern = allowZero ? /^(0|[1-9][0-9]{0,15})$/ : /^[1-9][0-9]{0,15}$/;
  if (!pattern.test(text)) return null;
  const value = Number(text);
  if (!Number.isSafeInteger(value)) return null;
  if (!allowZero && value <= 0) return null;
  return value;
}

function parseBoundedInteger(text: string, min: number, max: number): number | null {
  if (!/^(0|[1-9][0-9]{0,15})$/.test(text)) return null;
  const value = Number(text);
  if (!Number.isSafeInteger(value) || value < min || value > max) return null;
  return value;
}

function isSafeItem(text: string): boolean {
  return text.length > 0 && text.length <= VK_PAYMENTS_MAX_ITEM_LENGTH && !hasControlCharacters(text);
}

function hasControlCharacters(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

function isSafeHttpUrl(text: string): boolean {
  if (text.length === 0 || text.length > 2048) return false;
  try {
    const url = new URL(text);
    return (url.protocol === 'http:' || url.protocol === 'https:') && url.hostname.length > 0;
  } catch {
    return false;
  }
}

function hasOnlyAllowedKeys(params: VkNotificationParams, allowed: ReadonlySet<string>): boolean {
  return Object.keys(params).every((key) => allowed.has(key));
}

function parseVersion(value: string): string | null {
  return /^\d{1,4}\.\d{1,4}$/.test(value) ? value : null;
}

/** Parses already URL-decoded fields after signature verification. */
export function parseVkNotification(params: VkNotificationParams): VkNotificationParseResult {
  const rawType = params.notification_type;
  if (rawType === undefined) return { ok: false, reason: 'malformed' };
  if (
    rawType !== 'get_item' &&
    rawType !== 'get_item_test' &&
    rawType !== 'order_status_change' &&
    rawType !== 'order_status_change_test'
  ) {
    return { ok: false, reason: 'unsupported_notification_type' };
  }
  const environment: VkOrderEnvironment = rawType.endsWith('_test') ? 'test' : 'live';
  const appId = params.app_id === undefined ? null : parsePositiveSafeInt(params.app_id);
  const userId = params.user_id === undefined ? null : parsePositiveSafeInt(params.user_id);
  const receiverId = params.receiver_id === undefined ? null : parsePositiveSafeInt(params.receiver_id);
  const orderId = params.order_id === undefined ? null : parsePositiveSafeInt(params.order_id);
  const version = params.version === undefined ? null : parseVersion(params.version);
  if (appId === null || userId === null || receiverId === null || orderId === null || version === null) {
    return { ok: false, reason: 'malformed' };
  }

  if (rawType === 'get_item' || rawType === 'get_item_test') {
    if (!GET_ITEM_REQUIRED.every((key) => Object.hasOwn(params, key))) {
      return { ok: false, reason: 'malformed' };
    }
    if (!hasOnlyAllowedKeys(params, GET_ITEM_ALLOWED)) return { ok: false, reason: 'malformed' };
    const item = params.item;
    const lang = params.lang;
    if (item === undefined || lang === undefined) return { ok: false, reason: 'malformed' };
    if (!isSafeItem(item)) return { ok: false, reason: 'malformed' };
    if (!/^[A-Za-z]{2,3}_[A-Za-z]{2,4}$/.test(lang)) return { ok: false, reason: 'malformed' };
    const site = params.site;
    if (site !== undefined && site !== 'VK') return { ok: false, reason: 'unsupported_site' };
    return {
      ok: true,
      notification: {
        kind: 'get_item',
        notificationType: rawType,
        environment,
        appId,
        item,
        lang,
        orderId: String(orderId),
        userId: String(userId),
        receiverId: String(receiverId),
        version,
        ...(site !== undefined ? { site } : {}),
      },
    };
  }

  if (!ORDER_REQUIRED.every((key) => Object.hasOwn(params, key))) {
    return { ok: false, reason: 'malformed' };
  }
  if (!hasOnlyAllowedKeys(params, ORDER_ALLOWED)) return { ok: false, reason: 'malformed' };
  const rawDate = params.date;
  const rawItem = params.item;
  const rawDiscount = params.item_discount;
  const rawItemId = params.item_id;
  const rawPhotoUrl = params.item_photo_url;
  const rawPrice = params.item_price;
  const rawTitle = params.item_title;
  const rawStatus = params.status;
  if (
    rawDate === undefined ||
    rawItem === undefined ||
    rawDiscount === undefined ||
    rawItemId === undefined ||
    rawPhotoUrl === undefined ||
    rawPrice === undefined ||
    rawTitle === undefined ||
    rawStatus === undefined
  ) {
    return { ok: false, reason: 'malformed' };
  }
  const date = parseBoundedInteger(rawDate, 0, Number.MAX_SAFE_INTEGER);
  const itemPrice = parseBoundedInteger(rawPrice, 0, VK_PAYMENTS_MAX_PRICE);
  const itemDiscount = parseBoundedInteger(rawDiscount, 0, 1000);
  if (date === null || itemPrice === null || itemDiscount === null) return { ok: false, reason: 'malformed' };
  if (itemDiscount > 0 && itemDiscount >= itemPrice) return { ok: false, reason: 'malformed' };
  if (!isSafeItem(rawItem) || !isSafeItem(rawTitle) || rawTitle.length > 256)
    return { ok: false, reason: 'malformed' };
  if (rawItemId.length === 0 || rawItemId.length > 256 || hasControlCharacters(rawItemId)) {
    return { ok: false, reason: 'malformed' };
  }
  if (!isSafeHttpUrl(rawPhotoUrl)) return { ok: false, reason: 'malformed' };
  if (rawStatus !== 'chargeable' && rawStatus !== 'refunded') return { ok: false, reason: 'malformed' };
  return {
    ok: true,
    notification: {
      kind: 'order_status_change',
      notificationType: rawType,
      environment,
      appId,
      date,
      item: rawItem,
      itemDiscount,
      itemId: rawItemId,
      itemPhotoUrl: rawPhotoUrl,
      itemPrice,
      itemTitle: rawTitle,
      orderId: String(orderId),
      userId: String(userId),
      receiverId: String(receiverId),
      status: rawStatus,
      version,
    },
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function exactKeys(
  record: Record<string, unknown>,
  required: readonly string[],
  optional: readonly string[] = [],
): boolean {
  const allowed = new Set([...required, ...optional]);
  return (
    required.every((key) => Object.hasOwn(record, key)) &&
    Object.keys(record).every((key) => allowed.has(key))
  );
}

function assertSafeTitle(value: unknown, label: string): string {
  if (typeof value !== 'string') throw new VkCatalogError(`${label} must be a string`);
  const length = Array.from(value).length;
  if (length < 1 || length > VK_PAYMENTS_MAX_TITLE_LENGTH || hasControlCharacters(value)) {
    throw new VkCatalogError(`${label} must be 1..${VK_PAYMENTS_MAX_TITLE_LENGTH} printable characters`);
  }
  return value;
}

function assertSafeDescription(value: unknown, label: string): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string') throw new VkCatalogError(`${label} must be a string`);
  const length = Array.from(value).length;
  if (length < 1 || length > VK_PAYMENTS_MAX_DESCRIPTION_LENGTH || hasControlCharacters(value)) {
    throw new VkCatalogError(
      `${label} must be 1..${VK_PAYMENTS_MAX_DESCRIPTION_LENGTH} printable characters`,
    );
  }
  return value;
}

const ITEM_ID_PATTERN = /^[A-Za-z0-9._:-]{1,64}$/;
const LOCALE_PATTERN = /^[A-Za-z]{2,3}_[A-Za-z]{2,4}$/;
const GRANT_KEY_PATTERN = /^[A-Za-z0-9._:-]{1,64}$/;

export function parseVkPaymentsCatalog(value: unknown): VkPaymentsCatalog {
  if (!isRecord(value)) throw new VkCatalogError('VK payments catalog must be an object');
  if (!exactKeys(value, ['version', 'currency', 'products'])) {
    throw new VkCatalogError('VK payments catalog must contain exactly version, currency and products');
  }
  if (value.version !== 1) throw new VkCatalogError('VK payments catalog version must be 1');
  if (value.currency !== VK_PAYMENTS_CURRENCY) {
    throw new VkCatalogError('VK payments catalog currency must be "VK"');
  }
  if (!Array.isArray(value.products))
    throw new VkCatalogError('VK payments catalog products must be an array');
  const seenItemIds = new Set<string>();
  const products: VkProduct[] = [];
  for (const [index, rawProduct] of value.products.entries()) {
    const label = `products[${index}]`;
    if (!isRecord(rawProduct)) throw new VkCatalogError(`${label} must be an object`);
    if (
      !exactKeys(
        rawProduct,
        ['itemId', 'title', 'price', 'grant'],
        ['description', 'titles', 'photoUrl', 'discount', 'expiration'],
      )
    ) {
      throw new VkCatalogError(`${label} has unknown or missing fields`);
    }
    if (typeof rawProduct.itemId !== 'string' || !ITEM_ID_PATTERN.test(rawProduct.itemId)) {
      throw new VkCatalogError(`${label}.itemId must be 1..64 safe ASCII characters`);
    }
    if (seenItemIds.has(rawProduct.itemId)) throw new VkCatalogError(`${label}.itemId is duplicated`);
    seenItemIds.add(rawProduct.itemId);
    const title = assertSafeTitle(rawProduct.title, `${label}.title`);
    const description = assertSafeDescription(rawProduct.description, `${label}.description`);
    let titles: Readonly<Record<string, string>> = {};
    if (rawProduct.titles !== undefined) {
      if (!isRecord(rawProduct.titles)) throw new VkCatalogError(`${label}.titles must be an object`);
      const normalizedTitles: Record<string, string> = {};
      for (const [locale, localizedTitle] of Object.entries(rawProduct.titles)) {
        if (!LOCALE_PATTERN.test(locale)) throw new VkCatalogError(`${label}.titles has invalid locale`);
        normalizedTitles[locale] = assertSafeTitle(localizedTitle, `${label}.titles.${locale}`);
      }
      titles = normalizedTitles;
    }
    const price = rawProduct.price;
    if (
      typeof price !== 'number' ||
      !Number.isSafeInteger(price) ||
      price <= 0 ||
      price > VK_PAYMENTS_MAX_PRICE
    ) {
      throw new VkCatalogError(`${label}.price must be an integer in 1..${VK_PAYMENTS_MAX_PRICE}`);
    }
    const discount = rawProduct.discount ?? 0;
    if (
      typeof discount !== 'number' ||
      !Number.isSafeInteger(discount) ||
      discount < 0 ||
      discount > 1000 ||
      (discount > 0 && discount >= price)
    ) {
      throw new VkCatalogError(`${label}.discount must be 0 or 1..1000 and less than price`);
    }
    let expiration: number | undefined;
    if (rawProduct.expiration !== undefined) {
      if (
        typeof rawProduct.expiration !== 'number' ||
        !Number.isSafeInteger(rawProduct.expiration) ||
        rawProduct.expiration < 0 ||
        rawProduct.expiration > VK_PAYMENTS_MAX_EXPIRATION_SECONDS
      ) {
        throw new VkCatalogError(
          `${label}.expiration must be 0..${VK_PAYMENTS_MAX_EXPIRATION_SECONDS} seconds`,
        );
      }
      if (rawProduct.expiration > 0) expiration = rawProduct.expiration;
    }
    let photoUrl: string | undefined;
    if (rawProduct.photoUrl !== undefined) {
      if (typeof rawProduct.photoUrl !== 'string' || !isSafeHttpUrl(rawProduct.photoUrl)) {
        throw new VkCatalogError(`${label}.photoUrl must be a full http(s) URL`);
      }
      photoUrl = rawProduct.photoUrl;
    }
    if (!isRecord(rawProduct.grant)) throw new VkCatalogError(`${label}.grant must be an object`);
    const rawGrant = rawProduct.grant;
    let grant: VkGrant;
    if (rawGrant.kind === 'entitlement') {
      if (!exactKeys(rawGrant, ['kind', 'entitlementId'])) {
        throw new VkCatalogError(`${label}.grant entitlement must contain exactly kind and entitlementId`);
      }
      if (typeof rawGrant.entitlementId !== 'string' || !GRANT_KEY_PATTERN.test(rawGrant.entitlementId)) {
        throw new VkCatalogError(`${label}.grant.entitlementId must be 1..64 safe ASCII characters`);
      }
      grant = { kind: 'entitlement', entitlementId: rawGrant.entitlementId };
    } else if (rawGrant.kind === 'premium_currency') {
      if (!exactKeys(rawGrant, ['kind', 'amount'])) {
        throw new VkCatalogError(`${label}.grant premium_currency must contain exactly kind and amount`);
      }
      const amount = rawGrant.amount;
      if (
        typeof amount !== 'number' ||
        !Number.isSafeInteger(amount) ||
        amount <= 0 ||
        amount > VK_PAYMENTS_MAX_PRICE
      ) {
        throw new VkCatalogError(`${label}.grant.amount must be a positive safe integer`);
      }
      grant = { kind: 'premium_currency', amount };
    } else {
      throw new VkCatalogError(`${label}.grant.kind must be "entitlement" or "premium_currency"`);
    }
    products.push({
      itemId: rawProduct.itemId,
      title,
      ...(description !== undefined ? { description } : {}),
      titles,
      ...(photoUrl !== undefined ? { photoUrl } : {}),
      price,
      discount,
      ...(expiration !== undefined ? { expiration } : {}),
      grant,
    });
  }
  return {
    version: 1,
    currency: VK_PAYMENTS_CURRENCY,
    products,
  };
}

function publicVkGrant(grant: unknown): VkGrant {
  if (!isRecord(grant)) {
    throw new VkCatalogError('VK payments catalog contains an invalid grant');
  }
  if (grant.kind === 'entitlement') {
    if (Object.keys(grant).length !== 2 || !Object.hasOwn(grant, 'entitlementId')) {
      throw new VkCatalogError('VK payments catalog contains an invalid entitlement grant');
    }
    const entitlementId = grant.entitlementId;
    if (typeof entitlementId !== 'string' || !GRANT_KEY_PATTERN.test(entitlementId)) {
      throw new VkCatalogError('VK payments catalog contains an invalid entitlement grant');
    }
    return { kind: 'entitlement', entitlementId };
  }
  if (grant.kind === 'premium_currency') {
    if (Object.keys(grant).length !== 2 || !Object.hasOwn(grant, 'amount')) {
      throw new VkCatalogError('VK payments catalog contains an invalid premium_currency grant');
    }
    const amount = grant.amount;
    if (
      typeof amount !== 'number' ||
      !Number.isSafeInteger(amount) ||
      amount <= 0 ||
      amount > VK_PAYMENTS_MAX_PRICE
    ) {
      throw new VkCatalogError('VK payments catalog contains an invalid premium_currency grant');
    }
    return { kind: 'premium_currency', amount };
  }
  throw new VkCatalogError('VK payments catalog contains an unsupported grant kind');
}

/**
 * Projects the server-validated catalog into the public live catalog response.
 * Internal localization map/file paths/secrets are never included; grant kinds
 * are re-checked so a hand-built invalid catalog cannot leak through.
 */
export function getVkPublicCatalog(catalog: VkPaymentsCatalog): VkPublicCatalog {
  if (!isRecord(catalog) || catalog.version !== 1 || catalog.currency !== VK_PAYMENTS_CURRENCY) {
    throw new VkCatalogError('VK payments catalog is invalid');
  }
  if (!Array.isArray(catalog.products)) throw new VkCatalogError('VK payments catalog products are invalid');
  const products: VkPublicCatalogProduct[] = [];
  const seen = new Set<string>();
  for (const [index, product] of catalog.products.entries()) {
    const label = `products[${index}]`;
    if (!isRecord(product)) throw new VkCatalogError(`${label} is invalid`);
    if (
      typeof product.itemId !== 'string' ||
      !ITEM_ID_PATTERN.test(product.itemId) ||
      seen.has(product.itemId)
    ) {
      throw new VkCatalogError(`${label}.itemId is invalid or duplicated`);
    }
    seen.add(product.itemId);
    const title = assertSafeTitle(product.title, `${label}.title`);
    const description = assertSafeDescription(product.description, `${label}.description`);
    if (
      typeof product.price !== 'number' ||
      !Number.isSafeInteger(product.price) ||
      product.price <= 0 ||
      product.price > VK_PAYMENTS_MAX_PRICE
    ) {
      throw new VkCatalogError(`${label}.price is invalid`);
    }
    if (
      typeof product.discount !== 'number' ||
      !Number.isSafeInteger(product.discount) ||
      product.discount < 0 ||
      product.discount > 1000 ||
      (product.discount > 0 && product.discount >= product.price)
    ) {
      throw new VkCatalogError(`${label}.discount is invalid`);
    }
    if (
      product.photoUrl !== undefined &&
      (typeof product.photoUrl !== 'string' || !isSafeHttpUrl(product.photoUrl))
    ) {
      throw new VkCatalogError(`${label}.photoUrl is invalid`);
    }
    if (
      product.expiration !== undefined &&
      (typeof product.expiration !== 'number' ||
        !Number.isSafeInteger(product.expiration) ||
        product.expiration <= 0 ||
        product.expiration > VK_PAYMENTS_MAX_EXPIRATION_SECONDS)
    ) {
      throw new VkCatalogError(`${label}.expiration is invalid`);
    }
    products.push({
      itemId: product.itemId,
      title,
      ...(description !== undefined ? { description } : {}),
      ...(product.photoUrl !== undefined ? { photoUrl: product.photoUrl } : {}),
      price: product.price,
      discount: product.discount,
      ...(product.expiration !== undefined ? { expiration: product.expiration } : {}),
      grant: publicVkGrant(product.grant),
    });
  }
  return { environment: 'live', currency: VK_PAYMENTS_CURRENCY, products };
}
export function loadVkPaymentsCatalogFile(path: string): VkPaymentsCatalog {
  let text: string;
  try {
    const bytes = readFileSync(path);
    if (bytes.byteLength > VK_PAYMENTS_MAX_CATALOG_BYTES) {
      throw new VkCatalogError('VK payments catalog file is too large');
    }
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch (error) {
    if (error instanceof VkCatalogError) throw error;
    throw new VkCatalogError('VK payments catalog file is unreadable');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new VkCatalogError('VK payments catalog file is not valid JSON');
  }
  return parseVkPaymentsCatalog(parsed);
}

export function getVkItemResponse(
  catalog: VkPaymentsCatalog,
  notification: VkGetItemNotification,
): VkGetItemResult | null {
  const product = catalog.products.find((candidate) => candidate.itemId === notification.item);
  if (product === undefined) return null;
  const title = product.titles[notification.lang] ?? product.title;
  return {
    item_id: product.itemId,
    title,
    price: product.price,
    discount: product.discount,
    ...(product.photoUrl !== undefined ? { photo_url: product.photoUrl } : {}),
    ...(product.expiration !== undefined ? { expiration: product.expiration } : {}),
  };
}

export function grantToOrderGrant(grant: VkGrant): VkOrderGrant {
  return grant.kind === 'entitlement'
    ? { kind: 'entitlement', key: grant.entitlementId, amount: 0 }
    : { kind: 'premium_currency', key: 'premium_currency', amount: grant.amount };
}

function sameOrderIdentity(order: VkPurchaseOrder, event: VkOrderEvent): boolean {
  return (
    order.orderId === event.orderId &&
    order.environment === event.environment &&
    order.playerId === event.playerId &&
    order.vkUserId === event.vkUserId &&
    order.itemId === event.itemId &&
    order.vkItemId === event.vkItemId &&
    order.itemTitle === event.itemTitle &&
    order.itemPhotoUrl === event.itemPhotoUrl &&
    order.itemPrice === event.itemPrice &&
    order.itemDiscount === event.itemDiscount &&
    order.amount === event.amount &&
    order.currency === event.currency
  );
}

/**
 * Pure order state machine used by both InMemory and Postgres repositories.
 *
 * A purchase is granted only on the first valid `chargeable` event for an
 * (environment, order_id). Repeated identical events are idempotent no-ops
 * returning the original order; conflicting data or a charge after a refund is
 * rejected. `refunded` transitions once and emits a single revoke effect.
 *
 * Official test-mode order ids may collide with live order ids, so environment
 * is part of the order identity. Test and live ledger rows remain segregated.
 */
export function applyVkOrder(
  existing: VkPurchaseOrder | null,
  event: VkOrderEvent,
  appOrderId: number,
  nowIso: string,
): VkOrderApplyResult {
  if (!Number.isSafeInteger(appOrderId) || appOrderId <= 0 || Number.isNaN(Date.parse(nowIso))) {
    return { ok: false, reason: 'invalid_event', message: 'order assignment or timestamp is invalid' };
  }
  if (existing === null) {
    if (event.amount !== event.itemPrice) {
      return { ok: false, reason: 'invalid_event', message: 'order amount must equal documented item_price' };
    }
    const base = {
      orderId: event.orderId,
      environment: event.environment,
      appOrderId,
      playerId: event.playerId,
      vkUserId: event.vkUserId,
      itemId: event.itemId,
      vkItemId: event.vkItemId,
      itemTitle: event.itemTitle,
      itemPhotoUrl: event.itemPhotoUrl,
      itemPrice: event.itemPrice,
      itemDiscount: event.itemDiscount,
      amount: event.amount,
      currency: event.currency,
      grant: event.grant,
      vkDate: event.vkDate,
      notificationType: event.notificationType,
      createdAt: nowIso,
      updatedAt: nowIso,
    } as const;
    if (event.status === 'chargeable') {
      return {
        ok: true,
        applied: true,
        effect: 'grant',
        result: 'charged',
        order: {
          ...base,
          status: 'chargeable',
          chargedAt: nowIso,
          refundedAt: null,
        },
      };
    }
    return {
      ok: true,
      applied: true,
      effect: 'none',
      result: 'refunded',
      order: {
        ...base,
        status: 'refunded',
        chargedAt: null,
        refundedAt: nowIso,
      },
    };
  }

  if (!sameOrderIdentity(existing, event)) {
    return {
      ok: false,
      reason: 'order_conflict',
      message: 'order parameters conflict with a previously processed notification',
    };
  }
  if (event.status === 'chargeable') {
    if (existing.status === 'refunded') {
      return {
        ok: false,
        reason: 'order_already_refunded',
        message: 'order has already been refunded',
      };
    }
    return {
      ok: true,
      applied: false,
      effect: 'none',
      result: 'duplicate_charge',
      order: existing,
    };
  }
  if (existing.status === 'refunded') {
    return {
      ok: true,
      applied: false,
      effect: 'none',
      result: 'duplicate_refund',
      order: existing,
    };
  }
  return {
    ok: true,
    applied: true,
    effect: 'revoke',
    result: 'refunded',
    order: {
      ...existing,
      status: 'refunded',
      updatedAt: nowIso,
      refundedAt: nowIso,
      notificationType: event.notificationType,
    },
  };
}

export function vkOrderSuccessResponse(order: VkPurchaseOrder): VkOrderSuccessResponse {
  return {
    response: {
      order_id: Number(order.orderId),
      app_order_id: order.appOrderId,
    },
  };
}
