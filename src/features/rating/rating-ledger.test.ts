import { describe, expect, it } from 'vitest';
import { RATING_START } from './rating';
import {
  RATING_LEDGER_VERSION,
  applyRatedMatch,
  createRatingLedger,
  getMatch,
  getRating,
  registerPlayer,
} from './rating-ledger';
import type {
  RatingLedgerApplyResult,
  RatingLedgerMatchRecord,
  RatingLedgerMatchRequest,
  RatingLedgerPlayer,
  RatingLedgerRegisterResult,
  RatingLedgerRejectionReason,
  RatingLedgerState,
} from './rating-ledger';

const asRequest = (value: unknown): RatingLedgerMatchRequest => value as RatingLedgerMatchRequest;

const asState = (value: unknown): RatingLedgerState => value as RatingLedgerState;

const player = (rating: number, matchesPlayed: number): RatingLedgerPlayer => ({ rating, matchesPlayed });

function makeRequest(overrides: Partial<RatingLedgerMatchRequest> = {}): RatingLedgerMatchRequest {
  return {
    matchId: 'm-1',
    rulesetVersion: 'duel-v1',
    players: { a: 'alice', b: 'bob' },
    outcome: 'A',
    rated: true,
    ...overrides,
  };
}

function ledgerWith(players: Readonly<Record<string, RatingLedgerPlayer>>): RatingLedgerState {
  return { version: RATING_LEDGER_VERSION, players, matches: {} };
}

function registerAll(state: RatingLedgerState, ...ids: readonly string[]): RatingLedgerState {
  let next = state;
  for (const id of ids) {
    const result = registerPlayer(next, id);
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(`Expected "${id}" to register`);
    next = result.state;
  }
  return next;
}

function expectRegistered(result: RatingLedgerRegisterResult) {
  expect(result.ok).toBe(true);
  if (!result.ok) throw new Error(`Expected player to register, got ${result.reason}`);
  return result;
}

function expectApplied(result: RatingLedgerApplyResult) {
  expect(result.ok).toBe(true);
  if (!result.ok) throw new Error(`Expected match to apply, got ${result.reason}`);
  expect(result.applied).toBe(true);
  if (!result.applied) throw new Error('Expected a newly applied match');
  return result;
}

function expectRejected(
  result: RatingLedgerApplyResult,
  reason: RatingLedgerRejectionReason,
  state: RatingLedgerState,
): void {
  expect(result.ok).toBe(false);
  expect(result.state).toBe(state);
  if (result.ok) throw new Error('Expected match to be rejected');
  expect(result.reason).toBe(reason);
  expect(result.message.length).toBeGreaterThan(0);
}

function expectDuplicate(result: RatingLedgerApplyResult, state: RatingLedgerState): void {
  expect(result.ok).toBe(true);
  if (!result.ok) throw new Error('Expected duplicate match');
  expect(result.applied).toBe(false);
  if (result.applied) throw new Error('Expected duplicate match');
  expect(result.reason).toBe('duplicate');
  expect(result.state).toBe(state);
}

function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null) {
    for (const nested of Object.values(value as Record<string, unknown>)) {
      deepFreeze(nested);
    }
    Object.freeze(value);
  }
  return value;
}

describe('rating ledger creation and player registration', () => {
  it('creates an empty versioned ledger with no shared state between calls', () => {
    const state = createRatingLedger();
    expect(RATING_LEDGER_VERSION).toBe(1);
    expect(state).toEqual({ version: 1, players: {}, matches: {} });
    expect(state.version).toBe(RATING_LEDGER_VERSION);

    const other = createRatingLedger();
    expect(other).not.toBe(state);
    expect(other.players).not.toBe(state.players);
    expect(other.matches).not.toBe(state.matches);
  });

  it('registers a new player at RATING_START with zero matches without mutating the input', () => {
    const empty = deepFreeze(createRatingLedger());
    const before = JSON.stringify(empty);
    const result = registerPlayer(empty, 'alice');
    const registered = expectRegistered(result);

    expect(registered.created).toBe(true);
    expect(registered.state).not.toBe(empty);
    expect(registered.player.rating).toBe(RATING_START);
    expect(registered.player).toEqual({ rating: 1000, matchesPlayed: 0 });
    expect(getRating(registered.state, 'alice')).toEqual({ rating: 1000, matchesPlayed: 0 });
    expect(getRating(empty, 'alice')).toBeNull();
    expect(empty).toEqual({ version: 1, players: {}, matches: {} });
    expect(JSON.stringify(empty)).toBe(before);
  });

  it('re-registering an existing player is idempotent and never resets their rating', () => {
    const registered = registerAll(createRatingLedger(), 'alice', 'bob');
    const afterMatch = expectApplied(applyRatedMatch(registered, makeRequest())).state;
    expect(getRating(afterMatch, 'alice')).toEqual({ rating: 1016, matchesPlayed: 1 });

    const again = expectRegistered(registerPlayer(afterMatch, 'alice'));
    expect(again.created).toBe(false);
    expect(again.state).toBe(afterMatch);
    expect(again.player).toEqual({ rating: 1016, matchesPlayed: 1 });
    expect(getRating(again.state, 'alice')).toEqual({ rating: 1016, matchesPlayed: 1 });
    expect(getRating(again.state, 'bob')).toEqual({ rating: 984, matchesPlayed: 1 });
  });

  it('reads players and matches by own safe id only', () => {
    const applied = expectApplied(
      applyRatedMatch(registerAll(createRatingLedger(), 'alice', 'bob'), makeRequest()),
    );
    expect(getRating(applied.state, 'alice')).toEqual({ rating: 1016, matchesPlayed: 1 });
    expect(getRating(applied.state, 'ghost')).toBeNull();
    expect(getRating(applied.state, 'toString')).toBeNull();
    expect(getRating(applied.state, '')).toBeNull();
    expect(getRating(applied.state, '__proto__')).toBeNull();
    expect(getMatch(applied.state, 'm-1')).toBe(applied.record);
    expect(getMatch(applied.state, 'm-2')).toBeNull();
    expect(getMatch(applied.state, 'toString')).toBeNull();
    expect(getMatch(applied.state, '')).toBeNull();
  });

  it.each([
    ['', 'empty'],
    ['   ', 'whitespace-only'],
    [' alice', 'leading space'],
    ['alice ', 'trailing space'],
    ['alice bob', 'inner space'],
    ['alice/bob', 'slash'],
    ['alice\nbob', 'control character'],
    ['__proto__', 'prototype-pollution key'],
    ['constructor', 'constructor key'],
    ['prototype', 'prototype key'],
    ['.hidden', 'leading punctuation'],
    ['a'.repeat(65), 'overlong id'],
    [null, 'null'],
    [42, 'number'],
    [{ id: 'alice' }, 'object'],
  ])('rejects invalid player id %j (%s) without touching state', (rawId, _label) => {
    const state = deepFreeze(registerAll(createRatingLedger(), 'bob'));
    const before = JSON.stringify(state);
    const result = registerPlayer(state, rawId as unknown as string);
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('Expected registration to fail');
    expect(result.reason).toBe('invalid_player_id');
    expect(result.state).toBe(state);
    expect(result.message.length).toBeGreaterThan(0);
    expect(Object.keys(result.state.players)).toEqual(['bob']);
    expect(Object.hasOwn(result.state.players, '__proto__')).toBe(false);
    expect(Object.getPrototypeOf(result.state.players)).toBe(Object.prototype);
    expect(JSON.stringify(state)).toBe(before);
  });
});

