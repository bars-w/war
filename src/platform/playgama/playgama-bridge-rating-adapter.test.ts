import { describe, expect, it } from 'vitest';
import { RATING_START, calculateRatedMatch } from '../../features/rating/rating';
import type { PlayerSlot, RatingMatchInput, RatingProposal } from '../../features/rating/rating';
import {
  PLAYGAMA_DUEL_LEADERBOARD_ID,
  PLAYGAMA_RATING_STORAGE_KEY,
} from '../../features/rating/playgama-rating-session';
import type {
  PlaygamaRatingSession,
  PlaygamaRatingSnapshot,
  PlaygamaStartMatchRequest,
} from '../../features/rating/playgama-rating-session';
import {
  PlaygamaBridgeRatingAdapter,
  openPlaygamaBridgeRatingSession,
  readRatingLeaderboard,
} from './playgama-bridge-rating-adapter';
import type {
  PlaygamaBridgeApi,
  PlaygamaBridgeLeaderboardType,
  PlaygamaBridgeLeaderboardsApi,
  PlaygamaBridgeStorageApi,
  PlaygamaLeaderboardSourceEntry,
} from './playgama-bridge-rating-adapter';

/** Mirrors Bridge 2.5.3 `storage.get(keys)` default JSON parsing. */
function parseLikeBridge(value: unknown): unknown {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return value;
  }
}

class FakeStorageApi implements PlaygamaBridgeStorageApi {
  readonly values = new Map<string, unknown>();
  readonly getCalls: string[][] = [];
  readonly setCalls: { readonly keys: readonly string[]; readonly values: readonly unknown[] }[] = [];
  getError: Error | null = null;
  setError: Error | null = null;
  parseJsonOnGet = true;

  get(keys: string[]): Promise<unknown> {
    this.getCalls.push([...keys]);
    if (this.getError !== null) return Promise.reject(this.getError);
    return Promise.resolve(
      keys.map((key) => {
        const value = this.values.get(key) ?? null;
        return this.parseJsonOnGet ? parseLikeBridge(value) : value;
      }),
    );
  }

  set(keys: string[], values: unknown[]): Promise<void> {
    this.setCalls.push({ keys: [...keys], values: [...values] });
    if (this.setError !== null) return Promise.reject(this.setError);
    keys.forEach((key, index) => {
      const value = values[index];
      if (value === null || value === undefined) {
        this.values.delete(key);
      } else {
        this.values.set(key, value);
      }
    });
    return Promise.resolve();
  }
}

class FakeLeaderboardsApi implements PlaygamaBridgeLeaderboardsApi {
  kind: PlaygamaBridgeLeaderboardType = 'in_game';
  entries: readonly PlaygamaLeaderboardSourceEntry[] = [];
  readonly setScoreCalls: { readonly leaderboardId: string; readonly score: number }[] = [];
  readonly getEntriesCalls: string[] = [];
  setScoreError: Error | null = null;
  getEntriesError: Error | null = null;

  get type(): PlaygamaBridgeLeaderboardType {
    return this.kind;
  }

  setScore(leaderboardId: string, score: number): Promise<void> {
    this.setScoreCalls.push({ leaderboardId, score });
    if (this.setScoreError !== null) return Promise.reject(this.setScoreError);
    return Promise.resolve();
  }

  getEntries(leaderboardId: string): Promise<readonly PlaygamaLeaderboardSourceEntry[]> {
    this.getEntriesCalls.push(leaderboardId);
    if (this.getEntriesError !== null) return Promise.reject(this.getEntriesError);
    return Promise.resolve(this.entries);
  }
}

class FakePlaygamaBridge implements PlaygamaBridgeApi {
  readonly storage = new FakeStorageApi();
  readonly leaderboards = new FakeLeaderboardsApi();
}

function savedSnapshot(fake: FakePlaygamaBridge): PlaygamaRatingSnapshot {
  const raw: unknown = fake.storage.values.get(PLAYGAMA_RATING_STORAGE_KEY);
  if (typeof raw !== 'string') {
    throw new Error(`Expected saved snapshot JSON text, got ${typeof raw}`);
  }
  const parsed: unknown = JSON.parse(raw);
  return parsed as PlaygamaRatingSnapshot;
}

