import { describe, expect, it } from 'vitest';

import {
  KERNEL_STEP_SECONDS,
  createMatchKernel,
  type KernelSnapshot,
  type MatchKernel,
  type MatchKernelConfig,
  type MatchReplay,
  type SeatInput,
  type SeatInputs,
} from '../../../src/features/battle/kernel/match-kernel';
import type { RatingLedgerMatchRequest } from '../../../src/features/rating/rating-ledger';
import { InMemoryRatingRepository } from '../../src/in-memory-rating-repository';
import type { RatingRepository } from '../../src/rating-repository';
import {
  AuthoritativeMatch,
  DEFAULT_SNAPSHOT_EVERY_TICKS,
  INPUT_RATE_PER_SECOND,
  MATCH_TICK_RATE,
  type AuthoritativeMatchOptions,
} from '../../src/realtime/authoritative-match';
import { parseClientMessage } from '../../src/realtime/protocol';
import { ServerMatchRuntime } from '../../src/realtime/server-match-runtime';

const STEP_MS = KERNEL_STEP_SECONDS * 1000;
const BASE_SNAPSHOT = createMatchKernel({ seed: 1, mode: 'team', levelId: 'ridge' }).snapshot();

function baseOptions(overrides: Partial<AuthoritativeMatchOptions> = {}): AuthoritativeMatchOptions {
  return {
    matchId: 'match-test-1',
    roomId: 'room-test-1',
    mode: 'duel',
    rulesetVersion: '1',
    seed: 7,
    kernelMatchId: 42,
    humanPlayerIds: ['guest-a', 'guest-b'],
    ...overrides,
  };
}

interface FakeKernelControl {
  readonly factory: (config: MatchKernelConfig) => MatchKernel;
  readonly configs: MatchKernelConfig[];
  readonly inputs: SeatInputs[];
}

function fakeKernel(spec: {
  finishAtTick: number;
  finalScore?: readonly [number, number];
}): FakeKernelControl {
  const configs: MatchKernelConfig[] = [];
  const inputs: SeatInputs[] = [];
  const factory = (config: MatchKernelConfig): MatchKernel => {
    configs.push(config);
    let tick = 0;
    let finished = false;
    return {
      rulesetVersion: 1,
      stepSeconds: KERNEL_STEP_SECONDS,
      get tick(): number {
        return tick;
      },
      get finished(): boolean {
        return finished;
      },
      get humanSeats(): readonly number[] {
        return (config.humans ?? []).map((seat) => seat.index);
      },
      get config(): MatchKernelConfig {
        return config;
      },
      step(inputsForTick?: SeatInputs): void {
        if (finished) return;
        inputs.push(inputsForTick ?? {});
        tick += 1;
        if (tick >= spec.finishAtTick) finished = true;
      },
      snapshot(): KernelSnapshot {
        return {
          ...BASE_SNAPSHOT,
          tick,
          finished,
          mode: config.mode === 'survival' ? 'survival' : 'duel',
          matchId: config.matchId ?? 1,
          rulesetVersion: 1,
          score: finished && spec.finalScore !== undefined ? [...spec.finalScore] : [...BASE_SNAPSHOT.score],
        };
      },
      exportReplay(): MatchReplay {
        return {
          rulesetVersion: 1,
          stepSeconds: KERNEL_STEP_SECONDS,
          config,
          tick,
          inputs: inputs.map((input) => ({ ...input })),
        };
      },
    };
  };
  return { factory, configs, inputs };
}

class CountingRatingRepository implements RatingRepository {
  calls = 0;

  constructor(readonly inner: RatingRepository) {}

  registerPlayer(playerId: string) {
    return this.inner.registerPlayer(playerId);
  }

  getPlayer(playerId: string) {
    return this.inner.getPlayer(playerId);
  }

  getMatch(matchId: string) {
    return this.inner.getMatch(matchId);
  }

  applyRatedMatch(request: RatingLedgerMatchRequest) {
    this.calls += 1;
    return this.inner.applyRatedMatch(request);
  }
}

class ScriptedRatingRepository implements RatingRepository {
  calls = 0;

  constructor(
    readonly inner: RatingRepository,
    private readonly script: Array<'pass' | 'throw-before' | 'throw-after'>,
  ) {}

  registerPlayer(playerId: string) {
    return this.inner.registerPlayer(playerId);
  }

  getPlayer(playerId: string) {
    return this.inner.getPlayer(playerId);
  }

  getMatch(matchId: string) {
    return this.inner.getMatch(matchId);
  }

  async applyRatedMatch(request: RatingLedgerMatchRequest) {
    this.calls += 1;
    const action = this.script.shift() ?? 'pass';
    if (action === 'throw-before') throw new Error('simulated transient repository error');
    const result = await this.inner.applyRatedMatch(request);
    if (action === 'throw-after') throw new Error('simulated lost response after commit');
    return result;
  }
}

async function registeredRepo(): Promise<InMemoryRatingRepository> {
  const repo = new InMemoryRatingRepository();
  for (const id of ['guest-a', 'guest-b', 'guest-c']) {
    const result = await repo.registerPlayer(id);
    expect(result.ok).toBe(true);
  }
  return repo;
}

function resultOf(match: AuthoritativeMatch) {
  const result = match.result;
  if (result === null) throw new Error('expected a finished match result');
  return result;
}

