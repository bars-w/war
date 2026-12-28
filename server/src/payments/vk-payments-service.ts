/**
 * VK Games vote-payment callback service. Verifies the documented MD5
 * signature before any parsing/policy/persistence, serves get_item from the
 * server-side catalog, and treats verified order_status_change as the only
 * source of truth for orders/grants.
 *
 * Response contract follows VK docs: successful responses are `{response:...}`;
 * failures are `{error:{error_code,error_msg,critical}}` with documented codes
 * 2/10/11/20/22 and app-defined 100. No secrets, signatures or raw bodies are
 * logged or echoed.
 */
import {
  getVkItemResponse,
  getVkPublicCatalog,
  grantToOrderGrant,
  parseVkFormUrlEncoded,
  parseVkNotification,
  vkError,
  vkOrderSuccessResponse,
  verifyVkSignature,
  type VkInventoryResponse,
  type VkNotificationParams,
  type VkNotificationResponse,
  type VkOrderEvent,
  type VkPaymentsCatalog,
  type VkPublicCatalog,
} from './vk-payments';
import type { VkOrderRepository } from './vk-order-repository';

export interface VkPaymentsServiceOptions {
  readonly appId: number;
  readonly appSecret: string;
  readonly catalog: VkPaymentsCatalog;
  readonly repository: VkOrderRepository;
}

export class VkPaymentsService {
  private readonly appId: number;
  private readonly appSecret: string;
  private readonly catalog: VkPaymentsCatalog;
  private readonly repository: VkOrderRepository;

  constructor(options: VkPaymentsServiceOptions) {
    if (!Number.isSafeInteger(options.appId) || options.appId <= 0) {
      throw new RangeError('VK payments appId must be a positive safe integer');
    }
    if (typeof options.appSecret !== 'string' || options.appSecret.length === 0) {
      throw new RangeError('VK payments appSecret must not be empty');
    }
    this.appId = options.appId;
    this.appSecret = options.appSecret;
    this.catalog = options.catalog;
    this.repository = options.repository;
  }

  /** Client-safe live catalog (no titles map, file paths, signatures or secrets). */
  getPublicCatalog(): VkPublicCatalog {
    return getVkPublicCatalog(this.catalog);
  }

  /**
   * Server-confirmed live inventory for the authenticated player. Orders include
   * both chargeable and refunded rows; entitlements exclude revoked ones and
   * currency credits exclude refunded/reversed orders. Test-environment ledger
   * rows are never included. A repository failure propagates to HTTP as a
   * generic internal error without leaking details.
   */
  async getInventoryForPlayer(playerId: string): Promise<VkInventoryResponse> {
    const [orders, entitlements, currencyCredits] = await Promise.all([
      this.repository.listOrders(playerId, 'live'),
      this.repository.listActiveEntitlements(playerId, 'live'),
      this.repository.listConfirmedCurrencyCredits(playerId, 'live'),
    ]);
    return {
      playerId,
      environment: 'live',
      orders: orders.map((order) => ({
        orderId: publicOrderId(order.orderId),
        itemId: order.itemId,
        status: order.status,
        amount: order.amount,
        currency: order.currency,
        createdAt: order.createdAt,
        updatedAt: order.updatedAt,
      })),
      entitlements: entitlements.map((record) => ({
        orderId: publicOrderId(record.orderId),
        itemId: record.itemId,
        entitlementId: record.entitlementId,
        grantedAt: record.grantedAt,
      })),
      currencyCredits: currencyCredits.map((record) => ({
        orderId: publicOrderId(record.orderId),
        itemId: record.itemId,
        amount: record.amount,
        grantedAt: record.grantedAt,
      })),
    };
  }

  /**
   * Parses the raw UTF-8 form body from a VK payment notification and returns
   * the exact JSON object VK expects. Never throws for malformed/invalid
   * callback data; repository failures become non-critical VK error code 2 so
   * VK retries the same notification later.
   */
  async handleFormBody(rawBody: string): Promise<VkNotificationResponse> {
    const form = parseVkFormUrlEncoded(rawBody);
    if (!form.ok) return vkError(11, 'Invalid request parameters', true);
    return this.handleNotificationParams(form.params);
  }

  /** Verifies the VK signature, then handles already URL-decoded parameters. */
  async handleNotificationParams(params: VkNotificationParams): Promise<VkNotificationResponse> {
    if (!verifyVkSignature(params, this.appSecret)) {
      return vkError(10, 'Signature mismatch', true);
    }
    const parsed = parseVkNotification(params);
    if (!parsed.ok) {
      if (parsed.reason === 'unsupported_notification_type') {
        return vkError(100, 'Unsupported notification type', true);
      }
      if (parsed.reason === 'unsupported_site') {
        return vkError(100, 'Unsupported payment site', true);
      }
      return vkError(11, 'Invalid request parameters', true);
    }
    const notification = parsed.notification;
    if (notification.appId !== this.appId) {
      return vkError(100, 'Application mismatch', true);
    }
    if (notification.kind === 'get_item') {
      const item = getVkItemResponse(this.catalog, notification);
      if (item === null) return vkError(20, 'Item does not exist', true);
      return { response: item };
    }

    // Only the receiver gets the product; gifts are not supported in this slice.
    if (notification.userId !== notification.receiverId) {
      return vkError(100, 'Receiver mismatch', true);
    }
    const product = this.catalog.products.find((candidate) => candidate.itemId === notification.item);
    if (product === undefined) return vkError(20, 'Item does not exist', true);
    if (notification.itemPrice !== product.price || notification.itemDiscount !== product.discount) {
      return vkError(100, 'Order amount does not match catalog', true);
    }
    const playerId = `vk-${notification.userId}`;
    let playerExists: boolean;
    try {
      playerExists = await this.repository.playerExists(playerId);
    } catch {
      return vkError(2, 'Temporary server error', false);
    }
    if (!playerExists) return vkError(22, 'User does not exist', true);

    const event: VkOrderEvent = {
      orderId: notification.orderId,
      environment: notification.environment,
      playerId,
      vkUserId: notification.userId,
      itemId: product.itemId,
      vkItemId: notification.itemId,
      itemTitle: notification.itemTitle,
      itemPhotoUrl: notification.itemPhotoUrl,
      itemPrice: notification.itemPrice,
      itemDiscount: notification.itemDiscount,
      amount: notification.itemPrice,
      currency: 'VK',
      status: notification.status,
      grant: grantToOrderGrant(product.grant),
      vkDate: notification.date,
      notificationType: notification.notificationType,
    };
    let applied;
    try {
      applied = await this.repository.applyOrderEvent(event);
    } catch {
      return vkError(2, 'Temporary server error', false);
    }
    if (!applied.ok) {
      if (applied.reason === 'unknown_player') {
        return vkError(22, 'User does not exist', true);
      }
      return applied.reason === 'order_already_refunded'
        ? vkError(100, 'Order has already been refunded', true)
        : vkError(100, 'Order conflicts with a previous notification', true);
    }
    return vkOrderSuccessResponse(applied.order);
  }
}

function publicOrderId(orderId: string): number {
  if (!/^[1-9][0-9]{0,15}$/.test(orderId)) throw new Error('Stored VK order id is invalid');
  const value = Number(orderId);
  if (!Number.isSafeInteger(value)) throw new Error('Stored VK order id is not a safe integer');
  return value;
}
