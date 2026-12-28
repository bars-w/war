/**
 * Application-level online controller for the Playgama Bridge artifact.
 *
 * Transport: Playgama Bridge Multiplayer through the SDK-free
 * `PlaygamaMultiplayerPort` (the concrete `PlaygamaMultiplayerAdapter` is
 * composed by `online-playgama.ts`). Gameplay: host-authoritative
 * `PlaygamaRoomSession` (host runs the kernel, guests only send input and
 * render validated host snapshots). This controller never imports own-server
 * modules (auth, tickets, WebSocket, OnlineMatchClient).
 *
 * Presentation reuses `OnlineMatchPlayback` through a small adapter that maps
 * the room session into the same `OnlineMatchState` shape the own-server
 * client exposes. The adapter only projects snapshots and forwards throttled
 * `SeatInput`; it never runs a simulation. A guest never gets a kernel from
 * this module.
 *
 * Rating: the personal Playgama ladder lives in Bridge Storage through the
 * pure `PlaygamaRatingSession`. If that storage cannot be read/validated, no
 * rating is invented: the dialog shows a notice and only friendly unrated
 * duels (explicitly marked) plus siege remain available. The public
 * `duel_rating_net` Sum table is read separately and hidden when unavailable.
 */
import type { SeatInput } from '../features/battle/kernel/match-kernel';
import type {
  PlaygamaMultiplayerPort,
  PlaygamaRoomPlayer,
} from '../features/online/playgama-multiplayer-port';
import { PlaygamaMultiplayerError } from '../features/online/playgama-multiplayer-port';
import type {
  PlaygamaInputClass,
  PlaygamaLobbyState,
  PlaygamaMatchEnd,
  PlaygamaMatchMode,
  PlaygamaMatchStart,
  PlaygamaSnapshotPayload,
} from '../features/online/playgama-room-protocol';
import { PlaygamaRoomSession, PlaygamaRoomSessionError } from '../features/online/playgama-room-session';
import type {
  PlaygamaEnterResult,
  PlaygamaForfeitOutcome,
  PlaygamaHostStartResult,
  PlaygamaRoomAbortReason,
  PlaygamaRoomPhase,
  PlaygamaRoomSessionOptions,
} from '../features/online/playgama-room-session';
import type {
  OnlineErrorInfo,
  OnlineMatchState,
  SendInputResult,
} from '../features/online/online-match-client';
import type { OnlineMatchEndPayload, OnlineMatchPlaybackClient } from '../features/online/online-playback';
import { OnlineMatchPlayback } from '../features/online/online-playback';
import type {
  MatchAbortedMessage,
  MatchEndMessage,
  MatchEndRating,
  MatchMode,
  MatchStartMessage,
  SnapshotMessage,
} from '../features/online/protocol';
import type {
  PlaygamaCompleteMatchResult,
  PlaygamaForfeitMatchResult,
  PlaygamaOpenSessionResult,
  PlaygamaRatingSession,
} from '../features/rating/playgama-rating-session';
import type { PlaygamaRatingLeaderboardReadResult } from '../platform/playgama/playgama-bridge-rating-adapter';
import type {
  HangarOnline,
  OnlineMode,
  OnlineNoticeView,
  OnlinePanelView,
  OnlineParticipantView,
  OnlinePhase,
  OnlineProfileView,
  OnlineRatingView,
  OnlineResultView,
} from '../ui/components/ui.types';
import type {
  OnlineControllerHost,
  OnlineMatchSession,
  OnlineMatchTerminal,
  OnlinePlaybackLike,
  OnlineSnapshotWaitResult,
} from './online-types';

export const PLAYGAMA_SNAPSHOT_TIMEOUT_MS = 5000;
export const PLAYGAMA_DEFAULT_INPUT_INTERVAL_MS = 1000 / 30;
export const PLAYGAMA_UNAVAILABLE_MESSAGE =
  'Сетевое лобби Playgama недоступно (нет подключения/токена). Одиночная игра и карьера работают как обычно.';
export const PLAYGAMA_RATING_UNAVAILABLE_MESSAGE =
  'Рейтинг Playgama недоступен: не удалось прочитать сохранённый рейтинг. Дуэль доступна только как дружеская — без рейтинга и без записи в таблицу.';
export const PLAYGAMA_RATING_LABEL = 'Рейтинг Playgama';
export const PLAYGAMA_LEADERBOARD_LABEL = 'Таблица Playgama · Дуэль';

export type PlaygamaMatchRatingResult = PlaygamaCompleteMatchResult | PlaygamaForfeitMatchResult;

export interface PlaygamaOnlineTimers {
  setTimeout(callback: () => void, delayMs: number): unknown;
  clearTimeout(handle: unknown): void;
}

const DEFAULT_TIMERS: PlaygamaOnlineTimers = {
  setTimeout(callback: () => void, delayMs: number): unknown {
    return globalThis.setTimeout(callback, delayMs);
  },
  clearTimeout(handle: unknown): void {
    globalThis.clearTimeout(handle as ReturnType<typeof globalThis.setTimeout>);
  },
};

/** Session options a caller may override (identity/mode/rating stay controller-owned). */
export type PlaygamaSessionOverrides = Partial<
  Pick<
    PlaygamaRoomSessionOptions,
    | 'playerName'
    | 'seed'
    | 'nextSeed'
    | 'nextMatchId'
    | 'levelId'
    | 'hero'
    | 'modifiers'
    | 'kernelMatchId'
    | 'createKernel'
    | 'snapshotEveryTicks'
    | 'inputRatePerSecond'
    | 'inputBurst'
    | 'now'
    | 'autoTick'
    | 'scheduler'
    | 'hostTickIntervalMs'
    | 'maxCatchUpMs'
  >
>;

export interface PlaygamaOnlineDriverOptions {
  readonly host: OnlineControllerHost;
  /** Creates the Bridge multiplayer port lazily, after `bridge.initialize()`. */
  readonly createPort: () => PlaygamaMultiplayerPort;
  readonly openRating: () => Promise<PlaygamaOpenSessionResult>;
  readonly readLeaderboard: () => Promise<PlaygamaRatingLeaderboardReadResult>;
  readonly createSession?: (options: PlaygamaRoomSessionOptions) => PlaygamaRoomSession;
  readonly sessionOverrides?: PlaygamaSessionOverrides;
  readonly inputClass?: PlaygamaInputClass;
  readonly inputIntervalMs?: number;
  readonly snapshotTimeoutMs?: number;
  readonly timers?: PlaygamaOnlineTimers;
  readonly now?: () => number;
  readonly createPlayback?: (
    client: OnlineMatchPlaybackClient,
    localSeat: number | null,
  ) => OnlinePlaybackLike;
}

type ControllerPhase = OnlinePhase | 'idle';

interface PlaygamaMatchRecord extends OnlineMatchSession {
  readonly session: PlaygamaRoomSession;
  readonly playbackClient: PlaygamaRoomPlaybackClient;
  finalized: boolean;
  terminalNotified: boolean;
}

interface SnapshotWaiterCleanup {
  readonly cancel: () => void;
}

// ---------------------------------------------------------------------------
// Pure mapping helpers (exported for tests).
// ---------------------------------------------------------------------------