describe('AuthoritativeMatch configuration and seats', () => {
  it('builds a real duel kernel with human seats 0 and 1 and passes config to the kernel', () => {
    const match = new AuthoritativeMatch(
      baseOptions({
        seed: 12345,
        kernelMatchId: 77,
        modifiers: { seconds: 1 },
      }),
    );

    expect(match.tickRate).toBe(MATCH_TICK_RATE);
    expect(match.rulesetVersion).toBe('1');
    expect(match.seats).toEqual([
      { playerId: 'guest-a', seat: 0 },
      { playerId: 'guest-b', seat: 1 },
    ]);
    expect(match.seatForPlayer('guest-a')).toBe(0);
    expect(match.seatForPlayer('guest-b')).toBe(1);
    expect(match.seatForPlayer('guest-c')).toBeNull();
    expect(match.playerForSeat(0)).toBe('guest-a');

    const initial = match.snapshot();
    expect(initial.mode).toBe('duel');
    expect(initial.fighters).toHaveLength(2);
    expect(initial.fighters.map((fighter) => fighter.isHuman)).toEqual([true, true]);
    expect(initial.fighters.every((fighter) => fighter.bot === null)).toBe(true);
  });

  it('builds a real siege kernel with humans on seats 0..N-1, allied bots and enemy bots 4..7', () => {
    const match = new AuthoritativeMatch(
      baseOptions({
        mode: 'siege',
        humanPlayerIds: ['guest-a', 'guest-b'],
        modifiers: { seconds: 1 },
      }),
    );
    const initial = match.snapshot();

    expect(match.seats).toEqual([
      { playerId: 'guest-a', seat: 0 },
      { playerId: 'guest-b', seat: 1 },
    ]);
    expect(initial.mode).toBe('survival');
    expect(initial.round?.siege).toBe(true);
    expect(initial.fighters).toHaveLength(8);
    expect(initial.fighters.map((fighter) => fighter.isHuman)).toEqual([
      true,
      true,
      false,
      false,
      false,
      false,
      false,
      false,
    ]);
    expect(initial.fighters.map((fighter) => fighter.team)).toEqual([0, 0, 0, 0, 1, 1, 1, 1]);
    expect(initial.fighters.slice(2, 4).every((fighter) => fighter.team === 0 && !fighter.isHuman)).toBe(
      true,
    );
    expect(initial.fighters.slice(4).every((fighter) => fighter.team === 1 && fighter.bot !== null)).toBe(
      true,
    );
  });

  it('passes seed, kernel matchId, mode, humans and modifiers to the kernel factory', () => {
    const fake = fakeKernel({ finishAtTick: 10 });
    new AuthoritativeMatch(
      baseOptions({
        mode: 'siege',
        seed: 0x12345678,
        kernelMatchId: 99,
        humanPlayerIds: ['guest-a', 'guest-b', 'guest-c'],
        modifiers: { seconds: 2, limit: 3 },
        kernelFactory: fake.factory,
      }),
    );
    expect(fake.configs).toHaveLength(1);
    expect(fake.configs[0]).toMatchObject({
      seed: 0x12345678,
      matchId: 99,
      mode: 'survival',
      levelId: 'ridge',
      hero: 0,
      humans: [{ index: 0 }, { index: 1 }, { index: 2 }],
      modifiers: { seconds: 2, limit: 3 },
    });
    expect(fake.configs[0]?.seed).toBe(0x12345678);
  });

  it.each([
    { name: 'duel with one human', mode: 'duel' as const, players: ['guest-a'] },
    { name: 'duel with three humans', mode: 'duel' as const, players: ['guest-a', 'guest-b', 'guest-c'] },
    { name: 'duel with duplicate players', mode: 'duel' as const, players: ['guest-a', 'guest-a'] },
    { name: 'siege with no humans', mode: 'siege' as const, players: [] },
    {
      name: 'siege with five humans',
      mode: 'siege' as const,
      players: ['a1', 'a2', 'a3', 'a4', 'a5'],
    },
    {
      name: 'siege with duplicate players',
      mode: 'siege' as const,
      players: ['guest-a', 'guest-b', 'guest-a'],
    },
  ])('rejects invalid human seat layout: $name', ({ mode, players }) => {
    expect(() => new AuthoritativeMatch(baseOptions({ mode, humanPlayerIds: players }))).toThrow(RangeError);
  });

  it.each(['', ' unsafe', 'x'.repeat(65), '__proto__'])(
    'rejects unsafe matchId %j and invalid snapshot cadence',
    (matchId) => {
      expect(() => new AuthoritativeMatch(baseOptions({ matchId }))).toThrow(RangeError);
    },
  );

  it.each([0, -1, 1.5, Number.NaN])('rejects invalid snapshotEveryTicks %s', (snapshotEveryTicks) => {
    expect(() => new AuthoritativeMatch(baseOptions({ snapshotEveryTicks }))).toThrow(RangeError);
  });
});

