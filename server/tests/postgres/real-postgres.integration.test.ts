/**
 * Opt-in integration tests against a real PostgreSQL server (not pg-mem).
 *
 * Run with a disposable database (the suite resets schema public and applies
 * the real SQL migrations):
 *   REAL_POSTGRES_DATABASE_URL=postgres://postgres@127.0.0.1:55432/war_real_test \
 *     npm --prefix server test -- tests/postgres/real-postgres.integration.test.ts
 *
 * Without REAL_POSTGRES_DATABASE_URL the whole file is skipped, so normal
 * `npm --prefix server run check` remains database-free.
 */
import { createHash } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { VerifiedVkLaunchParams } from '../../src/auth/vk-launch-params';
import { AuthService } from '../../src/auth/auth-service';
import { PostgresAuthRepository } from '../../src/auth/postgres-auth-repository';
import { startServer } from '../../src/main';
import { InMemoryVkOrderRepository } from '../../src/payments/in-memory-vk-order-repository';
import { PostgresVkOrderRepository } from '../../src/payments/postgres-vk-order-repository';
import {
  loadVkPaymentsCatalogFile,
  type VkNotificationResponse,
  type VkPaymentsCatalog,
} from '../../src/payments/vk-payments';
import { VkPaymentsService } from '../../src/payments/vk-payments-service';
import { PostgresRatingRepository, type PgPool } from '../../src/postgres-rating-repository';
import type { RatingLedgerMatchRequest } from '../../../src/features/rating/rating-ledger';
import { WsTestClient, type JsonObject } from '../helpers/ws-test-client';
import {
  REAL_POSTGRES_DATABASE_URL,
  createRealPgPool,
  reapplyRealMigrations,
  realPgTableNames,
  resetAndApplyRealMigrations,
} from '../helpers/real-postgres';

const describeReal = REAL_POSTGRES_DATABASE_URL === null ? describe.skip : describe;

const APP_ID = 12_345_678;
const SECRET = 'real-pg-vk-payments-test-secret';
const ORIGIN = 'http://127.0.0.1:4173';

type RealPool = ReturnType<typeof createRealPgPool>;
let pool: RealPool;
let authService: AuthService;
let ratingRepo: PostgresRatingRepository;
let vkRepo: PostgresVkOrderRepository;
let vkService: VkPaymentsService;
let catalog: VkPaymentsCatalog;
let migrationInfo: Awaited<ReturnType<typeof resetAndApplyRealMigrations>>;
let sequence = 0;

function nextSeq(): number {
  sequence += 1;
  return sequence;
}

function nextVkUserId(): number {
  return 810_000_000 + nextSeq();
}

function nextOrderId(): number {
  return 8_100_000_000 + nextSeq();
}

function nextMatchId(): string {
  return `real-pg-match-${nextSeq()}`;
}

function nextPlayerId(): string {
  return `real-pg-player-${nextSeq()}`;
}

function vkLaunch(vkUserId: number): VerifiedVkLaunchParams {
  return {
    vk_user_id: vkUserId,
    vk_app_id: APP_ID,
    vk_ts: null,
    vk_platform: null,
    vk_language: null,
    params: {},
  };
}

async function newVkUser(): Promise<{
  readonly vkUserId: number;
  readonly playerId: string;
  readonly token: string;
}> {
  const vkUserId = nextVkUserId();
  const session = await authService.signInVk(vkLaunch(vkUserId));
  return { vkUserId, playerId: session.playerId, token: session.token };
}

function signedForm(params: Record<string, string>): string {
  const keys = Object.keys(params)
    .filter((key) => key !== 'sig')
    .sort();
  let payload = '';
  for (const key of keys) payload += `${key}=${params[key]}`;
  const sig = createHash('md5')
    .update(payload + SECRET, 'utf8')
    .digest('hex');
  return new URLSearchParams({ ...params, sig }).toString();
}

function orderParams(
  itemId: string,
  vkUserId: number,
  orderId: number,
  overrides: Record<string, string> = {},
): Record<string, string> {
  const product = catalog.products.find((candidate) => candidate.itemId === itemId);
  if (product === undefined) throw new Error(`missing catalog product ${itemId}`);
  return {
    app_id: String(APP_ID),
    date: '1798416000',
    item: product.itemId,
    item_discount: String(product.discount),
    item_id: `vk-item-${orderId}`,
    item_photo_url: product.photoUrl ?? 'https://cdn.example.test/item.png',
    item_price: String(product.price),
    item_title: product.title,
    notification_type: 'order_status_change',
    order_id: String(orderId),
    receiver_id: String(vkUserId),
    status: 'chargeable',
    user_id: String(vkUserId),
    version: '5.132',
    ...overrides,
  };
}

async function charge(
  itemId: string,
  vkUserId: number,
  orderId: number,
  overrides: Record<string, string> = {},
): Promise<VkNotificationResponse> {
  return vkService.handleFormBody(signedForm(orderParams(itemId, vkUserId, orderId, overrides)));
}

function expectOrderResponse(response: VkNotificationResponse): { order_id: number; app_order_id: number } {
  if (!('response' in response) || !('app_order_id' in response.response)) {
    throw new Error(`expected order success response, got ${JSON.stringify(response)}`);
  }
  return { order_id: response.response.order_id, app_order_id: response.response.app_order_id };
}

async function dbCount(sql: string, params: unknown[] = []): Promise<number> {
  const result = await pool.query<{ count: number }>(sql, params);
  return result.rows[0]?.count ?? 0;
}

function ratingRequest(
  matchId: string,
  playerA: string,
  playerB: string,
  outcome: 'A' | 'B' | 'draw' = 'A',
): RatingLedgerMatchRequest {
  return {
    matchId,
    rulesetVersion: 1,
    players: { a: playerA, b: playerB },
    outcome,
    rated: true,
  };
}

function responseWithoutAppOrderId(response: VkNotificationResponse): unknown {
  if ('response' in response && 'app_order_id' in response.response) {
    return { response: { order_id: response.response.order_id } };
  }
  return response;
}

function asRecord(value: unknown): JsonObject {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('expected JSON object');
  }
  return value as JsonObject;
}

function stringField(record: JsonObject, key: string): string {
  const value = record[key];
  if (typeof value !== 'string') throw new Error(`expected string field ${key}`);
  return value;
}

async function jsonResponse(response: Response): Promise<JsonObject> {
  return asRecord(await response.json());
}

async function postJson(url: string, body: unknown, headers: Record<string, string> = {}): Promise<Response> {
  return fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
}

const DUEL_REQUEST = { mode: 'duel', rulesetVersion: '1', inputClass: 'keyboard_mouse' } as const;