function startRequest(matchId: string, perspective: PlayerSlot = 'A'): PlaygamaStartMatchRequest {
  return {
    matchId,
    perspective,
    a: { rating: RATING_START, matchesPlayed: 0 },
    b: { rating: RATING_START, matchesPlayed: 0 },
  };
}

function decisiveInput(outcome: PlayerSlot): RatingMatchInput {
  return {
    a: { rating: RATING_START, matchesPlayed: 0 },
    b: { rating: RATING_START, matchesPlayed: 0 },
    outcome,
  };
}

function proposalFor(input: RatingMatchInput): RatingProposal {
  const result = calculateRatedMatch(input);
  return {
    a: { delta: result.a.delta, newRating: result.a.rating },
    b: { delta: result.b.delta, newRating: result.b.rating },
  };
}

async function openOrThrow(fake: FakePlaygamaBridge): Promise<PlaygamaRatingSession> {
  const opened = await openPlaygamaBridgeRatingSession(fake);
  if (!opened.ok) {
    throw new Error(`Expected rating session to open, got ${opened.error.code}: ${opened.error.message}`);
  }
  return opened.session;
}

describe('PlaygamaBridgeRatingAdapter storage', () => {
  it('load() requests the rating key once and returns null for a missing key', async () => {
    const fake = new FakePlaygamaBridge();
    const adapter = new PlaygamaBridgeRatingAdapter(fake);

    await expect(adapter.load()).resolves.toBeNull();

    expect(fake.storage.getCalls).toEqual([[PLAYGAMA_RATING_STORAGE_KEY]]);
    expect(fake.storage.setCalls).toEqual([]);
    expect(fake.leaderboards.setScoreCalls).toEqual([]);
    expect(fake.leaderboards.getEntriesCalls).toEqual([]);
  });

  it('load() treats null, undefined and empty responses as an absent key', async () => {
    const responses: readonly unknown[] = [[null], [], [undefined], null, undefined];
    for (const response of responses) {
      const storage: PlaygamaBridgeStorageApi = {
        get: () => Promise.resolve(response),
        set: () => Promise.resolve(),
      };
      const adapter = new PlaygamaBridgeRatingAdapter({
        storage,
        leaderboards: new FakeLeaderboardsApi(),
      });
      await expect(adapter.load()).resolves.toBeNull();
    }
  });

  it('load() returns stored JSON text unchanged when Bridge returns a raw string', async () => {
    const fake = new FakePlaygamaBridge();
    const savedText =
      '{"version":1,"rating":1016,"matchesPlayed":1,"lastRatedMatchId":"m-1",' +
      '"processedMatchIds":["m-1"],"pendingRatedMatch":null}';
    fake.storage.parseJsonOnGet = false;
    fake.storage.values.set(PLAYGAMA_RATING_STORAGE_KEY, savedText);
    const adapter = new PlaygamaBridgeRatingAdapter(fake);

    await expect(adapter.load()).resolves.toBe(savedText);
    expect(fake.storage.getCalls).toEqual([[PLAYGAMA_RATING_STORAGE_KEY]]);
    expect(fake.storage.setCalls).toEqual([]);
  });

  it('load() re-encodes a snapshot parsed by Bridge 2.5.3 default tryParseJson', async () => {
    const fake = new FakePlaygamaBridge();
    const savedText =
      '{"version":1,"rating":1048,"matchesPlayed":3,"lastRatedMatchId":"m-3",' +
      '"processedMatchIds":["m-3"],"pendingRatedMatch":null}';
    fake.storage.values.set(PLAYGAMA_RATING_STORAGE_KEY, savedText);
    const adapter = new PlaygamaBridgeRatingAdapter(fake);

    const loaded = await adapter.load();

    expect(typeof loaded).toBe('string');
    if (loaded === null) throw new Error('Expected snapshot text, got null');
    const decoded: unknown = JSON.parse(loaded);
    expect(decoded).toEqual(JSON.parse(savedText) as unknown);
    expect(fake.storage.getCalls).toEqual([[PLAYGAMA_RATING_STORAGE_KEY]]);
  });

  it('load() propagates a Bridge Storage rejection without substituting null', async () => {
    const fake = new FakePlaygamaBridge();
    const failure = new Error('cloud storage read failed');
    fake.storage.getError = failure;
    const adapter = new PlaygamaBridgeRatingAdapter(fake);

    await expect(adapter.load()).rejects.toBe(failure);

    expect(fake.storage.getCalls).toHaveLength(1);
    expect(fake.storage.setCalls).toEqual([]);
    expect(fake.leaderboards.setScoreCalls).toEqual([]);
  });

  it('save() writes the exact snapshot text under the rating key as single-entry arrays', async () => {
    const fake = new FakePlaygamaBridge();
    const adapter = new PlaygamaBridgeRatingAdapter(fake);
    const json = '{"version":1,"rating":1000,"matchesPlayed":0}';

    await adapter.save(json);

    expect(fake.storage.setCalls).toEqual([{ keys: [PLAYGAMA_RATING_STORAGE_KEY], values: [json] }]);
    expect(fake.storage.getCalls).toEqual([]);
    expect(fake.leaderboards.setScoreCalls).toEqual([]);
    expect(fake.leaderboards.getEntriesCalls).toEqual([]);
  });

  it('save() propagates a Bridge Storage rejection without retrying', async () => {
    const fake = new FakePlaygamaBridge();
    const failure = new Error('storage quota exceeded');
    fake.storage.setError = failure;
    const adapter = new PlaygamaBridgeRatingAdapter(fake);

    await expect(adapter.save('{"version":1}')).rejects.toBe(failure);

    expect(fake.storage.setCalls).toHaveLength(1);
    expect(fake.storage.values.has(PLAYGAMA_RATING_STORAGE_KEY)).toBe(false);
    expect(fake.leaderboards.setScoreCalls).toEqual([]);
  });
});