function abortNotice(reason: PlaygamaRoomAbortReason | null): OnlineNoticeView {
  switch (reason) {
    case 'host_migration_unsupported':
      return {
        code: 'host_migration_unsupported',
        message:
          'Хост покинул матч. Продолжение боя в этой версии невозможно: результат и рейтинг не начислены.',
      };
    case 'participant_left':
      return {
        code: 'participant_left',
        message: 'Матч прерван: игрок покинул комнату. Результат и рейтинг не начислены.',
      };
    case 'transport_lost':
      return {
        code: 'transport_lost',
        message: 'Связь с сетевым лобби Playgama потеряна. Результат и рейтинг не начислены.',
      };
    case 'room_closed':
      return {
        code: 'room_closed',
        message: 'Комната Playgama закрыта. Результат и рейтинг не начислены.',
      };
    case 'local_forfeit':
      return {
        code: 'forfeit',
        message: 'Матч завершён досрочно. Результат и рейтинг не начислены.',
      };
    case 'local_left':
      return {
        code: 'match_cancelled',
        message: 'Матч прерван. Результат и рейтинг не начислены.',
      };
    default:
      return {
        code: 'playgama_aborted',
        message: 'Матч прерван. Результат и рейтинг не начислены.',
      };
  }
}

/** Maps SDK/session failures to safe notices without raw error text. */
export function noticeFromPlaygamaError(error: unknown): OnlineNoticeView {
  if (error instanceof PlaygamaMultiplayerError) {
    switch (error.code) {
      case 'not_supported':
      case 'not_initialized':
      case 'sdk_unavailable':
        return { code: 'playgama_unavailable', message: PLAYGAMA_UNAVAILABLE_MESSAGE };
      case 'already_in_room':
        return {
          code: 'playgama_already_in_room',
          message: 'Вы уже находитесь в комнате Playgama. Закройте прошлую комнату и повторите попытку.',
        };
      case 'not_in_room':
        return {
          code: 'playgama_not_in_room',
          message: 'Вы больше не находитесь в комнате Playgama. Начните поиск заново.',
        };
      case 'room_not_found':
        return {
          code: 'playgama_room_not_found',
          message: 'Комната Playgama не найдена. Начните поиск заново.',
        };
      case 'room_full':
        return { code: 'playgama_room_full', message: 'Комната Playgama уже заполнена. Попробуйте ещё раз.' };
      case 'room_closed':
        return {
          code: 'playgama_room_closed',
          message: 'Комната Playgama закрыта для новых игроков. Начните поиск заново.',
        };
      case 'connection_failed':
        return {
          code: 'playgama_connection_failed',
          message:
            'Не удалось подключиться к сетевому лобби Playgama. Проверьте подключение и повторите попытку.',
        };
      case 'invalid_request':
      case 'invalid_response':
        return {
          code: 'playgama_invalid_response',
          message: 'Сетевое лобби Playgama вернуло некорректный ответ. Повторите попытку.',
        };
      case 'disposed':
        return {
          code: 'playgama_session_closed',
          message: 'Сетевая сессия Playgama была закрыта. Повторите поиск.',
        };
      default:
        return {
          code: 'playgama_connection_failed',
          message: 'Не удалось выполнить действие в сетевом лобби Playgama. Повторите попытку.',
        };
    }
  }
  if (error instanceof PlaygamaRoomSessionError) {
    switch (error.code) {
      case 'session_closed':
        return {
          code: 'playgama_session_closed',
          message: 'Сетевая сессия Playgama была закрыта. Повторите поиск.',
        };
      case 'not_host':
        return { code: 'not_host', message: 'Это действие доступно только хосту комнаты.' };
      case 'not_active':
        return { code: 'match_not_active', message: 'Матч уже не активен. Начните поиск заново.' };
      case 'invalid_state':
        return {
          code: 'playgama_invalid_state',
          message: 'Комната Playgama уже изменила состояние. Повторите действие.',
        };
      case 'invalid_argument':
        return {
          code: 'playgama_invalid_request',
          message: 'Некорректные параметры сетевого боя. Повторите попытку.',
        };
      default:
        return {
          code: 'playgama_session_error',
          message: 'Не удалось выполнить действие в сетевом лобби Playgama. Повторите попытку.',
        };
    }
  }
  return {
    code: 'playgama_error',
    message: 'Не удалось выполнить действие в сетевом лобби Playgama. Повторите попытку.',
  };
}

function mapSnapshotPayload(payload: PlaygamaSnapshotPayload | null): SnapshotMessage | null {
  if (payload === null) return null;
  return {
    type: 'snapshot',
    protocolVersion: 1,
    roomId: payload.roomId,
    matchId: payload.matchId,
    seq: payload.seq,
    tick: payload.tick,
    serverTimeMs: payload.serverTimeMs,
    snapshot: payload.snapshot,
  };
}

function mapMatchStart(start: PlaygamaMatchStart): MatchStartMessage {
  return {
    type: 'match_start',
    protocolVersion: 1,
    roomId: start.roomId,
    matchId: start.matchId,
    mode: start.mode,
    rulesetVersion: '1',
    inputClass: start.inputClass,
    tickRate: 180,
    seats: start.seats.map((seat) => ({ playerId: seat.playerId, seat: seat.seat })),
    participants: start.seats.map((seat, index) => ({
      playerId: seat.playerId,
      ready: true,
      leader: index === 0,
    })),
  };
}

function endRatingFromPlaygama(
  mode: MatchMode,
  result: PlaygamaMatchRatingResult | null,
  selfPlayerId: string,
  startWasRated: boolean,
): MatchEndRating {
  if (mode !== 'duel' || !startWasRated || result === null) {
    return { status: mode === 'duel' && startWasRated ? 'failed' : 'not_applicable' };
  }
  switch (result.status) {
    case 'applied':
    case 'leaderboard-failed':
      return {
        status: 'applied',
        deltas: [
          {
            playerId: selfPlayerId,
            ratingBefore: result.newRating - result.delta,
            ratingAfter: result.newRating,
            delta: result.delta,
            matchesPlayedBefore: Math.max(0, result.matchesPlayed - (result.rated ? 1 : 0)),
            matchesPlayedAfter: result.matchesPlayed,
            tierId: 'playgama',
            tierName: 'Playgama',
          },
        ],
      };
    case 'duplicate':
      return { status: 'duplicate' };
    case 'storage-failed':
    case 'rejected':
      return { status: 'failed' };
  }
}

/** Builds the own-server-shaped end payload WarApp playbacks expect from a Playgama match_end. */
export function buildPlaygamaEndPayload(
  end: PlaygamaMatchEnd,
  ratingResult: PlaygamaMatchRatingResult | null,
  selfPlayerId: string,
  startWasRated: boolean,
): OnlineMatchEndPayload {
  return {
    type: 'match_end',
    protocolVersion: 1,
    roomId: end.roomId,
    matchId: end.matchId,
    mode: end.mode,
    rulesetVersion: '1',
    reason: end.reason,
    outcome: end.outcome,
    winnerPlayerIds: [...end.winnerPlayerIds],
    score: [...end.score],
    tick: end.tick,
    finalSnapshot: end.finalSnapshot,
    rating: endRatingFromPlaygama(end.mode, ratingResult, selfPlayerId, startWasRated),
  };
}

