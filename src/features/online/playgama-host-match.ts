/**
 * Pure host-authoritative match engine for Playgama rooms. It wraps the same
 * deterministic MatchKernel as local/offline play and the own-server runtime,
 * but owns no timers, sockets, storage or SDK objects. The session supplies a
 * rate-limit clock and a kernel factory (the real `createMatchKernel` by
 * default), drives `advanceMs`/`advanceTicks`, and relays the plain snapshots.
 */
import {
  createMatchKernel,
  type KernelSnapshot,
  type MatchKernel,
  type MatchKernelConfig,
  type SeatInput,
} from '../battle/kernel/match-kernel';
import { calculateRatedMatch } from '../rating/rating';
import type { MatchOutcome, RatingProposal } from '../rating/rating';
import {
  PLAYGAMA_INPUT_BURST,
  PLAYGAMA_INPUT_RATE_PER_SECOND,
  PLAYGAMA_MATCH_TICK_RATE,
  PLAYGAMA_MAX_SNAPSHOT_EVERY_TICKS,
  PLAYGAMA_MIN_SNAPSHOT_EVERY_TICKS,
  PLAYGAMA_PROTOCOL_VERSION,
  PLAYGAMA_SNAPSHOT_EVERY_TICKS,
  PLAYGAMA_GAME_ID,
  PLAYGAMA_RULESET_VERSION,
  normalizePlaygamaSeatInput,
  PLAYGAMA_MAX_PLAYERS_BY_MODE,
} from './playgama-room-protocol';
import type {
  PlaygamaInputClass,
  PlaygamaMatchEndRating,
  PlaygamaMatchMode,
  PlaygamaRatedStart,
  PlaygamaSeatAssignment,
  PlaygamaSnapshotEveryTicks,
  PlaygamaSnapshotPayload,
} from './playgama-room-protocol';
import { hasPlaygamaControlCharacters } from './playgama-multiplayer-port';

export type { PlaygamaSeatAssignment } from './playgama-room-protocol';

const STEP_MS = 1000 / PLAYGAMA_MATCH_TICK_RATE;
const STEP_EPSILON = 1e-9;
const DEFAULT_MAX_TICKS_PER_ADVANCE = 1_000_000;
const MATCH_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/;
const LEVEL_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

export type PlaygamaHostEndReason = 'completed' | 'forfeit' | 'aborted';

export interface PlaygamaHostMatchOptions {
  readonly matchId: string;
  readonly roomId: string;
  readonly mode: PlaygamaMatchMode;
  readonly inputClass: PlaygamaInputClass;
  readonly seed: number;
  readonly levelId: string;
  /** Human seats in order: seat 0 is the host. Duel requires exactly 2, siege 1..4. */
  readonly seats: readonly PlaygamaSeatAssignment[];
  /** Empty seats filled by bots after the humans (siege only). */
  readonly botSeats: readonly number[];
  /** Starting RatingPlayer pair for a rated duel; ignored for siege. */
  readonly rating: PlaygamaRatedStart | null;
  /** Injectable clock used only by the per-seat input token bucket. */
  readonly now: () => number;
  readonly tickRate?: typeof PLAYGAMA_MATCH_TICK_RATE;
  readonly snapshotEveryTicks?: number;
  readonly inputRatePerSecond?: number;
  readonly inputBurst?: number;
  readonly kernelFactory?: (config: MatchKernelConfig) => MatchKernel;
  readonly kernelMatchId?: number;
  readonly modifiers?: MatchKernelConfig['modifiers'];
  readonly hero?: number;
}

export interface PlaygamaHostMatchResult {
  readonly matchId: string;
  readonly roomId: string;
  readonly mode: PlaygamaMatchMode;
  readonly rulesetVersion: typeof PLAYGAMA_RULESET_VERSION;
  readonly reason: PlaygamaHostEndReason;
  /**
   * Duel: `A` seat0 wins, `B` seat1 wins, `draw`. Siege: `A` humans win,
   * `B` enemy bots win, `draw`. Aborted always yields `annulled`.
   */
  readonly outcome: MatchOutcome;
  readonly winnerPlayerIds: readonly string[];
  readonly score: readonly number[];
  readonly tick: number;
  readonly finalSnapshot: KernelSnapshot;
  readonly rating: PlaygamaMatchEndRating | null;
}