describe('AuthoritativeMatch: real kernel inputs and snapshots', () => {
  it('applies independent last-valid input per seat: both humans move and fire differently', () => {
    const options = baseOptions({ seed: 7, modifiers: { seconds: 5 } });
    const active = new AuthoritativeMatch(options);
    const baseline = new AuthoritativeMatch(options);
    const initial = baseline.snapshot();
    const seat0 = initial.fighters[0];
    const seat1 = initial.fighters[1];
    if (seat0 === undefined || seat1 === undefined) throw new Error('missing fighters');

    expect(
      active.acceptInput(
        'guest-a',
        1,
        {
          move: 1,
          aimX: seat0.x + 250,
          aimY: seat0.y - 20,
          fire: true,
        },
        0,
      ),
    ).toEqual({ ok: true, seat: 0, seq: 1 });
    expect(
      active.acceptInput(
        'guest-b',
        1,
        {
          move: -1,
          aimX: seat1.x - 250,
          aimY: seat1.y - 20,
          fire: true,
        },
        0,
      ),
    ).toEqual({ ok: true, seat: 1, seq: 1 });

    for (let index = 0; index < 90; index += 1) {
      active.advance(STEP_MS);
      baseline.advance(STEP_MS);
    }
    const after = active.snapshot();
    const reference = baseline.snapshot();
    const a = after.fighters[0];
    const b = after.fighters[1];
    const baseA = reference.fighters[0];
    const baseB = reference.fighters[1];
    if (a === undefined || b === undefined || baseA === undefined || baseB === undefined) {
      throw new Error('missing fighters after ticking');
    }

    expect(a.x).toBeGreaterThan(baseA.x + 20);
    expect(a.vx).toBeGreaterThan(100);
    expect(b.x).toBeLessThan(baseB.x - 20);
    expect(b.vx).toBeLessThan(-100);
    const sum = (values: readonly number[]): number => values.reduce((total, value) => total + value, 0);
    expect(sum(a.ammo)).toBeLessThan(sum(baseA.ammo));
    expect(sum(b.ammo)).toBeLessThan(sum(baseB.ammo));
  });

  it('emits plain snapshots at 15 Hz with monotonic seq/tick and finishes a timed duel as a draw', () => {
    expect(DEFAULT_SNAPSHOT_EVERY_TICKS).toBe(12);
    expect(MATCH_TICK_RATE / DEFAULT_SNAPSHOT_EVERY_TICKS).toBe(15);
    const match = new AuthoritativeMatch(baseOptions({ modifiers: { seconds: 1 } }));
    const snapshots: Array<{ seq: number; tick: number; serverTimeMs: number; snapshot: KernelSnapshot }> =
      [];

    for (let index = 0; index < 180; index += 1) {
      const batch = match.advance(STEP_MS);
      snapshots.push(...batch.snapshots);
    }

    expect(snapshots.map((item) => item.seq)).toEqual(Array.from({ length: 15 }, (_, index) => index + 1));
    expect(snapshots.map((item) => item.tick)).toEqual(
      Array.from({ length: 15 }, (_, index) => (index + 1) * 12),
    );
    for (let index = 1; index < snapshots.length; index += 1) {
      expect(snapshots[index]?.serverTimeMs ?? -1).toBeGreaterThan(
        snapshots[index - 1]?.serverTimeMs ?? Infinity,
      );
    }
    const first = snapshots[0];
    const last = snapshots.at(-1);
    if (first === undefined || last === undefined) throw new Error('missing snapshots');
    expect(first.snapshot).toMatchObject({ tick: 12, finished: false });
    expect(last.snapshot.finished).toBe(true);
    expect(match.finished).toBe(true);
    expect(match.tick).toBe(180);
    const parsed: unknown = JSON.parse(JSON.stringify(first.snapshot));
    expect(parsed).toEqual(first.snapshot);
    expect(Object.getPrototypeOf(first.snapshot)).toBe(Object.prototype);
    expect(Object.getPrototypeOf(first.snapshot.fighters[0])).toBe(Object.prototype);
    expect(JSON.stringify(first.snapshot)).not.toContain('undefined');

    const result = resultOf(match);
    expect(result).toMatchObject({
      matchId: 'match-test-1',
      roomId: 'room-test-1',
      mode: 'duel',
      rulesetVersion: '1',
      tick: 180,
      reason: 'completed',
      outcome: 'draw',
      winnerPlayerIds: [],
    });
    expect(result.finalSnapshot).toEqual(last.snapshot);
    expect(result.finalSnapshot.score).toEqual([0, 0]);
    const afterFinish = match.advance(STEP_MS * 100);
    expect(afterFinish).toEqual({ snapshots: [], ticksStepped: 0, finished: true, result });
    expect(match.tick).toBe(180);
  });

  it('uses a fractional accumulator and drops excess backlog when a tick cap is reached', () => {
    const fake = fakeKernel({ finishAtTick: 1000 });
    const match = new AuthoritativeMatch(baseOptions({ kernelFactory: fake.factory }));

    expect(match.advance(STEP_MS * 1.5).ticksStepped).toBe(1);
    expect(match.tick).toBe(1);
    expect(match.advance(STEP_MS * 0.4).ticksStepped).toBe(0);
    expect(match.advance(STEP_MS * 0.2).ticksStepped).toBe(1);
    expect(match.tick).toBe(2);

    const capped = match.advance(STEP_MS * 100, 5);
    expect(capped.ticksStepped).toBe(5);
    expect(match.tick).toBe(7);
    // The capped call dropped its excess backlog instead of catching up later.
    expect(match.advance(0).ticksStepped).toBe(0);
    expect(match.advance(STEP_MS * 0.4).ticksStepped).toBe(0);
    expect(match.advance(STEP_MS * 0.6).ticksStepped).toBe(1);
    expect(match.tick).toBe(8);
  });

  it('keeps full JSON snapshots bounded (duel and siege) for the 15 Hz budget', () => {
    const duel = new AuthoritativeMatch(baseOptions({ modifiers: { seconds: 1 } }));
    const duelSnapshot = duel.advance(STEP_MS * 12).snapshots.at(-1)?.snapshot;
    const duelBytes = Buffer.byteLength(JSON.stringify(duelSnapshot ?? {}));
    const siege = new AuthoritativeMatch(
      baseOptions({ mode: 'siege', humanPlayerIds: ['guest-a', 'guest-b'], modifiers: { seconds: 1 } }),
    );
    const siegeSnapshot = siege.advance(STEP_MS * 12).snapshots.at(-1)?.snapshot;
    const siegeBytes = Buffer.byteLength(JSON.stringify(siegeSnapshot ?? {}));

    expect(duelBytes).toBeGreaterThan(500);
    expect(duelBytes).toBeLessThan(4 * 1024);
    expect(siegeBytes).toBeGreaterThan(duelBytes);
    expect(siegeBytes).toBeLessThan(8 * 1024);
  });
});