export interface PlaygamaResultContext {
  readonly selfPlayerId: string;
  readonly selfSeat: number;
  readonly selfPerspective: 'A' | 'B' | null;
  /** True when the match actually started as a rated Playgama duel. */
  readonly startWasRated: boolean;
  /** Current personal Playgama rating (used for honest unchanged values on failure). */
  readonly currentRating: number | null;
}

function playgamaRatingView(
  mode: OnlineMode,
  result: PlaygamaMatchRatingResult | null,
  context: PlaygamaResultContext,
): OnlineRatingView {
  if (!context.startWasRated) {
    return {
      status: 'not_applicable',
      delta: null,
      ratingBefore: context.currentRating,
      ratingAfter: context.currentRating,
      tierName: null,
      note:
        mode === 'siege'
          ? 'За совместную осаду рейтинг Playgama не начисляется.'
          : 'Дружеский бой без рейтинга: рейтинг Playgama не начислялся.',
    };
  }
  if (result === null) {
    return {
      status: 'failed',
      delta: null,
      ratingBefore: context.currentRating,
      ratingAfter: context.currentRating,
      tierName: null,
      note: 'Рейтинг за этот матч не начислен: не удалось подтвердить старт рейтингового матча.',
    };
  }
  switch (result.status) {
    case 'applied':
      return {
        status: 'applied',
        delta: result.delta,
        ratingBefore: result.newRating - result.delta,
        ratingAfter: result.newRating,
        tierName: null,
        note:
          result.leaderboard === 'unavailable'
            ? 'Публичная таблица Playgama недоступна; личный рейтинг обновлён.'
            : null,
      };
    case 'leaderboard-failed':
      return {
        status: 'applied',
        delta: result.delta,
        ratingBefore: result.newRating - result.delta,
        ratingAfter: result.newRating,
        tierName: null,
        note: 'Личный рейтинг обновлён, но публикация в таблицу Playgama не удалась.',
      };
    case 'duplicate':
      return {
        status: 'duplicate',
        delta: null,
        ratingBefore: null,
        ratingAfter: result.snapshot.rating,
        tierName: null,
        note: 'Результат этого матча уже был учтён ранее.',
      };
    case 'storage-failed':
      return {
        status: 'failed',
        delta: null,
        ratingBefore: result.snapshot.rating,
        ratingAfter: result.snapshot.rating,
        tierName: null,
        note: 'Рейтинг не изменён: не удалось сохранить результат в хранилище Playgama.',
      };
    case 'rejected':
      return {
        status: 'failed',
        delta: null,
        ratingBefore: result.snapshot.rating,
        ratingAfter: result.snapshot.rating,
        tierName: null,
        note: 'Рейтинг не изменён: предложение рейтинга отклонено проверкой.',
      };
  }
}

/** Converts Playgama match_end + personal rating settlement into the hangar result view. */
export function buildPlaygamaResultView(
  end: PlaygamaMatchEnd,
  ratingResult: PlaygamaMatchRatingResult | null,
  context: PlaygamaResultContext,
): OnlineResultView {
  const mode: OnlineMode = end.mode === 'siege' ? 'siege' : 'duel';
  const ownSide: 'A' | 'B' =
    mode === 'duel' ? (context.selfPerspective ?? (context.selfSeat === 1 ? 'B' : 'A')) : 'A';
  let outcome: OnlineResultView['outcome'];
  if (end.outcome === 'annulled') outcome = 'annulled';
  else if (end.outcome === 'draw') outcome = 'draw';
  else outcome = end.outcome === ownSide ? 'victory' : 'defeat';

  let title: string;
  let detail: string;
  if (outcome === 'annulled') {
    title = 'Матч аннулирован';
    detail = 'Результат матча аннулирован: рейтинг не изменён.';
  } else if (outcome === 'draw') {
    title = 'Ничья';
    detail =
      mode === 'duel'
        ? 'Счёт равный — победитель не определён.'
        : 'Осада завершилась вничью: команда не смогла прорваться к ядру.';
  } else if (outcome === 'victory') {
    title = 'Победа';
    detail =
      mode === 'siege'
        ? 'Осада отбита: команда удержала рубеж.'
        : end.reason === 'forfeit'
          ? 'Соперник покинул матч — победа присуждена вам.'
          : 'Вы победили соперника.';
  } else {
    title = 'Поражение';
    detail =
      mode === 'siege'
        ? 'Осада провалена: враг прорвался к ядру.'
        : end.reason === 'forfeit'
          ? 'Матч завершён досрочно: поражение засчитано.'
          : 'Соперник оказался сильнее.';
  }

  const ownIndex = mode === 'duel' && ownSide === 'B' ? 1 : 0;
  return {
    mode,
    outcome,
    serverOutcome: end.outcome,
    reason: end.reason,
    title,
    detail,
    score: [...end.score],
    ownScore: end.score[ownIndex] ?? null,
    opponentScore: end.score[1 - ownIndex] ?? null,
    rating: playgamaRatingView(mode, ratingResult, context),
    ratingLabel: PLAYGAMA_RATING_LABEL,
  };
}

// ---------------------------------------------------------------------------
// Playback client adapter over PlaygamaRoomSession.
// ---------------------------------------------------------------------------

function abortErrorInfo(): OnlineErrorInfo {
  return {
    code: 'disconnected',
    source: 'transport',
    message: 'Playgama multiplayer match aborted',
    httpStatus: null,
    retryable: false,
    closeCode: null,
    closeReason: null,
  };
}

/**
 * Narrow `OnlineMatchPlaybackClient` implemented over a room session. It
 * never simulates anything: snapshots are projected from `latestSnapshot`,
 * input is throttled and forwarded to `PlaygamaRoomSession.sendInput`.
 */
class PlaygamaRoomPlaybackClient implements OnlineMatchPlaybackClient {
  private readonly session: PlaygamaRoomSession;
  private readonly port: PlaygamaMultiplayerPort;
  private readonly now: () => number;
  private readonly inputIntervalMs: number;
  private readonly listeners = new Set<(state: OnlineMatchState) => void>();
  private stateValue!: OnlineMatchState;
  private lastSignature: string | null = null;
  private finalEnd: MatchEndMessage | null = null;
  private aborted = false;
  private lastSentAt = Number.NEGATIVE_INFINITY;

  constructor(options: {
    readonly session: PlaygamaRoomSession;
    readonly port: PlaygamaMultiplayerPort;
    readonly now: () => number;
    readonly inputIntervalMs: number;
  }) {
    this.session = options.session;
    this.port = options.port;
    this.now = options.now;
    this.inputIntervalMs = options.inputIntervalMs;
    this.refresh();
  }

  get state(): OnlineMatchState {
    return this.stateValue;
  }

