/**
 * Application-level orchestration of the online mode. It owns the guest
 * identity, the high-level OnlineMatchClient, the lockstep OnlineMatchPlayback
 * and the view model rendered by the hangar dialog. It never runs a local
 * simulation and never touches the local career.
 *
 * Flow: open() → guest identity → find() → ticket/socket/welcome → join →
 * room_state → ready → match_start → playback → authoritative match_end.
 * Failures become plain notice objects ({code, message}) that never contain
 * tokens, recovery codes, launch params or raw server bodies.
 */
import {
  OnlineAuthClient,
  OnlineAuthError,
  type AuthSession,
  type OnlineAuthApi,
  type OnlineAuthErrorCode,
} from '../features/online/auth-client';
import { OnlineIdentity, type OnlineAuthStorage } from '../features/online/auth-session';
import type { MatchCommand, MatchState } from '../features/battle/match/model';
import {
  OnlineClientError,
  OnlineMatchClient,
  type ConnectOptions,
  type JoinRoomOptions,
  type OnlineCommandRejectionReason,
  type OnlineCommandResult,
  type OnlineErrorInfo,
  type OnlineMatchStatus,
  type OnlineTimerApi,
} from '../features/online/online-match-client';
import {
  OnlineMatchPlayback,
  type OnlineMatchEndPayload,
  type OnlineMatchPlaybackClient,
  type OnlinePlaybackStatus,
} from '../features/online/online-playback';
import type {
  InputClass,
  MatchEndMessage,
  MatchEndRating,
  MatchMode,
  MatchRatingStatus,
} from '../features/online/protocol';
import { HttpMatchTicketProvider, TicketError } from '../features/online/tickets';
import { webSocketTransportFactory } from '../platform/online/web-socket-transport';
import {
  connectionNoticeFromState,
  sameConnectionNotice,
  type OnlineMatchConnectionNotice,
} from './online-connection';
import type {
  HangarOnline,
  OnlineMode,
  OnlineNoticeView,
  OnlinePanelView,
  OnlineParticipantView,
  OnlinePhase,
  OnlineRatingView,
  OnlineResultView,
} from '../ui/components/ui.types';

export const DEFAULT_SNAPSHOT_TIMEOUT_MS = 5000;
export const DEFAULT_INPUT_CLASS: InputClass = 'keyboard_mouse';

const NETWORK_MESSAGE = 'Нет связи с онлайн-сервером. Проверьте подключение и повторите попытку.';
const NOT_CONFIGURED_MESSAGE =
  'Онлайн-сервер не настроен. Укажите адрес сервера при сборке (VITE_ONLINE_SERVER_URL).';

/** Structural subset of OnlineIdentity used for injection in tests. */
export interface OnlineIdentityLike {
  restoreOrRegister(): Promise<AuthSession>;
  ensureSession(): Promise<AuthSession>;
  currentSession(): AuthSession | null;
  logoutAndForget(): Promise<void>;
  /** VK provider: exchanges signed launch params for an in-memory session only. */
  signInVk?(launchParams: Readonly<Record<string, string>>): Promise<AuthSession>;
}

/** Narrow command surface of OnlineMatchClient consumed by the controller. */
export interface OnlineMatchClientLike extends OnlineMatchPlaybackClient {
  readonly state: OnlineMatchClientLikeState;
  connect(options: ConnectOptions): Promise<unknown>;
  join(options: JoinRoomOptions): OnlineCommandResult;
  setReady(ready: boolean): OnlineCommandResult;
  leaveRoom(): OnlineCommandResult;
  disconnect(): void;
  dispose(): void;
}

/** Same shape as OnlineMatchState, kept via indexed access to avoid drift. */
export type OnlineMatchClientLikeState = OnlineMatchClient['state'];

/** Structural subset of OnlineMatchPlayback consumed by WarApp and tests. */
export interface OnlinePlaybackLike {
  readonly snapshot: Readonly<MatchState>;
  readonly finished: boolean;
  readonly end: OnlineMatchEndPayload | null;
  readonly status: OnlinePlaybackStatus;
  readonly error: OnlineErrorInfo | null;
  step(dtSeconds: number, command?: MatchCommand): void;
  dispose(): void;
}

/** One authoritative match started by the server. */
export interface OnlineMatchSession {
  readonly id: number;
  readonly playback: OnlinePlaybackLike;
  readonly mode: MatchMode;
  readonly matchId: string;
  readonly roomId: string;
  readonly selfPlayerId: string;
  readonly selfSeat: number;
}

export type OnlineMatchTerminal =
  | { readonly kind: 'ended'; readonly end: OnlineMatchEndPayload }
  | { readonly kind: 'aborted'; readonly notice: OnlineNoticeView };

/** Presentation hooks implemented by WarApp. */
export interface OnlineControllerHost {
  /** match_start received: load combat assets and enter the match with the playback. */
  onMatchStart(session: OnlineMatchSession): void;
  /** match_end or a terminal playback fault: present result or clean up the match. */
  onMatchTerminal(session: OnlineMatchSession, terminal: OnlineMatchTerminal): void;
  /**
   * Optional in-match connection/presence update (own-server reconnect grace).
   * `null` means our reconnect finished or the peer came back; WarApp hides
   * the banner on pause, leave, finish and dispose regardless of this hook.
   */
  onMatchConnection?(session: OnlineMatchSession, notice: OnlineMatchConnectionNotice | null): void;
}