describe('applying rated duel results', () => {
  it('applies a win for A at equal start ratings and records an auditable result', () => {
    const registered = registerAll(createRatingLedger(), 'alice', 'bob');
    const applied = expectApplied(applyRatedMatch(registered, makeRequest()));

    expect(applied.state).not.toBe(registered);
    expect(getRating(applied.state, 'alice')).toEqual({ rating: 1016, matchesPlayed: 1 });
    expect(getRating(applied.state, 'bob')).toEqual({ rating: 984, matchesPlayed: 1 });
    expect(getRating(registered, 'alice')).toEqual({ rating: 1000, matchesPlayed: 0 });
    expect(getRating(registered, 'bob')).toEqual({ rating: 1000, matchesPlayed: 0 });
    expect(getMatch(registered, 'm-1')).toBeNull();
    expect(getMatch(applied.state, 'm-1')).toBe(applied.record);

    const expectedRecord: RatingLedgerMatchRecord = {
      matchId: 'm-1',
      rulesetVersion: 'duel-v1',
      playerA: 'alice',
      playerB: 'bob',
      outcome: 'A',
      ratingApplied: true,
      a: {
        playerId: 'alice',
        ratingBefore: 1000,
        ratingAfter: 1016,
        delta: 16,
        matchesPlayedBefore: 0,
        matchesPlayedAfter: 1,
        tier: { id: 'operator', name: 'Оператор', minRating: 900, maxRating: 1100 },
      },
      b: {
        playerId: 'bob',
        ratingBefore: 1000,
        ratingAfter: 984,
        delta: -16,
        matchesPlayedBefore: 0,
        matchesPlayedAfter: 1,
        tier: { id: 'operator', name: 'Оператор', minRating: 900, maxRating: 1100 },
      },
    };
    expect(applied.record).toEqual(expectedRecord);
    expect(applied.state.matches).toEqual({ 'm-1': expectedRecord });
  });

  it('applies a win for B at equal start ratings and updates both players together', () => {
    const registered = registerAll(createRatingLedger(), 'alice', 'bob');
    const applied = expectApplied(applyRatedMatch(registered, makeRequest({ outcome: 'B' })));

    expect(getRating(applied.state, 'alice')).toEqual({ rating: 984, matchesPlayed: 1 });
    expect(getRating(applied.state, 'bob')).toEqual({ rating: 1016, matchesPlayed: 1 });
    expect(applied.record.outcome).toBe('B');
    expect(applied.record.ratingApplied).toBe(true);
    expect(applied.record.a).toMatchObject({
      playerId: 'alice',
      ratingBefore: 1000,
      ratingAfter: 984,
      delta: -16,
      matchesPlayedBefore: 0,
      matchesPlayedAfter: 1,
    });
    expect(applied.record.b).toMatchObject({
      playerId: 'bob',
      ratingBefore: 1000,
      ratingAfter: 1016,
      delta: 16,
      matchesPlayedBefore: 0,
      matchesPlayedAfter: 1,
    });
    expect(applied.record.a.tier.id).toBe('operator');
    expect(applied.record.b.tier.id).toBe('operator');
    expect(applied.record.a.delta + applied.record.b.delta).toBe(0);
  });

  it('accepts a finite numeric rulesetVersion and stores it unchanged', () => {
    const registered = registerAll(createRatingLedger(), 'alice', 'bob');
    const applied = expectApplied(
      applyRatedMatch(registered, makeRequest({ matchId: 'm-num', rulesetVersion: 2 })),
    );
    expect(applied.record.rulesetVersion).toBe(2);
    expect(getMatch(applied.state, 'm-num')?.rulesetVersion).toBe(2);
  });

  it('uses the established K=20 for both players after ten rated matches', () => {
    const seeded = ledgerWith({ alice: player(1200, 10), bob: player(1000, 10) });
    const applied = expectApplied(applyRatedMatch(seeded, makeRequest()));

    expect(getRating(applied.state, 'alice')).toEqual({ rating: 1205, matchesPlayed: 11 });
    expect(getRating(applied.state, 'bob')).toEqual({ rating: 995, matchesPlayed: 11 });
    expect(applied.record.a).toMatchObject({
      ratingBefore: 1200,
      ratingAfter: 1205,
      delta: 5,
      matchesPlayedBefore: 10,
      matchesPlayedAfter: 11,
    });
    expect(applied.record.b).toMatchObject({
      ratingBefore: 1000,
      ratingAfter: 995,
      delta: -5,
      matchesPlayedBefore: 10,
      matchesPlayedAfter: 11,
    });
    expect(applied.record.a.tier.id).toBe('veteran');
    expect(applied.record.a.tier.name).toBe('Ветеран');
    expect(applied.record.b.tier.id).toBe('operator');
  });

  it('uses each player’s own K when a newcomer (K=32) meets an established player (K=20)', () => {
    const seeded = ledgerWith({ alice: player(1000, 9), bob: player(1000, 10) });
    const applied = expectApplied(applyRatedMatch(seeded, makeRequest()));

    expect(getRating(applied.state, 'alice')).toEqual({ rating: 1013, matchesPlayed: 10 });
    expect(getRating(applied.state, 'bob')).toEqual({ rating: 987, matchesPlayed: 11 });
    expect(applied.record.a).toMatchObject({
      delta: 13,
      matchesPlayedBefore: 9,
      matchesPlayedAfter: 10,
    });
    expect(applied.record.b).toMatchObject({
      delta: -13,
      matchesPlayedBefore: 10,
      matchesPlayedAfter: 11,
    });
  });

  it('records the new tier computed by rating.ts when a win crosses a tier boundary', () => {
    const seeded = ledgerWith({ alice: player(1096, 10), bob: player(1000, 10) });
    const applied = expectApplied(applyRatedMatch(seeded, makeRequest()));

    expect(getRating(applied.state, 'alice')).toEqual({ rating: 1103, matchesPlayed: 11 });
    expect(getRating(applied.state, 'bob')).toEqual({ rating: 993, matchesPlayed: 11 });
    expect(applied.record.a).toMatchObject({ ratingAfter: 1103, delta: 7 });
    expect(applied.record.b).toMatchObject({ ratingAfter: 993, delta: -7 });
    expect(applied.record.a.tier).toEqual({
      id: 'veteran',
      name: 'Ветеран',
      minRating: 1100,
      maxRating: 1300,
    });
    expect(applied.record.b.tier).toEqual({
      id: 'operator',
      name: 'Оператор',
      minRating: 900,
      maxRating: 1100,
    });
  });

  it('inherits the rating floor cap from rating.ts for a win by the lower-rated player', () => {
    const seeded = ledgerWith({ alice: player(100, 10), bob: player(108, 10) });
    const applied = expectApplied(applyRatedMatch(seeded, makeRequest({ outcome: 'A' })));

    expect(getRating(applied.state, 'alice')).toEqual({ rating: 108, matchesPlayed: 11 });
    expect(getRating(applied.state, 'bob')).toEqual({ rating: 100, matchesPlayed: 11 });
    expect(applied.record.a).toMatchObject({ ratingBefore: 100, ratingAfter: 108, delta: 8 });
    expect(applied.record.b).toMatchObject({ ratingBefore: 108, ratingAfter: 100, delta: -8 });
  });

  it('counts a decisive match without transferring rating when the loser is already at the floor', () => {
    const seeded = ledgerWith({ alice: player(100, 10), bob: player(108, 10) });
    const applied = expectApplied(applyRatedMatch(seeded, makeRequest({ outcome: 'B' })));

    expect(getRating(applied.state, 'alice')).toEqual({ rating: 100, matchesPlayed: 11 });
    expect(getRating(applied.state, 'bob')).toEqual({ rating: 108, matchesPlayed: 11 });
    expect(applied.record.ratingApplied).toBe(true);
    expect(applied.record.a).toMatchObject({
      ratingBefore: 100,
      ratingAfter: 100,
      delta: 0,
      matchesPlayedBefore: 10,
      matchesPlayedAfter: 11,
    });
    expect(applied.record.b).toMatchObject({
      ratingBefore: 108,
      ratingAfter: 108,
      delta: 0,
      matchesPlayedBefore: 10,
      matchesPlayedAfter: 11,
    });
  });
});

