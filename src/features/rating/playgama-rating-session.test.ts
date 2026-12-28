import { describe, expect, it } from 'vitest';
import { RATING_FLOOR, RATING_START, calculateRatedMatch } from './rating';
import type {
  MatchOutcome,
  PlayerSlot,
  RatingMatchInput,
  RatingMatchResult,
  RatingPlayer,
  RatingProposal,
} from './rating';
import {
  PLAYGAMA_DUEL_LEADERBOARD_ID,
  PLAYGAMA_RATING_SNAPSHOT_VERSION,
  PLAYGAMA_RATING_STORAGE_KEY,
  createInitialPlaygamaRatingSnapshot,
  openPlaygamaRatingSession,
} from './playgama-rating-session';
import type {
  PlaygamaCompleteMatchRequest,
  PlaygamaForfeitMatchRequest,
  PlaygamaLeaderboard,
  PlaygamaRatingSession,
  PlaygamaRatingSnapshot,
  PlaygamaRatingStorage,
  PlaygamaStartMatchRequest,
} from './playgama-rating-session';

interface SubmitCall {
  readonly delta: number;
  readonly matchId: string;
}

class MemoryStorage implements PlaygamaRatingStorage {
  raw: string | null = null;
  loadCalls = 0;
  saveCalls = 0;
  failNextLoad = false;
  failNextSave = false;

  load(): Promise<string | null> {
    this.loadCalls += 1;
    if (this.failNextLoad) {
      this.failNextLoad = false;
      return Promise.reject(new Error('storage read failed'));
    }
    return Promise.resolve(this.raw);
  }

  save(json: string): Promise<void> {
    this.saveCalls += 1;
    if (this.failNextSave) {
      this.failNextSave = false;
      return Promise.reject(new Error('storage write failed'));
    }
    this.raw = json;
    return Promise.resolve();
  }

  parsed(): unknown {
    if (this.raw === null) return null;
    const parsed: unknown = JSON.parse(this.raw);
    return parsed;
  }
}

class MemoryLeaderboard implements PlaygamaLeaderboard {
  readonly calls: SubmitCall[] = [];
  available = true;
  failNextAvailability = false;
  failNextSubmit = false;

  isAvailable(): Promise<boolean> {
    if (this.failNextAvailability) {
      this.failNextAvailability = false;
      return Promise.reject(new Error('leaderboard availability unavailable'));
    }
    return Promise.resolve(this.available);
  }

  submitDelta(delta: number, matchId: string): Promise<void> {
    this.calls.push({ delta, matchId });
    if (this.failNextSubmit) {
      this.failNextSubmit = false;
      return Promise.reject(new Error('leaderboard offline'));
    }
    return Promise.resolve();
  }
}

const player = (rating: number, matchesPlayed: number): RatingPlayer => ({ rating, matchesPlayed });

const matchInput = (outcome: MatchOutcome): RatingMatchInput => ({
  a: player(RATING_START, 0),
  b: player(RATING_START, 0),
  outcome,
});

const proposalFrom = (result: RatingMatchResult): RatingProposal => ({
  a: { delta: result.a.delta, newRating: result.a.rating },
  b: { delta: result.b.delta, newRating: result.b.rating },
});

const proposalFor = (input: RatingMatchInput): RatingProposal => proposalFrom(calculateRatedMatch(input));

const initialSnapshot = {
  version: PLAYGAMA_RATING_SNAPSHOT_VERSION,
  rating: RATING_START,
  matchesPlayed: 0,
  lastRatedMatchId: null,
  processedMatchIds: [],
  pendingRatedMatch: null,
} satisfies PlaygamaRatingSnapshot;

const equalStart = (matchId: string, perspective: PlayerSlot): PlaygamaStartMatchRequest => ({
  matchId,
  perspective,
  a: player(RATING_START, 0),
  b: player(RATING_START, 0),
});

function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null) {
    for (const key of Object.getOwnPropertyNames(value)) {
      const child: unknown = Reflect.get(value, key);
      deepFreeze(child);
    }
    Object.freeze(value);
  }
  return value;
}

async function openSession(
  storage: PlaygamaRatingStorage,
  leaderboard: PlaygamaLeaderboard | null = null,
): Promise<PlaygamaRatingSession> {
  const opened = await openPlaygamaRatingSession({ storage, leaderboard });
  if (!opened.ok) throw new Error(`Expected session to open, got ${opened.error.code}`);
  return opened.session;
}

async function startOk(session: PlaygamaRatingSession, request: PlaygamaStartMatchRequest) {
  const result = await session.startMatch(request);
  if (result.status !== 'started') throw new Error(`Expected started, got ${result.status}`);
  return result;
}

async function completeApplied(session: PlaygamaRatingSession, request: PlaygamaCompleteMatchRequest) {
  const result = await session.completeMatch(request);
  if (result.status !== 'applied') throw new Error(`Expected applied, got ${result.status}`);
  return result;
}

