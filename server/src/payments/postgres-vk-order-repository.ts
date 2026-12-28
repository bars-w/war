/**
 * PostgreSQL adapter for VK Games vote orders.
 *
 * applyOrderEvent uses one READ COMMITTED transaction:
 *   1. try INSERT ... ON CONFLICT (environment, order_id) DO NOTHING to claim
 *      a brand-new order; a unique-race loser rolls back and re-reads;
 *   2. existing orders are read with SELECT ... FOR UPDATE, then the shared
 *      pure `applyVkOrder` state machine decides duplicate/conflict/transition;
 *   3. applied transitions write the order row, the per-status event row, and
 *      exactly one entitlement/ledger grant or reversal, then COMMIT.
 * Any infrastructure failure rolls back the whole transaction and propagates
 * so the service can answer VK with a retryable error code 2.
 *
 * The pg-mem harness used by tests serializes transactions with an exclusive
 * mutex; this validates SQL/control flow/rollback but is not a real Postgres
 * concurrency or performance test.
 */
import type { QueryResultRow } from 'pg';

import type { PgPool, PgTransactionalClient } from '../postgres-rating-repository';
import {
  applyVkOrder,
  type VkOrderApplyResult,
  type VkOrderEnvironment,
  type VkOrderEvent,
  type VkOrderNotificationType,
  type VkOrderStatus,
  type VkPurchaseOrder,
} from './vk-payments';
import type {
  VkActiveEntitlementRecord,
  VkConfirmedCurrencyCreditRecord,
  VkEntitlementRecord,
  VkOrderEventRecord,
  VkOrderRepository,
} from './vk-order-repository';

interface VkOrderRow extends QueryResultRow {
  app_order_id: number | string;
  environment: string;
  order_id: string;
  player_id: string;
  vk_user_id: string;
  item_id: string;
  vk_item_id: string;
  item_title: string;
  item_photo_url: string;
  item_price: number | string;
  item_discount: number | string;
  amount: number | string;
  currency: string;
  status: string;
  grant_kind: string;
  grant_key: string;
  grant_amount: number | string;
  vk_date: number | string;
  notification_type: string;
  created_at: Date | string;
  updated_at: Date | string;
  charged_at: Date | string | null;
  refunded_at: Date | string | null;
}

interface InsertedOrderRow extends QueryResultRow {
  app_order_id: number | string;
}

interface EventRow extends QueryResultRow {
  environment: string;
  order_id: string;
  status: string;
  notification_type: string;
  vk_date: number | string;
  received_at: Date | string;
}

interface EntitlementRow extends QueryResultRow {
  environment: string;
  order_id: string;
  player_id: string;
  entitlement_id: string;
  granted_at: Date | string;
  revoked_at: Date | string | null;
}

interface BalanceRow extends QueryResultRow {
  balance: number | string;
}

interface ActiveEntitlementRow extends QueryResultRow {
  environment: string;
  order_id: string;
  player_id: string;
  item_id: string;
  entitlement_id: string;
  granted_at: Date | string;
}

interface ConfirmedCreditRow extends QueryResultRow {
  environment: string;
  order_id: string;
  player_id: string;
  item_id: string;
  amount: number | string;
  granted_at: Date | string;
}

interface PlayerRow extends QueryResultRow {
  player_id: string;
}

const ORDER_COLUMNS = `app_order_id, environment, order_id, player_id, vk_user_id, item_id, vk_item_id,
  item_title, item_photo_url, item_price, item_discount, amount, currency, status,
  grant_kind, grant_key, grant_amount, vk_date, notification_type, created_at, updated_at,
  charged_at, refunded_at`;

const SELECT_ORDER_SQL = `SELECT ${ORDER_COLUMNS} FROM server_purchase_orders
  WHERE environment = $1 AND order_id = $2`;
const SELECT_ORDER_FOR_UPDATE_SQL = `${SELECT_ORDER_SQL} FOR UPDATE`;

const INSERT_ORDER_SQL = `INSERT INTO server_purchase_orders (
  environment, order_id, player_id, vk_user_id, item_id, vk_item_id, item_title, item_photo_url,
  item_price, item_discount, amount, currency, status, grant_kind, grant_key, grant_amount,
  vk_date, notification_type, created_at, updated_at, charged_at, refunded_at
) VALUES (
  $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22
)
ON CONFLICT (environment, order_id) DO NOTHING
RETURNING app_order_id`;