describe('idempotency and conflicts', () => {
  it('returns the same state for an identical repeated match and does not re-rate it', () => {
    const registered = registerAll(createRatingLedger(), 'alice', 'bob');
    const first = expectApplied(applyRatedMatch(registered, makeRequest()));

    const replay = applyRatedMatch(first.state, makeRequest());
    expectDuplicate(replay, first.state);
    if (!replay.ok) throw new Error('Expected duplicate');
    expect(replay.record).toBe(first.record);
    expect(replay.state).toBe(first.state);
    expect(getRating(replay.state, 'alice')).toEqual({ rating: 1016, matchesPlayed: 1 });
    expect(getRating(replay.state, 'bob')).toEqual({ rating: 984, matchesPlayed: 1 });

    const replayAgain = applyRatedMatch(replay.state, {
      ...makeRequest(),
      players: { a: 'alice', b: 'bob' },
    });
    expectDuplicate(replayAgain, first.state);
    expect(getRating(replayAgain.state, 'alice')).toEqual({ rating: 1016, matchesPlayed: 1 });
    expect(getRating(replayAgain.state, 'bob')).toEqual({ rating: 984, matchesPlayed: 1 });
  });

  it.each([
    ['rulesetVersion', { rulesetVersion: 'duel-v2' }],
    ['numeric instead of string rulesetVersion', { rulesetVersion: 1 }],
    ['outcome B', { outcome: 'B' as const }],
    ['outcome draw', { outcome: 'draw' as const }],
    ['outcome annulled', { outcome: 'annulled' as const }],
    ['swapped players', { players: { a: 'bob', b: 'alice' } }],
    ['different opponent', { players: { a: 'alice', b: 'carol' } }],
  ])('rejects the same matchId with a different %s as a conflict', (_label, overrides) => {
    const registered = registerAll(createRatingLedger(), 'alice', 'bob', 'carol', 'dave');
    const first = expectApplied(applyRatedMatch(registered, makeRequest()));
    const before = JSON.stringify(first.state);

    const result = applyRatedMatch(first.state, makeRequest(overrides));
    expectRejected(result, 'conflict', first.state);
    expect(JSON.stringify(result.state)).toBe(before);
    expect(getRating(result.state, 'alice')).toEqual({ rating: 1016, matchesPlayed: 1 });
    expect(getRating(result.state, 'bob')).toEqual({ rating: 984, matchesPlayed: 1 });
    expect(getRating(result.state, 'carol')).toEqual({ rating: 1000, matchesPlayed: 0 });
    expect(getRating(result.state, 'dave')).toEqual({ rating: 1000, matchesPlayed: 0 });
    expect(getMatch(result.state, 'm-1')).toBe(first.record);
  });

  it('does not journal a refused request, so its matchId can be applied after the missing player registers', () => {
    const initial = registerAll(createRatingLedger(), 'alice', 'bob');
    const refused = applyRatedMatch(
      initial,
      makeRequest({ matchId: 'm-late', players: { a: 'alice', b: 'carol' } }),
    );
    expectRejected(refused, 'unknown_player', initial);
    expect(getMatch(refused.state, 'm-late')).toBeNull();

    const withCarol = expectRegistered(registerPlayer(refused.state, 'carol')).state;
    const applied = expectApplied(
      applyRatedMatch(withCarol, makeRequest({ matchId: 'm-late', players: { a: 'alice', b: 'carol' } })),
    );
    expect(getRating(applied.state, 'alice')).toEqual({ rating: 1016, matchesPlayed: 1 });
    expect(getRating(applied.state, 'carol')).toEqual({ rating: 984, matchesPlayed: 1 });
    expect(getRating(applied.state, 'bob')).toEqual({ rating: 1000, matchesPlayed: 0 });
  });
});