export interface PlaygamaHostAdvanceBatch {
  readonly snapshots: readonly PlaygamaSnapshotPayload[];
  readonly ticksStepped: number;
  readonly finished: boolean;
  readonly result: PlaygamaHostMatchResult | null;
}

export type PlaygamaInputRejectionReason =
  'not_seated' | 'invalid_input' | 'stale_seq' | 'rate_limited' | 'match_finished';

export type PlaygamaInputAcceptance =
  | { readonly ok: true; readonly seat: number; readonly seq: number }
  | { readonly ok: false; readonly reason: PlaygamaInputRejectionReason };

export interface PlaygamaInputStats {
  readonly acceptedInputs: number;
  readonly rejectedInputs: number;
  readonly rateLimitedInputs: number;
}

interface InputBucket {
  tokens: number;
  lastRefillMs: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export class PlaygamaHostMatch {
  readonly matchId: string;
  readonly roomId: string;
  readonly mode: PlaygamaMatchMode;
  readonly inputClass: PlaygamaInputClass;
  readonly seed: number;
  readonly levelId: string;
  readonly seats: readonly PlaygamaSeatAssignment[];
  readonly botSeats: readonly number[];
  readonly rating: PlaygamaRatedStart | null;
  readonly tickRate = PLAYGAMA_MATCH_TICK_RATE;
  readonly snapshotEveryTicks: PlaygamaSnapshotEveryTicks;
  readonly inputRatePerSecond: number;
  readonly inputBurst: number;

  private readonly now: () => number;
  private readonly kernel: MatchKernel;
  private readonly seatByPlayer = new Map<string, number>();
  private readonly playerBySeat = new Map<number, string>();
  private readonly lastSeqBySeat = new Map<number, number>();
  private readonly latestInputBySeat = new Map<number, SeatInput>();
  private readonly inputBuckets = new Map<number, InputBucket>();
  private readonly inputStats = { acceptedInputs: 0, rejectedInputs: 0, rateLimitedInputs: 0 };
  private accumulatorMs = 0;
  private snapshotSeq = 0;
  private lastSnapshotTick = -1;
  private frozenResult: PlaygamaHostMatchResult | null = null;

  constructor(options: PlaygamaHostMatchOptions) {
    if (!isRecord(options)) throw new TypeError('PlaygamaHostMatch options must be an object');
    if (typeof options.matchId !== 'string' || !MATCH_ID_PATTERN.test(options.matchId)) {
      throw new RangeError('matchId must be a 1..64 character safe ASCII id');
    }
    if (
      typeof options.roomId !== 'string' ||
      options.roomId.length === 0 ||
      options.roomId.length > 128 ||
      options.roomId.trim().length === 0 ||
      hasPlaygamaControlCharacters(options.roomId)
    ) {
      throw new RangeError('roomId must be a non-empty printable id');
    }
    if (options.mode !== 'duel' && options.mode !== 'siege') {
      throw new RangeError('mode must be "duel" or "siege"');
    }
    if (options.inputClass !== 'keyboard_mouse' && options.inputClass !== 'touch') {
      throw new RangeError('inputClass must be "keyboard_mouse" or "touch"');
    }
    if (typeof options.seed !== 'number' || !Number.isFinite(options.seed)) {
      throw new RangeError('seed must be a finite number');
    }
    if (typeof options.levelId !== 'string' || !LEVEL_ID_PATTERN.test(options.levelId)) {
      throw new RangeError('levelId must be a safe non-empty level id');
    }
    const maxPlayers = PLAYGAMA_MAX_PLAYERS_BY_MODE[options.mode];
    if (!Array.isArray(options.seats)) throw new TypeError('seats must be an array');
    if (options.mode === 'duel' && options.seats.length !== 2) {
      throw new RangeError('duel requires exactly two human seats');
    }
    if (options.mode === 'siege' && (options.seats.length < 1 || options.seats.length > maxPlayers)) {
      throw new RangeError('siege requires between one and four human seats');
    }
    const seenPlayers = new Set<string>();
    const seats: PlaygamaSeatAssignment[] = [];
    for (const [index, seat] of options.seats.entries()) {
      if (
        !isRecord(seat) ||
        seat.seat !== index ||
        typeof seat.playerId !== 'string' ||
        seat.playerId.length === 0 ||
        seat.playerId.length > 128 ||
        typeof seat.name !== 'string' ||
        seat.name.length > 32 ||
        hasPlaygamaControlCharacters(seat.name) ||
        seenPlayers.has(seat.playerId)
      ) {
        throw new RangeError('seats must be sequential, distinct and valid');
      }
      seenPlayers.add(seat.playerId);
      seats.push(Object.freeze({ playerId: seat.playerId, seat: index, name: seat.name }));
    }
    if (!Array.isArray(options.botSeats)) throw new TypeError('botSeats must be an array');
    const expectedBotSeats = maxPlayers - seats.length;
    if (options.botSeats.length !== expectedBotSeats) {
      throw new RangeError('botSeats must contain every free seat after the humans');
    }
    const validatedBotSeats: number[] = [];
    for (const [index, botSeat] of options.botSeats.entries()) {
      if (botSeat !== seats.length + index) {
        throw new RangeError('botSeats must be sequential seats after the human seats');
      }
      validatedBotSeats.push(seats.length + index);
    }
    let rating: PlaygamaRatedStart | null = null;
    if (options.mode === 'duel' && options.rating !== null && options.rating !== undefined) {
      const source: unknown = options.rating;
      if (!isRecord(source) || !isRecord(source.a) || !isRecord(source.b)) {
        throw new RangeError('rating must contain starting players a and b');
      }
      rating = {
        a: { rating: source.a.rating as number, matchesPlayed: source.a.matchesPlayed as number },
        b: { rating: source.b.rating as number, matchesPlayed: source.b.matchesPlayed as number },
      };
    }
    if (options.tickRate !== undefined && options.tickRate !== PLAYGAMA_MATCH_TICK_RATE) {
      throw new RangeError('tickRate must be 180');
    }
    const snapshotEveryTicks = options.snapshotEveryTicks ?? PLAYGAMA_SNAPSHOT_EVERY_TICKS;
    if (
      !Number.isSafeInteger(snapshotEveryTicks) ||
      snapshotEveryTicks < PLAYGAMA_MIN_SNAPSHOT_EVERY_TICKS ||
      snapshotEveryTicks > PLAYGAMA_MAX_SNAPSHOT_EVERY_TICKS
    ) {
      throw new RangeError('snapshotEveryTicks must be an integer between 12 and 18 (10-15 Hz)');
    }
    const inputRatePerSecond = options.inputRatePerSecond ?? PLAYGAMA_INPUT_RATE_PER_SECOND;
    if (
      typeof inputRatePerSecond !== 'number' ||
      !Number.isFinite(inputRatePerSecond) ||
      inputRatePerSecond <= 0 ||
      inputRatePerSecond > PLAYGAMA_INPUT_RATE_PER_SECOND
    ) {
      throw new RangeError('inputRatePerSecond must be in (0, 60]');
    }
    const inputBurst = options.inputBurst ?? PLAYGAMA_INPUT_BURST;
    if (!Number.isSafeInteger(inputBurst) || inputBurst <= 0 || inputBurst > 600) {
      throw new RangeError('inputBurst must be a positive integer');
    }
    const kernelMatchId = options.kernelMatchId ?? 1;
    if (!Number.isSafeInteger(kernelMatchId) || kernelMatchId < 0) {
      throw new RangeError('kernelMatchId must be a non-negative safe integer');
    }
    const hero = options.hero ?? 0;
    if (!Number.isSafeInteger(hero) || hero < 0 || hero > 3) {
      throw new RangeError('hero must be an integer in 0..3');
    }
    if (typeof options.now !== 'function') throw new TypeError('now must be a function');
    if (options.kernelFactory !== undefined && typeof options.kernelFactory !== 'function') {
      throw new TypeError('kernelFactory must be a function');
    }

    this.matchId = options.matchId;
    this.roomId = options.roomId;
    this.mode = options.mode;
    this.inputClass = options.inputClass;
    this.seed = options.seed;
    this.levelId = options.levelId;
    this.seats = Object.freeze(seats);
    this.botSeats = Object.freeze(validatedBotSeats);
    this.rating =
      rating === null
        ? null
        : Object.freeze({
            a: Object.freeze({ ...rating.a }),
            b: Object.freeze({ ...rating.b }),
          });
    this.snapshotEveryTicks = snapshotEveryTicks as PlaygamaSnapshotEveryTicks;
    this.inputRatePerSecond = inputRatePerSecond;
    this.inputBurst = inputBurst;
    this.now = options.now;
    for (const seat of this.seats) {
      this.seatByPlayer.set(seat.playerId, seat.seat);
      this.playerBySeat.set(seat.seat, seat.playerId);
    }
    const config: MatchKernelConfig = {
      seed: options.seed,
      matchId: kernelMatchId,
      mode: options.mode === 'duel' ? 'duel' : 'survival',
      levelId: options.levelId,
      hero,
      humans: this.seats.map((seat) => ({ index: seat.seat, callsign: seat.name })),
      ...(options.modifiers !== undefined ? { modifiers: options.modifiers } : {}),
    };
    this.kernel = (options.kernelFactory ?? createMatchKernel)(config);
  }

  get tick(): number {
    return this.kernel.tick;
  }

  get finished(): boolean {
    return this.frozenResult !== null;
  }

  get result(): PlaygamaHostMatchResult | null {
    return this.frozenResult;
  }

  get stats(): PlaygamaInputStats {
    return { ...this.inputStats };
  }

  seatForPlayer(playerId: string): number | null {
    return this.seatByPlayer.get(playerId) ?? null;
  }

  playerForSeat(seat: number): string | null {
    return this.playerBySeat.get(seat) ?? null;
  }

  snapshot(): KernelSnapshot {
    return this.kernel.snapshot();
  }

  /**
   * Accepts the last valid input for the sender's own seat. Rejections never
   * replace the stored input or consume the sequence number.
   */
  acceptInput(playerId: string, seq: number, input: unknown): PlaygamaInputAcceptance {
    if (this.frozenResult !== null || this.kernel.finished) {
      this.inputStats.rejectedInputs += 1;
      return { ok: false, reason: 'match_finished' };
    }
    const now = this.now();
    if (typeof now !== 'number' || !Number.isFinite(now)) {
      throw new RangeError('now() must return a finite number');
    }
    const seat = this.seatByPlayer.get(playerId);
    if (seat === undefined) {
      this.inputStats.rejectedInputs += 1;
      return { ok: false, reason: 'not_seated' };
    }
    if (!Number.isSafeInteger(seq) || seq < 0) {
      this.inputStats.rejectedInputs += 1;
      return { ok: false, reason: 'invalid_input' };
    }
    const validated = normalizePlaygamaSeatInput(input);
    if (!validated.ok) {
      this.inputStats.rejectedInputs += 1;
      return { ok: false, reason: 'invalid_input' };
    }
    const lastSeq = this.lastSeqBySeat.get(seat) ?? -1;
    if (seq <= lastSeq) {
      this.inputStats.rejectedInputs += 1;
      return { ok: false, reason: 'stale_seq' };
    }
    let bucket = this.inputBuckets.get(seat);
    if (bucket === undefined) {
      bucket = { tokens: this.inputBurst, lastRefillMs: now };
      this.inputBuckets.set(seat, bucket);
    }
    const elapsedMs = now - bucket.lastRefillMs;
    if (elapsedMs > 0) {
      bucket.tokens = Math.min(this.inputBurst, bucket.tokens + (elapsedMs / 1000) * this.inputRatePerSecond);
      bucket.lastRefillMs = now;
    }
    if (bucket.tokens < 1) {
      this.inputStats.rateLimitedInputs += 1;
      this.inputStats.rejectedInputs += 1;
      return { ok: false, reason: 'rate_limited' };
    }
    bucket.tokens -= 1;
    this.lastSeqBySeat.set(seat, seq);
    this.latestInputBySeat.set(seat, validated.input);
    this.inputStats.acceptedInputs += 1;
    return { ok: true, seat, seq };
  }

  /**
   * Advances by an exact number of fixed 1/180 s ticks (manual/test driver).
   * Surplus real-time accumulator is discarded so deterministic stepping is
   * not skewed by an earlier `advanceMs` call.
   */
  advanceTicks(ticks: number): PlaygamaHostAdvanceBatch {
    if (!Number.isSafeInteger(ticks) || ticks < 0) {
      throw new RangeError('ticks must be a non-negative safe integer');
    }
    this.accumulatorMs = 0;
    return this.runSteps(ticks);
  }

  /**
   * Accumulator driver for production timers: `deltaMs` elapsed, stepping
   * fixed 1/180 s ticks. Backlog beyond `maxTicks` is dropped to avoid a
   * catch-up spiral.
   */
  advanceMs(deltaMs: number, maxTicks = DEFAULT_MAX_TICKS_PER_ADVANCE): PlaygamaHostAdvanceBatch {
    if (typeof deltaMs !== 'number' || !Number.isFinite(deltaMs) || deltaMs < 0) {
      throw new RangeError('deltaMs must be a finite non-negative number');
    }
    if (!Number.isSafeInteger(maxTicks) || maxTicks < 0) {
      throw new RangeError('maxTicks must be a non-negative safe integer');
    }
    if (this.frozenResult !== null) {
      return { snapshots: [], ticksStepped: 0, finished: true, result: this.frozenResult };
    }
    if (this.kernel.finished) {
      this.freezeNaturalResult();
      return {
        snapshots: [],
        ticksStepped: 0,
        finished: true,
        result: this.frozenResult,
      };
    }
    this.accumulatorMs += deltaMs;
    const desiredSteps = Math.floor((this.accumulatorMs + STEP_EPSILON) / STEP_MS);
    let steps = desiredSteps;
    if (desiredSteps > maxTicks) {
      steps = maxTicks;
      this.accumulatorMs = 0;
    } else {
      this.accumulatorMs = Math.max(0, this.accumulatorMs - steps * STEP_MS);
    }
    return this.runSteps(steps);
  }

  /** Duel: remaining seat wins by forfeit. Siege: aborts without rating. */
  forfeit(playerId: string): PlaygamaHostMatchResult {
    if (this.frozenResult !== null) return this.frozenResult;
    if (this.kernel.finished) {
      this.freezeNaturalResult();
      if (this.frozenResult !== null) return this.frozenResult;
    }
    const seat = this.seatByPlayer.get(playerId);
    if (seat === undefined) throw new RangeError('Player is not seated in this match');
    if (this.mode === 'siege') return this.abort();
    const winnerSeat = seat === 0 ? 1 : 0;
    const winner = this.seats[winnerSeat];
    if (winner === undefined) throw new Error('Duel winner seat is missing');
    return this.freezeResult('forfeit', winnerSeat === 0 ? 'A' : 'B', [winner.playerId]);
  }

  /** Terminates without inventing a winner; no rating data is attached. */
  abort(): PlaygamaHostMatchResult {
    if (this.frozenResult !== null) return this.frozenResult;
    if (this.kernel.finished) {
      this.freezeNaturalResult();
      if (this.frozenResult !== null) return this.frozenResult;
    }
    return this.freezeResult('aborted', 'annulled', []);
  }

  private runSteps(steps: number): PlaygamaHostAdvanceBatch {
    if (this.frozenResult !== null) {
      return { snapshots: [], ticksStepped: 0, finished: true, result: this.frozenResult };
    }
    if (this.kernel.finished) {
      this.freezeNaturalResult();
      return {
        snapshots: [],
        ticksStepped: 0,
        finished: true,
        result: this.frozenResult,
      };
    }
    const snapshots: PlaygamaSnapshotPayload[] = [];
    let ticksStepped = 0;
    for (let index = 0; index < steps; index += 1) {
      const inputs: Record<number, SeatInput> = {};
      for (const [seat, input] of this.latestInputBySeat) inputs[seat] = input;
      this.kernel.step(inputs);
      ticksStepped += 1;
      if (this.kernel.finished) {
        this.freezeNaturalResult();
        if (this.lastSnapshotTick !== this.kernel.tick) snapshots.push(this.emitSnapshot());
        break;
      }
      if (this.kernel.tick % this.snapshotEveryTicks === 0) snapshots.push(this.emitSnapshot());
    }
    return {
      snapshots,
      ticksStepped,
      finished: this.frozenResult !== null,
      result: this.frozenResult,
    };
  }

  private emitSnapshot(): PlaygamaSnapshotPayload {
    const snapshot = this.kernel.snapshot();
    this.snapshotSeq += 1;
    this.lastSnapshotTick = snapshot.tick;
    return {
      v: PLAYGAMA_PROTOCOL_VERSION,
      game: PLAYGAMA_GAME_ID,
      rulesetVersion: PLAYGAMA_RULESET_VERSION,
      roomId: this.roomId,
      matchId: this.matchId,
      seq: this.snapshotSeq,
      tick: snapshot.tick,
      serverTimeMs: Math.round((snapshot.tick * 1000) / PLAYGAMA_MATCH_TICK_RATE),
      snapshot,
    };
  }

  private freezeNaturalResult(): void {
    if (this.frozenResult !== null) return;
    const finalSnapshot = this.kernel.snapshot();
    const score0 = finalSnapshot.score[0] ?? 0;
    const score1 = finalSnapshot.score[1] ?? 0;
    const outcome: MatchOutcome = score0 > score1 ? 'A' : score1 > score0 ? 'B' : 'draw';
    let winnerPlayerIds: string[] = [];
    if (outcome === 'A') {
      winnerPlayerIds =
        this.mode === 'duel'
          ? this.seats.filter((seat) => seat.seat === 0).map((seat) => seat.playerId)
          : this.seats.map((seat) => seat.playerId);
    } else if (outcome === 'B' && this.mode === 'duel') {
      winnerPlayerIds = this.seats.filter((seat) => seat.seat === 1).map((seat) => seat.playerId);
    }
    this.frozenResult = this.makeResult('completed', outcome, winnerPlayerIds, finalSnapshot);
  }

  private freezeResult(
    reason: PlaygamaHostEndReason,
    outcome: MatchOutcome,
    winnerPlayerIds: readonly string[],
  ): PlaygamaHostMatchResult {
    if (this.frozenResult !== null) return this.frozenResult;
    this.frozenResult = this.makeResult(reason, outcome, winnerPlayerIds, this.kernel.snapshot());
    return this.frozenResult;
  }

  private makeResult(
    reason: PlaygamaHostEndReason,
    outcome: MatchOutcome,
    winnerPlayerIds: readonly string[],
    finalSnapshot: KernelSnapshot,
  ): PlaygamaHostMatchResult {
    let rating: PlaygamaMatchEndRating | null = null;
    if (reason !== 'aborted' && this.mode === 'duel' && this.rating !== null) {
      const input = {
        a: { ...this.rating.a },
        b: { ...this.rating.b },
        outcome,
      };
      const computed = calculateRatedMatch(input);
      const proposal: RatingProposal = {
        a: { delta: computed.a.delta, newRating: computed.a.rating },
        b: { delta: computed.b.delta, newRating: computed.b.rating },
      };
      rating = Object.freeze({
        input: Object.freeze({ ...input, a: Object.freeze(input.a), b: Object.freeze(input.b) }),
        proposal: Object.freeze({
          a: Object.freeze(proposal.a),
          b: Object.freeze(proposal.b),
        }),
      });
    }
    return Object.freeze({
      matchId: this.matchId,
      roomId: this.roomId,
      mode: this.mode,
      rulesetVersion: PLAYGAMA_RULESET_VERSION,
      reason,
      outcome,
      winnerPlayerIds: Object.freeze([...winnerPlayerIds]),
      score: Object.freeze([...finalSnapshot.score]),
      tick: finalSnapshot.tick,
      finalSnapshot,
      rating,
    });
  }
}
