/**
 * Host-authoritative Playgama room session (lobby + gameplay + end/rating).
 *
 * Pure feature code: no SDK, DOM, storage or network APIs are imported. It
 * composes one `PlaygamaMultiplayerPort` (Bridge adapter in production, fake
 * port in tests), the deterministic `PlaygamaHostMatch` engine and the optional
 * pure `PlaygamaRatingSession` for the client-trusted Playgama duel ladder.
 *
 * Lobby protocol:
 * - A guest announces itself with `hello` (including its local RatingPlayer)
 *   and marks readiness with `ready`; the host also mirrors readiness into its
 *   own player properties. Readiness is driven by explicit messages so it does
 *   not depend on the fire-and-forget `setPlayerProperties` acknowledgement.
 * - The host assigns seat0 to itself and seats 1..N-1 to ready guests sorted
 *   by their SDK player id (stable across roster updates). An unseated room
 *   member stays in lobby and ignores match traffic.
 * - Duel requires exactly two ready humans and starts automatically once the
 *   host and one ready guest are present. Siege does not auto-start: the host
 *   calls `hostStart()` when ready; all ready humans at that moment are seated
 *   (1..4) and the kernel treats every remaining seat as a bot.
 * - Every match tick is 1/180 s. Production runs a 16 ms interval that feeds
 *   elapsed time into an accumulator; tests disable automatic ticking and call
 *   `advanceTicks`/`advanceMs` manually. Snapshots go out every 12 ticks
 *   (15 Hz) with `to: 'others'`; the host consumes its own snapshot locally.
 * - Guests never instantiate a kernel while following a host. They send
 *   `{seq, input}` to the host, store bounded `replay_chunk` input changes
 *   (config comes in `match_start.replayConfig`) and apply validated
 *   `snapshot`/`match_end` messages received from the current host.
 *
 * Rating trust boundary:
 * - Playgama Storage/Leaderboards are client-side. The host announces the
 *   starting RatingPlayer pair in `match_start`, both clients call
 *   `rating.startMatch` and later `rating.completeMatch` with the host's
 *   `RatingMatchInput` and Elo `proposal` from `match_end`. The existing pure
 *   session verifies the proposal, persists the pending marker, applies only
 *   the local perspective delta and publishes it at most once.
 * - Siege never touches rating. A host/guest forfeit calls `forfeitMatch` on
 *   the forfeiting client once; the host closes the duel with a `forfeit`
 *   match_end so the remaining client can apply its win. A silently departed
 *   client keeps its pending snapshot for `settlePendingOnLoad` at next launch;
 *   the absent client is never charged on its behalf.
 * - Active host migration: when the new host has the canonical replay config
 *   plus every confirmed tick (contiguous chunks up to its last confirmed
 *   snapshot), it restores the real kernel via replay, verifies the restored
 *   snapshot against that confirmed snapshot and continues ticking with the
 *   same matchId/seats/rating and monotone snapshot seq. The previous host's
 *   role ends; guests switch the expected sender to the new host. If restore
 *   is unavailable (`host_migration_unsupported`, e.g. custom test kernel
 *   without a restore hook) or the log is incomplete/divergent
 *   (`replay_incomplete`, including very long matches past the tick budget),
 *   the new host aborts without a fake `match_end` or invented rating.
 * - Lobby host promotion still resets the ready handshake.
 */
import type { MatchKernel, MatchKernelConfig, MatchReplay } from '../battle/kernel/match-kernel';
import type { PlayerSlot, RatingPlayer } from '../rating/rating';
import type {
  PlaygamaCompleteMatchResult,
  PlaygamaForfeitMatchResult,
  PlaygamaRatingSession,
  PlaygamaStartMatchResult,
} from '../rating/playgama-rating-session';
import {
  hasPlaygamaControlCharacters,
  PlaygamaMultiplayerError,
  PLAYGAMA_GAME_ID,
  PLAYGAMA_RULESET_VERSION,
} from './playgama-multiplayer-port';
import type {
  PlaygamaIncomingMessage,
  PlaygamaJsonObject,
  PlaygamaMultiplayerEvent,
  PlaygamaMultiplayerPort,
  PlaygamaRoomEntryOptions,
  PlaygamaRoomPlayer,
} from './playgama-multiplayer-port';
import { PlaygamaHostMatch } from './playgama-host-match';
import type {
  PlaygamaHostAdvanceBatch,
  PlaygamaHostMatchResult,
  PlaygamaInputStats,
} from './playgama-host-match';
import { PlaygamaReplayLog } from './playgama-replay';
import {
  PLAYGAMA_MATCH_TICK_RATE,
  PLAYGAMA_MAX_PLAYERS_BY_MODE,
  PLAYGAMA_PROTOCOL_VERSION,
  PLAYGAMA_SNAPSHOT_EVERY_TICKS,
  normalizePlaygamaSeatInput,
  parsePlaygamaForfeitMessage,
  parsePlaygamaHelloMessage,
  parsePlaygamaLobbyState,
  parsePlaygamaMatchAborted,
  parsePlaygamaMatchEnd,
  parsePlaygamaMatchStart,
  parsePlaygamaReadyMessage,
  parsePlaygamaReplayChunk,
  parsePlaygamaSnapshotPayload,
} from './playgama-room-protocol';
import type {
  PlaygamaForfeitMessage,
  PlaygamaHelloMessage,
  PlaygamaInputClass,
  PlaygamaInputMessage,
  PlaygamaLobbyPlayer,
  PlaygamaLobbyState,
  PlaygamaMatchAborted,
  PlaygamaMatchEnd,
  PlaygamaMatchMode,
  PlaygamaMatchStart,
  PlaygamaRatedStart,
  PlaygamaReadyMessage,
  PlaygamaSeatAssignment,
  PlaygamaSnapshotEveryTicks,
  PlaygamaSnapshotPayload,
} from './playgama-room-protocol';

export type PlaygamaHostScheduler = {
  /** Elapsed-time clock used by the host tick accumulator. */
  now(): number;
  setInterval(callback: () => void, intervalMs: number): unknown;
  clearInterval(handle: unknown): void;
};

export type PlaygamaRoomSessionErrorCode =
  'invalid_argument' | 'invalid_state' | 'not_host' | 'not_active' | 'session_closed' | 'internal';

export class PlaygamaRoomSessionError extends Error {
  readonly code: PlaygamaRoomSessionErrorCode;

  constructor(code: PlaygamaRoomSessionErrorCode, message?: string) {
    super(message ?? code);
    this.name = 'PlaygamaRoomSessionError';
    this.code = code;
  }
}

export type PlaygamaRoomPhase =
  'idle' | 'joining' | 'lobby' | 'starting' | 'active' | 'ended' | 'aborted' | 'left';

export type PlaygamaRoomAbortReason =
  | 'host_migration_unsupported'
  | 'replay_incomplete'
  | 'participant_left'
  | 'transport_lost'
  | 'room_closed'
  | 'local_left'
  | 'local_forfeit';

export type PlaygamaEnterResult =
  | { readonly ok: true; readonly roomId: string; readonly isHost: boolean }
  | { readonly ok: false; readonly error: PlaygamaMultiplayerError };

export type PlaygamaHostStartFailureReason =
  | 'not_host'
  | 'not_lobby'
  | 'not_ready'
  | 'not_enough_players'
  | 'missing_opponent_rating'
  | 'rating_start_failed'
  | 'invalid_configuration';

export type PlaygamaHostStartResult =
  | { readonly ok: true; readonly matchId: string }
  | { readonly ok: false; readonly reason: PlaygamaHostStartFailureReason };

export interface PlaygamaHostAdvanceResult {
  readonly snapshotsSent: number;
  readonly ticksStepped: number;
  readonly finished: boolean;
  readonly end: PlaygamaMatchEnd | null;
}

export type PlaygamaInputSendResult =
  | { readonly ok: true; readonly seq: number }
  | {
      readonly ok: false;
      readonly reason: 'not_active' | 'not_seated' | 'invalid_input' | 'rate_limited';
    };

export type PlaygamaForfeitOutcome =
  | {
      readonly status: 'forfeited';
      readonly rating: PlaygamaForfeitMatchResult | null;
      readonly matchEnd: PlaygamaMatchEnd | null;
    }
  | { readonly status: 'aborted'; readonly rating: null; readonly matchEnd: null }
  | { readonly status: 'not_active' };

