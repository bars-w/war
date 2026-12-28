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
  PLAYGAMA_MAX_REPLAY_CHUNK_TICKS,
  PLAYGAMA_MAX_REPLAY_TICKS,
  PLAYGAMA_SNAPSHOT_EVERY_TICKS,
} from './playgama-room-protocol';
import { PlaygamaHostMatch } from './playgama-host-match';
import type { PlaygamaHostMatchOptions, PlaygamaSeatAssignment } from './playgama-host-match';
import { PlaygamaReplayLog } from './playgama-replay';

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

  it('emits incremental replay chunks with canonical input changes and last accepted seqs', () => {
    const match = new PlaygamaHostMatch(
      options({ kernelFactory: scriptedKernelFactory({ finishAt: 100, score: [0, 0] }) }),
    );
    expect(match.replayConfig).toMatchObject({
      seed: 0x51a7,
      matchId: 1,
      hero: 0,
      mode: 'duel',
      levelId: 'ridge',
      humans: [
        { index: 0, callsign: 'Host' },
        { index: 1, callsign: 'Guest' },
      ],
    });
    expect(match.acceptInput('host', 1, { move: 1 })).toEqual({ ok: true, seat: 0, seq: 1 });
    expect(match.acceptInput('guest', 1, { move: -1, fire: true })).toEqual({ ok: true, seat: 1, seq: 1 });
    const first = match.advanceTicks(12);
    expect(first.snapshots).toHaveLength(1);
    expect(first.replayChunks).toHaveLength(1);
    const firstChunk = first.replayChunks[0];
    expect(firstChunk).toMatchObject({
      v: 1,
      game: 'war-sector-07',
      rulesetVersion: '1',
      roomId: 'ROOM0001',
      matchId: 'match-1',
      fromTick: 0,
      toTick: 12,
      changes: [
        { tick: 0, seat: 0, input: { move: 1 } },
        { tick: 0, seat: 1, input: { move: -1, fire: true } },
      ],
      lastSeq: [
        { seat: 0, seq: 1 },
        { seat: 1, seq: 1 },
      ],
    });
    assertPlainJson(first.replayChunks);
    expect(JSON.parse(JSON.stringify(first.replayChunks))).toEqual(first.replayChunks);

    // Only the newly accepted input is sent in the next chunk, not the whole history.
    expect(match.acceptInput('host', 2, { move: -1 })).toEqual({ ok: true, seat: 0, seq: 2 });
    const second = match.advanceTicks(12);
    expect(second.replayChunks).toEqual([
      expect.objectContaining({
        fromTick: 12,
        toTick: 24,
        changes: [{ tick: 12, seat: 0, input: { move: -1 } }],
        lastSeq: [
          { seat: 0, seq: 2 },
          { seat: 1, seq: 1 },
        ],
      }),
    ]);
    expect(second.snapshots[0]?.seq).toBe(2);

    // A silent interval still confirms its ticks, with no changes carried.
    const silent = match.advanceTicks(12);
    expect(silent.replayChunks).toEqual([
      expect.objectContaining({
        fromTick: 24,
        toTick: 36,
        changes: [],
        lastSeq: [
          { seat: 0, seq: 2 },
          { seat: 1, seq: 1 },
        ],
      }),
    ]);

    // An input accepted mid-cadence takes effect at its first stepped tick.
    expect(match.acceptInput('guest', 2, { move: 1, shield: true })).toEqual({ ok: true, seat: 1, seq: 2 });
    const partial = match.advanceTicks(1);
    expect(partial.snapshots).toEqual([]);
    expect(partial.replayChunks).toEqual([]);
    const boundary = match.advanceTicks(11);
    expect(boundary.replayChunks).toEqual([
      expect.objectContaining({
        fromTick: 36,
        toTick: 48,
        changes: [{ tick: 36, seat: 1, input: { move: 1, shield: true } }],
        lastSeq: [
          { seat: 0, seq: 2 },
          { seat: 1, seq: 2 },
        ],
      }),
    ]);
    const log = new PlaygamaReplayLog(match.replayConfig);
    for (const chunk of [
      ...first.replayChunks,
      ...second.replayChunks,
      ...silent.replayChunks,
      ...boundary.replayChunks,
    ]) {
      expect(log.applyChunk(chunk)).toBe(true);
    }
    expect(log.tick).toBe(48);
    expect(log.toReplay().inputs).toEqual(match.exportReplay().inputs);
  });

  it('resumes a real-kernel match from the peer replay log with identical state and monotone snapshots', () => {
    const base = options({ modifiers: { seconds: 5 } });
    const host = new PlaygamaHostMatch(base);
    const log = new PlaygamaReplayLog(host.replayConfig);
    expect(host.acceptInput('host', 1, { move: 1, aimX: 900, aimY: 820, fire: true })).toMatchObject({
      ok: true,
    });
    expect(host.acceptInput('guest', 1, { move: -1, aimX: 3200, aimY: 820, shield: true })).toMatchObject({
      ok: true,
    });
    const first = host.advanceTicks(12);
    for (const chunk of first.replayChunks) expect(log.applyChunk(chunk)).toBe(true);
    expect(host.acceptInput('guest', 2, { move: 1, jump: true, aimX: 3100, aimY: 800 })).toMatchObject({
      ok: true,
    });
    const second = host.advanceTicks(12);
    for (const chunk of second.replayChunks) expect(log.applyChunk(chunk)).toBe(true);
    expect(log.tick).toBe(24);
    const confirmed = host.snapshot();
    const lastSnapshot = second.snapshots.at(-1);
    expect(lastSnapshot?.tick).toBe(24);
    expect(lastSnapshot?.seq).toBe(2);
    expect(lastSnapshot?.snapshot).toEqual(confirmed);

    const replay = log.toReplay();
    const restored = new PlaygamaHostMatch({
      ...base,
      resume: {
        replay,
        snapshotSeq: lastSnapshot?.seq ?? 0,
        lastSnapshotTick: lastSnapshot?.tick,
        confirmedSnapshot: confirmed,
        lastAcceptedSeq: log.lastSeq(),
      },
    });
    expect(restored.tick).toBe(24);
    expect(restored.snapshot()).toEqual(confirmed);
    expect(JSON.stringify(restored.snapshot())).toBe(JSON.stringify(confirmed));

    // Acknowledgements seed sequence validation; the last confirmed inputs remain active.
    expect(restored.acceptInput('guest', 2, { move: -1 })).toEqual({ ok: false, reason: 'stale_seq' });
    expect(restored.acceptInput('host', 2, { move: -1, aimX: 1000, aimY: 820, fire: true })).toMatchObject({
      ok: true,
      seq: 2,
    });
    expect(host.acceptInput('host', 2, { move: -1, aimX: 1000, aimY: 820, fire: true })).toMatchObject({
      ok: true,
      seq: 2,
    });
    const continuedHost = host.advanceTicks(12);
    const continuedRestored = restored.advanceTicks(12);
    expect(continuedRestored.ticksStepped).toBe(12);
    expect(continuedRestored.snapshots).toEqual(continuedHost.snapshots);
    expect(continuedRestored.snapshots[0]).toMatchObject({
      seq: 3,
      tick: 36,
      roomId: 'ROOM0001',
      matchId: 'match-1',
    });
    expect(continuedRestored.replayChunks[0]).toMatchObject({
      fromTick: 24,
      toTick: 36,
      changes: [{ tick: 24, seat: 0, input: { move: -1, aimX: 1000, aimY: 820, fire: true } }],
    });

    // Without new inputs both engines carry the restored last frame forward identically.
    const idleHost = host.advanceTicks(12);
    const idleRestored = restored.advanceTicks(12);
    expect(idleRestored.snapshots).toEqual(idleHost.snapshots);
    expect(restored.exportReplay().tick).toBe(48);
    expect(host.exportReplay().tick).toBe(48);
  });

  it('rejects an unsafe resume checkpoint or a missing restore hook for a custom kernel factory', () => {
    const base = options({ modifiers: { seconds: 5 } });
    const host = new PlaygamaHostMatch(base);
    expect(host.acceptInput('guest', 1, { move: 1 })).toMatchObject({ ok: true });
    const batch = host.advanceTicks(12);
    const log = new PlaygamaReplayLog(host.replayConfig);
    for (const chunk of batch.replayChunks) expect(log.applyChunk(chunk)).toBe(true);
    const replay = log.toReplay();
    const goodResume = {
      replay,
      snapshotSeq: 1,
      lastSnapshotTick: 12,
      confirmedSnapshot: host.snapshot(),
      lastAcceptedSeq: [{ seat: 1, seq: 1 }],
    };
    expect(new PlaygamaHostMatch({ ...base, resume: goodResume }).tick).toBe(12);

    // A different kernel config than match_start/options would silently fork the match.
    expect(() => new PlaygamaHostMatch({ ...base, seed: 999, resume: goodResume })).toThrow();
    expect(
      () =>
        new PlaygamaHostMatch({
          ...base,
          mode: 'siege',
          seats: SIEGE_SEATS,
          botSeats: [2, 3],
          resume: goodResume,
        }),
    ).toThrow();
    // The restored snapshot must equal the last confirmed peer snapshot.
    expect(
      () =>
        new PlaygamaHostMatch({
          ...base,
          resume: { ...goodResume, confirmedSnapshot: { ...host.snapshot(), score: [1, 0] } },
        }),
    ).toThrow();
    expect(
      () =>
        new PlaygamaHostMatch({
          ...base,
          resume: { ...goodResume, confirmedSnapshot: { ...host.snapshot(), tick: 11 } },
        }),
    ).toThrow();
    // Snapshot sequence must stay monotone and be a non-negative integer.
    expect(() => new PlaygamaHostMatch({ ...base, resume: { ...goodResume, snapshotSeq: -1 } })).toThrow();
    expect(() => new PlaygamaHostMatch({ ...base, resume: { ...goodResume, snapshotSeq: 1.5 } })).toThrow();
    // Acknowledgements must be sequential and non-negative.
    expect(
      () =>
        new PlaygamaHostMatch({
          ...base,
          resume: {
            ...goodResume,
            lastAcceptedSeq: [
              { seat: 0, seq: 0 },
              { seat: 0, seq: 1 },
            ],
          },
        }),
    ).toThrow();
    expect(
      () =>
        new PlaygamaHostMatch({
          ...base,
          resume: { ...goodResume, lastAcceptedSeq: [{ seat: 1, seq: -1 }] },
        }),
    ).toThrow();
    // Malformed replay ticks/frames are rejected instead of producing a different simulation.
    expect(
      () => new PlaygamaHostMatch({ ...base, resume: { ...goodResume, replay: { ...replay, tick: 11 } } }),
    ).toThrow();
    expect(
      () =>
        new PlaygamaHostMatch({
          ...base,
          resume: {
            ...goodResume,
            replay: {
              ...replay,
              inputs: [{ 0: { fire: 'yes' } } as unknown as (typeof replay.inputs)[number]],
            },
          },
        }),
    ).toThrow();
    expect(
      () =>
        new PlaygamaHostMatch({
          ...base,
          resume: {
            ...goodResume,
            replay: { ...replay, rulesetVersion: 2 },
          },
        }),
    ).toThrow();
    // Custom kernelFactory without restoreKernel cannot be assumed replay-restorable.
    expect(
      () =>
        new PlaygamaHostMatch({
          ...base,
          kernelFactory: scriptedKernelFactory({ finishAt: 100, score: [0, 0] }),
          resume: goodResume,
        }),
    ).toThrow();
    const scripted = scriptedKernelFactory({ finishAt: 100, score: [0, 0] });
    const scriptedHost = new PlaygamaHostMatch({ ...base, kernelFactory: scripted });
    expect(scriptedHost.acceptInput('guest', 1, { move: 1 })).toMatchObject({ ok: true });
    const scriptedBatch = scriptedHost.advanceTicks(12);
    const scriptedLog = new PlaygamaReplayLog(scriptedHost.replayConfig);
    for (const chunk of scriptedBatch.replayChunks) expect(scriptedLog.applyChunk(chunk)).toBe(true);
    const restoredScripted = new PlaygamaHostMatch({
      ...base,
      kernelFactory: scripted,
      restoreKernel: (checkpoint) => {
        const kernel = scripted(checkpoint.config);
        for (const frame of checkpoint.inputs) kernel.step(frame);
        return kernel;
      },
      resume: {
        replay: scriptedLog.toReplay(),
        snapshotSeq: 1,
        lastSnapshotTick: 12,
        confirmedSnapshot: scriptedHost.snapshot(),
        lastAcceptedSeq: scriptedLog.lastSeq(),
      },
    });
    expect(restoredScripted.tick).toBe(12);
    expect(restoredScripted.snapshot()).toEqual(scriptedHost.snapshot());
    const scriptedNext = scriptedHost.advanceTicks(12);
    const restoredNext = restoredScripted.advanceTicks(12);
    expect(restoredNext.snapshots[0]?.seq).toBe(2);
    expect(restoredNext.snapshots).toEqual(scriptedNext.snapshots);
  });

  it('stops emitting replay chunks beyond the tick budget while the match keeps ticking', () => {
    const match = new PlaygamaHostMatch(
      options({
        kernelFactory: scriptedKernelFactory({ finishAt: 50_000, score: [0, 0] }),
        snapshotEveryTicks: 18,
      }),
    );
    const budget = match.advanceTicks(PLAYGAMA_MAX_REPLAY_TICKS);
    expect(budget.ticksStepped).toBe(PLAYGAMA_MAX_REPLAY_TICKS);
    expect(budget.finished).toBe(false);
    expect(budget.snapshots.at(-1)?.tick).toBe(PLAYGAMA_MAX_REPLAY_TICKS - (PLAYGAMA_MAX_REPLAY_TICKS % 18));
    expect(budget.replayChunks.length).toBeGreaterThan(0);
    let previousToTick = 0;
    for (const chunk of budget.replayChunks) {
      expect(chunk.fromTick).toBe(previousToTick);
      expect(chunk.toTick).toBeGreaterThan(chunk.fromTick);
      expect(chunk.toTick - chunk.fromTick).toBeLessThanOrEqual(PLAYGAMA_MAX_REPLAY_CHUNK_TICKS);
      previousToTick = chunk.toTick;
    }
    expect(previousToTick).toBeLessThanOrEqual(PLAYGAMA_MAX_REPLAY_TICKS);
    expect(match.exportReplay().tick).toBe(PLAYGAMA_MAX_REPLAY_TICKS);

    const pastBudget = match.advanceTicks(18);
    expect(pastBudget.ticksStepped).toBe(18);
    expect(pastBudget.replayChunks).toEqual([]);
    expect(pastBudget.snapshots[0]?.tick).toBeGreaterThan(PLAYGAMA_MAX_REPLAY_TICKS);
    expect(match.tick).toBe(PLAYGAMA_MAX_REPLAY_TICKS + 18);
    expect(match.finished).toBe(false);
  });
});

function proposalFor(input: RatingMatchInput): RatingProposal {
  const computed = calculateRatedMatch(input);
  return {
    a: { delta: computed.a.delta, newRating: computed.a.rating },
    b: { delta: computed.b.delta, newRating: computed.b.rating },
  };
}
