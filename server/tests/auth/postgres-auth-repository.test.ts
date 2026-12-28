import type { QueryResultRow } from 'pg';
import { describe, expect, it } from 'vitest';

import { AuthService } from '../../src/auth/auth-service';
import { PostgresAuthRepository } from '../../src/auth/postgres-auth-repository';
import { generateOpaqueToken, hashOpaqueToken, isOpaqueToken } from '../../src/auth/tokens';
import type { VerifiedVkLaunchParams } from '../../src/auth/vk-launch-params';
import { PostgresRatingRepository } from '../../src/postgres-rating-repository';
import { createTransactionalPgMem, interceptPool, type TransactionalPgMem } from '../helpers/pg-mem-harness';

const START = new Date('2026-01-01T00:00:00.000Z');

interface SessionRow extends QueryResultRow {
  token_hash: string;
  player_id: string;
  created_at: Date;
  expires_at: Date;
  revoked_at: Date | null;
}

interface RecoveryRow extends QueryResultRow {
  code_hash: string;
  player_id: string;
  created_at: Date;
  revoked_at: Date | null;
}

interface VkIdentityRow extends QueryResultRow {
  vk_user_id: string;
  player_id: string;
}

interface AccountRow extends QueryResultRow {
  player_id: string;
  provider: string;
}

interface RatingPlayerRow extends QueryResultRow {
  player_id: string;
  rating: number;
  rated_matches: number;
}

function vkLaunch(vkUserId = 494075): VerifiedVkLaunchParams {
  return {
    vk_user_id: vkUserId,
    vk_app_id: 6736218,
    vk_ts: 1_700_000_000,
    vk_platform: 'android',
    vk_language: 'ru',
    params: Object.freeze({
      vk_user_id: String(vkUserId),
      vk_app_id: '6736218',
      vk_ts: '1700000000',
      vk_platform: 'android',
      vk_language: 'ru',
    }),
  };
}

interface AuthDb {
  readonly harness: TransactionalPgMem;
  readonly ratings: PostgresRatingRepository;
  readonly authRepo: PostgresAuthRepository;
  readonly service: AuthService;
  advance(seconds: number): void;
  now(): Date;
}

function createAuthDb(
  options: { ttlSeconds?: number; tokens?: string[]; playerIds?: string[] } = {},
): AuthDb {
  const harness = createTransactionalPgMem();
  const ratings = new PostgresRatingRepository(harness.pool);
  const authRepo = new PostgresAuthRepository(harness.pool);
  let nowMs = START.getTime();
  const pendingTokens = options.tokens === undefined ? null : [...options.tokens];
  const pendingPlayerIds = options.playerIds === undefined ? null : [...options.playerIds];
  const service = new AuthService(authRepo, ratings, {
    sessionTtlSeconds: options.ttlSeconds ?? 3600,
    now: () => new Date(nowMs),
    generateToken:
      pendingTokens === null
        ? undefined
        : () => {
            const next = pendingTokens.shift();
            if (next === undefined) throw new Error('test token queue exhausted');
            return next;
          },
    generatePlayerId:
      pendingPlayerIds === null
        ? undefined
        : () => {
            const next = pendingPlayerIds.shift();
            if (next === undefined) throw new Error('test player id queue exhausted');
            return next;
          },
  });
  return {
    harness,
    ratings,
    authRepo,
    service,
    advance(seconds: number) {
      nowMs += seconds * 1000;
    },
    now: () => new Date(nowMs),
  };
}

async function withAuthDb(
  run: (db: AuthDb) => Promise<void>,
  options: { ttlSeconds?: number } = {},
): Promise<void> {
  const db = createAuthDb(options);
  try {
    await run(db);
  } finally {
    await db.harness.end();
  }
}

async function rawSessions(harness: TransactionalPgMem): Promise<SessionRow[]> {
  return (
    await harness.rawQuery<SessionRow>(
      'SELECT token_hash, player_id, created_at, expires_at, revoked_at FROM auth_sessions ORDER BY token_hash',
    )
  ).rows;
}

async function rawRecoveryCodes(harness: TransactionalPgMem): Promise<RecoveryRow[]> {
  return (
    await harness.rawQuery<RecoveryRow>(
      'SELECT code_hash, player_id, created_at, revoked_at FROM auth_recovery_codes ORDER BY code_hash',
    )
  ).rows;
}