/** Wraps a real pg pool and fails matching client queries once; used to prove real ROLLBACK behavior. */
function failingRealPool(
  source: ReturnType<typeof createRealPgPool>,
  shouldFail: (sql: string, clientQueryNumber: number) => boolean,
): PgPool {
  let clientQueries = 0;
  return {
    async query(text: string, values?: unknown[]) {
      return source.query(text, values);
    },
    async connect() {
      const client = await source.connect();
      return {
        async query(text: string, values?: unknown[]) {
          clientQueries += 1;
          if (shouldFail(text, clientQueries)) throw new Error('injected real-PostgreSQL failure');
          return client.query(text, values);
        },
        release() {
          client.release();
        },
      };
    },
  };
}

describeReal('real PostgreSQL integration (opt-in)', () => {
  beforeAll(async () => {
    if (REAL_POSTGRES_DATABASE_URL === null) throw new Error('REAL_POSTGRES_DATABASE_URL is required');
    pool = createRealPgPool(REAL_POSTGRES_DATABASE_URL, 16);
    migrationInfo = await resetAndApplyRealMigrations(pool);
    catalog = loadVkPaymentsCatalogFile('config/vk-payments-catalog.example.json');
    ratingRepo = new PostgresRatingRepository(pool);
    vkRepo = new PostgresVkOrderRepository(pool);
    authService = new AuthService(new PostgresAuthRepository(pool), ratingRepo);
    vkService = new VkPaymentsService({
      appId: APP_ID,
      appSecret: SECRET,
      catalog,
      repository: vkRepo,
    });
  }, 30_000);

  afterAll(async () => {
    if (pool !== undefined) await pool.end();
  });

  it('applies migrations 0001..0003 on a clean real PostgreSQL database and re-applies them idempotently', async () => {
    expect(migrationInfo.version).toMatch(/^17\.12$/);
    expect(migrationInfo.files).toEqual([
      '0001_rating.sql',
      '0002_accounts_sessions.sql',
      '0003_vk_payments.sql',
    ]);
    const expectedTables = [
      'auth_accounts',
      'auth_recovery_codes',
      'auth_sessions',
      'auth_vk_identities',
      'rating_matches',
      'rating_players',
      'server_currency_ledger',
      'server_entitlements',
      'server_purchase_order_events',
      'server_purchase_orders',
    ];
    expect(await realPgTableNames(pool)).toEqual(expectedTables);
    expect(await reapplyRealMigrations(pool)).toEqual(migrationInfo.files);
    expect(await realPgTableNames(pool)).toEqual(expectedTables);

    // A real CHECK failure inside a transaction does not leave partial data behind.
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await expect(
        client.query("INSERT INTO rating_players (player_id, rating) VALUES ('real-pg-check', 99)"),
      ).rejects.toThrow(/rating_players/);
      await client.query('ROLLBACK');
    } finally {
      client.release();
    }
    expect(
      await dbCount("SELECT COUNT(*)::int AS count FROM rating_players WHERE player_id = 'real-pg-check'"),
    ).toBe(0);
  });

  it('persists VK and Android guest auth/session/recovery flows with concurrent first sign-ins on real PostgreSQL', async () => {
    const vkUserId = nextVkUserId();
    const expectedPlayerId = `vk-${vkUserId}`;
    const sessions = await Promise.all(
      Array.from({ length: 8 }, () => authService.signInVk(vkLaunch(vkUserId))),
    );
    expect(sessions.map((session) => session.playerId)).toEqual(Array(8).fill(expectedPlayerId));
    expect(new Set(sessions.map((session) => session.token)).size).toBe(8);
    expect(await authService.authenticateSession(sessions[0]?.token ?? '')).toMatchObject({
      playerId: expectedPlayerId,
      provider: 'vk',
    });
    expect(await authService.getCurrentPlayer(sessions[0]?.token ?? '')).toEqual({
      playerId: expectedPlayerId,
      rating: 1000,
    });
    expect(
      await dbCount('SELECT COUNT(*)::int AS count FROM auth_accounts WHERE player_id = $1', [
        expectedPlayerId,
      ]),
    ).toBe(1);
    expect(
      await dbCount('SELECT COUNT(*)::int AS count FROM auth_vk_identities WHERE vk_user_id = $1', [
        String(vkUserId),
      ]),
    ).toBe(1);
    expect(
      await dbCount('SELECT COUNT(*)::int AS count FROM auth_sessions WHERE player_id = $1', [
        expectedPlayerId,
      ]),
    ).toBe(8);
    expect(
      await dbCount('SELECT COUNT(*)::int AS count FROM auth_sessions WHERE token_hash = $1', [
        sessions[0]?.token ?? '',
      ]),
    ).toBe(0);

    const guest = await authService.registerAndroidGuest();
    expect(guest.playerId).toMatch(/^guest-/);
    const recovered = await Promise.all(
      Array.from({ length: 6 }, () => authService.recoverAndroidGuest(guest.recoveryCode)),
    );
    expect(recovered.every((session) => session?.playerId === guest.playerId)).toBe(true);
    const recoveryTokens = recovered.flatMap((session) => (session === null ? [] : [session.token]));
    expect(new Set(recoveryTokens).size).toBe(6);
    expect(await authService.authenticateSession(recoveryTokens[0] ?? '')).toMatchObject({
      playerId: guest.playerId,
      provider: 'android_guest',
    });
    expect(await authService.revokeSession(guest.token)).toBe(true);
    expect(await authService.authenticateSession(guest.token)).toBeNull();
    expect(await authService.authenticateSession(recoveryTokens[0] ?? '')).not.toBeNull();
    expect(await authService.revokeSession(guest.token)).toBe(false);
  });

  it('applies rating ledger matches idempotently, rejects conflicts, preserves VK auth rating and handles concurrent same/different matches without lost updates or deadlocks', async () => {
    const first = await newVkUser();
    const second = await newVkUser();
    const matchId = nextMatchId();
    const request = ratingRequest(matchId, first.playerId, second.playerId, 'A');

    // Eight truly concurrent identical submissions: exactly one Elo application.
    const racing = await Promise.all(Array.from({ length: 8 }, () => ratingRepo.applyRatedMatch(request)));
    const applied = racing.filter((result) => result.ok && result.applied);
    expect(applied).toHaveLength(1);
    for (const result of racing) expect(result.ok).toBe(true);
    for (const result of racing) {
      if (!result.ok || !applied[0]?.ok) throw new Error('unexpected rejection');
      expect(result.record).toEqual(applied[0].record);
    }
    expect(applied[0]?.ok && applied[0].record.a.delta).toBeGreaterThan(0);
    expect(await ratingRepo.getPlayer(first.playerId)).toMatchObject({ rating: 1016, matchesPlayed: 1 });
    expect(await ratingRepo.getPlayer(second.playerId)).toMatchObject({ rating: 984, matchesPlayed: 1 });

    // Auth session now observes the authoritative persisted rating; duplicate and conflict change nothing.
    expect(await authService.getCurrentPlayer(first.token)).toEqual({
      playerId: first.playerId,
      rating: 1016,
    });
    expect(await ratingRepo.applyRatedMatch(request)).toMatchObject({
      ok: true,
      applied: false,
      reason: 'duplicate',
    });
    expect(
      await ratingRepo.applyRatedMatch(ratingRequest(matchId, first.playerId, second.playerId, 'B')),
    ).toMatchObject({
      ok: false,
      reason: 'conflict',
    });
    expect(await ratingRepo.getPlayer(first.playerId)).toMatchObject({ rating: 1016, matchesPlayed: 1 });
    expect(await ratingRepo.getPlayer(second.playerId)).toMatchObject({ rating: 984, matchesPlayed: 1 });
    expect(
      await dbCount('SELECT COUNT(*)::int AS count FROM rating_matches WHERE match_id = $1', [matchId]),
    ).toBe(1);

    // Same matchId submitted by disjoint players: player row locks do not serialize them,
    // so the real PostgreSQL unique insert race (ON CONFLICT ... RETURNING zero rows) is exercised.
    const racePlayers = [nextPlayerId(), nextPlayerId(), nextPlayerId(), nextPlayerId()];
    for (const playerId of racePlayers) expect((await ratingRepo.registerPlayer(playerId)).ok).toBe(true);
    const disjointMatchId = nextMatchId();
    const [disjointOne, disjointTwo] = await Promise.all([
      ratingRepo.applyRatedMatch(
        ratingRequest(disjointMatchId, racePlayers[0] as string, racePlayers[1] as string, 'A'),
      ),
      ratingRepo.applyRatedMatch(
        ratingRequest(disjointMatchId, racePlayers[2] as string, racePlayers[3] as string, 'B'),
      ),
    ]);
    const disjointWinner = disjointOne.ok && disjointOne.applied ? disjointOne : disjointTwo;
    const disjointLoser = disjointWinner === disjointOne ? disjointTwo : disjointOne;
    expect(disjointWinner).toMatchObject({ ok: true, applied: true });
    expect(disjointLoser).toMatchObject({ ok: false, reason: 'conflict' });
    expect(
      await dbCount('SELECT COUNT(*)::int AS count FROM rating_matches WHERE match_id = $1', [
        disjointMatchId,
      ]),
    ).toBe(1);
    const winnerPlayers = disjointWinner.ok
      ? [disjointWinner.record.a.playerId, disjointWinner.record.b.playerId]
      : [];
    for (const playerId of racePlayers) {
      const player = await ratingRepo.getPlayer(playerId);
      if (winnerPlayers.includes(playerId)) {
        expect(player).toMatchObject({ matchesPlayed: 1 });
      } else {
        expect(player).toMatchObject({ rating: 1000, matchesPlayed: 0 });
      }
    }

    // Triangle of three different decisive matches sharing players, launched concurrently.
    // Sorted row locking must avoid deadlocks and each match must apply exactly once.
    const triangle = [nextPlayerId(), nextPlayerId(), nextPlayerId()];
    for (const playerId of triangle) expect((await ratingRepo.registerPlayer(playerId)).ok).toBe(true);
    const triangleRequests = [
      ratingRequest(nextMatchId(), triangle[0] as string, triangle[1] as string, 'A'),
      ratingRequest(nextMatchId(), triangle[1] as string, triangle[2] as string, 'A'),
      ratingRequest(nextMatchId(), triangle[2] as string, triangle[0] as string, 'A'),
    ];
    const triangleResults = await Promise.all(
      triangleRequests.map((entry) => ratingRepo.applyRatedMatch(entry)),
    );
    for (const result of triangleResults) expect(result).toMatchObject({ ok: true, applied: true });
    const records = triangleResults.flatMap((result) => (result.ok ? [result.record] : []));
    for (const playerIndex of [0, 1, 2]) {
      const playerId = triangle[playerIndex] as string;
      const expectedRating =
        1000 +
        records.reduce((sum, record) => {
          if (record.a.playerId === playerId) return sum + record.a.delta;
          if (record.b.playerId === playerId) return sum + record.b.delta;
          return sum;
        }, 0);
      expect(await ratingRepo.getPlayer(playerId), playerId).toMatchObject({
        rating: expectedRating,
        matchesPlayed: 2,
      });
    }
    expect(records.length).toBe(3);
  }, 20_000);

  it('postgres VK repository and service handle entitlement/premium charge, duplicate, refund, refund-before-charge, test/live and read inventory', async () => {
    const buyer = await newVkUser();
    const other = await newVkUser();
    expect(await vkRepo.playerExists(buyer.playerId)).toBe(true);
    expect(await vkRepo.playerExists('vk-999999999999')).toBe(false);

    const entitlementOrderId = nextOrderId();
    const premiumOrderId = nextOrderId();
    const entitlementCharge = expectOrderResponse(
      await charge('paint_magma', buyer.vkUserId, entitlementOrderId),
    );
    expect(expectOrderResponse(await charge('paint_magma', buyer.vkUserId, entitlementOrderId))).toEqual(
      entitlementCharge,
    );
    const premiumCharge = expectOrderResponse(
      await charge('premium_credits_100', buyer.vkUserId, premiumOrderId),
    );
    expect(expectOrderResponse(await charge('premium_credits_100', buyer.vkUserId, premiumOrderId))).toEqual(
      premiumCharge,
    );
    expect(premiumCharge.app_order_id).not.toBe(entitlementCharge.app_order_id);

    // Another player's order and a test-mode order with the same numeric id as live.
    const otherPremiumOrderId = nextOrderId();
    expect(
      expectOrderResponse(await charge('premium_credits_100', other.vkUserId, otherPremiumOrderId)),
    ).toMatchObject({ order_id: otherPremiumOrderId });
    const testCharge = expectOrderResponse(
      await charge('paint_magma', buyer.vkUserId, entitlementOrderId, {
        notification_type: 'order_status_change_test',
        item_id: 'vk-test-item',
      }),
    );
    expect(testCharge.app_order_id).not.toBe(entitlementCharge.app_order_id);
    expect(
      await dbCount(
        "SELECT COUNT(*)::int AS count FROM server_purchase_orders WHERE player_id = $1 AND environment = 'live'",
        [buyer.playerId],
      ),
    ).toBe(2);
    expect(
      await dbCount(
        "SELECT COUNT(*)::int AS count FROM server_purchase_orders WHERE order_id = $1 AND environment = 'live'",
        [String(entitlementOrderId)],
      ),
    ).toBe(1);
    expect(
      await dbCount(
        "SELECT COUNT(*)::int AS count FROM server_purchase_orders WHERE order_id = $1 AND environment = 'test'",
        [String(entitlementOrderId)],
      ),
    ).toBe(1);

    const inventory = await vkService.getInventoryForPlayer(buyer.playerId);
    expect(inventory.playerId).toBe(buyer.playerId);
    expect(inventory.environment).toBe('live');
    expect(
      inventory.orders.map(({ createdAt, updatedAt, ...order }) => ({
        ...order,
        createdAtType: typeof createdAt,
        updatedAtType: typeof updatedAt,
      })),
    ).toEqual([
      {
        orderId: entitlementOrderId,
        itemId: 'paint_magma',
        status: 'chargeable',
        amount: 18,
        currency: 'VK',
        createdAtType: 'string',
        updatedAtType: 'string',
      },
      {
        orderId: premiumOrderId,
        itemId: 'premium_credits_100',
        status: 'chargeable',
        amount: 7,
        currency: 'VK',
        createdAtType: 'string',
        updatedAtType: 'string',
      },
    ]);
    for (const order of inventory.orders) {
      expect(Number.isFinite(Date.parse(order.createdAt))).toBe(true);
      expect(Number.isFinite(Date.parse(order.updatedAt))).toBe(true);
    }
    expect(
      inventory.entitlements.map(({ grantedAt, ...entry }) => ({
        ...entry,
        grantedAtType: typeof grantedAt,
      })),
    ).toEqual([
      {
        orderId: entitlementOrderId,
        itemId: 'paint_magma',
        entitlementId: 'paint:magma',
        grantedAtType: 'string',
      },
    ]);
    expect(
      inventory.currencyCredits.map(({ grantedAt, ...entry }) => ({
        ...entry,
        grantedAtType: typeof grantedAt,
      })),
    ).toEqual([
      {
        orderId: premiumOrderId,
        itemId: 'premium_credits_100',
        amount: 100,
        grantedAtType: 'string',
      },
    ]);
    expect(await vkService.getInventoryForPlayer(other.playerId)).toMatchObject({
      orders: [{ orderId: otherPremiumOrderId, itemId: 'premium_credits_100' }],
      entitlements: [],
      currencyCredits: [{ orderId: otherPremiumOrderId, amount: 100 }],
    });
    expect(await vkRepo.getPremiumCurrencyBalance(buyer.playerId, 'live')).toBe(100);
    expect(await vkRepo.getPremiumCurrencyBalance(buyer.playerId, 'test')).toBe(0);
    expect(
      await dbCount(
        "SELECT COUNT(*)::int AS count FROM server_purchase_order_events WHERE environment = 'live' AND order_id = $1",
        [String(entitlementOrderId)],
      ),
    ).toBe(1);
    expect(
      await dbCount(
        "SELECT COUNT(*)::int AS count FROM server_entitlements WHERE environment = 'live' AND order_id = $1",
        [String(entitlementOrderId)],
      ),
    ).toBe(1);
    expect(
      await dbCount(
        "SELECT COUNT(*)::int AS count FROM server_currency_ledger WHERE environment = 'live' AND order_id = $1",
        [String(premiumOrderId)],
      ),
    ).toBe(1);

    // Unknown player/item and mismatched amount are rejected without writes.
    const unknownVk = 899_999_999;
    expect(await charge('paint_magma', unknownVk, nextOrderId())).toEqual({
      error: { error_code: 22, error_msg: 'User does not exist', critical: true },
    });
    expect(
      await charge('premium_credits_100', buyer.vkUserId, nextOrderId(), { item: 'unknown_item' }),
    ).toMatchObject({ error: { error_code: 20 } });
    expect(
      await charge('premium_credits_100', buyer.vkUserId, nextOrderId(), { item_price: '8' }),
    ).toMatchObject({ error: { error_code: 100 } });

    // Refund entitlement and premium; duplicates are idempotent and hide read-model grants.
    expect(await charge('paint_magma', buyer.vkUserId, entitlementOrderId, { status: 'refunded' })).toEqual({
      response: entitlementCharge,
    });
    expect(
      await charge('premium_credits_100', buyer.vkUserId, premiumOrderId, { status: 'refunded' }),
    ).toEqual({ response: premiumCharge });
    expect(await charge('paint_magma', buyer.vkUserId, entitlementOrderId, { status: 'refunded' })).toEqual({
      response: entitlementCharge,
    });
    expect(
      await charge('premium_credits_100', buyer.vkUserId, premiumOrderId, { status: 'refunded' }),
    ).toEqual({ response: premiumCharge });
    expect(await vkRepo.getPremiumCurrencyBalance(buyer.playerId, 'live')).toBe(0);
    expect(
      await dbCount(
        "SELECT COUNT(*)::int AS count FROM server_purchase_order_events WHERE environment = 'live' AND order_id = $1",
        [String(entitlementOrderId)],
      ),
    ).toBe(2);
    expect(
      await dbCount(
        "SELECT COUNT(*)::int AS count FROM server_currency_ledger WHERE environment = 'live' AND order_id = $1",
        [String(premiumOrderId)],
      ),
    ).toBe(2);
    expect(
      await dbCount(
        "SELECT COUNT(*)::int AS count FROM server_entitlements WHERE environment = 'live' AND order_id = $1 AND revoked_at IS NOT NULL",
        [String(entitlementOrderId)],
      ),
    ).toBe(1);
    const afterRefunds = await vkService.getInventoryForPlayer(buyer.playerId);
    expect(afterRefunds.orders).toMatchObject([
      { orderId: entitlementOrderId, status: 'refunded' },
      { orderId: premiumOrderId, status: 'refunded' },
    ]);
    expect(afterRefunds.entitlements).toEqual([]);
    expect(afterRefunds.currencyCredits).toEqual([]);
    // Late charge after refund is rejected with app error 100.
    expect(await charge('paint_magma', buyer.vkUserId, entitlementOrderId)).toMatchObject({
      error: { error_code: 100, error_msg: 'Order has already been refunded', critical: true },
    });

    // Refund-before-charge creates a refunded order without any grant/credit and blocks a late charge.
    const refundFirstOrderId = nextOrderId();
    expect(
      expectOrderResponse(
        await charge('premium_credits_100', buyer.vkUserId, refundFirstOrderId, { status: 'refunded' }),
      ),
    ).toMatchObject({ order_id: refundFirstOrderId });
    expect(await charge('premium_credits_100', buyer.vkUserId, refundFirstOrderId)).toMatchObject({
      error: { error_code: 100 },
    });
    expect(
      await dbCount(
        "SELECT COUNT(*)::int AS count FROM server_currency_ledger WHERE environment = 'live' AND order_id = $1",
        [String(refundFirstOrderId)],
      ),
    ).toBe(0);
    expect(
      await dbCount(
        "SELECT COUNT(*)::int AS count FROM server_entitlements WHERE environment = 'live' AND order_id = $1",
        [String(refundFirstOrderId)],
      ),
    ).toBe(0);
    const finalInventory = await vkService.getInventoryForPlayer(buyer.playerId);
    expect(finalInventory.orders).toMatchObject([
      { orderId: entitlementOrderId, status: 'refunded' },
      { orderId: premiumOrderId, status: 'refunded' },
      { orderId: refundFirstOrderId, status: 'refunded' },
    ]);
    expect(finalInventory.orders).toHaveLength(3);
    expect(finalInventory.entitlements).toEqual([]);
    expect(finalInventory.currencyCredits).toEqual([]);
    // Test inventory remains isolated from live inventory.
    expect(await vkRepo.listOrders(buyer.playerId, 'test')).toMatchObject([
      { orderId: String(entitlementOrderId), itemId: 'paint_magma', status: 'chargeable' },
    ]);
    expect(await vkRepo.listActiveEntitlements(buyer.playerId, 'test')).toHaveLength(1);
    expect(await vkRepo.getPremiumCurrencyBalance(buyer.playerId, 'test')).toBe(0);
  });

  it('serializes truly concurrent VK charges/refunds and charge-vs-refund races on real PostgreSQL without double grants or deadlocks', async () => {
    const buyer = await newVkUser();
    const premiumOrderId = nextOrderId();
    const concurrentCharges = await Promise.all(
      Array.from({ length: 10 }, () => charge('premium_credits_100', buyer.vkUserId, premiumOrderId)),
    );
    const chargeResponses = concurrentCharges.map(expectOrderResponse);
    expect(new Set(chargeResponses.map((entry) => entry.app_order_id)).size).toBe(1);
    expect(chargeResponses.every((entry) => entry.order_id === premiumOrderId)).toBe(true);
    expect(
      await dbCount(
        "SELECT COUNT(*)::int AS count FROM server_purchase_orders WHERE environment = 'live' AND order_id = $1",
        [String(premiumOrderId)],
      ),
    ).toBe(1);
    expect(
      await dbCount(
        "SELECT COUNT(*)::int AS count FROM server_purchase_order_events WHERE environment = 'live' AND order_id = $1",
        [String(premiumOrderId)],
      ),
    ).toBe(1);
    expect(
      await dbCount(
        "SELECT COUNT(*)::int AS count FROM server_currency_ledger WHERE environment = 'live' AND order_id = $1 AND direction = 'credit'",
        [String(premiumOrderId)],
      ),
    ).toBe(1);
    expect(await vkRepo.getPremiumCurrencyBalance(buyer.playerId, 'live')).toBe(100);

    // Concurrent entitlement charges exercise the separate grant table and ON CONFLICT path.
    const entitlementOrderId = nextOrderId();
    const concurrentEntitlement = await Promise.all(
      Array.from({ length: 8 }, () => charge('paint_magma', buyer.vkUserId, entitlementOrderId)),
    );
    expect(
      new Set(concurrentEntitlement.map((response) => expectOrderResponse(response).app_order_id)).size,
    ).toBe(1);
    expect(
      await dbCount(
        "SELECT COUNT(*)::int AS count FROM server_entitlements WHERE environment = 'live' AND order_id = $1 AND revoked_at IS NULL",
        [String(entitlementOrderId)],
      ),
    ).toBe(1);
    expect(await vkRepo.listActiveEntitlements(buyer.playerId, 'live')).toMatchObject([
      { orderId: String(entitlementOrderId), entitlementId: 'paint:magma' },
    ]);

    const concurrentRefunds = await Promise.all(
      Array.from({ length: 10 }, () =>
        charge('premium_credits_100', buyer.vkUserId, premiumOrderId, { status: 'refunded' }),
      ),
    );
    expect(
      new Set(concurrentRefunds.map((response) => expectOrderResponse(response).app_order_id)).size,
    ).toBe(1);
    expect(
      await dbCount(
        "SELECT COUNT(*)::int AS count FROM server_purchase_order_events WHERE environment = 'live' AND order_id = $1",
        [String(premiumOrderId)],
      ),
    ).toBe(2);
    expect(
      await dbCount(
        "SELECT COUNT(*)::int AS count FROM server_currency_ledger WHERE environment = 'live' AND order_id = $1 AND direction = 'debit'",
        [String(premiumOrderId)],
      ),
    ).toBe(1);
    expect(await vkRepo.getPremiumCurrencyBalance(buyer.playerId, 'live')).toBe(0);
    expect(await vkRepo.listConfirmedCurrencyCredits(buyer.playerId, 'live')).toEqual([]);

    // Charge and refund racing on a fresh order: both outcomes are legal, but state must stay consistent.
    for (let iteration = 0; iteration < 8; iteration += 1) {
      const raceOrderId = nextOrderId();
      const [chargeResponse, refundResponse] = await Promise.all([
        charge('premium_credits_100', buyer.vkUserId, raceOrderId),
        charge('premium_credits_100', buyer.vkUserId, raceOrderId, { status: 'refunded' }),
      ]);
      expectOrderResponse(refundResponse);
      const chargeSucceeded = 'response' in chargeResponse;
      if (!chargeSucceeded) {
        expect(chargeResponse).toMatchObject({ error: { error_code: 100 } });
      }
      const order = await vkRepo.getOrder('live', String(raceOrderId));
      expect(order).toMatchObject({ status: 'refunded', itemId: 'premium_credits_100' });
      const ledgerRows = await pool.query<{ direction: string; count: number }>(
        "SELECT direction, COUNT(*)::int AS count FROM server_currency_ledger WHERE environment = 'live' AND order_id = $1 GROUP BY direction ORDER BY direction",
        [String(raceOrderId)],
      );
      const events = await pool.query<{ status: string }>(
        "SELECT status FROM server_purchase_order_events WHERE environment = 'live' AND order_id = $1 ORDER BY status",
        [String(raceOrderId)],
      );
      if (chargeSucceeded) {
        expect(ledgerRows.rows).toEqual([
          { direction: 'credit', count: 1 },
          { direction: 'debit', count: 1 },
        ]);
        expect(events.rows.map((row) => row.status)).toEqual(['chargeable', 'refunded']);
      } else {
        expect(ledgerRows.rows).toEqual([]);
        expect(events.rows.map((row) => row.status)).toEqual(['refunded']);
      }
      expect(await vkRepo.getPremiumCurrencyBalance(buyer.playerId, 'live')).toBe(0);
      expect(await vkRepo.listConfirmedCurrencyCredits(buyer.playerId, 'live')).toEqual([]);
    }
  }, 20_000);

  it('serves real HTTP startServer against PostgreSQL: readiness, catalog, signed VK callbacks/inventory, guest auth/tickets and WebSocket reconnect smoke', async () => {
    if (REAL_POSTGRES_DATABASE_URL === null) throw new Error('REAL_POSTGRES_DATABASE_URL is required');
    const started = await startServer({
      HOST: '127.0.0.1',
      PORT: '0',
      DATABASE_URL: REAL_POSTGRES_DATABASE_URL,
      VK_APP_ID: String(APP_ID),
      VK_APP_SECRET: SECRET,
      VK_PAYMENTS_ENABLED: 'true',
      VK_PAYMENTS_CATALOG_FILE: 'config/vk-payments-catalog.example.json',
      CORS_ALLOWED_ORIGINS: ORIGIN,
    });
    const base = `http://127.0.0.1:${started.port}`;
    const wsUrl = `ws://127.0.0.1:${started.port}/ws`;
    const sockets: WsTestClient[] = [];
    try {
      expect(started.realtime).not.toBeNull();
      const ready = await fetch(`${base}/readyz`);
      expect(ready.status).toBe(200);
      expect(await ready.json()).toEqual({ status: 'ready' });
      expect((await fetch(`${base}/healthz`)).status).toBe(200);

      // Public catalog is served from the same configured example file without a DB query.
      const catalogResponse = await fetch(`${base}/vk/payments/catalog`);
      expect(catalogResponse.status).toBe(200);
      expect(catalogResponse.headers.get('cache-control')).toBe('no-store');
      const catalogBody = await jsonResponse(catalogResponse);
      expect(catalogBody).toMatchObject({ environment: 'live', currency: 'VK' });
      expect((catalogBody.products as JsonObject[]).map((product) => product.itemId)).toEqual([
        'paint_polar_night',
        'paint_magma',
        'premium_credits_100',
      ]);
      const emptyInventory = await fetch(`${base}/vk/payments/inventory`);
      expect(emptyInventory.status).toBe(401);

      // Real HTTP VK callback persists through the server's own PostgreSQL pool; authenticated inventory sees it.
      const vkBuyer = await newVkUser();
      const httpOrderId = nextOrderId();
      const httpOrderResponse = await fetch(`${base}/vk/payments/order_status_change`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: signedForm(orderParams('paint_magma', vkBuyer.vkUserId, httpOrderId)),
      });
      expect(httpOrderResponse.status).toBe(200);
      const httpOrder = expectOrderResponse((await httpOrderResponse.json()) as VkNotificationResponse);
      expect(httpOrder.order_id).toBe(httpOrderId);
      const meResponse = await fetch(`${base}/me`, {
        headers: { Authorization: `Bearer ${vkBuyer.token}` },
      });
      expect(meResponse.status).toBe(200);
      expect(await meResponse.json()).toEqual({ playerId: vkBuyer.playerId, rating: 1000 });
      const inventoryResponse = await fetch(`${base}/vk/payments/inventory`, {
        headers: { Authorization: `Bearer ${vkBuyer.token}` },
      });
      expect(inventoryResponse.status).toBe(200);
      expect(inventoryResponse.headers.get('cache-control')).toBe('no-store');
      expect(await inventoryResponse.json()).toMatchObject({
        playerId: vkBuyer.playerId,
        environment: 'live',
        orders: [{ orderId: httpOrderId, itemId: 'paint_magma', status: 'chargeable', amount: 18 }],
        entitlements: [{ orderId: httpOrderId, itemId: 'paint_magma', entitlementId: 'paint:magma' }],
        currencyCredits: [],
      });

      // Two guests are persisted by the real server (PostgreSQL auth/rating), then play through real HTTP + WS.
      const registerGuest = async (): Promise<{ token: string; playerId: string; recoveryCode: string }> => {
        const response = await fetch(`${base}/auth/android/guest`, { method: 'POST' });
        expect(response.status).toBe(201);
        const body = await jsonResponse(response);
        return {
          token: stringField(body, 'token'),
          playerId: stringField(body, 'playerId'),
          recoveryCode: stringField(body, 'recoveryCode'),
        };
      };
      const guestA = await registerGuest();
      const guestB = await registerGuest();
      for (const guest of [guestA, guestB]) {
        const me = await fetch(`${base}/me`, { headers: { Authorization: `Bearer ${guest.token}` } });
        expect(me.status).toBe(200);
        expect(await me.json()).toEqual({ playerId: guest.playerId, rating: 1000 });
      }
      const ticketFor = async (token: string): Promise<string> => {
        const response = await postJson(`${base}/matches/tickets`, DUEL_REQUEST, {
          Authorization: `Bearer ${token}`,
        });
        expect(response.status).toBe(201);
        return stringField(await jsonResponse(response), 'ticket');
      };
      const ticketA = await ticketFor(guestA.token);
      const ticketB = await ticketFor(guestB.token);

      const alice = await WsTestClient.connect(wsUrl);
      sockets.push(alice);
      alice.sendJson({ type: 'auth', ticket: ticketA });
      expect(await alice.nextType('welcome')).toMatchObject({ type: 'welcome', playerId: guestA.playerId });
      const bob = await WsTestClient.connect(wsUrl);
      sockets.push(bob);
      bob.sendJson({ type: 'auth', ticket: ticketB });
      expect(await bob.nextType('welcome')).toMatchObject({ type: 'welcome', playerId: guestB.playerId });

      alice.sendJson({ type: 'join', ...DUEL_REQUEST });
      const roomState = await alice.nextType('room_state');
      const roomId = stringField(roomState, 'roomId');
      expect(roomId.length).toBeGreaterThan(0);
      bob.sendJson({ type: 'join', roomId, ...DUEL_REQUEST });
      await Promise.all([alice.nextType('room_state'), bob.nextType('room_state')]);
      await Promise.all([alice.nextType('match_ready'), bob.nextType('match_ready')]);
      alice.sendJson({ type: 'set_ready', ready: true });
      await Promise.all([alice.nextType('room_state'), bob.nextType('room_state')]);
      bob.sendJson({ type: 'set_ready', ready: true });
      await Promise.all([alice.nextType('room_state'), bob.nextType('room_state')]);
      const [startA, startB] = await Promise.all([
        alice.nextType('match_start'),
        bob.nextType('match_start'),
      ]);
      const matchId = stringField(startA, 'matchId');
      expect(stringField(startB, 'matchId')).toBe(matchId);
      expect(startA).toMatchObject({ type: 'match_start', roomId });
      expect(startB).toMatchObject({ type: 'match_start', roomId });

      alice.sendJson({ type: 'input', seq: 1, input: { move: 1 } });
      bob.sendJson({ type: 'input', seq: 1, input: { move: -1 } });
      await started.realtime?.advanceMatches(120);
      const [snapA, snapB] = await Promise.all([alice.nextType('snapshot'), bob.nextType('snapshot')]);
      expect(snapA).toMatchObject({ type: 'snapshot', roomId, matchId });
      expect(snapB).toMatchObject({ type: 'snapshot', roomId, matchId });

      // Real reconnect/resume smoke with the default 10s grace: drop Bob's socket, resume through HTTP ticket.
      bob.terminate();
      const disconnected = await alice.nextType('participant_disconnected');
      expect(disconnected).toMatchObject({
        type: 'participant_disconnected',
        playerId: guestB.playerId,
        seat: 1,
      });
      const resumeResponse = await fetch(`${base}/matches/resume-tickets`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${guestB.token}` },
      });
      expect(resumeResponse.status).toBe(201);
      const resumeTicket = stringField(await jsonResponse(resumeResponse), 'ticket');
      const bobResumed = await WsTestClient.connect(wsUrl);
      sockets.push(bobResumed);
      bobResumed.sendJson({ type: 'auth', ticket: resumeTicket });
      const resumed = await bobResumed.nextType('match_resumed');
      expect(resumed).toMatchObject({ type: 'match_resumed', roomId, matchId, seat: 1 });
      expect(await alice.nextType('participant_reconnected')).toEqual({
        type: 'participant_reconnected',
        playerId: guestB.playerId,
        seat: 1,
      });
      bobResumed.sendJson({ type: 'ping' });
      expect(await bobResumed.nextType('pong')).toEqual({ type: 'pong' });

      // Both persisted guests have rating rows at the initial Elo (match not completed in this smoke).
      expect(
        await dbCount('SELECT COUNT(*)::int AS count FROM rating_players WHERE player_id IN ($1, $2)', [
          guestA.playerId,
          guestB.playerId,
        ]),
      ).toBe(2);
    } finally {
      for (const client of sockets) {
        try {
          client.socket.close();
        } catch {
          // already closed
        }
      }
      await started.close();
    }
  }, 30_000);

  it('rolls back partial real PostgreSQL writes for rating and VK payments on injected failures, then retries cleanly', async () => {
    if (REAL_POSTGRES_DATABASE_URL === null) throw new Error('REAL_POSTGRES_DATABASE_URL is required');

    // Rating: first player UPDATE succeeds, second throws -> the whole transaction must roll back on real PG.
    const ratingFailingClientPool = createRealPgPool(REAL_POSTGRES_DATABASE_URL, 2);
    try {
      let updates = 0;
      let failArmed = false;
      const failingRatingPool = failingRealPool(ratingFailingClientPool, (sql) => {
        if (!failArmed) return false;
        if (!sql.includes('UPDATE rating_players')) return false;
        updates += 1;
        return updates === 2;
      });
      const failingRatingRepo = new PostgresRatingRepository(failingRatingPool);
      const playerA = nextPlayerId();
      const playerB = nextPlayerId();
      expect((await ratingRepo.registerPlayer(playerA)).ok).toBe(true);
      expect((await ratingRepo.registerPlayer(playerB)).ok).toBe(true);
      const matchId = nextMatchId();
      const request = ratingRequest(matchId, playerA, playerB, 'A');
      failArmed = true;
      await expect(failingRatingRepo.applyRatedMatch(request)).rejects.toThrow(
        'injected real-PostgreSQL failure',
      );
      expect(updates).toBe(2);
      expect(await ratingRepo.getMatch(matchId)).toBeNull();
      expect(await ratingRepo.getPlayer(playerA)).toMatchObject({ rating: 1000, matchesPlayed: 0 });
      expect(await ratingRepo.getPlayer(playerB)).toMatchObject({ rating: 1000, matchesPlayed: 0 });
      expect(
        await dbCount('SELECT COUNT(*)::int AS count FROM rating_matches WHERE match_id = $1', [matchId]),
      ).toBe(0);
      failArmed = false;
      const retried = await failingRatingRepo.applyRatedMatch(request);
      expect(retried).toMatchObject({ ok: true, applied: true });
      expect(await ratingRepo.getPlayer(playerA)).toMatchObject({ rating: 1016, matchesPlayed: 1 });
      expect(await ratingRepo.getPlayer(playerB)).toMatchObject({ rating: 984, matchesPlayed: 1 });
    } finally {
      await ratingFailingClientPool.end();
    }

    // VK order: order row + event row inserted, then ledger insert throws -> no order/event/grant remains.
    const vkFailingClientPool = createRealPgPool(REAL_POSTGRES_DATABASE_URL, 2);
    try {
      let ledgerFailures = 0;
      let failArmed = false;
      const failingVkPool = failingRealPool(vkFailingClientPool, (sql) => {
        if (!failArmed) return false;
        if (!sql.includes('INSERT INTO server_currency_ledger')) return false;
        ledgerFailures += 1;
        return ledgerFailures === 1;
      });
      const failingVkService = new VkPaymentsService({
        appId: APP_ID,
        appSecret: SECRET,
        catalog,
        repository: new PostgresVkOrderRepository(failingVkPool),
      });
      const buyer = await newVkUser();
      const orderId = nextOrderId();
      const body = signedForm(orderParams('premium_credits_100', buyer.vkUserId, orderId));
      failArmed = true;
      expect(await failingVkService.handleFormBody(body)).toEqual({
        error: { error_code: 2, error_msg: 'Temporary server error', critical: false },
      });
      expect(ledgerFailures).toBe(1);
      expect(await vkRepo.getOrder('live', String(orderId))).toBeNull();
      expect(
        await dbCount(
          'SELECT COUNT(*)::int AS count FROM server_purchase_orders WHERE environment = $1 AND order_id = $2',
          ['live', String(orderId)],
        ),
      ).toBe(0);
      expect(
        await dbCount(
          'SELECT COUNT(*)::int AS count FROM server_purchase_order_events WHERE environment = $1 AND order_id = $2',
          ['live', String(orderId)],
        ),
      ).toBe(0);
      expect(
        await dbCount(
          'SELECT COUNT(*)::int AS count FROM server_currency_ledger WHERE environment = $1 AND order_id = $2',
          ['live', String(orderId)],
        ),
      ).toBe(0);
      expect(await vkRepo.getPremiumCurrencyBalance(buyer.playerId, 'live')).toBe(0);
      failArmed = false;
      expect(expectOrderResponse(await failingVkService.handleFormBody(body)).order_id).toBe(orderId);
      expect(await vkRepo.getPremiumCurrencyBalance(buyer.playerId, 'live')).toBe(100);
      expect(await vkService.getInventoryForPlayer(buyer.playerId)).toMatchObject({
        orders: [{ orderId, status: 'chargeable' }],
        currencyCredits: [{ orderId, amount: 100 }],
      });
    } finally {
      await vkFailingClientPool.end();
    }
  });
  it('keeps InMemory and real Postgres VK catalog/inventory semantics aligned for grants, refunds and test/live isolation', async () => {
    const buyer = await newVkUser();
    const memory = new InMemoryVkOrderRepository({ players: [buyer.playerId] });
    const memoryService = new VkPaymentsService({
      appId: APP_ID,
      appSecret: SECRET,
      catalog,
      repository: memory,
    });
    expect(memoryService.getPublicCatalog()).toEqual(vkService.getPublicCatalog());
    const entitlementOrderId = nextOrderId();
    const premiumOrderId = nextOrderId();
    for (const [itemId, orderId] of [
      ['paint_magma', entitlementOrderId],
      ['premium_credits_100', premiumOrderId],
    ] as const) {
      const body = signedForm(orderParams(itemId, buyer.vkUserId, orderId));
      const memoryResponse = await memoryService.handleFormBody(body);
      const pgResponse = await vkService.handleFormBody(body);
      expect(responseWithoutAppOrderId(memoryResponse)).toEqual(responseWithoutAppOrderId(pgResponse));
      expect('response' in memoryResponse).toBe(true);
      expect('response' in pgResponse).toBe(true);
      expect(expectOrderResponse(pgResponse).order_id).toBe(orderId);
    }
    const stripTimestamps = (inventory: Awaited<ReturnType<VkPaymentsService['getInventoryForPlayer']>>) => ({
      playerId: inventory.playerId,
      environment: inventory.environment,
      orders: inventory.orders.map((order) => ({
        orderId: order.orderId,
        itemId: order.itemId,
        status: order.status,
        amount: order.amount,
        currency: order.currency,
      })),
      entitlements: inventory.entitlements.map((entry) => ({
        orderId: entry.orderId,
        itemId: entry.itemId,
        entitlementId: entry.entitlementId,
      })),
      currencyCredits: inventory.currencyCredits.map((entry) => ({
        orderId: entry.orderId,
        itemId: entry.itemId,
        amount: entry.amount,
      })),
    });
    const expectedActive = {
      playerId: buyer.playerId,
      environment: 'live',
      orders: [
        {
          orderId: entitlementOrderId,
          itemId: 'paint_magma',
          status: 'chargeable',
          amount: 18,
          currency: 'VK',
        },
        {
          orderId: premiumOrderId,
          itemId: 'premium_credits_100',
          status: 'chargeable',
          amount: 7,
          currency: 'VK',
        },
      ],
      entitlements: [{ orderId: entitlementOrderId, itemId: 'paint_magma', entitlementId: 'paint:magma' }],
      currencyCredits: [{ orderId: premiumOrderId, itemId: 'premium_credits_100', amount: 100 }],
    };
    expect(stripTimestamps(await memoryService.getInventoryForPlayer(buyer.playerId))).toEqual(
      expectedActive,
    );
    expect(stripTimestamps(await vkService.getInventoryForPlayer(buyer.playerId))).toEqual(expectedActive);

    // Refund both orders on both adapters; responses and resulting read models stay aligned.
    for (const [itemId, orderId] of [
      ['paint_magma', entitlementOrderId],
      ['premium_credits_100', premiumOrderId],
    ] as const) {
      const body = signedForm(orderParams(itemId, buyer.vkUserId, orderId, { status: 'refunded' }));
      const memoryRefund = await memoryService.handleFormBody(body);
      const pgRefund = await vkService.handleFormBody(body);
      expect('response' in memoryRefund).toBe(true);
      expect(responseWithoutAppOrderId(memoryRefund)).toEqual(responseWithoutAppOrderId(pgRefund));
    }
    const refundFirstOrderId = nextOrderId();
    const refundFirstBody = signedForm(
      orderParams('premium_credits_100', buyer.vkUserId, refundFirstOrderId, { status: 'refunded' }),
    );
    const memoryRefundFirst = await memoryService.handleFormBody(refundFirstBody);
    const pgRefundFirst = await vkService.handleFormBody(refundFirstBody);
    expect('response' in memoryRefundFirst).toBe(true);
    expect(responseWithoutAppOrderId(memoryRefundFirst)).toEqual(responseWithoutAppOrderId(pgRefundFirst));
    // Test-mode order shares a live order_id on both adapters but never enters live inventory.
    const testBody = signedForm(
      orderParams('paint_magma', buyer.vkUserId, entitlementOrderId, {
        notification_type: 'order_status_change_test',
        item_id: 'vk-alignment-test-item',
      }),
    );
    const memoryTest = await memoryService.handleFormBody(testBody);
    const pgTest = await vkService.handleFormBody(testBody);
    expect('response' in memoryTest).toBe(true);
    expect(responseWithoutAppOrderId(memoryTest)).toEqual(responseWithoutAppOrderId(pgTest));
    const expectedRefunded = {
      playerId: buyer.playerId,
      environment: 'live',
      orders: [
        {
          orderId: entitlementOrderId,
          itemId: 'paint_magma',
          status: 'refunded',
          amount: 18,
          currency: 'VK',
        },
        {
          orderId: premiumOrderId,
          itemId: 'premium_credits_100',
          status: 'refunded',
          amount: 7,
          currency: 'VK',
        },
        {
          orderId: refundFirstOrderId,
          itemId: 'premium_credits_100',
          status: 'refunded',
          amount: 7,
          currency: 'VK',
        },
      ],
      entitlements: [],
      currencyCredits: [],
    };
    expect(stripTimestamps(await memoryService.getInventoryForPlayer(buyer.playerId))).toEqual(
      expectedRefunded,
    );
    expect(stripTimestamps(await vkService.getInventoryForPlayer(buyer.playerId))).toEqual(expectedRefunded);
    expect(await memory.listActiveEntitlements(buyer.playerId, 'test')).toHaveLength(1);
    expect(await vkRepo.listActiveEntitlements(buyer.playerId, 'test')).toHaveLength(1);
  });
});