export interface OnlineControllerOptions {
  /** Normalized server origin; null means «сервер не настроен». */
  readonly serverUrl: string | null;
  /** Synchronous platform storage for the Android guest recovery code. */
  readonly storage: OnlineAuthStorage;
  readonly host?: OnlineControllerHost;
  /** Optional factories (tests inject deterministic fakes). */
  readonly createAuth?: (baseUrl: string) => OnlineAuthApi;
  readonly createIdentity?: (auth: OnlineAuthApi, storage: OnlineAuthStorage) => OnlineIdentityLike;
  readonly createClient?: (baseUrl: string) => OnlineMatchClientLike;
  readonly createPlayback?: (
    client: OnlineMatchPlaybackClient,
    localSeat: number | null,
  ) => OnlinePlaybackLike;
  readonly inputClass?: InputClass;
  readonly timers?: OnlineTimerApi;
  /** How long WarApp may wait for the first authoritative snapshot. */
  readonly snapshotTimeoutMs?: number;
  /**
   * VK-only sign-in capability. When present the controller authenticates via
   * `getOnlineLaunchParams()` + `identity.signInVk(params)` and never touches
   * the Android guest recovery flow. Absent on web/Playgama (guest flow).
   */
  readonly vkLaunchParams?: () => Promise<Record<string, string>>;
}

/** Part of the controller options owned by WarAppDeps (storage/host come from WarApp). */
export type WarOnlineDeps = Omit<OnlineControllerOptions, 'storage' | 'host'>;

const DEFAULT_TIMERS: OnlineTimerApi = {
  setTimeout(callback: () => void, delayMs: number): unknown {
    return globalThis.setTimeout(callback, delayMs);
  },
  clearTimeout(handle: unknown): void {
    globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>);
  },
};

interface SessionRecord extends OnlineMatchSession {
  terminalNotified: boolean;
}

/** Internal phases include the hidden idle state before the dialog warms up. */
type ControllerPhase = OnlinePhase | 'idle';

type SnapshotWaitResult = 'ready' | 'timeout' | 'interrupted';

// ---------------------------------------------------------------------------
// Secret-free notice builders (exported for unit tests and reuse).
// ---------------------------------------------------------------------------

export function noticeFromAuthError(error: OnlineAuthError): OnlineNoticeView {
  const code: OnlineAuthErrorCode = error.code;
  let message: string;
  switch (code) {
    case 'network_error':
      message = NETWORK_MESSAGE;
      break;
    case 'timeout':
      message = 'Сервер входа не ответил вовремя. Повторите попытку.';
      break;
    case 'auth_unavailable':
      message = 'Сервер входа временно недоступен. Попробуйте позже.';
      break;
    case 'storage_error':
      message = 'Не удалось сохранить гостевой ключ входа в хранилище устройства.';
      break;
    case 'invalid_response':
      message = 'Сервер входа вернул некорректный ответ. Попробуйте позже.';
      break;
    case 'reauth_required':
      message = 'Сессия истекла. Войдите заново.';
      break;
    case 'invalid_launch_params':
      message = 'VK не подтвердил вход. Откройте игру через VK и повторите попытку.';
      break;
    case 'vk_auth_not_configured':
      message = 'Вход через VK временно недоступен на сервере. Попробуйте позже.';
      break;
    case 'invalid_request':
      message = 'Некорректные параметры входа.';
      break;
    case 'internal_error':
    case 'http_error':
      message = 'Ошибка на сервере входа. Попробуйте позже.';
      break;
    default:
      message = 'Не удалось войти в онлайн-режим. Повторите попытку.';
      break;
  }
  return { code, message };
}

const VK_LAUNCH_UNAVAILABLE_MESSAGE =
  'Не удалось получить данные входа VK. Откройте игру через VK и повторите попытку.';
const VK_SIGN_IN_UNAVAILABLE_MESSAGE = 'Вход через VK недоступен. Обновите игру и повторите попытку.';

/** Safe VK sign-in failure mapped to a notice; never carries launch params or tokens. */
export function noticeFromVkAuthFailure(error: unknown): OnlineNoticeView {
  if (error instanceof OnlineAuthError) {
    if (error.code === 'invalid_launch_params') {
      return { code: error.code, message: noticeFromAuthError(error).message };
    }
    if (error.code === 'vk_auth_not_configured') {
      return { code: error.code, message: noticeFromAuthError(error).message };
    }
    if (error.code === 'reauth_required' || error.code === 'unauthorized' || error.code === 'forbidden') {
      return { code: error.code, message: 'Сессия VK истекла. Повторите вход.' };
    }
    return noticeFromAuthError(error);
  }
  if (error instanceof VkAuthenticationError) return error.notice;
  return { code: 'vk_launch_params_unavailable', message: VK_LAUNCH_UNAVAILABLE_MESSAGE };
}

class VkAuthenticationError extends Error {
  readonly notice: OnlineNoticeView;

  constructor(notice: OnlineNoticeView) {
    super(notice.message);
    this.name = 'VkAuthenticationError';
    this.notice = notice;
  }
}