describe('input validation and typed refusals', () => {
  it.each([
    ['B', { a: 'alice', b: 'ghost' }],
    ['A', { a: 'ghost', b: 'bob' }],
  ] as const)('rejects a match with an unknown player on %s without changing state', (_slot, players) => {
    const state = deepFreeze(registerAll(createRatingLedger(), 'alice', 'bob'));
    const before = JSON.stringify(state);

    const result = applyRatedMatch(state, makeRequest({ players }));
    expectRejected(result, 'unknown_player', state);
    expect(getRating(result.state, 'ghost')).toBeNull();
    expect(getMatch(result.state, 'm-1')).toBeNull();
    expect(getRating(result.state, 'alice')).toEqual({ rating: 1000, matchesPlayed: 0 });
    expect(getRating(result.state, 'bob')).toEqual({ rating: 1000, matchesPlayed: 0 });
    expect(JSON.stringify(state)).toBe(before);
  });

  it('rejects the same player in both slots without changing state', () => {
    const state = registerAll(createRatingLedger(), 'alice', 'bob');
    const result = applyRatedMatch(state, makeRequest({ players: { a: 'alice', b: 'alice' } }));

    expectRejected(result, 'same_player', state);
    expect(getRating(result.state, 'alice')).toEqual({ rating: 1000, matchesPlayed: 0 });
    expect(getRating(result.state, 'bob')).toEqual({ rating: 1000, matchesPlayed: 0 });
    expect(getMatch(result.state, 'm-1')).toBeNull();
  });

  it.each([
    ['', 'empty'],
    ['   ', 'whitespace-only'],
    [' m-1', 'leading space'],
    ['m-1 ', 'trailing space'],
    ['m 1', 'inner space'],
    ['m/1', 'slash'],
    ['m-1\n', 'control character'],
    ['матч-1', 'non-ASCII characters'],
    ['__proto__', 'prototype-pollution key'],
    ['constructor', 'constructor key'],
    ['prototype', 'prototype key'],
    ['-m-1', 'leading punctuation'],
    ['m'.repeat(65), 'overlong id'],
    [null, 'null'],
    [42, 'number'],
    [{ id: 'm-1' }, 'object'],
  ])('rejects invalid matchId %j (%s) without journaling', (matchId, _label) => {
    const state = registerAll(createRatingLedger(), 'alice', 'bob');
    const before = JSON.stringify(state);

    const result = applyRatedMatch(state, asRequest({ ...makeRequest(), matchId }));
    expectRejected(result, 'invalid_match_id', state);
    expect(Object.keys(result.state.matches)).toEqual([]);
    expect(getRating(result.state, 'alice')).toEqual({ rating: 1000, matchesPlayed: 0 });
    expect(getRating(result.state, 'bob')).toEqual({ rating: 1000, matchesPlayed: 0 });
    expect(JSON.stringify(state)).toBe(before);
  });

  it.each([
    ['', 'empty string'],
    ['   ', 'whitespace-only string'],
    [' v1', 'leading space'],
    ['v1 ', 'trailing space'],
    ['v1\n', 'control character'],
    ['v'.repeat(65), 'overlong string'],
    [Number.NaN, 'NaN'],
    [Number.POSITIVE_INFINITY, 'Infinity'],
    [Number.NEGATIVE_INFINITY, '-Infinity'],
    [null, 'null'],
    [undefined, 'undefined'],
    [true, 'boolean'],
    [{ version: 1 }, 'object'],
  ])('rejects invalid rulesetVersion %j (%s) without journaling', (rulesetVersion, _label) => {
    const state = registerAll(createRatingLedger(), 'alice', 'bob');
    const result = applyRatedMatch(state, asRequest({ ...makeRequest(), rulesetVersion }));

    expectRejected(result, 'invalid_ruleset_version', state);
    expect(getMatch(result.state, 'm-1')).toBeNull();
    expect(getRating(result.state, 'alice')).toEqual({ rating: 1000, matchesPlayed: 0 });
    expect(getRating(result.state, 'bob')).toEqual({ rating: 1000, matchesPlayed: 0 });
  });

  it.each([
    ['', 'empty'],
    ['   ', 'whitespace-only'],
    ['alice ', 'trailing space'],
    ['alice/bob', 'slash'],
    ['alice\nbob', 'control character'],
    ['__proto__', 'prototype-pollution key'],
    ['constructor', 'constructor key'],
    ['a'.repeat(65), 'overlong id'],
    [null, 'null'],
    [42, 'number'],
    [{ id: 'alice', rating: 9999 }, 'object carrying a client rating'],
  ])('rejects invalid player id %j (%s) in a match request without journaling', (rawId, _label) => {
    const state = registerAll(createRatingLedger(), 'alice', 'bob');
    const result = applyRatedMatch(state, asRequest({ ...makeRequest(), players: { a: rawId, b: 'bob' } }));

    expectRejected(result, 'invalid_player_id', state);
    expect(getMatch(result.state, 'm-1')).toBeNull();
    expect(getRating(result.state, 'alice')).toEqual({ rating: 1000, matchesPlayed: 0 });
    expect(getRating(result.state, 'bob')).toEqual({ rating: 1000, matchesPlayed: 0 });
  });

  it.each([
    [null, 'null'],
    [undefined, 'undefined'],
    ['alice,bob', 'string'],
    [[], 'array'],
    [{ a: 'alice' }, 'missing B'],
    [{ b: 'bob' }, 'missing A'],
  ])('rejects malformed players %j (%s) as invalid_player_id', (players, _label) => {
    const state = registerAll(createRatingLedger(), 'alice', 'bob');
    const result = applyRatedMatch(state, asRequest({ ...makeRequest(), players }));

    expectRejected(result, 'invalid_player_id', state);
    expect(getMatch(result.state, 'm-1')).toBeNull();
  });

  it.each([
    ['a', 'lowercase'],
    ['DRAW', 'uppercase'],
    ['win', 'unknown word'],
    ['', 'empty'],
    [null, 'null'],
    [1, 'number'],
    [undefined, 'undefined'],
  ])('rejects invalid outcome %j (%s) without journaling', (outcome, _label) => {
    const state = registerAll(createRatingLedger(), 'alice', 'bob');
    const result = applyRatedMatch(state, asRequest({ ...makeRequest(), outcome }));

    expectRejected(result, 'invalid_outcome', state);
    expect(getMatch(result.state, 'm-1')).toBeNull();
    expect(getRating(result.state, 'alice')).toEqual({ rating: 1000, matchesPlayed: 0 });
  });

  it.each([
    [false, 'explicitly unrated'],
    ['true', 'string'],
    [1, 'number'],
    [null, 'null'],
    [undefined, 'undefined'],
  ])(
    'refuses a submission with rated=%j (%s) so bots and training never enter the journal',
    (rated, _label) => {
      const state = registerAll(createRatingLedger(), 'alice', 'bob');
      const result = applyRatedMatch(state, asRequest({ ...makeRequest(), rated }));

      expectRejected(result, 'not_rated', state);
      expect(getMatch(result.state, 'm-1')).toBeNull();
      expect(getRating(result.state, 'alice')).toEqual({ rating: 1000, matchesPlayed: 0 });
      expect(getRating(result.state, 'bob')).toEqual({ rating: 1000, matchesPlayed: 0 });
    },
  );

  it('refuses a request that omits rated entirely', () => {
    const state = registerAll(createRatingLedger(), 'alice', 'bob');
    const withoutRated = {
      matchId: 'm-1',
      rulesetVersion: 'duel-v1',
      players: { a: 'alice', b: 'bob' },
      outcome: 'A',
    };
    const result = applyRatedMatch(state, asRequest(withoutRated));

    expectRejected(result, 'not_rated', state);
    expect(getMatch(result.state, 'm-1')).toBeNull();
  });

  it.each([
    [null, 'null'],
    [undefined, 'undefined'],
    ['m-1', 'string'],
    [42, 'number'],
    [[], 'array'],
  ])('rejects malformed request %j (%s) as invalid_request', (raw, _label) => {
    const state = registerAll(createRatingLedger(), 'alice', 'bob');
    const result = applyRatedMatch(state, asRequest(raw));

    expectRejected(result, 'invalid_request', state);
    expect(getMatch(result.state, 'm-1')).toBeNull();
  });

  it('rejects client-supplied rating fields instead of trusting them', () => {
    const state = registerAll(createRatingLedger(), 'alice', 'bob');
    const withTopLevelRating = asRequest({ ...makeRequest(), rating: 5000 });
    expectRejected(applyRatedMatch(state, withTopLevelRating), 'invalid_request', state);

    const withRatingMap = asRequest({ ...makeRequest(), ratings: { alice: 5000, bob: 1 } });
    expectRejected(applyRatedMatch(state, withRatingMap), 'invalid_request', state);

    const withPlayerRating = asRequest({
      ...makeRequest(),
      players: { a: 'alice', b: 'bob', rating: 5000 },
    });
    expectRejected(applyRatedMatch(state, withPlayerRating), 'invalid_request', state);

    expect(getRating(state, 'alice')).toEqual({ rating: 1000, matchesPlayed: 0 });
    expect(getRating(state, 'bob')).toEqual({ rating: 1000, matchesPlayed: 0 });
    expect(getMatch(state, 'm-1')).toBeNull();
  });
});