async function rawRatingPlayers(harness: TransactionalPgMem): Promise<RatingPlayerRow[]> {
  return (
    await harness.rawQuery<RatingPlayerRow>(
      'SELECT player_id, rating, rated_matches FROM rating_players ORDER BY player_id',
    )
  ).rows;
}

async function rawAccounts(harness: TransactionalPgMem): Promise<AccountRow[]> {
  return (await harness.rawQuery<AccountRow>('SELECT player_id, provider FROM auth_accounts')).rows;
}

describe('PostgresAuthRepository on pg-mem: VK sessions', () => {
  it('links one internal VK player, creates sessions and stores only token hashes', async () => {
    await withAuthDb(async (db) => {
      const first = await db.service.signInVk(vkLaunch(494075));

      expect(first.playerId).toBe('vk-494075');
      expect(first.expiresAt).toEqual(new Date(START.getTime() + 3600 * 1000));
      expect(isOpaqueToken(first.token)).toBe(true);
      expect(await rawRatingPlayers(db.harness)).toEqual([
        { player_id: 'vk-494075', rating: 1000, rated_matches: 0 },
      ]);
      expect(await rawAccounts(db.harness)).toEqual([{ player_id: 'vk-494075', provider: 'vk' }]);
      const identities = await db.harness.rawQuery<VkIdentityRow>(
        'SELECT vk_user_id, player_id FROM auth_vk_identities',
      );
      expect(identities.rows).toEqual([{ vk_user_id: '494075', player_id: 'vk-494075' }]);

      const sessions = await rawSessions(db.harness);
      expect(sessions).toHaveLength(1);
      expect(sessions[0]).toMatchObject({
        token_hash: hashOpaqueToken(first.token),
        player_id: 'vk-494075',
        revoked_at: null,
      });
      expect(sessions[0]?.token_hash).not.toBe(first.token);
      expect(sessions[0]?.expires_at).toEqual(first.expiresAt);
      expect(JSON.stringify(sessions)).not.toContain(first.token);
      expect(await db.service.getCurrentPlayer(first.token)).toEqual({
        playerId: 'vk-494075',
        rating: 1000,
      });
      expect(await db.service.authenticateSession(first.token)).toEqual({
        playerId: 'vk-494075',
        provider: 'vk',
        expiresAt: first.expiresAt,
      });

      const second = await db.service.signInVk(vkLaunch(494075));
      expect(second.playerId).toBe('vk-494075');
      expect(second.token).not.toBe(first.token);
      expect(await rawRatingPlayers(db.harness)).toHaveLength(1);
      expect(await rawAccounts(db.harness)).toHaveLength(1);
      expect((await db.harness.rawQuery('SELECT vk_user_id FROM auth_vk_identities')).rows).toHaveLength(1);
      expect(await rawSessions(db.harness)).toHaveLength(2);
      expect(await db.service.getCurrentPlayer(second.token)).toEqual({
        playerId: 'vk-494075',
        rating: 1000,
      });
      expect(db.harness.stats).toEqual({ commits: 2, rollbacks: 0, leakedTransactions: 0 });
    });
  });

  it('keeps the VK internal player and rating progress when signing in again', async () => {
    await withAuthDb(async (db) => {
      await db.service.signInVk(vkLaunch(494075));
      await db.ratings.registerPlayer('rival');
      const applied = await db.ratings.applyRatedMatch({
        matchId: 'vk-duel-1',
        rulesetVersion: 1,
        players: { a: 'vk-494075', b: 'rival' },
        outcome: 'A',
        rated: true,
      });
      expect(applied).toMatchObject({ ok: true, applied: true });

      const nextSession = await db.service.signInVk(vkLaunch(494075));

      expect(nextSession.playerId).toBe('vk-494075');
      expect(await db.service.getCurrentPlayer(nextSession.token)).toEqual({
        playerId: 'vk-494075',
        rating: 1016,
      });
      expect(await rawRatingPlayers(db.harness)).toEqual([
        { player_id: 'rival', rating: 984, rated_matches: 1 },
        { player_id: 'vk-494075', rating: 1016, rated_matches: 1 },
      ]);
    });
  });

  it('handles concurrent first sign-ins of the same VK user without duplicating the account', async () => {
    await withAuthDb(async (db) => {
      const [first, second] = await Promise.all([
        db.service.signInVk(vkLaunch(494075)),
        db.service.signInVk(vkLaunch(494075)),
      ]);

      expect(first.playerId).toBe('vk-494075');
      expect(second.playerId).toBe('vk-494075');
      expect(first.token).not.toBe(second.token);
      expect(await rawRatingPlayers(db.harness)).toHaveLength(1);
      expect(await rawAccounts(db.harness)).toHaveLength(1);
      expect(await rawSessions(db.harness)).toHaveLength(2);
      expect(db.harness.stats).toEqual({ commits: 2, rollbacks: 0, leakedTransactions: 0 });
    });
  });
});