  subscribe(listener: (state: OnlineMatchState) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  sendInput(input: SeatInput): SendInputResult {
    if (this.finalEnd !== null || this.aborted) return { sent: false, reason: 'match_not_active' };
    if (this.session.phase !== 'active') return { sent: false, reason: 'match_not_active' };
    const now = this.now();
    if (this.inputIntervalMs > 0 && now - this.lastSentAt < this.inputIntervalMs) {
      return { sent: false, reason: 'throttled' };
    }
    let result: ReturnType<PlaygamaRoomSession['sendInput']>;
    try {
      result = this.session.sendInput(input);
    } catch {
      return { sent: false, reason: 'transport_not_open' };
    }
    if (result.ok) {
      this.lastSentAt = now;
      return { sent: true, seq: result.seq };
    }
    switch (result.reason) {
      case 'rate_limited':
        return { sent: false, reason: 'throttled' };
      case 'invalid_input':
        return { sent: false, reason: 'invalid_input' };
      default:
        return { sent: false, reason: 'match_not_active' };
    }
  }

  setFinalEnd(end: MatchEndMessage): void {
    this.finalEnd = end;
    this.refresh();
  }

  markAborted(): void {
    this.aborted = true;
    this.refresh();
  }

  /** Rebuilds the projected state and notifies subscribers only when something changed. */
  refresh(): void {
    const next = this.buildState();
    const signature = this.buildSignature(next);
    if (signature === this.lastSignature && this.lastSignature !== null) return;
    this.lastSignature = signature;
    this.stateValue = next;
    for (const listener of [...this.listeners]) {
      try {
        listener(next);
      } catch (error: unknown) {
        console.error(error);
      }
    }
  }

  private buildState(): OnlineMatchState {
    const session = this.session;
    const start = session.matchStart;
    const match = start !== null ? mapMatchStart(start) : null;
    const latest = session.latestSnapshot;
    const snapshot =
      latest !== null && start !== null && latest.matchId === start.matchId && latest.roomId === start.roomId
        ? mapSnapshotPayload(latest)
        : null;
    const base = {
      welcome: null,
      room: null,
      match,
      snapshot,
      lastError: null,
      selfPlayerId: this.port.playerId,
      selfSeat: session.seat,
    };
    if (this.finalEnd !== null) {
      return {
        ...base,
        status: 'ended',
        matchEnd: this.finalEnd,
        matchAborted: null,
      };
    }
    const phase: PlaygamaRoomPhase = session.phase;
    if (this.aborted || phase === 'aborted' || phase === 'left') {
      const aborted: MatchAbortedMessage = {
        type: 'match_aborted',
        roomId: session.roomId ?? '',
        reason: 'participant_left',
      };
      return {
        ...base,
        status: 'failed',
        matchEnd: null,
        matchAborted: aborted,
        lastError: abortErrorInfo(),
      };
    }
    const live = match !== null && (phase === 'starting' || phase === 'active' || phase === 'ended');
    return {
      ...base,
      status: live ? 'in-match' : 'idle',
      matchEnd: null,
      matchAborted: null,
    };
  }

  private buildSignature(state: OnlineMatchState): string {
    const snapshot = state.snapshot;
    return [
      state.status,
      state.match?.matchId ?? '',
      state.selfSeat ?? '',
      state.selfPlayerId ?? '',
      state.matchEnd !== null ? 'end:' + state.matchEnd.matchId : '',
      state.matchAborted !== null ? 'aborted' : '',
      snapshot !== null ? [snapshot.seq, snapshot.tick, snapshot.matchId].join(':') : '',
    ].join('|');
  }
}

// ---------------------------------------------------------------------------
// Controller
// ---------------------------------------------------------------------------

export class PlaygamaOnlineDriver implements HangarOnline {
  private readonly host: OnlineControllerHost;
  private readonly createPort: () => PlaygamaMultiplayerPort;
  private readonly openRating: () => Promise<PlaygamaOpenSessionResult>;
  private readonly readLeaderboard: () => Promise<PlaygamaRatingLeaderboardReadResult>;
  private readonly createSession: (options: PlaygamaRoomSessionOptions) => PlaygamaRoomSession;
  private readonly sessionOverrides: PlaygamaSessionOverrides;
  private readonly inputClass: PlaygamaInputClass;
  private readonly inputIntervalMs: number;
  private readonly snapshotTimeoutMs: number;
  private readonly timers: PlaygamaOnlineTimers;
  private readonly now: () => number;
  private readonly createPlayback: (
    client: OnlineMatchPlaybackClient,
    localSeat: number | null,
  ) => OnlinePlaybackLike;

  private readonly listeners = new Set<() => void>();
  private readonly snapshotCancelers = new Set<SnapshotWaiterCleanup>();
  private readonly snapshots = new Map<SnapshotWaiterCleanup, () => void>();

  private phase: ControllerPhase = 'idle';
  private mode: OnlineMode = 'duel';
  private port: PlaygamaMultiplayerPort | null = null;
  private portUnavailable: OnlineNoticeView | null = null;
  private initPromise: Promise<void> | null = null;
  private initialized = false;
  private ratingSession: PlaygamaRatingSession | null = null;
  private ratingNotice: OnlineNoticeView | null = null;
  private leaderboard: PlaygamaRatingLeaderboardReadResult | null = null;
  private leaderboardSeq = 0;
  private notice: OnlineNoticeView | null = null;
  private result: OnlineResultView | null = null;
  private session: PlaygamaRoomSession | null = null;
  private sessionUnsubscribe: (() => void) | null = null;
  private record: PlaygamaMatchRecord | null = null;
  private matchSeq = 0;
  private operation = 0;
  private syncScheduled = false;
  private disposed = false;
  private pendingCleanup: Promise<void> | null = null;

  constructor(options: PlaygamaOnlineDriverOptions) {
    this.host = options.host;
    this.createPort = options.createPort;
    this.openRating = options.openRating;
    this.readLeaderboard = options.readLeaderboard;
    this.createSession =
      options.createSession ?? ((sessionOptions) => new PlaygamaRoomSession(sessionOptions));
    this.sessionOverrides = options.sessionOverrides ?? {};
    this.inputClass = options.inputClass ?? 'keyboard_mouse';
    this.inputIntervalMs = options.inputIntervalMs ?? PLAYGAMA_DEFAULT_INPUT_INTERVAL_MS;
    this.snapshotTimeoutMs = options.snapshotTimeoutMs ?? PLAYGAMA_SNAPSHOT_TIMEOUT_MS;
    this.timers = options.timers ?? DEFAULT_TIMERS;
    this.now = options.now ?? (() => Date.now());
    this.createPlayback =
      options.createPlayback ?? ((client, localSeat) => new OnlineMatchPlayback(client, { localSeat }));
  }

  // --- HangarOnline surface ------------------------------------------------

