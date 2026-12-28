/**
 * High-level transport-independent client for the authoritative WAR server.
 *
 * Flow: POST /matches/tickets -> WebSocket open -> auth as the first frame ->
 * welcome -> join -> set_ready -> match_start -> sendInput -> snapshot(s) ->
 * match_end. All platform specifics arrive through injected pure ports
 * (ticket provider, transport factory, clock and timer hooks).
 *
 * This is deliberately a session/codec layer only: no prediction,
 * interpolation, automatic reconnect/resume or secret persistence. A new
 * explicit connect creates a fresh ticket/socket/session.
 */
import type { SeatInput } from '../battle/kernel/match-kernel';
import {
  MATCH_RULESET_VERSION,
  decodeServerMessage,
  encodeClientMessage,
  isInputClass,
  isMatchMode,
  isRoomId,
  normalizeSeatInput,
  type ErrorMessage,
  type InputClass,
  type JoinClientMessage,
  type MatchAbortedMessage,
  type MatchEndMessage,
  type MatchEndRating,
  type MatchMode,
  type MatchReadyMessage,
  type MatchStartMessage,
  type RealtimeErrorCode,
  type RoomParticipant,
  type RoomStateMessage,
  type ServerMessage,
  type SnapshotMessage,
  type WelcomeMessage,
} from './protocol';
import {
  TicketError,
  type IssuedMatchTicket,
  type MatchTicketProvider,
  type MatchTicketRequest,
  type TicketFailureCode,
} from './tickets';
import type { OnlineTransport, OnlineTransportCloseEvent, OnlineTransportFactory } from './transport';

export const DEFAULT_INPUT_INTERVAL_MS = 1000 / 30;
export const DEFAULT_WELCOME_TIMEOUT_MS = 5000;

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
  /** Injected clock for input throttling; defaults to Date.now. */
  readonly nowMs?: () => number;
  /** Injected timer API for the welcome timeout; defaults to global setTimeout/clearTimeout. */
  readonly timers?: OnlineTimerApi;
  /** Minimum milliseconds between sent input frames. Default 1000/30 (~30 Hz); 0 disables. */
  readonly inputIntervalMs?: number;
  /** Client-side wait for `welcome` after auth is sent. Default 5000 ms; 0 disables. */
  readonly welcomeTimeoutMs?: number;
}