describe('PlaygamaBridgeRatingAdapter leaderboard publication', () => {
  it('isAvailable() reflects the actual Bridge leaderboards type', () => {
    const fake = new FakePlaygamaBridge();
    const adapter = new PlaygamaBridgeRatingAdapter(fake);

    fake.leaderboards.kind = 'in_game';
    expect(adapter.isAvailable()).toBe(true);

    const unavailable: readonly PlaygamaBridgeLeaderboardType[] = ['not_available', 'native', 'native_popup'];
    for (const kind of unavailable) {
      fake.leaderboards.kind = kind;
      expect(adapter.isAvailable()).toBe(false);
    }
    expect(fake.storage.getCalls).toEqual([]);
    expect(fake.storage.setCalls).toEqual([]);
    expect(fake.leaderboards.setScoreCalls).toEqual([]);
    expect(fake.leaderboards.getEntriesCalls).toEqual([]);
  });

  it('submitDelta() sends the exact positive and negative deltas to the duel Sum leaderboard', async () => {
    const fake = new FakePlaygamaBridge();
    const adapter = new PlaygamaBridgeRatingAdapter(fake);

    await adapter.submitDelta(16, 'match-win');
    await adapter.submitDelta(-16, 'match-loss');

    expect(fake.leaderboards.setScoreCalls).toEqual([
      { leaderboardId: PLAYGAMA_DUEL_LEADERBOARD_ID, score: 16 },
      { leaderboardId: PLAYGAMA_DUEL_LEADERBOARD_ID, score: -16 },
    ]);
    expect(fake.storage.getCalls).toEqual([]);
    expect(fake.storage.setCalls).toEqual([]);
    expect(fake.leaderboards.getEntriesCalls).toEqual([]);
  });

  it('submitDelta() propagates a rejected setScore unchanged and calls it only once', async () => {
    const fake = new FakePlaygamaBridge();
    const failure = new Error('leaderboard service rejected the delta');
    fake.leaderboards.setScoreError = failure;
    const adapter = new PlaygamaBridgeRatingAdapter(fake);

    await expect(adapter.submitDelta(16, 'match-1')).rejects.toBe(failure);

    expect(fake.leaderboards.setScoreCalls).toEqual([
      { leaderboardId: PLAYGAMA_DUEL_LEADERBOARD_ID, score: 16 },
    ]);
    expect(fake.storage.getCalls).toEqual([]);
    expect(fake.storage.setCalls).toEqual([]);
  });

  it.each(['not_available', 'native', 'native_popup'] as const)(
    'submitDelta() rejects without calling setScore when the type is %s',
    async (kind) => {
      const fake = new FakePlaygamaBridge();
      fake.leaderboards.kind = kind;
      const adapter = new PlaygamaBridgeRatingAdapter(fake);

      await expect(adapter.submitDelta(16, 'match-1')).rejects.toThrow(/not available/i);

      expect(fake.leaderboards.setScoreCalls).toEqual([]);
      expect(fake.storage.getCalls).toEqual([]);
      expect(fake.storage.setCalls).toEqual([]);
    },
  );
});