const UPDATE_ORDER_SQL = `UPDATE server_purchase_orders
  SET status = $3, notification_type = $4, updated_at = $5, charged_at = $6, refunded_at = $7
  WHERE environment = $1 AND order_id = $2
  RETURNING app_order_id`;

const INSERT_EVENT_SQL = `INSERT INTO server_purchase_order_events (
  environment, order_id, status, notification_type, vk_date, received_at
) VALUES ($1, $2, $3, $4, $5, $6)
ON CONFLICT (environment, order_id, status) DO NOTHING`;

const INSERT_ENTITLEMENT_SQL = `INSERT INTO server_entitlements (
  environment, order_id, player_id, entitlement_id, granted_at, revoked_at
) VALUES ($1, $2, $3, $4, $5, NULL)
ON CONFLICT (environment, order_id, entitlement_id) DO NOTHING`;

const REVOKE_ENTITLEMENT_SQL = `UPDATE server_entitlements
  SET revoked_at = $4
  WHERE environment = $1 AND order_id = $2 AND entitlement_id = $3 AND revoked_at IS NULL`;

const INSERT_CURRENCY_SQL = `INSERT INTO server_currency_ledger (
  environment, order_id, direction, player_id, currency, amount, created_at
) VALUES ($1, $2, $3, $4, 'premium_currency', $5, $6)
ON CONFLICT (environment, order_id, direction) DO NOTHING`;

const SELECT_EVENTS_SQL = `SELECT environment, order_id, status, notification_type, vk_date, received_at
  FROM server_purchase_order_events
  WHERE environment = $1 AND order_id = $2
  ORDER BY received_at, status`;

const SELECT_ENTITLEMENTS_SQL = `SELECT environment, order_id, player_id, entitlement_id, granted_at, revoked_at
  FROM server_entitlements
  WHERE player_id = $1 AND environment = $2
  ORDER BY granted_at, order_id, entitlement_id`;

const SELECT_BALANCE_SQL = `SELECT COALESCE(SUM(CASE WHEN direction = 'credit' THEN amount ELSE -amount END), 0) AS balance
  FROM server_currency_ledger
  WHERE player_id = $1 AND environment = $2`;

const SELECT_PLAYER_ORDERS_SQL = `SELECT ${ORDER_COLUMNS} FROM server_purchase_orders
  WHERE player_id = $1 AND environment = $2
  ORDER BY app_order_id ASC`;

const SELECT_ACTIVE_ENTITLEMENTS_SQL = `SELECT e.environment, e.order_id, e.player_id, e.entitlement_id, e.granted_at, o.item_id
  FROM server_entitlements e
  JOIN server_purchase_orders o ON o.environment = e.environment AND o.order_id = e.order_id
  WHERE e.player_id = $1 AND e.environment = $2 AND e.revoked_at IS NULL
  ORDER BY o.app_order_id ASC, e.entitlement_id ASC`;

const SELECT_CONFIRMED_CREDITS_SQL = `SELECT l.environment, l.order_id, l.player_id, l.amount, l.created_at AS granted_at, o.item_id
  FROM server_currency_ledger l
  JOIN server_purchase_orders o ON o.environment = l.environment AND o.order_id = l.order_id
  LEFT JOIN server_currency_ledger d
    ON d.environment = l.environment AND d.order_id = l.order_id AND d.direction = 'debit'
  WHERE l.player_id = $1 AND l.environment = $2
    AND l.currency = 'premium_currency' AND l.direction = 'credit'
    AND o.status = 'chargeable'
    AND d.order_id IS NULL
  ORDER BY o.app_order_id ASC`;

const MAX_TRANSACTION_ATTEMPTS = 3;

export interface PostgresVkOrderRepositoryOptions {
  readonly now?: () => Date;
}

function toNumber(value: number | string, label: string): number {
  const parsed = typeof value === 'number' ? value : Number(value);
  if (!Number.isSafeInteger(parsed)) throw new Error(`${label}: invalid stored integer`);
  return parsed;
}

function toIso(value: Date | string, label: string): string {
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) throw new Error(`${label}: invalid stored timestamp`);
  return date.toISOString();
}

function toNullableIso(value: Date | string | null, label: string): string | null {
  return value === null ? null : toIso(value, label);
}

function isOrderEnvironment(value: string): value is VkOrderEnvironment {
  return value === 'live' || value === 'test';
}

function isOrderStatus(value: string): value is VkOrderStatus {
  return value === 'chargeable' || value === 'refunded';
}

function isOrderNotificationType(value: string): value is VkOrderNotificationType {
  return value === 'order_status_change' || value === 'order_status_change_test';
}

