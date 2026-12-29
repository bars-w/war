/**
 * Deterministic authoritative match orchestrator around the shared pure
 * MatchKernel. It owns seat mapping, strict input acceptance with per-seat
 * sequence/rate limits, fixed-step ticking in an accumulator, plain snapshots
 * at 10–15 Hz, and server-only result classification (duel / siege / forfeit).
 *
 * No wall-clock timers, sockets, storage or randomness live here: callers pass
 * elapsed milliseconds and a rate-limit timestamp. The WebSocket gateway owns
 * scheduling and persistence/rating finalization (ServerMatchRuntime).
 */
import {
  KERNEL_STEP_SECONDS,
  createMatchKernel,
  restoreMatchKernel,
  type KernelSnapshot,
  type MatchKernel,
  type MatchKernelConfig,
  type MatchReplay,
  type SeatInput,
} from '../../../src/features/battle/kernel/match-kernel';
import type { MatchOutcome } from '../../../src/features/rating/rating';
import { assertInternalPlayerId } from '../auth/validation';
import type { MatchMode, MatchRulesetVersion } from './match-tickets';
import { validateSeatInput } from './seat-input';

export const MATCH_TICK_RATE = 180;
export const DEFAULT_SNAPSHOT_EVERY_TICKS = 12;
export const INPUT_RATE_PER_SECOND = 60;
export const INPUT_RATE_BURST = 60;
export const MAX_TICKS_PER_MANUAL_ADVANCE = 1_000_000;

const STEP_MS = KERNEL_STEP_SECONDS * 1000;
const STEP_EPSILON = 1e-9;
const SAFE_LOCAL_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/;

export type AuthoritativeMatchEndReason = 'completed' | 'forfeit' | 'aborted';

export interface MatchSeat {
  readonly playerId: string;
  readonly seat: number;
}

export interface AuthoritativeMatchOptions {
  /** Unique safe id used by the protocol and rating ledger, e.g. `match-<uuid>`. */
  readonly matchId: string;
  readonly roomId: string;
  readonly mode: MatchMode;
  readonly rulesetVersion: MatchRulesetVersion;
  /** Gameplay RNG seed; stays server-side and is not included in protocol messages. */
  readonly seed: number;
  /** Human player ids in seat order: seats 0..N-1. Duel needs exactly 2; siege needs 1..4. */
  readonly humanPlayerIds: readonly string[];
  /** Numeric id passed to the kernel (protocol uses the string `matchId`). */
  readonly kernelMatchId?: number;
  readonly snapshotEveryTicks?: number;
  readonly modifiers?: MatchKernelConfig['modifiers'];
  readonly levelId?: string;
  readonly hero?: number;
  /** Test seam for deterministic score-based outcomes; defaults to the real pure kernel. */
  readonly kernelFactory?: (config: MatchKernelConfig) => MatchKernel;
}

export interface AuthoritativeSnapshot {
  /** Monotonic per-match snapshot sequence starting at 1. */
  readonly seq: number;
  readonly tick: number;
  /** Logical elapsed server match time derived from the tick count. */
  readonly serverTimeMs: number;
  /** Fresh plain JSON-compatible kernel snapshot. */
  readonly snapshot: KernelSnapshot;
  /** Last accepted positive input seq per human seat at snapshot time. */
  readonly ackedInputSeq: Readonly<Record<string, number>>;
}

export interface AuthoritativeMatchResult {
  readonly matchId: string;
  readonly roomId: string;
  readonly mode: MatchMode;
  readonly rulesetVersion: MatchRulesetVersion;
  readonly tick: number;
  readonly reason: AuthoritativeMatchEndReason;
  /**
   * Duel: `A` = seat 0 player wins, `B` = seat 1 player wins, `draw`, or `annulled` if aborted.
   * Siege: `A` = human team (team 0) wins, `B` = enemy bots (team 1) win, `draw`, `annulled`.
   */
  readonly outcome: MatchOutcome;
  /** Duel winner, or all humans for a siege team-0 win; empty for draws, losses and aborts. */
  readonly winnerPlayerIds: readonly string[];
  readonly finalSnapshot: KernelSnapshot;
}

export interface MatchInputStats {
  readonly acceptedInputs: number;
  readonly rejectedInputs: number;
  readonly rateLimitedInputs: number;
}

export type InputAcceptanceResult =
  | { readonly ok: true; readonly seat: number; readonly seq: number }
  | {
      readonly ok: false;
      readonly reason:
        'not_seated' | 'invalid_input' | 'stale_seq' | 'rate_limited' | 'seat_suspended' | 'match_finished';
    };

