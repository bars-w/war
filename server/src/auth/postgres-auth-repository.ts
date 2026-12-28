/**
 * PostgreSQL adapter for accounts, opaque sessions and guest recovery codes.
 * Accepts the same structural PgPool as PostgresRatingRepository (a real
 * pg.Pool fits directly). Multi-statement operations run in one transaction and
 * roll back on any error. Token/recovery values passed in are already SHA-256
 * hex digests; raw credentials never reach this class.
 */
import type { QueryResultRow } from 'pg';

import { RATING_START } from '../../../src/features/rating/rating';
import type { PgPool, PgTransactionalClient } from '../postgres-rating-repository';
import type {
  ActiveSessionRecord,
  AuthProvider,
  AuthRepository,
  CreateGuestAccountInput,
  CreateGuestAccountResult,
  CreateRecoverySessionInput,
  CreateVkSessionInput,
  CreateVkSessionResult,
  FindActiveSessionInput,
  RecoverySessionResult,
  RevokeSessionInput,
} from './auth-repository';
import {
  assertAuthHash,
  assertInternalPlayerId,
  assertSessionWindow,
  assertValidDate,
  assertVkUserId,
} from './validation';

interface PlayerIdRow extends QueryResultRow {
  player_id: string;
}

interface ActiveSessionRow extends QueryResultRow {
  player_id: string;
  provider: string;
  expires_at: Date | string;
}

const INSERT_RATING_PLAYER_SQL = `INSERT INTO rating_players (player_id, rating, rated_matches)
VALUES ($1, $2, 0)
ON CONFLICT DO NOTHING
RETURNING player_id`;

const INSERT_ACCOUNT_VK_SQL = `INSERT INTO auth_accounts (player_id, provider, created_at)
VALUES ($1, 'vk', $2)
ON CONFLICT DO NOTHING`;

const INSERT_ACCOUNT_GUEST_SQL = `INSERT INTO auth_accounts (player_id, provider, created_at)
VALUES ($1, 'android_guest', $2)`;

const INSERT_VK_IDENTITY_SQL = `INSERT INTO auth_vk_identities (vk_user_id, player_id, created_at)
VALUES ($1, $2, $3)
ON CONFLICT DO NOTHING
RETURNING player_id`;

const SELECT_VK_IDENTITY_SQL = 'SELECT player_id FROM auth_vk_identities WHERE vk_user_id = $1';

const INSERT_SESSION_SQL = `INSERT INTO auth_sessions (token_hash, player_id, created_at, expires_at)
VALUES ($1, $2, $3, $4)`;

const INSERT_RECOVERY_SQL = `INSERT INTO auth_recovery_codes (code_hash, player_id, created_at)
VALUES ($1, $2, $3)`;

const SELECT_RECOVERY_PLAYER_SQL = `SELECT r.player_id
FROM auth_recovery_codes r
JOIN auth_accounts a ON a.player_id = r.player_id
WHERE r.code_hash = $1 AND r.revoked_at IS NULL AND a.provider = 'android_guest'`;

const SELECT_ACTIVE_SESSION_SQL = `SELECT s.player_id, a.provider, s.expires_at
FROM auth_sessions s
JOIN auth_accounts a ON a.player_id = s.player_id
WHERE s.token_hash = $1 AND s.revoked_at IS NULL AND s.expires_at > $2`;

const REVOKE_SESSION_SQL = `UPDATE auth_sessions
SET revoked_at = $2
WHERE token_hash = $1 AND revoked_at IS NULL
RETURNING token_hash`;

function parseDbDate(value: Date | string): Date {
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) {
    throw new Error('auth_sessions: database returned an invalid timestamp');
  }
  return date;
}

function parseProvider(value: string): AuthProvider {
  if (value === 'vk' || value === 'android_guest') return value;
  throw new Error(`auth_accounts: unsupported provider "${value}"`);
}

export class PostgresAuthRepository implements AuthRepository {
  constructor(private readonly pool: PgPool) {}

