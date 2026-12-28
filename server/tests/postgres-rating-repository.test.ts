import type { Pool, QueryResultRow } from 'pg';
import { describe, expect, expectTypeOf, it } from 'vitest';

import type {
  RatingLedgerMatchRequest,
  RatingLedgerRulesetVersion,
} from '../../src/features/rating/rating-ledger';
import {
  RATING_START,
  calculateRatedMatch,
  type MatchOutcome,
  type RatingPlayer,
} from '../../src/features/rating/rating';
import { PostgresRatingRepository } from '../src/postgres-rating-repository';
import type { PgPool } from '../src/postgres-rating-repository';
import {
  createTransactionalPgMem,
  interceptPool,
  type QueryCall,
  type TransactionalPgMem,
} from './helpers/pg-mem-harness';

interface PlayerRow extends QueryResultRow {
  player_id: string;
  rating: number;
  rated_matches: number;
}

interface MatchRow extends QueryResultRow {
  match_id: string;
  ruleset_version: string;
  ruleset_version_type: string;
  player_a: string;
  player_b: string;
  outcome: string;
  rating_applied: boolean;
}

function request(
  overrides: Partial<{
    matchId: string;
    rulesetVersion: RatingLedgerRulesetVersion;
    a: string;
    b: string;
    outcome: MatchOutcome;
  }> = {},
): RatingLedgerMatchRequest {
  return {
    matchId: overrides.matchId ?? 'match-1',
    rulesetVersion: overrides.rulesetVersion ?? 1,
    players: { a: overrides.a ?? 'alice', b: overrides.b ?? 'bob' },
    outcome: overrides.outcome ?? 'A',
    rated: true,
  };
}

async function withRatingDb(
  run: (harness: TransactionalPgMem, repo: PostgresRatingRepository) => Promise<void>,
): Promise<void> {
  const harness = createTransactionalPgMem();
  try {
    await run(harness, new PostgresRatingRepository(harness.pool));
  } finally {
    await harness.end();
  }
}

async function register(repo: PostgresRatingRepository, ...ids: readonly string[]): Promise<void> {
  for (const id of ids) {
    const result = await repo.registerPlayer(id);
    expect(result).toMatchObject({
      ok: true,
      created: true,
      player: { rating: RATING_START, matchesPlayed: 0 },
    });
  }
}

async function playerRow(harness: TransactionalPgMem, playerId: string): Promise<PlayerRow | undefined> {
  const result = await harness.rawQuery<PlayerRow>(
    'SELECT player_id, rating, rated_matches FROM rating_players WHERE player_id = $1',
    [playerId],
  );
  return result.rows[0];
}

async function matchRows(harness: TransactionalPgMem): Promise<MatchRow[]> {
  const result = await harness.rawQuery<MatchRow>(
    'SELECT match_id, ruleset_version, ruleset_version_type, player_a, player_b, outcome, rating_applied FROM rating_matches',
  );
  return result.rows;
}

function resetStats(harness: TransactionalPgMem): void {
  harness.stats.commits = 0;
  harness.stats.rollbacks = 0;
  harness.stats.leakedTransactions = 0;
}

function isLockQuery(text: string): boolean {
  return /for\s+update/i.test(text);
}

function isMatchInsert(text: string): boolean {
  return /insert\s+into\s+rating_matches/i.test(text);
}

function isPlayerUpdate(text: string): boolean {
  return /^\s*update\s+rating_players/i.test(text);
}

function isMatchLookup(call: QueryCall): boolean {
  return (
    call.scope === 'client' &&
    /from\s+rating_matches/i.test(call.text) &&
    /where\s+match_id\s*=\s*\$1/i.test(call.text)
  );
}

function hideFirstMatchLookup(base: PgPool, matchId: string): { pool: PgPool; wasHidden: () => boolean } {
  let hidden = false;
  const pool = interceptPool(base, (call) => {
    if (!hidden && isMatchLookup(call) && call.values[0] === matchId) {
      hidden = true;
      return { kind: 'respond', rows: [] };
    }
    return { kind: 'pass' };
  });
  return { pool, wasHidden: () => hidden };
}

function initialPlayers(): Record<string, RatingPlayer> {
  return {
    alice: { rating: RATING_START, matchesPlayed: 0 },
    bob: { rating: RATING_START, matchesPlayed: 0 },
    carol: { rating: RATING_START, matchesPlayed: 0 },
  };
}

function simulateOrder(
  start: Record<string, RatingPlayer>,
  requests: readonly RatingLedgerMatchRequest[],
): Record<string, RatingPlayer> {
  const players: Record<string, RatingPlayer> = { ...start };
  for (const match of requests) {
    const a = players[match.players.a];
    const b = players[match.players.b];
    if (a === undefined || b === undefined) throw new Error('simulation seed is missing a player');
    const result = calculateRatedMatch({ a, b, outcome: match.outcome });
    players[match.players.a] = { rating: result.a.rating, matchesPlayed: result.a.matchesPlayed };
    players[match.players.b] = { rating: result.b.rating, matchesPlayed: result.b.matchesPlayed };
  }
  return players;
}

describe('PostgresRatingRepository pool port', () => {
  it('accepts a real pg.Pool through the structural interface without adapters', () => {
    expectTypeOf<Pool>().toMatchTypeOf<PgPool>();
    expectTypeOf<Pool>().not.toBeAny();
  });
});