export function noticeFromClientError(info: OnlineErrorInfo): OnlineNoticeView {
  const code = info.code;
  let message: string;
  switch (code) {
    case 'network_error':
    case 'ticket_provider_failed':
      message = NETWORK_MESSAGE;
      break;
    case 'auth_timeout':
      message = 'Сервер не ответил вовремя. Повторите попытку.';
      break;
    case 'socket_error':
    case 'socket_closed':
    case 'disconnected':
    case 'transport_send_failed':
      message = 'Соединение с сервером потеряно. Проверьте подключение и повторите попытку.';
      break;
    case 'unauthorized':
    case 'authentication_required':
    case 'auth_failed':
      message = 'Сервер отклонил вход. Повторите поиск, чтобы войти заново.';
      break;
    case 'auth_unavailable':
    case 'tickets_unavailable':
    case 'internal_error':
    case 'http_error':
    case 'invalid_response':
    case 'bad_request':
    case 'invalid_json':
    case 'payload_too_large':
    case 'unsupported_media_type':
      message = 'Сервер временно недоступен. Попробуйте позже.';
      break;
    case 'room_full':
      message = 'Комната уже заполнена. Попробуйте ещё раз.';
      break;
    case 'room_not_found':
      message = 'Комната не найдена. Начните поиск заново.';
      break;
    case 'room_limit_reached':
      message = 'Сейчас слишком много комнат. Попробуйте позже.';
      break;
    case 'room_started':
      message = 'Матч в комнате уже начался.';
      break;
    case 'criteria_mismatch':
      message = 'Комната не подходит под выбранный режим.';
      break;
    case 'already_in_room':
      message = 'Вы уже находитесь в комнате.';
      break;
    case 'not_in_room':
      message = 'Вы не находитесь в комнате.';
      break;
    case 'rate_limited':
      message = 'Слишком много запросов. Подождите немного и повторите.';
      break;
    case 'too_many_connections':
      message = 'Слишком много подключений. Закройте лишние вкладки и повторите попытку.';
      break;
    case 'ticket_scope_mismatch':
      message = 'Билет выдан для другого режима. Начните поиск заново.';
      break;
    case 'already_connected':
      message = 'Подключение уже активно.';
      break;
    case 'missing_session_token':
      message = 'Сессия не найдена. Повторите вход.';
      break;
    case 'invalid_input':
    case 'stale_input_seq':
    case 'match_not_active':
    case 'invalid_message':
    case 'unknown_message_type':
    case 'binary_not_supported':
    case 'already_authenticated':
    case 'unexpected_message':
    case 'invalid_request':
      message = 'Ошибка обмена с сервером. Повторите попытку.';
      break;
    default:
      message = 'Не удалось выполнить действие. Повторите попытку.';
      break;
  }
  return { code, message };
}

export function noticeFromCommandRejection(reason: OnlineCommandRejectionReason): OnlineNoticeView {
  switch (reason) {
    case 'transport_not_open':
      return { code: reason, message: 'Соединение с сервером ещё не готово. Повторите попытку.' };
    case 'already_in_room':
      return { code: reason, message: 'Вы уже находитесь в комнате.' };
    case 'not_in_room':
      return { code: reason, message: 'Вы не находитесь в комнате.' };
    case 'match_started':
      return { code: reason, message: 'Матч уже запущен.' };
    case 'not_authenticated':
      return { code: reason, message: 'Нет активной сессии. Повторите поиск.' };
    case 'ticket_scope_mismatch':
      return { code: reason, message: 'Билет выдан для другого режима. Начните поиск заново.' };
    case 'invalid_request':
      return { code: reason, message: 'Некорректный запрос. Повторите попытку.' };
  }
}

export function noticeFromTicketError(error: TicketError): OnlineNoticeView {
  return noticeFromClientError({
    code: error.code,
    source: 'ticket',
    message: error.message,
    httpStatus: error.status,
    retryable: error.retryable,
    closeCode: null,
    closeReason: null,
  });
}

function noticeFromUnknownError(error: unknown): OnlineNoticeView {
  if (error instanceof OnlineAuthError) return noticeFromAuthError(error);
  if (error instanceof OnlineClientError) return noticeFromClientError(error.info);
  if (error instanceof TicketError) return noticeFromTicketError(error);
  return { code: 'online_error', message: 'Не удалось подключиться к онлайн-серверу. Повторите попытку.' };
}

export function noticeFromPlaybackFault(
  status: OnlinePlaybackStatus,
  error: OnlineErrorInfo | null,
  matchAbortedReason: string | null,
): OnlineNoticeView {
  if (status === 'aborted') {
    const left = matchAbortedReason === 'participant_left';
    return {
      code: 'match_aborted',
      message: left
        ? 'Матч прерван: игрок покинул комнату. Результат и рейтинг не начислены.'
        : 'Матч прерван сервером. Результат и рейтинг не начислены.',
    };
  }
  if (status === 'failed') {
    if (error !== null) return noticeFromClientError(error);
    return {
      code: 'match_failed',
      message: 'Матч завершился ошибкой сервера. Результат и рейтинг не начислены.',
    };
  }
  if (status === 'disconnected') {
    return {
      code: 'disconnected',
      message: 'Связь с сервером потеряна. Матч не завершён, результат и рейтинг не начислены.',
    };
  }
  return {
    code: 'match_closed',
    message: 'Матч был закрыт до завершения. Результат и рейтинг не начислены.',
  };
}

const RATING_STATUSES: ReadonlySet<string> = new Set(['applied', 'duplicate', 'failed', 'not_applicable']);

export function buildOnlineRating(rating: MatchEndRating, selfPlayerId: string): OnlineRatingView {
  const status: MatchRatingStatus = RATING_STATUSES.has(rating.status) ? rating.status : 'failed';
  const own = rating.deltas?.find((entry) => entry.playerId === selfPlayerId) ?? null;
  return {
    status,
    delta: own?.delta ?? null,
    ratingBefore: own?.ratingBefore ?? null,
    ratingAfter: own?.ratingAfter ?? null,
    tierName: own?.tierName ?? null,
  };
}

/**
 * Converts the server's team-A/team-B outcome into the local player's view.
 * In a duel seat 1 is team B; in a siege every human plays on team A (seats 0..3).
 */
