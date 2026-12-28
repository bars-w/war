/**
 * Pure host-authoritative match engine for Playgama rooms. It wraps the same
 * deterministic MatchKernel as local/offline play and the own-server runtime,
 * but owns no timers, sockets, storage or SDK objects. The session supplies a
 * rate-limit clock and a kernel factory (the real `createMatchKernel` by
 * default), drives `advanceMs`/`advanceTicks`, and relays the plain snapshots.
 */
import {
  createMatchKernel,
  KERNEL_RULESET_VERSION,
  KERNEL_STEP_SECONDS,
  restoreMatchKernel,
  type KernelSnapshot,
  type MatchKernel,
  type MatchKernelConfig,
  type MatchReplay,
  type SeatInput,
} from '../battle/kernel/match-kernel';
import { calculateRatedMatch } from '../rating/rating';
import type { MatchOutcome, RatingProposal } from '../rating/rating';
import {
  PLAYGAMA_INPUT_BURST,
  PLAYGAMA_INPUT_RATE_PER_SECOND,
  PLAYGAMA_MATCH_TICK_RATE,
  PLAYGAMA_MAX_REPLAY_CHUNK_TICKS,
  PLAYGAMA_MAX_REPLAY_TICKS,
  PLAYGAMA_MAX_SNAPSHOT_EVERY_TICKS,
  PLAYGAMA_MIN_SNAPSHOT_EVERY_TICKS,
  PLAYGAMA_PROTOCOL_VERSION,
  PLAYGAMA_SNAPSHOT_EVERY_TICKS,
  PLAYGAMA_GAME_ID,
  PLAYGAMA_RULESET_VERSION,
  normalizePlaygamaSeatInput,
  PLAYGAMA_MAX_PLAYERS_BY_MODE,
  parseKernelSnapshotRaw,
  parsePlaygamaKernelReplayConfig,
} from './playgama-room-protocol';
import type {
  PlaygamaInputClass,
  PlaygamaMatchEndRating,
  PlaygamaMatchMode,
  PlaygamaRatedStart,
  PlaygamaReplayChange,
  PlaygamaReplayChunk,
  PlaygamaReplaySeatSeq,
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

/** Trusted peer replay checkpoint used when a guest is promoted to host mid-match. */
export interface PlaygamaHostMatchResume {
  /** Canonical config plus every effective input frame from tick 0 to `replay.tick - 1`. */
  readonly replay: MatchReplay;
  /** Last snapshot seq already delivered to peers; the next emitted snapshot uses `snapshotSeq + 1`. */
  readonly snapshotSeq: number;
  /** Last snapshot tick already delivered; defaults to `replay.tick`. */
  readonly lastSnapshotTick?: number;
  /** Last confirmed snapshot at `replay.tick`; restore must reproduce it exactly. */
  readonly confirmedSnapshot?: KernelSnapshot;
  /** Last accepted input seq per seat known to the previous host. */
  readonly lastAcceptedSeq?: readonly PlaygamaReplaySeatSeq[];
}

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
  /** Replay restore implementation paired with `kernelFactory`; defaults to the real `restoreMatchKernel`. */
  readonly restoreKernel?: (replay: MatchReplay) => MatchKernel;
  /** Restore an active match from a verified replay instead of creating a fresh kernel. */
  readonly resume?: PlaygamaHostMatchResume;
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
  /** Incremental replay changes to broadcast before the matching snapshots. */
  readonly replayChunks: readonly PlaygamaReplayChunk[];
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

function clonePlainData<T>(value: T): T {
  if (Array.isArray(value)) return value.map((entry: unknown) => clonePlainData(entry)) as T;
  if (value !== null && typeof value === 'object') {
    const copy: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Readonly<Record<string, unknown>>)) {
      if (entry !== undefined) copy[key] = clonePlainData(entry);
    }
    return copy as T;
  }
  return value;
}

function cloneSeatInput(input: SeatInput): SeatInput {
  return { ...input };
}

/** Order-insensitive deep equality for plain JSON-compatible checkpoint data. */
function plainEqual(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return false;
    return left.every((entry, index) => plainEqual(entry, right[index]));
  }
  if (isRecord(left) && isRecord(right)) {
    const leftKeys = Object.keys(left).filter((key) => left[key] !== undefined);
    const rightKeys = Object.keys(right).filter((key) => right[key] !== undefined);
    if (leftKeys.length !== rightKeys.length) return false;
    return leftKeys.every((key) => Object.hasOwn(right, key) && plainEqual(left[key], right[key]));
  }
  return false;
}