function rowToOrder(row: VkOrderRow): VkPurchaseOrder {
  if (!isOrderEnvironment(row.environment))
    throw new Error('server_purchase_orders.environment: invalid value');
  if (!isOrderStatus(row.status)) throw new Error('server_purchase_orders.status: invalid value');
  if (!isOrderNotificationType(row.notification_type)) {
    throw new Error('server_purchase_orders.notification_type: invalid value');
  }
  if (row.currency !== 'VK') throw new Error('server_purchase_orders.currency: invalid value');
  if (row.grant_kind !== 'entitlement' && row.grant_kind !== 'premium_currency') {
    throw new Error('server_purchase_orders.grant_kind: invalid value');
  }
  return {
    orderId: row.order_id,
    environment: row.environment,
    appOrderId: toNumber(row.app_order_id, 'server_purchase_orders.app_order_id'),
    playerId: row.player_id,
    vkUserId: row.vk_user_id,
    itemId: row.item_id,
    vkItemId: row.vk_item_id,
    itemTitle: row.item_title,
    itemPhotoUrl: row.item_photo_url,
    itemPrice: toNumber(row.item_price, 'server_purchase_orders.item_price'),
    itemDiscount: toNumber(row.item_discount, 'server_purchase_orders.item_discount'),
    amount: toNumber(row.amount, 'server_purchase_orders.amount'),
    currency: 'VK',
    status: row.status,
    grant: {
      kind: row.grant_kind,
      key: row.grant_key,
      amount: toNumber(row.grant_amount, 'server_purchase_orders.grant_amount'),
    },
    vkDate: toNumber(row.vk_date, 'server_purchase_orders.vk_date'),
    notificationType: row.notification_type,
    createdAt: toIso(row.created_at, 'server_purchase_orders.created_at'),
    updatedAt: toIso(row.updated_at, 'server_purchase_orders.updated_at'),
    chargedAt: toNullableIso(row.charged_at, 'server_purchase_orders.charged_at'),
    refundedAt: toNullableIso(row.refunded_at, 'server_purchase_orders.refunded_at'),
  };
}

function orderInsertValues(order: VkPurchaseOrder): unknown[] {
  return [
    order.environment,
    order.orderId,
    order.playerId,
    order.vkUserId,
    order.itemId,
    order.vkItemId,
    order.itemTitle,
    order.itemPhotoUrl,
    order.itemPrice,
    order.itemDiscount,
    order.amount,
    order.currency,
    order.status,
    order.grant.kind,
    order.grant.key,
    order.grant.amount,
    order.vkDate,
    order.notificationType,
    order.createdAt,
    order.updatedAt,
    order.chargedAt,
    order.refundedAt,
  ];
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === '23505';
}

export class PostgresVkOrderRepository implements VkOrderRepository {
  private readonly now: () => Date;

  constructor(
    private readonly pool: PgPool,
    options: PostgresVkOrderRepositoryOptions = {},
  ) {
    this.now = options.now ?? (() => new Date());
  }

  private currentIso(): string {
    const date = this.now();
    if (!(date instanceof Date) || !Number.isFinite(date.getTime())) {
      throw new RangeError('VK order clock returned an invalid Date');
    }
    return date.toISOString();
  }

  async playerExists(playerId: string): Promise<boolean> {
    const result = await this.pool.query<PlayerRow>(
      'SELECT player_id FROM auth_accounts WHERE player_id = $1',
      [playerId],
    );
    return result.rows.length > 0;
  }

  async getOrder(environment: VkOrderEnvironment, orderId: string): Promise<VkPurchaseOrder | null> {
    const result = await this.pool.query<VkOrderRow>(SELECT_ORDER_SQL, [environment, orderId]);
    const row = result.rows[0];
    return row === undefined ? null : rowToOrder(row);
  }

  async listOrderEvents(
    environment: VkOrderEnvironment,
    orderId: string,
  ): Promise<readonly VkOrderEventRecord[]> {
    const result = await this.pool.query<EventRow>(SELECT_EVENTS_SQL, [environment, orderId]);
    return result.rows.map((row) => {
      if (!isOrderEnvironment(row.environment)) throw new Error('event.environment: invalid value');
      if (!isOrderStatus(row.status)) throw new Error('event.status: invalid value');
      if (!isOrderNotificationType(row.notification_type)) {
        throw new Error('event.notification_type: invalid value');
      }
      return {
        environment: row.environment,
        orderId: row.order_id,
        status: row.status,
        notificationType: row.notification_type,
        vkDate: toNumber(row.vk_date, 'event.vk_date'),
        receivedAt: toIso(row.received_at, 'event.received_at'),
      };
    });
  }