describe('AuthoritativeMatch: input validation, rate limiting and forfeit', () => {
  const validInput: SeatInput = { move: 1, aimX: 1000, aimY: 500, fire: true };

  it('parses strict versioned input messages and rejects garbage/extra fields without throwing', () => {
    const good = JSON.stringify({
      type: 'input',
      seq: 7,
      input: {
        move: -1,
        aimX: 1234.5,
        aimY: 765.25,
        fire: true,
        shield: false,
        jump: true,
        swap: false,
        order: true,
        spawnChoice: 2,
      },
    });
    const parsed = parseClientMessage(good);
    expect(parsed).toEqual({
      ok: true,
      message: {
        type: 'input',
        seq: 7,
        input: {
          move: -1,
          aimX: 1234.5,
          aimY: 765.25,
          fire: true,
          shield: false,
          jump: true,
          swap: false,
          order: true,
          spawnChoice: 2,
        },
      },
    });
    expect(parseClientMessage(JSON.stringify({ type: 'input', seq: 1, input: {} }))).toEqual({
      ok: true,
      message: { type: 'input', seq: 1, input: {} },
    });

    const invalidPayloads: unknown[] = [
      { type: 'input', seq: 1 },
      { type: 'input', input: validInput },
      { type: 'input', seq: 1, input: validInput, seat: 1 },
      { type: 'input', seq: 1, input: validInput, playerId: 'guest-b' },
      { type: 'input', seq: -1, input: validInput },
      { type: 'input', seq: 1.5, input: validInput },
      { type: 'input', seq: '1', input: validInput },
      { type: 'input', seq: 1, input: null },
      { type: 'input', seq: 1, input: [] },
      { type: 'input', seq: 1, input: { ...validInput, extra: 1 } },
      { type: 'input', seq: 1, input: { move: 2 } },
      { type: 'input', seq: 1, input: { move: -1.1 } },
      { type: 'input', seq: 1, input: { move: Number.NaN } },
      { type: 'input', seq: 1, input: { aimX: Number.POSITIVE_INFINITY } },
      { type: 'input', seq: 1, input: { aimX: 100_001 } },
      { type: 'input', seq: 1, input: { fire: 1 } },
      { type: 'input', seq: 1, input: { swap: 7 } },
      { type: 'input', seq: 1, input: { swap: '1' } },
      { type: 'input', seq: 1, input: { spawnChoice: -1 } },
      { type: 'input', seq: 1, input: { spawnChoice: 1.5 } },
      { type: 'input', seq: 1, input: { order: 7 } },
    ];
    for (const payload of invalidPayloads) {
      expect(parseClientMessage(JSON.stringify(payload))).toEqual({
        ok: false,
        code: 'invalid_input',
      });
    }
    expect(parseClientMessage('{"type":"input","seq":1,"input":{"move":NaN}}')).toEqual({
      ok: false,
      code: 'invalid_json',
    });
  });

  it('accepts monotonic input per seat, keeps the last valid input and rejects stale seq', () => {
    const fake = fakeKernel({ finishAtTick: 100 });
    const match = new AuthoritativeMatch(baseOptions({ kernelFactory: fake.factory }));

    expect(match.acceptInput('guest-a', 2, { move: 1 }, 0)).toEqual({ ok: true, seat: 0, seq: 2 });
    expect(match.acceptInput('guest-a', 2, { move: -1 }, 0)).toEqual({
      ok: false,
      reason: 'stale_seq',
    });
    expect(match.acceptInput('guest-a', 1, { move: -1 }, 0)).toEqual({
      ok: false,
      reason: 'stale_seq',
    });
    expect(match.acceptInput('guest-b', 10, { move: -1, fire: true }, 0)).toEqual({
      ok: true,
      seat: 1,
      seq: 10,
    });
    expect(match.acceptInput('guest-c', 1, validInput, 0)).toEqual({
      ok: false,
      reason: 'not_seated',
    });
    expect(match.acceptInput('guest-a', 3, { move: 5 }, 0)).toEqual({
      ok: false,
      reason: 'invalid_input',
    });

    match.advance(STEP_MS);
    expect(fake.inputs.at(-1)).toEqual({ 0: { move: 1 }, 1: { move: -1, fire: true } });

    expect(match.acceptInput('guest-a', 3, { fire: true }, 0)).toEqual({ ok: true, seat: 0, seq: 3 });
    expect(match.acceptInput('guest-a', 4, { move: 0.5, jump: true }, 0)).toEqual({
      ok: true,
      seat: 0,
      seq: 4,
    });
    match.advance(STEP_MS);
    expect(fake.inputs.at(-1)).toEqual({
      0: { move: 0.5, jump: true },
      1: { move: -1, fire: true },
    });
    expect(match.stats.acceptedInputs).toBe(4);
    expect(match.stats.rejectedInputs).toBe(4);
  });

  it('rate-limits inputs per seat to ~60 Hz with a typed reason and counter, without losing the next valid seq', () => {
    expect(INPUT_RATE_PER_SECOND).toBe(60);
    const fake = fakeKernel({ finishAtTick: 1000 });
    const match = new AuthoritativeMatch(baseOptions({ kernelFactory: fake.factory }));
    const start = 1_000;

    for (let seq = 0; seq < 60; seq += 1) {
      expect(match.acceptInput('guest-a', seq, { move: 0.5 }, start)).toEqual({
        ok: true,
        seat: 0,
        seq,
      });
    }
    expect(match.acceptInput('guest-a', 60, { move: 0.5 }, start)).toEqual({
      ok: false,
      reason: 'rate_limited',
    });
    expect(match.stats.rateLimitedInputs).toBe(1);
    expect(match.stats.rejectedInputs).toBe(1);
    expect(match.stats.acceptedInputs).toBe(60);

    // The rejected seq was not consumed or recorded: it succeeds once a token refills.
    expect(match.acceptInput('guest-a', 60, { move: 0.5 }, start + 20)).toEqual({
      ok: true,
      seat: 0,
      seq: 60,
    });
    // Per-seat budget: the other seat still has its own tokens.
    expect(match.acceptInput('guest-b', 1, { fire: true }, start)).toEqual({
      ok: true,
      seat: 1,
      seq: 1,
    });
    // Invalid input does not spend a token and is typed as invalid_input.
    expect(match.acceptInput('guest-b', 2, { aimX: Number.NaN }, start)).toEqual({
      ok: false,
      reason: 'invalid_input',
    });
  });

  it('freezes the result on duel forfeit with a decisive winner and ignores subsequent ticks/input', () => {
    const fake = fakeKernel({ finishAtTick: 1000 });
    const match = new AuthoritativeMatch(baseOptions({ kernelFactory: fake.factory }));
    match.acceptInput('guest-a', 1, { move: 1 }, 0);
    match.advance(STEP_MS * 5);
    const forfeited = match.forfeit('guest-a');

    expect(forfeited).toMatchObject({
      matchId: 'match-test-1',
      roomId: 'room-test-1',
      mode: 'duel',
      rulesetVersion: '1',
      tick: 5,
      reason: 'forfeit',
      outcome: 'B',
      winnerPlayerIds: ['guest-b'],
    });
    expect(forfeited.finalSnapshot.tick).toBe(5);
    expect(match.finished).toBe(true);
    expect(match.result).toBe(forfeited);
    expect(match.forfeit('guest-a')).toBe(forfeited);
    expect(match.forfeit('guest-b')).toBe(forfeited);
    expect(match.advance(STEP_MS * 100)).toEqual({
      snapshots: [],
      ticksStepped: 0,
      finished: true,
      result: forfeited,
    });
    expect(match.tick).toBe(5);
    expect(match.acceptInput('guest-a', 2, { fire: true }, 20)).toEqual({
      ok: false,
      reason: 'match_finished',
    });
    expect(() => match.forfeit('guest-c')).not.toThrow();
    expect(match.result).toBe(forfeited);
  });

  it('rejects forfeit by a non-seated player and aborts siege without inventing a winner', () => {
    const fake = fakeKernel({ finishAtTick: 1000 });
    const siege = new AuthoritativeMatch(baseOptions({ mode: 'siege', kernelFactory: fake.factory }));
    expect(() => siege.forfeit('guest-c')).toThrow(RangeError);
    const aborted = siege.abort('participant_left');
    expect(aborted).toMatchObject({
      mode: 'siege',
      reason: 'aborted',
      outcome: 'annulled',
      winnerPlayerIds: [],
    });
    expect(siege.finished).toBe(true);
    expect(siege.acceptInput('guest-a', 1, { fire: true }, 0)).toEqual({
      ok: false,
      reason: 'match_finished',
    });
  });
});

