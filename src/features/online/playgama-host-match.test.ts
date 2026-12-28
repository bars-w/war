import { describe, expect, it } from 'vitest';
import type {
  KernelSnapshot,
  MatchKernel,
  MatchKernelConfig,
  MatchReplay,
  SeatInput,
  SeatInputs,
} from '../battle/kernel/match-kernel';
import { calculateRatedMatch, verifyRatedMatchProposal } from '../rating/rating';
import type { RatingMatchInput, RatingProposal } from '../rating/rating';
import {
  PLAYGAMA_INPUT_BURST,
  PLAYGAMA_INPUT_RATE_PER_SECOND,
  PLAYGAMA_SNAPSHOT_EVERY_TICKS,
} from './playgama-room-protocol';
import { PlaygamaHostMatch } from './playgama-host-match';
import type { PlaygamaHostMatchOptions, PlaygamaSeatAssignment } from './playgama-host-match';

const A = { rating: 1000, matchesPlayed: 0 } as const;
const B = { rating: 1000, matchesPlayed: 0 } as const;

const DUEL_SEATS: readonly PlaygamaSeatAssignment[] = [
  { playerId: 'host', seat: 0, name: 'Host' },
  { playerId: 'guest', seat: 1, name: 'Guest' },
];

const SIEGE_SEATS: readonly PlaygamaSeatAssignment[] = [
  { playerId: 'host', seat: 0, name: 'Host' },
  { playerId: 'guest', seat: 1, name: 'Guest' },
];

interface KernelScript {
  readonly finishAt: number;
  readonly score: readonly [number, number];
}

interface KernelLog {
  readonly configs: MatchKernelConfig[];
  readonly steps: SeatInputs[];
}

function makeSnapshot(
  config: MatchKernelConfig,
  script: KernelScript,
  tick: number,
  finished: boolean,
): KernelSnapshot {
  const score = finished ? [...script.score] : [0, 0];
  return {
    rulesetVersion: 1,
    tick,
    elapsedSeconds: tick / 180,
    matchId: config.matchId ?? 1,
    mode: (config.mode ?? 'duel') as KernelSnapshot['mode'],
    levelId: config.levelId ?? 'ridge',
    phase: finished ? 3 : 1,
    finished,
    time: Math.max(0, 60 - tick / 180),
    timeLimit: 60,
    scoreLimit: 5,
    score,
    fighters: [],
    projectiles: [],
    devices: [],
    control: null,
    objective: null,
    round: null,
    trial: null,
    surge: null,
  };
}

function scriptedKernelFactory(script: KernelScript, log?: KernelLog) {
  return (config: MatchKernelConfig): MatchKernel => {
    log?.configs.push(config);
    const humanSeats = (config.humans ?? [{ index: 0 }]).map((seat) => seat.index).sort((a, b) => a - b);
    let tick = 0;
    let finished = false;
    const steps: SeatInputs[] = [];
    const kernel: MatchKernel = {
      rulesetVersion: 1,
      stepSeconds: 1 / 180,
      get tick() {
        return tick;
      },
      get finished() {
        return finished;
      },
      humanSeats,
      config,
      step(inputs?: SeatInputs): void {
        if (finished) return;
        const copy: Record<number, SeatInput> = {};
        for (const [seat, input] of Object.entries(inputs ?? {})) {
          copy[Number(seat)] = { ...input };
        }
        steps.push(copy);
        log?.steps.push(copy);
        tick += 1;
        if (tick >= script.finishAt) finished = true;
      },
      snapshot(): KernelSnapshot {
        return makeSnapshot(config, script, tick, finished);
      },
      exportReplay(): MatchReplay {
        return {
          rulesetVersion: 1,
          stepSeconds: 1 / 180,
          config,
          tick,
          inputs: steps.map((entry) => ({ ...entry })),
        };
      },
    };
    return kernel;
  };
}

function options(overrides: Partial<PlaygamaHostMatchOptions> = {}): PlaygamaHostMatchOptions {
  return {
    matchId: 'match-1',
    roomId: 'ROOM0001',
    mode: 'duel',
    inputClass: 'keyboard_mouse',
    seed: 0x51a7,
    levelId: 'ridge',
    seats: DUEL_SEATS,
    botSeats: [],
    rating: { a: A, b: B },
    now: () => 1_000,
    ...overrides,
  };
}