export interface MatchAdvanceBatch {
  readonly snapshots: readonly AuthoritativeSnapshot[];
  readonly ticksStepped: number;
  readonly finished: boolean;
  readonly result: AuthoritativeMatchResult | null;
}

interface InputBucket {
  tokens: number;
  lastRefillMs: number;
}

function isSafeLocalId(value: string): boolean {
  return SAFE_LOCAL_ID_PATTERN.test(value);
}

export class AuthoritativeMatch {
  readonly matchId: string;
  readonly roomId: string;
  readonly mode: MatchMode;
  readonly rulesetVersion: MatchRulesetVersion;
  readonly tickRate = MATCH_TICK_RATE;
  readonly snapshotEveryTicks: number;
  readonly seats: readonly MatchSeat[];
  readonly humanPlayerIds: readonly string[];

  private kernel: MatchKernel;
  private readonly seatByPlayer = new Map<string, number>();
  private readonly suspendedSeats = new Set<number>();
  private readonly playerBySeat = new Map<number, string>();
  private readonly lastSeqBySeat = new Map<number, number>();
  private readonly latestInputBySeat = new Map<number, SeatInput>();
  private readonly inputBuckets = new Map<number, InputBucket>();
  private readonly inputStats = { acceptedInputs: 0, rejectedInputs: 0, rateLimitedInputs: 0 };
  private accumulatorMs = 0;
  private snapshotSeq = 0;
  private lastSnapshotTick = -1;
  private frozenResult: AuthoritativeMatchResult | null = null;