describe('Playgama rating snapshot loading', () => {
  it('exports the adapter identifiers for Bridge Storage and the Sum leaderboard', () => {
    expect(PLAYGAMA_RATING_STORAGE_KEY).toBe('sector07.playgamaRating.v1');
    expect(PLAYGAMA_DUEL_LEADERBOARD_ID).toBe('duel_rating_net');
    expect(PLAYGAMA_RATING_SNAPSHOT_VERSION).toBe(1);
  });

  it('returns frozen defaults without writing when storage is empty', async () => {
    const storage = new MemoryStorage();
    const session = await openSession(storage);
    const snapshot = session.snapshot();

    expect(snapshot).toEqual(initialSnapshot);
    expect(createInitialPlaygamaRatingSnapshot()).toEqual(initialSnapshot);
    expect(Object.isFrozen(snapshot)).toBe(true);
    expect(Object.isFrozen(snapshot.processedMatchIds)).toBe(true);
    expect(storage.loadCalls).toBe(1);
    expect(storage.saveCalls).toBe(0);
    expect(storage.raw).toBeNull();
  });

  it('restores a valid plain-JSON snapshot including pending match and processed ids', async () => {
    const storage = new MemoryStorage();
    const saved: PlaygamaRatingSnapshot = {
      version: 1,
      rating: 1184,
      matchesPlayed: 7,
      lastRatedMatchId: 'match-7',
      processedMatchIds: ['match-6', 'match-7'],
      pendingRatedMatch: {
        matchId: 'match-8',
        perspective: 'B',
        a: player(1200, 4),
        b: player(1184, 7),
      },
    };
    storage.raw = JSON.stringify(saved);

    const opened = await openPlaygamaRatingSession({ storage });
    expect(opened.ok).toBe(true);
    if (!opened.ok) throw new Error('Expected valid snapshot to open');
    expect(opened.session.snapshot()).toEqual(saved);
    expect(Object.isFrozen(opened.session.snapshot().pendingRatedMatch)).toBe(true);
    expect(storage.saveCalls).toBe(0);
    expect(storage.loadCalls).toBe(1);
  });

  it('surfaces a typed load failure when Bridge Storage cannot be read', async () => {
    const storage = new MemoryStorage();
    storage.failNextLoad = true;

    const opened = await openPlaygamaRatingSession({ storage });
    expect(opened.ok).toBe(false);
    if (opened.ok) throw new Error('Expected load to fail');
    expect(opened.error.code).toBe('storage-load-failed');
    expect(opened.error.message).toContain('storage read failed');
    expect(storage.saveCalls).toBe(0);
    expect(storage.raw).toBeNull();
  });

  const corruptCases: ReadonlyArray<readonly [string, string]> = [
    ['malformed JSON', '{"version":1'],
    ['JSON null', 'null'],
    ['JSON array', '[]'],
    ['wrong schema version', JSON.stringify({ ...initialSnapshot, version: 2 })],
    ['rating below the floor', JSON.stringify({ ...initialSnapshot, rating: RATING_FLOOR - 1 })],
    [
      'non-finite rating',
      '{"version":1,"rating":1e999,"matchesPlayed":0,"lastRatedMatchId":null,"processedMatchIds":[],"pendingRatedMatch":null}',
    ],
    ['non-integer matchesPlayed', JSON.stringify({ ...initialSnapshot, matchesPlayed: 1.5 })],
    ['negative matchesPlayed', JSON.stringify({ ...initialSnapshot, matchesPlayed: -1 })],
    [
      'duplicate processed match ids',
      JSON.stringify({
        ...initialSnapshot,
        lastRatedMatchId: 'm-1',
        processedMatchIds: ['m-1', 'm-1'],
      }),
    ],
    [
      'lastRatedMatchId not matching the processed tail',
      JSON.stringify({
        ...initialSnapshot,
        lastRatedMatchId: 'm-2',
        processedMatchIds: ['m-1'],
      }),
    ],
    [
      'processed ids without lastRatedMatchId',
      JSON.stringify({ ...initialSnapshot, processedMatchIds: ['m-1'] }),
    ],
    [
      'pending match with an invalid perspective',
      JSON.stringify({
        ...initialSnapshot,
        pendingRatedMatch: { ...equalStart('m-1', 'A'), perspective: 'C' },
      }),
    ],
    [
      'pending match whose local player differs from saved rating',
      JSON.stringify({
        ...initialSnapshot,
        rating: 1184,
        matchesPlayed: 7,
        pendingRatedMatch: {
          matchId: 'm-1',
          perspective: 'B',
          a: player(1200, 4),
          b: player(RATING_START, 0),
        },
      }),
    ],
    [
      'pending match id already processed',
      JSON.stringify({
        ...initialSnapshot,
        lastRatedMatchId: 'm-1',
        processedMatchIds: ['m-1'],
        pendingRatedMatch: equalStart('m-1', 'A'),
      }),
    ],
  ];

  it.each(corruptCases)(
    'rejects corrupt storage (%s) without crashing or overwriting it',
    async (_label, raw) => {
      const storage = new MemoryStorage();
      storage.raw = raw;

      const opened = await openPlaygamaRatingSession({ storage });
      expect(opened.ok).toBe(false);
      if (opened.ok) throw new Error('Expected corrupt snapshot to be rejected');
      expect(opened.error.code).toBe('invalid-saved-state');
      expect(opened.error.message.length).toBeGreaterThan(0);
      expect(storage.saveCalls).toBe(0);
      expect(storage.raw).toBe(raw);
    },
  );
});

describe('starting a rated Playgama match', () => {
  it('persists the frozen pending snapshot before play without changing rating or counters', async () => {
    const storage = new MemoryStorage();
    const leaderboard = new MemoryLeaderboard();
    const session = await openSession(storage, leaderboard);
    const before = session.snapshot();
    const request = deepFreeze<PlaygamaStartMatchRequest>({
      matchId: 'm-1',
      perspective: 'A',
      a: player(1000, 0),
      b: player(1200, 4),
    });
    const requestJson = JSON.stringify(request);

    const result = await startOk(session, request);
    const expectedPending = {
      matchId: 'm-1',
      perspective: 'A',
      a: player(1000, 0),
      b: player(1200, 4),
    };
    const expectedSnapshot = { ...initialSnapshot, pendingRatedMatch: expectedPending };

    expect(result.status).toBe('started');
    expect(result.pendingRatedMatch).toEqual(expectedPending);
    expect(result.snapshot).toEqual(expectedSnapshot);
    expect(session.snapshot()).toEqual(expectedSnapshot);
    expect(session.snapshot().rating).toBe(1000);
    expect(session.snapshot().matchesPlayed).toBe(0);
    expect(session.snapshot().lastRatedMatchId).toBeNull();
    expect(before.pendingRatedMatch).toBeNull();
    expect(JSON.stringify(request)).toBe(requestJson);
    expect(storage.saveCalls).toBe(1);
    expect(storage.parsed()).toEqual(expectedSnapshot);
    expect(leaderboard.calls).toEqual([]);
  });

  it('refuses a second start while a pending match exists without overwriting it', async () => {
    const storage = new MemoryStorage();
    const session = await openSession(storage);
    await startOk(session, equalStart('m-1', 'A'));
    const rawBefore = storage.raw;
    const snapshotBefore = session.snapshot();

    const result = await session.startMatch(equalStart('m-2', 'A'));
    expect(result.status).toBe('rejected');
    if (result.status !== 'rejected') throw new Error('Expected pending-match conflict');
    expect(result.reason).toBe('pending-match-exists');
    expect(result.snapshot).toEqual(snapshotBefore);
    expect(session.snapshot()).toEqual(snapshotBefore);
    expect(storage.raw).toBe(rawBefore);
    expect(storage.saveCalls).toBe(1);
  });

  it('rejects invalid start data and a local snapshot that disagrees with saved personal state', async () => {
    const storage = new MemoryStorage();
    const session = await openSession(storage);

    const staleLocal: PlaygamaStartMatchRequest = {
      matchId: 'm-1',
      perspective: 'B',
      a: player(1000, 0),
      b: player(1016, 1),
    };
    const stale = await session.startMatch(staleLocal);
    expect(stale.status).toBe('rejected');
    if (stale.status !== 'rejected') throw new Error('Expected stale local snapshot rejection');
    expect(stale.reason).toBe('local-snapshot-mismatch');

    const invalidRequests: readonly unknown[] = [
      null,
      { ...equalStart('', 'A') },
      { ...equalStart('m-1', 'A'), perspective: 'C' },
      { ...equalStart('m-1', 'A'), a: player(RATING_FLOOR - 1, 0) },
      { ...equalStart('m-1', 'A'), b: player(1000, -1) },
    ];
    for (const invalid of invalidRequests) {
      const result = await session.startMatch(invalid as PlaygamaStartMatchRequest);
      expect(result.status).toBe('rejected');
      if (result.status !== 'rejected') throw new Error('Expected invalid start rejection');
      expect(result.reason).toBe('invalid-request');
    }

    expect(session.snapshot()).toEqual(initialSnapshot);
    expect(storage.saveCalls).toBe(0);
    expect(storage.raw).toBeNull();
  });

  it('keeps the old state when saving pending fails and allows a clean retry', async () => {
    const storage = new MemoryStorage();
    const session = await openSession(storage);
    storage.failNextSave = true;

    const failed = await session.startMatch(equalStart('m-1', 'A'));
    expect(failed.status).toBe('storage-failed');
    if (failed.status !== 'storage-failed') throw new Error('Expected storage failure');
    expect(failed.error.code).toBe('storage-save-failed');
    expect(failed.error.message).toContain('storage write failed');
    expect(failed.snapshot).toEqual(initialSnapshot);
    expect(session.snapshot()).toEqual(initialSnapshot);
    expect(storage.raw).toBeNull();
    expect(storage.saveCalls).toBe(1);

    const retried = await startOk(session, equalStart('m-1', 'A'));
    expect(retried.snapshot.pendingRatedMatch?.matchId).toBe('m-1');
    expect(session.snapshot().pendingRatedMatch?.matchId).toBe('m-1');
    expect(storage.saveCalls).toBe(2);
    expect(storage.parsed()).toEqual(session.snapshot());
  });
});