describe('ledger state validation', () => {
  it.each([
    ['null', null],
    ['array', []],
    ['missing version', { players: {}, matches: {} }],
    ['future schema version', { version: 2, players: {}, matches: {} }],
    ['missing players', { version: 1, matches: {} }],
    ['missing matches', { version: 1, players: {} }],
    [
      'player below the rating floor',
      { version: 1, players: { alice: { rating: 99, matchesPlayed: 0 } }, matches: {} },
    ],
    [
      'player with non-finite rating',
      { version: 1, players: { alice: { rating: Number.NaN, matchesPlayed: 0 } }, matches: {} },
    ],
    [
      'player with fractional matchesPlayed',
      { version: 1, players: { alice: { rating: 1000, matchesPlayed: 1.5 } }, matches: {} },
    ],
    [
      'player with negative matchesPlayed',
      { version: 1, players: { alice: { rating: 1000, matchesPlayed: -1 } }, matches: {} },
    ],
    [
      'unsafe player key',
      { version: 1, players: { constructor: { rating: 1000, matchesPlayed: 0 } }, matches: {} },
    ],
  ])('rejects an invalid state (%s) with a typed refusal on apply', (_label, rawState) => {
    const state = asState(rawState);
    const result = applyRatedMatch(state, makeRequest());
    expectRejected(result, 'invalid_state', state);
  });

  it('rejects registration against an unsupported schema version without changing it', () => {
    const state = asState({ version: 2, players: {}, matches: {} });
    const result = registerPlayer(state, 'alice');

    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('Expected invalid state refusal');
    expect(result.reason).toBe('invalid_state');
    expect(result.state).toBe(state);
    expect(result.message.length).toBeGreaterThan(0);
  });

  it('rejects a state whose recorded match is corrupted', () => {
    const registered = registerAll(createRatingLedger(), 'alice', 'bob');
    const applied = expectApplied(applyRatedMatch(registered, makeRequest()));
    const corruptedRecord: unknown = { ...applied.record, playerB: 'ghost' };
    const corrupted = asState({ ...applied.state, matches: { 'm-1': corruptedRecord } });
    expectRejected(applyRatedMatch(corrupted, makeRequest({ matchId: 'm-2' })), 'invalid_state', corrupted);

    const badSide = asState({
      ...applied.state,
      matches: { 'm-1': { ...applied.record, a: { ...applied.record.a, delta: 'sixteen' } } },
    });
    expectRejected(applyRatedMatch(badSide, makeRequest({ matchId: 'm-2' })), 'invalid_state', badSide);
  });
});