describe('PostgresRatingRepository on pg-mem: registration', () => {
  it('registers a player once and a repeat registration never resets rating progress', async () => {
    await withRatingDb(async (harness, repo) => {
      const first = await repo.registerPlayer('alice');
      expect(first).toEqual({
        ok: true,
        created: true,
        player: { rating: RATING_START, matchesPlayed: 0 },
      });
      expect(await playerRow(harness, 'alice')).toMatchObject({ rating: 1000, rated_matches: 0 });

      await register(repo, 'bob');
      const applied = await repo.applyRatedMatch(request());
      expect(applied).toMatchObject({ ok: true, applied: true });

      const repeat = await repo.registerPlayer('alice');

      expect(repeat).toEqual({ ok: true, created: false, player: { rating: 1016, matchesPlayed: 1 } });
      expect(await playerRow(harness, 'alice')).toMatchObject({ rating: 1016, rated_matches: 1 });
      expect(await repo.getPlayer('alice')).toEqual({ rating: 1016, matchesPlayed: 1 });
      expect(await repo.getPlayer('nobody')).toBeNull();
      expect(await repo.getPlayer('bad id')).toBeNull();
      expect(harness.stats.leakedTransactions).toBe(0);
    });
  });

  it('handles concurrent registrations of the same id with exactly one insert', async () => {
    await withRatingDb(async (harness, repo) => {
      const results = await Promise.all([
        repo.registerPlayer('carol'),
        repo.registerPlayer('carol'),
        repo.registerPlayer('carol'),
      ]);

      const created = results.filter((result) => result.ok && result.created);
      const repeats = results.filter((result) => result.ok && !result.created);
      expect(created).toHaveLength(1);
      expect(repeats).toHaveLength(2);
      for (const result of results) {
        expect(result).toMatchObject({ ok: true, player: { rating: 1000, matchesPlayed: 0 } });
      }
      expect((await harness.rawQuery('SELECT * FROM rating_players')).rows).toHaveLength(1);
      expect(harness.stats.leakedTransactions).toBe(0);
    });
  });

  it.each(['', '__proto__', 'constructor', 'prototype', 'bad id', 'x'.repeat(65)])(
    'rejects unsafe player id %j without writing a row',
    async (playerId) => {
      await withRatingDb(async (harness, repo) => {
        const result = await repo.registerPlayer(playerId);

        expect(result).toMatchObject({ ok: false, reason: 'invalid_player_id' });
        expect((await harness.rawQuery('SELECT * FROM rating_players')).rows).toEqual([]);
        expect(await repo.getPlayer(playerId)).toBeNull();
      });
    },
  );
});