describe('PostgresAuthRepository on pg-mem: Android guest accounts and recovery', () => {
  it('stores only token and recovery hashes and creates the guest rating player', async () => {
    await withAuthDb(async (db) => {
      const guest = await db.service.registerAndroidGuest();

      expect(guest.playerId).toMatch(/^guest-[0-9a-f-]{36}$/);
      expect(isOpaqueToken(guest.token)).toBe(true);
      expect(isOpaqueToken(guest.recoveryCode)).toBe(true);
      expect(guest.token).not.toBe(guest.recoveryCode);
      expect(await rawRatingPlayers(db.harness)).toEqual([
        { player_id: guest.playerId, rating: 1000, rated_matches: 0 },
      ]);
      expect(await rawAccounts(db.harness)).toEqual([
        { player_id: guest.playerId, provider: 'android_guest' },
      ]);

      const sessions = await rawSessions(db.harness);
      const recoveryCodes = await rawRecoveryCodes(db.harness);
      expect(sessions).toHaveLength(1);
      expect(sessions[0]).toMatchObject({
        token_hash: hashOpaqueToken(guest.token),
        player_id: guest.playerId,
        revoked_at: null,
      });
      expect(recoveryCodes).toHaveLength(1);
      expect(recoveryCodes[0]).toMatchObject({
        code_hash: hashOpaqueToken(guest.recoveryCode),
        player_id: guest.playerId,
        revoked_at: null,
      });
      const dump = JSON.stringify({ sessions, recoveryCodes });
      expect(dump).not.toContain(guest.token);
      expect(dump).not.toContain(guest.recoveryCode);
      expect(sessions[0]?.token_hash).not.toBe(guest.token);
      expect(recoveryCodes[0]?.code_hash).not.toBe(guest.recoveryCode);

      expect(await db.service.authenticateSession(guest.token)).toEqual({
        playerId: guest.playerId,
        provider: 'android_guest',
        expiresAt: guest.expiresAt,
      });
      expect(await db.service.getCurrentPlayer(guest.token)).toEqual({
        playerId: guest.playerId,
        rating: 1000,
      });
      expect(db.harness.stats).toEqual({ commits: 1, rollbacks: 0, leakedTransactions: 0 });
    });
  });

  it('reuses a recovery code for new sessions while preserving the player rating', async () => {
    await withAuthDb(async (db) => {
      const guest = await db.service.registerAndroidGuest();
      await db.ratings.registerPlayer('opponent');
      const applied = await db.ratings.applyRatedMatch({
        matchId: 'guest-duel-1',
        rulesetVersion: 1,
        players: { a: guest.playerId, b: 'opponent' },
        outcome: 'B',
        rated: true,
      });
      expect(applied).toMatchObject({ ok: true, applied: true });
      const beforeRecovery = await rawRatingPlayers(db.harness);

      db.advance(10);
      const firstRecovery = await db.service.recoverAndroidGuest(guest.recoveryCode);
      db.advance(10);
      const secondRecovery = await db.service.recoverAndroidGuest(guest.recoveryCode);

      if (firstRecovery === null || secondRecovery === null) throw new Error('expected recovery to succeed');
      expect(firstRecovery.playerId).toBe(guest.playerId);
      expect(secondRecovery.playerId).toBe(guest.playerId);
      expect(new Set([guest.token, firstRecovery.token, secondRecovery.token]).size).toBe(3);
      expect(firstRecovery.expiresAt).toEqual(new Date(START.getTime() + (3600 + 10) * 1000));
      expect(secondRecovery.expiresAt).toEqual(new Date(START.getTime() + (3600 + 20) * 1000));
      for (const token of [guest.token, firstRecovery.token, secondRecovery.token]) {
        expect(await db.service.getCurrentPlayer(token)).toEqual({
          playerId: guest.playerId,
          rating: 984,
        });
      }
      expect(await rawRatingPlayers(db.harness)).toEqual(beforeRecovery);
      expect(await rawSessions(db.harness)).toHaveLength(3);
      expect(await rawRecoveryCodes(db.harness)).toHaveLength(1);
      expect(JSON.stringify(await rawRecoveryCodes(db.harness))).not.toContain(guest.recoveryCode);
      expect(db.harness.stats).toEqual({ commits: 4, rollbacks: 0, leakedTransactions: 0 });
    });
  });

  it('does not accept session tokens as recovery codes or recovery codes as bearer tokens', async () => {
    await withAuthDb(async (db) => {
      const guest = await db.service.registerAndroidGuest();

      expect(await db.service.recoverAndroidGuest(guest.token)).toBeNull();
      expect(await db.service.authenticateSession(guest.recoveryCode)).toBeNull();
      expect(await db.service.getCurrentPlayer(guest.recoveryCode)).toBeNull();
      expect(await rawSessions(db.harness)).toHaveLength(1);
      expect(await rawRecoveryCodes(db.harness)).toHaveLength(1);
    });
  });

  it('expires Postgres sessions strictly at expiresAt while recovery issues a fresh session', async () => {
    await withAuthDb(
      async (db) => {
        const guest = await db.service.registerAndroidGuest();
        db.advance(99);
        expect(await db.service.getCurrentPlayer(guest.token)).not.toBeNull();
        db.advance(1);
        expect(await db.service.authenticateSession(guest.token)).toBeNull();
        expect(await db.service.getCurrentPlayer(guest.token)).toBeNull();

        const fresh = await db.service.recoverAndroidGuest(guest.recoveryCode);
        if (fresh === null) throw new Error('expected recovery to succeed');
        expect(fresh.expiresAt).toEqual(new Date(START.getTime() + 200 * 1000));
        expect(await db.service.getCurrentPlayer(fresh.token)).toEqual({
          playerId: guest.playerId,
          rating: 1000,
        });
        expect(await db.service.authenticateSession(guest.token)).toBeNull();
        expect(db.harness.stats).toEqual({ commits: 2, rollbacks: 0, leakedTransactions: 0 });
      },
      { ttlSeconds: 100 },
    );
  });

  it('revokes only the addressed session and returns a fresh recovery session', async () => {
    await withAuthDb(async (db) => {
      const guest = await db.service.registerAndroidGuest();
      const second = await db.service.recoverAndroidGuest(guest.recoveryCode);
      if (second === null) throw new Error('expected recovery to succeed');

      expect(await db.service.revokeSession(guest.token)).toBe(true);
      expect(await db.service.revokeSession(guest.token)).toBe(false);
      expect(await db.service.authenticateSession(guest.token)).toBeNull();
      expect(await db.service.getCurrentPlayer(guest.token)).toBeNull();
      expect(await db.service.getCurrentPlayer(second.token)).toEqual({
        playerId: guest.playerId,
        rating: 1000,
      });
      const sessions = await rawSessions(db.harness);
      expect(sessions.find((row) => row.token_hash === hashOpaqueToken(guest.token))?.revoked_at).toEqual(
        db.now(),
      );
      expect(sessions.find((row) => row.token_hash === hashOpaqueToken(second.token))?.revoked_at).toBeNull();

      const third = await db.service.recoverAndroidGuest(guest.recoveryCode);
      expect(third).not.toBeNull();
      if (third === null) throw new Error('expected recovery to succeed');
      expect(await db.service.getCurrentPlayer(third.token)).toEqual({
        playerId: guest.playerId,
        rating: 1000,
      });
      expect(db.harness.stats).toEqual({ commits: 3, rollbacks: 0, leakedTransactions: 0 });
    });
  });

  it('handles concurrent recovery attempts with distinct sessions for the same player', async () => {
    await withAuthDb(async (db) => {
      const guest = await db.service.registerAndroidGuest();

      const results = await Promise.all([
        db.service.recoverAndroidGuest(guest.recoveryCode),
        db.service.recoverAndroidGuest(guest.recoveryCode),
      ]);

      for (const result of results) {
        expect(result).not.toBeNull();
        if (result === null) throw new Error('expected recovery to succeed');
        expect(result.playerId).toBe(guest.playerId);
        expect(isOpaqueToken(result.token)).toBe(true);
        expect(await db.service.getCurrentPlayer(result.token)).toEqual({
          playerId: guest.playerId,
          rating: 1000,
        });
      }
      const tokens = results.map((result) => result?.token);
      expect(new Set(tokens).size).toBe(2);
      expect(await rawSessions(db.harness)).toHaveLength(3);
      expect(db.harness.stats).toEqual({ commits: 3, rollbacks: 0, leakedTransactions: 0 });
    });
  });

  it('revokes a session at most once under concurrent logout calls', async () => {
    await withAuthDb(async (db) => {
      const guest = await db.service.registerAndroidGuest();

      const results = await Promise.all([
        db.service.revokeSession(guest.token),
        db.service.revokeSession(guest.token),
      ]);

      expect(results.filter(Boolean)).toHaveLength(1);
      expect(results.filter((result) => !result)).toHaveLength(1);
      expect(await db.service.authenticateSession(guest.token)).toBeNull();
      expect(db.harness.stats.leakedTransactions).toBe(0);
    });
  });

  it('returns null/false for malformed and unknown credentials without creating rows', async () => {
    await withAuthDb(async (db) => {
      await db.service.registerAndroidGuest();
      const unknown = generateOpaqueToken();
      for (const credential of ['', 'short', unknown]) {
        expect(await db.service.recoverAndroidGuest(credential)).toBeNull();
        expect(await db.service.authenticateSession(credential)).toBeNull();
        expect(await db.service.getCurrentPlayer(credential)).toBeNull();
        expect(await db.service.revokeSession(credential)).toBe(false);
      }
      expect(await rawSessions(db.harness)).toHaveLength(1);
      expect(await rawRecoveryCodes(db.harness)).toHaveLength(1);
    });
  });
});