describe('draws and annulments', () => {
  it.each(['draw', 'annulled'] as const)(
    'journals %s without changing ratings, counters or tiers, and refuses a later decisive overwrite',
    (outcome) => {
      const seeded = deepFreeze(ledgerWith({ alice: player(1200, 10), bob: player(850, 9) }));
      const applied = expectApplied(
        applyRatedMatch(seeded, makeRequest({ matchId: `m-${outcome}`, outcome })),
      );

      expect(applied.state).not.toBe(seeded);
      expect(applied.state.players).not.toBe(seeded.players);
      expect(getRating(applied.state, 'alice')).toEqual({ rating: 1200, matchesPlayed: 10 });
      expect(getRating(applied.state, 'bob')).toEqual({ rating: 850, matchesPlayed: 9 });
      expect(applied.record).toMatchObject({
        matchId: `m-${outcome}`,
        outcome,
        ratingApplied: false,
      });
      expect(applied.record.a).toMatchObject({
        playerId: 'alice',
        ratingBefore: 1200,
        ratingAfter: 1200,
        delta: 0,
        matchesPlayedBefore: 10,
        matchesPlayedAfter: 10,
      });
      expect(applied.record.b).toMatchObject({
        playerId: 'bob',
        ratingBefore: 850,
        ratingAfter: 850,
        delta: 0,
        matchesPlayedBefore: 9,
        matchesPlayedAfter: 9,
      });
      expect(applied.record.a.tier.id).toBe('veteran');
      expect(applied.record.b.tier.id).toBe('trainee');

      const replay = applyRatedMatch(applied.state, makeRequest({ matchId: `m-${outcome}`, outcome }));
      expectDuplicate(replay, applied.state);

      const decisive = makeRequest({ matchId: `m-${outcome}`, outcome: 'A' });
      expectRejected(applyRatedMatch(applied.state, decisive), 'conflict', applied.state);
      expect(getRating(applied.state, 'alice')).toEqual({ rating: 1200, matchesPlayed: 10 });
      expect(getRating(applied.state, 'bob')).toEqual({ rating: 850, matchesPlayed: 9 });
    },
  );
});

