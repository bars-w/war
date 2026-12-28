/**
 * Persistence port for VK Games vote orders and server-side purchase ledger.
 * All order identity is (environment, orderId): official VK docs say test-mode
 * order ids may coincide with live order ids. Implementations must make
 * applyOrderEvent atomic and idempotent; the pure state machine lives in
 * vk-payments.ts.
 */
import type {
  VkOrderApplyResult,
  VkOrderEnvironment,
  VkOrderEvent,
  VkOrderNotificationType,
  VkOrderStatus,
  VkPurchaseOrder,
} from './vk-payments';

export interface VkEntitlementRecord {
  readonly environment: VkOrderEnvironment;
  readonly playerId: string;
  readonly entitlementId: string;
  readonly orderId: string;
  readonly grantedAt: string;
  readonly revokedAt: string | null;
}

export interface VkOrderEventRecord {
  readonly environment: VkOrderEnvironment;
  readonly orderId: string;
  readonly status: VkOrderStatus;
  readonly notificationType: VkOrderNotificationType;
  readonly vkDate: number;
  readonly receivedAt: string;
}

export type DefaultVirtualEnvironment = 'live';

export interface VkOrderRepository {
  /** True only for an existing internal account (VK users are `vk-<user_id>`). */
  playerExists(playerId: string): Promise<boolean>;
  /** Atomically applies a verified, catalog-checked order notification. */
  applyOrderEvent(event: VkOrderEvent): Promise<VkOrderApplyResult>;
  getOrder(environment: VkOrderEnvironment, orderId: string): Promise<VkPurchaseOrder | null>;
  listOrderEvents(environment: VkOrderEnvironment, orderId: string): Promise<readonly VkOrderEventRecord[]>;
  /** Server-side entitlement ledger (revoked_at is set on refund), default live environment. */
  listEntitlements(
    playerId: string,
    environment?: VkOrderEnvironment,
  ): Promise<readonly VkEntitlementRecord[]>;
  /** Sum of premium-currency ledger entries (credit - debit), default live environment. */
  getPremiumCurrencyBalance(playerId: string, environment?: VkOrderEnvironment): Promise<number>;
}