describe('PostgresRatingRepository on pg-mem: decisive rated matches', () => {
  it('computes Elo from locked database rows and updates both players and the audit record', async () => {
    await withRatingDb(async (harness, repo) => {
      await register(repo, 'alice', 'bob');
      const expected = calculateRatedMatch({
        a: { rating: 1000, matchesPlayed: 0 },
        b: { rating: 1000, matchesPlayed: 0 },
        outcome: 'A',
      });
      harness.log.length = 0;
      resetStats(harness);

      const result = await repo.applyRatedMatch(request({ matchId: 'duel-1' }));

      expect(result.ok).toBe(true);
      if (!result.ok || !result.applied) throw new Error('expected a newly applied match');
      expect(result.record).toEqual({
        matchId: 'duel-1',
        rulesetVersion: 1,
        playerA: 'alice',
        playerB: 'bob',
        outcome: 'A',
        ratingApplied: true,
        a: {
          playerId: 'alice',
          ratingBefore: 1000,
          ratingAfter: expected.a.rating,
          delta: expected.a.delta,
          matchesPlayedBefore: 0,
          matchesPlayedAfter: 1,
          tier: expected.a.tier,
        },
        b: {
          playerId: 'bob',
          ratingBefore: 1000,
          ratingAfter: expected.b.rating,
          delta: expected.b.delta,
          matchesPlayedBefore: 0,
          matchesPlayedAfter: 1,
          tier: expected.b.tier,
        },
      });
      expect(result.record.a).toMatchObject({ ratingAfter: 1016, delta: 16 });
      expect(result.record.b).toMatchObject({ ratingAfter: 984, delta: -16 });
      expect(await playerRow(harness, 'alice')).toMatchObject({ rating: 1016, rated_matches: 1 });
      expect(await playerRow(harness, 'bob')).toMatchObject({ rating: 984, rated_matches: 1 });
      expect(await repo.getPlayer('alice')).toEqual({ rating: 1016, matchesPlayed: 1 });
      expect(await repo.getMatch('duel-1')).toEqual(result.record);
      expect(await repo.getMatch('missing')).toBeNull();

      const clientLog = harness.log.filter((entry) => entry.scope === 'client');
      expect(clientLog[0]?.text.trim().toUpperCase()).toMatch(/^BEGIN/);
      expect(clientLog.at(-1)?.text.trim()).toBe('COMMIT');
      expect(clientLog.some((entry) => /^ROLLBACK/i.test(entry.text.trim()))).toBe(false);
      expect(harness.stats).toEqual({ commits: 1, rollbacks: 0, leakedTransactions: 0 });
    });
  });

  it('locks both player rows with SELECT ... FOR UPDATE in ascending id order regardless of seats', async () => {
    await withRatingDb(async (harness, repo) => {
      await register(repo, 'alice', 'zoe');
      harness.log.length = 0;
      resetStats(harness);

      const result = await repo.applyRatedMatch(
        request({ matchId: 'zoe-vs-alice', a: 'zoe', b: 'alice', outcome: 'A' }),
      );

      expect(result.ok).toBe(true);
      if (!result.ok || !result.applied) throw new Error('expected match to apply');
      expect(result.record).toMatchObject({
        playerA: 'zoe',
        playerB: 'alice',
        a: { playerId: 'zoe', ratingBefore: 1000, ratingAfter: 1016, delta: 16 },
        b: { playerId: 'alice', ratingBefore: 1000, ratingAfter: 984, delta: -16 },
      });
      const lockQueries = harness.log.filter((entry) => entry.scope === 'client' && isLockQuery(entry.text));
      expect(lockQueries).toHaveLength(2);
      expect(lockQueries.map((entry) => entry.values[0])).toEqual(['alice', 'zoe']);
      for (const lock of lockQueries) {
        expect(lock.text).toMatch(
          /SELECT[\s\S]*FROM\s+rating_players[\s\S]*WHERE\s+player_id\s*=\s*\$1[\s\S]*FOR\s+UPDATE/i,
        );
      }
      expect(await repo.getPlayer('zoe')).toEqual({ rating: 1016, matchesPlayed: 1 });
      expect(await repo.getPlayer('alice')).toEqual({ rating: 984, matchesPlayed: 1 });
      expect(await playerRow(harness, 'zoe')).toMatchObject({ rating: 1016, rated_matches: 1 });
      expect(await playerRow(harness, 'alice')).toMatchObject({ rating: 984, rated_matches: 1 });
      const stored = await harness.rawQuery<MatchRow>(
        'SELECT player_a, player_b, outcome, rating_applied FROM rating_matches WHERE match_id = $1',
        ['zoe-vs-alice'],
      );
      expect(stored.rows[0]).toEqual({
        player_a: 'zoe',
        player_b: 'alice',
        outcome: 'A',
        rating_applied: true,
      });
    });
  });

  it('chains twelve matches from stored ratings and counters, crossing from K=32 to K=20', async () => {
    await withRatingDb(async (harness, repo) => {
      await register(repo, 'alice', 'bob');
      let oracleA: RatingPlayer = { rating: 1000, matchesPlayed: 0 };
      let oracleB: RatingPlayer = { rating: 1000, matchesPlayed: 0 };
      const deltas: number[] = [];

      for (let index = 0; index < 12; index += 1) {
        const outcome: MatchOutcome = index % 2 === 0 ? 'A' : 'B';
        const expected = calculateRatedMatch({ a: oracleA, b: oracleB, outcome });
        const result = await repo.applyRatedMatch(request({ matchId: `chain-${index}`, outcome }));

        expect(result.ok).toBe(true);
        if (!result.ok || !result.applied) throw new Error(`expected chain match ${index} to apply`);
        expect(result.record.a).toMatchObject({
          ratingBefore: oracleA.rating,
          ratingAfter: expected.a.rating,
          delta: expected.a.delta,
          matchesPlayedBefore: oracleA.matchesPlayed,
          matchesPlayedAfter: expected.a.matchesPlayed,
        });
        expect(result.record.b).toMatchObject({
          ratingBefore: oracleB.rating,
          ratingAfter: expected.b.rating,
          delta: expected.b.delta,
          matchesPlayedBefore: oracleB.matchesPlayed,
          matchesPlayedAfter: expected.b.matchesPlayed,
        });
        expect(result.record.a.delta + result.record.b.delta).toBe(0);
        deltas.push(Math.abs(result.record.a.delta));
        oracleA = { rating: expected.a.rating, matchesPlayed: expected.a.matchesPlayed };
        oracleB = { rating: expected.b.rating, matchesPlayed: expected.b.matchesPlayed };
        expect(await repo.getPlayer('alice')).toEqual(oracleA);
        expect(await repo.getPlayer('bob')).toEqual(oracleB);
      }

      expect(oracleA.matchesPlayed).toBe(12);
      expect(oracleB.matchesPlayed).toBe(12);
      expect(deltas).toHaveLength(12);
      expect(await playerRow(harness, 'alice')).toMatchObject({
        rating: oracleA.rating,
        rated_matches: 12,
      });
      expect(await playerRow(harness, 'bob')).toMatchObject({ rating: oracleB.rating, rated_matches: 12 });
      expect(await matchRows(harness)).toHaveLength(12);
      expect(harness.stats.leakedTransactions).toBe(0);
    });
  });

  it('uses different K factors from the stored counters: veteran K=20 vs newcomer K=32', async () => {
    await withRatingDb(async (harness, repo) => {
      await register(repo, 'veteran', 'rookie');
      await harness.rawQuery('UPDATE rating_players SET rated_matches = 10 WHERE player_id = $1', [
        'veteran',
      ]);

      const result = await repo.applyRatedMatch(
        request({ matchId: 'mixed-k', a: 'veteran', b: 'rookie', outcome: 'A' }),
      );

      expect(result.ok).toBe(true);
      if (!result.ok || !result.applied) throw new Error('expected mixed-K match to apply');
      expect(result.record.a).toMatchObject({
        ratingBefore: 1000,
        ratingAfter: 1013,
        delta: 13,
        matchesPlayedBefore: 10,
        matchesPlayedAfter: 11,
      });
      expect(result.record.b).toMatchObject({
        ratingBefore: 1000,
        ratingAfter: 987,
        delta: -13,
        matchesPlayedBefore: 0,
        matchesPlayedAfter: 1,
      });
      expect(await playerRow(harness, 'veteran')).toMatchObject({ rating: 1013, rated_matches: 11 });
      expect(await playerRow(harness, 'rookie')).toMatchObject({ rating: 987, rated_matches: 1 });
    });
  });

  it('caps the transfer at the loser rating floor while still counting the rated match', async () => {
    await withRatingDb(async (harness, repo) => {
      await register(repo, 'floorLoser', 'lowRated');
      await harness.rawQuery(
        'UPDATE rating_players SET rating = 103, rated_matches = 12 WHERE player_id = $1',
        ['floorLoser'],
      );
      await harness.rawQuery('UPDATE rating_players SET rating = 100 WHERE player_id = $1', ['lowRated']);

      const result = await repo.applyRatedMatch(
        request({ matchId: 'floor-1', a: 'floorLoser', b: 'lowRated', outcome: 'B' }),
      );

      expect(result.ok).toBe(true);
      if (!result.ok || !result.applied) throw new Error('expected floored match to apply');
      expect(result.record.ratingApplied).toBe(true);
      expect(result.record.a).toMatchObject({
        ratingBefore: 103,
        ratingAfter: 100,
        delta: -3,
        matchesPlayedBefore: 12,
        matchesPlayedAfter: 13,
      });
      expect(result.record.b).toMatchObject({
        ratingBefore: 100,
        ratingAfter: 103,
        delta: 3,
        matchesPlayedBefore: 0,
        matchesPlayedAfter: 1,
      });
      expect(await playerRow(harness, 'floorLoser')).toMatchObject({ rating: 100, rated_matches: 13 });
      expect(await playerRow(harness, 'lowRated')).toMatchObject({ rating: 103, rated_matches: 1 });
    });
  });

  it('keeps both players at the floor when a decisive match produces zero transfer', async () => {
    await withRatingDb(async (harness, repo) => {
      await register(repo, 'alice', 'bob');
      await harness.rawQuery('UPDATE rating_players SET rating = 100, rated_matches = 4', []);

      const result = await repo.applyRatedMatch(request({ matchId: 'floor-zero', outcome: 'A' }));

      expect(result.ok).toBe(true);
      if (!result.ok || !result.applied) throw new Error('expected decisive match at the floor to journal');
      expect(result.record.ratingApplied).toBe(true);
      expect(result.record.a).toMatchObject({
        ratingBefore: 100,
        ratingAfter: 100,
        delta: 0,
        matchesPlayedBefore: 4,
        matchesPlayedAfter: 5,
      });
      expect(result.record.b).toMatchObject({
        ratingBefore: 100,
        ratingAfter: 100,
        delta: 0,
        matchesPlayedBefore: 4,
        matchesPlayedAfter: 5,
      });
      expect(await playerRow(harness, 'alice')).toMatchObject({ rating: 100, rated_matches: 5 });
      expect(await playerRow(harness, 'bob')).toMatchObject({ rating: 100, rated_matches: 5 });
    });
  });
});