describe('independence, immutability and persistence', () => {
  it('keeps unrelated matches and players independent across states', () => {
    const registered = registerAll(createRatingLedger(), 'alice', 'bob', 'carol', 'dave');
    const aliceBob = expectApplied(
      applyRatedMatch(registered, makeRequest({ matchId: 'm-ab', outcome: 'A' })),
    );
    const carolDave = expectApplied(
      applyRatedMatch(
        registered,
        makeRequest({ matchId: 'm-cd', players: { a: 'carol', b: 'dave' }, outcome: 'B' }),
      ),
    );

    expect(getRating(aliceBob.state, 'alice')).toEqual({ rating: 1016, matchesPlayed: 1 });
    expect(getRating(aliceBob.state, 'bob')).toEqual({ rating: 984, matchesPlayed: 1 });
    expect(getRating(aliceBob.state, 'carol')).toEqual({ rating: 1000, matchesPlayed: 0 });
    expect(getRating(aliceBob.state, 'dave')).toEqual({ rating: 1000, matchesPlayed: 0 });
    expect(getMatch(aliceBob.state, 'm-cd')).toBeNull();

    expect(getRating(carolDave.state, 'carol')).toEqual({ rating: 984, matchesPlayed: 1 });
    expect(getRating(carolDave.state, 'dave')).toEqual({ rating: 1016, matchesPlayed: 1 });
    expect(getRating(carolDave.state, 'alice')).toEqual({ rating: 1000, matchesPlayed: 0 });
    expect(getRating(carolDave.state, 'bob')).toEqual({ rating: 1000, matchesPlayed: 0 });
    expect(getMatch(carolDave.state, 'm-ab')).toBeNull();

    const both = expectApplied(
      applyRatedMatch(
        aliceBob.state,
        makeRequest({ matchId: 'm-cd', players: { a: 'carol', b: 'dave' }, outcome: 'B' }),
      ),
    );
    expect(both.state.matches).toEqual({ 'm-ab': aliceBob.record, 'm-cd': carolDave.record });
    expect(getMatch(both.state, 'm-ab')).toBe(aliceBob.record);
    expect(getRating(both.state, 'alice')).toEqual({ rating: 1016, matchesPlayed: 1 });
    expect(getRating(both.state, 'carol')).toEqual({ rating: 984, matchesPlayed: 1 });
    expect(getRating(carolDave.state, 'alice')).toEqual({ rating: 1000, matchesPlayed: 0 });
    expect(getMatch(aliceBob.state, 'm-cd')).toBeNull();
  });

  it('takes ratings and match counts only from the ledger when applying the next match', () => {
    const registered = registerAll(createRatingLedger(), 'alice', 'bob');
    const first = expectApplied(applyRatedMatch(registered, makeRequest({ matchId: 'm-1' })));
    const second = expectApplied(applyRatedMatch(first.state, makeRequest({ matchId: 'm-2' })));

    expect(getRating(first.state, 'alice')).toEqual({ rating: 1016, matchesPlayed: 1 });
    expect(getRating(first.state, 'bob')).toEqual({ rating: 984, matchesPlayed: 1 });
    expect(getRating(second.state, 'alice')).toEqual({ rating: 1031, matchesPlayed: 2 });
    expect(getRating(second.state, 'bob')).toEqual({ rating: 969, matchesPlayed: 2 });
    expect(second.record.a).toMatchObject({
      ratingBefore: 1016,
      ratingAfter: 1031,
      delta: 15,
      matchesPlayedBefore: 1,
      matchesPlayedAfter: 2,
    });
    expect(second.record.b).toMatchObject({
      ratingBefore: 984,
      ratingAfter: 969,
      delta: -15,
      matchesPlayedBefore: 1,
      matchesPlayedAfter: 2,
    });
    expect(getRating(first.state, 'alice')).toEqual({ rating: 1016, matchesPlayed: 1 });
    expect(getRating(registered, 'alice')).toEqual({ rating: 1000, matchesPlayed: 0 });
  });

  it('is deterministic and keeps no hidden state between ledgers', () => {
    const build = () => {
      let state = registerAll(createRatingLedger(), 'alice', 'bob');
      state = expectApplied(applyRatedMatch(state, makeRequest({ matchId: 'm-1', outcome: 'A' }))).state;
      state = expectApplied(applyRatedMatch(state, makeRequest({ matchId: 'm-2', outcome: 'B' }))).state;
      return state;
    };

    const first = build();
    const second = build();
    expect(second).not.toBe(first);
    expect(second).toEqual(first);
    expect(JSON.stringify(second)).toBe(JSON.stringify(first));
    expect(getRating(first, 'alice')).toEqual({ rating: 999, matchesPlayed: 2 });
    expect(getRating(first, 'bob')).toEqual({ rating: 1001, matchesPlayed: 2 });
  });

  it('never mutates deeply frozen input states or requests and returns new frozen nested structures', () => {
    const initial = deepFreeze(registerAll(createRatingLedger(), 'alice', 'bob'));
    const firstRequest = deepFreeze(makeRequest({ matchId: 'm-1' }));
    const beforeInitial = JSON.stringify(initial);

    const first = expectApplied(applyRatedMatch(initial, firstRequest));
    expect(JSON.stringify(initial)).toBe(beforeInitial);
    expect(first.state).not.toBe(initial);
    expect(first.state.players).not.toBe(initial.players);
    expect(first.state.matches).not.toBe(initial.matches);
    expect(getRating(first.state, 'alice')).not.toBe(getRating(initial, 'alice'));
    expect(getRating(first.state, 'bob')).not.toBe(getRating(initial, 'bob'));

    deepFreeze(first.state);
    const beforeFirst = JSON.stringify(first.state);
    const secondRequest = deepFreeze(makeRequest({ matchId: 'm-2', outcome: 'B' }));
    const second = expectApplied(applyRatedMatch(first.state, secondRequest));

    expect(JSON.stringify(first.state)).toBe(beforeFirst);
    expect(getRating(first.state, 'alice')).toEqual({ rating: 1016, matchesPlayed: 1 });
    expect(getRating(first.state, 'bob')).toEqual({ rating: 984, matchesPlayed: 1 });
    expect(getRating(second.state, 'alice')).toEqual({ rating: 999, matchesPlayed: 2 });
    expect(getRating(second.state, 'bob')).toEqual({ rating: 1001, matchesPlayed: 2 });

    const alice = getRating(second.state, 'alice');
    const bob = getRating(second.state, 'bob');
    expect(alice).not.toBeNull();
    expect(bob).not.toBeNull();
    expect(Object.isFrozen(second.state)).toBe(true);
    expect(Object.isFrozen(second.state.players)).toBe(true);
    expect(Object.isFrozen(second.state.matches)).toBe(true);
    expect(Object.isFrozen(alice)).toBe(true);
    expect(Object.isFrozen(bob)).toBe(true);
    expect(Object.isFrozen(second.record)).toBe(true);
    expect(Object.isFrozen(second.record.a)).toBe(true);
    expect(Object.isFrozen(second.record.b)).toBe(true);
    expect(Object.isFrozen(second.record.a.tier)).toBe(true);
    expect(Object.isFrozen(second.record.b.tier)).toBe(true);
    expect(getMatch(second.state, 'm-1')).toBe(first.record);
    expect(getMatch(second.state, 'm-2')).toBe(second.record);
  });

  it('returns deeply frozen, non-aliased outputs even when the input state is a plain unfrozen JSON snapshot', () => {
    const registered = registerAll(createRatingLedger(), 'alice', 'bob', 'carol');
    const first = expectApplied(applyRatedMatch(registered, makeRequest({ matchId: 'm-1' })));
    const parsed = JSON.parse(JSON.stringify(first.state)) as unknown as RatingLedgerState;
    expect(Object.isFrozen(parsed.players)).toBe(false);

    const next = expectApplied(
      applyRatedMatch(
        parsed,
        makeRequest({ matchId: 'm-2', players: { a: 'alice', b: 'carol' }, outcome: 'A' }),
      ),
    );
    const bob = getRating(next.state, 'bob');
    const oldRecord = getMatch(next.state, 'm-1');
    expect(bob).not.toBeNull();
    expect(oldRecord).not.toBeNull();
    expect(Object.isFrozen(bob)).toBe(true);
    expect(Object.isFrozen(oldRecord)).toBe(true);
    expect(bob).not.toBe(getRating(parsed, 'bob'));
    expect(oldRecord).not.toBe(getMatch(parsed, 'm-1'));

    const reRegistered = expectRegistered(registerPlayer(parsed, 'dave'));
    expect(Object.isFrozen(reRegistered.state.matches)).toBe(true);
    expect(Object.isFrozen(getMatch(reRegistered.state, 'm-1'))).toBe(true);

    const parsedBob = getRating(parsed, 'bob');
    if (parsedBob === null) throw new Error('Expected bob in the parsed snapshot');
    Object.assign(parsedBob, { rating: 5000, matchesPlayed: 99 });
    expect(getRating(next.state, 'bob')).toEqual({ rating: 984, matchesPlayed: 1 });
    expect(getRating(reRegistered.state, 'bob')).toEqual({ rating: 984, matchesPlayed: 1 });
  });

  it('survives a JSON round-trip for a last-write persistence adapter', () => {
    let state = registerAll(createRatingLedger(), 'alice', 'bob', 'carol');
    state = expectApplied(applyRatedMatch(state, makeRequest({ matchId: 'm-1', outcome: 'A' }))).state;
    state = expectApplied(applyRatedMatch(state, makeRequest({ matchId: 'm-2', outcome: 'draw' }))).state;
    state = expectApplied(applyRatedMatch(state, makeRequest({ matchId: 'm-3', outcome: 'annulled' }))).state;
    state = expectApplied(
      applyRatedMatch(
        state,
        makeRequest({ matchId: 'm-4', rulesetVersion: 2, players: { a: 'alice', b: 'carol' }, outcome: 'B' }),
      ),
    ).state;

    const serialized = JSON.stringify(state);
    const restored = JSON.parse(serialized) as unknown as RatingLedgerState;
    expect(restored).not.toBe(state);
    expect(restored).toEqual(state);
    expect(restored).toStrictEqual(state);
    expect(JSON.stringify(restored)).toBe(serialized);
    expect(getRating(restored, 'alice')).not.toBeNull();
    expect(getRating(restored, 'alice')).toEqual(getRating(state, 'alice'));
    expect(getMatch(restored, 'm-1')).toEqual(getMatch(state, 'm-1'));

    const replay = applyRatedMatch(restored, makeRequest({ matchId: 'm-1', outcome: 'A' }));
    expectDuplicate(replay, restored);
    expect(getRating(replay.state, 'alice')).toEqual(getRating(state, 'alice'));

    const next = makeRequest({ matchId: 'm-5', players: { a: 'carol', b: 'bob' }, outcome: 'A' });
    const fromRestored = expectApplied(applyRatedMatch(restored, next));
    const fromOriginal = expectApplied(applyRatedMatch(state, next));
    expect(fromRestored.state).toEqual(fromOriginal.state);
    expect(JSON.stringify(fromRestored.state)).toBe(JSON.stringify(fromOriginal.state));
  });
});
