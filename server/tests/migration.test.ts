import { describe, expect, it } from 'vitest';

import { createTransactionalPgMem, type TransactionalPgMem } from './helpers/pg-mem-harness';

const INSERT_MATCH_SQL = `
  INSERT INTO rating_matches (
    match_id, ruleset_version, ruleset_version_type, player_a, player_b, outcome, rating_applied,
    a_rating_before, a_rating_after, a_delta, a_matches_before, a_matches_after,
    b_rating_before, b_rating_after, b_delta, b_matches_before, b_matches_after
  ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)
`;

interface MatchParams {
  matchId?: string;
  ruleset?: string;
  rulesetType?: string;
  playerA?: string;
  playerB?: string;
  outcome?: string;
  ratingApplied?: boolean;
  aRatingBefore?: number;
  aRatingAfter?: number;
  aDelta?: number;
  aMatchesBefore?: number;
  aMatchesAfter?: number;
  bRatingBefore?: number;
  bRatingAfter?: number;
  bDelta?: number;
  bMatchesBefore?: number;
  bMatchesAfter?: number;
}

function matchParams(overrides: MatchParams = {}): unknown[] {
  const p: Required<MatchParams> = {
    matchId: 'm1',
    ruleset: '1',
    rulesetType: 'number',
    playerA: 'alice',
    playerB: 'bob',
    outcome: 'A',
    ratingApplied: true,
    aRatingBefore: 1000,
    aRatingAfter: 1016,
    aDelta: 16,
    aMatchesBefore: 0,
    aMatchesAfter: 1,
    bRatingBefore: 1000,
    bRatingAfter: 984,
    bDelta: -16,
    bMatchesBefore: 0,
    bMatchesAfter: 1,
    ...overrides,
  };
  return [
    p.matchId,
    p.ruleset,
    p.rulesetType,
    p.playerA,
    p.playerB,
    p.outcome,
    p.ratingApplied,
    p.aRatingBefore,
    p.aRatingAfter,
    p.aDelta,
    p.aMatchesBefore,
    p.aMatchesAfter,
    p.bRatingBefore,
    p.bRatingAfter,
    p.bDelta,
    p.bMatchesBefore,
    p.bMatchesAfter,
  ];
}

async function addPlayer(harness: TransactionalPgMem, playerId: string): Promise<void> {
  await harness.rawQuery('INSERT INTO rating_players (player_id) VALUES ($1)', [playerId]);
}