describe('ServerMatchRuntime: deterministic kernel result to idempotent rating', () => {
  it('maps fake-kernel score finishes to duel/siege outcomes and passes the exact config', () => {
    const duelFake = fakeKernel({ finishAtTick: 2, finalScore: [3, 1] });
    const duel = new AuthoritativeMatch(baseOptions({ kernelMatchId: 123, kernelFactory: duelFake.factory }));
    duel.advance(STEP_MS * 2);
    expect(resultOf(duel)).toMatchObject({ reason: 'completed', outcome: 'A', winnerPlayerIds: ['guest-a'] });

    const siegeWinFake = fakeKernel({ finishAtTick: 2, finalScore: [5, 0] });
    const siegeWin = new AuthoritativeMatch(
      baseOptions({
        mode: 'siege',
        humanPlayerIds: ['guest-a', 'guest-b'],
        kernelFactory: siegeWinFake.factory,
      }),
    );
    siegeWin.advance(STEP_MS * 2);
    expect(resultOf(siegeWin)).toMatchObject({
      reason: 'completed',
      outcome: 'A',
      winnerPlayerIds: ['guest-a', 'guest-b'],
    });

    const siegeLossFake = fakeKernel({ finishAtTick: 2, finalScore: [1, 5] });
    const siegeLoss = new AuthoritativeMatch(
      baseOptions({ mode: 'siege', kernelFactory: siegeLossFake.factory }),
    );
    siegeLoss.advance(STEP_MS * 2);
    expect(resultOf(siegeLoss)).toMatchObject({
      reason: 'completed',
      outcome: 'B',
      winnerPlayerIds: [],
    });
  });

  it('applies a decisive duel rating exactly once and caches the outcome on repeat calls', async () => {
    const inner = await registeredRepo();
    const repo = new CountingRatingRepository(inner);
    const fake = fakeKernel({ finishAtTick: 2, finalScore: [2, 0] });
    const match = new AuthoritativeMatch(baseOptions({ kernelFactory: fake.factory }));
    const runtime = new ServerMatchRuntime({ match, ratingRepository: repo });
    match.advance(STEP_MS * 2);

    const first = await runtime.finalizeRating();
    const second = await runtime.finalizeRating();

    expect(first).toEqual({
      status: 'applied',
      deltas: [
        {
          playerId: 'guest-a',
          ratingBefore: 1000,
          ratingAfter: 1016,
          delta: 16,
          matchesPlayedBefore: 0,
          matchesPlayedAfter: 1,
          tierId: 'operator',
          tierName: 'Оператор',
        },
        {
          playerId: 'guest-b',
          ratingBefore: 1000,
          ratingAfter: 984,
          delta: -16,
          matchesPlayedBefore: 0,
          matchesPlayedAfter: 1,
          tierId: 'operator',
          tierName: 'Оператор',
        },
      ],
    });
    expect(second).toBe(first);
    expect(repo.calls).toBe(1);
    expect(await inner.getPlayer('guest-a')).toEqual({ rating: 1016, matchesPlayed: 1 });
    expect(await inner.getPlayer('guest-b')).toEqual({ rating: 984, matchesPlayed: 1 });
    const record = await inner.getMatch('match-test-1');
    expect(record).toMatchObject({
      matchId: 'match-test-1',
      rulesetVersion: '1',
      playerA: 'guest-a',
      playerB: 'guest-b',
      outcome: 'A',
      ratingApplied: true,
    });
    expect(typeof record?.rulesetVersion).toBe('string');
  });

  it('retries the same matchId after a lost repository response and gets a duplicate, not a double charge', async () => {
    const inner = await registeredRepo();
    const repo = new ScriptedRatingRepository(inner, ['throw-after']);
    const fake = fakeKernel({ finishAtTick: 1, finalScore: [1, 0] });
    const match = new AuthoritativeMatch(baseOptions({ kernelFactory: fake.factory }));
    match.advance(STEP_MS);
    const runtime = new ServerMatchRuntime({ match, ratingRepository: repo, maxRatingAttempts: 3 });

    const outcome = await runtime.finalizeRating();

    expect(outcome.status).toBe('duplicate');
    expect(outcome.deltas).toHaveLength(2);
    expect(outcome.deltas[0]).toMatchObject({ playerId: 'guest-a', delta: 16, ratingAfter: 1016 });
    expect(repo.calls).toBe(2);
    expect(await inner.getPlayer('guest-a')).toEqual({ rating: 1016, matchesPlayed: 1 });
    expect(await inner.getPlayer('guest-b')).toEqual({ rating: 984, matchesPlayed: 1 });
  });

  it('returns failed with no invented deltas after exhausting retries, and can retry later', async () => {
    const inner = await registeredRepo();
    const repo = new ScriptedRatingRepository(inner, ['throw-before', 'throw-before', 'pass']);
    const fake = fakeKernel({ finishAtTick: 1, finalScore: [1, 0] });
    const match = new AuthoritativeMatch(baseOptions({ kernelFactory: fake.factory }));
    match.advance(STEP_MS);
    const runtime = new ServerMatchRuntime({ match, ratingRepository: repo, maxRatingAttempts: 2 });

    const failed = await runtime.finalizeRating();
    expect(failed).toEqual({ status: 'failed', deltas: [] });
    expect(repo.calls).toBe(2);
    expect(await inner.getPlayer('guest-a')).toEqual({ rating: 1000, matchesPlayed: 0 });
    expect(await inner.getMatch('match-test-1')).toBeNull();

    const retried = await runtime.finalizeRating();
    expect(retried.status).toBe('applied');
    expect(repo.calls).toBe(3);
    expect(await inner.getPlayer('guest-a')).toEqual({ rating: 1016, matchesPlayed: 1 });
    expect(await runtime.finalizeRating()).toBe(retried);
    expect(repo.calls).toBe(3);
  });

  it('submits a rated draw with zero deltas and leaves both ratings unchanged', async () => {
    const inner = await registeredRepo();
    const repo = new CountingRatingRepository(inner);
    const match = new AuthoritativeMatch(baseOptions({ modifiers: { seconds: 1 } }));
    const runtime = new ServerMatchRuntime({ match, ratingRepository: repo });
    match.advance(STEP_MS * 180);
    expect(resultOf(match).outcome).toBe('draw');

    const outcome = await runtime.finalizeRating();

    expect(outcome.status).toBe('applied');
    expect(outcome.deltas).toHaveLength(2);
    for (const delta of outcome.deltas) {
      expect(delta).toMatchObject({
        ratingBefore: 1000,
        ratingAfter: 1000,
        delta: 0,
        matchesPlayedBefore: 0,
        matchesPlayedAfter: 0,
      });
    }
    const record = await inner.getMatch('match-test-1');
    expect(record).toMatchObject({ outcome: 'draw', ratingApplied: false });
    expect(await inner.getPlayer('guest-a')).toEqual({ rating: 1000, matchesPlayed: 0 });
    expect(await inner.getPlayer('guest-b')).toEqual({ rating: 1000, matchesPlayed: 0 });
  });

  it('applies a duel forfeit win to the remaining player', async () => {
    const inner = await registeredRepo();
    const repo = new CountingRatingRepository(inner);
    const fake = fakeKernel({ finishAtTick: 1000 });
    const match = new AuthoritativeMatch(baseOptions({ kernelFactory: fake.factory }));
    match.advance(STEP_MS * 4);
    const runtime = new ServerMatchRuntime({ match, ratingRepository: repo });

    const forfeit = match.forfeit('guest-b');
    expect(forfeit).toMatchObject({ reason: 'forfeit', outcome: 'A', winnerPlayerIds: ['guest-a'] });
    const outcome = await runtime.finalizeRating();

    expect(outcome.status).toBe('applied');
    expect(outcome.deltas[0]).toMatchObject({ playerId: 'guest-a', delta: 16, ratingAfter: 1016 });
    expect(outcome.deltas[1]).toMatchObject({ playerId: 'guest-b', delta: -16, ratingAfter: 984 });
    expect(await inner.getMatch('match-test-1')).toMatchObject({
      outcome: 'A',
      ratingApplied: true,
    });
    expect(repo.calls).toBe(1);
  });

  it('finishes a real two-human siege with bots without touching the rating repository', async () => {
    const inner = await registeredRepo();
    const repo = new CountingRatingRepository(inner);
    const match = new AuthoritativeMatch(
      baseOptions({
        mode: 'siege',
        humanPlayerIds: ['guest-a', 'guest-b'],
        modifiers: { seconds: 1 },
      }),
    );
    const runtime = new ServerMatchRuntime({ match, ratingRepository: repo });
    const batch = match.advance(STEP_MS * 180);

    expect(batch.finished).toBe(true);
    const result = resultOf(match);
    expect(result.mode).toBe('siege');
    expect(result.reason).toBe('completed');
    expect(result.outcome).toBe('B');
    expect(result.winnerPlayerIds).toEqual([]);
    expect(result.finalSnapshot.finished).toBe(true);
    expect(result.finalSnapshot.score).toEqual([0, 5]);

    const outcome = await runtime.finalizeRating();
    expect(outcome).toEqual({ status: 'not_applicable', deltas: [] });
    expect(repo.calls).toBe(0);
    expect(await inner.getMatch('match-test-1')).toBeNull();
    expect(await inner.getPlayer('guest-a')).toEqual({ rating: 1000, matchesPlayed: 0 });
    expect(await inner.getPlayer('guest-b')).toEqual({ rating: 1000, matchesPlayed: 0 });
  });

  it('returns not_applicable for siege wins and aborted matches without calling the rating repository', async () => {
    const inner = await registeredRepo();
    const repo = new CountingRatingRepository(inner);
    const winFake = fakeKernel({ finishAtTick: 2, finalScore: [5, 0] });
    const winMatch = new AuthoritativeMatch(baseOptions({ mode: 'siege', kernelFactory: winFake.factory }));
    winMatch.advance(STEP_MS * 2);
    const winRuntime = new ServerMatchRuntime({ match: winMatch, ratingRepository: repo });
    expect(await winRuntime.finalizeRating()).toEqual({ status: 'not_applicable', deltas: [] });

    const abortMatch = new AuthoritativeMatch(
      baseOptions({ kernelFactory: fakeKernel({ finishAtTick: 100 }).factory }),
    );
    abortMatch.advance(STEP_MS);
    abortMatch.abort('participant_left');
    const abortRuntime = new ServerMatchRuntime({ match: abortMatch, ratingRepository: repo });
    expect(await abortRuntime.finalizeRating()).toEqual({ status: 'not_applicable', deltas: [] });
    expect(repo.calls).toBe(0);
  });

  it('rejects finalize before the match is finished and invalid maxRatingAttempts', async () => {
    const inner = await registeredRepo();
    const repo = new CountingRatingRepository(inner);
    const match = new AuthoritativeMatch(
      baseOptions({ kernelFactory: fakeKernel({ finishAtTick: 2 }).factory }),
    );
    expect(() => new ServerMatchRuntime({ match, ratingRepository: repo, maxRatingAttempts: 0 })).toThrow(
      RangeError,
    );
    const runtime = new ServerMatchRuntime({ match, ratingRepository: repo });
    await expect(runtime.finalizeRating()).rejects.toThrow(/not finished/i);
    expect(repo.calls).toBe(0);
  });
});