function assertPlainJson(root: unknown): void {
  const seen = new WeakSet<object>();
  const visit = (value: unknown, path: string): void => {
    expect(value, path).not.toBeUndefined();
    if (value === null) return;
    if (typeof value === 'number') {
      expect(Number.isFinite(value), path).toBe(true);
      return;
    }
    if (typeof value === 'string' || typeof value === 'boolean') return;
    expect(typeof value, path).toBe('object');
    if (typeof value !== 'object') return;
    expect(seen.has(value), `${path} is cyclic or shared`).toBe(false);
    seen.add(value);
    if (Array.isArray(value)) {
      value.forEach((entry, index) => visit(entry, `${path}[${index}]`));
      return;
    }
    expect(Object.getPrototypeOf(value), `${path} prototype`).toBe(Object.prototype);
    for (const [key, entry] of Object.entries(value)) visit(entry, `${path}.${key}`);
  };
  visit(root, 'root');
}

describe('PlaygamaHostMatch (pure host-authoritative engine)', () => {
  it('builds the real kernel and emits plain snapshots every 12 ticks (15 Hz)', () => {
    const match = new PlaygamaHostMatch(options());
    expect(match.tickRate).toBe(180);
    expect(match.snapshotEveryTicks).toBe(PLAYGAMA_SNAPSHOT_EVERY_TICKS);
    expect(180 / match.snapshotEveryTicks).toBe(15);
    expect(match.tick).toBe(0);
    expect(match.result).toBeNull();

    const early = match.advanceTicks(11);
    expect(early.snapshots).toHaveLength(0);
    expect(early.ticksStepped).toBe(11);
    expect(match.tick).toBe(11);

    const batch = match.advanceTicks(1);
    expect(batch.ticksStepped).toBe(1);
    expect(batch.snapshots).toHaveLength(1);
    const payload = batch.snapshots[0];
    expect(payload).toBeDefined();
    if (payload === undefined) throw new Error('missing snapshot');
    expect(payload.v).toBe(1);
    expect(payload.roomId).toBe('ROOM0001');
    expect(payload.matchId).toBe('match-1');
    expect(payload.seq).toBe(1);
    expect(payload.tick).toBe(12);
    expect(payload.serverTimeMs).toBe(Math.round((12 * 1000) / 180));
    expect(payload.snapshot.tick).toBe(12);
    expect(payload.snapshot.mode).toBe('duel');
    expect(payload.snapshot.finished).toBe(false);
    assertPlainJson(payload);
    expect(JSON.parse(JSON.stringify(payload))).toEqual(payload);

    const next = match.advanceMs((1000 / 180) * 12);
    expect(next.snapshots).toHaveLength(1);
    expect(next.snapshots[0]?.seq).toBe(2);
    expect(next.snapshots[0]?.tick).toBe(24);
    assertPlainJson(next);
  });

  it('rejects unknown, malformed, non-finite, out-of-range and foreign-seat inputs', () => {
    const log: KernelLog = { configs: [], steps: [] };
    const match = new PlaygamaHostMatch(
      options({ kernelFactory: scriptedKernelFactory({ finishAt: 100, score: [1, 0] }, log) }),
    );
    expect(match.acceptInput('host', 0, {}).ok).toBe(true);
    expect(match.acceptInput('guest', 1, { move: -1, fire: true }).ok).toBe(true);
    expect(match.acceptInput('stranger', 1, { fire: true })).toEqual({ ok: false, reason: 'not_seated' });
    expect(match.acceptInput('spectator', 1, { fire: true })).toEqual({ ok: false, reason: 'not_seated' });

    const badInputs: unknown[] = [
      null,
      [],
      'fire',
      { seat: 0 },
      { playerId: 'host' },
      { move: Number.NaN },
      { move: Number.POSITIVE_INFINITY },
      { aimX: Number.NEGATIVE_INFINITY },
      { aimX: 100_001 },
      { aimY: -100_001 },
      { move: 1.5 },
      { fire: 1 },
      { fire: 'true' },
      { shield: null },
      { swap: 7 },
      { swap: -2 },
      { order: 7 },
      { spawnChoice: -1 },
      { spawnChoice: 64 },
      { spawnChoice: 1.5 },
    ];
    for (const [index, input] of badInputs.entries()) {
      expect(match.acceptInput('guest', 10 + index, input), `case ${index}`).toEqual({
        ok: false,
        reason: 'invalid_input',
      });
    }
    expect(match.stats.rejectedInputs).toBe(2 + badInputs.length);
    expect(match.stats.acceptedInputs).toBe(2);

    // A rejected invalid input does not consume its sequence number.
    expect(match.acceptInput('guest', 100, { bad: true })).toEqual({ ok: false, reason: 'invalid_input' });
    expect(match.acceptInput('guest', 100, { move: 1, aimX: 12.5, order: false, swap: false })).toEqual({
      ok: true,
      seat: 1,
      seq: 100,
    });
    expect(match.acceptInput('guest', 100, { move: -1 })).toEqual({ ok: false, reason: 'stale_seq' });
    expect(match.acceptInput('guest', 99, { move: -1 })).toEqual({ ok: false, reason: 'stale_seq' });
    expect(match.acceptInput('guest', -1, { move: -1 })).toEqual({ ok: false, reason: 'invalid_input' });
    expect(match.acceptInput('guest', 1.5, { move: -1 })).toEqual({ ok: false, reason: 'invalid_input' });

    match.advanceTicks(1);
    expect(log.steps[0]).toEqual({
      0: {},
      1: { move: 1, aimX: 12.5, order: false, swap: false },
    });
  });

  it('enforces the 60/s per-seat token bucket without consuming rejected sequences', () => {
    expect(PLAYGAMA_INPUT_RATE_PER_SECOND).toBe(60);
    expect(PLAYGAMA_INPUT_BURST).toBe(60);
    let now = 1_000;
    const match = new PlaygamaHostMatch(
      options({
        now: () => now,
        kernelFactory: scriptedKernelFactory({ finishAt: 100, score: [0, 0] }),
      }),
    );
    for (let seq = 1; seq <= 60; seq += 1) {
      expect(match.acceptInput('guest', seq, { move: 1 }).ok).toBe(true);
    }
    expect(match.acceptInput('guest', 61, { move: 0 })).toEqual({ ok: false, reason: 'rate_limited' });
    expect(match.stats.rateLimitedInputs).toBe(1);
    expect(match.stats.acceptedInputs).toBe(60);
    // Seat 0 has its own bucket.
    expect(match.acceptInput('host', 1, { move: -1 }).ok).toBe(true);
    // Rate-limited seq 61 was not consumed: after one second 60 tokens are available again.
    now += 1_000;
    for (let seq = 61; seq <= 120; seq += 1) {
      expect(match.acceptInput('guest', seq, { move: 0 }).ok).toBe(true);
    }
    expect(match.acceptInput('guest', 121, { move: 0 })).toEqual({ ok: false, reason: 'rate_limited' });
    expect(match.stats.rateLimitedInputs).toBe(2);
    // Partial refill: 16.67 ms gives one token at 60/s; seq 121 was not consumed.
    now += 16.67;
    expect(match.acceptInput('guest', 121, { jump: true }).ok).toBe(true);
    expect(match.acceptInput('guest', 122, { jump: true })).toEqual({ ok: false, reason: 'rate_limited' });
    expect(match.acceptInput('guest', 122, { jump: true })).toEqual({ ok: false, reason: 'rate_limited' });
    expect(match.stats.rateLimitedInputs).toBe(4);
  });

  it('finishes a real short duel from kernel.finished, maps score winner and builds a valid proposal once', () => {
    const match = new PlaygamaHostMatch(options({ modifiers: { seconds: 0.01 } }));
    const batch = match.advanceTicks(400);
    expect(batch.finished).toBe(true);
    expect(batch.ticksStepped).toBeLessThan(400);
    const result = batch.result;
    expect(result).not.toBeNull();
    if (result === null) throw new Error('missing result');
    const final = result.finalSnapshot;
    expect(final.finished).toBe(true);
    expect(result.reason).toBe('completed');
    const expectedOutcome =
      (final.score[0] ?? 0) > (final.score[1] ?? 0)
        ? 'A'
        : (final.score[1] ?? 0) > (final.score[0] ?? 0)
          ? 'B'
          : 'draw';
    expect(result.outcome).toBe(expectedOutcome);
    expect(result.tick).toBe(final.tick);
    expect(result.score).toEqual(final.score);
    expect(result.finalSnapshot).toEqual(final);
    if (expectedOutcome === 'A') expect(result.winnerPlayerIds).toEqual(['host']);
    else if (expectedOutcome === 'B') expect(result.winnerPlayerIds).toEqual(['guest']);
    else expect(result.winnerPlayerIds).toEqual([]);
    expect(batch.snapshots.at(-1)?.tick).toBe(final.tick);
    assertPlainJson(result);
    if (result.rating === null) throw new Error('rated duel must carry rating data');
    expect(result.rating.input).toEqual({ a: A, b: B, outcome: expectedOutcome });
    expect(verifyRatedMatchProposal(result.rating.input, result.rating.proposal).ok).toBe(true);
    expect(result.rating.proposal).toEqual(proposalFor(result.rating.input));

    const frozen = match.result;
    expect(frozen).toBe(result);
    const after = match.advanceTicks(100);
    expect(after.snapshots).toHaveLength(0);
    expect(after.ticksStepped).toBe(0);
    expect(after.result).toBe(result);
    expect(match.acceptInput('host', 1, { fire: true })).toEqual({ ok: false, reason: 'match_finished' });
  });

  it('declares the score winner for duel and all humans for a winning siege, never rating siege', () => {
    const duelA = new PlaygamaHostMatch(
      options({ kernelFactory: scriptedKernelFactory({ finishAt: 5, score: [3, 1] }) }),
    );
    expect(duelA.advanceTicks(5).result).toMatchObject({
      outcome: 'A',
      winnerPlayerIds: ['host'],
      score: [3, 1],
      tick: 5,
    });
    const duelB = new PlaygamaHostMatch(
      options({ kernelFactory: scriptedKernelFactory({ finishAt: 5, score: [1, 4] }) }),
    );
    expect(duelB.advanceTicks(5).result).toMatchObject({ outcome: 'B', winnerPlayerIds: ['guest'] });

    const siegeLog: KernelLog = { configs: [], steps: [] };
    const siege = new PlaygamaHostMatch(
      options({
        mode: 'siege',
        seats: SIEGE_SEATS,
        botSeats: [2, 3],
        rating: { a: A, b: B },
        kernelFactory: scriptedKernelFactory({ finishAt: 5, score: [5, 2] }, siegeLog),
      }),
    );
    expect(siegeLog.configs[0]).toMatchObject({
      mode: 'survival',
      seed: 0x51a7,
      levelId: 'ridge',
      humans: [{ index: 0 }, { index: 1 }],
    });
    const result = siege.advanceTicks(5).result;
    expect(result).toMatchObject({
      mode: 'siege',
      outcome: 'A',
      winnerPlayerIds: ['host', 'guest'],
      rating: null,
    });
    expect(result?.finalSnapshot.finished).toBe(true);

    const lostSiege = new PlaygamaHostMatch(
      options({
        mode: 'siege',
        seats: SIEGE_SEATS,
        botSeats: [2, 3],
        rating: null,
        kernelFactory: scriptedKernelFactory({ finishAt: 3, score: [1, 5] }),
      }),
    );
    expect(lostSiege.advanceTicks(3).result).toMatchObject({
      outcome: 'B',
      winnerPlayerIds: [],
      rating: null,
    });

    const drawnSiege = new PlaygamaHostMatch(
      options({
        mode: 'siege',
        seats: SIEGE_SEATS,
        botSeats: [2, 3],
        rating: null,
        kernelFactory: scriptedKernelFactory({ finishAt: 3, score: [2, 2] }),
      }),
    );
    expect(drawnSiege.advanceTicks(3).result).toMatchObject({
      outcome: 'draw',
      winnerPlayerIds: [],
      rating: null,
    });
  });

  it('forfeits a duel for the remaining seat and aborts without rating data', () => {
    const match = new PlaygamaHostMatch(
      options({
        now: () => 5_000,
        kernelFactory: scriptedKernelFactory({ finishAt: 50, score: [0, 0] }),
      }),
    );
    expect(match.acceptInput('guest', 1, { move: 1 }).ok).toBe(true);
    match.advanceTicks(2);
    const result = match.forfeit('guest');
    expect(result).toMatchObject({
      reason: 'forfeit',
      outcome: 'A',
      winnerPlayerIds: ['host'],
      tick: 2,
      score: [0, 0],
      rating: { input: { a: A, b: B, outcome: 'A' } },
    });
    expect(result.finalSnapshot.finished).toBe(false);
    expect(match.forfeit('guest')).toBe(result);
    expect(match.result).toBe(result);
    expect(match.advanceTicks(10).result).toBe(result);
    expect(() => match.forfeit('stranger')).not.toThrow();

    const aborted = new PlaygamaHostMatch(
      options({ kernelFactory: scriptedKernelFactory({ finishAt: 50, score: [0, 0] }) }),
    );
    aborted.advanceTicks(3);
    const clean = aborted.abort();
    expect(clean).toMatchObject({
      reason: 'aborted',
      outcome: 'annulled',
      winnerPlayerIds: [],
      rating: null,
      tick: 3,
    });
    expect(aborted.abort()).toBe(clean);
    expect(aborted.advanceTicks(5).snapshots).toHaveLength(0);
  });

  it('validates its options at construction', () => {
    expect(
      () =>
        new PlaygamaHostMatch(
          options({
            mode: 'duel',
            seats: [{ playerId: 'host', seat: 0, name: 'Host' }],
          }),
        ),
    ).toThrow();
    expect(
      () =>
        new PlaygamaHostMatch(
          options({
            seats: [
              { playerId: 'guest', seat: 0, name: 'Guest' },
              { playerId: 'guest', seat: 1, name: 'Guest' },
            ],
          }),
        ),
    ).toThrow();
    expect(() => new PlaygamaHostMatch(options({ snapshotEveryTicks: 0 }))).toThrow();
    expect(() => new PlaygamaHostMatch(options({ snapshotEveryTicks: 10 }))).toThrow();
  });
});

function proposalFor(input: RatingMatchInput): RatingProposal {
  const computed = calculateRatedMatch(input);
  return {
    a: { delta: computed.a.delta, newRating: computed.a.rating },
    b: { delta: computed.b.delta, newRating: computed.b.rating },
  };
}
