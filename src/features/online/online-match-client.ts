/**
 * High-level transport-independent client for the authoritative WAR server.
 *
 * Flow: POST /matches/tickets -> WebSocket open -> auth as the first frame ->
 * welcome -> join -> set_ready -> match_start -> sendInput -> snapshot(s) ->
 * match_end. When an active match loses its socket unexpectedly, an optional
 * bounded resume cycle requests `POST /matches/resume-tickets`, opens a fresh
 * transport, authenticates with the resume ticket and waits for
 * `match_resumed` before sending inputs again from `nextSeq`.
 *
 * All platform specifics arrive through injected pure ports (ticket providers,
 * transport factory, clock and timer hooks). This is still a session/codec
 * layer only: no prediction, interpolation or simulation. The session token is
 * kept only in private instance memory for the lifetime of the session and is
 * never exposed in state, listeners, errors or logs.
 */
import type { MatchKernelConfig, SeatInput } from '../battle/kernel/match-kernel';
import {
  MATCH_RULESET_VERSION,
  MATCH_TICK_RATE,
  decodeServerMessage,
  encodeClientMessage,
  isInputClass,
  isMatchMode,
  isRoomId,
  normalizeSeatInput,
  readKernelSnapshot,
  type AckedInputSeq,
  type ErrorMessage,
  type InputClass,
  type JoinClientMessage,
  type MatchAbortedMessage,
  type MatchEndMessage,
  type MatchEndRating,
  type MatchMode,
  type MatchReadyMessage,
  type MatchResumedMessage,
  type MatchSeat,
  type MatchStartMessage,
  type ParticipantDisconnectedMessage,
  type ParticipantReconnectedMessage,
  type RealtimeErrorCode,
  type RoomParticipant,
  type RoomStateMessage,
  type ServerMessage,
  type SnapshotDeltaMessage,
  type SnapshotMessage,
  type WelcomeMessage,
} from './protocol';
import { applySnapshotDelta } from './snapshot-delta';
import {
  TicketError,
  type IssuedMatchTicket,
  type MatchTicketProvider,
  type MatchTicketRequest,
  type ResumeTicket,
  type ResumeTicketProvider,
  type TicketFailureCode,
} from './tickets';
import type { OnlineTransport, OnlineTransportCloseEvent, OnlineTransportFactory } from './transport';

export const DEFAULT_INPUT_INTERVAL_MS = 1000 / 30;
export const DEFAULT_WELCOME_TIMEOUT_MS = 5000;
export const DEFAULT_RESUME_TIMEOUT_MS = 10_000;
export const DEFAULT_RESUME_RETRY_DELAYS_MS: readonly number[] = Object.freeze([150, 300, 600, 1000, 1500]);

export interface OnlineTimerApi {
  setTimeout(callback: () => void, delayMs: number): unknown;
  clearTimeout(handle: unknown): void;
}

const DEFAULT_TIMERS: OnlineTimerApi = {
  setTimeout(callback: () => void, delayMs: number): unknown {
    return globalThis.setTimeout(callback, delayMs);
  },
  clearTimeout(handle: unknown): void {
    globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>);
  },
};

export interface OnlineMatchClientOptions {
  readonly transportFactory: OnlineTransportFactory;
  readonly ticketProvider: MatchTicketProvider;
  /**
   * Resume-ticket source for automatic recovery. Defaults to `ticketProvider`
   * when it implements `createResumeTicket` (e.g. `HttpMatchTicketProvider`).
   */
  readonly resumeTicketProvider?: ResumeTicketProvider;
  /**
   * Automatically resume an active match after an unexpected transport loss.
   * Default true. With no resume-ticket provider available this falls back to
   * the legacy terminal failure; explicitly passing `true` without a provider
   * fails with `resume_unavailable` instead.
   */
  readonly autoResume?: boolean;
  /** Overall deadline for one resume cycle in ms (injected clock/timers). Default 10000. */
  readonly resumeTimeoutMs?: number;
  /** Delays before consecutive resume retries; the last value repeats. Default [150,300,600,1000,1500]. */
  readonly resumeRetryDelaysMs?: readonly number[];
  /** Injected clock for input throttling; defaults to Date.now. */
  readonly nowMs?: () => number;
  /** Injected timer API for welcome/resume timeouts and retries; defaults to global setTimeout/clearTimeout. */
  readonly timers?: OnlineTimerApi;
  /** Minimum milliseconds between sent input frames. Default 1000/30 (~30 Hz); 0 disables. */
  readonly inputIntervalMs?: number;
  /** Client-side wait for `welcome` after auth is sent. Default 5000 ms; 0 disables. */
  readonly welcomeTimeoutMs?: number;
}

export interface ConnectOptions {
  /** Bearer session token from the caller's VK/Android guest session. Kept only in private session memory. */
  readonly sessionToken: string;
  readonly mode: MatchMode;
  readonly inputClass: InputClass;
}

export interface JoinRoomOptions {
  readonly mode: MatchMode;
  readonly inputClass: InputClass;
  /** Omit to create a new room; include to join an existing room. */
  readonly roomId?: string;
}

export type OnlineMatchStatus =
  | 'idle'
  | 'ticketing'
  | 'connecting'
  | 'authenticating'
  | 'lobby'
  | 'starting'
  | 'in-match'
  | 'ended'
  | 'failed';

export type OnlineErrorSource = 'server' | 'client' | 'transport' | 'ticket';

export type OnlineLocalErrorCode =
  | 'socket_error'
  | 'socket_closed'
  | 'session_replaced'
  | 'disconnected'
  | 'already_connected'
  | 'unexpected_message'
  | 'transport_send_failed'
  | 'ticket_provider_failed'
  | 'invalid_request'
  | 'resume_failed'
  | 'resume_timeout'
  | 'resume_unavailable';

export type OnlineClientErrorCode = RealtimeErrorCode | TicketFailureCode | OnlineLocalErrorCode;

export interface OnlineErrorInfo {
  readonly code: OnlineClientErrorCode;
  readonly source: OnlineErrorSource;
  readonly message: string;
  readonly httpStatus: number | null;
  readonly retryable: boolean;
  readonly closeCode: number | null;
  readonly closeReason: string | null;
}

/** Safe rejected-promise / state error; message is always locally constructed, never raw payload. */
export class OnlineClientError extends Error {
  readonly info: OnlineErrorInfo;
  readonly code: OnlineClientErrorCode;
  readonly source: OnlineErrorSource;
  readonly httpStatus: number | null;
  readonly retryable: boolean;
  readonly closeCode: number | null;
  readonly closeReason: string | null;

  constructor(info: OnlineErrorInfo) {
    super(info.message);
    this.name = 'OnlineClientError';
    this.info = info;
    this.code = info.code;
    this.source = info.source;
    this.httpStatus = info.httpStatus;
    this.retryable = info.retryable;
    this.closeCode = info.closeCode;
    this.closeReason = info.closeReason;
  }
}

export interface OnlineMatchState {
  readonly status: OnlineMatchStatus;
  readonly welcome: WelcomeMessage | null;
  readonly room: RoomStateMessage | null;
  readonly match: MatchStartMessage | null;
  readonly snapshot: SnapshotMessage | null;
  readonly matchEnd: MatchEndMessage | null;
  readonly matchAborted: MatchAbortedMessage | null;
  readonly lastError: OnlineErrorInfo | null;
  readonly selfPlayerId: string | null;
  readonly selfSeat: number | null;
  /**
   * True while the active match lost its transport and the resume cycle is in
   * progress. Always present on states emitted by OnlineMatchClient; optional
   * on the type only so hand-written legacy fixtures keep compiling.
   */
  readonly reconnecting?: boolean;
  /** Client-side wall-clock deadline (epoch ms from injected clock) for the current resume cycle. */
  readonly reconnectDeadlineAt?: number | null;
  /** 1-based number of the current/last resume attempt; 0 outside a resume cycle. */
  readonly resumeAttempt?: number;
  /** Players currently reported by the server as disconnected (grace/reconnecting). */
  readonly disconnectedPlayerIds?: readonly string[];
  /** Per-seat connection view for the active match, including server grace deadlines for peers. */
  readonly participantConnections?: readonly ParticipantConnection[];
}

export interface ParticipantConnection {
  readonly playerId: string;
  readonly seat: number;
  readonly connected: boolean;
  readonly graceMs: number | null;
  readonly reconnectDeadlineMs: number | null;
}

export type OnlineCommandRejectionReason =
  | 'not_authenticated'
  | 'already_in_room'
  | 'not_in_room'
  | 'match_started'
  | 'invalid_request'
  | 'ticket_scope_mismatch'
  | 'transport_not_open';