describe('completing a rated Playgama match', () => {
  const perspectiveCases: ReadonlyArray<{
    readonly perspective: PlayerSlot;
    readonly outcome: PlayerSlot;
    readonly expectedDelta: number;
    readonly expectedRating: number;
  }> = [
    { perspective: 'A', outcome: 'A', expectedDelta: 16, expectedRating: 1016 },
    { perspective: 'A', outcome: 'B', expectedDelta: -16, expectedRating: 984 },
    { perspective: 'B', outcome: 'B', expectedDelta: 16, expectedRating: 1016 },
    { perspective: 'B', outcome: 'A', expectedDelta: -16, expectedRating: 984 },
  ];

  it.each(perspectiveCases)(
    'applies only the local $perspective delta when $outcome wins',
    async ({ perspective, outcome, expectedDelta, expectedRating }) => {
      const storage = new MemoryStorage();
      const leaderboard = new MemoryLeaderboard();
      const session = await openSession(storage, leaderboard);
      await startOk(session, equalStart('m-1', perspective));
      const input = deepFreeze(matchInput(outcome));
      const proposal = deepFreeze(proposalFor(input));
      const request = deepFreeze<PlaygamaCompleteMatchRequest>({
        matchId: 'm-1',
        perspective,
        input,
        proposal,
      });

      const result = await completeApplied(session, request);
      const expectedSnapshot: PlaygamaRatingSnapshot = {
        version: 1,
        rating: expectedRating,
        matchesPlayed: 1,
        lastRatedMatchId: 'm-1',
        processedMatchIds: ['m-1'],
        pendingRatedMatch: null,
      };

      expect(result.matchId).toBe('m-1');
      expect(result.perspective).toBe(perspective);
      expect(result.outcome).toBe(outcome);
      expect(result.rated).toBe(true);
      expect(result.delta).toBe(expectedDelta);
      expect(result.newRating).toBe(expectedRating);
      expect(result.matchesPlayed).toBe(1);
      expect(result.leaderboard).toBe('submitted');
      expect(result.snapshot).toEqual(expectedSnapshot);
      expect(session.snapshot()).toEqual(expectedSnapshot);
      expect(storage.parsed()).toEqual(expectedSnapshot);
      expect(storage.saveCalls).toBe(2);
      expect(leaderboard.calls).toEqual([{ delta: expectedDelta, matchId: 'm-1' }]);
    },
  );

  it('increments the local counter only, not the opponent counter from the shared result', async () => {
    const storage = new MemoryStorage();
    const leaderboard = new MemoryLeaderboard();
    const session = await openSession(storage, leaderboard);
    await startOk(session, {
      matchId: 'm-counters',
      perspective: 'B',
      a: player(1000, 5),
      b: player(1000, 0),
    });
    const input = deepFreeze<RatingMatchInput>({
      a: player(1000, 5),
      b: player(1000, 0),
      outcome: 'A',
    });
    const proposal = deepFreeze(proposalFor(input));

    const result = await completeApplied(session, {
      matchId: 'm-counters',
      perspective: 'B',
      input,
      proposal,
    });
    expect(result.delta).toBe(-16);
    expect(result.newRating).toBe(984);
    expect(result.matchesPlayed).toBe(1);
    expect(session.snapshot().matchesPlayed).toBe(1);
    expect(leaderboard.calls).toEqual([{ delta: -16, matchId: 'm-counters' }]);
  });

  const validInput = deepFreeze(matchInput('A'));
  const validProposal = proposalFor(validInput);
  const forgedProposals: ReadonlyArray<readonly [string, unknown]> = [
    ['inflated own delta', { a: { delta: 17, newRating: 1017 }, b: validProposal.b }],
    ['forged own new rating', { a: { delta: 16, newRating: 1017 }, b: validProposal.b }],
    ['altered opponent delta', { a: validProposal.a, b: { delta: -15, newRating: 985 } }],
    ['swapped sides', { a: validProposal.b, b: validProposal.a }],
    ['malformed delta', { a: { delta: '16', newRating: 1016 }, b: validProposal.b }],
    ['missing opponent side', { a: validProposal.a }],
    ['null proposal', null],
  ];

  it.each(forgedProposals)(
    'rejects a proposal with %s without changing state, storage or leaderboard',
    async (_label, forged) => {
      const storage = new MemoryStorage();
      const leaderboard = new MemoryLeaderboard();
      const session = await openSession(storage, leaderboard);
      await startOk(session, equalStart('m-1', 'A'));
      const snapshotBefore = session.snapshot();
      const rawBefore = storage.raw;
      const forgedJson = JSON.stringify(forged);
      const request = deepFreeze<PlaygamaCompleteMatchRequest>({
        matchId: 'm-1',
        perspective: 'A',
        input: validInput,
        proposal: forged as RatingProposal,
      });

      const result = await session.completeMatch(request);
      expect(result.status).toBe('rejected');
      if (result.status !== 'rejected') throw new Error('Expected forged proposal rejection');
      expect(result.reason).toBe('verification-failed');
      expect(result.errors?.length ?? 0).toBeGreaterThan(0);
      expect(result.snapshot).toEqual(snapshotBefore);
      expect(session.snapshot()).toEqual(snapshotBefore);
      expect(storage.raw).toBe(rawBefore);
      expect(storage.saveCalls).toBe(1);
      expect(leaderboard.calls).toEqual([]);
      expect(JSON.stringify(forged)).toBe(forgedJson);
      expect(JSON.stringify(validInput)).toBe(JSON.stringify(matchInput('A')));
      expect(validProposal).toEqual({
        a: { delta: 16, newRating: 1016 },
        b: { delta: -16, newRating: 984 },
      });
    },
  );

  it('rejects a forged perspective without applying the opponent delta', async () => {
    const storage = new MemoryStorage();
    const leaderboard = new MemoryLeaderboard();
    const session = await openSession(storage, leaderboard);
    await startOk(session, equalStart('m-1', 'A'));
    const snapshotBefore = session.snapshot();
    const rawBefore = storage.raw;

    const result = await session.completeMatch({
      matchId: 'm-1',
      perspective: 'B',
      input: validInput,
      proposal: validProposal,
    });
    expect(result.status).toBe('rejected');
    if (result.status !== 'rejected') throw new Error('Expected perspective rejection');
    expect(result.reason).toBe('perspective-mismatch');
    expect(result.snapshot).toEqual(snapshotBefore);
    expect(session.snapshot()).toEqual(snapshotBefore);
    expect(storage.raw).toBe(rawBefore);
    expect(storage.saveCalls).toBe(1);
    expect(leaderboard.calls).toEqual([]);
  });

  const tamperedInputs: ReadonlyArray<readonly [string, RatingMatchInput]> = [
    ['local rating', { a: player(1200, 0), b: player(1000, 0), outcome: 'A' }],
    ['local matches', { a: player(1000, 3), b: player(1000, 0), outcome: 'A' }],
    ['opponent rating', { a: player(1000, 0), b: player(1200, 0), outcome: 'A' }],
    ['opponent matches', { a: player(1000, 0), b: player(1000, 4), outcome: 'A' }],
  ];

  it.each(tamperedInputs)(
    'rejects an internally consistent proposal built from tampered start snapshot (%s)',
    async (_label, tamperedInput) => {
      const storage = new MemoryStorage();
      const leaderboard = new MemoryLeaderboard();
      const session = await openSession(storage, leaderboard);
      await startOk(session, equalStart('m-1', 'A'));
      const snapshotBefore = session.snapshot();
      const rawBefore = storage.raw;
      const input = deepFreeze(tamperedInput);
      const proposal = deepFreeze(proposalFor(input));

      const result = await session.completeMatch({
        matchId: 'm-1',
        perspective: 'A',
        input,
        proposal,
      });
      expect(result.status).toBe('rejected');
      if (result.status !== 'rejected') throw new Error('Expected starting snapshot rejection');
      expect(result.reason).toBe('starting-snapshot-mismatch');
      expect(result.snapshot).toEqual(snapshotBefore);
      expect(session.snapshot()).toEqual(snapshotBefore);
      expect(storage.raw).toBe(rawBefore);
      expect(storage.saveCalls).toBe(1);
      expect(leaderboard.calls).toEqual([]);
    },
  );

  it('rejects completion when the match is not the saved pending match', async () => {
    const storage = new MemoryStorage();
    const session = await openSession(storage);
    await startOk(session, equalStart('m-1', 'A'));
    const snapshotBefore = session.snapshot();

    const wrongId = await session.completeMatch({
      matchId: 'm-other',
      perspective: 'A',
      input: validInput,
      proposal: validProposal,
    });
    expect(wrongId.status).toBe('rejected');
    if (wrongId.status !== 'rejected') throw new Error('Expected match-not-pending rejection');
    expect(wrongId.reason).toBe('match-not-pending');
    expect(session.snapshot()).toEqual(snapshotBefore);
    expect(storage.saveCalls).toBe(1);

    const emptyStorage = new MemoryStorage();
    const emptySession = await openSession(emptyStorage);
    const withoutStart = await emptySession.completeMatch({
      matchId: 'm-1',
      perspective: 'A',
      input: validInput,
      proposal: validProposal,
    });
    expect(withoutStart.status).toBe('rejected');
    if (withoutStart.status !== 'rejected') throw new Error('Expected match-not-pending rejection');
    expect(withoutStart.reason).toBe('match-not-pending');
    expect(emptySession.snapshot()).toEqual(initialSnapshot);
    expect(emptyStorage.saveCalls).toBe(0);
  });

  it('is idempotent for the same match id and ignores a late replay after a newer match', async () => {
    const storage = new MemoryStorage();
    const leaderboard = new MemoryLeaderboard();
    const session = await openSession(storage, leaderboard);
    await startOk(session, equalStart('m-1', 'A'));
    const firstInput = deepFreeze(matchInput('A'));
    const firstRequest = deepFreeze<PlaygamaCompleteMatchRequest>({
      matchId: 'm-1',
      perspective: 'A',
      input: firstInput,
      proposal: proposalFor(firstInput),
    });
    const first = await completeApplied(session, firstRequest);
    expect(first.newRating).toBe(1016);
    expect(storage.saveCalls).toBe(2);
    expect(leaderboard.calls).toHaveLength(1);
    const rawAfterFirst = storage.raw;

    const repeated = await session.completeMatch(firstRequest);
    expect(repeated.status).toBe('duplicate');
    if (repeated.status !== 'duplicate') throw new Error('Expected duplicate completion');
    expect(repeated.snapshot).toEqual(first.snapshot);
    expect(session.snapshot()).toEqual(first.snapshot);
    expect(storage.raw).toBe(rawAfterFirst);
    expect(storage.saveCalls).toBe(2);
    expect(leaderboard.calls).toHaveLength(1);

    await startOk(session, {
      matchId: 'm-2',
      perspective: 'A',
      a: player(1016, 1),
      b: player(1000, 0),
    });
    const secondInput = deepFreeze<RatingMatchInput>({
      a: player(1016, 1),
      b: player(1000, 0),
      outcome: 'A',
    });
    const second = await completeApplied(session, {
      matchId: 'm-2',
      perspective: 'A',
      input: secondInput,
      proposal: proposalFor(secondInput),
    });
    expect(second.delta).toBe(15);
    expect(second.newRating).toBe(1031);
    expect(second.matchesPlayed).toBe(2);
    expect(second.snapshot.lastRatedMatchId).toBe('m-2');
    expect(second.snapshot.processedMatchIds).toEqual(['m-1', 'm-2']);
    expect(storage.saveCalls).toBe(4);
    expect(leaderboard.calls).toEqual([
      { delta: 16, matchId: 'm-1' },
      { delta: 15, matchId: 'm-2' },
    ]);
    const rawAfterSecond = storage.raw;

    const lateReplay = await session.completeMatch(firstRequest);
    expect(lateReplay.status).toBe('duplicate');
    if (lateReplay.status !== 'duplicate') throw new Error('Expected late replay duplicate');
    expect(lateReplay.snapshot).toEqual(second.snapshot);
    expect(session.snapshot()).toEqual(second.snapshot);
    expect(storage.raw).toBe(rawAfterSecond);
    expect(storage.saveCalls).toBe(4);
    expect(leaderboard.calls).toHaveLength(2);
  });

  it('treats a persisted lastRatedMatchId as processed after reload', async () => {
    const storage = new MemoryStorage();
    const leaderboard = new MemoryLeaderboard();
    storage.raw = JSON.stringify({
      version: 1,
      rating: 1016,
      matchesPlayed: 1,
      lastRatedMatchId: 'm-1',
      processedMatchIds: ['m-1'],
      pendingRatedMatch: null,
    });
    const session = await openSession(storage, leaderboard);

    const result = await session.completeMatch({
      matchId: 'm-1',
      perspective: 'A',
      input: validInput,
      proposal: validProposal,
    });
    expect(result.status).toBe('duplicate');
    expect(session.snapshot().rating).toBe(1016);
    expect(storage.saveCalls).toBe(0);
    expect(leaderboard.calls).toEqual([]);
  });

  const unratedOutcomes: ReadonlyArray<{
    readonly outcome: 'draw' | 'annulled';
    readonly perspective: PlayerSlot;
  }> = [
    { outcome: 'draw', perspective: 'A' },
    { outcome: 'annulled', perspective: 'B' },
  ];

  it.each(unratedOutcomes)(
    'does not change rating or counters for $outcome, clears pending and skips the leaderboard',
    async ({ outcome, perspective }) => {
      const storage = new MemoryStorage();
      const leaderboard = new MemoryLeaderboard();
      const session = await openSession(storage, leaderboard);
      await startOk(session, equalStart('m-unrated', perspective));
      const input = deepFreeze(matchInput(outcome));
      const request = deepFreeze<PlaygamaCompleteMatchRequest>({
        matchId: 'm-unrated',
        perspective,
        input,
        proposal: proposalFor(input),
      });

      const result = await completeApplied(session, request);
      const expectedSnapshot: PlaygamaRatingSnapshot = {
        version: 1,
        rating: 1000,
        matchesPlayed: 0,
        lastRatedMatchId: 'm-unrated',
        processedMatchIds: ['m-unrated'],
        pendingRatedMatch: null,
      };
      expect(result.rated).toBe(false);
      expect(result.outcome).toBe(outcome);
      expect(result.delta).toBe(0);
      expect(result.newRating).toBe(1000);
      expect(result.matchesPlayed).toBe(0);
      expect(result.leaderboard).toBe('skipped');
      expect(result.snapshot).toEqual(expectedSnapshot);
      expect(session.snapshot()).toEqual(expectedSnapshot);
      expect(storage.parsed()).toEqual(expectedSnapshot);
      expect(storage.saveCalls).toBe(2);
      expect(leaderboard.calls).toEqual([]);

      const repeated = await session.completeMatch(request);
      expect(repeated.status).toBe('duplicate');
      expect(session.snapshot()).toEqual(expectedSnapshot);
      expect(storage.saveCalls).toBe(2);
      expect(leaderboard.calls).toEqual([]);
    },
  );

  it('keeps rating and pending unchanged when saving completion fails, then commits once on retry', async () => {
    const storage = new MemoryStorage();
    const leaderboard = new MemoryLeaderboard();
    const session = await openSession(storage, leaderboard);
    await startOk(session, equalStart('m-1', 'A'));
    const pendingSnapshot = session.snapshot();
    const rawWithPending = storage.raw;
    const input = deepFreeze(matchInput('A'));
    const request = deepFreeze<PlaygamaCompleteMatchRequest>({
      matchId: 'm-1',
      perspective: 'A',
      input,
      proposal: proposalFor(input),
    });
    storage.failNextSave = true;

    const failed = await session.completeMatch(request);
    expect(failed.status).toBe('storage-failed');
    if (failed.status !== 'storage-failed') throw new Error('Expected storage failure');
    expect(failed.error.code).toBe('storage-save-failed');
    expect(failed.error.message).toContain('storage write failed');
    expect(failed.snapshot).toEqual(pendingSnapshot);
    expect(session.snapshot()).toEqual(pendingSnapshot);
    expect(storage.raw).toBe(rawWithPending);
    expect(storage.saveCalls).toBe(2);
    expect(leaderboard.calls).toEqual([]);

    const retried = await completeApplied(session, request);
    expect(retried.delta).toBe(16);
    expect(retried.newRating).toBe(1016);
    expect(session.snapshot().rating).toBe(1016);
    expect(session.snapshot().pendingRatedMatch).toBeNull();
    expect(storage.saveCalls).toBe(3);
    expect(storage.parsed()).toEqual(session.snapshot());
    expect(leaderboard.calls).toEqual([{ delta: 16, matchId: 'm-1' }]);
  });

  it('keeps the local rating after a leaderboard failure and never automatically retries publication', async () => {
    const storage = new MemoryStorage();
    const leaderboard = new MemoryLeaderboard();
    const session = await openSession(storage, leaderboard);
    await startOk(session, equalStart('m-1', 'A'));
    const input = deepFreeze(matchInput('A'));
    const request = deepFreeze<PlaygamaCompleteMatchRequest>({
      matchId: 'm-1',
      perspective: 'A',
      input,
      proposal: proposalFor(input),
    });
    leaderboard.failNextSubmit = true;

    const result = await session.completeMatch(request);
    expect(result.status).toBe('leaderboard-failed');
    if (result.status !== 'leaderboard-failed') throw new Error('Expected leaderboard failure');
    expect(result.error.code).toBe('leaderboard-failed');
    expect(result.error.message).toContain('leaderboard offline');
    expect(result.matchId).toBe('m-1');
    expect(result.perspective).toBe('A');
    expect(result.outcome).toBe('A');
    expect(result.rated).toBe(true);
    expect(result.delta).toBe(16);
    expect(result.newRating).toBe(1016);
    expect(result.matchesPlayed).toBe(1);
    const expectedSnapshot: PlaygamaRatingSnapshot = {
      version: 1,
      rating: 1016,
      matchesPlayed: 1,
      lastRatedMatchId: 'm-1',
      processedMatchIds: ['m-1'],
      pendingRatedMatch: null,
    };
    expect(result.snapshot).toEqual(expectedSnapshot);
    expect(session.snapshot()).toEqual(expectedSnapshot);
    expect(storage.parsed()).toEqual(expectedSnapshot);
    expect(storage.saveCalls).toBe(2);
    expect(leaderboard.calls).toEqual([{ delta: 16, matchId: 'm-1' }]);

    const repeated = await session.completeMatch(request);
    expect(repeated.status).toBe('duplicate');
    expect(session.snapshot()).toEqual(expectedSnapshot);
    expect(storage.saveCalls).toBe(2);
    expect(leaderboard.calls).toHaveLength(1);

    const restartedLeaderboard = new MemoryLeaderboard();
    const restarted = await openSession(storage, restartedLeaderboard);
    expect(restarted.snapshot()).toEqual(expectedSnapshot);
    const afterRestart = await restarted.completeMatch(request);
    expect(afterRestart.status).toBe('duplicate');
    expect(restarted.snapshot()).toEqual(expectedSnapshot);
    expect(storage.saveCalls).toBe(2);
    expect(restartedLeaderboard.calls).toEqual([]);
    const settled = await restarted.settlePendingOnLoad();
    expect(settled.status).toBe('nothing-pending');
    expect(restartedLeaderboard.calls).toEqual([]);
  });

  it('still commits the personal rating when the leaderboard is unavailable', async () => {
    const storage = new MemoryStorage();
    const leaderboard = new MemoryLeaderboard();
    leaderboard.available = false;
    const session = await openSession(storage, leaderboard);
    await startOk(session, equalStart('m-1', 'A'));
    const input = deepFreeze(matchInput('A'));

    const result = await completeApplied(session, {
      matchId: 'm-1',
      perspective: 'A',
      input,
      proposal: proposalFor(input),
    });
    expect(result.leaderboard).toBe('unavailable');
    expect(result.newRating).toBe(1016);
    expect(session.snapshot().rating).toBe(1016);
    expect(storage.parsed()).toEqual(session.snapshot());
    expect(leaderboard.calls).toEqual([]);
  });

  it('still commits the personal rating when no leaderboard port is configured', async () => {
    const storage = new MemoryStorage();
    const session = await openSession(storage);
    await startOk(session, equalStart('m-1', 'A'));
    const input = deepFreeze(matchInput('A'));

    const result = await completeApplied(session, {
      matchId: 'm-1',
      perspective: 'A',
      input,
      proposal: proposalFor(input),
    });
    expect(result.leaderboard).toBe('skipped');
    expect(result.newRating).toBe(1016);
    expect(session.snapshot().rating).toBe(1016);
    expect(storage.parsed()).toEqual(session.snapshot());
  });

  it('reports leaderboard-failed with the local rating committed when availability checking throws', async () => {
    const storage = new MemoryStorage();
    const leaderboard = new MemoryLeaderboard();
    leaderboard.failNextAvailability = true;
    const session = await openSession(storage, leaderboard);
    await startOk(session, equalStart('m-1', 'A'));
    const input = deepFreeze(matchInput('A'));

    const result = await session.completeMatch({
      matchId: 'm-1',
      perspective: 'A',
      input,
      proposal: proposalFor(input),
    });
    expect(result.status).toBe('leaderboard-failed');
    if (result.status !== 'leaderboard-failed') throw new Error('Expected availability failure');
    expect(result.error.code).toBe('leaderboard-failed');
    expect(result.error.message).toContain('leaderboard availability unavailable');
    expect(result.newRating).toBe(1016);
    expect(session.snapshot().rating).toBe(1016);
    expect(leaderboard.calls).toEqual([]);
  });

  it('increments the counter but skips the leaderboard for a decisive zero-delta match at the floor', async () => {
    const storage = new MemoryStorage();
    const leaderboard = new MemoryLeaderboard();
    storage.raw = JSON.stringify({
      version: 1,
      rating: RATING_FLOOR,
      matchesPlayed: 20,
      lastRatedMatchId: null,
      processedMatchIds: [],
      pendingRatedMatch: null,
    });
    const session = await openSession(storage, leaderboard);
    await startOk(session, {
      matchId: 'm-floor',
      perspective: 'A',
      a: player(RATING_FLOOR, 20),
      b: player(1000, 20),
    });
    const input = deepFreeze<RatingMatchInput>({
      a: player(RATING_FLOOR, 20),
      b: player(1000, 20),
      outcome: 'B',
    });

    const result = await completeApplied(session, {
      matchId: 'm-floor',
      perspective: 'A',
      input,
      proposal: proposalFor(input),
    });
    expect(result.rated).toBe(true);
    expect(result.delta).toBe(0);
    expect(result.newRating).toBe(RATING_FLOOR);
    expect(result.matchesPlayed).toBe(21);
    expect(result.leaderboard).toBe('skipped');
    expect(session.snapshot().matchesPlayed).toBe(21);
    expect(leaderboard.calls).toEqual([]);
  });
});