describe('PostgresRatingRepository on pg-mem: idempotency and conflicts', () => {
  it('returns duplicate for an identical replay without touching players or writing again', async () => {
    await withRatingDb(async (harness, repo) => {
      await register(repo, 'alice', 'bob');
      const match = request({ matchId: 'duel-1' });
      const first = await repo.applyRatedMatch(match);
      if (!first.ok || !first.applied) throw new Error('expected first match to apply');
      const aliceAfterFirst = await playerRow(harness, 'alice');
      const bobAfterFirst = await playerRow(harness, 'bob');
      harness.log.length = 0;
      resetStats(harness);

      const replay = await repo.applyRatedMatch(match);

      expect(replay).toEqual({
        ok: true,
        applied: false,
        reason: 'duplicate',
        record: first.record,
      });
      expect(await playerRow(harness, 'alice')).toEqual(aliceAfterFirst);
      expect(await playerRow(harness, 'bob')).toEqual(bobAfterFirst);
      expect(await matchRows(harness)).toHaveLength(1);
      expect(harness.stats).toEqual({ commits: 0, rollbacks: 1, leakedTransactions: 0 });
      const clientLog = harness.log.filter((entry) => entry.scope === 'client');
      expect(clientLog.some((entry) => isMatchInsert(entry.text))).toBe(false);
      expect(clientLog.some((entry) => isPlayerUpdate(entry.text))).toBe(false);
      expect(clientLog.some((entry) => /^ROLLBACK/i.test(entry.text.trim()))).toBe(true);
    });
  });

  it('returns conflict for the same matchId with different content and preserves the original result', async () => {
    await withRatingDb(async (harness, repo) => {
      await register(repo, 'alice', 'bob');
      const match = request({ matchId: 'duel-1', outcome: 'A' });
      const first = await repo.applyRatedMatch(match);
      if (!first.ok || !first.applied) throw new Error('expected first match to apply');
      const aliceAfterFirst = await playerRow(harness, 'alice');
      const bobAfterFirst = await playerRow(harness, 'bob');
      resetStats(harness);
      harness.log.length = 0;

      const changedOutcome = await repo.applyRatedMatch({ ...match, outcome: 'B' });
      const swappedSeats = await repo.applyRatedMatch({ ...match, players: { a: 'bob', b: 'alice' } });
      const changedRuleset = await repo.applyRatedMatch({ ...match, rulesetVersion: '1' });

      for (const refused of [changedOutcome, swappedSeats, changedRuleset]) {
        expect(refused).toMatchObject({ ok: false, reason: 'conflict' });
      }
      expect(await playerRow(harness, 'alice')).toEqual(aliceAfterFirst);
      expect(await playerRow(harness, 'bob')).toEqual(bobAfterFirst);
      expect(await repo.getMatch('duel-1')).toEqual(first.record);
      expect(await matchRows(harness)).toHaveLength(1);
      expect(harness.stats).toEqual({ commits: 0, rollbacks: 3, leakedTransactions: 0 });
      const clientLog = harness.log.filter((entry) => entry.scope === 'client');
      expect(clientLog.some((entry) => isMatchInsert(entry.text))).toBe(false);
      expect(clientLog.some((entry) => isPlayerUpdate(entry.text))).toBe(false);
    });
  });

  it('distinguishes numeric and string ruleset versions in storage and conflict checks', async () => {
    await withRatingDb(async (harness, repo) => {
      await register(repo, 'alice', 'bob');
      const numeric = request({ matchId: 'numeric-ruleset', rulesetVersion: 2.5 });
      const numericResult = await repo.applyRatedMatch(numeric);
      expect(numericResult).toMatchObject({ ok: true, applied: true });
      expect((await repo.getMatch('numeric-ruleset'))?.rulesetVersion).toBe(2.5);
      expect(typeof (await repo.getMatch('numeric-ruleset'))?.rulesetVersion).toBe('number');

      const numericReplayAsString = await repo.applyRatedMatch({ ...numeric, rulesetVersion: '2.5' });
      expect(numericReplayAsString).toMatchObject({ ok: false, reason: 'conflict' });

      const textual = request({ matchId: 'text-ruleset', rulesetVersion: '2.5' });
      const textualResult = await repo.applyRatedMatch(textual);
      expect(textualResult).toMatchObject({ ok: true, applied: true });
      expect((await repo.getMatch('text-ruleset'))?.rulesetVersion).toBe('2.5');
      expect(typeof (await repo.getMatch('text-ruleset'))?.rulesetVersion).toBe('string');

      const textualReplayAsNumber = await repo.applyRatedMatch({ ...textual, rulesetVersion: 2.5 });
      expect(textualReplayAsNumber).toMatchObject({ ok: false, reason: 'conflict' });
      expect((await repo.getMatch('text-ruleset'))?.rulesetVersion).toBe('2.5');
      expect((await harness.rawQuery('SELECT * FROM rating_matches')).rows).toHaveLength(2);
    });
  });
});