export function buildOnlineResult(
  end: MatchEndMessage,
  selfPlayerId: string,
  selfSeat: number | null,
): OnlineResultView {
  const mode: OnlineMode = end.mode === 'siege' ? 'siege' : 'duel';
  const ownSide: 'A' | 'B' = mode === 'duel' && selfSeat === 1 ? 'B' : 'A';
  let outcome: OnlineResultView['outcome'];
  if (end.outcome === 'annulled') outcome = 'annulled';
  else if (end.outcome === 'draw') outcome = 'draw';
  else outcome = end.outcome === ownSide ? 'victory' : 'defeat';

  let title: string;
  let detail: string;
  if (outcome === 'annulled') {
    title = 'Матч аннулирован';
    detail = 'Сервер аннулировал результат: рейтинг не изменён.';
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
          ? 'Матч завершён досрочно: поражение засчитано сервером.'
          : 'Соперник оказался сильнее.';
  }
  if (end.reason === 'aborted' && outcome !== 'annulled') {
    detail = 'Матч прерван сервером. Итог зафиксирован без изменения рейтинга.';
  }

  const ownIndex = ownSide === 'A' ? 0 : 1;
  const ownScore = end.score[ownIndex] ?? null;
  const opponentScore = end.score[1 - ownIndex] ?? null;
  return {
    mode,
    outcome,
    serverOutcome: end.outcome,
    reason: end.reason,
    title,
    detail,
    score: [...end.score],
    ownScore,
    opponentScore,
    rating: buildOnlineRating(end.rating, selfPlayerId),
  };
}

// ---------------------------------------------------------------------------
// Controller
// ---------------------------------------------------------------------------

export class OnlineController implements HangarOnline {
  private readonly serverUrl: string | null;
  private readonly storage: OnlineAuthStorage;
  private readonly host: OnlineControllerHost | null;
  private readonly inputClass: InputClass;
  private readonly timers: OnlineTimerApi;
  private readonly snapshotTimeoutMs: number;
  private readonly createAuth: (baseUrl: string) => OnlineAuthApi;
  private readonly createIdentity: (auth: OnlineAuthApi, storage: OnlineAuthStorage) => OnlineIdentityLike;
  private readonly createClient: (baseUrl: string) => OnlineMatchClientLike;
  private readonly createPlayback: (
    client: OnlineMatchPlaybackClient,
    localSeat: number | null,
  ) => OnlinePlaybackLike;
  private readonly vkLaunchParams: (() => Promise<Record<string, string>>) | null;

  private readonly listeners = new Set<() => void>();
  private readonly snapshotCancelers = new Set<() => void>();

  private phase: ControllerPhase;
  private mode: OnlineMode = 'duel';
  private notice: OnlineNoticeView | null = null;
  private result: OnlineResultView | null = null;

  private identity: OnlineIdentityLike | null = null;
  private client: OnlineMatchClientLike | null = null;
  private clientMode: OnlineMode | null = null;
  private clientUnsubscribe: (() => void) | null = null;
  private lastClientError: OnlineErrorInfo | null = null;

  private session: SessionRecord | null = null;
  private sessionSeq = 0;
  private operation = 0;
  private syncScheduled = false;
  private disposed = false;
  private vkReauthNeeded = false;
  private connectionNotice: OnlineMatchConnectionNotice | null = null;
  private connectionNoticeSession: SessionRecord | null = null;

  constructor(options: OnlineControllerOptions) {
    this.serverUrl = options.serverUrl;
    this.storage = options.storage;
    this.host = options.host ?? null;
    this.inputClass = options.inputClass ?? DEFAULT_INPUT_CLASS;
    this.timers = options.timers ?? DEFAULT_TIMERS;
    this.snapshotTimeoutMs = options.snapshotTimeoutMs ?? DEFAULT_SNAPSHOT_TIMEOUT_MS;
    this.vkLaunchParams = options.vkLaunchParams ?? null;
    this.createAuth =
      options.createAuth ??
      ((baseUrl) => {
        return new OnlineAuthClient({ baseUrl });
      });
    this.createIdentity =
      options.createIdentity ??
      ((auth, storage) => {
        return new OnlineIdentity({ auth, storage });
      });
    this.createClient =
      options.createClient ??
      ((baseUrl) => {
        return new OnlineMatchClient({
          ticketProvider: new HttpMatchTicketProvider({ baseUrl }),
          transportFactory: webSocketTransportFactory(),
        });
      });
    this.createPlayback =
      options.createPlayback ??
      ((client, localSeat) => {
        return new OnlineMatchPlayback(client, { localSeat });
      });
    this.phase = this.serverUrl === null ? 'unavailable' : 'idle';
  }

  // --- HangarOnline surface ------------------------------------------------