describe('pending matches, forfeits and crash recovery', () => {
  it('settles a persisted pending match as a loss exactly once on the next launch', async () => {
    const storage = new MemoryStorage();
    const firstLeaderboard = new MemoryLeaderboard();
    const first = await openSession(storage, firstLeaderboard);
    await startOk(first, equalStart('m-crash', 'A'));
    expect(firstLeaderboard.calls).toEqual([]);

    const secondLeaderboard = new MemoryLeaderboard();
    const second = await openSession(storage, secondLeaderboard);
    expect(second.snapshot().rating).toBe(1000);
    expect(second.snapshot().pendingRatedMatch?.matchId).toBe('m-crash');

    const result = await second.settlePendingOnLoad();
    expect(result.status).toBe('applied');
    if (result.status !== 'applied') throw new Error('Expected pending match to settle');
    const expectedSnapshot: PlaygamaRatingSnapshot = {
      version: 1,
      rating: 984,
      matchesPlayed: 1,
      lastRatedMatchId: 'm-crash',
      processedMatchIds: ['m-crash'],
      pendingRatedMatch: null,
    };
    expect(result.matchId).toBe('m-crash');
    expect(result.perspective).toBe('A');
    expect(result.outcome).toBe('B');
    expect(result.rated).toBe(true);
    expect(result.delta).toBe(-16);
    expect(result.newRating).toBe(984);
    expect(result.matchesPlayed).toBe(1);
    expect(result.leaderboard).toBe('submitted');
    expect(result.snapshot).toEqual(expectedSnapshot);
    expect(second.snapshot()).toEqual(expectedSnapshot);
    expect(storage.parsed()).toEqual(expectedSnapshot);
    expect(storage.saveCalls).toBe(2);
    expect(secondLeaderboard.calls).toEqual([{ delta: -16, matchId: 'm-crash' }]);

    const again = await second.settlePendingOnLoad();
    expect(again.status).toBe('nothing-pending');
    if (again.status !== 'nothing-pending') throw new Error('Expected no pending match after settlement');
    expect(again.snapshot).toEqual(expectedSnapshot);
    expect(second.snapshot()).toEqual(expectedSnapshot);
    expect(storage.saveCalls).toBe(2);
    expect(secondLeaderboard.calls).toHaveLength(1);

    const thirdLeaderboard = new MemoryLeaderboard();
    const third = await openSession(storage, thirdLeaderboard);
    expect(third.snapshot()).toEqual(expectedSnapshot);
    const afterRestart = await third.settlePendingOnLoad();
    expect(afterRestart.status).toBe('nothing-pending');
    expect(storage.saveCalls).toBe(2);
    expect(thirdLeaderboard.calls).toEqual([]);
  });

  it('keeps pending when crash settlement cannot be saved and applies the loss once on retry', async () => {
    const storage = new MemoryStorage();
    const first = await openSession(storage);
    await startOk(first, equalStart('m-crash', 'A'));
    const pendingSnapshot = first.snapshot();
    const leaderboard = new MemoryLeaderboard();
    const second = await openSession(storage, leaderboard);
    storage.failNextSave = true;

    const failed = await second.settlePendingOnLoad();
    expect(failed.status).toBe('storage-failed');
    if (failed.status !== 'storage-failed') throw new Error('Expected settlement storage failure');
    expect(failed.error.code).toBe('storage-save-failed');
    expect(failed.snapshot).toEqual(pendingSnapshot);
    expect(second.snapshot()).toEqual(pendingSnapshot);
    expect(storage.parsed()).toEqual(pendingSnapshot);
    expect(storage.saveCalls).toBe(2);
    expect(leaderboard.calls).toEqual([]);

    const retried = await second.settlePendingOnLoad();
    expect(retried.status).toBe('applied');
    if (retried.status !== 'applied') throw new Error('Expected settlement retry to apply');
    expect(retried.delta).toBe(-16);
    expect(retried.newRating).toBe(984);
    expect(retried.snapshot.pendingRatedMatch).toBeNull();
    expect(second.snapshot().rating).toBe(984);
    expect(storage.saveCalls).toBe(3);
    expect(leaderboard.calls).toEqual([{ delta: -16, matchId: 'm-crash' }]);

    const again = await second.settlePendingOnLoad();
    expect(again.status).toBe('nothing-pending');
    expect(storage.saveCalls).toBe(3);
    expect(leaderboard.calls).toHaveLength(1);
  });

  it('clears pending after a forfeit even when leaderboard publication fails, without a second penalty', async () => {
    const storage = new MemoryStorage();
    const first = await openSession(storage);
    await startOk(first, equalStart('m-crash', 'A'));
    const leaderboard = new MemoryLeaderboard();
    leaderboard.failNextSubmit = true;
    const second = await openSession(storage, leaderboard);

    const result = await second.settlePendingOnLoad();
    expect(result.status).toBe('leaderboard-failed');
    if (result.status !== 'leaderboard-failed') throw new Error('Expected forfeit publication failure');
    expect(result.error.code).toBe('leaderboard-failed');
    expect(result.delta).toBe(-16);
    expect(result.newRating).toBe(984);
    expect(result.snapshot.rating).toBe(984);
    expect(result.snapshot.pendingRatedMatch).toBeNull();
    expect(storage.parsed()).toEqual(result.snapshot);
    expect(second.snapshot()).toEqual(result.snapshot);
    expect(leaderboard.calls).toEqual([{ delta: -16, matchId: 'm-crash' }]);

    const again = await second.settlePendingOnLoad();
    expect(again.status).toBe('nothing-pending');
    expect(second.snapshot()).toEqual(result.snapshot);
    expect(storage.saveCalls).toBe(2);
    expect(leaderboard.calls).toHaveLength(1);
  });

  it('forfeits a voluntary exit as a local loss and ignores a later winning result for that match', async () => {
    const storage = new MemoryStorage();
    const leaderboard = new MemoryLeaderboard();
    const session = await openSession(storage, leaderboard);
    await startOk(session, equalStart('m-quit', 'B'));
    const pendingSnapshot = session.snapshot();

    const wrongPerspectiveRequest: PlaygamaForfeitMatchRequest = { matchId: 'm-quit', perspective: 'A' };
    const wrongPerspective = await session.forfeitMatch(deepFreeze(wrongPerspectiveRequest));
    expect(wrongPerspective.status).toBe('rejected');
    if (wrongPerspective.status !== 'rejected') throw new Error('Expected perspective rejection');
    expect(wrongPerspective.reason).toBe('perspective-mismatch');
    expect(wrongPerspective.snapshot).toEqual(pendingSnapshot);

    const wrongMatch = await session.forfeitMatch({ matchId: 'm-other', perspective: 'B' });
    expect(wrongMatch.status).toBe('rejected');
    if (wrongMatch.status !== 'rejected') throw new Error('Expected non-pending forfeit rejection');
    expect(wrongMatch.reason).toBe('match-not-pending');
    expect(session.snapshot()).toEqual(pendingSnapshot);
    expect(storage.saveCalls).toBe(1);
    expect(leaderboard.calls).toEqual([]);

    const forfeited = await session.forfeitMatch(
      deepFreeze<PlaygamaForfeitMatchRequest>({ matchId: 'm-quit', perspective: 'B' }),
    );
    expect(forfeited.status).toBe('applied');
    if (forfeited.status !== 'applied') throw new Error('Expected voluntary forfeit to apply');
    const expectedSnapshot: PlaygamaRatingSnapshot = {
      version: 1,
      rating: 984,
      matchesPlayed: 1,
      lastRatedMatchId: 'm-quit',
      processedMatchIds: ['m-quit'],
      pendingRatedMatch: null,
    };
    expect(forfeited.perspective).toBe('B');
    expect(forfeited.outcome).toBe('A');
    expect(forfeited.rated).toBe(true);
    expect(forfeited.delta).toBe(-16);
    expect(forfeited.newRating).toBe(984);
    expect(forfeited.matchesPlayed).toBe(1);
    expect(forfeited.leaderboard).toBe('submitted');
    expect(forfeited.snapshot).toEqual(expectedSnapshot);
    expect(session.snapshot()).toEqual(expectedSnapshot);
    expect(storage.parsed()).toEqual(expectedSnapshot);
    expect(storage.saveCalls).toBe(2);
    expect(leaderboard.calls).toEqual([{ delta: -16, matchId: 'm-quit' }]);

    const repeated = await session.forfeitMatch({ matchId: 'm-quit', perspective: 'B' });
    expect(repeated.status).toBe('duplicate');
    expect(session.snapshot()).toEqual(expectedSnapshot);
    expect(storage.saveCalls).toBe(2);
    expect(leaderboard.calls).toHaveLength(1);

    const lateWinInput = deepFreeze<RatingMatchInput>({
      a: player(1000, 0),
      b: player(1000, 0),
      outcome: 'B',
    });
    const lateWin = await session.completeMatch({
      matchId: 'm-quit',
      perspective: 'B',
      input: lateWinInput,
      proposal: proposalFor(lateWinInput),
    });
    expect(lateWin.status).toBe('duplicate');
    expect(session.snapshot()).toEqual(expectedSnapshot);
    expect(storage.saveCalls).toBe(2);
    expect(leaderboard.calls).toHaveLength(1);

    const settlement = await session.settlePendingOnLoad();
    expect(settlement.status).toBe('nothing-pending');
    expect(session.snapshot()).toEqual(expectedSnapshot);
    expect(storage.saveCalls).toBe(2);
    expect(leaderboard.calls).toHaveLength(1);
  });
});