export type OnlineCommandResult =
  { readonly sent: true } | { readonly sent: false; readonly reason: OnlineCommandRejectionReason };

export type OnlineInputRejectionReason =
  'match_not_active' | 'invalid_input' | 'throttled' | 'transport_not_open';

export type SendInputResult =
  | { readonly sent: true; readonly seq: number }
  | { readonly sent: false; readonly reason: OnlineInputRejectionReason };

export type OnlineStateListener = (state: OnlineMatchState) => void;

interface ErrorExtras {
  readonly httpStatus?: number | null;
  readonly retryable?: boolean;
  readonly closeCode?: number | null;
  readonly closeReason?: string | null;
}

function createErrorInfo(
  code: OnlineClientErrorCode,
  source: OnlineErrorSource,
  message: string,
  extras: ErrorExtras = {},
): OnlineErrorInfo {
  return Object.freeze({
    code,
    source,
    message,
    httpStatus: extras.httpStatus ?? null,
    retryable: extras.retryable ?? false,
    closeCode: extras.closeCode ?? null,
    closeReason: extras.closeReason ?? null,
  });
}

const NO_DISCONNECTED_PLAYERS: readonly string[] = Object.freeze([]);
const NO_PARTICIPANT_CONNECTIONS: readonly ParticipantConnection[] = Object.freeze([]);
const NO_ACKED_INPUT_SEQ: AckedInputSeq = Object.freeze({});