  async listEntitlements(
    playerId: string,
    environment: VkOrderEnvironment = 'live',
  ): Promise<readonly VkEntitlementRecord[]> {
    const result = await this.pool.query<EntitlementRow>(SELECT_ENTITLEMENTS_SQL, [playerId, environment]);
    return result.rows.map((row) => {
      if (!isOrderEnvironment(row.environment)) throw new Error('entitlement.environment: invalid value');
      return {
        environment: row.environment,
        playerId: row.player_id,
        entitlementId: row.entitlement_id,
        orderId: row.order_id,
        grantedAt: toIso(row.granted_at, 'entitlement.granted_at'),
        revokedAt: toNullableIso(row.revoked_at, 'entitlement.revoked_at'),
      };
    });
  }

  async listOrders(
    playerId: string,
    environment: VkOrderEnvironment = 'live',
  ): Promise<readonly VkPurchaseOrder[]> {
    const result = await this.pool.query<VkOrderRow>(SELECT_PLAYER_ORDERS_SQL, [playerId, environment]);
    return result.rows.map(rowToOrder);
  }

  async listActiveEntitlements(
    playerId: string,
    environment: VkOrderEnvironment = 'live',
  ): Promise<readonly VkActiveEntitlementRecord[]> {
    const result = await this.pool.query<ActiveEntitlementRow>(SELECT_ACTIVE_ENTITLEMENTS_SQL, [
      playerId,
      environment,
    ]);
    return result.rows.map((row) => {
      if (!isOrderEnvironment(row.environment)) throw new Error('entitlement.environment: invalid value');
      return {
        environment: row.environment,
        playerId: row.player_id,
        orderId: row.order_id,
        itemId: row.item_id,
        entitlementId: row.entitlement_id,
        grantedAt: toIso(row.granted_at, 'entitlement.granted_at'),
        revokedAt: null,
      };
    });
  }

  async listConfirmedCurrencyCredits(
    playerId: string,
    environment: VkOrderEnvironment = 'live',
  ): Promise<readonly VkConfirmedCurrencyCreditRecord[]> {
    const result = await this.pool.query<ConfirmedCreditRow>(SELECT_CONFIRMED_CREDITS_SQL, [
      playerId,
      environment,
    ]);
    return result.rows.map((row) => {
      if (!isOrderEnvironment(row.environment)) throw new Error('credit.environment: invalid value');
      return {
        environment: row.environment,
        playerId: row.player_id,
        orderId: row.order_id,
        itemId: row.item_id,
        amount: toNumber(row.amount, 'server_currency_ledger.amount'),
        grantedAt: toIso(row.granted_at, 'server_currency_ledger.created_at'),
      };
    });
  }
  async getPremiumCurrencyBalance(
    playerId: string,
    environment: VkOrderEnvironment = 'live',
  ): Promise<number> {
    const result = await this.pool.query<BalanceRow>(SELECT_BALANCE_SQL, [playerId, environment]);
    const row = result.rows[0];
    if (row === undefined) return 0;
    const balance = typeof row.balance === 'number' ? row.balance : Number(row.balance);
    if (!Number.isSafeInteger(balance)) throw new Error('currency ledger balance is not a safe integer');
    return balance;
  }