export interface PlaygamaRoomSessionOptions {
  readonly port: PlaygamaMultiplayerPort;
  readonly mode: PlaygamaMatchMode;
  readonly inputClass: PlaygamaInputClass;
  /** Passed to the SDK as playerName; omitted when undefined. */
  readonly playerName?: string;
  /** Pure personal rating session. Omit/null to play a friendly unrated duel. */
  readonly rating?: PlaygamaRatingSession | null;
  /** Fixed gameplay RNG seed for deterministic tests/host restarts. */
  readonly seed?: number;
  readonly nextSeed?: () => number;
  readonly nextMatchId?: () => string;
  readonly levelId?: string;
  readonly hero?: number;
  readonly modifiers?: MatchKernelConfig['modifiers'];
  readonly kernelMatchId?: number;
  /** Test/alternative kernel factory. Defaults to the real `createMatchKernel`. */
  readonly createKernel?: (config: MatchKernelConfig) => MatchKernel;
  /** Replay restore paired with `createKernel`; omitted with the real kernel uses `restoreMatchKernel`. */
  readonly restoreKernel?: (replay: MatchReplay) => MatchKernel;
  readonly snapshotEveryTicks?: number;
  readonly inputRatePerSecond?: number;
  readonly inputBurst?: number;
  readonly now?: () => number;
  /** Default true. Tests pass false and drive `advanceTicks`/`advanceMs`. */
  readonly autoTick?: boolean;
  /** Injected timer used only by the host match loop. Default uses global timers. */
  readonly scheduler?: PlaygamaHostScheduler | null;
  readonly hostTickIntervalMs?: number;
  readonly maxCatchUpMs?: number;
}

const MATCH_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/;
const LEVEL_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const MAX_PLAYER_NAME_LENGTH = 32;
const DEFAULT_HOST_TICK_INTERVAL_MS = 16;
const DEFAULT_MAX_CATCH_UP_MS = 250;
const DEFAULT_MAX_TICKS_PER_ADVANCE = 10_000;

const SYSTEM_HOST_SCHEDULER: PlaygamaHostScheduler = {
  now: () => Date.now(),
  setInterval: (callback, intervalMs) => globalThis.setInterval(callback, intervalMs),
  clearInterval: (handle) => {
    globalThis.clearInterval(handle as Parameters<typeof globalThis.clearInterval>[0]);
  },
};

const ZERO_INPUT_STATS: PlaygamaInputStats = Object.freeze({
  acceptedInputs: 0,
  rejectedInputs: 0,
  rateLimitedInputs: 0,
});

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonEmptyPrintable(value: unknown, maxLength: number): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= maxLength &&
    value.trim().length > 0 &&
    !hasPlaygamaControlCharacters(value)
  );
}