describe('concurrent calls on one session', () => {
  it('serializes duplicate completions so only one saves and publishes', async () => {
    const storage = new MemoryStorage();
    const leaderboard = new MemoryLeaderboard();
    const session = await openSession(storage, leaderboard);
    await startOk(session, equalStart('m-race', 'A'));
    const input = deepFreeze(matchInput('A'));
    const request = deepFreeze<PlaygamaCompleteMatchRequest>({
      matchId: 'm-race',
      perspective: 'A',
      input,
      proposal: proposalFor(input),
    });

    const [first, second] = await Promise.all([
      session.completeMatch(request),
      session.completeMatch(request),
    ]);
    expect(first.status).toBe('applied');
    expect(second.status).toBe('duplicate');
    expect(session.snapshot().rating).toBe(1016);
    expect(session.snapshot().matchesPlayed).toBe(1);
    expect(storage.saveCalls).toBe(2);
    expect(leaderboard.calls).toEqual([{ delta: 16, matchId: 'm-race' }]);
  });

  it('allows only one of two concurrent starts to persist a pending match', async () => {
    const storage = new MemoryStorage();
    const session = await openSession(storage);

    const [first, second] = await Promise.all([
      session.startMatch(equalStart('m-1', 'A')),
      session.startMatch(equalStart('m-2', 'A')),
    ]);
    expect(first.status).toBe('started');
    expect(second.status).toBe('rejected');
    if (second.status !== 'rejected') throw new Error('Expected second concurrent start rejection');
    expect(second.reason).toBe('pending-match-exists');
    expect(storage.saveCalls).toBe(1);
    expect(session.snapshot().pendingRatedMatch?.matchId).toBe('m-1');
  });

  it('serializes a completion racing a voluntary forfeit for the same match', async () => {
    const storage = new MemoryStorage();
    const leaderboard = new MemoryLeaderboard();
    const session = await openSession(storage, leaderboard);
    await startOk(session, equalStart('m-race', 'A'));
    const input = deepFreeze(matchInput('A'));
    const request = deepFreeze<PlaygamaCompleteMatchRequest>({
      matchId: 'm-race',
      perspective: 'A',
      input,
      proposal: proposalFor(input),
    });

    const [completed, forfeited] = await Promise.all([
      session.completeMatch(request),
      session.forfeitMatch({ matchId: 'm-race', perspective: 'A' }),
    ]);
    expect(completed.status).toBe('applied');
    expect(forfeited.status).toBe('duplicate');
    expect(session.snapshot().rating).toBe(1016);
    expect(session.snapshot().matchesPlayed).toBe(1);
    expect(storage.saveCalls).toBe(2);
    expect(leaderboard.calls).toEqual([{ delta: 16, matchId: 'm-race' }]);
  });
});