  async applyOrderEvent(event: VkOrderEvent): Promise<VkOrderApplyResult> {
    for (let attempt = 0; attempt < MAX_TRANSACTION_ATTEMPTS; attempt += 1) {
      const client = await this.pool.connect();
      let transactionOpen = false;
      try {
        await client.query('BEGIN ISOLATION LEVEL READ COMMITTED');
        transactionOpen = true;
        const nowIso = this.currentIso();
        const player = await client.query<PlayerRow>(
          'SELECT player_id FROM auth_accounts WHERE player_id = $1',
          [event.playerId],
        );
        if (player.rows.length === 0) {
          await client.query('ROLLBACK');
          transactionOpen = false;
          return { ok: false, reason: 'unknown_player', message: 'player is not registered' };
        }

        // Check the existing order first. This avoids relying on RETURNING
        // behavior for INSERT ... ON CONFLICT DO NOTHING in pg-mem (which can
        // return the conflicting row instead of zero rows on some versions).
        const existingRows = await client.query<VkOrderRow>(SELECT_ORDER_FOR_UPDATE_SQL, [
          event.environment,
          event.orderId,
        ]);
        const existingRow = existingRows.rows[0];
        if (existingRow !== undefined) {
          const transition = applyVkOrder(rowToOrder(existingRow), event, 1, nowIso);
          if (!transition.ok) {
            await client.query('ROLLBACK');
            transactionOpen = false;
            return transition;
          }
          if (!transition.applied) {
            await client.query('ROLLBACK');
            transactionOpen = false;
            return transition;
          }
          const updatedOrder = transition.order;
          const updated = await client.query<InsertedOrderRow>(UPDATE_ORDER_SQL, [
            updatedOrder.environment,
            updatedOrder.orderId,
            updatedOrder.status,
            updatedOrder.notificationType,
            updatedOrder.updatedAt,
            updatedOrder.chargedAt,
            updatedOrder.refundedAt,
          ]);
          if (updated.rows.length !== 1) {
            throw new Error('server_purchase_orders: order update did not affect one row');
          }
          await this.insertEvent(client, event, nowIso);
          if (transition.effect === 'revoke') await this.revokeOrder(client, updatedOrder, nowIso);
          await client.query('COMMIT');
          transactionOpen = false;
          return transition;
        }

        const creation = applyVkOrder(null, event, 1, nowIso);
        if (!creation.ok) {
          await client.query('ROLLBACK');
          transactionOpen = false;
          return creation;
        }
        const inserted = await client.query<InsertedOrderRow>(
          INSERT_ORDER_SQL,
          orderInsertValues(creation.order),
        );
        const insertedRow = inserted.rows[0];
        if (insertedRow === undefined) {
          // A concurrent transaction committed the same (environment, order_id)
          // between our SELECT and INSERT; roll back and re-read it.
          await client.query('ROLLBACK');
          transactionOpen = false;
          continue;
        }
        const appOrderId = toNumber(insertedRow.app_order_id, 'server_purchase_orders.app_order_id');
        const order: VkPurchaseOrder = { ...creation.order, appOrderId };
        await this.insertEvent(client, event, nowIso);
        if (creation.effect === 'grant') await this.grantOrder(client, order, nowIso);
        await client.query('COMMIT');
        transactionOpen = false;
        return {
          ok: true,
          applied: true,
          effect: creation.effect,
          result: creation.result,
          order,
        };
      } catch (error) {
        if (transactionOpen) {
          try {
            await client.query('ROLLBACK');
          } catch (rollbackError) {
            throw new AggregateError(
              [rollbackError, error],
              'VK order transaction failed and ROLLBACK also failed',
              { cause: rollbackError },
            );
          }
        }
        if (attempt + 1 < MAX_TRANSACTION_ATTEMPTS && isUniqueViolation(error)) continue;
        throw error;
      } finally {
        client.release();
      }
    }
    throw new Error('VK order transaction retries exhausted');
  }

  private async insertEvent(
    client: PgTransactionalClient,
    event: VkOrderEvent,
    nowIso: string,
  ): Promise<void> {
    await client.query(INSERT_EVENT_SQL, [
      event.environment,
      event.orderId,
      event.status,
      event.notificationType,
      event.vkDate,
      nowIso,
    ]);
  }

  private async grantOrder(
    client: PgTransactionalClient,
    order: VkPurchaseOrder,
    nowIso: string,
  ): Promise<void> {
    if (order.grant.kind === 'entitlement') {
      await client.query(INSERT_ENTITLEMENT_SQL, [
        order.environment,
        order.orderId,
        order.playerId,
        order.grant.key,
        nowIso,
      ]);
      return;
    }
    await this.insertCurrencyEntry(client, order, 'credit', order.grant.amount, nowIso);
  }

  private async revokeOrder(
    client: PgTransactionalClient,
    order: VkPurchaseOrder,
    nowIso: string,
  ): Promise<void> {
    if (order.grant.kind === 'entitlement') {
      await client.query(REVOKE_ENTITLEMENT_SQL, [order.environment, order.orderId, order.grant.key, nowIso]);
      return;
    }
    await this.insertCurrencyEntry(client, order, 'debit', order.grant.amount, nowIso);
  }

  private async insertCurrencyEntry(
    client: PgTransactionalClient,
    order: VkPurchaseOrder,
    direction: 'credit' | 'debit',
    amount: number,
    nowIso: string,
  ): Promise<void> {
    await client.query(INSERT_CURRENCY_SQL, [
      order.environment,
      order.orderId,
      direction,
      order.playerId,
      amount,
      nowIso,
    ]);
  }
}