function compareIds(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function normalizeSessionError(
  error: unknown,
  operation: 'session' | 'joinOrCreateRoom' | 'createRoom' = 'session',
): PlaygamaMultiplayerError {
  if (error instanceof PlaygamaMultiplayerError) return error;
  return new PlaygamaMultiplayerError('unknown', operation);
}

function copyRatingPlayer(player: RatingPlayer): RatingPlayer {
  return { rating: player.rating, matchesPlayed: player.matchesPlayed };
}

/**
 * Stateful room session. Public methods and port-event handlers are serialized
 * through one promise queue so async rating storage calls cannot interleave
 * with a late match_start/match_end or a second start attempt.
 */
export class PlaygamaRoomSession {
  private readonly port: PlaygamaMultiplayerPort;
  readonly mode: PlaygamaMatchMode;
  readonly inputClass: PlaygamaInputClass;
  private readonly playerName: string | undefined;
  private readonly rating: PlaygamaRatingSession | null;
  private readonly fixedSeed: number | undefined;
  private readonly nextSeed: (() => number) | undefined;
  private readonly nextMatchId: (() => string) | undefined;
  private readonly levelId: string;
  private readonly hero: number;
  private readonly modifiers: MatchKernelConfig['modifiers'];
  private readonly kernelMatchId: number | undefined;
  private readonly createKernel: ((config: MatchKernelConfig) => MatchKernel) | undefined;
  private readonly restoreKernel: ((replay: MatchReplay) => MatchKernel) | undefined;
  private readonly snapshotEveryTicks: PlaygamaSnapshotEveryTicks;
  private readonly inputRatePerSecond: number | undefined;
  private readonly inputBurst: number | undefined;
  private readonly clockNow: () => number;
  private readonly autoTick: boolean;
  private readonly scheduler: PlaygamaHostScheduler | null;
  private readonly hostTickIntervalMs: number;
  private readonly maxCatchUpMs: number;

  private readonly changeListeners = new Set<() => void>();
  private queue: Promise<void> = Promise.resolve();
  private unsubscribePort: (() => void) | null = null;
  private joinSequence = 0;
  private matchCounter = 0;
  private joined = false;
  private closed = false;
  private disposed = false;
  private portLeft = false;
  private hostRole = false;
  private hostId: string | null = null;
  private roomIdValue: string | null = null;
  private matchIdValue: string | null = null;
  private matchHostId: string | null = null;
  private phaseValue: PlaygamaRoomPhase = 'idle';
  private abortReasonValue: PlaygamaRoomAbortReason | null = null;
  private lobbyValue: PlaygamaLobbyState | null = null;
  private matchStartValue: PlaygamaMatchStart | null = null;
  private latestSnapshotValue: PlaygamaSnapshotPayload | null = null;
  private matchEndValue: PlaygamaMatchEnd | null = null;
  private seatValue: number | null = null;
  private perspectiveValue: PlayerSlot | null = null;
  private inputSeq = 0;
  private localReady = false;
  private readonly readyPlayers = new Set<string>();
  private readonly announcedRatings = new Map<string, RatingPlayer>();
  private helloHostId: string | null = null;
  private hostMatch: PlaygamaHostMatch | null = null;
  private replayLog: PlaygamaReplayLog | null = null;
  private readonly retiredHumanIds = new Set<string>();
  private ratingStartResultValue: PlaygamaStartMatchResult | null = null;
  private ratingResultValue: PlaygamaCompleteMatchResult | PlaygamaForfeitMatchResult | null = null;
  private lastErrorValue: PlaygamaMultiplayerError | PlaygamaRoomSessionError | null = null;
  private tickerHandle: unknown = null;
  private lastTickAt = 0;

  constructor(options: PlaygamaRoomSessionOptions) {
    if (!isRecord(options)) throw new PlaygamaRoomSessionError('invalid_argument', 'options required');
    const port: unknown = options.port;
    if (
      typeof port !== 'object' ||
      port === null ||
      typeof (port as Partial<PlaygamaMultiplayerPort>).subscribe !== 'function' ||
      typeof (port as Partial<PlaygamaMultiplayerPort>).send !== 'function' ||
      typeof (port as Partial<PlaygamaMultiplayerPort>).joinOrCreateRoom !== 'function' ||
      typeof (port as Partial<PlaygamaMultiplayerPort>).createRoom !== 'function' ||
      typeof (port as Partial<PlaygamaMultiplayerPort>).leaveRoom !== 'function' ||
      typeof (port as Partial<PlaygamaMultiplayerPort>).setPlayerProperties !== 'function'
    ) {
      throw new PlaygamaRoomSessionError('invalid_argument', 'port must implement PlaygamaMultiplayerPort');
    }
    if (options.mode !== 'duel' && options.mode !== 'siege') {
      throw new PlaygamaRoomSessionError('invalid_argument', 'mode must be "duel" or "siege"');
    }
    if (options.inputClass !== 'keyboard_mouse' && options.inputClass !== 'touch') {
      throw new PlaygamaRoomSessionError('invalid_argument', 'invalid inputClass');
    }
    if (options.playerName !== undefined) {
      if (
        typeof options.playerName !== 'string' ||
        options.playerName.length > MAX_PLAYER_NAME_LENGTH ||
        hasPlaygamaControlCharacters(options.playerName)
      ) {
        throw new PlaygamaRoomSessionError('invalid_argument', 'invalid playerName');
      }
    }
    if (options.seed !== undefined) {
      if (typeof options.seed !== 'number' || !Number.isFinite(options.seed)) {
        throw new PlaygamaRoomSessionError('invalid_argument', 'seed must be finite');
      }
    }
    const levelId = options.levelId ?? 'ridge';
    if (typeof levelId !== 'string' || !LEVEL_ID_PATTERN.test(levelId)) {
      throw new PlaygamaRoomSessionError('invalid_argument', 'invalid levelId');
    }
    const snapshotEveryTicks = options.snapshotEveryTicks ?? PLAYGAMA_SNAPSHOT_EVERY_TICKS;
    if (!Number.isSafeInteger(snapshotEveryTicks) || snapshotEveryTicks < 12 || snapshotEveryTicks > 18) {
      throw new PlaygamaRoomSessionError('invalid_argument', 'snapshotEveryTicks must be 12..18');
    }
    const interval = options.hostTickIntervalMs ?? DEFAULT_HOST_TICK_INTERVAL_MS;
    if (typeof interval !== 'number' || !Number.isFinite(interval) || interval <= 0) {
      throw new PlaygamaRoomSessionError('invalid_argument', 'hostTickIntervalMs must be positive');
    }
    const maxCatchUp = options.maxCatchUpMs ?? DEFAULT_MAX_CATCH_UP_MS;
    if (typeof maxCatchUp !== 'number' || !Number.isFinite(maxCatchUp) || maxCatchUp < 0) {
      throw new PlaygamaRoomSessionError('invalid_argument', 'maxCatchUpMs must be non-negative');
    }
    if (options.restoreKernel !== undefined && typeof options.restoreKernel !== 'function') {
      throw new PlaygamaRoomSessionError('invalid_argument', 'restoreKernel must be a function');
    }
    this.port = options.port;
    this.mode = options.mode;
    this.inputClass = options.inputClass;
    this.playerName = options.playerName;
    this.rating = options.rating ?? null;
    this.fixedSeed = options.seed;
    this.nextSeed = options.nextSeed;
    this.nextMatchId = options.nextMatchId;
    this.levelId = levelId;
    this.hero = options.hero ?? 0;
    this.modifiers = options.modifiers;
    this.kernelMatchId = options.kernelMatchId;
    this.createKernel = options.createKernel;
    this.restoreKernel = options.restoreKernel;
    this.snapshotEveryTicks = snapshotEveryTicks as PlaygamaSnapshotEveryTicks;
    this.inputRatePerSecond = options.inputRatePerSecond;
    this.inputBurst = options.inputBurst;
    this.autoTick = options.autoTick ?? true;
    const scheduler = options.scheduler === undefined ? SYSTEM_HOST_SCHEDULER : options.scheduler;
    this.scheduler = this.autoTick ? scheduler : null;
    this.clockNow =
      options.now ?? (this.scheduler !== null ? () => this.scheduler?.now() ?? Date.now() : () => Date.now());
    this.hostTickIntervalMs = interval;
    this.maxCatchUpMs = maxCatchUp;
  }

  get phase(): PlaygamaRoomPhase {
    return this.phaseValue;
  }

  get isHost(): boolean {
    return this.hostRole;
  }

  get roomId(): string | null {
    return this.roomIdValue;
  }

  get matchId(): string | null {
    return this.matchIdValue;
  }

  get lobby(): PlaygamaLobbyState | null {
    return this.lobbyValue;
  }

  get matchStart(): PlaygamaMatchStart | null {
    return this.matchStartValue;
  }

  /** Latest host snapshot: produced locally on host, received by message on guest. */
  get latestSnapshot(): PlaygamaSnapshotPayload | null {
    return this.latestSnapshotValue;
  }

  get matchEnd(): PlaygamaMatchEnd | null {
    return this.matchEndValue;
  }

  get abortReason(): PlaygamaRoomAbortReason | null {
    return this.abortReasonValue;
  }

  get seat(): number | null {
    return this.seatValue;
  }

  get perspective(): PlayerSlot | null {
    return this.perspectiveValue;
  }

  get inputStats(): PlaygamaInputStats {
    return this.hostMatch === null ? ZERO_INPUT_STATS : this.hostMatch.stats;
  }

  get ratingStartResult(): PlaygamaStartMatchResult | null {
    return this.ratingStartResultValue;
  }

  get ratingResult(): PlaygamaCompleteMatchResult | PlaygamaForfeitMatchResult | null {
    return this.ratingResultValue;
  }

  get lastError(): PlaygamaMultiplayerError | PlaygamaRoomSessionError | null {
    return this.lastErrorValue;
  }

  /** Subscribe to session view changes. Returns an idempotent unsubscribe. */
  onChange(listener: () => void): () => void {
    this.changeListeners.add(listener);
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      this.changeListeners.delete(listener);
    };
  }

  /** Resolves when all queued event handlers/async rating work have settled. */
  async whenIdle(): Promise<void> {
    for (let index = 0; index < 100; index += 1) {
      const current = this.queue;
      await current;
      await Promise.resolve();
      if (this.queue === current) return;
    }
  }

  /** Quick match: `joinOrCreateRoom` with the exact game/mode/ruleset/input filter. */
  enter(): Promise<PlaygamaEnterResult> {
    return this.enterInternal('joinOrCreate');
  }

  /** Explicit `createRoom` (visible/open so quick-match guests may also find it). */
  createRoom(): Promise<PlaygamaEnterResult> {
    return this.enterInternal('create');
  }

  setReady(ready: boolean): Promise<void> {
    return this.enqueue(async () => {
      this.assertOpenForAction();
      if (typeof ready !== 'boolean') {
        throw new PlaygamaRoomSessionError('invalid_argument', 'ready must be boolean');
      }
      if (this.phaseValue !== 'lobby') {
        throw new PlaygamaRoomSessionError('invalid_state', 'ready is only available in lobby');
      }
      this.localReady = ready;
      this.port.setPlayerProperties({ ready });
      if (this.hostRole) {
        if (ready) this.readyPlayers.add(this.localPlayerId());
        else this.readyPlayers.delete(this.localPlayerId());
        this.broadcastLobby();
        await this.maybeAutoStartDuel();
      } else {
        const message: PlaygamaReadyMessage = {
          v: PLAYGAMA_PROTOCOL_VERSION,
          ready,
          rating: this.localRatingSnapshot(),
        };
        this.trySend('ready', message, 'host');
        this.notify();
      }
    });
  }

  /** Host-only explicit start. Duel auto-starts on readiness; siege uses this call. */
  hostStart(): Promise<PlaygamaHostStartResult> {
    return this.enqueue(async () => {
      this.assertOpenForAction();
      if (!this.hostRole || !this.port.isHost) return { ok: false, reason: 'not_host' };
      return this.startHostMatch();
    });
  }

  /**
   * Local player action. Host applies it immediately to its authoritative
   * engine; guest validates/normalizes locally and sends `{seq,input}` to host.
   * Unknown SeatInput fields are rejected on both sides.
   */
  sendInput(input: unknown): PlaygamaInputSendResult {
    if (this.closed || this.disposed || this.phaseValue !== 'active') {
      return { ok: false, reason: 'not_active' };
    }
    const localId = this.port.playerId;
    if (localId === null || this.seatValue === null) return { ok: false, reason: 'not_seated' };
    if (this.hostRole) {
      const engine = this.hostMatch;
      if (engine === null || engine.result !== null) return { ok: false, reason: 'not_active' };
      const seq = this.inputSeq + 1;
      const acceptance = engine.acceptInput(localId, seq, input);
      if (!acceptance.ok) {
        if (acceptance.reason === 'not_seated') return { ok: false, reason: 'not_seated' };
        if (acceptance.reason === 'invalid_input') return { ok: false, reason: 'invalid_input' };
        if (acceptance.reason === 'rate_limited') return { ok: false, reason: 'rate_limited' };
        return { ok: false, reason: 'not_active' };
      }
      this.inputSeq = seq;
      this.notify();
      return { ok: true, seq };
    }
    const normalized = normalizePlaygamaSeatInput(input);
    if (!normalized.ok) return { ok: false, reason: 'invalid_input' };
    const seq = this.inputSeq + 1;
    const message: PlaygamaInputMessage = { seq, input: normalized.input };
    try {
      this.port.send('input', message, 'host');
    } catch (error: unknown) {
      this.lastErrorValue = normalizeSessionError(error, 'session');
      throw error;
    }
    this.inputSeq = seq;
    return { ok: true, seq };
  }

  /** Host-only deterministic stepping (tests/manual driver). Guests have no kernel. */
  advanceTicks(ticks: number): Promise<PlaygamaHostAdvanceResult> {
    return this.enqueue(async () => {
      this.assertActiveHost();
      if (!Number.isSafeInteger(ticks) || ticks < 0) {
        throw new PlaygamaRoomSessionError('invalid_argument', 'ticks must be a non-negative integer');
      }
      const engine = this.hostMatch;
      if (engine === null) throw new PlaygamaRoomSessionError('not_host', 'only the host simulates');
      if (this.phaseValue === 'ended') {
        return { snapshotsSent: 0, ticksStepped: 0, finished: true, end: this.matchEndValue };
      }
      return this.processHostBatch(engine.advanceTicks(ticks));
    });
  }

  /** Host-only accumulator stepping (production timers/tests). */
  advanceMs(deltaMs: number): Promise<PlaygamaHostAdvanceResult> {
    return this.enqueue(async () => {
      this.assertActiveHost();
      if (typeof deltaMs !== 'number' || !Number.isFinite(deltaMs) || deltaMs < 0) {
        throw new PlaygamaRoomSessionError('invalid_argument', 'deltaMs must be finite and non-negative');
      }
      const engine = this.hostMatch;
      if (engine === null) throw new PlaygamaRoomSessionError('not_host', 'only the host simulates');
      if (this.phaseValue === 'ended') {
        return { snapshotsSent: 0, ticksStepped: 0, finished: true, end: this.matchEndValue };
      }
      return this.processHostBatch(engine.advanceMs(deltaMs, DEFAULT_MAX_TICKS_PER_ADVANCE));
    });
  }

  /**
   * Voluntary forfeit while a match is active. No retry loop: the local
   * rating session is called at most once. Host broadcasts a `forfeit`
   * match_end; guest also sends `forfeit` to the host and settles its own loss.
   */
  forfeit(): Promise<PlaygamaForfeitOutcome> {
    return this.enqueue(async () => {
      this.assertOpenForAction();
      if (this.phaseValue !== 'active') {
        return { status: 'not_active' };
      }
      const matchId = this.matchIdValue;
      if (matchId === null) return { status: 'not_active' };
      if (this.hostRole) {
        const engine = this.hostMatch;
        if (engine === null) return { status: 'not_active' };
        const localId = this.localPlayerId();
        if (this.mode === 'siege') {
          this.abortHost('participant_left', true);
          return { status: 'aborted', rating: null, matchEnd: null };
        }
        const result = engine.forfeit(localId);
        let ratingOutcome: PlaygamaForfeitMatchResult | null = null;
        const perspective = this.perspectiveValue;
        if (
          result.rating !== null &&
          this.rating !== null &&
          perspective !== null &&
          this.ratingStartResultValue?.status === 'started'
        ) {
          ratingOutcome = await this.rating.forfeitMatch({ matchId, perspective });
          this.ratingResultValue = ratingOutcome;
        }
        const end = await this.finishHostMatch(result, true);
        return { status: 'forfeited', rating: ratingOutcome, matchEnd: end };
      }
      const perspective = this.perspectiveValue;
      let ratingOutcome: PlaygamaForfeitMatchResult | null = null;
      if (
        this.mode === 'duel' &&
        perspective !== null &&
        this.rating !== null &&
        this.matchStartValue !== null &&
        this.matchStartValue.rating !== null &&
        this.ratingStartResultValue?.status === 'started'
      ) {
        ratingOutcome = await this.rating.forfeitMatch({ matchId, perspective });
        this.ratingResultValue = ratingOutcome;
      }
      const forfeitMessage: PlaygamaForfeitMessage = { v: PLAYGAMA_PROTOCOL_VERSION, matchId };
      this.trySend('forfeit', forfeitMessage, 'host');
      this.phaseValue = 'aborted';
      this.abortReasonValue = 'local_forfeit';
      this.replayLog = null;
      this.retiredHumanIds.clear();
      this.stopHostTicker();
      this.detachPort();
      this.notify();
      return { status: 'forfeited', rating: ratingOutcome, matchEnd: null };
    });
  }

  /**
   * Leaves the room and detaches all listeners/timers. An active match is
   * aborted locally without rating settlement; call `forfeit()` first when the
   * player explicitly surrenders. Idempotent.
   */
  leave(): void {
    if (this.closed) return;
    this.closed = true;
    this.replayLog = null;
    this.retiredHumanIds.clear();
    this.stopHostTicker();
    const wasActive = this.phaseValue === 'active' || this.phaseValue === 'starting';
    if (wasActive) {
      if (this.hostRole && this.hostMatch !== null && this.hostMatch.result === null) {
        this.hostMatch.abort();
      }
      this.phaseValue = 'aborted';
      this.abortReasonValue = 'local_left';
    } else if (this.phaseValue === 'lobby' || this.phaseValue === 'joining') {
      this.phaseValue = 'left';
    }
    this.detachPort();
    if (this.joined && !this.portLeft) {
      this.portLeft = true;
      try {
        this.port.leaveRoom();
      } catch (error: unknown) {
        this.lastErrorValue = normalizeSessionError(error, 'session');
      }
    }
    this.notify();
  }

  /** Idempotent full cleanup: leave (if needed), unsubscribe SDK/port listeners, clear timers. */
  dispose(): void {
    if (this.disposed) return;
    if (!this.closed) this.leave();
    this.disposed = true;
    this.replayLog = null;
    this.retiredHumanIds.clear();
    this.stopHostTicker();
    this.detachPort();
    this.changeListeners.clear();
  }

  private enqueue<T>(task: () => Promise<T> | T): Promise<T> {
    const run = this.queue.then(task, task);
    this.queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private scheduleEvent(task: () => Promise<void> | void): void {
    void this.enqueue(task).catch((error: unknown) => {
      this.lastErrorValue =
        error instanceof PlaygamaRoomSessionError ? error : normalizeSessionError(error, 'session');
    });
  }

  private assertOpenForAction(): void {
    if (this.disposed || this.closed) {
      throw new PlaygamaRoomSessionError('session_closed', 'Playgama room session is closed');
    }
  }

  private assertActiveHost(): void {
    if (this.disposed || this.closed) {
      throw new PlaygamaRoomSessionError('session_closed', 'Playgama room session is closed');
    }
    if (!this.hostRole || this.hostMatch === null) {
      throw new PlaygamaRoomSessionError('not_host', 'only the host simulates the match');
    }
    if (this.phaseValue !== 'active' && this.phaseValue !== 'ended') {
      throw new PlaygamaRoomSessionError('not_active', 'no active host match');
    }
  }

  private localPlayerId(): string {
    const id = this.port.playerId;
    if (id === null) throw new PlaygamaRoomSessionError('invalid_state', 'local player id unavailable');
    return id;
  }

  private localRatingSnapshot(): RatingPlayer | null {
    if (this.rating === null) return null;
    const snapshot = this.rating.snapshot();
    return copyRatingPlayer({ rating: snapshot.rating, matchesPlayed: snapshot.matchesPlayed });
  }

  private notify(): void {
    for (const listener of [...this.changeListeners]) {
      try {
        listener();
      } catch (error: unknown) {
        void error;
      }
    }
  }

  private trySend(type: string, data?: unknown, to?: 'others' | 'host'): boolean {
    try {
      this.port.send(type, data, to);
      return true;
    } catch (error: unknown) {
      this.lastErrorValue = normalizeSessionError(error, 'session');
      return false;
    }
  }

  private attachPort(): void {
    if (this.unsubscribePort !== null) return;
    this.unsubscribePort = this.port.subscribe((event: PlaygamaMultiplayerEvent) => {
      this.scheduleEvent(() => this.handlePortEvent(event));
    });
  }

  private detachPort(): void {
    const unsubscribe = this.unsubscribePort;
    this.unsubscribePort = null;
    if (unsubscribe === null) return;
    try {
      unsubscribe();
    } catch (error: unknown) {
      void error;
    }
  }

  private buildEntryOptions(kind: 'create' | 'joinOrCreate'): PlaygamaRoomEntryOptions {
    const filter = {
      game: PLAYGAMA_GAME_ID,
      mode: this.mode,
      rulesetVersion: PLAYGAMA_RULESET_VERSION,
      inputClass: this.inputClass,
    };
    const playerProperties: PlaygamaJsonObject = {
      game: PLAYGAMA_GAME_ID,
      rulesetVersion: PLAYGAMA_RULESET_VERSION,
      mode: this.mode,
      ready: false,
    };
    return {
      maxPlayers: PLAYGAMA_MAX_PLAYERS_BY_MODE[this.mode],
      filter,
      properties: { ...filter },
      ...(this.playerName !== undefined && this.playerName.length > 0 ? { playerName: this.playerName } : {}),
      playerProperties,
      ...(kind === 'create' ? { isVisible: true, isOpen: true } : {}),
    };
  }

  private enterInternal(kind: 'create' | 'joinOrCreate'): Promise<PlaygamaEnterResult> {
    return this.enqueue(async (): Promise<PlaygamaEnterResult> => {
      if (this.disposed || this.closed) {
        return { ok: false, error: new PlaygamaMultiplayerError('disposed', 'session') };
      }
      if (this.phaseValue !== 'idle' || this.joined) {
        return { ok: false, error: new PlaygamaMultiplayerError('already_in_room', 'session') };
      }
      if (!this.port.isSupported) {
        return { ok: false, error: new PlaygamaMultiplayerError('not_supported', 'session') };
      }
      this.phaseValue = 'joining';
      this.joinSequence += 1;
      try {
        this.attachPort();
      } catch (error: unknown) {
        this.phaseValue = 'idle';
        return { ok: false, error: normalizeSessionError(error, 'session') };
      }
      const options = this.buildEntryOptions(kind);
      let roomId: string;
      try {
        roomId =
          kind === 'create' ? await this.port.createRoom(options) : await this.port.joinOrCreateRoom(options);
      } catch (error: unknown) {
        this.detachPort();
        this.phaseValue = 'idle';
        const typed = normalizeSessionError(error, kind === 'create' ? 'createRoom' : 'joinOrCreateRoom');
        this.lastErrorValue = typed;
        this.notify();
        return { ok: false, error: typed };
      }
      const playerId = this.port.playerId;
      const hostId = this.port.hostId;
      const isHost = this.port.isHost;
      if (
        !isNonEmptyPrintable(roomId, 128) ||
        !isNonEmptyPrintable(playerId, 128) ||
        (!isHost && !isNonEmptyPrintable(hostId, 128)) ||
        (isHost && hostId !== null && hostId !== playerId)
      ) {
        this.detachPort();
        try {
          this.port.leaveRoom();
        } catch (error: unknown) {
          void error;
        }
        this.phaseValue = 'idle';
        const typed = new PlaygamaMultiplayerError('invalid_response', 'session');
        this.lastErrorValue = typed;
        return { ok: false, error: typed };
      }
      this.joined = true;
      this.roomIdValue = roomId;
      this.hostId = isHost ? playerId : hostId;
      this.hostRole = isHost;
      this.matchHostId = null;
      this.matchIdValue = null;
      this.matchStartValue = null;
      this.matchEndValue = null;
      this.latestSnapshotValue = null;
      this.abortReasonValue = null;
      this.seatValue = null;
      this.perspectiveValue = null;
      this.localReady = false;
      this.readyPlayers.clear();
      this.announcedRatings.clear();
      this.helloHostId = null;
      this.hostMatch = null;
      this.replayLog = null;
      this.retiredHumanIds.clear();
      this.phaseValue = 'lobby';
      if (this.hostRole) {
        this.broadcastLobby();
      } else {
        this.sendHello();
        this.notify();
      }
      return { ok: true, roomId, isHost: this.hostRole };
    });
  }

  private sendHello(): void {
    const hostId = this.hostId;
    const localId = this.port.playerId;
    if (hostId === null || localId === null || hostId === localId || this.phaseValue !== 'lobby') {
      return;
    }
    const message: PlaygamaHelloMessage = {
      v: PLAYGAMA_PROTOCOL_VERSION,
      game: PLAYGAMA_GAME_ID,
      rulesetVersion: PLAYGAMA_RULESET_VERSION,
      mode: this.mode,
      rating: this.localRatingSnapshot(),
    };
    if (this.trySend('hello', message, 'host')) this.helloHostId = hostId;
  }

  /** Host-only lobby state broadcast; also updates the host's own lobby view. */
  private broadcastLobby(): void {
    if (!this.hostRole || this.phaseValue !== 'lobby') return;
    const localId = this.port.playerId;
    const roomId = this.roomIdValue;
    if (localId === null || roomId === null) return;
    const reported = this.port.players;
    const hasLocal = reported.some((player) => player.id === localId);
    const roster: readonly PlaygamaRoomPlayer[] = hasLocal
      ? reported
      : [
          {
            id: localId,
            name: (this.playerName ?? '').slice(0, MAX_PLAYER_NAME_LENGTH),
            isHost: true,
            properties: {},
          },
          ...reported,
        ];
    const presentIds = new Set(roster.map((player) => player.id));
    presentIds.add(localId);
    for (const id of [...this.readyPlayers]) {
      if (!presentIds.has(id)) this.readyPlayers.delete(id);
    }
    for (const id of [...this.announcedRatings.keys()]) {
      if (!presentIds.has(id)) this.announcedRatings.delete(id);
    }
    if (this.localReady) this.readyPlayers.add(localId);
    else this.readyPlayers.delete(localId);
    const maxPlayers = PLAYGAMA_MAX_PLAYERS_BY_MODE[this.mode];
    const readyGuests = [...this.readyPlayers]
      .filter((id) => id !== localId && presentIds.has(id))
      .sort(compareIds);
    const humans = this.localReady ? [localId, ...readyGuests].slice(0, maxPlayers) : [];
    const seatById = new Map(humans.map((id, index) => [id, index]));
    const players: PlaygamaLobbyPlayer[] = roster.map((player) => {
      const ready = this.readyPlayers.has(player.id);
      return {
        playerId: player.id,
        name: player.name.slice(0, MAX_PLAYER_NAME_LENGTH),
        ready,
        seat: ready ? (seatById.get(player.id) ?? null) : null,
      };
    });
    const canStart =
      this.localReady &&
      (this.mode === 'duel' ? humans.length === 2 : humans.length >= 1 && humans.length <= maxPlayers);
    const payload: PlaygamaLobbyState = {
      v: PLAYGAMA_PROTOCOL_VERSION,
      game: PLAYGAMA_GAME_ID,
      rulesetVersion: PLAYGAMA_RULESET_VERSION,
      mode: this.mode,
      hostId: localId,
      roomId,
      maxPlayers,
      players,
      canStart,
    };
    this.lobbyValue = payload;
    this.trySend('lobby_state', payload, 'others');
    this.notify();
  }

  private async maybeAutoStartDuel(): Promise<void> {
    if (!this.hostRole || this.phaseValue !== 'lobby' || this.mode !== 'duel' || !this.localReady) {
      return;
    }
    const localId = this.port.playerId;
    if (localId === null) return;
    const presentIds = new Set(this.port.players.map((player) => player.id));
    const readyGuests = [...this.readyPlayers].filter((id) => id !== localId && presentIds.has(id));
    if (readyGuests.length < 1) return;
    await this.startHostMatch();
  }

  private generateMatchId(): string {
    const candidate =
      this.nextMatchId !== undefined
        ? this.nextMatchId()
        : `pg-${Math.floor(this.clockNow()).toString(36)}-${this.joinSequence}-${this.matchCounter}`;
    this.matchCounter += 1;
    if (typeof candidate !== 'string' || !MATCH_ID_PATTERN.test(candidate)) {
      throw new PlaygamaRoomSessionError('invalid_argument', 'nextMatchId returned an unsafe id');
    }
    return candidate;
  }

  private pickSeed(): number {
    if (this.fixedSeed !== undefined) return this.fixedSeed;
    const seed = this.nextSeed !== undefined ? this.nextSeed() : Math.floor(Math.random() * 0x1_0000_0000);
    if (typeof seed !== 'number' || !Number.isFinite(seed)) {
      throw new PlaygamaRoomSessionError('invalid_argument', 'nextSeed returned a non-finite seed');
    }
    return seed;
  }

  private async startHostMatch(): Promise<PlaygamaHostStartResult> {
    const localId = this.port.playerId;
    if (!this.hostRole || localId === null || !this.port.isHost || !isNonEmptyPrintable(localId, 128)) {
      return { ok: false, reason: 'not_host' };
    }
    if (this.phaseValue !== 'lobby') return { ok: false, reason: 'not_lobby' };
    if (!this.localReady) return { ok: false, reason: 'not_ready' };
    const roomId = this.roomIdValue;
    if (roomId === null) return { ok: false, reason: 'not_lobby' };
    const maxPlayers = PLAYGAMA_MAX_PLAYERS_BY_MODE[this.mode];
    const reported = this.port.players;
    const presentIds = new Set(reported.map((player) => player.id));
    presentIds.add(localId);
    const readyGuests = [...this.readyPlayers]
      .filter((id) => id !== localId && presentIds.has(id))
      .sort(compareIds);
    const humanIds = [localId, ...readyGuests].slice(0, maxPlayers);
    if (humanIds.length < (this.mode === 'duel' ? 2 : 1)) {
      return { ok: false, reason: 'not_enough_players' };
    }

    let matchId: string;
    let seed: number;
    try {
      matchId = this.generateMatchId();
      seed = this.pickSeed();
    } catch (error: unknown) {
      this.lastErrorValue =
        error instanceof PlaygamaRoomSessionError ? error : new PlaygamaRoomSessionError('invalid_argument');
      return { ok: false, reason: 'invalid_configuration' };
    }
    const nameOf = (playerId: string): string => {
      const found = reported.find((player) => player.id === playerId);
      if (found !== undefined) return found.name.slice(0, MAX_PLAYER_NAME_LENGTH);
      if (playerId === localId) return (this.playerName ?? '').slice(0, MAX_PLAYER_NAME_LENGTH);
      return 'Player';
    };
    const seats: PlaygamaSeatAssignment[] = humanIds.map((playerId, seat) => ({
      playerId,
      seat,
      name: nameOf(playerId),
    }));
    const botSeats = Array.from({ length: maxPlayers - seats.length }, (_, index) => seats.length + index);

    let ratedPair: PlaygamaRatedStart | null = null;
    if (this.mode === 'duel' && this.rating !== null) {
      const guestId = humanIds[1];
      if (guestId === undefined) return { ok: false, reason: 'not_enough_players' };
      const opponent = this.announcedRatings.get(guestId);
      if (opponent === undefined) return { ok: false, reason: 'missing_opponent_rating' };
      const own = this.localRatingSnapshot();
      if (own === null) return { ok: false, reason: 'rating_start_failed' };
      ratedPair = { a: own, b: copyRatingPlayer(opponent) };
      const start = await this.rating.startMatch({
        matchId,
        perspective: 'A',
        a: ratedPair.a,
        b: ratedPair.b,
      });
      this.ratingStartResultValue = start;
      if (start.status !== 'started') {
        this.notify();
        return { ok: false, reason: 'rating_start_failed' };
      }
    }

    let engine: PlaygamaHostMatch;
    try {
      engine = new PlaygamaHostMatch({
        matchId,
        roomId,
        mode: this.mode,
        inputClass: this.inputClass,
        seed,
        levelId: this.levelId,
        seats,
        botSeats,
        rating: ratedPair,
        now: this.clockNow,
        snapshotEveryTicks: this.snapshotEveryTicks,
        ...(this.inputRatePerSecond !== undefined ? { inputRatePerSecond: this.inputRatePerSecond } : {}),
        ...(this.inputBurst !== undefined ? { inputBurst: this.inputBurst } : {}),
        ...(this.createKernel !== undefined ? { kernelFactory: this.createKernel } : {}),
        ...(this.restoreKernel !== undefined ? { restoreKernel: this.restoreKernel } : {}),
        ...(this.kernelMatchId !== undefined ? { kernelMatchId: this.kernelMatchId } : {}),
        ...(this.modifiers !== undefined ? { modifiers: this.modifiers } : {}),
        ...(this.hero !== 0 ? { hero: this.hero } : {}),
      });
    } catch {
      this.lastErrorValue = new PlaygamaRoomSessionError(
        'invalid_argument',
        'host match configuration failed',
      );
      return { ok: false, reason: 'invalid_configuration' };
    }
    const matchStart: PlaygamaMatchStart = {
      v: PLAYGAMA_PROTOCOL_VERSION,
      game: PLAYGAMA_GAME_ID,
      rulesetVersion: PLAYGAMA_RULESET_VERSION,
      mode: this.mode,
      inputClass: this.inputClass,
      roomId,
      matchId,
      seed,
      tickRate: PLAYGAMA_MATCH_TICK_RATE,
      snapshotEveryTicks: this.snapshotEveryTicks,
      levelId: this.levelId,
      maxPlayers: this.mode === 'duel' ? 2 : 4,
      seats,
      botSeats,
      rating: ratedPair,
      replayConfig: engine.replayConfig,
    };

    this.matchIdValue = matchId;
    this.matchStartValue = matchStart;
    this.matchHostId = localId;
    this.hostMatch = engine;
    this.replayLog = null;
    this.retiredHumanIds.clear();
    this.latestSnapshotValue = null;
    this.matchEndValue = null;
    this.abortReasonValue = null;
    this.seatValue = 0;
    this.perspectiveValue = this.mode === 'duel' ? 'A' : null;
    this.inputSeq = 0;
    this.phaseValue = 'active';
    this.readyPlayers.clear();
    this.lobbyValue = null;
    this.trySend('match_start', matchStart, 'others');
    this.startHostTicker();
    this.notify();
    return { ok: true, matchId };
  }

  private async processHostBatch(batch: PlaygamaHostAdvanceBatch): Promise<PlaygamaHostAdvanceResult> {
    let snapshotsSent = 0;
    const chunks = batch.replayChunks;
    let chunkIndex = 0;
    for (const snapshot of batch.snapshots) {
      while (chunkIndex < chunks.length) {
        const chunk = chunks[chunkIndex];
        if (chunk === undefined || chunk.toTick > snapshot.tick) break;
        this.trySend('replay_chunk', chunk, 'others');
        chunkIndex += 1;
      }
      this.latestSnapshotValue = snapshot;
      if (this.trySend('snapshot', snapshot, 'others')) snapshotsSent += 1;
    }
    while (chunkIndex < chunks.length) {
      this.trySend('replay_chunk', chunks[chunkIndex], 'others');
      chunkIndex += 1;
    }
    let end: PlaygamaMatchEnd | null = null;
    if (batch.result !== null && batch.result.reason !== 'aborted') {
      end = await this.finishHostMatch(batch.result, false);
    } else {
      this.notify();
    }
    return {
      snapshotsSent,
      ticksStepped: batch.ticksStepped,
      finished: batch.result !== null || this.phaseValue === 'ended',
      end,
    };
  }

  private async finishHostMatch(
    result: PlaygamaHostMatchResult,
    localForfeit: boolean,
  ): Promise<PlaygamaMatchEnd | null> {
    if (this.phaseValue === 'ended') return this.matchEndValue;
    if (this.phaseValue !== 'active') return null;
    const roomId = this.roomIdValue;
    if (roomId === null) return null;
    const end: PlaygamaMatchEnd = {
      v: PLAYGAMA_PROTOCOL_VERSION,
      game: PLAYGAMA_GAME_ID,
      rulesetVersion: PLAYGAMA_RULESET_VERSION,
      roomId,
      matchId: result.matchId,
      mode: result.mode,
      reason: result.reason === 'forfeit' ? 'forfeit' : 'completed',
      outcome: result.outcome,
      winnerPlayerIds: [...result.winnerPlayerIds],
      score: [...result.score],
      tick: result.tick,
      finalSnapshot: result.finalSnapshot,
      rating: result.rating,
    };
    this.matchEndValue = end;
    this.phaseValue = 'ended';
    this.abortReasonValue = null;
    this.replayLog = null;
    this.retiredHumanIds.clear();
    this.stopHostTicker();
    const perspective = this.perspectiveValue;
    if (
      !localForfeit &&
      end.rating !== null &&
      this.mode === 'duel' &&
      this.rating !== null &&
      perspective !== null &&
      this.ratingStartResultValue?.status === 'started'
    ) {
      this.ratingResultValue = await this.rating.completeMatch({
        matchId: end.matchId,
        perspective,
        input: end.rating.input,
        proposal: end.rating.proposal,
      });
    }
    this.trySend('match_end', end, 'others');
    this.notify();
    return end;
  }

  private abortHost(reason: PlaygamaRoomAbortReason, broadcast: boolean): void {
    if (
      this.phaseValue === 'idle' ||
      this.phaseValue === 'ended' ||
      this.phaseValue === 'aborted' ||
      this.phaseValue === 'left'
    ) {
      return;
    }
    if (this.hostMatch !== null && this.hostMatch.result === null) this.hostMatch.abort();
    const roomId = this.roomIdValue;
    const matchId = this.matchIdValue;
    this.phaseValue = 'aborted';
    this.abortReasonValue = reason;
    this.replayLog = null;
    this.retiredHumanIds.clear();
    this.stopHostTicker();
    if (broadcast && roomId !== null && matchId !== null) {
      const payload: PlaygamaMatchAborted = {
        v: PLAYGAMA_PROTOCOL_VERSION,
        game: PLAYGAMA_GAME_ID,
        rulesetVersion: PLAYGAMA_RULESET_VERSION,
        roomId,
        matchId,
        mode: this.mode,
        reason: 'participant_left',
      };
      this.trySend('match_aborted', payload, 'others');
    }
    this.detachPort();
    this.notify();
  }

  private abortLocal(reason: PlaygamaRoomAbortReason): void {
    if (
      this.phaseValue === 'idle' ||
      this.phaseValue === 'ended' ||
      this.phaseValue === 'aborted' ||
      this.phaseValue === 'left'
    ) {
      return;
    }
    this.phaseValue = 'aborted';
    this.abortReasonValue = reason;
    this.replayLog = null;
    this.retiredHumanIds.clear();
    this.stopHostTicker();
    this.detachPort();
    this.notify();
  }

  private startHostTicker(): void {
    this.stopHostTicker();
    if (!this.autoTick || this.scheduler === null) return;
    this.lastTickAt = this.clockNow();
    try {
      this.tickerHandle = this.scheduler.setInterval(() => {
        this.handleHostTick();
      }, this.hostTickIntervalMs);
    } catch (error: unknown) {
      this.lastErrorValue = normalizeSessionError(error, 'session');
      this.tickerHandle = null;
    }
  }

  private handleHostTick(): void {
    if (
      this.closed ||
      this.disposed ||
      this.phaseValue !== 'active' ||
      !this.hostRole ||
      this.hostMatch === null ||
      this.hostMatch.result !== null
    ) {
      return;
    }
    const now = this.clockNow();
    if (!Number.isFinite(now)) return;
    const delta = Math.max(0, Math.min(now - this.lastTickAt, this.maxCatchUpMs));
    this.lastTickAt = now;
    if (delta <= 0) return;
    void this.enqueue(async () => {
      if (
        this.closed ||
        this.disposed ||
        this.phaseValue !== 'active' ||
        !this.hostRole ||
        this.hostMatch === null ||
        this.hostMatch.result !== null
      ) {
        return;
      }
      const batch = this.hostMatch.advanceMs(delta, DEFAULT_MAX_TICKS_PER_ADVANCE);
      await this.processHostBatch(batch);
    }).catch((error: unknown) => {
      this.lastErrorValue = normalizeSessionError(error, 'session');
    });
  }

  private stopHostTicker(): void {
    if (this.tickerHandle === null) return;
    const handle = this.tickerHandle;
    this.tickerHandle = null;
    if (this.scheduler === null) return;
    try {
      this.scheduler.clearInterval(handle);
    } catch (error: unknown) {
      void error;
    }
  }

  private async handlePortEvent(event: PlaygamaMultiplayerEvent): Promise<void> {
    if (this.disposed || this.closed || this.phaseValue === 'idle') return;
    switch (event.type) {
      case 'message':
        await this.handleMessage(event.message);
        break;
      case 'players-changed':
        await this.handlePlayersChanged();
        break;
      case 'host-changed':
        await this.handleHostChanged(event.hostId, event.isHost);
        break;
      case 'left':
        this.handlePortLeft(event.reason);
        break;
      case 'state':
      case 'room-updated':
        break;
    }
  }

  private async handleMessage(message: PlaygamaIncomingMessage): Promise<void> {
    if (this.hostRole) {
      await this.handleHostMessage(message);
    } else {
      await this.handleGuestMessage(message);
    }
  }

  private async handleHostMessage(message: PlaygamaIncomingMessage): Promise<void> {
    const from = message.from;
    if (!isNonEmptyPrintable(from, 128) || from === this.port.playerId) return;
    const member = this.port.players.some((player) => player.id === from);
    switch (message.type) {
      case 'hello': {
        if (!member || this.phaseValue !== 'lobby') return;
        const parsed = parsePlaygamaHelloMessage(message.data);
        if (parsed === null || parsed.mode !== this.mode) return;
        if (parsed.rating !== null) this.announcedRatings.set(from, parsed.rating);
        else this.announcedRatings.delete(from);
        this.broadcastLobby();
        await this.maybeAutoStartDuel();
        return;
      }
      case 'ready': {
        if (!member || this.phaseValue !== 'lobby') return;
        const parsed = parsePlaygamaReadyMessage(message.data);
        if (parsed === null) return;
        if (parsed.rating !== null) this.announcedRatings.set(from, parsed.rating);
        else if (parsed.ready) this.announcedRatings.delete(from);
        if (parsed.ready) this.readyPlayers.add(from);
        else this.readyPlayers.delete(from);
        this.broadcastLobby();
        await this.maybeAutoStartDuel();
        return;
      }
      case 'input': {
        if (this.phaseValue !== 'active' || this.hostMatch === null) return;
        const data: unknown = message.data;
        if (!isRecord(data) || !Object.hasOwn(data, 'input') || typeof data.seq !== 'number') {
          return;
        }
        this.hostMatch.acceptInput(from, data.seq, data.input);
        return;
      }
      case 'forfeit': {
        if (this.phaseValue !== 'active' || this.hostMatch === null) return;
        const parsed = parsePlaygamaForfeitMessage(message.data);
        if (parsed === null || parsed.matchId !== this.matchIdValue || !member) return;
        if (this.hostMatch.result !== null || this.hostMatch.seatForPlayer(from) === null) return;
        if (this.mode === 'siege') {
          this.abortHost('participant_left', true);
          return;
        }
        const result = this.hostMatch.forfeit(from);
        await this.finishHostMatch(result, false);
        return;
      }
      default:
        return;
    }
  }

  private async handleGuestMessage(message: PlaygamaIncomingMessage): Promise<void> {
    const from = message.from;
    const expectedHost = this.port.hostId ?? this.hostId ?? this.matchHostId;
    if (expectedHost === null || from !== expectedHost || from === this.port.playerId) return;
    switch (message.type) {
      case 'lobby_state': {
        if (this.phaseValue !== 'lobby') return;
        const parsed = parsePlaygamaLobbyState(message.data);
        if (
          parsed === null ||
          parsed.mode !== this.mode ||
          parsed.hostId !== this.hostId ||
          parsed.roomId !== this.roomIdValue
        ) {
          return;
        }
        this.lobbyValue = parsed;
        if (this.helloHostId !== this.hostId) this.sendHello();
        this.notify();
        return;
      }
      case 'match_start': {
        await this.handleGuestMatchStart(message);
        return;
      }
      case 'snapshot': {
        if (
          (this.phaseValue !== 'starting' && this.phaseValue !== 'active') ||
          this.matchStartValue === null
        ) {
          return;
        }
        const parsed = parsePlaygamaSnapshotPayload(message.data);
        if (
          parsed === null ||
          parsed.roomId !== this.roomIdValue ||
          parsed.matchId !== this.matchIdValue ||
          parsed.snapshot.mode !== (this.mode === 'duel' ? 'duel' : 'survival')
        ) {
          return;
        }
        const previous = this.latestSnapshotValue;
        if (parsed.seq <= (previous?.seq ?? 0)) return;
        if (previous !== null && parsed.tick < previous.tick) return;
        this.latestSnapshotValue = parsed;
        this.notify();
        return;
      }
      case 'replay_chunk': {
        if (
          (this.phaseValue !== 'starting' && this.phaseValue !== 'active') ||
          this.matchStartValue === null
        ) {
          return;
        }
        const parsed = parsePlaygamaReplayChunk(message.data);
        if (parsed === null || parsed.roomId !== this.roomIdValue || parsed.matchId !== this.matchIdValue) {
          return;
        }
        const log = this.replayLog;
        if (log === null) return;
        log.applyChunk(parsed);
        return;
      }
      case 'match_end': {
        await this.handleGuestMatchEnd(message);
        return;
      }
      case 'match_aborted': {
        if (
          (this.phaseValue !== 'active' && this.phaseValue !== 'starting') ||
          this.matchStartValue === null
        ) {
          return;
        }
        const parsed = parsePlaygamaMatchAborted(message.data);
        if (
          parsed === null ||
          parsed.roomId !== this.roomIdValue ||
          parsed.matchId !== this.matchIdValue ||
          parsed.mode !== this.mode
        ) {
          return;
        }
        this.abortLocal(parsed.reason);
        return;
      }
      default:
        return;
    }
  }

  private async handleGuestMatchStart(message: PlaygamaIncomingMessage): Promise<void> {
    if (this.phaseValue !== 'lobby' || this.matchStartValue !== null) return;
    const parsed = parsePlaygamaMatchStart(message.data);
    const expectedHost = this.port.hostId ?? this.hostId;
    if (
      parsed === null ||
      parsed.roomId !== this.roomIdValue ||
      parsed.mode !== this.mode ||
      message.from !== expectedHost
    ) {
      return;
    }
    const hostSeat = parsed.seats[0];
    if (hostSeat === undefined || hostSeat.playerId !== message.from) return;
    const localId = this.port.playerId;
    if (localId === null) return;
    const localSeat = parsed.seats.find((seat) => seat.playerId === localId)?.seat;
    // A room member without a seat is a spectator: it stays in lobby, never
    // creating a kernel or accepting snapshots.
    if (localSeat === undefined) return;
    const perspective: PlayerSlot | null = parsed.mode === 'duel' ? (localSeat === 0 ? 'A' : 'B') : null;
    this.phaseValue = 'starting';
    this.matchIdValue = parsed.matchId;
    this.matchStartValue = parsed;
    this.matchHostId = message.from;
    this.replayLog = new PlaygamaReplayLog(parsed.replayConfig);
    this.retiredHumanIds.clear();
    this.latestSnapshotValue = null;
    this.matchEndValue = null;
    this.abortReasonValue = null;
    this.seatValue = localSeat;
    this.perspectiveValue = perspective;
    this.inputSeq = 0;
    this.ratingStartResultValue = null;
    this.ratingResultValue = null;
    this.lobbyValue = null;
    this.notify();
    if (parsed.rating !== null && this.rating !== null && perspective !== null) {
      const start = await this.rating.startMatch({
        matchId: parsed.matchId,
        perspective,
        a: parsed.rating.a,
        b: parsed.rating.b,
      });
      this.ratingStartResultValue = start;
    }
    if (this.phaseValue === 'starting' && this.matchIdValue === parsed.matchId) {
      this.phaseValue = 'active';
      this.notify();
    }
  }

  private async handleGuestMatchEnd(message: PlaygamaIncomingMessage): Promise<void> {
    if (this.phaseValue !== 'active' && this.phaseValue !== 'starting' && this.phaseValue !== 'ended') {
      return;
    }
    const expectedHost = this.port.hostId ?? this.hostId;
    if (this.matchStartValue === null || message.from !== expectedHost) return;
    const parsed = parsePlaygamaMatchEnd(message.data);
    if (
      parsed === null ||
      parsed.roomId !== this.roomIdValue ||
      parsed.matchId !== this.matchIdValue ||
      parsed.mode !== this.mode
    ) {
      return;
    }
    if (this.phaseValue === 'ended') {
      // Repeated delivery of the same match_end: the pure rating session is
      // idempotent by matchId, so this yields `duplicate` without new writes.
      if (
        parsed.rating !== null &&
        this.rating !== null &&
        this.perspectiveValue !== null &&
        this.ratingStartResultValue?.status === 'started'
      ) {
        this.ratingResultValue = await this.rating.completeMatch({
          matchId: parsed.matchId,
          perspective: this.perspectiveValue,
          input: parsed.rating.input,
          proposal: parsed.rating.proposal,
        });
        this.notify();
      }
      return;
    }
    this.matchEndValue = parsed;
    this.phaseValue = 'ended';
    this.abortReasonValue = null;
    this.replayLog = null;
    this.retiredHumanIds.clear();
    this.stopHostTicker();
    this.notify();
    if (
      parsed.rating !== null &&
      this.rating !== null &&
      this.perspectiveValue !== null &&
      this.ratingStartResultValue?.status === 'started'
    ) {
      this.ratingResultValue = await this.rating.completeMatch({
        matchId: parsed.matchId,
        perspective: this.perspectiveValue,
        input: parsed.rating.input,
        proposal: parsed.rating.proposal,
      });
      this.notify();
    }
  }

  private async handlePlayersChanged(): Promise<void> {
    if (this.phaseValue === 'lobby') {
      if (this.hostRole) this.broadcastLobby();
      return;
    }
    if (this.phaseValue !== 'active') return;
    if (this.hostRole) {
      if (this.hostMatch === null || this.hostMatch.result !== null) return;
      const presentIds = new Set(this.port.players.map((player) => player.id));
      const localId = this.port.playerId;
      const missing = this.hostMatch.seats.filter(
        (seat) =>
          seat.playerId !== localId &&
          !presentIds.has(seat.playerId) &&
          !this.retiredHumanIds.has(seat.playerId),
      );
      if (missing.length === 0) return;
      if (this.mode === 'duel') {
        const absent = missing[0];
        if (absent === undefined) return;
        const result = this.hostMatch.forfeit(absent.playerId);
        await this.finishHostMatch(result, false);
      } else {
        this.abortHost('participant_left', true);
      }
      return;
    }
    const presentIds = new Set(this.port.players.map((player) => player.id));
    const localId = this.port.playerId;
    if (localId === null) return;
    const hostLost =
      this.matchHostId === null ||
      !presentIds.has(this.matchHostId) ||
      this.port.hostId !== this.matchHostId ||
      this.port.isHost;
    if (!hostLost) return;
    const newHostId = this.port.isHost ? localId : this.port.hostId;
    if (newHostId === null) {
      this.abortLocal('replay_incomplete');
      return;
    }
    await this.handleActiveHostChanged(newHostId);
  }

  private async handleHostChanged(eventHostId: string | null, eventIsHost: boolean): Promise<void> {
    void eventIsHost;
    if (
      this.phaseValue === 'aborted' ||
      this.phaseValue === 'ended' ||
      this.phaseValue === 'idle' ||
      this.phaseValue === 'left' ||
      this.phaseValue === 'joining'
    ) {
      return;
    }
    const localId = this.port.playerId;
    if (localId === null) return;
    const newHostId = eventHostId ?? this.port.hostId;
    if (this.phaseValue === 'active' || this.phaseValue === 'starting') {
      if (newHostId === null) {
        this.abortLocal('replay_incomplete');
        return;
      }
      await this.handleActiveHostChanged(newHostId);
      return;
    }
    // Lobby host migration: the new host restarts a clean ready handshake.
    if (newHostId === null || !isNonEmptyPrintable(newHostId, 128)) return;
    const becameHost = newHostId === localId && this.port.isHost;
    if (newHostId === this.hostId && becameHost === this.hostRole) return;
    this.hostId = newHostId;
    this.hostRole = becameHost;
    this.localReady = false;
    this.readyPlayers.clear();
    this.announcedRatings.clear();
    this.helloHostId = null;
    this.lobbyValue = null;
    try {
      this.port.setPlayerProperties({ ready: false });
    } catch (error: unknown) {
      this.lastErrorValue = normalizeSessionError(error, 'session');
    }
    if (this.hostRole) {
      this.broadcastLobby();
    } else {
      this.sendHello();
      this.notify();
    }
  }

  /**
   * Reconciles an active match after the relay reports a different host (or
   * the old host disappeared). A promoted guest restores the deterministic
   * kernel from its replay log; other guests only switch the expected sender.
   * A still-connected old host is demoted to a follower and discards its
   * obsolete local authority without emitting a fake result.
   */
  private async handleActiveHostChanged(newHostId: string): Promise<void> {
    if (this.phaseValue !== 'active' && this.phaseValue !== 'starting') return;
    const localId = this.port.playerId;
    if (localId === null) return;
    const reportedHost = this.port.hostId;
    if (reportedHost !== null && newHostId !== reportedHost) return;
    if (newHostId === localId) {
      if (!this.port.isHost) return;
      if (this.hostRole && this.hostMatch !== null && this.matchHostId === localId) return;
      await this.promoteToHostFromReplay();
      return;
    }
    if (this.hostRole) {
      // Role transfer without disconnect: stop simulating and follow the new host.
      this.stopHostTicker();
      if (this.hostMatch !== null) {
        if (this.hostMatch.result === null) this.hostMatch.abort();
        this.hostMatch = null;
      }
      this.replayLog = null;
      this.retiredHumanIds.clear();
    }
    this.hostRole = false;
    this.hostId = newHostId;
    this.matchHostId = newHostId;
    this.notify();
  }

  /**
   * Restores the active match from contiguous replay chunks and verifies the
   * restored checkpoint against the last confirmed snapshot. Any missing,
   * divergent or unsupported checkpoint aborts locally; it never fabricates a
   * match_end or touches the pending rating snapshot.
   */
  private async promoteToHostFromReplay(): Promise<void> {
    const localId = this.port.playerId;
    const start = this.matchStartValue;
    const log = this.replayLog;
    const latest = this.latestSnapshotValue;
    this.stopHostTicker();
    if (localId === null || start === null || log === null) {
      this.replayLog = null;
      this.abortLocal('replay_incomplete');
      return;
    }
    let replay: MatchReplay;
    try {
      replay = log.toReplay();
    } catch {
      this.replayLog = null;
      this.abortLocal('replay_incomplete');
      return;
    }
    const confirmedTick = latest?.tick ?? 0;
    if (replay.tick !== confirmedTick || replay.tick !== log.tick) {
      this.replayLog = null;
      this.abortLocal('replay_incomplete');
      return;
    }
    if (latest !== null) {
      const expectedMode = this.mode === 'duel' ? 'duel' : 'survival';
      if (
        latest.matchId !== start.matchId ||
        latest.roomId !== start.roomId ||
        latest.snapshot.tick !== replay.tick ||
        latest.snapshot.mode !== expectedMode
      ) {
        this.replayLog = null;
        this.abortLocal('replay_incomplete');
        return;
      }
    }
    if (this.createKernel !== undefined && this.restoreKernel === undefined) {
      this.replayLog = null;
      this.abortLocal('host_migration_unsupported');
      return;
    }
    const config = replay.config;
    let engine: PlaygamaHostMatch;
    try {
      engine = new PlaygamaHostMatch({
        matchId: start.matchId,
        roomId: start.roomId,
        mode: start.mode,
        inputClass: start.inputClass,
        seed: start.seed,
        levelId: start.levelId,
        seats: start.seats,
        botSeats: start.botSeats,
        rating: start.rating,
        now: this.clockNow,
        snapshotEveryTicks: start.snapshotEveryTicks,
        ...(this.inputRatePerSecond !== undefined ? { inputRatePerSecond: this.inputRatePerSecond } : {}),
        ...(this.inputBurst !== undefined ? { inputBurst: this.inputBurst } : {}),
        ...(this.createKernel !== undefined ? { kernelFactory: this.createKernel } : {}),
        ...(this.restoreKernel !== undefined ? { restoreKernel: this.restoreKernel } : {}),
        hero: config.hero ?? 0,
        kernelMatchId: config.matchId ?? 1,
        ...(config.modifiers !== undefined ? { modifiers: config.modifiers } : {}),
        resume: {
          replay,
          snapshotSeq: latest?.seq ?? 0,
          lastSnapshotTick: latest?.tick ?? replay.tick,
          ...(latest !== null ? { confirmedSnapshot: latest.snapshot } : {}),
          lastAcceptedSeq: log.lastSeq(),
        },
      });
    } catch {
      this.replayLog = null;
      this.abortLocal('replay_incomplete');
      return;
    }

    this.replayLog = null;
    this.hostRole = true;
    this.hostId = localId;
    this.matchHostId = localId;
    this.hostMatch = engine;
    this.retiredHumanIds.clear();
    const presentIds = new Set(this.port.players.map((player) => player.id));
    for (const seat of start.seats) {
      if (seat.playerId !== localId && !presentIds.has(seat.playerId)) {
        this.retiredHumanIds.add(seat.playerId);
      }
    }
    this.startHostTicker();
    this.notify();
    if (latest?.snapshot.finished === true) {
      try {
        const batch = engine.advanceTicks(0);
        if (batch.result !== null && batch.result.reason !== 'aborted') {
          await this.finishHostMatch(batch.result, false);
        }
      } catch (error: unknown) {
        this.lastErrorValue = normalizeSessionError(error, 'session');
      }
    }
  }

  private handlePortLeft(reason: 'left' | 'connection_lost' | 'room_closed'): void {
    const mapped: PlaygamaRoomAbortReason =
      reason === 'connection_lost'
        ? 'transport_lost'
        : reason === 'room_closed'
          ? 'room_closed'
          : 'local_left';
    if (this.phaseValue === 'active' || this.phaseValue === 'starting') {
      if (this.hostRole) this.abortHost(mapped, false);
      else this.abortLocal(mapped);
      return;
    }
    if (this.phaseValue === 'lobby' || this.phaseValue === 'joining') {
      this.phaseValue = 'left';
      this.stopHostTicker();
      this.detachPort();
      this.notify();
    }
  }
}