interface PreparedResume {
  readonly kernel: MatchKernel;
  readonly config: MatchKernelConfig;
  readonly tick: number;
  readonly snapshotSeq: number;
  readonly lastSnapshotTick: number;
  readonly lastFrame: Readonly<Record<number, SeatInput>>;
  readonly lastAcceptedSeq: readonly PlaygamaReplaySeatSeq[];
}

function prepareResumedKernel(
  options: PlaygamaHostMatchOptions,
  expectedConfigRaw: MatchKernelConfig,
): PreparedResume {
  if (options.restoreKernel !== undefined && typeof options.restoreKernel !== 'function') {
    throw new TypeError('restoreKernel must be a function');
  }
  if (options.restoreKernel === undefined && options.kernelFactory !== undefined) {
    throw new RangeError('resume requires restoreKernel when a custom kernelFactory is used');
  }
  const resume: unknown = options.resume;
  if (!isRecord(resume)) throw new RangeError('resume must be an object');
  const replay: unknown = resume.replay;
  if (!isRecord(replay)) throw new RangeError('resume.replay must be an object');
  if (replay.rulesetVersion !== KERNEL_RULESET_VERSION)
    throw new RangeError('replay ruleset version mismatch');
  if (replay.stepSeconds !== KERNEL_STEP_SECONDS) throw new RangeError('replay step mismatch');
  const replayTick = replay.tick;
  if (typeof replayTick !== 'number' || !Number.isSafeInteger(replayTick) || replayTick < 0) {
    throw new RangeError('replay tick must be a non-negative safe integer');
  }
  if (replayTick > PLAYGAMA_MAX_REPLAY_TICKS)
    throw new RangeError('replay exceeds the migration tick budget');
  const rawInputs: unknown = replay.inputs;
  if (!Array.isArray(rawInputs) || rawInputs.length !== replayTick) {
    throw new RangeError('replay inputs length must equal tick');
  }
  const replayConfig = parsePlaygamaKernelReplayConfig(replay.config);
  if (replayConfig === null) throw new RangeError('replay config is invalid');
  const expectedConfig = parsePlaygamaKernelReplayConfig(expectedConfigRaw);
  if (expectedConfig === null || !plainEqual(replayConfig, expectedConfig)) {
    throw new RangeError('replay config does not match the resumed match options');
  }
  const humanSeats = new Set(replayConfig.humans.map((human) => human.index));
  const frames: { [seat: number]: SeatInput }[] = [];
  for (const rawFrame of rawInputs as readonly unknown[]) {
    if (!isRecord(rawFrame)) throw new RangeError('replay frame must be an object');
    const frame: { [seat: number]: SeatInput } = {};
    for (const key of Object.keys(rawFrame)) {
      if (!/^(0|[1-9]\d*)$/.test(key)) throw new RangeError('replay frame has an invalid seat key');
      const seat = Number(key);
      if (!humanSeats.has(seat)) throw new RangeError('replay frame references a non-human seat');
      const normalized = normalizePlaygamaSeatInput(rawFrame[key]);
      if (!normalized.ok) throw new RangeError('replay frame contains an invalid seat input');
      frame[seat] = normalized.input;
    }
    frames.push(frame);
  }
  const rawLastAccepted: unknown = resume.lastAcceptedSeq;
  const lastAcceptedSeq: PlaygamaReplaySeatSeq[] = [];
  if (rawLastAccepted !== undefined) {
    if (!Array.isArray(rawLastAccepted) || rawLastAccepted.length > 4) {
      throw new RangeError('lastAcceptedSeq must be an array of at most four entries');
    }
    let previousSeat = -1;
    for (const raw of rawLastAccepted as readonly unknown[]) {
      if (!isRecord(raw)) throw new RangeError('lastAcceptedSeq entry must be an object');
      const seat = raw.seat;
      const seq = raw.seq;
      if (
        typeof seat !== 'number' ||
        !Number.isSafeInteger(seat) ||
        seat <= previousSeat ||
        !humanSeats.has(seat)
      ) {
        throw new RangeError('lastAcceptedSeq seats must be ascending human seats');
      }
      if (typeof seq !== 'number' || !Number.isSafeInteger(seq) || seq < 0) {
        throw new RangeError('lastAcceptedSeq seq must be a non-negative safe integer');
      }
      previousSeat = seat;
      lastAcceptedSeq.push({ seat, seq });
    }
  }
  const snapshotSeq = resume.snapshotSeq;
  if (typeof snapshotSeq !== 'number' || !Number.isSafeInteger(snapshotSeq) || snapshotSeq < 0) {
    throw new RangeError('resume snapshotSeq must be a non-negative safe integer');
  }
  let lastSnapshotTick = replayTick;
  if (resume.lastSnapshotTick !== undefined) {
    const rawTick = resume.lastSnapshotTick;
    if (
      typeof rawTick !== 'number' ||
      !Number.isSafeInteger(rawTick) ||
      rawTick < 0 ||
      rawTick > replayTick
    ) {
      throw new RangeError('resume lastSnapshotTick must be between 0 and replay.tick');
    }
    lastSnapshotTick = rawTick;
  }
  let confirmed: KernelSnapshot | undefined;
  if (resume.confirmedSnapshot !== undefined) {
    const parsed = parseKernelSnapshotRaw(resume.confirmedSnapshot);
    if (parsed === null || parsed.tick !== replayTick) {
      throw new RangeError('confirmed snapshot must be valid and match replay.tick');
    }
    confirmed = parsed;
  }
  const checkpoint: MatchReplay = {
    rulesetVersion: KERNEL_RULESET_VERSION,
    stepSeconds: KERNEL_STEP_SECONDS,
    config: replayConfig,
    tick: replayTick,
    inputs: frames,
  };
  const restore = options.restoreKernel ?? restoreMatchKernel;
  let kernel: MatchKernel;
  try {
    kernel = restore(checkpoint);
  } catch {
    throw new RangeError('replay checkpoint could not be restored');
  }
  if (
    kernel.tick !== replayTick ||
    kernel.rulesetVersion !== KERNEL_RULESET_VERSION ||
    kernel.stepSeconds !== KERNEL_STEP_SECONDS
  ) {
    throw new RangeError('restored kernel tick or ruleset does not match the checkpoint');
  }
  if (confirmed !== undefined && !plainEqual(kernel.snapshot(), confirmed)) {
    throw new RangeError('restored kernel snapshot diverges from the confirmed snapshot');
  }
  return {
    kernel,
    config: replayConfig,
    tick: replayTick,
    snapshotSeq,
    lastSnapshotTick,
    lastFrame: frames.at(-1) ?? {},
    lastAcceptedSeq,
  };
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
  private readonly canonicalConfig: MatchKernelConfig;
  private readonly seatByPlayer = new Map<string, number>();
  private readonly playerBySeat = new Map<number, string>();
  private readonly lastSeqBySeat = new Map<number, number>();
  private readonly latestInputBySeat = new Map<number, SeatInput>();
  private readonly inputBuckets = new Map<number, InputBucket>();
  private readonly inputStats = { acceptedInputs: 0, rejectedInputs: 0, rateLimitedInputs: 0 };
  private readonly replayPendingChanges: PlaygamaReplayChange[] = [];
  private readonly previousReplayKeyBySeat = new Map<number, string>();
  private replayNextTick = 0;
  private replayChunkStartTick = 0;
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
    if (options.restoreKernel !== undefined && typeof options.restoreKernel !== 'function') {
      throw new TypeError('restoreKernel must be a function');
    }
    if (options.resume !== undefined && !isRecord(options.resume)) {
      throw new TypeError('resume must be an object');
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
    if (options.resume !== undefined) {
      const prepared = prepareResumedKernel(options, { ...config, seed: options.seed >>> 0 });
      this.kernel = prepared.kernel;
      this.canonicalConfig = prepared.config;
      this.snapshotSeq = prepared.snapshotSeq;
      this.lastSnapshotTick = prepared.lastSnapshotTick;
      this.replayNextTick = prepared.tick;
      this.replayChunkStartTick = prepared.tick;
      for (const seat of this.seats.map((entry) => entry.seat)) {
        const input = prepared.lastFrame[seat];
        if (input === undefined) continue;
        const copy = cloneSeatInput(input);
        this.latestInputBySeat.set(seat, copy);
        this.previousReplayKeyBySeat.set(seat, JSON.stringify(copy));
      }
      for (const entry of prepared.lastAcceptedSeq) this.lastSeqBySeat.set(entry.seat, entry.seq);
    } else {
      this.kernel = (options.kernelFactory ?? createMatchKernel)(config);
      this.canonicalConfig = clonePlainData(this.kernel.config);
    }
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

  /** Canonical kernel config (seed/matchId/hero/mode/level/humans/modifiers) used by this host. */
  get replayConfig(): MatchKernelConfig {
    return clonePlainData(this.canonicalConfig);
  }

  /** Full deterministic checkpoint, as tracked by the wrapped kernel. */
  exportReplay(): MatchReplay {
    return this.kernel.exportReplay();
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
      return { snapshots: [], replayChunks: [], ticksStepped: 0, finished: true, result: this.frozenResult };
    }
    if (this.kernel.finished) {
      this.freezeNaturalResult();
      return {
        snapshots: [],
        replayChunks: [],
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
      return { snapshots: [], replayChunks: [], ticksStepped: 0, finished: true, result: this.frozenResult };
    }
    if (this.kernel.finished) {
      this.freezeNaturalResult();
      return {
        snapshots: [],
        replayChunks: [],
        ticksStepped: 0,
        finished: true,
        result: this.frozenResult,
      };
    }
    const snapshots: PlaygamaSnapshotPayload[] = [];
    const replayChunks: PlaygamaReplayChunk[] = [];
    let ticksStepped = 0;
    for (let index = 0; index < steps; index += 1) {
      const tickIndex = this.kernel.tick;
      const inputs: Record<number, SeatInput> = {};
      for (const [seat, input] of this.latestInputBySeat) inputs[seat] = input;
      this.kernel.step(inputs);
      this.recordReplayTick(tickIndex, this.kernel.tick);
      ticksStepped += 1;
      if (this.kernel.finished) {
        this.freezeNaturalResult();
        if (this.lastSnapshotTick !== this.kernel.tick) snapshots.push(this.emitSnapshot(replayChunks));
        break;
      }
      if (this.kernel.tick % this.snapshotEveryTicks === 0) snapshots.push(this.emitSnapshot(replayChunks));
    }
    return {
      snapshots,
      replayChunks,
      ticksStepped,
      finished: this.frozenResult !== null,
      result: this.frozenResult,
    };
  }

  /**
   * Records the effective input changes of one stepped tick. Only bounded
   * pending changes are kept until the next snapshot flushes a chunk; the full
   * history stays in the wrapped kernel's replay log. After the tick budget no
   * more chunks are produced, so a later migration safely falls back to abort.
   */
  private recordReplayTick(tickIndex: number, newTick: number): void {
    if (newTick !== tickIndex + 1) return;
    if (tickIndex !== this.replayNextTick || tickIndex >= PLAYGAMA_MAX_REPLAY_TICKS) return;
    const entries = [...this.latestInputBySeat.entries()].sort(([left], [right]) => left - right);
    for (const [seat, input] of entries) {
      const key = JSON.stringify(input);
      if (this.previousReplayKeyBySeat.get(seat) === key) continue;
      this.replayPendingChanges.push({ tick: tickIndex, seat, input: cloneSeatInput(input) });
      this.previousReplayKeyBySeat.set(seat, key);
    }
    this.replayNextTick = newTick;
  }

  private replayLastSeq(): readonly PlaygamaReplaySeatSeq[] {
    return [...this.lastSeqBySeat.entries()]
      .sort(([left], [right]) => left - right)
      .map(([seat, seq]) => ({ seat, seq }));
  }

  private flushReplayChunk(target: PlaygamaReplayChunk[]): void {
    const fromTick = this.replayChunkStartTick;
    const toTick = this.replayNextTick;
    if (toTick <= fromTick) return;
    const pending = this.replayPendingChanges;
    let changeIndex = 0;
    for (let cursor = fromTick; cursor < toTick; cursor += PLAYGAMA_MAX_REPLAY_CHUNK_TICKS) {
      const endTick = Math.min(toTick, cursor + PLAYGAMA_MAX_REPLAY_CHUNK_TICKS);
      const changes: PlaygamaReplayChange[] = [];
      while (changeIndex < pending.length) {
        const change = pending[changeIndex];
        if (change === undefined || change.tick >= endTick) break;
        if (change.tick >= cursor) {
          changes.push({ tick: change.tick, seat: change.seat, input: cloneSeatInput(change.input) });
        }
        changeIndex += 1;
      }
      target.push({
        v: PLAYGAMA_PROTOCOL_VERSION,
        game: PLAYGAMA_GAME_ID,
        rulesetVersion: PLAYGAMA_RULESET_VERSION,
        roomId: this.roomId,
        matchId: this.matchId,
        fromTick: cursor,
        toTick: endTick,
        changes,
        lastSeq: this.replayLastSeq(),
      });
    }
    pending.length = 0;
    this.replayChunkStartTick = toTick;
  }

  private emitSnapshot(replayChunks: PlaygamaReplayChunk[]): PlaygamaSnapshotPayload {
    this.flushReplayChunk(replayChunks);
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