  constructor(options: AuthoritativeMatchOptions) {
    if (!isSafeLocalId(options.matchId)) {
      throw new RangeError('matchId must be a 1..64 character safe ASCII id');
    }
    if (!isSafeLocalId(options.roomId)) {
      throw new RangeError('roomId must be a 1..64 character safe ASCII id');
    }
    if (options.rulesetVersion !== '1') {
      throw new RangeError('rulesetVersion must be "1"');
    }
    if (typeof options.seed !== 'number' || !Number.isFinite(options.seed)) {
      throw new RangeError('seed must be a finite number');
    }
    const snapshotEveryTicks = options.snapshotEveryTicks ?? DEFAULT_SNAPSHOT_EVERY_TICKS;
    if (!Number.isSafeInteger(snapshotEveryTicks) || snapshotEveryTicks <= 0) {
      throw new RangeError('snapshotEveryTicks must be a positive safe integer');
    }
    const kernelMatchId = options.kernelMatchId ?? 1;
    if (!Number.isSafeInteger(kernelMatchId) || kernelMatchId < 0) {
      throw new RangeError('kernelMatchId must be a non-negative safe integer');
    }
    const humanCount = options.humanPlayerIds.length;
    if (options.mode === 'duel' && humanCount !== 2) {
      throw new RangeError('duel requires exactly two human players');
    }
    if (options.mode === 'siege' && (humanCount < 1 || humanCount > 4)) {
      throw new RangeError('siege requires between one and four human players');
    }
    const seenPlayers = new Set<string>();
    for (const playerId of options.humanPlayerIds) {
      assertInternalPlayerId(playerId);
      if (seenPlayers.has(playerId)) throw new RangeError('human players must be distinct');
      seenPlayers.add(playerId);
    }

    this.matchId = options.matchId;
    this.roomId = options.roomId;
    this.mode = options.mode;
    this.rulesetVersion = options.rulesetVersion;
    this.snapshotEveryTicks = snapshotEveryTicks;
    this.humanPlayerIds = Object.freeze([...options.humanPlayerIds]);
    this.seats = Object.freeze(
      options.humanPlayerIds.map((playerId, seat) => Object.freeze({ playerId, seat })),
    );
    for (const seat of this.seats) {
      this.seatByPlayer.set(seat.playerId, seat.seat);
      this.playerBySeat.set(seat.seat, seat.playerId);
    }

    const config: MatchKernelConfig = {
      seed: options.seed,
      matchId: kernelMatchId,
      mode: options.mode === 'duel' ? 'duel' : 'survival',
      levelId: options.levelId ?? 'ridge',
      hero: options.hero ?? 0,
      humans: this.seats.map((seat) => ({ index: seat.seat })),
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

  get result(): AuthoritativeMatchResult | null {
    return this.frozenResult;
  }

  get stats(): Readonly<MatchInputStats> {
    return { ...this.inputStats };
  }

  seatForPlayer(playerId: string): number | null {
    return this.seatByPlayer.get(playerId) ?? null;
  }

  playerForSeat(seat: number): string | null {
    return this.playerBySeat.get(seat) ?? null;
  }

  /** Fresh plain kernel snapshot for diagnostics/tests (not broadcast by itself). */
  snapshot(): KernelSnapshot {
    return this.kernel.snapshot();
  }

  /** Deterministic kernel config actually used by this match. */
  get simulationConfig(): MatchKernelConfig {
    return this.kernel.config;
  }

  /** Last accepted positive input sequence per human seat, keyed by decimal seat index. */
  get ackedInputSeq(): Readonly<Record<string, number>> {
    const acked: Record<string, number> = {};
    for (const seat of this.seats) {
      const seq = this.lastSeqBySeat.get(seat.seat);
      if (seq !== undefined && seq > 0) acked[String(seat.seat)] = seq;
    }
    return Object.freeze(acked);
  }

  exportReplay(): MatchReplay {
    return this.kernel.exportReplay();
  }

  isSeatSuspended(playerId: string): boolean {
    const seat = this.seatByPlayer.get(playerId);
    return seat !== undefined && this.suspendedSeats.has(seat);
  }

  /**
   * Marks a disconnected human seat as suspended and clears its latest input,
   * so kernel ticks continue with neutral input for that seat. Rejects all
   * input for the seat until it is resumed by the new socket.
   */
  suspendSeat(playerId: string): boolean {
    const seat = this.seatByPlayer.get(playerId);
    if (seat === undefined) return false;
    if (this.frozenResult !== null || this.kernel.finished) return false;
    this.suspendedSeats.add(seat);
    this.latestInputBySeat.delete(seat);
    return true;
  }

  /**
   * Re-attaches a suspended seat after reconnect: clears neutral suspension,
   * keeps the neutral input until the new socket sends one, and resets the
   * monotonic input sequence expectation to 1. Returns the next expected seq.
   * The per-seat rate-limit bucket is intentionally preserved.
   */
  resumeSeat(playerId: string): number {
    const seat = this.seatByPlayer.get(playerId);
    if (seat === undefined) throw new RangeError('Player is not seated in this match');
    if (this.frozenResult !== null || this.kernel.finished) {
      throw new Error('Cannot resume a finished match');
    }
    this.suspendedSeats.delete(seat);
    this.latestInputBySeat.delete(seat);
    // Existing validation requires seq > lastSeq; setting 0 makes nextSeq=1.
    this.lastSeqBySeat.set(seat, 0);
    return 1;
  }

  /**
   * Rebuilds the live kernel from the existing deterministic replay checkpoint
   * (exportReplay -> restoreMatchKernel) and verifies the replayed snapshot is
   * identical before swapping it in. Replay cost is O(tick), not O(1).
   */
  restoreFromReplay(): KernelSnapshot {
    if (this.frozenResult !== null || this.kernel.finished) {
      throw new Error('Cannot restore a finished match');
    }
    const liveReplay = this.kernel.exportReplay();
    const liveSnapshot = this.kernel.snapshot();
    const restored = restoreMatchKernel(liveReplay);
    const restoredSnapshot = restored.snapshot();
    if (JSON.stringify(restoredSnapshot) !== JSON.stringify(liveSnapshot)) {
      throw new Error('Replay checkpoint diverged from live snapshot');
    }
    this.kernel = restored;
    return restoredSnapshot;
  }

  /**
   * Applies the last valid input for the player's own seat. Clients cannot
   * choose a seat or player id. A rejected input (including a rate-limited or
   * stale one) never replaces the stored input and never consumes its seq.
   */
  acceptInput(playerId: string, seq: number, input: SeatInput, nowMs: number): InputAcceptanceResult {
    if (this.frozenResult !== null || this.kernel.finished) {
      this.inputStats.rejectedInputs += 1;
      return { ok: false, reason: 'match_finished' };
    }
    if (!Number.isFinite(nowMs)) throw new RangeError('nowMs must be finite');
    const seat = this.seatByPlayer.get(playerId);
    if (seat === undefined) {
      this.inputStats.rejectedInputs += 1;
      return { ok: false, reason: 'not_seated' };
    }
    if (this.suspendedSeats.has(seat)) {
      this.inputStats.rejectedInputs += 1;
      return { ok: false, reason: 'seat_suspended' };
    }
    if (!Number.isSafeInteger(seq) || seq < 0) {
      this.inputStats.rejectedInputs += 1;
      return { ok: false, reason: 'invalid_input' };
    }
    const validated = validateSeatInput(input);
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
      bucket = { tokens: INPUT_RATE_BURST, lastRefillMs: nowMs };
      this.inputBuckets.set(seat, bucket);
    }
    const elapsedMs = nowMs - bucket.lastRefillMs;
    if (elapsedMs > 0) {
      bucket.tokens = Math.min(INPUT_RATE_BURST, bucket.tokens + (elapsedMs / 1000) * INPUT_RATE_PER_SECOND);
      bucket.lastRefillMs = nowMs;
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
   * Advances the accumulator by elapsed milliseconds and steps the kernel in
   * fixed 1/180 s ticks. Surplus backlog beyond `maxTicks` is dropped (drift
   * correction instead of an unbounded catch-up spiral).
   */
  advance(deltaMs: number, maxTicks = MAX_TICKS_PER_MANUAL_ADVANCE): MatchAdvanceBatch {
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
      if (this.frozenResult === null) throw new Error('finished kernel did not produce a result');
      return { snapshots: [], ticksStepped: 0, finished: true, result: this.frozenResult };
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

    const snapshots: AuthoritativeSnapshot[] = [];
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
      if (this.kernel.tick % this.snapshotEveryTicks === 0) {
        snapshots.push(this.emitSnapshot());
      }
    }
    return {
      snapshots,
      ticksStepped,
      finished: this.frozenResult !== null,
      result: this.frozenResult,
    };
  }

  /** Duel: the remaining player wins by forfeit. Siege: aborts without rating. */
  forfeit(playerId: string): AuthoritativeMatchResult {
    if (this.frozenResult !== null) return this.frozenResult;
    if (this.kernel.finished) {
      this.freezeNaturalResult();
      if (this.frozenResult !== null) return this.frozenResult;
    }
    const seat = this.seatByPlayer.get(playerId);
    if (seat === undefined) throw new RangeError('Player is not seated in this match');
    if (this.mode === 'siege') return this.abort('participant_left');
    const winnerSeat = seat === 0 ? 1 : 0;
    const winner = this.seats[winnerSeat];
    if (winner === undefined) throw new Error('Duel winner seat is missing');
    return this.freezeResult('forfeit', winnerSeat === 0 ? 'A' : 'B', [winner.playerId]);
  }

  /** Terminates an active match without inventing a winner; no rating is applicable. */
  abort(_reason = 'aborted'): AuthoritativeMatchResult {
    if (this.frozenResult !== null) return this.frozenResult;
    if (this.kernel.finished) {
      this.freezeNaturalResult();
      if (this.frozenResult !== null) return this.frozenResult;
    }
    return this.freezeResult('aborted', 'annulled', []);
  }

  private emitSnapshot(): AuthoritativeSnapshot {
    const snapshot = this.kernel.snapshot();
    this.snapshotSeq += 1;
    this.lastSnapshotTick = snapshot.tick;
    return {
      seq: this.snapshotSeq,
      tick: snapshot.tick,
      serverTimeMs: Math.round((snapshot.tick * 1000) / MATCH_TICK_RATE),
      snapshot,
      ackedInputSeq: this.ackedInputSeq,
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
          : [...this.humanPlayerIds];
    } else if (outcome === 'B' && this.mode === 'duel') {
      winnerPlayerIds = this.seats.filter((seat) => seat.seat === 1).map((seat) => seat.playerId);
    }
    this.frozenResult = this.makeResult('completed', outcome, winnerPlayerIds, finalSnapshot);
  }

  private freezeResult(
    reason: AuthoritativeMatchEndReason,
    outcome: MatchOutcome,
    winnerPlayerIds: readonly string[],
  ): AuthoritativeMatchResult {
    if (this.frozenResult !== null) return this.frozenResult;
    this.frozenResult = this.makeResult(reason, outcome, winnerPlayerIds, this.kernel.snapshot());
    return this.frozenResult;
  }

  private makeResult(
    reason: AuthoritativeMatchEndReason,
    outcome: MatchOutcome,
    winnerPlayerIds: readonly string[],
    finalSnapshot: KernelSnapshot,
  ): AuthoritativeMatchResult {
    return Object.freeze({
      matchId: this.matchId,
      roomId: this.roomId,
      mode: this.mode,
      rulesetVersion: this.rulesetVersion,
      tick: finalSnapshot.tick,
      reason,
      outcome,
      winnerPlayerIds: Object.freeze([...winnerPlayerIds]),
      finalSnapshot,
    });
  }
}