describe('AuthoritativeMatch: reconnect input suspension and replay checkpoint', () => {
  it('suspends a disconnected seat to neutral input and resumes it with nextSeq 1', () => {
    const fake = fakeKernel({ finishAtTick: 100 });
    const match = new AuthoritativeMatch(baseOptions({ kernelFactory: fake.factory }));
    expect(match.acceptInput('guest-a', 5, { move: 1 }, 0)).toEqual({ ok: true, seat: 0, seq: 5 });
    expect(match.acceptInput('guest-b', 2, { move: -1 }, 0)).toEqual({ ok: true, seat: 1, seq: 2 });
    match.advance(STEP_MS);
    expect(fake.inputs.at(-1)).toEqual({ 0: { move: 1 }, 1: { move: -1 } });

    expect(match.suspendSeat('guest-a')).toBe(true);
    expect(match.suspendSeat('guest-c')).toBe(false);
    expect(match.isSeatSuspended('guest-a')).toBe(true);
    expect(match.acceptInput('guest-a', 6, { move: 1 }, 1000)).toEqual({
      ok: false,
      reason: 'seat_suspended',
    });
    match.advance(STEP_MS);
    expect(fake.inputs.at(-1)).toEqual({ 1: { move: -1 } });

    expect(match.resumeSeat('guest-a')).toBe(1);
    expect(match.isSeatSuspended('guest-a')).toBe(false);
    // The old sequence is reset: nextSeq is 1, so seq 0 is stale and seq 1 is accepted.
    expect(match.acceptInput('guest-a', 0, { move: 1 }, 2000)).toEqual({
      ok: false,
      reason: 'stale_seq',
    });
    expect(match.acceptInput('guest-a', 1, { fire: true }, 2000)).toEqual({
      ok: true,
      seat: 0,
      seq: 1,
    });
    match.advance(STEP_MS);
    expect(fake.inputs.at(-1)).toEqual({ 0: { fire: true }, 1: { move: -1 } });
  });

  it('rebuilds the live kernel from exportReplay via restoreMatchKernel without diverging', () => {
    const options = baseOptions({ seed: 7, modifiers: { seconds: 5 } });
    const restored = new AuthoritativeMatch(options);
    const control = new AuthoritativeMatch(options);
    const initial = control.snapshot();
    const seat0 = initial.fighters[0];
    if (seat0 === undefined) throw new Error('missing fighter');
    for (const match of [restored, control]) {
      expect(
        match.acceptInput('guest-a', 1, { move: 1, aimX: seat0.x + 250, aimY: seat0.y - 20, fire: true }, 0)
          .ok,
      ).toBe(true);
      match.advance(STEP_MS * 24);
    }
    const before = restored.snapshot();
    expect(restored.exportReplay().tick).toBe(24);

    const rebuilt = restored.restoreFromReplay();

    expect(rebuilt).toEqual(before);
    expect(restored.snapshot()).toEqual(before);
    restored.advance(STEP_MS * 36);
    control.advance(STEP_MS * 36);
    expect(restored.snapshot()).toEqual(control.snapshot());
    expect(restored.exportReplay()).toEqual(control.exportReplay());
    expect(restored.tick).toBe(60);
  });

  it('rejects resume after finish and replay checkpoint restore of a finished match', () => {
    const match = new AuthoritativeMatch(baseOptions({ modifiers: { seconds: 1 } }));
    match.advance(STEP_MS * 180);
    expect(match.finished).toBe(true);
    expect(() => match.resumeSeat('guest-a')).toThrow();
    expect(() => match.restoreFromReplay()).toThrow();
    expect(match.suspendSeat('guest-a')).toBe(false);
  });
});