  view(): OnlinePanelView {
    const phase: OnlinePhase = this.phase === 'idle' ? 'preparing' : this.phase;
    const configured =
      this.portUnavailable === null && !this.disposed && (this.port === null || this.port.isSupported);
    const selfId = this.port?.playerId ?? null;
    const session = this.session;
    const lobby: PlaygamaLobbyState | null =
      session !== null && (phase === 'waiting' || phase === 'starting') ? session.lobby : null;
    const participants = this.participantsView(phase, lobby, selfId);
    const selfReady = participants.some((participant) => participant.self && participant.ready);
    const maxPlayers = lobby?.maxPlayers ?? (this.mode === 'duel' ? 2 : 4);
    const ratingFailed = this.ratingNotice !== null;
    const error: OnlineNoticeView | null =
      phase === 'unavailable'
        ? (this.portUnavailable ?? { code: 'playgama_unavailable', message: PLAYGAMA_UNAVAILABLE_MESSAGE })
        : phase === 'error'
          ? (this.notice ?? {
              code: 'playgama_error',
              message: 'Не удалось выполнить действие. Повторите попытку.',
            })
          : phase === 'result'
            ? null
            : this.ratingNotice;
    const canStart =
      phase === 'waiting' &&
      this.mode === 'siege' &&
      session !== null &&
      session.phase === 'lobby' &&
      session.isHost &&
      lobby !== null &&
      lobby.canStart;
    return {
      phase,
      configured,
      mode: this.mode,
      selfPlayerId: selfId,
      participants,
      maxPlayers,
      selfReady,
      canSelectMode: phase === 'ready' || phase === 'unavailable',
      canFind: configured && (phase === 'ready' || phase === 'error'),
      canReady: phase === 'waiting' && session !== null && session.phase === 'lobby',
      canLeave: phase === 'waiting' || phase === 'starting',
      canStart,
      statusText: this.statusText(phase, selfReady, canStart, lobby),
      leadText: this.leadText(phase, ratingFailed),
      error,
      result: phase === 'result' ? this.result : null,
      profile: this.profileView(selfId),
    };
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /** Opens (and initializes once) the Playgama lobby state. Idempotent. */
  open(): void {
    if (this.disposed) return;
    if (this.initPromise === null) {
      this.phase = 'preparing';
      this.notify();
      this.initPromise = this.initialize();
      return;
    }
    if (this.initialized && !this.unavailable && this.phase === 'ready') {
      void this.refreshLeaderboard();
    }
    this.notify();
  }

  /** Dialog closed: forfeit an active duel, leave the room, keep the initialized rating state. */
  close(): void {
    if (this.disposed) return;
    this.operation += 1;
    this.cancelSnapshotWaiters();
    const record = this.releaseCurrentSession(true);
    this.result = null;
    this.notice = null;
    this.phase = this.idlePhase();
    this.notify();
    if (record !== null && !record.terminalNotified) {
      this.emitTerminal(record, {
        kind: 'aborted',
        notice: { code: 'match_cancelled', message: 'Матч отменён.' },
      });
    }
  }

  selectMode(mode: OnlineMode): void {
    if (this.disposed) return;
    if (mode !== 'duel' && mode !== 'siege') return;
    if (this.phase !== 'ready' && this.phase !== 'unavailable') return;
    if (this.mode === mode) return;
    this.mode = mode;
    this.notify();
  }

  find(): void {
    if (this.disposed) return;
    if (!this.configured || (this.phase !== 'ready' && this.phase !== 'error')) {
      this.notify();
      return;
    }
    void this.runFind();
  }

  retry(): void {
    if (this.disposed || this.phase !== 'error') return;
    this.notice = null;
    this.find();
  }

  setReady(ready: boolean): void {
    if (this.disposed) return;
    const session = this.session;
    if (session === null || this.phase !== 'waiting' || session.phase !== 'lobby') return;
    void session.setReady(ready).then(
      () => {
        if (this.disposed || this.session !== session) return;
        this.scheduleSync();
      },
      (error: unknown) => {
        if (this.disposed || this.session !== session) return;
        this.failSession(session, noticeFromPlaygamaError(error));
      },
    );
  }

  /** Host-only explicit start for siege rooms. */
  startMatch(): void {
    if (this.disposed) return;
    const session = this.session;
    if (
      session === null ||
      this.phase !== 'waiting' ||
      session.phase !== 'lobby' ||
      !session.isHost ||
      this.mode !== 'siege'
    ) {
      return;
    }
    void session.hostStart().then(
      (result: PlaygamaHostStartResult) => {
        if (this.disposed || this.session !== session) return;
        if (!result.ok) {
          this.failSession(session, noticeFromHostStart(result.reason));
          return;
        }
        this.scheduleSync();
      },
      (error: unknown) => {
        if (this.disposed || this.session !== session) return;
        this.failSession(session, noticeFromPlaygamaError(error));
      },
    );
  }

  /** Cancel matchmaking / leave a lobby room and stay in the dialog. */
  leave(): void {
    if (this.disposed) return;
    if (
      this.phase !== 'waiting' &&
      this.phase !== 'starting' &&
      this.phase !== 'searching' &&
      this.phase !== 'preparing' &&
      this.phase !== 'syncing'
    ) {
      return;
    }
    if (this.record !== null) {
      // Leaving during match preparation/play is a real forfeit for active duels.
      this.abandon();
      return;
    }
    this.operation += 1;
    this.cancelSnapshotWaiters();
    this.releaseCurrentSession(false);
    this.notice = null;
    this.result = null;
    this.phase = this.idlePhase();
    this.notify();
  }

  returnToLobby(): void {
    if (this.disposed || this.phase !== 'result') return;
    this.operation += 1;
    this.result = null;
    this.notice = null;
    this.releaseCurrentSession(false);
    this.phase = this.idlePhase();
    this.notify();
  }

  // --- Host-facing surface (WarOnlineDriver) -------------------------------

  markPlaying(session: OnlineMatchSession): void {
    if (this.disposed) return;
    if (this.record?.id !== session.id) return;
    if (this.phase !== 'syncing') return;
    this.phase = 'playing';
    this.notify();
  }

  failMatch(session: OnlineMatchSession, notice: OnlineNoticeView): void {
    if (this.disposed) return;
    const record = this.record;
    if (record === null || record.id !== session.id) return;
    this.operation += 1;
    this.cancelSnapshotWaiters();
    const released = this.releaseCurrentSession(true);
    if (released !== null) {
      released.playbackClient.markAborted();
      this.safeDisposePlayback(released);
    }
    this.result = null;
    this.notice = notice;
    this.phase = 'error';
    this.notify();
  }

  waitForFirstSnapshot(
    session: OnlineMatchSession,
    timeoutMs: number = this.snapshotTimeoutMs,
  ): Promise<OnlineSnapshotWaitResult> {
    const record = this.record;
    if (this.disposed || record === null || record.id !== session.id) {
      return Promise.resolve('interrupted');
    }
    const checkReady = (): boolean => {
      const live = record.session;
      const latest = live.latestSnapshot;
      return latest !== null && latest.matchId === record.matchId;
    };
    if (checkReady()) {
      record.playbackClient.refresh();
      return Promise.resolve('ready');
    }
    return new Promise<OnlineSnapshotWaitResult>((resolve) => {
      let settled = false;
      let timer: unknown = null;
      let unsubscribeController: (() => void) | null = null;
      const cleanup: SnapshotWaiterCleanup = {
        cancel: () => {
          finish('interrupted');
        },
      };
      const finish = (result: OnlineSnapshotWaitResult): void => {
        if (settled) return;
        settled = true;
        if (timer !== null) {
          try {
            this.timers.clearTimeout(timer);
          } catch (error: unknown) {
            console.error(error);
          }
          timer = null;
        }
        const check = this.snapshots.get(cleanup);
        this.snapshots.delete(cleanup);
        this.snapshotCancelers.delete(cleanup);
        if (unsubscribeController !== null) {
          try {
            unsubscribeController();
          } catch (error: unknown) {
            console.error(error);
          }
          unsubscribeController = null;
        }
        void check;
        resolve(result);
      };
      const check = (): void => {
        if (this.disposed || this.record !== record) {
          finish('interrupted');
          return;
        }
        if (checkReady()) {
          record.playbackClient.refresh();
          finish('ready');
          return;
        }
        const livePhase = record.session.phase;
        if (
          livePhase === 'ended' ||
          livePhase === 'aborted' ||
          livePhase === 'left' ||
          livePhase === 'lobby'
        ) {
          finish('interrupted');
        }
      };
      this.snapshots.set(cleanup, check);
      this.snapshotCancelers.add(cleanup);
      unsubscribeController = this.subscribe(check);
      timer = this.timers.setTimeout(() => {
        finish('timeout');
      }, timeoutMs);
    });
  }

  /** WarApp-level teardown of any online activity (leave match, context loss). */
  abandon(): void {
    if (this.disposed) return;
    this.operation += 1;
    this.cancelSnapshotWaiters();
    this.releaseCurrentSession(true);
    this.result = null;
    this.notice = null;
    this.phase = this.idlePhase();
    this.notify();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.operation += 1;
    this.listeners.clear();
    this.snapshots.clear();
    this.cancelSnapshotWaiters();
    const record = this.record;
    this.record = null;
    const session = this.session;
    this.session = null;
    this.detachSessionListener();
    if (session !== null) {
      const active = session.phase === 'active' || session.phase === 'starting';
      if (active) this.forfeitThenDispose(session);
      else this.leaveAndDispose(session);
    }
    if (record !== null) {
      record.playbackClient.markAborted();
      this.safeDisposePlayback(record);
    }
  }

  // --- internals ----------------------------------------------------------

  private get unavailable(): boolean {
    return this.portUnavailable !== null;
  }

  private get configured(): boolean {
    return this.portUnavailable === null && this.port !== null && this.port.isSupported;
  }

  private idlePhase(): ControllerPhase {
    if (this.unavailable) return 'unavailable';
    return this.initialized ? 'ready' : 'idle';
  }

  private async initialize(): Promise<void> {
    this.portUnavailable = null;
    let port: PlaygamaMultiplayerPort;
    try {
      port = this.createPort();
    } catch (error: unknown) {
      if (this.disposed) return;
      this.port = null;
      this.portUnavailable =
        error instanceof PlaygamaMultiplayerError
          ? noticeFromPlaygamaError(error)
          : { code: 'playgama_unavailable', message: PLAYGAMA_UNAVAILABLE_MESSAGE };
      this.phase = 'unavailable';
      this.initialized = true;
      this.notify();
      return;
    }
    if (this.disposed) return;
    this.port = port;
    if (!port.isSupported) {
      this.portUnavailable = { code: 'playgama_unavailable', message: PLAYGAMA_UNAVAILABLE_MESSAGE };
      this.phase = 'unavailable';
      this.initialized = true;
      this.notify();
      return;
    }

    let opened: PlaygamaOpenSessionResult;
    try {
      opened = await this.openRating();
    } catch {
      opened = {
        ok: false,
        error: { code: 'storage-load-failed', message: 'Playgama rating storage load failed' },
      };
    }
    if (this.disposed) return;
    if (opened.ok) {
      this.ratingSession = opened.session;
      this.ratingNotice = null;
      try {
        // Startup recovery: a pending marker left by a crashed session is
        // settled exactly once by the pure rating session (never invented).
        await opened.session.settlePendingOnLoad();
      } catch (error: unknown) {
        console.error(error);
      }
      if (this.disposed) return;
    } else {
      this.ratingSession = null;
      this.ratingNotice = {
        code: 'playgama_rating_unavailable',
        message: PLAYGAMA_RATING_UNAVAILABLE_MESSAGE,
      };
    }
    this.initialized = true;
    this.phase = 'ready';
    this.notify();
    void this.refreshLeaderboard();
  }

  private async refreshLeaderboard(): Promise<void> {
    if (this.disposed || this.ratingSession === null) {
      this.leaderboard = null;
      return;
    }
    const token = (this.leaderboardSeq += 1);
    let next: PlaygamaRatingLeaderboardReadResult;
    try {
      next = await this.readLeaderboard();
    } catch {
      next = { visible: false, reason: 'request_failed' };
    }
    if (this.disposed || token !== this.leaderboardSeq || this.ratingSession === null) return;
    this.leaderboard = next.visible ? next : null;
    this.notify();
  }

  private participantsView(
    phase: OnlinePhase,
    lobby: PlaygamaLobbyState | null,
    selfId: string | null,
  ): OnlineParticipantView[] {
    if (phase !== 'waiting' && phase !== 'starting' && phase !== 'syncing') return [];
    if (lobby !== null) {
      return lobby.players.map((player, index) => ({
        playerId: player.playerId,
        label:
          player.playerId === selfId ? 'Вы' : player.name.length > 0 ? player.name : 'Игрок ' + (index + 1),
        ready: player.ready,
        leader: player.playerId === lobby.hostId,
        self: player.playerId === selfId,
      }));
    }
    if (phase === 'starting' || phase === 'syncing') {
      const start = this.session?.matchStart ?? null;
      if (start !== null) {
        return start.seats.map((seat, index) => ({
          playerId: seat.playerId,
          label: seat.playerId === selfId ? 'Вы' : seat.name.length > 0 ? seat.name : 'Игрок ' + (index + 1),
          ready: true,
          leader: index === 0,
          self: seat.playerId === selfId,
        }));
      }
    }
    const port = this.port;
    if (port === null) return [];
    const players: readonly PlaygamaRoomPlayer[] = port.players;
    return players.map((player, index) => ({
      playerId: player.id,
      label: player.id === selfId ? 'Вы' : player.name.length > 0 ? player.name : 'Игрок ' + (index + 1),
      ready: player.properties.ready === true,
      leader: player.isHost,
      self: player.id === selfId,
    }));
  }

  private profileView(selfId: string | null): OnlineProfileView | null {
    const snapshot = this.ratingSession?.snapshot() ?? null;
    const leaderboard = this.leaderboard;
    let table: OnlineProfileView['leaderboard'] = null;
    if (leaderboard !== null && leaderboard.visible) {
      table = {
        label: PLAYGAMA_LEADERBOARD_LABEL,
        entries: leaderboard.entries.map((entry) => ({
          rank: entry.rank,
          name: entry.name,
          rating: entry.publicRating,
          self: selfId !== null && entry.id === selfId,
        })),
      };
    }
    if (snapshot === null && this.ratingNotice === null) return null;
    const note =
      this.ratingNotice !== null
        ? 'Рейтинг недоступен: дуэли идут как дружеские, без начисления рейтинга.'
        : this.mode === 'siege'
          ? 'Осада — без рейтинга.'
          : null;
    return {
      label: PLAYGAMA_RATING_LABEL,
      rating: snapshot?.rating ?? null,
      matchesPlayed: snapshot?.matchesPlayed ?? null,
      note,
      leaderboard: table,
    };
  }

  private statusText(
    phase: OnlinePhase,
    selfReady: boolean,
    canStart: boolean,
    lobby: PlaygamaLobbyState | null,
  ): string {
    switch (phase) {
      case 'unavailable':
        return 'Сетевое лобби Playgama недоступно';
      case 'preparing':
        return 'Подготовка сетевого лобби…';
      case 'ready':
        return this.ratingNotice !== null
          ? 'Рейтинг недоступен · доступны дружеские дуэли'
          : 'Готово к поиску';
      case 'searching':
        return 'Поиск комнаты в Playgama…';
      case 'waiting': {
        if (!selfReady) return 'Вы в комнате. Нажмите «Готов», когда будете готовы.';
        if (this.mode === 'siege' && this.session?.isHost === true) {
          return canStart
            ? 'Вы готовы. Нажмите «Начать осаду», когда будете готовы.'
            : 'Вы готовы. Ожидаем остальных игроков…';
        }
        if (this.mode === 'duel') return 'Вы готовы. Ожидаем соперника…';
        return 'Вы готовы. Ожидаем хоста…';
      }
      case 'starting':
        return 'Все готовы. Матч запускается…';
      case 'syncing':
        return lobby !== null ? 'Синхронизация боя…' : 'Синхронизация боя с хостом…';
      case 'playing':
        return 'Бой идёт через Playgama.';
      case 'result':
        return 'Матч завершён.';
      case 'error':
        return 'Не удалось выполнить действие';
    }
  }

  private leadText(phase: OnlinePhase, ratingFailed: boolean): string {
    switch (phase) {
      case 'preparing':
        return 'Проверяем доступность сетевого лобби Playgama и личного рейтинга…';
      case 'unavailable':
        return 'Сетевое лобби Playgama недоступно в этой среде. Одиночная игра и карьера работают как обычно.';
      case 'ready':
        return ratingFailed
          ? 'Рейтинг Playgama недоступен. Доступны только дружеские дуэли без рейтинга и совместная осада.'
          : 'Выберите режим и начните поиск. Дуэль 1×1 — рейтинговый поединок Playgama; совместная осада — кооператив до четырёх операторов.';
      case 'searching':
        return 'Подбираем комнату через Playgama. Поиск можно отменить в любой момент.';
      case 'waiting':
        if (this.mode === 'duel') return 'Дуэль начнётся автоматически, когда оба игрока будут готовы.';
        return this.session?.isHost === true
          ? 'Осада: отметьте готовность и нажмите «Начать осаду». Свободные места займут боты.'
          : 'Осада: отметьте готовность. Хост начнёт бой, когда будет готов.';
      case 'starting':
        return 'Хост запускает бой через Playgama…';
      case 'syncing':
        return 'Загружаем боевые ресурсы и ждём первый снимок боя от хоста.';
      case 'playing':
        return 'Бой идёт. Ввод отправляется хосту через Playgama.';
      case 'result':
        return 'Результат боя получен от Playgama.';
      case 'error':
        return 'Матч не запущен. Можно повторить поиск; офлайн-режимы доступны как обычно.';
    }
  }

  private notify(): void {
    if (this.disposed) return;
    for (const listener of [...this.listeners]) {
      try {
        listener();
      } catch (error: unknown) {
        console.error(error);
      }
    }
    for (const check of [...this.snapshots.values()]) {
      try {
        check();
      } catch (error: unknown) {
        console.error(error);
      }
    }
  }

  private async runFind(): Promise<void> {
    const token = (this.operation += 1);
    this.notice = null;
    this.result = null;
    const port = this.port;
    if (port === null || !port.isSupported) {
      this.phase = 'unavailable';
      this.portUnavailable = { code: 'playgama_unavailable', message: PLAYGAMA_UNAVAILABLE_MESSAGE };
      this.notify();
      return;
    }
    this.releaseCurrentSession(false);
    this.phase = 'searching';
    this.notify();
    const cleanup = this.pendingCleanup;
    this.pendingCleanup = null;
    if (cleanup !== null) {
      try {
        await cleanup;
      } catch (error: unknown) {
        console.error(error);
      }
    }
    if (this.disposed || token !== this.operation) return;

    const mode: PlaygamaMatchMode = this.mode;
    const rating = mode === 'duel' ? this.ratingSession : null;
    let session: PlaygamaRoomSession;
    try {
      const options: PlaygamaRoomSessionOptions = {
        ...this.sessionOverrides,
        port,
        mode,
        inputClass: this.inputClass,
        rating,
      };
      session = this.createSession(options);
    } catch (error: unknown) {
      this.failNotice(noticeFromPlaygamaError(error));
      return;
    }
    this.session = session;
    this.sessionUnsubscribe = session.onChange(() => {
      this.onSessionChange(session);
    });
    let entered: PlaygamaEnterResult;
    try {
      entered = await session.enter();
    } catch (error: unknown) {
      if (this.disposed || token !== this.operation || this.session !== session) return;
      this.failSession(session, noticeFromPlaygamaError(error));
      return;
    }
    if (this.disposed || token !== this.operation || this.session !== session) return;
    if (!entered.ok) {
      this.failSession(session, noticeFromPlaygamaError(entered.error));
      return;
    }
    this.syncSession();
  }

  private onSessionChange(session: PlaygamaRoomSession): void {
    if (this.disposed || this.session !== session) return;
    const record = this.record;
    if (record !== null && record.session === session) record.playbackClient.refresh();
    // Snapshot/lobby updates arrive through session.onChange: wake snapshot
    // waiters and the dialog right away so the roster and first-snapshot
    // readiness never depend on an unrelated controller notification.
    this.notify();
    this.scheduleSync();
  }

  private scheduleSync(): void {
    if (this.syncScheduled) return;
    this.syncScheduled = true;
    queueMicrotask(() => {
      this.syncScheduled = false;
      if (!this.disposed) this.syncSession();
    });
  }

  private syncSession(): void {
    const session = this.session;
    if (session === null) return;
    if (
      this.record === null &&
      session.matchStart !== null &&
      (session.phase === 'starting' || session.phase === 'active')
    ) {
      this.beginMatch(session);
    }
    const record = this.record;
    if (record !== null && record.session === session) {
      record.playbackClient.refresh();
      if (session.phase === 'ended' && !record.finalized) {
        if (this.ratingSettlementPending(session)) return;
        this.finalizeMatch(session, record);
        return;
      }
      if ((session.phase === 'aborted' || session.phase === 'left') && !record.finalized) {
        this.abortMatch(session, record);
        return;
      }
      return;
    }
    if (this.record !== null) return;
    switch (session.phase) {
      case 'joining':
      case 'lobby':
        if (this.phase !== 'waiting') {
          this.phase = 'waiting';
          this.notice = null;
          this.notify();
        }
        break;
      case 'ended':
        // Ended without a local match record (should not happen): never invent a result.
        this.failSession(session, abortNotice(null));
        break;
      case 'aborted':
      case 'left': {
        const notice =
          session.abortReason === 'transport_lost' ||
          session.abortReason === 'room_closed' ||
          session.abortReason === 'host_migration_unsupported'
            ? abortNotice(session.abortReason)
            : { code: 'playgama_room_closed', message: 'Комната Playgama закрыта. Начните поиск заново.' };
        this.failSession(session, notice);
        break;
      }
      default:
        break;
    }
  }

  private ratingSettlementPending(session: PlaygamaRoomSession): boolean {
    if (this.mode !== 'duel') return false;
    const start = session.matchStart;
    if (start === null || start.rating === null) return false;
    if (this.ratingSession === null) return false;
    if (session.ratingResult !== null) return false;
    const startResult = session.ratingStartResult;
    if (startResult !== null && startResult.status !== 'started') return false;
    return true;
  }

  private beginMatch(session: PlaygamaRoomSession): void {
    const start = session.matchStart;
    const port = this.port;
    if (start === null || port === null) return;
    const selfPlayerId = port.playerId ?? '';
    const selfSeat = session.seat ?? 0;
    const playbackClient = new PlaygamaRoomPlaybackClient({
      session,
      port,
      now: this.now,
      inputIntervalMs: this.inputIntervalMs,
    });
    let playback: OnlinePlaybackLike;
    try {
      playback = this.createPlayback(playbackClient, selfSeat);
    } catch (error: unknown) {
      console.error(error);
      this.failSession(session, {
        code: 'playback_failed',
        message: 'Не удалось инициализировать бой. Повторите поиск.',
      });
      return;
    }
    const record: PlaygamaMatchRecord = {
      id: (this.matchSeq += 1),
      playback,
      playbackClient,
      session,
      mode: start.mode === 'siege' ? 'siege' : 'duel',
      matchId: start.matchId,
      roomId: start.roomId,
      selfPlayerId,
      selfSeat,
      finalized: false,
      terminalNotified: false,
    };
    this.record = record;
    this.phase = 'syncing';
    this.notice = null;
    this.result = null;
    this.notify();
    try {
      this.host.onMatchStart(record);
    } catch (error: unknown) {
      console.error(error);
      if (this.record === record) this.record = null;
      playbackClient.markAborted();
      this.safeDisposePlayback(record);
      this.failSession(session, {
        code: 'match_start_failed',
        message: 'Не удалось начать сетевой бой. Повторите поиск.',
      });
    }
  }

  private finalizeMatch(session: PlaygamaRoomSession, record: PlaygamaMatchRecord): void {
    if (record.finalized) return;
    const end = session.matchEnd;
    if (end === null) {
      this.abortMatch(session, record);
      return;
    }
    record.finalized = true;
    this.record = null;
    const start = session.matchStart;
    const startWasRated = end.mode === 'duel' && start !== null && start.rating !== null;
    const ratingResult = session.ratingResult;
    const endPayload = buildPlaygamaEndPayload(end, ratingResult, record.selfPlayerId, startWasRated);
    const selfPerspective = session.perspective ?? (record.selfSeat === 0 ? 'A' : 'B');
    const result = buildPlaygamaResultView(end, ratingResult, {
      selfPlayerId: record.selfPlayerId,
      selfSeat: record.selfSeat,
      selfPerspective,
      startWasRated,
      currentRating: this.ratingSession?.snapshot().rating ?? null,
    });
    this.result = result;
    this.notice = null;
    this.phase = 'result';
    this.cancelSnapshotWaiters();
    record.playbackClient.setFinalEnd(endPayload);
    this.emitTerminal(record, { kind: 'ended', end: endPayload });
    this.notify();
    void this.refreshLeaderboard();
  }

  private abortMatch(session: PlaygamaRoomSession, record: PlaygamaMatchRecord): void {
    if (record.finalized) return;
    record.finalized = true;
    this.record = null;
    const notice = abortNotice(session.abortReason);
    this.result = null;
    this.notice = notice;
    this.phase = 'error';
    this.cancelSnapshotWaiters();
    record.playbackClient.markAborted();
    this.safeDisposePlayback(record);
    if (this.session === session) {
      this.session = null;
      this.detachSessionListener();
      this.leaveAndDispose(session);
    }
    this.emitTerminal(record, { kind: 'aborted', notice });
    this.notify();
  }

  private failSession(session: PlaygamaRoomSession, notice: OnlineNoticeView): void {
    if (this.disposed || this.session !== session) return;
    this.operation += 1;
    this.cancelSnapshotWaiters();
    this.releaseCurrentSession(false);
    this.result = null;
    this.notice = notice;
    this.phase = 'error';
    this.notify();
  }

  private failNotice(notice: OnlineNoticeView): void {
    if (this.disposed) return;
    this.result = null;
    this.notice = notice;
    this.phase = 'error';
    this.notify();
  }

  private onMatchTerminalEmit(record: PlaygamaMatchRecord, terminal: OnlineMatchTerminal): void {
    if (record.terminalNotified) return;
    record.terminalNotified = true;
    try {
      this.host.onMatchTerminal(record, terminal);
    } catch (error: unknown) {
      console.error(error);
    }
  }

  private emitTerminal(record: PlaygamaMatchRecord, terminal: OnlineMatchTerminal): void {
    this.onMatchTerminalEmit(record, terminal);
  }

  private releaseCurrentSession(forfeitActive: boolean): PlaygamaMatchRecord | null {
    const record = this.record;
    this.record = null;
    const session = this.session;
    this.session = null;
    this.detachSessionListener();
    if (session !== null) {
      const active = session.phase === 'active' || session.phase === 'starting';
      if (active && forfeitActive) {
        this.forfeitThenDispose(session);
      } else {
        this.leaveAndDispose(session);
      }
    }
    return record;
  }

  private forfeitThenDispose(session: PlaygamaRoomSession): void {
    let pending: Promise<PlaygamaForfeitOutcome>;
    try {
      pending = session.forfeit();
    } catch {
      this.leaveAndDispose(session);
      return;
    }
    const cleanup = Promise.resolve(pending)
      .catch(() => undefined)
      .then(() => {
        try {
          session.dispose();
        } catch (error: unknown) {
          console.error(error);
        }
      });
    this.pendingCleanup = cleanup;
    void cleanup;
  }

  private leaveAndDispose(session: PlaygamaRoomSession): void {
    try {
      session.leave();
    } catch (error: unknown) {
      console.error(error);
    }
    try {
      session.dispose();
    } catch (error: unknown) {
      console.error(error);
    }
  }

  private detachSessionListener(): void {
    const unsubscribe = this.sessionUnsubscribe;
    this.sessionUnsubscribe = null;
    if (unsubscribe !== null) {
      try {
        unsubscribe();
      } catch (error: unknown) {
        console.error(error);
      }
    }
  }

  private safeDisposePlayback(record: PlaygamaMatchRecord): void {
    try {
      record.playback.dispose();
    } catch (error: unknown) {
      console.error(error);
    }
  }

  private cancelSnapshotWaiters(): void {
    for (const waiter of [...this.snapshotCancelers]) waiter.cancel();
  }
}

function noticeFromHostStart(
  reason: Extract<PlaygamaHostStartResult, { ok: false }>['reason'],
): OnlineNoticeView {
  switch (reason) {
    case 'not_host':
      return { code: 'not_host', message: 'Начать осаду может только хост комнаты.' };
    case 'not_lobby':
      return { code: 'not_lobby', message: 'Комната уже не находится в лобби.' };
    case 'not_ready':
      return { code: 'not_ready', message: 'Сначала подтвердите готовность.' };
    case 'not_enough_players':
      return { code: 'not_enough_players', message: 'Для старта осады нужен хотя бы один готовый игрок.' };
    case 'missing_opponent_rating':
      return {
        code: 'missing_opponent_rating',
        message: 'Соперник ещё не передал свой рейтинг. Повторите попытку.',
      };
    case 'rating_start_failed':
      return {
        code: 'rating_start_failed',
        message:
          'Не удалось зафиксировать старт рейтинговой дуэли. Проверьте хранилище Playgama и повторите попытку.',
      };
    case 'invalid_configuration':
      return {
        code: 'invalid_configuration',
        message: 'Не удалось создать матч: некорректные параметры комнаты.',
      };
  }
}