  private async inTransaction<T>(operation: (client: PgTransactionalClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    let transactionOpen = false;
    try {
      await client.query('BEGIN ISOLATION LEVEL READ COMMITTED');
      transactionOpen = true;
      const result = await operation(client);
      await client.query('COMMIT');
      transactionOpen = false;
      return result;
    } catch (error) {
      if (transactionOpen) {
        try {
          await client.query('ROLLBACK');
        } catch (rollbackError) {
          throw new AggregateError(
            [rollbackError, error],
            'Auth transaction failed and ROLLBACK also failed',
            { cause: rollbackError },
          );
        }
      }
      throw error;
    } finally {
      client.release();
    }
  }

  async createVkSession(input: CreateVkSessionInput): Promise<CreateVkSessionResult> {
    assertVkUserId(input.vkUserId);
    assertAuthHash(input.tokenHash, 'tokenHash');
    assertSessionWindow(input.now, input.expiresAt);
    const vkKey = String(input.vkUserId);
    const candidatePlayerId = `vk-${vkKey}`;

    return this.inTransaction(async (client) => {
      await client.query<PlayerIdRow>(INSERT_RATING_PLAYER_SQL, [candidatePlayerId, RATING_START]);
      await client.query(INSERT_ACCOUNT_VK_SQL, [candidatePlayerId, input.now]);
      const insertedIdentity = await client.query<PlayerIdRow>(INSERT_VK_IDENTITY_SQL, [
        vkKey,
        candidatePlayerId,
        input.now,
      ]);
      const existingIdentity = await client.query<PlayerIdRow>(SELECT_VK_IDENTITY_SQL, [vkKey]);
      const playerId = existingIdentity.rows[0]?.player_id;
      if (playerId === undefined) {
        throw new Error('auth_vk_identities: identity is missing after upsert');
      }
      if (playerId !== candidatePlayerId) {
        throw new Error('auth_vk_identities: VK user is linked to an unexpected internal player');
      }
      await client.query(INSERT_SESSION_SQL, [input.tokenHash, playerId, input.now, input.expiresAt]);
      return { playerId, createdAccount: insertedIdentity.rows.length > 0 };
    });
  }

  async createGuestAccount(input: CreateGuestAccountInput): Promise<CreateGuestAccountResult> {
    assertInternalPlayerId(input.playerId);
    assertAuthHash(input.tokenHash, 'tokenHash');
    assertAuthHash(input.recoveryCodeHash, 'recoveryCodeHash');
    assertSessionWindow(input.now, input.expiresAt);
    if (input.tokenHash === input.recoveryCodeHash) {
      throw new RangeError('tokenHash and recoveryCodeHash must be different digests');
    }

    return this.inTransaction(async (client) => {
      const insertedPlayer = await client.query<PlayerIdRow>(INSERT_RATING_PLAYER_SQL, [
        input.playerId,
        RATING_START,
      ]);
      if (insertedPlayer.rows.length !== 1) {
        throw new Error('Guest player id already exists');
      }
      await client.query(INSERT_ACCOUNT_GUEST_SQL, [input.playerId, input.now]);
      await client.query(INSERT_RECOVERY_SQL, [input.recoveryCodeHash, input.playerId, input.now]);
      await client.query(INSERT_SESSION_SQL, [input.tokenHash, input.playerId, input.now, input.expiresAt]);
      return { playerId: input.playerId };
    });
  }

  async createRecoverySession(input: CreateRecoverySessionInput): Promise<RecoverySessionResult | null> {
    assertAuthHash(input.recoveryCodeHash, 'recoveryCodeHash');
    assertAuthHash(input.tokenHash, 'tokenHash');
    assertSessionWindow(input.now, input.expiresAt);
    if (input.tokenHash === input.recoveryCodeHash) {
      throw new RangeError('tokenHash and recoveryCodeHash must be different digests');
    }

    return this.inTransaction(async (client) => {
      const recovery = await client.query<PlayerIdRow>(SELECT_RECOVERY_PLAYER_SQL, [input.recoveryCodeHash]);
      const playerId = recovery.rows[0]?.player_id;
      if (playerId === undefined) return null;
      await client.query(INSERT_SESSION_SQL, [input.tokenHash, playerId, input.now, input.expiresAt]);
      return { playerId };
    });
  }

  async findActiveSession(input: FindActiveSessionInput): Promise<ActiveSessionRecord | null> {
    assertAuthHash(input.tokenHash, 'tokenHash');
    assertValidDate(input.now, 'now');
    const result = await this.pool.query<ActiveSessionRow>(SELECT_ACTIVE_SESSION_SQL, [
      input.tokenHash,
      input.now,
    ]);
    const row = result.rows[0];
    if (row === undefined) return null;
    return {
      playerId: row.player_id,
      provider: parseProvider(row.provider),
      expiresAt: parseDbDate(row.expires_at),
    };
  }

  async revokeSession(input: RevokeSessionInput): Promise<boolean> {
    assertAuthHash(input.tokenHash, 'tokenHash');
    assertValidDate(input.now, 'now');
    const result = await this.pool.query<PlayerIdRow>(REVOKE_SESSION_SQL, [input.tokenHash, input.now]);
    return result.rows.length > 0;
  }
}