describe('PostgresRatingRepository on pg-mem: refusals', () => {
  it('refuses an unknown opponent without side effects and does not consume the matchId', async () => {
    await withRatingDb(async (harness, repo) => {
      await register(repo, 'alice');
      resetStats(harness);
      harness.log.length = 0;

      const refused = await repo.applyRatedMatch(request({ matchId: 'duel-1' }));

      expect(refused).toMatchObject({ ok: false, reason: 'unknown_player' });
      if (!refused.ok) expect(refused.message).toContain('bob');
      expect(await playerRow(harness, 'alice')).toMatchObject({ rating: 1000, rated_matches: 0 });
      expect(await matchRows(harness)).toEqual([]);
      expect(harness.stats).toEqual({ commits: 0, rollbacks: 1, leakedTransactions: 0 });
      const clientLog = harness.log.filter((entry) => entry.scope === 'client');
      expect(clientLog.some((entry) => isMatchInsert(entry.text))).toBe(false);
      expect(clientLog.some((entry) => isPlayerUpdate(entry.text))).toBe(false);

      await register(repo, 'bob');
      const applied = await repo.applyRatedMatch(request({ matchId: 'duel-1' }));
      expect(applied).toMatchObject({ ok: true, applied: true });
    });
  });

  it('reports unknown_player when the nominal A seat is missing', async () => {
    await withRatingDb(async (harness, repo) => {
      await register(repo, 'bob');

      const refused = await repo.applyRatedMatch(request({ matchId: 'missing-a', a: 'ghost', b: 'bob' }));

      expect(refused).toMatchObject({ ok: false, reason: 'unknown_player' });
      if (!refused.ok) expect(refused.message).toContain('ghost');
      expect(await playerRow(harness, 'ghost')).toBeUndefined();
      expect(await matchRows(harness)).toEqual([]);
      expect(await playerRow(harness, 'bob')).toMatchObject({ rating: 1000, rated_matches: 0 });
    });
  });

  it('refuses the same player on both seats before touching storage', async () => {
    await withRatingDb(async (harness, repo) => {
      await register(repo, 'alice');
      harness.log.length = 0;

      const refused = await repo.applyRatedMatch(request({ matchId: 'self-duel', a: 'alice', b: 'alice' }));

      expect(refused).toMatchObject({ ok: false, reason: 'same_player' });
      expect(harness.log).toEqual([]);
      expect(await playerRow(harness, 'alice')).toMatchObject({ rating: 1000, rated_matches: 0 });
      expect(await matchRows(harness)).toEqual([]);
    });
  });

  it.each([
    {
      name: 'explicitly unrated PvE submission',
      payload: { ...request(), rated: false },
      reason: 'not_rated',
    },
    {
      name: 'missing rated opt-in',
      payload: { matchId: 'm', rulesetVersion: 1, players: { a: 'alice', b: 'bob' }, outcome: 'A' },
      reason: 'not_rated',
    },
    {
      name: 'client-supplied rating field',
      payload: { ...request(), rating: 5000 },
      reason: 'invalid_request',
    },
    { name: 'malformed request', payload: null, reason: 'invalid_request' },
    { name: 'unsafe matchId', payload: { ...request(), matchId: 'bad id' }, reason: 'invalid_match_id' },
    {
      name: 'invalid ruleset version',
      payload: { ...request(), rulesetVersion: ' padded ' },
      reason: 'invalid_ruleset_version',
    },
    {
      name: 'unsafe player id',
      payload: { ...request(), players: { a: 'alice', b: '__proto__' } },
      reason: 'invalid_player_id',
    },
    { name: 'unknown outcome', payload: { ...request(), outcome: 'win' }, reason: 'invalid_outcome' },
  ])('returns typed refusal for $name before opening a transaction', async ({ payload, reason }) => {
    await withRatingDb(async (harness, repo) => {
      await register(repo, 'alice', 'bob');
      harness.log.length = 0;
      resetStats(harness);

      const refused = await repo.applyRatedMatch(payload as unknown as RatingLedgerMatchRequest);

      expect(refused).toMatchObject({ ok: false, reason });
      if (!refused.ok) expect(refused.message.length).toBeGreaterThan(0);
      expect(harness.log).toEqual([]);
      expect(harness.stats).toEqual({ commits: 0, rollbacks: 0, leakedTransactions: 0 });
      expect(await playerRow(harness, 'alice')).toMatchObject({ rating: 1000, rated_matches: 0 });
      expect(await playerRow(harness, 'bob')).toMatchObject({ rating: 1000, rated_matches: 0 });
      expect(await matchRows(harness)).toEqual([]);
    });
  });
});