  view(): OnlinePanelView {
    const configured = this.serverUrl !== null;
    const phase: OnlinePhase = this.phase === 'idle' ? 'preparing' : this.phase;
    const state = this.client?.state ?? null;
    const room = phase === 'waiting' || phase === 'starting' ? (state?.room ?? null) : null;
    const selfId = state?.selfPlayerId ?? null;
    const participants: OnlineParticipantView[] = room
      ? room.participants.map((participant, index) => ({
          playerId: participant.playerId,
          label: participant.playerId === selfId ? 'Вы' : 'Игрок ' + (index + 1),
          ready: participant.ready,
          leader: participant.leader,
          self: participant.playerId === selfId,
        }))
      : [];
    const selfReady = participants.some((participant) => participant.self && participant.ready);
    const maxPlayers = room?.maxPlayers ?? (this.mode === 'duel' ? 2 : 4);
    const error: OnlineNoticeView | null =
      phase === 'unavailable'
        ? { code: 'server_not_configured', message: NOT_CONFIGURED_MESSAGE }
        : phase === 'error'
          ? (this.notice ?? {
              code: 'online_error',
              message: 'Не удалось выполнить действие. Повторите попытку.',
            })
          : null;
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
      canReady: phase === 'waiting',
      canLeave: phase === 'waiting' || phase === 'starting',
      statusText: this.statusText(state),
      leadText: leadFor(phase),
      error,
      result: phase === 'result' ? this.result : null,
    };
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  open(): void {
    if (this.disposed) return;
    if (this.phase !== 'idle') {
      this.notify();
      return;
    }
    this.notice = null;
    this.result = null;
    this.vkReauthNeeded = false;
    this.phase = 'preparing';
    const token = ++this.operation;
    this.notify();
    let pending: Promise<AuthSession>;
    try {
      const identity = this.ensureIdentity();
      pending = this.vkLaunchParams !== null ? this.signInWithVk(identity) : identity.restoreOrRegister();
    } catch (error: unknown) {
      this.failFromError(error);
      return;
    }
    void pending.then(
      () => {
        if (this.disposed || token !== this.operation) return;
        if (this.phase === 'preparing') {
          this.phase = 'ready';
          this.notify();
        }
      },
      (error: unknown) => {
        if (this.disposed || token !== this.operation) return;
        this.failFromError(error);
      },
    );
  }

