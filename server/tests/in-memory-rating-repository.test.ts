import { describe, expect, it } from 'vitest';

import {
  RATING_LEDGER_VERSION,
  type RatingLedgerMatchRequest,
  type RatingLedgerPlayer,
  type RatingLedgerRulesetVersion,
  type RatingLedgerState,
} from '../../src/features/rating/rating-ledger';
import { RATING_START, calculateRatedMatch, type MatchOutcome } from '../../src/features/rating/rating';
import { InMemoryRatingRepository } from '../src/in-memory-rating-repository';

function stateWith(players: Record<string, RatingLedgerPlayer>): RatingLedgerState {
  return { version: RATING_LEDGER_VERSION, players, matches: {} };
}

function decisiveRequest(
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

async function registered(...ids: readonly string[]): Promise<InMemoryRatingRepository> {
  const repository = new InMemoryRatingRepository();
  for (const id of ids) {
    const result = await repository.registerPlayer(id);
    expect(result.ok).toBe(true);
  }
  return repository;
}

describe('InMemoryRatingRepository: registration', () => {
  it('registers a new player at RATING_START with zero rated matches', async () => {
    const repository = new InMemoryRatingRepository();

    const result = await repository.registerPlayer('alice');

    expect(result).toEqual({ ok: true, created: true, player: { rating: RATING_START, matchesPlayed: 0 } });
    expect(await repository.getPlayer('alice')).toEqual({ rating: RATING_START, matchesPlayed: 0 });
    expect(await repository.getPlayer('nobody')).toBeNull();
  });

  it('treats repeat registration as idempotent and never resets ladder progress', async () => {
    const repository = await registered('alice', 'bob');
    const first = await repository.applyRatedMatch(decisiveRequest());
    expect(first.ok).toBe(true);
    const afterMatch = await repository.getPlayer('alice');
    expect(afterMatch).toEqual({ rating: 1016, matchesPlayed: 1 });

    const repeat = await repository.registerPlayer('alice');

    expect(repeat).toEqual({ ok: true, created: false, player: afterMatch });
    expect(await repository.getPlayer('alice')).toEqual(afterMatch);
  });

  it.each(['', '__proto__', 'constructor', 'prototype', 'bad id', 'x'.repeat(65)])(
    'rejects unsafe player id %j with a typed refusal',
    async (playerId) => {
      const repository = new InMemoryRatingRepository();

      const result = await repository.registerPlayer(playerId);

      expect(result).toMatchObject({ ok: false, reason: 'invalid_player_id' });
      if (!result.ok) expect(result.message.length).toBeGreaterThan(0);
      expect(await repository.getPlayer(playerId)).toBeNull();
    },
  );

  it('reports invalid_state instead of throwing when constructed with a corrupt snapshot', async () => {
    const repository = new InMemoryRatingRepository(stateWith({ alice: { rating: 50, matchesPlayed: 0 } }));

    const registration = await repository.registerPlayer('bob');
    const application = await repository.applyRatedMatch(decisiveRequest({ a: 'alice', b: 'alice' }));

    expect(registration).toMatchObject({ ok: false, reason: 'invalid_state' });
    expect(application).toMatchObject({ ok: false, reason: 'invalid_state' });
  });
});

describe('InMemoryRatingRepository: decisive rated matches', () => {
  it('updates both players atomically using the shared pure Elo result', async () => {
    const repository = await registered('alice', 'bob');
    const expected = calculateRatedMatch({
      a: { rating: RATING_START, matchesPlayed: 0 },
      b: { rating: RATING_START, matchesPlayed: 0 },
      outcome: 'A',
    });

    const result = await repository.applyRatedMatch(decisiveRequest({ matchId: 'duel-1' }));

    expect(result.ok).toBe(true);
    if (!result.ok || !result.applied) throw new Error('expected the match to be newly applied');
    const record = result.record;
    expect(record).toEqual({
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
    expect(record.a.ratingAfter).toBe(1016);
    expect(record.a.delta).toBe(16);
    expect(record.b.ratingAfter).toBe(984);
    expect(record.b.delta).toBe(-16);
    expect(await repository.getPlayer('alice')).toEqual({ rating: 1016, matchesPlayed: 1 });
    expect(await repository.getPlayer('bob')).toEqual({ rating: 984, matchesPlayed: 1 });
    expect(await repository.getMatch('duel-1')).toEqual(record);
  });

  it('chains successive matches from the stored ratings and counters', async () => {
    const repository = await registered('alice', 'bob');

    await repository.applyRatedMatch(decisiveRequest({ matchId: 'duel-1', outcome: 'A' }));
    const secondExpected = calculateRatedMatch({
      a: { rating: 1016, matchesPlayed: 1 },
      b: { rating: 984, matchesPlayed: 1 },
      outcome: 'B',
    });
    const second = await repository.applyRatedMatch(decisiveRequest({ matchId: 'duel-2', outcome: 'B' }));

    expect(second.ok).toBe(true);
    if (!second.ok || !second.applied) throw new Error('expected second match to apply');
    expect(second.record.a).toMatchObject({
      ratingBefore: 1016,
      ratingAfter: secondExpected.a.rating,
      delta: secondExpected.a.delta,
      matchesPlayedBefore: 1,
      matchesPlayedAfter: 2,
    });
    expect(second.record.b).toMatchObject({
      ratingBefore: 984,
      ratingAfter: secondExpected.b.rating,
      delta: secondExpected.b.delta,
      matchesPlayedBefore: 1,
      matchesPlayedAfter: 2,
    });
    expect(await repository.getPlayer('alice')).toEqual({
      rating: secondExpected.a.rating,
      matchesPlayed: 2,
    });
    expect(await repository.getPlayer('bob')).toEqual({
      rating: secondExpected.b.rating,
      matchesPlayed: 2,
    });
  });

  it('keeps the original record and ratings when the same matchId is replayed', async () => {
    const repository = await registered('alice', 'bob');
    const request = decisiveRequest({ matchId: 'match-1' });
    const first = await repository.applyRatedMatch(request);
    if (!first.ok || !first.applied) throw new Error('expected first application to succeed');
    const playersAfterFirst = {
      alice: await repository.getPlayer('alice'),
      bob: await repository.getPlayer('bob'),
    };

    const replay = await repository.applyRatedMatch(request);

    expect(replay).toEqual({
      ok: true,
      applied: false,
      reason: 'duplicate',
      record: first.record,
    });
    expect(await repository.getPlayer('alice')).toEqual(playersAfterFirst.alice);
    expect(await repository.getPlayer('bob')).toEqual(playersAfterFirst.bob);
    expect(await repository.getMatch('match-1')).toEqual(first.record);
  });

  it('rejects the same matchId with different content as a conflict and keeps the ladder intact', async () => {
    const repository = await registered('alice', 'bob');
    const request = decisiveRequest({ matchId: 'duel-1', outcome: 'A' });
    await repository.applyRatedMatch(request);
    const aliceAfter = await repository.getPlayer('alice');
    const bobAfter = await repository.getPlayer('bob');

    const changedOutcome = await repository.applyRatedMatch({ ...request, outcome: 'B' });
    const changedRuleset = await repository.applyRatedMatch({ ...request, rulesetVersion: '1' });
    const swappedPlayers = await repository.applyRatedMatch({
      ...request,
      players: { a: 'bob', b: 'alice' },
    });

    expect(changedOutcome).toMatchObject({ ok: false, reason: 'conflict' });
    expect(changedRuleset).toMatchObject({ ok: false, reason: 'conflict' });
    expect(swappedPlayers).toMatchObject({ ok: false, reason: 'conflict' });
    expect(await repository.getPlayer('alice')).toEqual(aliceAfter);
    expect(await repository.getPlayer('bob')).toEqual(bobAfter);
    expect((await repository.getMatch('duel-1'))?.outcome).toBe('A');
    expect((await repository.getMatch('duel-1'))?.rulesetVersion).toBe(1);
  });

  it('applies exactly once when identical requests race', async () => {
    const repository = await registered('alice', 'bob');
    const request = decisiveRequest({ matchId: 'race-same' });

    const results = await Promise.all([
      repository.applyRatedMatch(request),
      repository.applyRatedMatch(request),
      repository.applyRatedMatch(request),
    ]);

    const applied = results.filter((result) => result.ok && result.applied);
    const duplicates = results.filter((result) => result.ok && !result.applied);
    expect(applied).toHaveLength(1);
    expect(duplicates).toHaveLength(2);
    for (const duplicate of duplicates) {
      expect(duplicate).toMatchObject({ ok: true, applied: false, reason: 'duplicate' });
    }
    expect(await repository.getPlayer('alice')).toEqual({ rating: 1016, matchesPlayed: 1 });
    expect(await repository.getPlayer('bob')).toEqual({ rating: 984, matchesPlayed: 1 });
  });
});

describe('InMemoryRatingRepository: refusals', () => {
  it('refuses a match with an unregistered player without consuming the matchId', async () => {
    const repository = await registered('alice');

    const refused = await repository.applyRatedMatch(decisiveRequest({ matchId: 'duel-1' }));

    expect(refused).toMatchObject({ ok: false, reason: 'unknown_player' });
    if (!refused.ok) expect(refused.message).toContain('bob');
    expect(await repository.getPlayer('alice')).toEqual({ rating: RATING_START, matchesPlayed: 0 });
    expect(await repository.getMatch('duel-1')).toBeNull();

    await repository.registerPlayer('bob');
    const applied = await repository.applyRatedMatch(decisiveRequest({ matchId: 'duel-1' }));
    expect(applied).toMatchObject({ ok: true, applied: true });
  });

  it('refuses a match where both seats are the same player', async () => {
    const repository = await registered('alice');

    const refused = await repository.applyRatedMatch(
      decisiveRequest({ matchId: 'self-duel', a: 'alice', b: 'alice' }),
    );

    expect(refused).toMatchObject({ ok: false, reason: 'same_player' });
    expect(await repository.getMatch('self-duel')).toBeNull();
    expect(await repository.getPlayer('alice')).toEqual({ rating: RATING_START, matchesPlayed: 0 });
  });

  it.each([
    {
      name: 'explicitly unrated PvE submission',
      payload: { ...decisiveRequest(), rated: false },
      reason: 'not_rated',
    },
    {
      name: 'missing rated opt-in',
      payload: { matchId: 'm', rulesetVersion: 1, players: { a: 'alice', b: 'bob' }, outcome: 'A' },
      reason: 'not_rated',
    },
    {
      name: 'client-supplied rating field',
      payload: { ...decisiveRequest(), rating: 5000 },
      reason: 'invalid_request',
    },
    {
      name: 'malformed request',
      payload: null,
      reason: 'invalid_request',
    },
    {
      name: 'unsafe matchId',
      payload: { ...decisiveRequest(), matchId: 'bad id' },
      reason: 'invalid_match_id',
    },
    {
      name: 'invalid ruleset version',
      payload: { ...decisiveRequest(), rulesetVersion: ' padded ' },
      reason: 'invalid_ruleset_version',
    },
    {
      name: 'unsafe player id',
      payload: { ...decisiveRequest(), players: { a: 'alice', b: '__proto__' } },
      reason: 'invalid_player_id',
    },
    {
      name: 'unknown outcome',
      payload: { ...decisiveRequest(), outcome: 'win' },
      reason: 'invalid_outcome',
    },
  ])('returns typed refusal for $name', async ({ payload, reason }) => {
    const repository = await registered('alice', 'bob');

    const refused = await repository.applyRatedMatch(payload as unknown as RatingLedgerMatchRequest);

    expect(refused).toMatchObject({ ok: false, reason });
    if (!refused.ok) expect(refused.message.length).toBeGreaterThan(0);
    expect(await repository.getPlayer('alice')).toEqual({ rating: RATING_START, matchesPlayed: 0 });
    expect(await repository.getPlayer('bob')).toEqual({ rating: RATING_START, matchesPlayed: 0 });
    expect(await repository.getMatch(decisiveRequest().matchId)).toBeNull();
  });
});

describe('InMemoryRatingRepository: draw, annulment, floor and K factors', () => {
  it.each(['draw', 'annulled'] as const)(
    'journals a %s without changing ratings or counters',
    async (outcome) => {
      const repository = await registered('alice', 'bob');
      const request = decisiveRequest({ matchId: 'unrated-1', outcome });

      const result = await repository.applyRatedMatch(request);

      expect(result.ok).toBe(true);
      if (!result.ok || !result.applied) throw new Error('expected unrated outcome to be journaled');
      expect(result.record).toMatchObject({
        matchId: 'unrated-1',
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
      expect(await repository.getPlayer('alice')).toEqual({ rating: 1000, matchesPlayed: 0 });
      expect(await repository.getPlayer('bob')).toEqual({ rating: 1000, matchesPlayed: 0 });
      expect(await repository.applyRatedMatch(request)).toEqual({
        ok: true,
        applied: false,
        reason: 'duplicate',
        record: result.record,
      });

      const lateDecisive = await repository.applyRatedMatch({ ...request, outcome: 'A' });
      expect(lateDecisive).toMatchObject({ ok: false, reason: 'conflict' });
      expect(await repository.getPlayer('alice')).toEqual({ rating: 1000, matchesPlayed: 0 });

      const nextDecisive = await repository.applyRatedMatch(
        decisiveRequest({ matchId: 'after-unrated', outcome: 'A' }),
      );
      expect(nextDecisive).toMatchObject({ ok: true, applied: true });
      expect((await repository.getPlayer('alice'))?.rating).toBeGreaterThan(1000);
    },
  );

  it('caps the transfer at the loser rating floor while still counting the rated match', async () => {
    const repository = new InMemoryRatingRepository(
      stateWith({
        floorLoser: { rating: 103, matchesPlayed: 12 },
        lowRated: { rating: 100, matchesPlayed: 0 },
      }),
    );
    const expected = calculateRatedMatch({
      a: { rating: 103, matchesPlayed: 12 },
      b: { rating: 100, matchesPlayed: 0 },
      outcome: 'B',
    });

    const result = await repository.applyRatedMatch(
      decisiveRequest({ matchId: 'floor-1', a: 'floorLoser', b: 'lowRated', outcome: 'B' }),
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
      tier: expected.a.tier,
    });
    expect(result.record.b).toMatchObject({
      ratingBefore: 100,
      ratingAfter: 103,
      delta: 3,
      matchesPlayedBefore: 0,
      matchesPlayedAfter: 1,
      tier: expected.b.tier,
    });
    expect(result.record.a.delta + result.record.b.delta).toBe(0);
    expect(await repository.getPlayer('floorLoser')).toEqual({ rating: 100, matchesPlayed: 13 });
    expect(await repository.getPlayer('lowRated')).toEqual({ rating: 103, matchesPlayed: 1 });
  });

  it('keeps both players at the floor when a decisive match cannot transfer rating', async () => {
    const repository = new InMemoryRatingRepository(
      stateWith({
        alice: { rating: 100, matchesPlayed: 4 },
        bob: { rating: 100, matchesPlayed: 4 },
      }),
    );

    const result = await repository.applyRatedMatch(decisiveRequest({ matchId: 'floor-zero', outcome: 'A' }));

    expect(result.ok).toBe(true);
    if (!result.ok || !result.applied) throw new Error('expected decisive match at the floor to journal');
    expect(result.record.ratingApplied).toBe(true);
    expect(result.record.a).toMatchObject({
      ratingBefore: 100,
      ratingAfter: 100,
      delta: 0,
      matchesPlayedAfter: 5,
    });
    expect(result.record.b).toMatchObject({
      ratingBefore: 100,
      ratingAfter: 100,
      delta: 0,
      matchesPlayedAfter: 5,
    });
    expect(await repository.getPlayer('alice')).toEqual({ rating: 100, matchesPlayed: 5 });
    expect(await repository.getPlayer('bob')).toEqual({ rating: 100, matchesPlayed: 5 });
  });

  it('uses established K=20 against newcomer K=32 with the zero-sum transfer from rating.ts', async () => {
    const repository = new InMemoryRatingRepository(
      stateWith({
        veteran: { rating: 1000, matchesPlayed: 10 },
        rookie: { rating: 1000, matchesPlayed: 0 },
      }),
    );

    const result = await repository.applyRatedMatch(
      decisiveRequest({ matchId: 'mixed-k', a: 'veteran', b: 'rookie', outcome: 'A' }),
    );

    expect(result.ok).toBe(true);
    if (!result.ok || !result.applied) throw new Error('expected mixed-K match to apply');
    expect(result.record.a).toMatchObject({ ratingAfter: 1013, delta: 13, matchesPlayedAfter: 11 });
    expect(result.record.b).toMatchObject({ ratingAfter: 987, delta: -13, matchesPlayedAfter: 1 });
    expect(result.record.a.delta + result.record.b.delta).toBe(0);
    expect(await repository.getPlayer('veteran')).toEqual({ rating: 1013, matchesPlayed: 11 });
    expect(await repository.getPlayer('rookie')).toEqual({ rating: 987, matchesPlayed: 1 });
  });
});