describe('PostgresRatingRepository on pg-mem: draw and annulment', () => {
  it.each(['draw', 'annulled'] as const)(
    'journals %s with zero deltas and unchanged players, then blocks a late decisive result',
    async (outcome) => {
      await withRatingDb(async (harness, repo) => {
        await register(repo, 'alice', 'bob');
        const match = request({ matchId: `unrated-${outcome}`, outcome });

        const result = await repo.applyRatedMatch(match);

        expect(result.ok).toBe(true);
        if (!result.ok || !result.applied) throw new Error('expected unrated outcome to be journaled');
        expect(result.record).toMatchObject({
          matchId: `unrated-${outcome}`,
          outcome,
          ratingApplied: false,
          a: {
            playerId: 'alice',
            ratingBefore: 1000,
            ratingAfter: 1000,
            delta: 0,
            matchesPlayedBefore: 0,
            matchesPlayedAfter: 0,
          },
          b: {
            playerId: 'bob',
            ratingBefore: 1000,
            ratingAfter: 1000,
            delta: 0,
            matchesPlayedBefore: 0,
            matchesPlayedAfter: 0,
          },
        });
        expect(await playerRow(harness, 'alice')).toMatchObject({ rating: 1000, rated_matches: 0 });
        expect(await playerRow(harness, 'bob')).toMatchObject({ rating: 1000, rated_matches: 0 });
        expect(await repo.getPlayer('alice')).toEqual({ rating: 1000, matchesPlayed: 0 });
        expect(await repo.getMatch(`unrated-${outcome}`)).toEqual(result.record);

        expect(await repo.applyRatedMatch(match)).toEqual({
          ok: true,
          applied: false,
          reason: 'duplicate',
          record: result.record,
        });
        expect(await repo.applyRatedMatch({ ...match, outcome: 'A' })).toMatchObject({
          ok: false,
          reason: 'conflict',
        });
        expect(await repo.getPlayer('alice')).toEqual({ rating: 1000, matchesPlayed: 0 });
        expect(await repo.getPlayer('bob')).toEqual({ rating: 1000, matchesPlayed: 0 });

        const next = await repo.applyRatedMatch(request({ matchId: 'after-unrated', outcome: 'A' }));
        expect(next).toMatchObject({ ok: true, applied: true });
        expect((await repo.getPlayer('alice'))?.rating).toBeGreaterThan(1000);
        expect(harness.stats.leakedTransactions).toBe(0);
      });
    },
  );
});

