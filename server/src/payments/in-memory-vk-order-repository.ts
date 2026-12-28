/**
 * In-memory VK order repository for tests/local single-process use. A mutex
 * serializes applyOrderEvent calls so concurrent duplicate notifications and
 * charge/refund races behave atomically, mirroring the Postgres repository.
 */
import {
  applyVkOrder,
  type VkOrderApplyResult,
  type VkOrderEnvironment,
  type VkOrderEvent,
  type VkOrderGrant,
  type VkPurchaseOrder,
} from './vk-payments';
import type {
  VkActiveEntitlementRecord,
  VkConfirmedCurrencyCreditRecord,
  VkEntitlementRecord,
  VkOrderEventRecord,
  VkOrderRepository,
} from './vk-order-repository';

type InternalEntitlement = {
  -readonly [K in keyof VkEntitlementRecord]: VkEntitlementRecord[K];
};

interface InternalLedgerEntry {
  readonly environment: VkOrderEnvironment;
  readonly orderId: string;
  readonly direction: 'credit' | 'debit';
  readonly playerId: string;
  readonly amount: number;
  readonly createdAt: string;
}

export interface InMemoryVkOrderRepositoryOptions {
  readonly players?: Iterable<string>;
  readonly now?: () => Date;
  readonly initialAppOrderId?: number;
}

function orderKey(environment: VkOrderEnvironment, orderId: string): string {
  return `${environment}:${orderId}`;
}

function eventKey(environment: VkOrderEnvironment, orderId: string, status: string): string {
  return `${environment}:${orderId}:${status}`;
}

function cloneOrder(order: VkPurchaseOrder): VkPurchaseOrder {
  return { ...order, grant: { ...order.grant } };
}

export class InMemoryVkOrderRepository implements VkOrderRepository {
  private readonly players: Set<string>;
  private readonly orders = new Map<string, VkPurchaseOrder>();
  private readonly events = new Map<string, VkOrderEventRecord>();
  private readonly entitlements = new Map<string, InternalEntitlement>();
  private readonly currencyLedger = new Map<string, InternalLedgerEntry>();
  private readonly now: () => Date;
  private nextAppOrderId: number;
  private tail: Promise<void> = Promise.resolve();

  constructor(options: InMemoryVkOrderRepositoryOptions = {}) {
    this.players = new Set(options.players ?? []);
    this.now = options.now ?? (() => new Date());
    const initial = options.initialAppOrderId ?? 1;
    if (!Number.isSafeInteger(initial) || initial <= 0) {
      throw new RangeError('initialAppOrderId must be a positive safe integer');
    }
    this.nextAppOrderId = initial;
  }

  /** Test/local helper: registers an internal account id such as `vk-1001`. */
  registerPlayer(playerId: string): void {
    this.players.add(playerId);
  }

  playerExists(playerId: string): Promise<boolean> {
    return Promise.resolve(this.players.has(playerId));
  }

  private async serialized<T>(operation: () => T): Promise<T> {
    const previous = this.tail;
    let release: () => void = () => undefined;
    this.tail = new Promise<void>((resolve) => {
      release = resolve;
    });
    await previous;
    try {
      return operation();
    } finally {
      release();
    }
  }

  applyOrderEvent(event: VkOrderEvent): Promise<VkOrderApplyResult> {
    return this.serialized(() => {
      const nowIso = this.now().toISOString();
      if (!this.players.has(event.playerId)) {
        return {
          ok: false,
          reason: 'unknown_player',
          message: 'player is not registered',
        } as const;
      }
      const existing = this.orders.get(orderKey(event.environment, event.orderId)) ?? null;
      const result = applyVkOrder(existing, event, this.nextAppOrderId, nowIso);
      if (!result.ok) return result;
      if (!result.applied) return result;
      if (existing === null) this.nextAppOrderId += 1;
      this.orders.set(orderKey(result.order.environment, result.order.orderId), cloneOrder(result.order));
      this.events.set(eventKey(event.environment, event.orderId, result.order.status), {
        environment: event.environment,
        orderId: event.orderId,
        status: event.status,
        notificationType: event.notificationType,
        vkDate: event.vkDate,
        receivedAt: nowIso,
      });
      if (result.effect === 'grant') this.grant(result.order, nowIso);
      if (result.effect === 'revoke') this.revoke(result.order, nowIso);
      return result;
    });
  }

  private grant(order: VkPurchaseOrder, nowIso: string): void {
    this.applyGrantLedger(order, order.grant, nowIso);
  }

  private revoke(order: VkPurchaseOrder, nowIso: string): void {
    if (order.grant.kind === 'entitlement') {
      const record = this.entitlements.get(`${order.environment}:${order.orderId}:${order.grant.key}`);
      if (record !== undefined && record.revokedAt === null) {
        record.revokedAt = nowIso;
      }
      return;
    }
    this.addCurrencyEntry(order, 'debit', order.grant.amount, nowIso);
  }