describe('readRatingLeaderboard', () => {
  it('normalizes in_game entries into id, name, score, public rating and rank', async () => {
    const fake = new FakePlaygamaBridge();
    fake.leaderboards.entries = [
      {
        id: 'player-1',
        name: 'Pilot One',
        score: 48,
        rank: 1,
        photo: 'https://example.invalid/avatar.png',
      },
      { id: 'player-2', name: 'Pilot Two', score: -16, rank: 2, photo: null },
      { id: 'player-3', name: 'Pilot Three', score: 0, rank: 3 },
    ];

    const result = await readRatingLeaderboard(fake);

    expect(result).toEqual({
      visible: true,
      entries: [
        { id: 'player-1', name: 'Pilot One', score: 48, publicRating: 1048, rank: 1 },
        { id: 'player-2', name: 'Pilot Two', score: -16, publicRating: 984, rank: 2 },
        { id: 'player-3', name: 'Pilot Three', score: 0, publicRating: 1000, rank: 3 },
      ],
    });
    expect(fake.leaderboards.getEntriesCalls).toEqual([PLAYGAMA_DUEL_LEADERBOARD_ID]);
    expect(fake.leaderboards.setScoreCalls).toEqual([]);
    expect(fake.storage.getCalls).toEqual([]);
    expect(fake.storage.setCalls).toEqual([]);
  });

  it('exposes the same normalized table through the adapter method', async () => {
    const fake = new FakePlaygamaBridge();
    fake.leaderboards.entries = [{ id: 'p-1', name: 'Ace', score: 32, rank: 4 }];
    const adapter = new PlaygamaBridgeRatingAdapter(fake);

    await expect(adapter.readRatingLeaderboard()).resolves.toEqual({
      visible: true,
      entries: [{ id: 'p-1', name: 'Ace', score: 32, publicRating: 1032, rank: 4 }],
    });
    expect(fake.leaderboards.getEntriesCalls).toEqual([PLAYGAMA_DUEL_LEADERBOARD_ID]);
  });

  it('keeps the public table separate from the saved personal rating', async () => {
    const fake = new FakePlaygamaBridge();
    const personalText =
      '{"version":1,"rating":1120,"matchesPlayed":8,"lastRatedMatchId":"m-8",' +
      '"processedMatchIds":["m-8"],"pendingRatedMatch":null}';
    fake.storage.values.set(PLAYGAMA_RATING_STORAGE_KEY, personalText);
    fake.leaderboards.entries = [{ id: 'rival', name: 'Rival', score: 48, rank: 1 }];
    const adapter = new PlaygamaBridgeRatingAdapter(fake);

    const result = await adapter.readRatingLeaderboard();

    expect(result).toEqual({
      visible: true,
      entries: [{ id: 'rival', name: 'Rival', score: 48, publicRating: 1048, rank: 1 }],
    });
    expect(fake.storage.getCalls).toEqual([]);
    expect(fake.storage.setCalls).toEqual([]);
    expect(fake.storage.values.get(PLAYGAMA_RATING_STORAGE_KEY)).toBe(personalText);
    expect(fake.leaderboards.setScoreCalls).toEqual([]);
  });

  it.each(['not_available', 'native', 'native_popup'] as const)(
    'hides the table without calling getEntries when the leaderboards type is %s',
    async (kind) => {
      const fake = new FakePlaygamaBridge();
      fake.leaderboards.kind = kind;
      fake.leaderboards.entries = [{ id: 'p-1', name: 'Ace', score: 32, rank: 1 }];
      const adapter = new PlaygamaBridgeRatingAdapter(fake);

      await expect(adapter.readRatingLeaderboard()).resolves.toEqual({
        visible: false,
        reason: 'not_available',
      });

      expect(fake.leaderboards.getEntriesCalls).toEqual([]);
      expect(fake.leaderboards.setScoreCalls).toEqual([]);
      expect(fake.storage.getCalls).toEqual([]);
      expect(fake.storage.setCalls).toEqual([]);
    },
  );

  it('hides the table when getEntries rejects, without rethrowing or retrying', async () => {
    const fake = new FakePlaygamaBridge();
    fake.leaderboards.getEntriesError = new Error('SaaS leaderboard read failed');
    const adapter = new PlaygamaBridgeRatingAdapter(fake);

    await expect(adapter.readRatingLeaderboard()).resolves.toEqual({
      visible: false,
      reason: 'request_failed',
    });

    expect(fake.leaderboards.getEntriesCalls).toEqual([PLAYGAMA_DUEL_LEADERBOARD_ID]);
    expect(fake.leaderboards.setScoreCalls).toEqual([]);
    expect(fake.storage.getCalls).toEqual([]);
    expect(fake.storage.setCalls).toEqual([]);
  });

  it('hides the table when an entry has no valid public rating', async () => {
    const fake = new FakePlaygamaBridge();
    fake.leaderboards.entries = [{ id: 'broken', name: 'Broken', score: Number.NaN, rank: 1 }];
    const adapter = new PlaygamaBridgeRatingAdapter(fake);

    await expect(adapter.readRatingLeaderboard()).resolves.toEqual({
      visible: false,
      reason: 'request_failed',
    });

    expect(fake.leaderboards.getEntriesCalls).toEqual([PLAYGAMA_DUEL_LEADERBOARD_ID]);
    expect(fake.leaderboards.setScoreCalls).toEqual([]);
  });
});