describe('AuthoritativeMatch: prediction metadata contract', () => {
  it('exposes the actual normalized kernel config used by the match', () => {
    const duel = new AuthoritativeMatch(
      baseOptions({
        seed: 0x1_0000_0007,
        kernelMatchId: 77,
        hero: 2,
        levelId: 'ridge',
        modifiers: { seconds: 5, limit: 2 },
      }),
    );
    expect(duel.simulationConfig).toEqual({
      seed: 7,
      matchId: 77,
      hero: 2,
      mode: 'duel',
      levelId: 'ridge',
      humans: [{ index: 0 }, { index: 1 }],
      modifiers: { seconds: 5, limit: 2 },
    });
    const siege = new AuthoritativeMatch(
      baseOptions({
        mode: 'siege',
        humanPlayerIds: ['guest-a', 'guest-b', 'guest-c'],
        seed: 9,
        kernelMatchId: 43,
        hero: 1,
      }),
    );
    expect(siege.simulationConfig).toMatchObject({
      seed: 9,
      matchId: 43,
      hero: 1,
      mode: 'survival',
      levelId: 'ridge',
      humans: [{ index: 0 }, { index: 1 }, { index: 2 }],
    });
    const fake = fakeKernel({ finishAtTick: 100 });
    const fakeMatch = new AuthoritativeMatch(
      baseOptions({ kernelFactory: fake.factory, modifiers: { seconds: 2 } }),
    );
    expect(fakeMatch.simulationConfig).toEqual(fake.configs[0]);
    expect(fakeMatch.simulationConfig).toMatchObject({ seed: 7, modifiers: { seconds: 2 } });
  });

  it('tracks only accepted positive input seq per seat across snapshots, rejection, suspend and resume', () => {
    const match = new AuthoritativeMatch(baseOptions({ modifiers: { seconds: 5 } }));
    expect(match.ackedInputSeq).toEqual({});
    const first = match.advance(STEP_MS * 12);
    expect(first.snapshots).toHaveLength(1);
    expect(first.snapshots[0]?.ackedInputSeq).toEqual({});
    expect(first.snapshots[0]?.ackedInputSeq).not.toBe(match.ackedInputSeq);
    expect(Object.isFrozen(match.ackedInputSeq)).toBe(true);

    expect(match.acceptInput('guest-a', 5, { move: 1 }, 0)).toMatchObject({ ok: true, seat: 0, seq: 5 });
    expect(match.ackedInputSeq).toEqual({ '0': 5 });
    expect(match.acceptInput('guest-b', 2, { move: -1 }, 0)).toMatchObject({ ok: true, seat: 1, seq: 2 });
    expect(match.ackedInputSeq).toEqual({ '0': 5, '1': 2 });

    expect(match.acceptInput('guest-a', 4, { move: -1 }, 0)).toEqual({ ok: false, reason: 'stale_seq' });
    expect(match.acceptInput('guest-a', 6, { move: 5 }, 0)).toEqual({ ok: false, reason: 'invalid_input' });
    expect(match.ackedInputSeq).toEqual({ '0': 5, '1': 2 });
    expect(match.advance(STEP_MS).snapshots).toEqual([]);
    const secondBatch = match.advance(STEP_MS * 11);
    expect(secondBatch.snapshots).toHaveLength(1);
    expect(secondBatch.snapshots[0]?.ackedInputSeq).toEqual({ '0': 5, '1': 2 });

    expect(match.acceptInput('guest-a', 6, { move: 0.5 }, 10)).toMatchObject({ ok: true, seq: 6 });
    expect(match.ackedInputSeq).toEqual({ '0': 6, '1': 2 });
    expect(match.suspendSeat('guest-a')).toBe(true);
    expect(match.ackedInputSeq).toEqual({ '0': 6, '1': 2 });

    expect(match.resumeSeat('guest-a')).toBe(1);
    expect(match.ackedInputSeq).toEqual({ '1': 2 });
    const afterResume = match.advance(STEP_MS * 12);
    expect(afterResume.snapshots.at(-1)?.ackedInputSeq).toEqual({ '1': 2 });
    expect(match.acceptInput('guest-a', 0, { move: 1 }, 20)).toEqual({ ok: false, reason: 'stale_seq' });
    expect(match.ackedInputSeq).toEqual({ '1': 2 });
    expect(match.acceptInput('guest-a', 1, { move: 1 }, 20)).toMatchObject({ ok: true, seq: 1 });
    expect(match.ackedInputSeq).toEqual({ '0': 1, '1': 2 });
    expect(match.acceptInput('guest-a', 1, { move: -1 }, 20)).toEqual({ ok: false, reason: 'stale_seq' });
    expect(match.ackedInputSeq).toEqual({ '0': 1, '1': 2 });
    const afterFirstNewInput = match.advance(STEP_MS * 12);
    expect(afterFirstNewInput.snapshots.at(-1)?.ackedInputSeq).toEqual({ '0': 1, '1': 2 });
  });
});