  close(): void {
    if (this.disposed) return;
    this.operation += 1;
    const session = this.session;
    if (session !== null) this.clearConnectionNotice(session);
    this.session = null;
    this.cancelSnapshotWaiters();
    if (session !== null) this.safeDisposePlayback(session);
    this.disposeClient();
    this.result = null;
    this.notice = null;
    this.vkReauthNeeded = false;
    this.phase = this.serverUrl === null ? 'unavailable' : 'idle';
    this.notify();
    if (session !== null) {
      this.emitTerminal(session, {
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
    if (this.serverUrl === null) {
      this.notify();
      return;
    }
    if (this.phase !== 'ready' && this.phase !== 'error' && this.phase !== 'idle') return;
    void this.runFind();
  }

  retry(): void {
    if (this.disposed || this.phase !== 'error') return;
    this.notice = null;
    this.find();
  }

  setReady(ready: boolean): void {
    if (this.disposed || this.phase !== 'waiting' || this.client === null) return;
    const result = this.client.setReady(ready);
    if (!result.sent && result.reason === 'transport_not_open') {
      this.failNotice(noticeFromCommandRejection(result.reason));
    }
  }

  /** Cancel matchmaking / leave the room but keep the dialog open. */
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
    this.operation += 1;
    const session = this.session;
    if (session !== null) this.clearConnectionNotice(session);
    this.session = null;
    this.cancelSnapshotWaiters();
    if (session !== null) {
      this.safeDisposePlayback(session);
    }
    this.disposeClient();
    this.notice = null;
    this.result = null;
    this.vkReauthNeeded = false;
    this.phase = this.serverUrl === null ? 'unavailable' : 'ready';
    this.notify();
    if (session !== null) {
      this.emitTerminal(session, {
        kind: 'aborted',
        notice: { code: 'match_cancelled', message: 'Матч отменён.' },
      });
    }
  }

  returnToLobby(): void {
    if (this.disposed || this.phase !== 'result') return;
    this.operation += 1;
    this.result = null;
    this.notice = null;
    this.phase = 'ready';
    this.notify();
  }

  // --- Host-facing operations ---------------------------------------------

  /** Marks a prepared match as presented; late calls after match_end are ignored. */
  markPlaying(session: OnlineMatchSession): void {
    if (this.disposed) return;
    if (this.session?.id !== session.id) return;
    if (this.phase !== 'syncing') return;
    this.phase = 'playing';
    this.notify();
  }

  /** Called by WarApp when the combat module/assets/first snapshot could not be prepared. */
  failMatch(session: OnlineMatchSession, notice: OnlineNoticeView): void {
    if (this.disposed) return;
    if (this.session?.id !== session.id) return;
    const current = this.session;
    this.clearConnectionNotice(current);
    this.session = null;
    this.operation += 1;
    this.cancelSnapshotWaiters();
    this.safeDisposePlayback(current);
    this.disposeClient();
    this.result = null;
    this.notice = notice;
    this.phase = 'error';
    this.notify();
  }

  /**
   * Resolves when WarApp saw the first real snapshot for the active match, or
   * when the wait timed out / the session ended. Never hangs.
   */
  waitForFirstSnapshot(
    session: OnlineMatchSession,
    timeoutMs: number = this.snapshotTimeoutMs,
  ): Promise<SnapshotWaitResult> {
    const client = this.client;
    if (this.disposed || this.session?.id !== session.id || client === null) {
      return Promise.resolve('interrupted');
    }
    const matchId = session.matchId;
    const isLive = (): boolean => {
      const state = client.state;
      return (
        state.status === 'in-match' &&
        state.match?.matchId === matchId &&
        state.snapshot !== null &&
        state.snapshot.matchId === matchId
      );
    };
    if (isLive()) return Promise.resolve('ready');
    return new Promise<SnapshotWaitResult>((resolve) => {
      let settled = false;
      let timer: unknown = null;
      let unsubscribeClient: (() => void) | null = null;
      let unsubscribeController: (() => void) | null = null;
      const cancel = (): void => {
        finish('interrupted');
      };
      const finish = (result: SnapshotWaitResult): void => {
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
        this.snapshotCancelers.delete(cancel);
        try {
          unsubscribeClient?.();
        } catch (error: unknown) {
          console.error(error);
        }
        try {
          unsubscribeController?.();
        } catch (error: unknown) {
          console.error(error);
        }
        resolve(result);
      };
      const check = (): void => {
        if (this.disposed || this.session?.id !== session.id || this.client !== client) {
          finish('interrupted');
          return;
        }
        if (isLive()) {
          finish('ready');
          return;
        }
        if (client.state.status !== 'in-match') finish('interrupted');
      };
      this.snapshotCancelers.add(cancel);
      unsubscribeClient = client.subscribe(check);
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
    const session = this.session;
    if (session !== null) this.clearConnectionNotice(session);
    this.session = null;
    this.cancelSnapshotWaiters();
    if (session !== null) this.safeDisposePlayback(session);
    this.disposeClient();
    this.result = null;
    this.notice = null;
    this.vkReauthNeeded = false;
    this.phase = this.serverUrl === null ? 'unavailable' : 'idle';
    this.notify();
  }

  dispose(): void {
    if (this.disposed) return;
    if (this.session !== null) this.clearConnectionNotice(this.session);
    this.disposed = true;
    this.operation += 1;
    this.listeners.clear();
    const session = this.session;
    this.session = null;
    this.cancelSnapshotWaiters();
    if (session !== null) this.safeDisposePlayback(session);
    this.disposeClient();
  }

  // --- internals ----------------------------------------------------------

  private notify(): void {
    if (this.disposed) return;
    for (const listener of [...this.listeners]) {
      try {
        listener();
      } catch (error: unknown) {
        console.error(error);
      }
    }
  }

  private ensureIdentity(): OnlineIdentityLike {
    if (this.identity === null) {
      const baseUrl = this.serverUrl ?? '';
      const auth = this.createAuth(baseUrl);
      this.identity = this.createIdentity(auth, this.storage);
    }
    return this.identity;
  }

  private ensureClient(): OnlineMatchClientLike {
    if (this.client === null) {
      const baseUrl = this.serverUrl;
      if (baseUrl === null) throw new Error('Online server is not configured');
      const client = this.createClient(baseUrl);
      this.client = client;
      this.lastClientError = client.state.lastError;
      this.clientUnsubscribe = client.subscribe((state) => {
        this.onClientState(state);
      });
    }
    return this.client;
  }

  private dropClient(): void {
    const client = this.client;
    this.client = null;
    this.clientMode = null;
    this.lastClientError = null;
    const unsubscribe = this.clientUnsubscribe;
    this.clientUnsubscribe = null;
    if (unsubscribe !== null) {
      try {
        unsubscribe();
      } catch (error: unknown) {
        console.error(error);
      }
    }
    if (client !== null) {
      try {
        client.dispose();
      } catch (error: unknown) {
        console.error(error);
      }
    }
  }

  private disposeClient(): void {
    const client = this.client;
    if (client !== null && client.state.room !== null) {
      try {
        client.leaveRoom();
      } catch (error: unknown) {
        console.error(error);
      }
    }
    this.dropClient();
  }

  private cancelSnapshotWaiters(): void {
    for (const cancel of [...this.snapshotCancelers]) cancel();
  }

  private safeDisposePlayback(session: OnlineMatchSession): void {
    try {
      session.playback.dispose();
    } catch (error: unknown) {
      console.error(error);
    }
  }

  private emitTerminal(session: SessionRecord, terminal: OnlineMatchTerminal): void {
    if (session.terminalNotified) return;
    session.terminalNotified = true;
    if (this.host === null) return;
    try {
      this.host.onMatchTerminal(session, terminal);
    } catch (error: unknown) {
      console.error(error);
    }
  }

  private statusText(state: OnlineMatchClientLikeState | null): string {
    switch (this.phase) {
      case 'idle':
        return 'Подключение к серверу…';
      case 'unavailable':
        return 'Онлайн-сервер не настроен';
      case 'preparing':
        return 'Подключение к серверу…';
      case 'ready':
        return 'Готово к поиску';
      case 'searching': {
        const status: OnlineMatchStatus | undefined = state?.status;
        if (status === 'ticketing') return 'Получение билета на матч…';
        if (status === 'connecting') return 'Подключение к серверу…';
        if (status === 'authenticating') return 'Авторизация на сервере…';
        if (status === 'lobby') return 'Вход в комнату…';
        return 'Поиск комнаты…';
      }
      case 'waiting': {
        const selfId = state?.selfPlayerId ?? null;
        const selfReady = Boolean(state?.room?.participants.some((p) => p.playerId === selfId && p.ready));
        return selfReady
          ? 'Вы готовы. Ожидаем остальных игроков…'
          : 'Вы в комнате. Нажмите «Готов», когда будете готовы.';
      }
      case 'starting':
        return 'Все готовы. Матч запускается…';
      case 'syncing':
        return 'Синхронизация боя с сервером…';
      case 'playing':
        return 'Бой идёт на сервере.';
      case 'result':
        return 'Матч завершён.';
      case 'error':
        return 'Не удалось выполнить действие';
    }
  }

  private failNotice(notice: OnlineNoticeView): void {
    if (this.disposed) return;
    this.result = null;
    this.notice = notice;
    this.phase = 'error';
    this.notify();
  }

  private failFromError(error: unknown): void {
    if (this.disposed) return;
    if (error instanceof VkAuthenticationError) {
      this.vkReauthNeeded = true;
      this.failNotice(error.notice);
      return;
    }
    const notice = noticeFromUnknownError(error);
    this.markVkReauthIfNeeded(error);
    if (error instanceof OnlineAuthError) {
      // Keep the identity warm: ensureSession() can retry without losing state.
    } else {
      this.disposeClient();
    }
    this.failNotice(notice);
  }

  private isVkReauthCode(code: string): boolean {
    if (this.vkLaunchParams === null) return false;
    return (
      code === 'reauth_required' ||
      code === 'unauthorized' ||
      code === 'forbidden' ||
      code === 'authentication_required' ||
      code === 'auth_failed' ||
      code === 'missing_session_token' ||
      code === 'invalid_launch_params'
    );
  }

  private markVkReauthIfNeeded(error: unknown): void {
    if (this.vkLaunchParams === null) return;
    if (error instanceof OnlineAuthError) {
      if (this.isVkReauthCode(error.code)) this.vkReauthNeeded = true;
    } else if (error instanceof OnlineClientError) {
      if (this.isVkReauthCode(error.info.code)) this.vkReauthNeeded = true;
    } else if (error instanceof TicketError) {
      if (this.isVkReauthCode(error.code)) this.vkReauthNeeded = true;
    }
  }

  /**
   * VK sign-in: fetch fresh signed launch params, then exchange them for an
   * in-memory session. Errors are wrapped in a secret-free notice; launch
   * params are never logged, stored or included in the notice.
   */
  private async signInWithVk(identity: OnlineIdentityLike): Promise<AuthSession> {
    const provider = this.vkLaunchParams;
    const signIn = typeof identity.signInVk === 'function' ? identity.signInVk.bind(identity) : null;
    if (provider === null || signIn === null) {
      throw new VkAuthenticationError({
        code: 'vk_auth_unavailable',
        message: VK_SIGN_IN_UNAVAILABLE_MESSAGE,
      });
    }
    let launchParams: Record<string, string>;
    try {
      launchParams = await provider();
    } catch (error: unknown) {
      throw new VkAuthenticationError(noticeFromVkAuthFailure(error));
    }
    if (typeof launchParams !== 'object' || launchParams === null || Array.isArray(launchParams)) {
      throw new VkAuthenticationError({
        code: 'vk_launch_params_unavailable',
        message: VK_LAUNCH_UNAVAILABLE_MESSAGE,
      });
    }
    try {
      const session = await signIn(launchParams);
      this.vkReauthNeeded = false;
      return session;
    } catch (error: unknown) {
      throw new VkAuthenticationError(noticeFromVkAuthFailure(error));
    }
  }

  private async runFind(): Promise<void> {
    const token = ++this.operation;
    this.notice = null;
    try {
      const identity = this.ensureIdentity();
      let session: AuthSession | null =
        this.vkLaunchParams !== null && this.vkReauthNeeded ? null : identity.currentSession();
      if (session === null) {
        this.phase = 'preparing';
        this.notify();
        // VK sessions are refreshed only with fresh signed launch params; the
        // Android guest flow (ensureSession) is never used for VK identities.
        session =
          this.vkLaunchParams !== null ? await this.signInWithVk(identity) : await identity.ensureSession();
        if (this.disposed || token !== this.operation) return;
      }
      if (this.disposed || token !== this.operation) return;

      let client = this.client;
      if (
        client === null ||
        this.clientMode !== this.mode ||
        (client.state.status !== 'lobby' && client.state.status !== 'ended')
      ) {
        if (client !== null) this.dropClient();
        client = this.ensureClient();
        this.clientMode = this.mode;
      }
      this.phase = 'searching';
      this.notice = null;
      this.notify();

      const status = client.state.status;
      if (status !== 'lobby' && status !== 'ended') {
        await client.connect({ sessionToken: session.token, mode: this.mode, inputClass: this.inputClass });
        if (this.disposed || token !== this.operation || this.client !== client) return;
      }
      const joined = client.join({ mode: this.mode, inputClass: this.inputClass });
      if (!joined.sent) {
        if (this.disposed || token !== this.operation || this.client !== client) return;
        this.dropClient();
        this.failNotice(noticeFromCommandRejection(joined.reason));
      }
    } catch (error: unknown) {
      if (this.disposed || token !== this.operation) return;
      this.failFromError(error);
    }
  }

  private onClientState(state: OnlineMatchClientLikeState): void {
    if (this.disposed) return;
    const client = this.client;
    if (client === null || client.state !== state) return;

    if (
      this.session === null &&
      state.status === 'in-match' &&
      state.match !== null &&
      state.selfSeat !== null
    ) {
      this.beginSession(client, state, state.selfSeat);
      if (this.session === null) return;
      this.scheduleSessionSync();
      return;
    }
    if (this.session !== null) {
      this.refreshConnectionNotice();
      this.scheduleSessionSync();
      return;
    }
    if (state.status === 'failed') {
      this.handleClientFailure(state);
      return;
    }

    const errorChanged = state.lastError !== this.lastClientError;
    this.lastClientError = state.lastError;
    if (state.status === 'lobby' || state.status === 'starting') {
      if (this.phase === 'searching' || this.phase === 'waiting' || this.phase === 'starting') {
        if (state.room !== null) {
          this.phase =
            state.status === 'starting' || state.room.status === 'started' ? 'starting' : 'waiting';
        } else if (this.phase !== 'searching') {
          this.phase = 'ready';
        }
        if (errorChanged && state.lastError !== null && state.room === null && this.phase === 'searching') {
          this.failNotice(noticeFromClientError(state.lastError));
          return;
        }
        this.notify();
      }
      return;
    }
    if (state.status === 'ticketing' || state.status === 'connecting' || state.status === 'authenticating') {
      if (this.phase === 'searching') this.notify();
    }
  }

  private handleClientFailure(state: OnlineMatchClientLikeState): void {
    if (this.phase === 'result' || this.phase === 'ready' || this.phase === 'idle') {
      this.dropClient();
      return;
    }
    const notice: OnlineNoticeView =
      state.lastError !== null
        ? noticeFromClientError(state.lastError)
        : {
            code: 'connection_failed',
            message: 'Не удалось подключиться к онлайн-серверу. Повторите попытку.',
          };
    if (state.lastError !== null && this.isVkReauthCode(state.lastError.code)) {
      this.vkReauthNeeded = true;
    }
    this.dropClient();
    this.failNotice(notice);
  }

  private beginSession(client: OnlineMatchClientLike, state: OnlineMatchClientLikeState, seat: number): void {
    const match = state.match;
    const selfPlayerId = state.selfPlayerId;
    if (match === null || selfPlayerId === null) return;
    let playback: OnlinePlaybackLike;
    try {
      playback = this.createPlayback(client, seat);
    } catch (error: unknown) {
      console.error(error);
      this.dropClient();
      this.failNotice({
        code: 'playback_failed',
        message: 'Не удалось инициализировать бой. Повторите попытку.',
      });
      return;
    }
    const session: SessionRecord = {
      id: (this.sessionSeq += 1),
      playback,
      mode: match.mode === 'siege' ? 'siege' : 'duel',
      matchId: match.matchId,
      roomId: match.roomId,
      selfPlayerId,
      selfSeat: seat,
      terminalNotified: false,
    };
    this.session = session;
    this.phase = 'syncing';
    this.notice = null;
    this.result = null;
    this.connectionNotice = null;
    this.connectionNoticeSession = null;
    this.notify();
    if (this.host === null) return;
    try {
      this.host.onMatchStart(session);
      if (this.session?.id === session.id) this.refreshConnectionNotice();
    } catch (error: unknown) {
      console.error(error);
      if (this.session?.id === session.id) this.session = null;
      this.safeDisposePlayback(session);
      this.dropClient();
      this.failNotice({ code: 'match_start_failed', message: 'Не удалось начать онлайн-бой.' });
    }
  }

  private refreshConnectionNotice(): void {
    const session = this.session;
    const state = this.client?.state;
    if (session === null || state === undefined) return;
    const notice = connectionNoticeFromState(
      state,
      state.selfPlayerId ?? session.selfPlayerId,
      state.selfSeat ?? session.selfSeat,
    );
    this.publishConnectionNotice(session, notice);
  }

  private publishConnectionNotice(session: SessionRecord, notice: OnlineMatchConnectionNotice | null): void {
    if (this.disposed) return;
    const sameSession = this.connectionNoticeSession?.id === session.id;
    if (sameConnectionNotice(this.connectionNotice, notice) && (sameSession || notice === null)) return;
    this.connectionNotice = notice;
    this.connectionNoticeSession = notice === null ? null : session;
    const host = this.host;
    if (host === null) return;
    try {
      host.onMatchConnection?.(session, notice);
    } catch (error: unknown) {
      console.error(error);
    }
  }

  private clearConnectionNotice(session: SessionRecord): void {
    if (this.connectionNoticeSession?.id !== session.id) return;
    this.publishConnectionNotice(session, null);
    this.connectionNotice = null;
    this.connectionNoticeSession = null;
  }

  private scheduleSessionSync(): void {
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
    const playback = session.playback;
    if (playback.finished) {
      const end = playback.end;
      if (end === null) return;
      this.clearConnectionNotice(session);
      this.session = null;
      this.cancelSnapshotWaiters();
      this.result = buildOnlineResult(end, session.selfPlayerId, session.selfSeat);
      this.notice = null;
      this.phase = 'result';
      this.notify();
      this.emitTerminal(session, { kind: 'ended', end });
      if (this.host === null) this.safeDisposePlayback(session);
      return;
    }
    const status = playback.status;
    if (status === 'aborted' || status === 'failed' || status === 'disconnected' || status === 'disposed') {
      this.clearConnectionNotice(session);
      this.session = null;
      this.cancelSnapshotWaiters();
      const notice = noticeFromPlaybackFault(
        status,
        playback.error,
        this.client?.state.matchAborted?.reason ?? null,
      );
      this.safeDisposePlayback(session);
      const client = this.client;
      if (client !== null && (client.state.status === 'failed' || client.state.status === 'idle')) {
        this.dropClient();
      }
      this.result = null;
      this.notice = notice;
      this.phase = 'error';
      this.notify();
      this.emitTerminal(session, { kind: 'aborted', notice });
    }
  }
}

function leadFor(phase: ControllerPhase): string {
  switch (phase) {
    case 'idle':
      return 'Подготавливаем подключение к онлайн-серверу.';
    case 'unavailable':
      return 'Онлайн-режим не настроен в этой сборке. Одиночная игра и карьера работают как обычно.';
    case 'preparing':
      return 'Проверяем гостевую сессию. Токен входа хранится только в памяти устройства.';
    case 'ready':
      return 'Выберите режим и начните поиск. Дуэль 1×1 — рейтинговый поединок; совместная осада — кооператив до четырёх операторов.';
    case 'searching':
      return 'Подбираем комнату на сервере. Поиск можно отменить в любой момент.';
    case 'waiting':
      return 'Дождитесь соперников или союзников. Матч начнётся, когда все в комнате будут готовы.';
    case 'starting':
      return 'Комната заполнена и все готовы. Сервер запускает бой.';
    case 'syncing':
      return 'Загружаем боевые ресурсы и ждём первый серверный снимок.';
    case 'playing':
      return 'Бой идёт на сервере. Управление отправляется на сервер.';
    case 'result':
      return 'Результат и рейтинг получены от сервера.';
    case 'error':
      return 'Матч не запущен. Проверьте подключение и попробуйте снова; офлайн-режимы доступны как обычно.';
  }
}