describe('PlaygamaBridgeRatingAdapter with the real rating session', () => {
  it('persists a win through fake Bridge Storage and submits the verified +16 delta', async () => {
    const fake = new FakePlaygamaBridge();
    const session = await openOrThrow(fake);

    expect(fake.storage.getCalls).toEqual([[PLAYGAMA_RATING_STORAGE_KEY]]);
    expect(fake.storage.setCalls).toEqual([]);
    expect(session.snapshot().rating).toBe(RATING_START);
    expect(session.snapshot().matchesPlayed).toBe(0);
    expect(session.snapshot().pendingRatedMatch).toBeNull();

    const started = await session.startMatch(startRequest('match-win'));
    expect(started.status).toBe('started');
    expect(fake.storage.setCalls).toHaveLength(1);
    expect(fake.storage.setCalls[0]?.keys).toEqual([PLAYGAMA_RATING_STORAGE_KEY]);
    expect(typeof fake.storage.setCalls[0]?.values[0]).toBe('string');
    expect(savedSnapshot(fake).pendingRatedMatch?.matchId).toBe('match-win');
    expect(fake.storage.setCalls[0]?.values[0]).toBe(JSON.stringify(started.snapshot));
    expect(fake.leaderboards.setScoreCalls).toEqual([]);
    expect(fake.leaderboards.getEntriesCalls).toEqual([]);

    const input = decisiveInput('A');
    const completed = await session.completeMatch({
      matchId: 'match-win',
      perspective: 'A',
      input,
      proposal: proposalFor(input),
    });
    expect(completed.status).toBe('applied');
    if (completed.status !== 'applied') throw new Error(`Unexpected completion status: ${completed.status}`);
    expect(completed.leaderboard).toBe('submitted');
    expect(completed.delta).toBe(16);
    expect(completed.newRating).toBe(1016);
    expect(completed.matchesPlayed).toBe(1);

    const saved = savedSnapshot(fake);
    expect(saved).toEqual(completed.snapshot);
    expect(saved.rating).toBe(1016);
    expect(saved.matchesPlayed).toBe(1);
    expect(saved.lastRatedMatchId).toBe('match-win');
    expect(saved.processedMatchIds).toEqual(['match-win']);
    expect(saved.pendingRatedMatch).toBeNull();
    expect(fake.storage.setCalls).toHaveLength(2);
    expect(fake.storage.setCalls[1]?.keys).toEqual([PLAYGAMA_RATING_STORAGE_KEY]);
    expect(fake.storage.setCalls[1]?.values[0]).toBe(JSON.stringify(completed.snapshot));
    expect(fake.leaderboards.setScoreCalls).toEqual([
      { leaderboardId: PLAYGAMA_DUEL_LEADERBOARD_ID, score: 16 },
    ]);
    expect(fake.leaderboards.getEntriesCalls).toEqual([]);

    // Reopen from same fake Bridge Storage; the fake parses stored JSON like SDK 2.5.3.
    const reopened = await openOrThrow(fake);
    expect(reopened.snapshot()).toEqual(completed.snapshot);
    expect(fake.storage.getCalls).toHaveLength(2);
    expect(fake.storage.getCalls[1]).toEqual([PLAYGAMA_RATING_STORAGE_KEY]);

    // Late duplicate is a pure-session no-op: no save and no second setScore.
    const replay = await reopened.completeMatch({
      matchId: 'match-win',
      perspective: 'A',
      input,
      proposal: proposalFor(input),
    });
    expect(replay.status).toBe('duplicate');
    expect(fake.storage.setCalls).toHaveLength(2);
    expect(fake.leaderboards.setScoreCalls).toHaveLength(1);
  });

  it('submits the local perspective negative delta when the local player loses', async () => {
    const fake = new FakePlaygamaBridge();
    const session = await openOrThrow(fake);

    const started = await session.startMatch(startRequest('match-loss', 'B'));
    expect(started.status).toBe('started');

    const input = decisiveInput('A');
    const completed = await session.completeMatch({
      matchId: 'match-loss',
      perspective: 'B',
      input,
      proposal: proposalFor(input),
    });
    expect(completed.status).toBe('applied');
    if (completed.status !== 'applied') throw new Error(`Unexpected completion status: ${completed.status}`);
    expect(completed.delta).toBe(-16);
    expect(completed.newRating).toBe(984);
    expect(completed.leaderboard).toBe('submitted');

    expect(savedSnapshot(fake).rating).toBe(984);
    expect(savedSnapshot(fake).pendingRatedMatch).toBeNull();
    expect(fake.storage.setCalls).toHaveLength(2);
    expect(fake.leaderboards.setScoreCalls).toEqual([
      { leaderboardId: PLAYGAMA_DUEL_LEADERBOARD_ID, score: -16 },
    ]);
  });

  it('returns storage-load-failed without saving, defaulting or publishing when storage read rejects', async () => {
    const fake = new FakePlaygamaBridge();
    fake.storage.getError = new Error('cloud storage unavailable');

    const opened = await openPlaygamaBridgeRatingSession(fake);

    expect(opened.ok).toBe(false);
    if (opened.ok) throw new Error('Expected session open to fail');
    expect(opened.error.code).toBe('storage-load-failed');
    expect(opened.error.message).toContain('cloud storage unavailable');
    expect(fake.storage.getCalls).toEqual([[PLAYGAMA_RATING_STORAGE_KEY]]);
    expect(fake.storage.setCalls).toEqual([]);
    expect(fake.storage.values.size).toBe(0);
    expect(fake.leaderboards.setScoreCalls).toEqual([]);
    expect(fake.leaderboards.getEntriesCalls).toEqual([]);
  });

  it('returns invalid-saved-state for corrupt saved text without overwriting it or calling the leaderboard', async () => {
    const fake = new FakePlaygamaBridge();
    fake.storage.parseJsonOnGet = false;
    fake.storage.values.set(PLAYGAMA_RATING_STORAGE_KEY, '{not-json');

    const opened = await openPlaygamaBridgeRatingSession(fake);

    expect(opened.ok).toBe(false);
    if (opened.ok) throw new Error('Expected session open to fail');
    expect(opened.error.code).toBe('invalid-saved-state');
    expect(fake.storage.getCalls).toHaveLength(1);
    expect(fake.storage.setCalls).toEqual([]);
    expect(fake.storage.values.get(PLAYGAMA_RATING_STORAGE_KEY)).toBe('{not-json');
    expect(fake.leaderboards.setScoreCalls).toEqual([]);
    expect(fake.leaderboards.getEntriesCalls).toEqual([]);
  });

  it('leaves memory and leaderboard untouched when the Bridge Storage write rejects on match start', async () => {
    const fake = new FakePlaygamaBridge();
    const session = await openOrThrow(fake);
    fake.storage.setError = new Error('storage write rejected');

    const started = await session.startMatch(startRequest('match-write-fails'));

    expect(started.status).toBe('storage-failed');
    if (started.status !== 'storage-failed') throw new Error(`Unexpected start status: ${started.status}`);
    expect(started.error.code).toBe('storage-save-failed');
    expect(started.error.message).toContain('storage write rejected');
    expect(started.snapshot.pendingRatedMatch).toBeNull();
    expect(started.snapshot.rating).toBe(RATING_START);
    expect(session.snapshot().pendingRatedMatch).toBeNull();
    expect(fake.storage.setCalls).toHaveLength(1);
    expect(fake.storage.values.size).toBe(0);
    expect(fake.leaderboards.setScoreCalls).toEqual([]);
    expect(fake.leaderboards.getEntriesCalls).toEqual([]);
  });

  it('keeps and saves the personal rating without any setScore call when the leaderboard is not_available', async () => {
    const fake = new FakePlaygamaBridge();
    fake.leaderboards.kind = 'not_available';
    const session = await openOrThrow(fake);

    const started = await session.startMatch(startRequest('match-no-table'));
    expect(started.status).toBe('started');

    const input = decisiveInput('A');
    const completed = await session.completeMatch({
      matchId: 'match-no-table',
      perspective: 'A',
      input,
      proposal: proposalFor(input),
    });
    expect(completed.status).toBe('applied');
    if (completed.status !== 'applied') throw new Error(`Unexpected completion status: ${completed.status}`);
    expect(completed.leaderboard).toBe('unavailable');
    expect(completed.delta).toBe(16);
    expect(completed.newRating).toBe(1016);

    const saved = savedSnapshot(fake);
    expect(saved.rating).toBe(1016);
    expect(saved.matchesPlayed).toBe(1);
    expect(saved.pendingRatedMatch).toBeNull();
    expect(fake.storage.setCalls).toHaveLength(2);
    expect(fake.storage.setCalls[1]?.values[0]).toBe(JSON.stringify(completed.snapshot));
    expect(fake.leaderboards.setScoreCalls).toEqual([]);
    expect(fake.leaderboards.getEntriesCalls).toEqual([]);

    // Next launch restores the personal rating from Bridge Storage; the table stays hidden.
    const reopened = await openOrThrow(fake);
    expect(reopened.snapshot().rating).toBe(1016);
    const adapter = new PlaygamaBridgeRatingAdapter(fake);
    await expect(adapter.readRatingLeaderboard()).resolves.toEqual({
      visible: false,
      reason: 'not_available',
    });
    expect(fake.leaderboards.getEntriesCalls).toEqual([]);
  });

  it('commits the local rating and reports leaderboard-failed once when setScore rejects', async () => {
    const fake = new FakePlaygamaBridge();
    fake.leaderboards.setScoreError = new Error('Sum table rejected the delta');
    const session = await openOrThrow(fake);

    const started = await session.startMatch(startRequest('match-failed-publish'));
    expect(started.status).toBe('started');

    const input = decisiveInput('A');
    const request = {
      matchId: 'match-failed-publish',
      perspective: 'A' as const,
      input,
      proposal: proposalFor(input),
    };
    const completed = await session.completeMatch(request);
    expect(completed.status).toBe('leaderboard-failed');
    if (completed.status !== 'leaderboard-failed') {
      throw new Error(`Unexpected completion status: ${completed.status}`);
    }
    expect(completed.error.code).toBe('leaderboard-failed');
    expect(completed.error.message).toContain('Sum table rejected the delta');
    expect(completed.delta).toBe(16);
    expect(completed.newRating).toBe(1016);
    expect(savedSnapshot(fake).rating).toBe(1016);
    expect(savedSnapshot(fake).pendingRatedMatch).toBeNull();
    expect(fake.storage.setCalls).toHaveLength(2);
    expect(fake.leaderboards.setScoreCalls).toEqual([
      { leaderboardId: PLAYGAMA_DUEL_LEADERBOARD_ID, score: 16 },
    ]);
    expect(fake.leaderboards.getEntriesCalls).toEqual([]);

    // Replaying the same completion is a duplicate no-op: no retry, no second publication.
    const replay = await session.completeMatch(request);
    expect(replay.status).toBe('duplicate');
    expect(fake.storage.setCalls).toHaveLength(2);
    expect(fake.leaderboards.setScoreCalls).toHaveLength(1);
  });
});