describe('PostgresRatingRepository on pg-mem: rollback and concurrency', () => {
  it('rolls back the earlier insert and first update when the second player update fails', async () => {
    await withRatingDb(async (harness, repo) => {
      await register(repo, 'alice', 'bob');
      const warmup = await repo.applyRatedMatch(request({ matchId: 'warmup', outcome: 'A' }));
      expect(warmup).toMatchObject({ ok: true, applied: true });
      const aliceBefore = await playerRow(harness, 'alice');
      const bobBefore = await playerRow(harness, 'bob');
      expect(aliceBefore).toMatchObject({ rating: 1016, rated_matches: 1 });
      expect(bobBefore).toMatchObject({ rating: 984, rated_matches: 1 });
      harness.log.length = 0;
      resetStats(harness);

      const injected = new Error('injected failure on the second player update');
      const faultyPool = interceptPool(harness.pool, (call) =>
        call.scope === 'client' && isPlayerUpdate(call.text) && call.values[0] === 'bob'
          ? { kind: 'fail', error: injected }
          : { kind: 'pass' },
      );
      const faultyRepo = new PostgresRatingRepository(faultyPool);

      await expect(
        faultyRepo.applyRatedMatch(request({ matchId: 'failed-match', outcome: 'B' })),
      ).rejects.toBe(injected);

      expect(await playerRow(harness, 'alice')).toEqual(aliceBefore);
      expect(await playerRow(harness, 'bob')).toEqual(bobBefore);
      expect((await matchRows(harness)).map((row) => row.match_id)).toEqual(['warmup']);
      expect(harness.stats).toEqual({ commits: 0, rollbacks: 1, leakedTransactions: 0 });

      const clientLog = harness.log.filter((entry) => entry.scope === 'client');
      const insertIndex = clientLog.findIndex((entry) => isMatchInsert(entry.text));
      const firstUpdateIndex = clientLog.findIndex(
        (entry) => isPlayerUpdate(entry.text) && entry.values[0] === 'alice',
      );
      const rollbackIndex = clientLog.findIndex((entry) => /^ROLLBACK/i.test(entry.text.trim()));
      expect(insertIndex).toBeGreaterThanOrEqual(0);
      expect(firstUpdateIndex).toBeGreaterThan(insertIndex);
      // The fault was injected at the bob UPDATE before it reached the emulator, so that
      // attempted statement is absent from the log; alice's write and the insert did happen.
      expect(clientLog.some((entry) => isPlayerUpdate(entry.text) && entry.values[0] === 'bob')).toBe(false);
      expect(rollbackIndex).toBeGreaterThan(firstUpdateIndex);
      expect(clientLog.some((entry) => /^COMMIT/i.test(entry.text.trim()))).toBe(false);

      const retried = await repo.applyRatedMatch(request({ matchId: 'failed-match', outcome: 'B' }));
      expect(retried).toMatchObject({ ok: true, applied: true });
      expect((await matchRows(harness)).map((row) => row.match_id).sort()).toEqual([
        'failed-match',
        'warmup',
      ]);
    });
  });

  it('applies identical concurrent submissions of one matchId exactly once', async () => {
    await withRatingDb(async (harness, repo) => {
      await register(repo, 'alice', 'bob');
      resetStats(harness);
      const match = request({ matchId: 'race-same' });

      const results = await Promise.all([repo.applyRatedMatch(match), repo.applyRatedMatch(match)]);

      const applied = results.filter((result) => result.ok && result.applied);
      const duplicates = results.filter((result) => result.ok && !result.applied);
      expect(applied).toHaveLength(1);
      expect(duplicates).toHaveLength(1);
      expect(duplicates[0]).toMatchObject({ ok: true, applied: false, reason: 'duplicate' });
      expect(await playerRow(harness, 'alice')).toMatchObject({ rating: 1016, rated_matches: 1 });
      expect(await playerRow(harness, 'bob')).toMatchObject({ rating: 984, rated_matches: 1 });
      expect(await matchRows(harness)).toHaveLength(1);
      expect(harness.stats).toEqual({ commits: 1, rollbacks: 1, leakedTransactions: 0 });
    });
  });

  it('applies one concurrent outcome and rejects the other as conflict for the same matchId', async () => {
    await withRatingDb(async (harness, repo) => {
      await register(repo, 'alice', 'bob');
      resetStats(harness);

      const results = await Promise.all([
        repo.applyRatedMatch(request({ matchId: 'race-conflict', outcome: 'A' })),
        repo.applyRatedMatch(request({ matchId: 'race-conflict', outcome: 'B' })),
      ]);

      const applied = results.find((result) => result.ok && result.applied);
      const refused = results.find((result) => !result.ok);
      expect(applied).toBeDefined();
      expect(refused).toMatchObject({ ok: false, reason: 'conflict' });
      if (applied === undefined || !applied.ok || !applied.applied) {
        throw new Error('expected exactly one applied result');
      }
      if (refused === undefined || refused.ok) throw new Error('expected one typed refusal');
      expect(refused.message).toContain('race-conflict');
      expect(await playerRow(harness, 'alice')).toMatchObject({
        rating: applied.record.a.ratingAfter,
        rated_matches: 1,
      });
      expect(await playerRow(harness, 'bob')).toMatchObject({
        rating: applied.record.b.ratingAfter,
        rated_matches: 1,
      });
      const rows = await matchRows(harness);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ match_id: 'race-conflict', outcome: applied.record.outcome });
      expect(harness.stats).toEqual({ commits: 1, rollbacks: 1, leakedTransactions: 0 });
    });
  });

  it('does not lose an update when two different matches of the same player race', async () => {
    await withRatingDb(async (harness, repo) => {
      await register(repo, 'alice', 'bob', 'carol');
      resetStats(harness);
      const first = request({ matchId: 'race-p1', a: 'alice', b: 'bob', outcome: 'A' });
      const second = request({ matchId: 'race-p2', a: 'carol', b: 'alice', outcome: 'A' });

      const results = await Promise.all([repo.applyRatedMatch(first), repo.applyRatedMatch(second)]);

      for (const result of results) {
        expect(result).toMatchObject({ ok: true, applied: true });
      }
      const actual = {
        alice: await repo.getPlayer('alice'),
        bob: await repo.getPlayer('bob'),
        carol: await repo.getPlayer('carol'),
      };
      const start = initialPlayers();
      const possible = [simulateOrder(start, [first, second]), simulateOrder(start, [second, first])];
      expect(possible).toContainEqual(actual);
      expect(actual.alice?.matchesPlayed).toBe(2);
      expect(actual.bob?.matchesPlayed).toBe(1);
      expect(actual.carol?.matchesPlayed).toBe(1);
      expect(await matchRows(harness)).toHaveLength(2);
      expect((await harness.rawQuery('SELECT * FROM rating_players')).rows).toHaveLength(3);
      expect(harness.stats).toEqual({ commits: 2, rollbacks: 0, leakedTransactions: 0 });
    });
  });

  it('maps a lost unique race on match insert to conflict without updating the racing players', async () => {
    await withRatingDb(async (harness, repo) => {
      await register(repo, 'alice', 'bob', 'carol', 'dave');
      const original = await repo.applyRatedMatch(
        request({ matchId: 'shared', a: 'carol', b: 'dave', outcome: 'A' }),
      );
      expect(original).toMatchObject({ ok: true, applied: true });
      const before = {
        alice: await playerRow(harness, 'alice'),
        bob: await playerRow(harness, 'bob'),
        carol: await playerRow(harness, 'carol'),
        dave: await playerRow(harness, 'dave'),
      };
      harness.log.length = 0;
      resetStats(harness);
      const racing = hideFirstMatchLookup(harness.pool, 'shared');
      const racingRepo = new PostgresRatingRepository(racing.pool);

      const result = await racingRepo.applyRatedMatch(
        request({ matchId: 'shared', a: 'alice', b: 'bob', outcome: 'A' }),
      );

      expect(racing.wasHidden()).toBe(true);
      expect(result).toMatchObject({ ok: false, reason: 'conflict' });
      expect(await playerRow(harness, 'alice')).toEqual(before.alice);
      expect(await playerRow(harness, 'bob')).toEqual(before.bob);
      expect(await playerRow(harness, 'carol')).toEqual(before.carol);
      expect(await playerRow(harness, 'dave')).toEqual(before.dave);
      expect((await matchRows(harness)).map((row) => row.match_id)).toEqual(['shared']);
      expect(harness.stats).toEqual({ commits: 0, rollbacks: 1, leakedTransactions: 0 });
      const clientLog = harness.log.filter((entry) => entry.scope === 'client');
      expect(clientLog.some((entry) => isMatchInsert(entry.text))).toBe(true);
      expect(clientLog.some((entry) => isPlayerUpdate(entry.text))).toBe(false);
    });
  });

  it('maps a lost unique race with identical content to duplicate and keeps the original record', async () => {
    await withRatingDb(async (harness, repo) => {
      await register(repo, 'carol', 'dave');
      const originalRequest = request({ matchId: 'shared-dup', a: 'carol', b: 'dave', outcome: 'A' });
      const original = await repo.applyRatedMatch(originalRequest);
      if (!original.ok || !original.applied) throw new Error('expected original match to apply');
      const carolBefore = await playerRow(harness, 'carol');
      const daveBefore = await playerRow(harness, 'dave');
      harness.log.length = 0;
      resetStats(harness);
      const racing = hideFirstMatchLookup(harness.pool, 'shared-dup');
      const racingRepo = new PostgresRatingRepository(racing.pool);

      const result = await racingRepo.applyRatedMatch(originalRequest);

      expect(racing.wasHidden()).toBe(true);
      expect(result).toEqual({
        ok: true,
        applied: false,
        reason: 'duplicate',
        record: original.record,
      });
      expect(await playerRow(harness, 'carol')).toEqual(carolBefore);
      expect(await playerRow(harness, 'dave')).toEqual(daveBefore);
      expect(await matchRows(harness)).toHaveLength(1);
      expect(harness.stats).toEqual({ commits: 0, rollbacks: 1, leakedTransactions: 0 });
      const clientLog = harness.log.filter((entry) => entry.scope === 'client');
      expect(clientLog.some((entry) => isMatchInsert(entry.text))).toBe(true);
      expect(clientLog.some((entry) => isPlayerUpdate(entry.text))).toBe(false);
    });
  });

  it('maps a unique-violation error raised on insert to conflict after rollback', async () => {
    await withRatingDb(async (harness, repo) => {
      await register(repo, 'alice', 'bob', 'carol', 'dave');
      const original = await repo.applyRatedMatch(
        request({ matchId: 'unique-race', a: 'carol', b: 'dave', outcome: 'A' }),
      );
      expect(original).toMatchObject({ ok: true, applied: true });
      const beforeAlice = await playerRow(harness, 'alice');
      const beforeCarol = await playerRow(harness, 'carol');
      resetStats(harness);
      let hidden = false;
      const uniqueViolation = Object.assign(new Error('duplicate key value violates unique constraint'), {
        code: '23505',
      });
      const racingPool = interceptPool(harness.pool, (call) => {
        if (!hidden && isMatchLookup(call) && call.values[0] === 'unique-race') {
          hidden = true;
          return { kind: 'respond', rows: [] };
        }
        if (call.scope === 'client' && isMatchInsert(call.text)) {
          return { kind: 'fail', error: uniqueViolation };
        }
        return { kind: 'pass' };
      });
      const racingRepo = new PostgresRatingRepository(racingPool);

      const result = await racingRepo.applyRatedMatch(
        request({ matchId: 'unique-race', a: 'alice', b: 'bob', outcome: 'A' }),
      );

      expect(hidden).toBe(true);
      expect(result).toMatchObject({ ok: false, reason: 'conflict' });
      expect(await playerRow(harness, 'alice')).toEqual(beforeAlice);
      expect(await playerRow(harness, 'carol')).toEqual(beforeCarol);
      expect((await matchRows(harness)).map((row) => row.match_id)).toEqual(['unique-race']);
      expect(harness.stats).toEqual({ commits: 0, rollbacks: 1, leakedTransactions: 0 });
    });
  });
});