  private applyGrantLedger(order: VkPurchaseOrder, grant: VkOrderGrant, nowIso: string): void {
    if (grant.kind === 'entitlement') {
      const key = `${order.environment}:${order.orderId}:${grant.key}`;
      if (this.entitlements.has(key)) return;
      this.entitlements.set(key, {
        environment: order.environment,
        playerId: order.playerId,
        entitlementId: grant.key,
        orderId: order.orderId,
        grantedAt: nowIso,
        revokedAt: null,
      });
      return;
    }
    this.addCurrencyEntry(order, 'credit', grant.amount, nowIso);
  }

  private addCurrencyEntry(
    order: VkPurchaseOrder,
    direction: 'credit' | 'debit',
    amount: number,
    nowIso: string,
  ): void {
    const key = `${order.environment}:${order.orderId}:${direction}`;
    if (this.currencyLedger.has(key)) return;
    this.currencyLedger.set(key, {
      environment: order.environment,
      orderId: order.orderId,
      direction,
      playerId: order.playerId,
      amount,
      createdAt: nowIso,
    });
  }

  getOrder(environment: VkOrderEnvironment, orderId: string): Promise<VkPurchaseOrder | null> {
    const existing = this.orders.get(orderKey(environment, orderId));
    return Promise.resolve(existing === undefined ? null : cloneOrder(existing));
  }

  listOrderEvents(environment: VkOrderEnvironment, orderId: string): Promise<readonly VkOrderEventRecord[]> {
    const records = [...this.events.values()]
      .filter((record) => record.environment === environment && record.orderId === orderId)
      .map((record) => ({ ...record }));
    return Promise.resolve(records);
  }

  listEntitlements(
    playerId: string,
    environment: VkOrderEnvironment = 'live',
  ): Promise<readonly VkEntitlementRecord[]> {
    const records = [...this.entitlements.values()]
      .filter((record) => record.playerId === playerId && record.environment === environment)
      .map((record) => ({ ...record }));
    return Promise.resolve(records);
  }

  listOrders(
    playerId: string,
    environment: VkOrderEnvironment = 'live',
  ): Promise<readonly VkPurchaseOrder[]> {
    const orders = [...this.orders.values()]
      .filter((order) => order.playerId === playerId && order.environment === environment)
      .sort((left, right) => left.appOrderId - right.appOrderId)
      .map(cloneOrder);
    return Promise.resolve(orders);
  }

  listActiveEntitlements(
    playerId: string,
    environment: VkOrderEnvironment = 'live',
  ): Promise<readonly VkActiveEntitlementRecord[]> {
    const records: VkActiveEntitlementRecord[] = [];
    const sorted = [...this.entitlements.values()]
      .filter(
        (record) =>
          record.playerId === playerId && record.environment === environment && record.revokedAt === null,
      )
      .sort((left, right) => {
        const leftOrder = this.orders.get(orderKey(left.environment, left.orderId));
        const rightOrder = this.orders.get(orderKey(right.environment, right.orderId));
        const byOrder = (leftOrder?.appOrderId ?? 0) - (rightOrder?.appOrderId ?? 0);
        return byOrder !== 0 ? byOrder : left.entitlementId.localeCompare(right.entitlementId);
      });
    for (const record of sorted) {
      const order = this.orders.get(orderKey(record.environment, record.orderId));
      if (order === undefined) throw new Error('entitlement references a missing order');
      records.push({
        environment: record.environment,
        playerId: record.playerId,
        orderId: record.orderId,
        itemId: order.itemId,
        entitlementId: record.entitlementId,
        grantedAt: record.grantedAt,
        revokedAt: null,
      });
    }
    return Promise.resolve(records);
  }

  listConfirmedCurrencyCredits(
    playerId: string,
    environment: VkOrderEnvironment = 'live',
  ): Promise<readonly VkConfirmedCurrencyCreditRecord[]> {
    const credits = [...this.currencyLedger.values()]
      .filter(
        (entry) =>
          entry.playerId === playerId && entry.environment === environment && entry.direction === 'credit',
      )
      .sort((left, right) => {
        const leftOrder = this.orders.get(orderKey(left.environment, left.orderId));
        const rightOrder = this.orders.get(orderKey(right.environment, right.orderId));
        return (leftOrder?.appOrderId ?? 0) - (rightOrder?.appOrderId ?? 0);
      });
    const records: VkConfirmedCurrencyCreditRecord[] = [];
    for (const entry of credits) {
      const order = this.orders.get(orderKey(entry.environment, entry.orderId));
      if (order === undefined) throw new Error('currency credit references a missing order');
      if (order.status !== 'chargeable') continue;
      if (this.currencyLedger.has(`${entry.environment}:${entry.orderId}:debit`)) continue;
      records.push({
        environment: entry.environment,
        playerId: entry.playerId,
        orderId: entry.orderId,
        itemId: order.itemId,
        amount: entry.amount,
        grantedAt: entry.createdAt,
      });
    }
    return Promise.resolve(records);
  }
  getPremiumCurrencyBalance(playerId: string, environment: VkOrderEnvironment = 'live'): Promise<number> {
    let balance = 0;
    for (const entry of this.currencyLedger.values()) {
      if (entry.playerId !== playerId || entry.environment !== environment) continue;
      balance += entry.direction === 'credit' ? entry.amount : -entry.amount;
    }
    return Promise.resolve(balance);
  }
}
