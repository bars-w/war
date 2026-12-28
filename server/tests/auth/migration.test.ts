import { describe, expect, it } from 'vitest';

import { createTransactionalPgMem, type TransactionalPgMem } from '../helpers/pg-mem-harness';

const T0 = new Date('2026-01-01T00:00:00.000Z');
const T1 = new Date('2026-01-01T01:00:00.000Z');

async function withMigratedDb(run: (harness: TransactionalPgMem) => Promise<void>): Promise<void> {
  const harness = createTransactionalPgMem();
  try {
    await run(harness);
  } finally {
    await harness.end();
  }
}

async function seedPlayer(harness: TransactionalPgMem, playerId: string, provider = 'vk'): Promise<void> {
  await harness.rawQuery('INSERT INTO rating_players (player_id) VALUES ($1)', [playerId]);
  await harness.rawQuery('INSERT INTO auth_accounts (player_id, provider) VALUES ($1, $2)', [
    playerId,
    provider,
  ]);
}

describe('PostgreSQL accounts/sessions migration (pg-mem emulator)', () => {
  it('applies both migrations and stores valid normalized account, session and recovery rows', async () => {
    await withMigratedDb(async (harness) => {
      expect((await harness.rawQuery('SELECT * FROM auth_accounts')).rows).toEqual([]);
      expect((await harness.rawQuery('SELECT * FROM auth_vk_identities')).rows).toEqual([]);
      expect((await harness.rawQuery('SELECT * FROM auth_sessions')).rows).toEqual([]);
      expect((await harness.rawQuery('SELECT * FROM auth_recovery_codes')).rows).toEqual([]);

      await seedPlayer(harness, 'vk-1');
      await seedPlayer(harness, 'guest-1', 'android_guest');
      await harness.rawQuery('INSERT INTO auth_vk_identities (vk_user_id, player_id) VALUES ($1, $2)', [
        '1',
        'vk-1',
      ]);
      await harness.rawQuery(
        'INSERT INTO auth_sessions (token_hash, player_id, created_at, expires_at) VALUES ($1, $2, $3, $4)',
        ['a'.repeat(64), 'vk-1', T0, T1],
      );
      await harness.rawQuery(
        'INSERT INTO auth_recovery_codes (code_hash, player_id, created_at) VALUES ($1, $2, $3)',
        ['b'.repeat(64), 'guest-1', T0],
      );

      expect((await harness.rawQuery('SELECT * FROM auth_accounts')).rows).toHaveLength(2);
      expect((await harness.rawQuery('SELECT * FROM auth_vk_identities')).rows).toHaveLength(1);
      expect((await harness.rawQuery('SELECT * FROM auth_sessions')).rows).toEqual([
        expect.objectContaining({ token_hash: 'a'.repeat(64), player_id: 'vk-1', revoked_at: null }),
      ]);
      expect((await harness.rawQuery('SELECT * FROM auth_recovery_codes')).rows).toEqual([
        expect.objectContaining({ code_hash: 'b'.repeat(64), player_id: 'guest-1', revoked_at: null }),
      ]);
    });
  });

  it('enforces account foreign keys, provider values and uniqueness', async () => {
    await withMigratedDb(async (harness) => {
      await expect(
        harness.rawQuery('INSERT INTO auth_accounts (player_id, provider) VALUES ($1, $2)', ['ghost', 'vk']),
      ).rejects.toThrow();

      await harness.rawQuery('INSERT INTO rating_players (player_id) VALUES ($1)', ['p1']);
      await harness.rawQuery('INSERT INTO auth_accounts (player_id, provider) VALUES ($1, $2)', ['p1', 'vk']);
      await expect(
        harness.rawQuery('INSERT INTO auth_accounts (player_id, provider) VALUES ($1, $2)', [
          'p1',
          'android_guest',
        ]),
      ).rejects.toThrow();

      await harness.rawQuery('INSERT INTO rating_players (player_id) VALUES ($1)', ['p2']);
      await expect(
        harness.rawQuery('INSERT INTO auth_accounts (player_id, provider) VALUES ($1, $2)', ['p2', 'google']),
      ).rejects.toThrow();
      expect((await harness.rawQuery('SELECT * FROM auth_accounts')).rows).toHaveLength(1);
    });
  });

  it('enforces VK identity foreign keys, uniqueness and non-empty ids', async () => {
    await withMigratedDb(async (harness) => {
      await seedPlayer(harness, 'vk-1');
      await harness.rawQuery('INSERT INTO auth_vk_identities (vk_user_id, player_id) VALUES ($1, $2)', [
        '494075',
        'vk-1',
      ]);

      await expect(
        harness.rawQuery('INSERT INTO auth_vk_identities (vk_user_id, player_id) VALUES ($1, $2)', [
          '494075',
          'ghost',
        ]),
      ).rejects.toThrow();
      await expect(
        harness.rawQuery('INSERT INTO auth_vk_identities (vk_user_id, player_id) VALUES ($1, $2)', [
          '494075',
          'vk-1',
        ]),
      ).rejects.toThrow();
      await seedPlayer(harness, 'vk-2');
      await expect(
        harness.rawQuery('INSERT INTO auth_vk_identities (vk_user_id, player_id) VALUES ($1, $2)', [
          '1',
          'vk-1',
        ]),
      ).rejects.toThrow();
      await expect(
        harness.rawQuery('INSERT INTO auth_vk_identities (vk_user_id, player_id) VALUES ($1, $2)', [
          '',
          'vk-2',
        ]),
      ).rejects.toThrow();
      expect((await harness.rawQuery('SELECT * FROM auth_vk_identities')).rows).toHaveLength(1);
    });
  });

  it('enforces session hashes, account FK, expiry ordering and revocation ordering', async () => {
    await withMigratedDb(async (harness) => {
      await seedPlayer(harness, 'guest-1', 'android_guest');
      await harness.rawQuery(
        'INSERT INTO auth_sessions (token_hash, player_id, created_at, expires_at) VALUES ($1, $2, $3, $4)',
        ['a'.repeat(64), 'guest-1', T0, T1],
      );

      const insertSession = (hash: string, playerId: string, createdAt: Date, expiresAt: Date) =>
        harness.rawQuery(
          'INSERT INTO auth_sessions (token_hash, player_id, created_at, expires_at) VALUES ($1, $2, $3, $4)',
          [hash, playerId, createdAt, expiresAt],
        );

      await expect(insertSession('a'.repeat(64), 'guest-1', T0, T1)).rejects.toThrow();
      await expect(insertSession('c'.repeat(64), 'ghost', T0, T1)).rejects.toThrow();
      await expect(insertSession('', 'guest-1', T0, T1)).rejects.toThrow();
      await expect(insertSession('d'.repeat(64), 'guest-1', T1, T0)).rejects.toThrow();
      await expect(insertSession('e'.repeat(64), 'guest-1', T1, T1)).rejects.toThrow();
      await expect(
        harness.rawQuery('UPDATE auth_sessions SET revoked_at = $2 WHERE token_hash = $1', [
          'a'.repeat(64),
          new Date(T0.getTime() - 1000),
        ]),
      ).rejects.toThrow();

      await harness.rawQuery(
        'UPDATE auth_sessions SET revoked_at = $2, expires_at = $3 WHERE token_hash = $1',
        ['a'.repeat(64), T1, T1],
      );
      expect((await harness.rawQuery('SELECT * FROM auth_sessions')).rows).toEqual([
        expect.objectContaining({ token_hash: 'a'.repeat(64), revoked_at: T1 }),
      ]);
    });
  });

  it('enforces recovery code hashes, account FK and uniqueness', async () => {
    await withMigratedDb(async (harness) => {
      await seedPlayer(harness, 'guest-1', 'android_guest');
      await harness.rawQuery(
        'INSERT INTO auth_recovery_codes (code_hash, player_id, created_at) VALUES ($1, $2, $3)',
        ['b'.repeat(64), 'guest-1', T0],
      );

      const insertCode = (hash: string, playerId: string) =>
        harness.rawQuery(
          'INSERT INTO auth_recovery_codes (code_hash, player_id, created_at) VALUES ($1, $2, $3)',
          [hash, playerId, T0],
        );

      await expect(insertCode('b'.repeat(64), 'guest-1')).rejects.toThrow();
      await expect(insertCode('c'.repeat(64), 'ghost')).rejects.toThrow();
      await expect(insertCode('', 'guest-1')).rejects.toThrow();
      await expect(
        harness.rawQuery('UPDATE auth_recovery_codes SET revoked_at = $2 WHERE code_hash = $1', [
          'b'.repeat(64),
          new Date(T0.getTime() - 1000),
        ]),
      ).rejects.toThrow();
      await harness.rawQuery('UPDATE auth_recovery_codes SET revoked_at = $2 WHERE code_hash = $1', [
        'b'.repeat(64),
        T1,
      ]);
      expect((await harness.rawQuery('SELECT * FROM auth_recovery_codes')).rows).toEqual([
        expect.objectContaining({ code_hash: 'b'.repeat(64), revoked_at: T1 }),
      ]);
    });
  });
});