describe('PostgreSQL rating schema (exercised on pg-mem emulator)', () => {
  it('applies the migration cleanly and stores valid player and match rows', async () => {
    const harness = createTransactionalPgMem();
    try {
      expect((await harness.rawQuery('SELECT * FROM rating_players')).rows).toEqual([]);
      expect((await harness.rawQuery('SELECT * FROM rating_matches')).rows).toEqual([]);

      await addPlayer(harness, 'alice');
      await addPlayer(harness, 'bob');
      await harness.rawQuery(INSERT_MATCH_SQL, matchParams());

      expect((await harness.rawQuery('SELECT * FROM rating_players')).rows).toHaveLength(2);
      expect((await harness.rawQuery('SELECT match_id FROM rating_matches')).rows).toEqual([
        { match_id: 'm1' },
      ]);
    } finally {
      await harness.end();
    }
  });

  it('enforces the player primary key, rating floor and non-negative counters', async () => {
    const harness = createTransactionalPgMem();
    try {
      await addPlayer(harness, 'alice');

      await expect(addPlayer(harness, 'alice')).rejects.toThrow();
      await expect(
        harness.rawQuery('INSERT INTO rating_players (player_id, rating) VALUES ($1, $2)', ['low', 99]),
      ).rejects.toThrow();
      await expect(
        harness.rawQuery('INSERT INTO rating_players (player_id, rated_matches) VALUES ($1, $2)', [
          'negative',
          -1,
        ]),
      ).rejects.toThrow();
      await expect(
        harness.rawQuery('INSERT INTO rating_players (player_id) VALUES ($1)', ['']),
      ).rejects.toThrow();
      await expect(
        harness.rawQuery('UPDATE rating_players SET rating = 99 WHERE player_id = $1', ['alice']),
      ).rejects.toThrow();
      await expect(
        harness.rawQuery('UPDATE rating_players SET rated_matches = -1 WHERE player_id = $1', ['alice']),
      ).rejects.toThrow();

      expect((await harness.rawQuery('SELECT * FROM rating_players')).rows).toEqual([
        expect.objectContaining({ player_id: 'alice', rating: 1000, rated_matches: 0 }),
      ]);

      await harness.rawQuery(
        'UPDATE rating_players SET rating = 100, rated_matches = 0 WHERE player_id = $1',
        ['alice'],
      );
      expect((await harness.rawQuery('SELECT * FROM rating_players')).rows[0]).toMatchObject({
        rating: 100,
        rated_matches: 0,
      });
    } finally {
      await harness.end();
    }
  });

  it('enforces foreign keys to existing players on both seats', async () => {
    const harness = createTransactionalPgMem();
    try {
      await addPlayer(harness, 'alice');

      await expect(harness.rawQuery(INSERT_MATCH_SQL, matchParams({ playerB: 'ghost' }))).rejects.toThrow();
      await expect(harness.rawQuery(INSERT_MATCH_SQL, matchParams({ playerA: 'ghost' }))).rejects.toThrow();

      await addPlayer(harness, 'bob');
      await expect(harness.rawQuery(INSERT_MATCH_SQL, matchParams())).resolves.toBeDefined();
    } finally {
      await harness.end();
    }
  });

  it('rejects the same player on both seats, even with otherwise valid numbers', async () => {
    const harness = createTransactionalPgMem();
    try {
      await addPlayer(harness, 'alice');

      await expect(harness.rawQuery(INSERT_MATCH_SQL, matchParams({ playerB: 'alice' }))).rejects.toThrow();
      expect((await harness.rawQuery('SELECT * FROM rating_matches')).rows).toEqual([]);
    } finally {
      await harness.end();
    }
  });

  it('rejects matches whose outcome, ratingApplied flag or counters contradict each other', async () => {
    const harness = createTransactionalPgMem();
    try {
      await addPlayer(harness, 'alice');
      await addPlayer(harness, 'bob');

      const invalidOverrides: MatchParams[] = [
        { outcome: 'persuasive-win' },
        { outcome: 'draw', ratingApplied: true },
        { outcome: 'A', ratingApplied: false },
        { aDelta: 15, aRatingAfter: 1016 },
        { aDelta: 16, bDelta: -15 },
        { aMatchesAfter: 2 },
        {
          outcome: 'draw',
          ratingApplied: false,
          aDelta: 16,
          aRatingAfter: 1016,
          bDelta: -16,
          bRatingAfter: 984,
        },
        {
          outcome: 'draw',
          ratingApplied: false,
          aDelta: 0,
          aRatingAfter: 1000,
          bDelta: 0,
          bRatingAfter: 1000,
          aMatchesAfter: 1,
        },
        { aRatingAfter: 99, aDelta: -901 },
        { rulesetType: 'json' },
        { matchId: '' },
      ];
      for (const [index, overrides] of invalidOverrides.entries()) {
        await expect(
          harness.rawQuery(INSERT_MATCH_SQL, matchParams({ matchId: `bad-${index}`, ...overrides })),
          `expected override #${index} ${JSON.stringify(overrides)} to be rejected`,
        ).rejects.toThrow();
      }

      expect((await harness.rawQuery('SELECT * FROM rating_matches')).rows).toEqual([]);

      await harness.rawQuery(
        INSERT_MATCH_SQL,
        matchParams({
          matchId: 'draw-ok',
          outcome: 'draw',
          ratingApplied: false,
          aDelta: 0,
          aRatingAfter: 1000,
          aMatchesAfter: 0,
          bDelta: 0,
          bRatingAfter: 1000,
          bMatchesAfter: 0,
        }),
      );
      await expect(harness.rawQuery(INSERT_MATCH_SQL, matchParams({ matchId: 'draw-ok' }))).rejects.toThrow();
    } finally {
      await harness.end();
    }
  });
});