function makeInitialState(
  status: OnlineMatchStatus = 'idle',
  lastError: OnlineErrorInfo | null = null,
): OnlineMatchState {
  return Object.freeze({
    status,
    welcome: null,
    room: null,
    match: null,
    snapshot: null,
    matchEnd: null,
    matchAborted: null,
    lastError,
    selfPlayerId: null,
    selfSeat: null,
    reconnecting: false,
    reconnectDeadlineAt: null,
    resumeAttempt: 0,
    disconnectedPlayerIds: NO_DISCONNECTED_PLAYERS,
    participantConnections: NO_PARTICIPANT_CONNECTIONS,
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function freezeDeep(value: unknown): void {
  if (Array.isArray(value)) {
    if (Object.isFrozen(value)) return;
    for (const entry of value) freezeDeep(entry);
    Object.freeze(value);
    return;
  }
  if (!isRecord(value) || Object.isFrozen(value)) return;
  for (const key of Object.keys(value)) freezeDeep(value[key]);
  Object.freeze(value);
}

function freezeAckedInputSeq(acked: AckedInputSeq): AckedInputSeq {
  return Object.freeze({ ...acked });
}

function freezeParticipants(participants: readonly RoomParticipant[]): readonly RoomParticipant[] {
  return Object.freeze(participants.map((participant) => Object.freeze({ ...participant })));
}

function freezeWelcome(message: WelcomeMessage): WelcomeMessage {
  return Object.freeze({
    type: 'welcome',
    playerId: message.playerId,
    connectionId: message.connectionId,
    ...(message.snapshotDelta === true ? { snapshotDelta: true as const } : {}),
  });
}

function freezeRoom(message: RoomStateMessage): RoomStateMessage {
  return Object.freeze({
    ...message,
    participants: freezeParticipants(message.participants),
  });
}

function freezeMatchStart(message: MatchStartMessage): MatchStartMessage {
  if (message.simulation !== undefined) freezeDeep(message.simulation);
  return Object.freeze({
    ...message,
    seats: Object.freeze(message.seats.map((seat) => Object.freeze({ ...seat }))),
    participants: freezeParticipants(message.participants),
  });
}

function freezeSnapshot(message: SnapshotMessage): SnapshotMessage {
  const ackedInputSeq =
    message.ackedInputSeq !== undefined ? freezeAckedInputSeq(message.ackedInputSeq) : undefined;
  return Object.freeze({
    ...message,
    ...(ackedInputSeq !== undefined ? { ackedInputSeq } : {}),
    snapshot: Object.freeze({ ...message.snapshot }),
  });
}

function freezeMatchEnd(message: MatchEndMessage): MatchEndMessage {
  const rating: MatchEndRating =
    message.rating.deltas !== undefined
      ? Object.freeze({
          status: message.rating.status,
          deltas: Object.freeze(message.rating.deltas.map((delta) => Object.freeze({ ...delta }))),
        })
      : Object.freeze({ status: message.rating.status });
  return Object.freeze({
    ...message,
    winnerPlayerIds: Object.freeze([...message.winnerPlayerIds]),
    score: Object.freeze([...message.score]),
    finalSnapshot: Object.freeze({ ...message.finalSnapshot }),
    rating,
  });
}

function freezeMatchAborted(message: MatchAbortedMessage): MatchAbortedMessage {
  return Object.freeze({ ...message });
}

function freezeParticipantConnections(
  connections: readonly ParticipantConnection[],
): readonly ParticipantConnection[] {
  return Object.freeze(connections.map((connection) => Object.freeze({ ...connection })));
}

function connectionsFromSeats(seats: readonly MatchSeat[]): readonly ParticipantConnection[] {
  return freezeParticipantConnections(
    seats.map((seat) => ({
      playerId: seat.playerId,
      seat: seat.seat,
      connected: true,
      graceMs: null,
      reconnectDeadlineMs: null,
    })),
  );
}

function disconnectedIdsFrom(connections: readonly ParticipantConnection[]): readonly string[] {
  return Object.freeze(
    connections.filter((connection) => !connection.connected).map((connection) => connection.playerId),
  );
}

function isRoomStarting(room: RoomStateMessage): boolean {
  return (
    room.status === 'waiting' &&
    room.participants.length > 0 &&
    room.participants.every((participant) => participant.ready)
  );
}

const FATAL_SERVER_ERROR_CODES: ReadonlySet<RealtimeErrorCode> = new Set<RealtimeErrorCode>([
  'invalid_json',
  'invalid_message',
  'unknown_message_type',
  'binary_not_supported',
  'authentication_required',
  'auth_timeout',
  'auth_failed',
  'already_authenticated',
  'too_many_connections',
  'internal_error',
]);

interface TicketScope {
  readonly mode: MatchMode;
  readonly inputClass: InputClass;
}

interface PendingWelcome {
  readonly resolve: (welcome: WelcomeMessage) => void;
  readonly reject: (error: OnlineClientError) => void;
}

interface TransportLink {
  readonly transport: OnlineTransport;
  readonly purpose: 'lobby' | 'resume';
  /** Set once `welcome` (lobby) or `match_resumed` (resume) was accepted for this link. */
  resumed: boolean;
  detached: boolean;
  /** Single-use lobby/resume ticket waiting for the socket to open; cleared after auth send. */
  authTicket: string | null;
  readonly unsubscribers: Array<() => void>;
}

interface ResumeCycle {
  readonly deadlineAt: number;
  timeoutHandle: { readonly handle: unknown } | null;
  retryHandle: { readonly handle: unknown } | null;
  retryIndex: number;
  attempt: number;
  attemptSerial: number;
  attemptActive: boolean;
}

interface ClientSession {
  /** Current authoritative or in-progress resume transport. */
  link: TransportLink | null;
  wsUrl: string;
  /** Private memory only; cleared when the session ends. */
  sessionToken: string | null;
  mode: MatchMode;
  inputClass: InputClass;
  welcomeTimer: { readonly handle: unknown } | null;
  pendingWelcome: PendingWelcome | null;
  ticketScope: TicketScope | null;
  authenticated: boolean;
  joinPending: boolean;
  activeMatch: boolean;
  /** True only after a regular full snapshot establishes the delta baseline. */
  deltaBaselineReady: boolean;
  leaveRequested: boolean;
  resume: ResumeCycle | null;
  seq: number;
  lastInputSentAtMs: number | null;
}

function validateConnectOptions(options: unknown): OnlineErrorInfo | null {
  if (!isRecord(options)) {
    return createErrorInfo('invalid_request', 'client', 'Invalid connection parameters');
  }
  const token = options.sessionToken;
  if (typeof token !== 'string' || token.trim().length === 0) {
    return createErrorInfo('missing_session_token', 'client', 'Session token is required');
  }
  if (!isMatchMode(options.mode) || !isInputClass(options.inputClass)) {
    return createErrorInfo('invalid_request', 'client', 'Invalid connection parameters');
  }
  return null;
}

function ticketFailureInfo(error: unknown): OnlineErrorInfo {
  if (error instanceof TicketError) {
    return createErrorInfo(error.code, 'ticket', error.message, {
      httpStatus: error.status,
      retryable: error.retryable,
    });
  }
  return createErrorInfo('ticket_provider_failed', 'ticket', 'Ticket provider failed');
}

function validIssuedTicket(issued: unknown, options: ConnectOptions): issued is IssuedMatchTicket {
  if (!isRecord(issued)) return false;
  return (
    typeof issued.ticket === 'string' &&
    issued.ticket.length > 0 &&
    issued.ticket.length <= 256 &&
    issued.mode === options.mode &&
    issued.rulesetVersion === MATCH_RULESET_VERSION &&
    issued.inputClass === options.inputClass
  );
}

function validResumeTicket(issued: unknown, matchId: string, seat: number | null): issued is ResumeTicket {
  if (!isRecord(issued)) return false;
  return (
    typeof issued.ticket === 'string' &&
    issued.ticket.length > 0 &&
    issued.ticket.length <= 256 &&
    issued.matchId === matchId &&
    typeof issued.seat === 'number' &&
    Number.isSafeInteger(issued.seat) &&
    issued.seat >= 0 &&
    (seat === null || issued.seat === seat) &&
    typeof issued.expiresAt === 'string' &&
    Number.isFinite(Date.parse(issued.expiresAt))
  );
}

function isResumeTicketProvider(value: unknown): value is ResumeTicketProvider {
  return isRecord(value) && typeof value.createResumeTicket === 'function';
}

/**
 * Stateful but UI-agnostic online session orchestrator. Create one per app,
 * inject platform ports, call connect(), then drive lobby/match commands.
 * Explicit connect after disconnect/dispose/failure creates a fresh session;
 * active matches recover automatically through a bounded resume cycle.
 */
export class OnlineMatchClient {
  private readonly transportFactory: OnlineTransportFactory;
  private readonly ticketProvider: MatchTicketProvider;
  private readonly resumeTicketProvider: ResumeTicketProvider | null;
  private readonly autoResume: boolean;
  private readonly autoResumeExplicit: boolean;
  private readonly resumeTimeoutMs: number;
  private readonly resumeRetryDelaysMs: readonly number[];
  private readonly nowMs: () => number;
  private readonly timers: OnlineTimerApi;
  private readonly inputIntervalMs: number;
  private readonly welcomeTimeoutMs: number;
  private readonly listeners = new Set<OnlineStateListener>();
  private session: ClientSession | null = null;
  private currentState: OnlineMatchState = makeInitialState();
  private lastAckedInputSeq: AckedInputSeq = NO_ACKED_INPUT_SEQ;

  constructor(options: OnlineMatchClientOptions) {
    const inputIntervalMs = options.inputIntervalMs ?? DEFAULT_INPUT_INTERVAL_MS;
    if (!Number.isFinite(inputIntervalMs) || inputIntervalMs < 0) {
      throw new RangeError('inputIntervalMs must be a finite non-negative number');
    }
    const welcomeTimeoutMs = options.welcomeTimeoutMs ?? DEFAULT_WELCOME_TIMEOUT_MS;
    if (!Number.isFinite(welcomeTimeoutMs) || welcomeTimeoutMs < 0) {
      throw new RangeError('welcomeTimeoutMs must be a finite non-negative number');
    }
    if (typeof options.transportFactory !== 'function') {
      throw new TypeError('transportFactory must be a function');
    }
    if (typeof options.ticketProvider !== 'object' || options.ticketProvider === null) {
      throw new TypeError('ticketProvider is required');
    }
    if (options.autoResume !== undefined && typeof options.autoResume !== 'boolean') {
      throw new TypeError('autoResume must be a boolean');
    }
    const resumeTimeoutMs = options.resumeTimeoutMs ?? DEFAULT_RESUME_TIMEOUT_MS;
    if (!Number.isFinite(resumeTimeoutMs) || resumeTimeoutMs <= 0) {
      throw new RangeError('resumeTimeoutMs must be a finite positive number');
    }
    const rawRetryDelays = options.resumeRetryDelaysMs ?? DEFAULT_RESUME_RETRY_DELAYS_MS;
    if (!Array.isArray(rawRetryDelays) || rawRetryDelays.length === 0) {
      throw new RangeError('resumeRetryDelaysMs must be a non-empty array');
    }
    const retryDelays: number[] = [];
    for (const delay of rawRetryDelays) {
      if (typeof delay !== 'number' || !Number.isFinite(delay) || delay < 0) {
        throw new RangeError('resumeRetryDelaysMs must contain finite non-negative numbers');
      }
      retryDelays.push(delay);
    }
    const explicitResumeProvider = options.resumeTicketProvider;
    if (explicitResumeProvider !== undefined && !isResumeTicketProvider(explicitResumeProvider)) {
      throw new TypeError('resumeTicketProvider must implement createResumeTicket');
    }
    const inferredResumeProvider = isResumeTicketProvider(options.ticketProvider)
      ? options.ticketProvider
      : null;
    this.transportFactory = options.transportFactory;
    this.ticketProvider = options.ticketProvider;
    this.resumeTicketProvider = explicitResumeProvider ?? inferredResumeProvider;
    this.autoResume = options.autoResume !== false;
    this.autoResumeExplicit = options.autoResume === true;
    this.resumeTimeoutMs = resumeTimeoutMs;
    this.resumeRetryDelaysMs = Object.freeze(retryDelays);
    this.nowMs = options.nowMs ?? (() => Date.now());
    this.timers = options.timers ?? DEFAULT_TIMERS;
    this.inputIntervalMs = inputIntervalMs;
    this.welcomeTimeoutMs = welcomeTimeoutMs;
  }

  /** Latest frozen plain state snapshot. */
  get state(): OnlineMatchState {
    return this.currentState;
  }

  get status(): OnlineMatchStatus {
    return this.currentState.status;
  }

  /**
   * Deterministic server simulation config from `match_start.simulation`, or
   * null for legacy servers. Purely metadata: no local kernel/prediction runs.
   */
  get simulationConfig(): Readonly<MatchKernelConfig> | null {
    return this.currentState.match?.simulation ?? null;
  }

  /** Last server-acknowledged input sequence per decimal seat index (empty when none/legacy). */
  get ackedInputSeq(): Readonly<Record<string, number>> {
    return this.lastAckedInputSeq;
  }

  /** Subscribe to state changes; returns an idempotent unsubscribe function. */
  subscribe(listener: OnlineStateListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /**
   * Requests a fresh ticket, opens the socket, authenticates first with the
   * ticket and resolves with the server welcome. Any failure transitions to
   * `failed` with a typed error and rejects with OnlineClientError.
   */
  connect(options: ConnectOptions): Promise<WelcomeMessage> {
    if (this.session !== null) {
      if (this.currentState.status === 'ended') {
        // A finished match leaves the authenticated socket open for a new lobby;
        // an explicit new connect replaces that socket with a fresh ticket/session.
        this.endLocalSession();
      } else {
        const info = createErrorInfo('already_connected', 'client', 'Client is already connected');
        return Promise.reject(new OnlineClientError(info));
      }
    }
    this.lastAckedInputSeq = NO_ACKED_INPUT_SEQ;
    const invalid = validateConnectOptions(options);
    if (invalid !== null) {
      this.currentState = makeInitialState('failed', invalid);
      this.notify();
      return Promise.reject(new OnlineClientError(invalid));
    }
    const session = this.createSession(options);
    this.session = session;
    this.currentState = makeInitialState('ticketing');
    this.notify();
    const welcomePromise = new Promise<WelcomeMessage>((resolve, reject) => {
      session.pendingWelcome = { resolve, reject };
    });
    void this.startSession(session, options);
    return welcomePromise;
  }

  /**
   * Join/create a lobby room. Valid once authenticated and not currently in a
   * room (including from `ended` for a fresh match).
   */
  join(options: JoinRoomOptions): OnlineCommandResult {
    const session = this.session;
    if (session === null || !session.authenticated || this.activeTransport(session) === null) {
      return { sent: false, reason: 'not_authenticated' };
    }
    const status = this.currentState.status;
    if (
      status === 'starting' ||
      status === 'in-match' ||
      (status === 'lobby' && (this.currentState.room !== null || session.joinPending)) ||
      (status === 'ended' && (this.currentState.room !== null || session.joinPending))
    ) {
      return { sent: false, reason: 'already_in_room' };
    }
    if (status !== 'lobby' && status !== 'ended') {
      return { sent: false, reason: 'not_authenticated' };
    }
    if (!isRecord(options) || !isMatchMode(options.mode) || !isInputClass(options.inputClass)) {
      return { sent: false, reason: 'invalid_request' };
    }
    if (options.roomId !== undefined && !isRoomId(options.roomId)) {
      return { sent: false, reason: 'invalid_request' };
    }
    const scope = session.ticketScope;
    if (scope === null || scope.mode !== options.mode || scope.inputClass !== options.inputClass) {
      return { sent: false, reason: 'ticket_scope_mismatch' };
    }
    const message: JoinClientMessage = {
      type: 'join',
      mode: options.mode,
      rulesetVersion: MATCH_RULESET_VERSION,
      inputClass: options.inputClass,
      ...(options.roomId !== undefined ? { roomId: options.roomId } : {}),
    };
    if (!this.sendFrame(session, message)) {
      return { sent: false, reason: 'transport_not_open' };
    }
    session.joinPending = true;
    return { sent: true };
  }

  /** Update ready state of the own participant while waiting in a room. */
  setReady(ready: boolean): OnlineCommandResult {
    const session = this.session;
    if (session === null || !session.authenticated || this.activeTransport(session) === null) {
      return { sent: false, reason: 'not_authenticated' };
    }
    const state = this.currentState;
    if (state.status === 'in-match' || (state.room !== null && state.room.status === 'started')) {
      return { sent: false, reason: 'match_started' };
    }
    if (state.room === null || (state.status !== 'lobby' && state.status !== 'starting')) {
      return { sent: false, reason: 'not_in_room' };
    }
    if (typeof ready !== 'boolean') return { sent: false, reason: 'invalid_request' };
    if (!this.sendFrame(session, { type: 'set_ready', ready })) {
      return { sent: false, reason: 'transport_not_open' };
    }
    return { sent: true };
  }

  /** Leave the current room (waiting lobby or active match); server acknowledges room_left. */
  leaveRoom(): OnlineCommandResult {
    const session = this.session;
    if (session === null || !session.authenticated) {
      return { sent: false, reason: 'not_authenticated' };
    }
    const state = this.currentState;
    const reconnecting = state.reconnecting === true || session.resume !== null;
    if (state.status === 'in-match' && reconnecting && this.activeTransport(session) === null) {
      // Explicit leave during reconnect grace abandons recovery locally and
      // ensures no further resume tickets/transports are opened.
      session.leaveRequested = true;
      session.activeMatch = false;
      this.endLocalSession();
      return { sent: false, reason: 'transport_not_open' };
    }
    if (
      state.room === null ||
      (state.status !== 'lobby' && state.status !== 'starting' && state.status !== 'in-match')
    ) {
      return { sent: false, reason: 'not_in_room' };
    }
    if (this.activeTransport(session) === null) {
      return { sent: false, reason: 'transport_not_open' };
    }
    if (!this.sendFrame(session, { type: 'leave' })) {
      return { sent: false, reason: 'transport_not_open' };
    }
    // Stop input immediately; the server may forfeit/abort before room_left arrives.
    session.leaveRequested = true;
    session.activeMatch = false;
    this.cancelResumeCycle(session);
    return { sent: true };
  }

  /** Application-level ping; server answers with pong. */
  ping(): OnlineCommandResult {
    const session = this.session;
    if (session === null || !session.authenticated) {
      return { sent: false, reason: 'not_authenticated' };
    }
    if (!this.sendFrame(session, { type: 'ping' })) {
      return { sent: false, reason: 'transport_not_open' };
    }
    return { sent: true };
  }

  /**
   * Send one SeatInput sample only while a match is active. Unknown fields
   * (including seat/playerId) are stripped, `seq` starts at 1 per match (or at
   * `match_resumed.nextSeq` after recovery) and only advances on sent frames,
   * and frames are limited to ~30 Hz by default. No input is sent while the
   * match is reconnecting or before `match_resumed` arrives.
   */
  sendInput(input: SeatInput): SendInputResult {
    const session = this.session;
    if (
      session === null ||
      !session.authenticated ||
      this.currentState.status !== 'in-match' ||
      !session.activeMatch ||
      session.leaveRequested ||
      this.currentState.match === null
    ) {
      return { sent: false, reason: 'match_not_active' };
    }
    const transport = this.activeTransport(session);
    if (transport === null) return { sent: false, reason: 'transport_not_open' };
    const normalized = normalizeSeatInput(input);
    if (!normalized.ok) return { sent: false, reason: 'invalid_input' };
    const now = this.nowMs();
    if (
      session.lastInputSentAtMs !== null &&
      this.inputIntervalMs > 0 &&
      now - session.lastInputSentAtMs < this.inputIntervalMs
    ) {
      return { sent: false, reason: 'throttled' };
    }
    const nextSeq = session.seq + 1;
    let sent: boolean;
    try {
      sent = transport.send(encodeClientMessage({ type: 'input', seq: nextSeq, input: normalized.input }));
    } catch {
      sent = false;
    }
    if (!sent) return { sent: false, reason: 'transport_not_open' };
    session.seq = nextSeq;
    session.lastInputSentAtMs = now;
    return { sent: true, seq: nextSeq };
  }

  /**
   * Local idempotent disconnect. Clears timers/socket/handlers, rejects a
   * pending connect with `disconnected`, and resets active sessions to idle.
   * A finished/failed state and its last result/error are preserved.
   */
  disconnect(): void {
    this.endLocalSession();
  }

  /** Idempotent teardown: removes all state subscribers and closes the current session. */
  dispose(): void {
    this.listeners.clear();
    this.endLocalSession();
  }

  private createSession(options: ConnectOptions): ClientSession {
    return {
      link: null,
      wsUrl: '',
      sessionToken: options.sessionToken,
      mode: options.mode,
      inputClass: options.inputClass,
      welcomeTimer: null,
      pendingWelcome: null,
      ticketScope: null,
      authenticated: false,
      joinPending: false,
      activeMatch: false,
      deltaBaselineReady: false,
      leaveRequested: false,
      resume: null,
      seq: 0,
      lastInputSentAtMs: null,
    };
  }

  private activeTransport(session: ClientSession): OnlineTransport | null {
    const link = session.link;
    if (link === null || link.detached) return null;
    if (link.purpose === 'resume' && !link.resumed) return null;
    return link.transport;
  }

  private notify(): void {
    for (const listener of [...this.listeners]) {
      try {
        listener(this.currentState);
      } catch {
        // UI listener failures must never escape into socket callbacks.
      }
    }
  }

  private updateState(patch: Partial<OnlineMatchState>): void {
    this.currentState = Object.freeze({ ...this.currentState, ...patch });
    this.notify();
  }

  private async startSession(session: ClientSession, options: ConnectOptions): Promise<void> {
    const request: MatchTicketRequest = {
      mode: options.mode,
      rulesetVersion: MATCH_RULESET_VERSION,
      inputClass: options.inputClass,
    };
    let issued: IssuedMatchTicket;
    try {
      issued = await this.ticketProvider.issue(options.sessionToken, request);
    } catch (error) {
      if (this.session !== session) return;
      this.failSession(session, ticketFailureInfo(error));
      return;
    }
    if (this.session !== session) return;
    if (!validIssuedTicket(issued, options)) {
      this.failSession(
        session,
        createErrorInfo('invalid_response', 'ticket', 'Ticket provider returned an invalid ticket'),
      );
      return;
    }
    session.ticketScope = { mode: issued.mode, inputClass: issued.inputClass };

    let url: string;
    try {
      const candidate: unknown = this.ticketProvider.webSocketUrl;
      if (typeof candidate !== 'string' || candidate.length === 0) {
        throw new Error('invalid websocket URL');
      }
      url = candidate;
    } catch {
      this.failSession(session, createErrorInfo('invalid_request', 'client', 'Invalid WebSocket URL'));
      return;
    }

    session.wsUrl = url;
    this.updateState({ status: 'connecting' });
    if (this.session !== session) return;
    let transport: OnlineTransport;
    try {
      transport = this.transportFactory(url);
    } catch {
      this.failSession(
        session,
        createErrorInfo('socket_error', 'transport', 'WebSocket transport unavailable', {
          retryable: true,
        }),
      );
      return;
    }
    if (this.session !== session) {
      try {
        transport.dispose();
      } catch {
        // The session was cancelled while the factory returned; nothing to surface.
      }
      return;
    }
    const link: TransportLink = {
      transport,
      purpose: 'lobby',
      resumed: false,
      detached: false,
      authTicket: issued.ticket,
      unsubscribers: [],
    };
    session.link = link;
    if (!this.attachLink(session, link)) {
      this.failSession(
        session,
        createErrorInfo('socket_error', 'transport', 'WebSocket transport could not be attached', {
          retryable: true,
        }),
      );
    }
  }

  private attachLink(session: ClientSession, link: TransportLink): boolean {
    try {
      link.unsubscribers.push(
        link.transport.onOpen(() => this.handleOpen(session, link)),
        link.transport.onMessage((raw) => this.handleMessage(session, link, raw)),
        link.transport.onClose((event) => this.handleTransportClose(session, link, event)),
        link.transport.onError(() => this.handleTransportError(session, link)),
      );
      return true;
    } catch {
      return false;
    }
  }

  private detachLink(session: ClientSession, link: TransportLink): void {
    if (link.detached) return;
    link.detached = true;
    if (session.link === link) session.link = null;
    link.authTicket = null;
    const unsubscribers = link.unsubscribers.splice(0);
    for (const unsubscribe of unsubscribers) {
      try {
        unsubscribe();
      } catch {
        // Best-effort listener cleanup.
      }
    }
    try {
      link.transport.dispose();
    } catch {
      // A broken transport must not prevent state cleanup.
    }
  }

  private handleOpen(session: ClientSession, link: TransportLink): void {
    if (this.session !== session || session.link !== link || link.detached) return;
    const ticket = link.authTicket;
    link.authTicket = null;
    if (link.purpose === 'resume') {
      if (link.resumed) return;
      let sent: boolean;
      try {
        sent = ticket !== null && link.transport.send(encodeClientMessage({ type: 'auth', ticket }));
      } catch {
        sent = false;
      }
      if (!sent) {
        this.resumeAttemptFailed(
          session,
          link,
          createErrorInfo(
            'transport_send_failed',
            'transport',
            'Failed to send resume authentication frame',
            {
              retryable: true,
            },
          ),
        );
      }
      return;
    }
    if (this.currentState.status !== 'connecting') return;
    this.updateState({ status: 'authenticating' });
    if (this.session !== session || session.link !== link || link.detached) return;
    if (this.welcomeTimeoutMs > 0) {
      session.welcomeTimer = {
        handle: this.timers.setTimeout(() => {
          session.welcomeTimer = null;
          this.handleWelcomeTimeout(session);
        }, this.welcomeTimeoutMs),
      };
    }
    let sent: boolean;
    try {
      sent = ticket !== null && link.transport.send(encodeClientMessage({ type: 'auth', ticket }));
    } catch {
      sent = false;
    }
    if (!sent) {
      this.failSession(
        session,
        createErrorInfo('transport_send_failed', 'transport', 'Failed to send authentication frame', {
          retryable: true,
        }),
      );
    }
  }

  private handleWelcomeTimeout(session: ClientSession): void {
    if (this.session !== session || this.currentState.status !== 'authenticating') return;
    this.failSession(
      session,
      createErrorInfo('auth_timeout', 'client', 'Timed out waiting for welcome', {
        retryable: true,
      }),
    );
  }

  private handleMessage(session: ClientSession, link: TransportLink, raw: string): void {
    if (this.session !== session || session.link !== link || link.detached) return;
    const resuming = link.purpose === 'resume' && !link.resumed;
    const decoded = decodeServerMessage(raw);
    if (!decoded.ok) {
      if (decoded.error.code === 'invalid_snapshot_delta') {
        // A damaged delta is recoverable: keep the last confirmed snapshot and
        // wait for the next full `snapshot` keyframe / resync.
        return;
      }
      const info = createErrorInfo(
        decoded.error.code,
        'server',
        `Invalid server message (${decoded.error.code})`,
      );
      if (resuming && session.resume !== null) {
        this.resumeFailed(session, session.resume, info.message, 'server');
      } else {
        this.failSession(session, info);
      }
      return;
    }
    try {
      this.applyServerMessage(session, link, decoded.message);
    } catch {
      if (resuming && session.resume !== null) {
        this.resumeFailed(session, session.resume, 'failed to process server message');
      } else {
        this.failSession(
          session,
          createErrorInfo('unexpected_message', 'client', 'Failed to process server message'),
        );
      }
    }
  }

  private applyServerMessage(session: ClientSession, link: TransportLink, message: ServerMessage): void {
    if (link.purpose === 'resume' && !link.resumed) {
      if (message.type === 'match_resumed') {
        this.handleMatchResumed(session, link, message);
        return;
      }
      if (message.type === 'match_end' && session.resume !== null) {
        link.resumed = true;
        this.handleMatchEnd(session, message);
        return;
      }
      if (message.type === 'match_aborted' && session.resume !== null) {
        link.resumed = true;
        this.handleMatchAborted(session, message);
        return;
      }
      if (message.type === 'error') {
        this.handleResumeServerError(session, link, message);
        return;
      }
      if (message.type === 'pong') return;
      const resume = session.resume;
      if (resume !== null) {
        this.resumeFailed(session, resume, `unexpected server message: ${message.type}`, 'server');
      }
      return;
    }
    switch (message.type) {
      case 'welcome':
        this.handleWelcome(session, link, message);
        break;
      case 'room_state':
        this.handleRoomState(session, message);
        break;
      case 'match_ready':
        this.handleMatchReady(session, message);
        break;
      case 'match_start':
        this.handleMatchStart(session, message);
        break;
      case 'snapshot':
        this.handleSnapshot(session, message);
        break;
      case 'snapshot_delta':
        this.handleSnapshotDelta(session, message);
        break;
      case 'match_end':
        this.handleMatchEnd(session, message);
        break;
      case 'match_aborted':
        this.handleMatchAborted(session, message);
        break;
      case 'participant_disconnected':
        this.handleParticipantDisconnected(session, message);
        break;
      case 'participant_reconnected':
        this.handleParticipantReconnected(session, message);
        break;
      case 'match_resumed':
        this.handleMatchResumed(session, link, message);
        break;
      case 'room_left':
        this.handleRoomLeft(session, message);
        break;
      case 'pong':
        break;
      case 'error':
        this.handleServerError(session, message);
        break;
    }
  }

  private recordUnexpected(type: ServerMessage['type']): void {
    this.updateState({
      lastError: createErrorInfo('unexpected_message', 'client', `Unexpected server message: ${type}`),
    });
  }

  private handleWelcome(session: ClientSession, link: TransportLink, message: WelcomeMessage): void {
    if (this.currentState.status !== 'authenticating' || session.authenticated) {
      this.recordUnexpected(message.type);
      return;
    }
    session.authenticated = true;
    link.resumed = true;
    if (session.welcomeTimer !== null) {
      const timer = session.welcomeTimer;
      session.welcomeTimer = null;
      try {
        this.timers.clearTimeout(timer.handle);
      } catch {
        // Timer cleanup is best effort; state still advances.
      }
    }
    const welcome = freezeWelcome(message);
    this.updateState({
      status: 'lobby',
      welcome,
      selfPlayerId: welcome.playerId,
    });
    if (welcome.snapshotDelta === true) this.enableSnapshotDelta(link);
    const pending = session.pendingWelcome;
    session.pendingWelcome = null;
    if (pending !== null) pending.resolve(welcome);
  }

  private handleRoomState(session: ClientSession, message: RoomStateMessage): void {
    const status = this.currentState.status;
    if (!session.authenticated || (status !== 'lobby' && status !== 'starting' && status !== 'ended')) {
      this.recordUnexpected(message.type);
      return;
    }
    const existing = this.currentState.room;
    if (existing === null) {
      if (!session.joinPending) {
        this.recordUnexpected(message.type);
        return;
      }
    } else if (existing.roomId !== message.roomId) {
      this.recordUnexpected(message.type);
      return;
    }
    const wasEnded = status === 'ended' && existing === null;
    session.joinPending = false;
    const room = freezeRoom(message);
    if (wasEnded) this.lastAckedInputSeq = NO_ACKED_INPUT_SEQ;
    this.updateState({
      status: isRoomStarting(room) ? 'starting' : 'lobby',
      room,
      ...(wasEnded
        ? {
            match: null,
            snapshot: null,
            matchEnd: null,
            matchAborted: null,
            selfSeat: null,
            reconnecting: false,
            reconnectDeadlineAt: null,
            resumeAttempt: 0,
            disconnectedPlayerIds: NO_DISCONNECTED_PLAYERS,
            participantConnections: NO_PARTICIPANT_CONNECTIONS,
          }
        : {}),
    });
  }

  private handleMatchReady(session: ClientSession, message: MatchReadyMessage): void {
    const status = this.currentState.status;
    const room = this.currentState.room;
    if (
      !session.authenticated ||
      (status !== 'lobby' && status !== 'starting') ||
      room === null ||
      room.roomId !== message.roomId
    ) {
      this.recordUnexpected(message.type);
      return;
    }
    const updatedRoom: RoomStateMessage = Object.freeze({
      ...room,
      participants: freezeParticipants(message.participants),
    });
    this.updateState({
      status: isRoomStarting(updatedRoom) ? 'starting' : 'lobby',
      room: updatedRoom,
    });
  }

  private handleMatchStart(session: ClientSession, message: MatchStartMessage): void {
    const state = this.currentState;
    const status = state.status;
    if (!session.authenticated) {
      this.recordUnexpected(message.type);
      return;
    }
    let accepted = false;
    if (status === 'lobby' || status === 'starting') {
      accepted = state.room !== null && state.room.roomId === message.roomId;
    } else if (status === 'ended') {
      accepted = true;
    } else if (status === 'in-match') {
      accepted = state.match !== null && state.match.matchId !== message.matchId;
    }
    if (!accepted) {
      this.recordUnexpected(message.type);
      return;
    }
    const selfId = state.selfPlayerId;
    const frozen = freezeMatchStart(message);
    const ownSeat = frozen.seats.find((seat) => seat.playerId === selfId);
    if (selfId === null || ownSeat === undefined) {
      this.recordUnexpected(message.type);
      return;
    }
    session.joinPending = false;
    session.activeMatch = true;
    session.deltaBaselineReady = false;
    session.leaveRequested = false;
    this.lastAckedInputSeq = NO_ACKED_INPUT_SEQ;
    this.cancelResumeCycle(session);
    session.seq = 0;
    session.lastInputSentAtMs = null;
    this.updateState({
      status: 'in-match',
      room: state.room !== null && state.room.roomId === frozen.roomId ? state.room : null,
      match: frozen,
      snapshot: null,
      matchEnd: null,
      matchAborted: null,
      selfSeat: ownSeat.seat,
      reconnecting: false,
      reconnectDeadlineAt: null,
      resumeAttempt: 0,
      disconnectedPlayerIds: NO_DISCONNECTED_PLAYERS,
      participantConnections: connectionsFromSeats(frozen.seats),
    });
  }

  private handleSnapshot(session: ClientSession, message: SnapshotMessage): void {
    const state = this.currentState;
    const match = state.match;
    if (
      !session.authenticated ||
      state.status !== 'in-match' ||
      !session.activeMatch ||
      match === null ||
      message.roomId !== match.roomId ||
      message.matchId !== match.matchId
    ) {
      this.recordUnexpected(message.type);
      return;
    }
    const previous = state.snapshot;
    if (previous !== null && (message.seq <= previous.seq || message.tick < previous.tick)) {
      this.recordUnexpected(message.type);
      return;
    }
    session.deltaBaselineReady = true;
    const frozen = freezeSnapshot(message);
    if (frozen.ackedInputSeq !== undefined) this.lastAckedInputSeq = frozen.ackedInputSeq;
    this.updateState({ snapshot: frozen });
  }

  private handleSnapshotDelta(session: ClientSession, message: SnapshotDeltaMessage): void {
    const state = this.currentState;
    const match = state.match;
    if (
      !session.authenticated ||
      state.status !== 'in-match' ||
      !session.activeMatch ||
      match === null ||
      message.roomId !== match.roomId ||
      message.matchId !== match.matchId
    ) {
      this.recordUnexpected(message.type);
      return;
    }
    const previous = state.snapshot;
    if (!session.deltaBaselineReady) return;
    if (previous === null) return;
    if (message.seq <= previous.seq || message.tick < previous.tick) {
      this.recordUnexpected(message.type);
      return;
    }
    if (previous.seq !== message.baseSeq) return;
    let restored: ReturnType<typeof applySnapshotDelta>;
    try {
      restored = applySnapshotDelta(previous.snapshot, message.patch);
    } catch {
      restored = null;
    }
    if (restored === null) return;
    const validated = readKernelSnapshot(restored);
    if (validated === null) return;
    const rebuilt: SnapshotMessage = {
      type: 'snapshot',
      protocolVersion: message.protocolVersion,
      roomId: message.roomId,
      matchId: message.matchId,
      seq: message.seq,
      tick: message.tick,
      serverTimeMs: message.serverTimeMs,
      snapshot: validated,
      ...(message.ackedInputSeq !== undefined ? { ackedInputSeq: message.ackedInputSeq } : {}),
    };
    const frozen = freezeSnapshot(rebuilt);
    if (frozen.ackedInputSeq !== undefined) this.lastAckedInputSeq = frozen.ackedInputSeq;
    this.updateState({ snapshot: frozen });
  }

  private enableSnapshotDelta(link: TransportLink): void {
    try {
      link.transport.send(encodeClientMessage({ type: 'enable_snapshot_delta' }));
    } catch {
      // Delta is an optional bandwidth optimization; full snapshots still work.
    }
  }

  private handleMatchEnd(session: ClientSession, message: MatchEndMessage): void {
    const state = this.currentState;
    const match = state.match;
    if (
      !session.authenticated ||
      state.status !== 'in-match' ||
      !session.activeMatch ||
      match === null ||
      message.roomId !== match.roomId ||
      message.matchId !== match.matchId
    ) {
      this.recordUnexpected(message.type);
      return;
    }
    session.activeMatch = false;
    session.deltaBaselineReady = false;
    session.joinPending = false;
    this.cancelResumeCycle(session);
    this.updateState({
      status: 'ended',
      room: null,
      matchEnd: freezeMatchEnd(message),
      matchAborted: null,
      reconnecting: false,
      reconnectDeadlineAt: null,
      resumeAttempt: 0,
      disconnectedPlayerIds: NO_DISCONNECTED_PLAYERS,
      participantConnections: NO_PARTICIPANT_CONNECTIONS,
    });
  }

  private handleMatchAborted(session: ClientSession, message: MatchAbortedMessage): void {
    const state = this.currentState;
    const match = state.match;
    if (
      !session.authenticated ||
      state.status !== 'in-match' ||
      !session.activeMatch ||
      match === null ||
      message.roomId !== match.roomId
    ) {
      this.recordUnexpected(message.type);
      return;
    }
    session.activeMatch = false;
    session.deltaBaselineReady = false;
    session.joinPending = false;
    this.cancelResumeCycle(session);
    this.updateState({
      status: 'ended',
      room: null,
      matchAborted: freezeMatchAborted(message),
      reconnecting: false,
      reconnectDeadlineAt: null,
      resumeAttempt: 0,
      disconnectedPlayerIds: NO_DISCONNECTED_PLAYERS,
      participantConnections: NO_PARTICIPANT_CONNECTIONS,
    });
  }

  private handleRoomLeft(session: ClientSession, message: { readonly roomId: string }): void {
    const state = this.currentState;
    if (!session.authenticated || state.room === null || state.room.roomId !== message.roomId) {
      this.recordUnexpected('room_left');
      return;
    }
    session.activeMatch = false;
    session.deltaBaselineReady = false;
    session.joinPending = false;
    this.lastAckedInputSeq = NO_ACKED_INPUT_SEQ;
    this.cancelResumeCycle(session);
    this.updateState({
      status: 'lobby',
      room: null,
      match: null,
      snapshot: null,
      matchEnd: null,
      matchAborted: null,
      selfSeat: null,
      reconnecting: false,
      reconnectDeadlineAt: null,
      resumeAttempt: 0,
      disconnectedPlayerIds: NO_DISCONNECTED_PLAYERS,
      participantConnections: NO_PARTICIPANT_CONNECTIONS,
    });
  }

  private handleServerError(session: ClientSession, message: ErrorMessage): void {
    const info = createErrorInfo(message.code, 'server', `Server error: ${message.code}`);
    if (FATAL_SERVER_ERROR_CODES.has(message.code)) {
      this.failSession(session, info);
      return;
    }
    session.joinPending = false;
    this.updateState({ lastError: info });
  }

  private handleParticipantDisconnected(
    session: ClientSession,
    message: ParticipantDisconnectedMessage,
  ): void {
    const state = this.currentState;
    const match = state.match;
    if (
      !session.authenticated ||
      state.status !== 'in-match' ||
      !session.activeMatch ||
      match === null ||
      !match.seats.some((seat) => seat.playerId === message.playerId && seat.seat === message.seat)
    ) {
      this.recordUnexpected(message.type);
      return;
    }
    const current = state.participantConnections ?? connectionsFromSeats(match.seats);
    const base = current.length === match.seats.length ? current : connectionsFromSeats(match.seats);
    const connections = freezeParticipantConnections(
      base.map((connection) =>
        connection.playerId === message.playerId && connection.seat === message.seat
          ? {
              ...connection,
              connected: false,
              graceMs: message.graceMs,
              reconnectDeadlineMs: message.reconnectDeadlineMs,
            }
          : connection,
      ),
    );
    this.updateState({
      participantConnections: connections,
      disconnectedPlayerIds: disconnectedIdsFrom(connections),
    });
  }

  private handleParticipantReconnected(session: ClientSession, message: ParticipantReconnectedMessage): void {
    const state = this.currentState;
    const match = state.match;
    if (
      !session.authenticated ||
      state.status !== 'in-match' ||
      !session.activeMatch ||
      match === null ||
      !match.seats.some((seat) => seat.playerId === message.playerId && seat.seat === message.seat)
    ) {
      this.recordUnexpected(message.type);
      return;
    }
    const current = state.participantConnections ?? connectionsFromSeats(match.seats);
    const base = current.length === match.seats.length ? current : connectionsFromSeats(match.seats);
    const connections = freezeParticipantConnections(
      base.map((connection) =>
        connection.playerId === message.playerId && connection.seat === message.seat
          ? {
              ...connection,
              connected: true,
              graceMs: null,
              reconnectDeadlineMs: null,
            }
          : connection,
      ),
    );
    this.updateState({
      participantConnections: connections,
      disconnectedPlayerIds: disconnectedIdsFrom(connections),
    });
  }

  private handleMatchResumed(
    session: ClientSession,
    link: TransportLink,
    message: MatchResumedMessage,
  ): void {
    const resume = session.resume;
    if (link.purpose !== 'resume' || link.resumed || resume === null) {
      this.recordUnexpected(message.type);
      return;
    }
    const state = this.currentState;
    const currentMatch = state.match;
    const selfId = state.selfPlayerId;
    if (state.status !== 'in-match' || !session.activeMatch || currentMatch === null || selfId === null) {
      this.resumeFailed(session, resume, 'no active match to restore');
      return;
    }
    const ownSeat = message.seats.find((seat) => seat.playerId === selfId);
    if (message.matchId !== currentMatch.matchId || ownSeat === undefined || ownSeat.seat !== message.seat) {
      this.resumeFailed(session, resume, 'resumed match does not match the active seat');
      return;
    }
    const resumedMatch = freezeMatchStart({
      type: 'match_start',
      protocolVersion: message.protocolVersion,
      roomId: message.roomId,
      matchId: message.matchId,
      mode: message.mode,
      rulesetVersion: message.rulesetVersion,
      inputClass: message.inputClass,
      tickRate: message.tickRate,
      seats: message.seats,
      participants: currentMatch.participants,
      ...(currentMatch.simulation !== undefined ? { simulation: currentMatch.simulation } : {}),
    });
    const previousSnapshot = state.snapshot;
    const resumedAck = message.ackedInputSeq ?? previousSnapshot?.ackedInputSeq;
    // `match_resumed` has no global snapshot seq/serverTimeMs; keep the last known
    // positive snapshot seq so the next regular snapshot (whose global seq keeps
    // increasing across resume) still passes the monotonic check.
    const resumedSnapshot = freezeSnapshot({
      type: 'snapshot',
      protocolVersion: message.protocolVersion,
      roomId: message.roomId,
      matchId: message.matchId,
      seq: previousSnapshot !== null ? previousSnapshot.seq : 0,
      tick: message.snapshot.tick,
      serverTimeMs: Math.round((message.snapshot.tick * 1000) / MATCH_TICK_RATE),
      snapshot: message.snapshot,
      ...(resumedAck !== undefined ? { ackedInputSeq: resumedAck } : {}),
    });
    if (resumedSnapshot.ackedInputSeq !== undefined) {
      this.lastAckedInputSeq = resumedSnapshot.ackedInputSeq;
    }
    link.resumed = true;
    session.authenticated = true;
    session.activeMatch = true;
    session.deltaBaselineReady = false;
    session.joinPending = false;
    session.leaveRequested = false;
    session.mode = message.mode;
    session.inputClass = message.inputClass;
    session.ticketScope = { mode: message.mode, inputClass: message.inputClass };
    session.seq = message.nextSeq - 1;
    session.lastInputSentAtMs = null;
    this.cancelResumeCycle(session);
    this.updateState({
      status: 'in-match',
      room: state.room !== null && state.room.roomId === message.roomId ? state.room : null,
      match: resumedMatch,
      snapshot: resumedSnapshot,
      selfSeat: message.seat,
      lastError: null,
      reconnecting: false,
      reconnectDeadlineAt: null,
      resumeAttempt: 0,
      disconnectedPlayerIds: NO_DISCONNECTED_PLAYERS,
      participantConnections: connectionsFromSeats(message.seats),
    });
    if (message.snapshotDelta === true) this.enableSnapshotDelta(link);
  }

  private handleResumeServerError(session: ClientSession, link: TransportLink, message: ErrorMessage): void {
    const resume = session.resume;
    if (resume === null) return;
    if (message.code === 'internal_error' || message.code === 'too_many_connections') {
      this.resumeAttemptFailed(
        session,
        link,
        createErrorInfo(message.code, 'server', `Server error: ${message.code}`, {
          retryable: true,
        }),
      );
      return;
    }
    this.resumeFailed(session, resume, `server rejected resume (${message.code})`, 'server');
  }

  private handleTransportError(session: ClientSession, link: TransportLink): void {
    if (this.session !== session || session.link !== link || link.detached) return;
    const info = createErrorInfo('socket_error', 'transport', 'WebSocket transport error', {
      retryable: true,
    });
    if (link.purpose === 'resume' && !link.resumed) {
      this.resumeAttemptFailed(session, link, info);
      return;
    }
    this.handleActiveTransportLost(session, link, info);
  }

  private handleTransportClose(
    session: ClientSession,
    link: TransportLink,
    event: OnlineTransportCloseEvent,
  ): void {
    if (this.session !== session || session.link !== link || link.detached) return;
    const code = Number.isFinite(event.code) ? event.code : 1006;
    const reason = typeof event.reason === 'string' ? event.reason.slice(0, 123) : '';
    const info = createErrorInfo('socket_closed', 'transport', `WebSocket closed (code ${code})`, {
      closeCode: code,
      closeReason: reason,
      retryable: true,
    });
    if (link.purpose === 'resume' && !link.resumed) {
      const resume = session.resume;
      if (code === 4001 && resume !== null) {
        this.resumeFailed(session, resume, 'session replaced by another connection', 'transport', {
          closeCode: 4001,
          closeReason: reason,
          retryable: false,
        });
      } else {
        this.resumeAttemptFailed(session, link, info);
      }
      return;
    }
    this.handleActiveTransportLost(session, link, info);
  }

  private handleActiveTransportLost(
    session: ClientSession,
    link: TransportLink,
    info: OnlineErrorInfo,
  ): void {
    this.detachLink(session, link);
    const state = this.currentState;
    const activeMatch =
      session.activeMatch && state.status === 'in-match' && state.match !== null && !session.leaveRequested;
    if (!activeMatch) {
      this.failSession(session, info);
      return;
    }
    if (info.closeCode === 4001) {
      this.failSession(
        session,
        createErrorInfo('session_replaced', 'transport', 'Session replaced by another connection', {
          closeCode: 4001,
          closeReason: info.closeReason,
          retryable: false,
        }),
      );
      return;
    }
    if (!this.autoResume) {
      this.failSession(session, info);
      return;
    }
    if (this.resumeTicketProvider === null) {
      if (this.autoResumeExplicit) {
        this.failSession(
          session,
          createErrorInfo(
            'resume_unavailable',
            'client',
            'Automatic resume is unavailable: no resume ticket provider configured',
          ),
        );
      } else {
        this.failSession(session, info);
      }
      return;
    }
    this.startReconnect(session);
  }

  private startReconnect(session: ClientSession): void {
    if (this.session !== session || session.resume !== null) return;
    const deadlineAt = this.nowMs() + this.resumeTimeoutMs;
    const resume: ResumeCycle = {
      deadlineAt,
      timeoutHandle: null,
      retryHandle: null,
      retryIndex: 0,
      attempt: 0,
      attemptSerial: 0,
      attemptActive: false,
    };
    session.resume = resume;
    resume.timeoutHandle = {
      handle: this.timers.setTimeout(() => {
        resume.timeoutHandle = null;
        this.handleResumeTimeout(session, resume);
      }, this.resumeTimeoutMs),
    };
    this.beginResumeAttempt(session, resume, true);
  }

  private beginResumeAttempt(session: ClientSession, resume: ResumeCycle, initial = false): void {
    if (!this.resumeCycleActive(session, resume)) return;
    if (session.link !== null) this.detachLink(session, session.link);
    resume.attempt += 1;
    const serial = resume.attemptSerial + 1;
    resume.attemptSerial = serial;
    resume.attemptActive = true;
    const attempt = resume.attempt;
    this.updateState(
      initial
        ? { reconnecting: true, reconnectDeadlineAt: resume.deadlineAt, resumeAttempt: attempt }
        : { resumeAttempt: attempt },
    );
    if (!this.isResumeAttemptCurrent(session, resume, serial)) return;
    const provider = this.resumeTicketProvider;
    if (provider === null) {
      this.failResume(
        session,
        resume,
        createErrorInfo(
          'resume_unavailable',
          'client',
          'Automatic resume is unavailable: no resume ticket provider configured',
        ),
      );
      return;
    }
    const token = session.sessionToken;
    if (token === null) {
      this.resumeFailed(session, resume, 'session credentials are no longer available');
      return;
    }
    void this.runResumeTicketRequest(session, resume, serial, provider, token);
  }

  private async runResumeTicketRequest(
    session: ClientSession,
    resume: ResumeCycle,
    serial: number,
    provider: ResumeTicketProvider,
    token: string,
  ): Promise<void> {
    let ticket: ResumeTicket;
    try {
      ticket = await provider.createResumeTicket(token);
    } catch (error) {
      if (!this.isResumeAttemptCurrent(session, resume, serial)) return;
      resume.attemptActive = false;
      const info = ticketFailureInfo(error);
      if (!info.retryable) {
        this.failResume(session, resume, info);
        return;
      }
      this.scheduleResumeRetry(session, resume);
      return;
    }
    if (!this.isResumeAttemptCurrent(session, resume, serial)) return;
    this.handleResumeTicket(session, resume, serial, ticket);
  }

  private handleResumeTicket(
    session: ClientSession,
    resume: ResumeCycle,
    serial: number,
    ticket: ResumeTicket,
  ): void {
    if (!this.isResumeAttemptCurrent(session, resume, serial)) return;
    const state = this.currentState;
    const match = state.match;
    if (match === null || !validResumeTicket(ticket, match.matchId, state.selfSeat)) {
      this.failResume(
        session,
        resume,
        createErrorInfo('invalid_response', 'ticket', 'Resume ticket provider returned an invalid ticket'),
      );
      return;
    }
    let transport: OnlineTransport;
    try {
      transport = this.transportFactory(session.wsUrl);
    } catch {
      this.resumeAttemptFailed(
        session,
        null,
        createErrorInfo('socket_error', 'transport', 'WebSocket transport unavailable', {
          retryable: true,
        }),
      );
      return;
    }
    if (!this.isResumeAttemptCurrent(session, resume, serial)) {
      try {
        transport.dispose();
      } catch {
        // Cancelled while the factory returned; nothing to surface.
      }
      return;
    }
    const link: TransportLink = {
      transport,
      purpose: 'resume',
      resumed: false,
      detached: false,
      authTicket: ticket.ticket,
      unsubscribers: [],
    };
    session.link = link;
    if (!this.attachLink(session, link)) {
      this.resumeAttemptFailed(
        session,
        link,
        createErrorInfo('socket_error', 'transport', 'WebSocket transport could not be attached', {
          retryable: true,
        }),
      );
    }
  }

  private resumeAttemptFailed(
    session: ClientSession,
    link: TransportLink | null,
    info: OnlineErrorInfo,
  ): void {
    if (this.session !== session) return;
    const resume = session.resume;
    if (link !== null) this.detachLink(session, link);
    if (resume === null || session.resume !== resume || !resume.attemptActive) return;
    resume.attemptActive = false;
    if (!info.retryable) {
      this.failResume(session, resume, info);
      return;
    }
    this.scheduleResumeRetry(session, resume);
  }

  private scheduleResumeRetry(session: ClientSession, resume: ResumeCycle): void {
    if (!this.resumeCycleActive(session, resume) || resume.retryHandle !== null) return;
    const delays = this.resumeRetryDelaysMs;
    const index = Math.min(resume.retryIndex, delays.length - 1);
    const delay = delays[index] ?? 0;
    resume.retryIndex += 1;
    resume.attemptActive = false;
    resume.retryHandle = {
      handle: this.timers.setTimeout(() => {
        resume.retryHandle = null;
        if (!this.resumeCycleActive(session, resume)) return;
        this.beginResumeAttempt(session, resume);
      }, delay),
    };
  }

  private handleResumeTimeout(session: ClientSession, resume: ResumeCycle): void {
    if (!this.resumeCycleActive(session, resume)) return;
    this.failResume(
      session,
      resume,
      createErrorInfo('resume_timeout', 'client', 'Timed out resuming the active match'),
    );
  }

  private resumeCycleActive(session: ClientSession, resume: ResumeCycle): boolean {
    return this.session === session && session.resume === resume;
  }

  private isResumeAttemptCurrent(session: ClientSession, resume: ResumeCycle, serial: number): boolean {
    return this.resumeCycleActive(session, resume) && resume.attemptActive && resume.attemptSerial === serial;
  }

  private failResume(session: ClientSession, resume: ResumeCycle, info: OnlineErrorInfo): void {
    if (!this.resumeCycleActive(session, resume)) return;
    this.failSession(session, info);
  }

  private resumeFailed(
    session: ClientSession,
    resume: ResumeCycle,
    detail: string,
    source: OnlineErrorSource = 'client',
    extras: ErrorExtras = {},
  ): void {
    this.failResume(
      session,
      resume,
      createErrorInfo('resume_failed', source, `Resume failed: ${detail}`, extras),
    );
  }

  private cancelResumeCycle(session: ClientSession): void {
    const resume = session.resume;
    if (resume === null) return;
    session.resume = null;
    resume.attemptActive = false;
    resume.attemptSerial += 1;
    if (resume.timeoutHandle !== null) {
      const handle = resume.timeoutHandle.handle;
      resume.timeoutHandle = null;
      try {
        this.timers.clearTimeout(handle);
      } catch {
        // Best-effort timer cleanup.
      }
    }
    if (resume.retryHandle !== null) {
      const handle = resume.retryHandle.handle;
      resume.retryHandle = null;
      try {
        this.timers.clearTimeout(handle);
      } catch {
        // Best-effort timer cleanup.
      }
    }
  }

  private sendFrame(session: ClientSession, message: Parameters<typeof encodeClientMessage>[0]): boolean {
    const transport = this.activeTransport(session);
    if (transport === null) return false;
    try {
      return transport.send(encodeClientMessage(message));
    } catch {
      return false;
    }
  }

  private cleanupSession(session: ClientSession): void {
    session.activeMatch = false;
    session.joinPending = false;
    session.authenticated = false;
    session.leaveRequested = false;
    session.sessionToken = null;
    this.cancelResumeCycle(session);
    if (session.welcomeTimer !== null) {
      const timer = session.welcomeTimer;
      session.welcomeTimer = null;
      try {
        this.timers.clearTimeout(timer.handle);
      } catch {
        // Best-effort timer cleanup.
      }
    }
    if (session.link !== null) this.detachLink(session, session.link);
    session.ticketScope = null;
    session.wsUrl = '';
    session.seq = 0;
    session.lastInputSentAtMs = null;
  }

  private failSession(session: ClientSession, info: OnlineErrorInfo): void {
    if (this.session !== session) return;
    this.session = null;
    const pending = session.pendingWelcome;
    session.pendingWelcome = null;
    this.cleanupSession(session);
    this.updateState({
      status: 'failed',
      lastError: info,
      reconnecting: false,
      reconnectDeadlineAt: null,
      resumeAttempt: 0,
      disconnectedPlayerIds: NO_DISCONNECTED_PLAYERS,
      participantConnections: NO_PARTICIPANT_CONNECTIONS,
    });
    if (pending !== null) pending.reject(new OnlineClientError(info));
  }

  private endLocalSession(): void {
    const session = this.session;
    if (session === null) return;
    this.session = null;
    const pending = session.pendingWelcome;
    session.pendingWelcome = null;
    this.cleanupSession(session);
    const preserveTerminal = this.currentState.status === 'ended' || this.currentState.status === 'failed';
    if (!preserveTerminal) {
      this.lastAckedInputSeq = NO_ACKED_INPUT_SEQ;
      this.currentState = makeInitialState('idle');
      this.notify();
    }
    if (pending !== null) {
      pending.reject(
        new OnlineClientError(createErrorInfo('disconnected', 'client', 'Disconnected by client')),
      );
    }
  }
}