export interface ConnectOptions {
  /** Bearer session token from the caller's VK/Android guest session. Never stored in state. */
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
  | 'disconnected'
  | 'already_connected'
  | 'unexpected_message'
  | 'transport_send_failed'
  | 'ticket_provider_failed'
  | 'invalid_request';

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
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function freezeParticipants(participants: readonly RoomParticipant[]): readonly RoomParticipant[] {
  return Object.freeze(participants.map((participant) => Object.freeze({ ...participant })));
}

function freezeWelcome(message: WelcomeMessage): WelcomeMessage {
  return Object.freeze({
    type: 'welcome',
    playerId: message.playerId,
    connectionId: message.connectionId,
  });
}

function freezeRoom(message: RoomStateMessage): RoomStateMessage {
  return Object.freeze({
    ...message,
    participants: freezeParticipants(message.participants),
  });
}

function freezeMatchStart(message: MatchStartMessage): MatchStartMessage {
  return Object.freeze({
    ...message,
    seats: Object.freeze(message.seats.map((seat) => Object.freeze({ ...seat }))),
    participants: freezeParticipants(message.participants),
  });
}

function freezeSnapshot(message: SnapshotMessage): SnapshotMessage {
  return Object.freeze({
    ...message,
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

interface ClientSession {
  transport: OnlineTransport | null;
  readonly unsubscribers: Array<() => void>;
  welcomeTimer: { readonly handle: unknown } | null;
  pendingWelcome: PendingWelcome | null;
  ticket: string | null;
  ticketScope: TicketScope | null;
  authenticated: boolean;
  joinPending: boolean;
  activeMatch: boolean;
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

/**
 * Stateful but UI-agnostic online session orchestrator. Create one per app,
 * inject platform ports, call connect(), then drive lobby/match commands.
 * Explicit reconnect after disconnect/dispose/failure creates a fresh session.
 */
export class OnlineMatchClient {
  private readonly transportFactory: OnlineTransportFactory;
  private readonly ticketProvider: MatchTicketProvider;
  private readonly nowMs: () => number;
  private readonly timers: OnlineTimerApi;
  private readonly inputIntervalMs: number;
  private readonly welcomeTimeoutMs: number;
  private readonly listeners = new Set<OnlineStateListener>();
  private session: ClientSession | null = null;
  private currentState: OnlineMatchState = makeInitialState();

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
    this.transportFactory = options.transportFactory;
    this.ticketProvider = options.ticketProvider;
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
    const invalid = validateConnectOptions(options);
    if (invalid !== null) {
      this.currentState = makeInitialState('failed', invalid);
      this.notify();
      return Promise.reject(new OnlineClientError(invalid));
    }
    const session = this.createSession();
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
    if (session === null || !session.authenticated || session.transport === null) {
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
    if (session === null || !session.authenticated || session.transport === null) {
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
    if (session === null || !session.authenticated || session.transport === null) {
      return { sent: false, reason: 'not_authenticated' };
    }
    const state = this.currentState;
    if (
      state.room === null ||
      (state.status !== 'lobby' && state.status !== 'starting' && state.status !== 'in-match')
    ) {
      return { sent: false, reason: 'not_in_room' };
    }
    if (!this.sendFrame(session, { type: 'leave' })) {
      return { sent: false, reason: 'transport_not_open' };
    }
    // Stop input immediately; the server may forfeit/abort before room_left arrives.
    session.activeMatch = false;
    return { sent: true };
  }

  /** Application-level ping; server answers with pong. */
  ping(): OnlineCommandResult {
    const session = this.session;
    if (session === null || !session.authenticated || session.transport === null) {
      return { sent: false, reason: 'not_authenticated' };
    }
    if (!this.sendFrame(session, { type: 'ping' })) {
      return { sent: false, reason: 'transport_not_open' };
    }
    return { sent: true };
  }

  /**
   * Send one SeatInput sample only while a match is active. Unknown fields
   * (including seat/playerId) are stripped, `seq` starts at 1 per match and
   * only advances on sent frames, and frames are limited to ~30 Hz by default.
   */
  sendInput(input: SeatInput): SendInputResult {
    const session = this.session;
    if (
      session === null ||
      !session.authenticated ||
      session.transport === null ||
      this.currentState.status !== 'in-match' ||
      !session.activeMatch ||
      this.currentState.match === null
    ) {
      return { sent: false, reason: 'match_not_active' };
    }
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
      sent = session.transport.send(
        encodeClientMessage({ type: 'input', seq: nextSeq, input: normalized.input }),
      );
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

  private createSession(): ClientSession {
    return {
      transport: null,
      unsubscribers: [],
      welcomeTimer: null,
      pendingWelcome: null,
      ticket: null,
      ticketScope: null,
      authenticated: false,
      joinPending: false,
      activeMatch: false,
      seq: 0,
      lastInputSentAtMs: null,
    };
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
    session.ticket = issued.ticket;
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

    this.updateState({ status: 'connecting' });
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
    session.transport = transport;
    try {
      session.unsubscribers.push(
        transport.onOpen(() => this.handleOpen(session)),
        transport.onMessage((raw) => this.handleMessage(session, raw)),
        transport.onClose((event) => this.handleTransportClose(session, event)),
        transport.onError(() => this.handleTransportError(session)),
      );
    } catch {
      this.failSession(
        session,
        createErrorInfo('socket_error', 'transport', 'WebSocket transport could not be attached', {
          retryable: true,
        }),
      );
    }
  }

  private handleOpen(session: ClientSession): void {
    if (this.session !== session || this.currentState.status !== 'connecting') return;
    this.updateState({ status: 'authenticating' });
    if (this.welcomeTimeoutMs > 0) {
      session.welcomeTimer = {
        handle: this.timers.setTimeout(() => {
          session.welcomeTimer = null;
          this.handleWelcomeTimeout(session);
        }, this.welcomeTimeoutMs),
      };
    }
    const ticket = session.ticket;
    session.ticket = null;
    let sent: boolean;
    try {
      sent =
        ticket !== null &&
        session.transport !== null &&
        session.transport.send(encodeClientMessage({ type: 'auth', ticket }));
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

  private handleMessage(session: ClientSession, raw: string): void {
    if (this.session !== session) return;
    const decoded = decodeServerMessage(raw);
    if (!decoded.ok) {
      this.failSession(
        session,
        createErrorInfo(decoded.error.code, 'server', `Invalid server message (${decoded.error.code})`),
      );
      return;
    }
    try {
      this.applyServerMessage(session, decoded.message);
    } catch {
      this.failSession(
        session,
        createErrorInfo('unexpected_message', 'client', 'Failed to process server message'),
      );
    }
  }

  private applyServerMessage(session: ClientSession, message: ServerMessage): void {
    switch (message.type) {
      case 'welcome':
        this.handleWelcome(session, message);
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
      case 'match_end':
        this.handleMatchEnd(session, message);
        break;
      case 'match_aborted':
        this.handleMatchAborted(session, message);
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

  private handleWelcome(session: ClientSession, message: WelcomeMessage): void {
    if (this.currentState.status !== 'authenticating' || session.authenticated) {
      this.recordUnexpected(message.type);
      return;
    }
    session.authenticated = true;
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
    this.updateState({ snapshot: freezeSnapshot(message) });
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
    session.joinPending = false;
    this.updateState({
      status: 'ended',
      room: null,
      matchEnd: freezeMatchEnd(message),
      matchAborted: null,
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
    session.joinPending = false;
    this.updateState({
      status: 'ended',
      room: null,
      matchAborted: freezeMatchAborted(message),
    });
  }

  private handleRoomLeft(session: ClientSession, message: { readonly roomId: string }): void {
    const state = this.currentState;
    if (!session.authenticated || state.room === null || state.room.roomId !== message.roomId) {
      this.recordUnexpected('room_left');
      return;
    }
    session.activeMatch = false;
    session.joinPending = false;
    this.updateState({
      status: 'lobby',
      room: null,
      match: null,
      snapshot: null,
      matchEnd: null,
      matchAborted: null,
      selfSeat: null,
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

  private handleTransportError(session: ClientSession): void {
    if (this.session !== session) return;
    this.failSession(
      session,
      createErrorInfo('socket_error', 'transport', 'WebSocket transport error', {
        retryable: true,
      }),
    );
  }

  private handleTransportClose(session: ClientSession, event: OnlineTransportCloseEvent): void {
    if (this.session !== session) return;
    const code = Number.isFinite(event.code) ? event.code : 1006;
    const reason = typeof event.reason === 'string' ? event.reason.slice(0, 123) : '';
    this.failSession(
      session,
      createErrorInfo('socket_closed', 'transport', `WebSocket closed (code ${code})`, {
        closeCode: code,
        closeReason: reason,
        retryable: true,
      }),
    );
  }

  private sendFrame(session: ClientSession, message: Parameters<typeof encodeClientMessage>[0]): boolean {
    if (session.transport === null) return false;
    try {
      return session.transport.send(encodeClientMessage(message));
    } catch {
      return false;
    }
  }

  private cleanupSession(session: ClientSession): void {
    session.activeMatch = false;
    session.joinPending = false;
    session.authenticated = false;
    session.ticket = null;
    if (session.welcomeTimer !== null) {
      const timer = session.welcomeTimer;
      session.welcomeTimer = null;
      try {
        this.timers.clearTimeout(timer.handle);
      } catch {
        // Best-effort timer cleanup.
      }
    }
    const unsubscribers = session.unsubscribers.splice(0);
    for (const unsubscribe of unsubscribers) {
      try {
        unsubscribe();
      } catch {
        // Best-effort listener cleanup.
      }
    }
    const transport = session.transport;
    session.transport = null;
    if (transport !== null) {
      try {
        transport.dispose();
      } catch {
        // A broken transport must not prevent state cleanup.
      }
    }
  }

  private failSession(session: ClientSession, info: OnlineErrorInfo): void {
    if (this.session !== session) return;
    this.session = null;
    const pending = session.pendingWelcome;
    session.pendingWelcome = null;
    this.cleanupSession(session);
    this.updateState({ status: 'failed', lastError: info });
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