describe('input immutability and JSON round-trip', () => {
  it('does not mutate frozen requests and exposes JSON-round-trippable frozen snapshots', async () => {
    const storage = new MemoryStorage();
    const leaderboard = new MemoryLeaderboard();
    const session = await openSession(storage, leaderboard);

    const startRequest = deepFreeze<PlaygamaStartMatchRequest>({
      matchId: 'm-immutable',
      perspective: 'A',
      a: player(1000, 0),
      b: player(1200, 4),
    });
    const startJson = JSON.stringify(startRequest);
    await startOk(session, startRequest);
    expect(JSON.stringify(startRequest)).toBe(startJson);
    const rawWithPending = storage.raw;

    const input = deepFreeze<RatingMatchInput>({
      a: player(1000, 0),
      b: player(1200, 4),
      outcome: 'A',
    });
    const proposal = deepFreeze(proposalFor(input));
    const inputJson = JSON.stringify(input);
    const proposalJson = JSON.stringify(proposal);
    expect(proposal).toEqual({
      a: { delta: 24, newRating: 1024 },
      b: { delta: -24, newRating: 1176 },
    });
    const request = deepFreeze<PlaygamaCompleteMatchRequest>({
      matchId: 'm-immutable',
      perspective: 'A',
      input,
      proposal,
    });
    const requestJson = JSON.stringify(request);

    const result = await completeApplied(session, request);
    expect(result.delta).toBe(24);
    expect(result.newRating).toBe(1024);
    expect(JSON.stringify(startRequest)).toBe(startJson);
    expect(JSON.stringify(input)).toBe(inputJson);
    expect(JSON.stringify(proposal)).toBe(proposalJson);
    expect(JSON.stringify(request)).toBe(requestJson);
    expect(rawWithPending).not.toBe(storage.raw);

    const snapshot = session.snapshot();
    expect(Object.isFrozen(snapshot)).toBe(true);
    expect(Object.isFrozen(snapshot.processedMatchIds)).toBe(true);
    expect(snapshot).toEqual({
      version: 1,
      rating: 1024,
      matchesPlayed: 1,
      lastRatedMatchId: 'm-immutable',
      processedMatchIds: ['m-immutable'],
      pendingRatedMatch: null,
    });
    const roundTripped: unknown = JSON.parse(JSON.stringify(snapshot));
    expect(roundTripped).toEqual(snapshot);
    expect(storage.parsed()).toEqual(snapshot);
    expect(JSON.parse(storage.raw ?? 'null')).toEqual(result.snapshot);
  });
});