describe('PostgresAuthRepository on pg-mem: rollback', () => {
  it('rolls back rating, account, identity, recovery and session writes when guest session insert fails', async () => {
    await withAuthDb(async (db) => {
      const injected = new Error('injected session insert failure');
      const faultyPool = interceptPool(db.harness.pool, (call) =>
        call.scope === 'client' && /insert\s+into\s+auth_sessions/i.test(call.text)
          ? { kind: 'fail', error: injected }
          : { kind: 'pass' },
      );
      const faultyRepo = new PostgresAuthRepository(faultyPool);
      const faultyService = new AuthService(faultyRepo, db.ratings, {
        sessionTtlSeconds: 3600,
        now: () => db.now(),
      });
      db.harness.log.length = 0;

      await expect(faultyService.registerAndroidGuest()).rejects.toBe(injected);

      expect(await rawRatingPlayers(db.harness)).toEqual([]);
      expect(await rawAccounts(db.harness)).toEqual([]);
      expect(await rawRecoveryCodes(db.harness)).toEqual([]);
      expect(await rawSessions(db.harness)).toEqual([]);
      expect(db.harness.stats).toEqual({ commits: 0, rollbacks: 1, leakedTransactions: 0 });
      expect(
        db.harness.log.some((entry) => entry.scope === 'client' && /^\s*ROLLBACK/i.test(entry.text.trim())),
      ).toBe(true);
    });
  });

  it('rolls back VK player/account/identity writes when the VK session insert fails', async () => {
    await withAuthDb(async (db) => {
      const injected = new Error('injected VK session failure');
      const faultyPool = interceptPool(db.harness.pool, (call) =>
        call.scope === 'client' && /insert\s+into\s+auth_sessions/i.test(call.text)
          ? { kind: 'fail', error: injected }
          : { kind: 'pass' },
      );
      const faultyService = new AuthService(new PostgresAuthRepository(faultyPool), db.ratings, {
        sessionTtlSeconds: 3600,
        now: () => db.now(),
      });

      await expect(faultyService.signInVk(vkLaunch(494075))).rejects.toBe(injected);

      expect(await rawRatingPlayers(db.harness)).toEqual([]);
      expect(await rawAccounts(db.harness)).toEqual([]);
      expect(await db.harness.rawQuery('SELECT * FROM auth_vk_identities')).toMatchObject({ rows: [] });
      expect(await rawSessions(db.harness)).toEqual([]);
      expect(db.harness.stats).toEqual({ commits: 0, rollbacks: 1, leakedTransactions: 0 });
    });
  });
});
