/**
 * WebSocket gateway on `/ws` attached to the existing Node HTTP server:
 * first-frame ticket auth, lobby rooms, and authoritative MatchKernel matches.
 * Duel requires two ready humans (no bots, rated on finish/forfeit). Siege
 * supports 1–4 humans: once every present human is ready, a short bot-fill
 * window allows more humans to join; a full ready room starts immediately.
 * Game input is bound to the authenticated player's seat server-side; snapshots
 * are full JSON keyframes at 15 Hz with optional opt-in compact deltas for
 * capable clients; only the server produces match_end/results.
 * Unexpected disconnects keep the match ticking with neutral seat input for
 * reconnectGraceMs (default 10 s); a one-time resume ticket reattaches a new
 * socket through the replay checkpoint, while explicit leave stays immediate.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import type { IncomingMessage, Server } from 'node:http';
import { performance } from 'node:perf_hooks';
import type { Duplex } from 'node:stream';

import { WebSocket, WebSocketServer, type RawData } from 'ws';

import type { KernelSnapshot, MatchKernelConfig } from '../../../src/features/battle/kernel/match-kernel';
import { createSnapshotDelta } from '../../../src/features/online/snapshot-delta';
import type { AuthService } from '../auth/auth-service';
import type { RatingRepository } from '../rating-repository';
import {
  AuthoritativeMatch,
  DEFAULT_SNAPSHOT_EVERY_TICKS,
  MATCH_TICK_RATE,
  MAX_TICKS_PER_MANUAL_ADVANCE,
  type AuthoritativeSnapshot,
} from './authoritative-match';
import {
  MAX_PLAYERS_BY_MODE,
  isResumeMatchTicket,
  type ActiveMatchResumeBinding,
  type InputClass,
  type MatchMode,
  type MatchRulesetVersion,
  type MatchTicketService,
  type ResumeMatchTicketRecord,
} from './match-tickets';
import {
  MATCH_PROTOCOL_VERSION,
  parseClientMessage,
  type ClientMessage,
  type ErrorMessage,
  type InputClientMessage,
  type JoinClientMessage,
  type MatchEndMessage,
  type MatchResumedMessage,
  type MatchSeat,
  type MatchStartMessage,
  type RealtimeErrorCode,
  type RoomParticipant,
  type ServerMessage,
  type SnapshotDeltaMessage,
  type SnapshotMessage,
} from './protocol';
import { ServerMatchRuntime, type MatchRatingOutcome } from './server-match-runtime';

export const DEFAULT_WS_PATH = '/ws';
export const DEFAULT_AUTH_TIMEOUT_MS = 2000;
export const DEFAULT_HEARTBEAT_INTERVAL_MS = 30_000;
export const DEFAULT_MAX_FRAME_BYTES = 8 * 1024;
export const DEFAULT_MAX_ROOMS = 100;
export const DEFAULT_MAX_CONNECTIONS = 500;
export const DEFAULT_SIEGE_BOT_FILL_DELAY_MS = 5_500;
export const DEFAULT_MATCH_LOOP_INTERVAL_MS = 10;
export const DEFAULT_MAX_TICKS_PER_ADVANCE = 30;
export const DEFAULT_RECONNECT_GRACE_MS = 10_000;
export const DEFAULT_SNAPSHOT_KEYFRAME_EVERY = 15;

export interface RealtimeGatewayOptions {
  /** Existing Node HTTP server; the gateway only adds the upgrade handler for `path`. */
  readonly server: Server;
  /** Kept as the shared auth stack for future match-kernel authorization hooks. */
  readonly authService: AuthService;
  readonly matchTicketService: MatchTicketService;
  /** Duel match results are applied through this repository (Postgres or InMemory). */
  readonly ratingRepository: RatingRepository;
  /**
   * Exact browser Origin allowlist for WebSocket upgrades, normally from
   * CORS_ALLOWED_ORIGINS. Undefined preserves legacy behavior (no Origin check);
   * an empty list rejects every browser Origin; a non-empty list requires an
   * exact match when the upgrade request has an Origin header. Requests without
   * Origin (Node clients, tests, server tools) are always allowed.
   */
  readonly allowedOrigins?: readonly string[];
  readonly path?: string;
  readonly authTimeoutMs?: number;
  readonly heartbeatIntervalMs?: number;
  readonly maxFrameBytes?: number;
  readonly maxRooms?: number;
  readonly maxConnections?: number;
  /** Delay after all present siege humans are ready before filling bots and starting. */
  readonly siegeBotFillDelayMs?: number;
  /** Default true: tick active matches from a real timer. False = manual `advanceMatches`. */
  readonly autoAdvanceMatches?: boolean;
  readonly matchLoopIntervalMs?: number;
  readonly maxTicksPerAdvance?: number;
  readonly snapshotEveryTicks?: number;
  /**
   * Offer opt-in compact `snapshot_delta` frames to clients that acknowledge
   * support via `enable_snapshot_delta`. Default false keeps full snapshots for
   * legacy deployments; production `main.ts` enables it. Legacy clients ignore
   * the welcome capability and keep receiving full snapshots.
   */
  readonly snapshotDelta?: boolean;
  /** Full keyframe cadence in snapshots when deltas are enabled (default 15 = ~1 s at 15 Hz). */
  readonly snapshotKeyframeEvery?: number;
  /**
   * Grace period in milliseconds for an unexpectedly disconnected active
   * match seat before duel forfeit / siege abort. 0 keeps the legacy immediate
   * forfeit/abort behavior. Explicit `leave` always terminates immediately.
   */
  readonly reconnectGraceMs?: number;
  /** Test/local override for shorter kernel matches (production uses kernel defaults). */
  readonly matchModifiers?: MatchKernelConfig['modifiers'];
  readonly maxRatingAttempts?: number;
  readonly matchIdFactory?: () => string;
  readonly seedFactory?: () => number;
  readonly nowMs?: () => number;
  readonly connectionIdFactory?: () => string;
  readonly roomIdFactory?: () => string;
}

export interface RealtimeGateway {
  readonly path: string;
  /** Advances every active match by `deltaMs` using the same fixed-step accumulator (manual tests). */
  advanceMatches(deltaMs: number): Promise<void>;
  /** Server-side lookup used by POST /matches/resume-tickets; null for non-participants/ended matches. */
  getActiveMatchForPlayer(playerId: string): ActiveMatchResumeBinding | null;
  /** Idempotent: terminates all sockets, clears rooms/grace/match timers and detaches from HTTP upgrades. */
  close(): Promise<void>;
}

interface TicketScope {
  readonly mode: MatchMode;
  readonly rulesetVersion: MatchRulesetVersion;
  readonly inputClass: InputClass;
}

interface ClientState {
  readonly socket: WebSocket;
  readonly connectionId: string;
  isAlive: boolean;
  authenticated: boolean;
  playerId: string | null;
  ticketKind: 'lobby' | 'resume' | null;
  ticketScope: TicketScope | null;
  roomId: string | null;
  authTimer: NodeJS.Timeout | null;
  closed: boolean;
  snapshotDeltaEnabled: boolean;
  snapshotBaselineSeq: number | null;
  snapshotBaselineSnapshot: KernelSnapshot | null;
}

interface RoomMember {
  readonly state: ClientState;
  readonly playerId: string;
  ready: boolean;
}

interface Room {
  readonly id: string;
  readonly mode: MatchMode;
  readonly rulesetVersion: MatchRulesetVersion;
  readonly inputClass: InputClass;
  readonly maxPlayers: number;
  status: 'waiting' | 'started';
  finishing: boolean;
  fillTimer: NodeJS.Timeout | null;
  readonly members: Map<string, RoomMember>;
}

interface ActiveSeat {
  readonly seat: number;
  readonly playerId: string;
  /** Current attached socket state, or null while the seat is in reconnect grace. */
  state: ClientState | null;
  graceTimer: NodeJS.Timeout | null;
  reconnectDeadlineMs: number | null;
}

interface ActiveRuntime {
  readonly runtime: ServerMatchRuntime;
  lastAutoAdvanceMs: number;
  readonly seats: Map<number, ActiveSeat>;
}

function positiveIntegerOption(value: number | undefined, fallback: number, name: string): number {
  const resolved = value ?? fallback;
  if (!Number.isSafeInteger(resolved) || resolved <= 0) {
    throw new RangeError(`${name} must be a positive safe integer`);
  }
  return resolved;
}

function nonNegativeIntegerOption(value: number | undefined, fallback: number, name: string): number {
  const resolved = value ?? fallback;
  if (!Number.isSafeInteger(resolved) || resolved < 0) {
    throw new RangeError(`${name} must be a non-negative safe integer`);
  }
  return resolved;
}

function rejectUpgrade(socket: Duplex, statusLine: string): void {
  socket.on('error', () => undefined);
  socket.end(`${statusLine}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
}

function normalizePath(value: string | undefined): string {
  const path = value ?? DEFAULT_WS_PATH;
  if (!path.startsWith('/') || path.length < 2 || path.includes('?') || path.includes('#')) {
    throw new RangeError('path must be an absolute WebSocket path such as "/ws"');
  }
  return path;
}

function rawDataToString(data: RawData): string {
  if (Array.isArray(data)) return Buffer.concat(data).toString('utf8');
  if (data instanceof ArrayBuffer) return Buffer.from(data).toString('utf8');
  return data.toString('utf8');
}

function sendJson(socket: WebSocket, payload: ServerMessage): void {
  if (socket.readyState !== WebSocket.OPEN) return;
  try {
    socket.send(JSON.stringify(payload));
  } catch {
    socket.terminate();
  }
}

function sendError(socket: WebSocket, code: RealtimeErrorCode): void {
  const message: ErrorMessage = { type: 'error', code };
  sendJson(socket, message);
}

function closeSocket(socket: WebSocket, code: number, reason: string): void {
  if (socket.readyState === WebSocket.OPEN) {
    try {
      socket.close(code, reason);
    } catch {
      socket.terminate();
    }
  } else if (socket.readyState !== WebSocket.CLOSED && socket.readyState !== WebSocket.CLOSING) {
    socket.terminate();
  }
}

/**
 * Creates and attaches the realtime gateway to an existing HTTP server.
 * Call after creating/binding the HTTP server (tests listen on 127.0.0.1:0).
 */
export function createRealtimeGateway(options: RealtimeGatewayOptions): RealtimeGateway {
  const path = normalizePath(options.path);
  const authTimeoutMs = positiveIntegerOption(
    options.authTimeoutMs,
    DEFAULT_AUTH_TIMEOUT_MS,
    'authTimeoutMs',
  );
  const heartbeatIntervalMs = positiveIntegerOption(
    options.heartbeatIntervalMs,
    DEFAULT_HEARTBEAT_INTERVAL_MS,
    'heartbeatIntervalMs',
  );
  const maxFrameBytes = positiveIntegerOption(
    options.maxFrameBytes,
    DEFAULT_MAX_FRAME_BYTES,
    'maxFrameBytes',
  );
  const maxRooms = positiveIntegerOption(options.maxRooms, DEFAULT_MAX_ROOMS, 'maxRooms');
  const maxConnections = positiveIntegerOption(
    options.maxConnections,
    DEFAULT_MAX_CONNECTIONS,
    'maxConnections',
  );
  const siegeBotFillDelayMs = nonNegativeIntegerOption(
    options.siegeBotFillDelayMs,
    DEFAULT_SIEGE_BOT_FILL_DELAY_MS,
    'siegeBotFillDelayMs',
  );
  const autoAdvanceMatches = options.autoAdvanceMatches ?? true;
  const matchLoopIntervalMs = positiveIntegerOption(
    options.matchLoopIntervalMs,
    DEFAULT_MATCH_LOOP_INTERVAL_MS,
    'matchLoopIntervalMs',
  );
  const maxTicksPerAdvance = positiveIntegerOption(
    options.maxTicksPerAdvance,
    DEFAULT_MAX_TICKS_PER_ADVANCE,
    'maxTicksPerAdvance',
  );
  const snapshotEveryTicks = positiveIntegerOption(
    options.snapshotEveryTicks,
    DEFAULT_SNAPSHOT_EVERY_TICKS,
    'snapshotEveryTicks',
  );
  const snapshotDelta = options.snapshotDelta === true;
  const snapshotKeyframeEvery = positiveIntegerOption(
    options.snapshotKeyframeEvery,
    DEFAULT_SNAPSHOT_KEYFRAME_EVERY,
    'snapshotKeyframeEvery',
  );
  const matchIdFactory = options.matchIdFactory ?? (() => `match-${randomUUID()}`);
  const seedFactory = options.seedFactory ?? (() => randomBytes(4).readUInt32LE(0));
  const nowMs = options.nowMs ?? (() => performance.now());
  const ratingRepository: RatingRepository = options.ratingRepository;
  const connectionIdFactory = options.connectionIdFactory ?? (() => randomUUID());
  const roomIdFactory = options.roomIdFactory ?? (() => `room-${randomUUID()}`);
  const matchTicketService = options.matchTicketService;
  const reconnectGraceMs = nonNegativeIntegerOption(
    options.reconnectGraceMs,
    DEFAULT_RECONNECT_GRACE_MS,
    'reconnectGraceMs',
  );
  const allowedOrigins =
    options.allowedOrigins === undefined ? undefined : Object.freeze([...options.allowedOrigins]);

  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: maxFrameBytes,
    perMessageDeflate: false,
  });
  wss.on('error', () => {
    // Socket-level failures are handled per connection; never crash the process.
  });

  const connections = new Map<WebSocket, ClientState>();
  const rooms = new Map<string, Room>();
  const playerRooms = new Map<string, string>();
  const activeRuntimes = new Map<string, ActiveRuntime>();
  const finishingRooms = new Map<string, Promise<void>>();
  let kernelMatchIdCounter = 1;
  let closed = false;

  const handleUpgrade = (request: IncomingMessage, socket: Duplex, head: Buffer): void => {
    if (closed) {
      rejectUpgrade(socket, 'HTTP/1.1 503 Service Unavailable');
      return;
    }
    let pathname: string | null;
    try {
      pathname = new URL(request.url ?? '/', 'http://localhost').pathname;
    } catch {
      pathname = null;
    }
    if (pathname !== path) {
      rejectUpgrade(socket, 'HTTP/1.1 404 Not Found');
      return;
    }
    const originHeader = request.headers.origin;
    if (
      allowedOrigins !== undefined &&
      typeof originHeader === 'string' &&
      !allowedOrigins.includes(originHeader)
    ) {
      rejectUpgrade(socket, 'HTTP/1.1 403 Forbidden');
      return;
    }
    wss.handleUpgrade(request, socket, head, (ws) => {
      wss.emit('connection', ws, request);
    });
  };
  options.server.on('upgrade', handleUpgrade);

  const participantsOf = (room: Room): RoomParticipant[] =>
    [...room.members.values()].map((member, index) => ({
      playerId: member.playerId,
      ready: member.ready,
      leader: index === 0,
    }));

  const broadcast = (room: Room, payload: ServerMessage): void => {
    for (const member of room.members.values()) {
      if (!member.state.closed) sendJson(member.state.socket, payload);
    }
  };

  const broadcastExcept = (room: Room, payload: ServerMessage, excludeConnectionId: string): void => {
    for (const member of room.members.values()) {
      if (member.state.connectionId === excludeConnectionId || member.state.closed) continue;
      sendJson(member.state.socket, payload);
    }
  };

  const fullSnapshotMessage = (
    roomId: string,
    matchId: string,
    snapshot: AuthoritativeSnapshot,
  ): SnapshotMessage => ({
    type: 'snapshot',
    protocolVersion: MATCH_PROTOCOL_VERSION,
    roomId,
    matchId,
    seq: snapshot.seq,
    tick: snapshot.tick,
    serverTimeMs: snapshot.serverTimeMs,
    snapshot: snapshot.snapshot,
    ackedInputSeq: snapshot.ackedInputSeq,
  });

  const sendSnapshotToMember = (
    state: ClientState,
    roomId: string,
    matchId: string,
    snapshot: AuthoritativeSnapshot,
    keyframe: boolean,
  ): void => {
    if (!snapshotDelta || !state.snapshotDeltaEnabled) {
      sendJson(state.socket, fullSnapshotMessage(roomId, matchId, snapshot));
      return;
    }
    const baselineSeq = state.snapshotBaselineSeq;
    const baselineSnapshot = state.snapshotBaselineSnapshot;
    if (!keyframe && baselineSeq === snapshot.seq - 1 && baselineSnapshot !== null) {
      const delta = createSnapshotDelta(baselineSnapshot, snapshot.snapshot);
      if (delta.kind === 'patch') {
        const message: SnapshotDeltaMessage = {
          type: 'snapshot_delta',
          protocolVersion: MATCH_PROTOCOL_VERSION,
          roomId,
          matchId,
          baseSeq: baselineSeq,
          seq: snapshot.seq,
          tick: snapshot.tick,
          serverTimeMs: snapshot.serverTimeMs,
          patch: delta,
          ackedInputSeq: snapshot.ackedInputSeq,
        };
        sendJson(state.socket, message);
        state.snapshotBaselineSeq = snapshot.seq;
        state.snapshotBaselineSnapshot = snapshot.snapshot;
        return;
      }
    }
    sendJson(state.socket, fullSnapshotMessage(roomId, matchId, snapshot));
    state.snapshotBaselineSeq = snapshot.seq;
    state.snapshotBaselineSnapshot = snapshot.snapshot;
  };

  const broadcastSnapshot = (room: Room, matchId: string, snapshot: AuthoritativeSnapshot): void => {
    const keyframe = snapshot.seq === 1 || (snapshot.seq - 1) % snapshotKeyframeEvery === 0;
    for (const member of room.members.values()) {
      if (member.state.closed) continue;
      sendSnapshotToMember(member.state, room.id, matchId, snapshot, keyframe);
    }
  };

  const clearFillTimer = (room: Room): void => {
    if (room.fillTimer !== null) {
      clearTimeout(room.fillTimer);
      room.fillTimer = null;
    }
  };

  const clearGraceTimer = (seat: ActiveSeat): void => {
    if (seat.graceTimer !== null) {
      clearTimeout(seat.graceTimer);
      seat.graceTimer = null;
    }
    seat.reconnectDeadlineMs = null;
  };

  const clearGraceTimers = (active: ActiveRuntime): void => {
    for (const seat of active.seats.values()) clearGraceTimer(seat);
  };

  const roomStateMessage = (room: Room): ServerMessage => ({
    type: 'room_state',
    roomId: room.id,
    mode: room.mode,
    rulesetVersion: room.rulesetVersion,
    inputClass: room.inputClass,
    maxPlayers: room.maxPlayers,
    status: room.status,
    participants: participantsOf(room),
  });

  const finishRoom = (room: Room, active?: ActiveRuntime): void => {
    clearFillTimer(room);
    if (active !== undefined) {
      clearGraceTimers(active);
      for (const seat of active.seats.values()) {
        if (seat.state !== null && seat.state.roomId === room.id) seat.state.roomId = null;
        seat.state = null;
        seat.graceTimer = null;
        seat.reconnectDeadlineMs = null;
        playerRooms.delete(seat.playerId);
      }
    }
    for (const member of room.members.values()) {
      if (member.state.roomId === room.id) member.state.roomId = null;
      playerRooms.delete(member.playerId);
      member.state.snapshotBaselineSeq = null;
      member.state.snapshotBaselineSnapshot = null;
    }
    room.members.clear();
    rooms.delete(room.id);
    activeRuntimes.delete(room.id);
    finishingRooms.delete(room.id);
  };

  const buildMatchEnd = (runtime: ServerMatchRuntime, rating: MatchRatingOutcome): MatchEndMessage => {
    const result = runtime.match.result;
    if (result === null) throw new Error('Cannot finish a match without a result');
    return {
      type: 'match_end',
      protocolVersion: MATCH_PROTOCOL_VERSION,
      roomId: result.roomId,
      matchId: result.matchId,
      mode: result.mode,
      rulesetVersion: result.rulesetVersion,
      reason: result.reason,
      outcome: result.outcome,
      winnerPlayerIds: [...result.winnerPlayerIds],
      score: [...result.finalSnapshot.score],
      tick: result.tick,
      finalSnapshot: result.finalSnapshot,
      rating: {
        status: rating.status,
        ...(rating.deltas.length > 0 ? { deltas: rating.deltas } : {}),
      },
    };
  };

  const completeRoom = (room: Room, runtime: ServerMatchRuntime): Promise<void> => {
    const existing = finishingRooms.get(room.id);
    if (existing !== undefined) return existing;
    const active = activeRuntimes.get(room.id);
    room.finishing = true;
    activeRuntimes.delete(room.id);
    clearFillTimer(room);
    if (active !== undefined) clearGraceTimers(active);
    const operation = (async (): Promise<void> => {
      let rating: MatchRatingOutcome;
      try {
        rating = await runtime.finalizeRating();
      } catch {
        rating = { status: 'failed', deltas: [] };
      }
      if (closed) return;
      if (rooms.get(room.id) !== room) return;
      const result = runtime.match.result;
      if (result === null) return;
      broadcast(room, buildMatchEnd(runtime, rating));
      finishRoom(room, active);
    })();
    const guarded = operation
      .catch(() => {
        if (!closed && rooms.get(room.id) === room) finishRoom(room, active);
      })
      .finally(() => {
        finishingRooms.delete(room.id);
      });
    finishingRooms.set(room.id, guarded);
    return guarded;
  };

  const advanceRuntime = (entry: ActiveRuntime, deltaMs: number, maxTicks: number): Promise<void> | null => {
    const runtime = entry.runtime;
    const room = rooms.get(runtime.match.roomId);
    if (room === undefined || room.finishing) return null;
    const batch = runtime.match.advance(deltaMs, maxTicks);
    for (const snapshot of batch.snapshots) {
      broadcastSnapshot(room, runtime.match.matchId, snapshot);
    }
    if (batch.finished) return completeRoom(room, runtime);
    return null;
  };

  const startMatch = (room: Room): void => {
    clearFillTimer(room);
    if (room.status !== 'waiting') return;
    room.status = 'started';
    const humanPlayerIds = [...room.members.values()].map((member) => member.playerId);
    const match = new AuthoritativeMatch({
      matchId: matchIdFactory(),
      roomId: room.id,
      mode: room.mode,
      rulesetVersion: room.rulesetVersion,
      seed: seedFactory(),
      humanPlayerIds,
      kernelMatchId: kernelMatchIdCounter,
      snapshotEveryTicks,
      ...(options.matchModifiers !== undefined ? { modifiers: options.matchModifiers } : {}),
    });
    kernelMatchIdCounter += 1;
    const runtime = new ServerMatchRuntime({
      match,
      ratingRepository,
      ...(options.maxRatingAttempts !== undefined ? { maxRatingAttempts: options.maxRatingAttempts } : {}),
    });
    const activeSeats = new Map<number, ActiveSeat>();
    for (const matchSeat of match.seats) {
      const member = [...room.members.values()].find(
        (candidate) => candidate.playerId === matchSeat.playerId,
      );
      if (member === undefined) throw new Error('Missing room member for match seat');
      activeSeats.set(matchSeat.seat, {
        seat: matchSeat.seat,
        playerId: matchSeat.playerId,
        state: member.state,
        graceTimer: null,
        reconnectDeadlineMs: null,
      });
    }
    activeRuntimes.set(room.id, { runtime, lastAutoAdvanceMs: nowMs(), seats: activeSeats });
    const seats: MatchSeat[] = match.seats.map((seat) => ({
      playerId: seat.playerId,
      seat: seat.seat,
    }));
    const message: MatchStartMessage = {
      type: 'match_start',
      protocolVersion: MATCH_PROTOCOL_VERSION,
      roomId: room.id,
      matchId: match.matchId,
      mode: room.mode,
      rulesetVersion: room.rulesetVersion,
      inputClass: room.inputClass,
      tickRate: MATCH_TICK_RATE,
      seats,
      participants: participantsOf(room),
      simulation: match.simulationConfig,
    };
    broadcast(room, message);
  };

  const refreshStartConditions = (room: Room): void => {
    clearFillTimer(room);
    if (room.status !== 'waiting' || room.members.size === 0) return;
    for (const member of room.members.values()) {
      if (!member.ready) return;
    }
    if (room.mode === 'duel') {
      if (room.members.size === room.maxPlayers) startMatch(room);
      return;
    }
    if (room.members.size === room.maxPlayers) {
      startMatch(room);
      return;
    }
    // Siege with 1..3 ready humans: wait briefly for more humans, then fill bots.
    const timer = setTimeout(() => {
      room.fillTimer = null;
      if (closed || room.status !== 'waiting') return;
      if (room.members.size === 0 || room.members.size >= room.maxPlayers) return;
      for (const member of room.members.values()) {
        if (!member.ready) return;
      }
      startMatch(room);
    }, siegeBotFillDelayMs);
    timer.unref();
    room.fillTimer = timer;
  };

  const findActiveSeatByState = (active: ActiveRuntime, state: ClientState): ActiveSeat | undefined => {
    for (const seat of active.seats.values()) {
      if (seat.state === state) return seat;
    }
    return undefined;
  };

  const findActiveRuntimeByMatchId = (matchId: string): ActiveRuntime | undefined => {
    for (const active of activeRuntimes.values()) {
      if (active.runtime.match.matchId === matchId) return active;
    }
    return undefined;
  };

  const abortActiveRoom = (room: Room, active: ActiveRuntime, resultReason: string): void => {
    if (room.finishing || activeRuntimes.get(room.id) !== active) return;
    room.finishing = true;
    activeRuntimes.delete(room.id);
    clearFillTimer(room);
    clearGraceTimers(active);
    active.runtime.match.abort(resultReason);
    rooms.delete(room.id);
    const remaining = [...room.members.values()];
    for (const member of remaining) {
      if (!member.state.closed) {
        sendJson(member.state.socket, {
          type: 'match_aborted',
          roomId: room.id,
          reason: 'participant_left',
        });
      }
    }
    finishRoom(room, active);
  };

  const handleGraceExpired = (room: Room, active: ActiveRuntime, seat: ActiveSeat): void => {
    if (closed || room.finishing || activeRuntimes.get(room.id) !== active) return;
    if (seat.state !== null) return;
    if (active.runtime.match.finished || active.runtime.match.result !== null) return;
    seat.graceTimer = null;
    seat.reconnectDeadlineMs = null;
    if (room.mode === 'duel') {
      const otherSeat = [...active.seats.values()].find((candidate) => candidate.seat !== seat.seat);
      const otherConnected =
        otherSeat !== undefined &&
        otherSeat.state !== null &&
        !otherSeat.state.closed &&
        otherSeat.state.socket.readyState === WebSocket.OPEN;
      if (otherConnected) {
        active.runtime.match.forfeit(seat.playerId);
      } else {
        // Both duel seats are disconnected (or no other connected seat remains):
        // nobody returned within grace, so annul without rating.
        clearGraceTimers(active);
        active.runtime.match.abort('both_disconnected');
      }
      void completeRoom(room, active.runtime);
      return;
    }
    // Siege: a human seat was not restored before its deadline -> abort without rating.
    abortActiveRoom(room, active, 'reconnect_timeout');
  };

  const beginReconnectGrace = (room: Room, active: ActiveRuntime, seat: ActiveSeat): void => {
    clearGraceTimer(seat);
    seat.state = null;
    active.runtime.match.suspendSeat(seat.playerId);
    const reconnectDeadlineMs = Date.now() + reconnectGraceMs;
    seat.reconnectDeadlineMs = reconnectDeadlineMs;
    const timer = setTimeout(() => {
      seat.graceTimer = null;
      handleGraceExpired(room, active, seat);
    }, reconnectGraceMs);
    timer.unref();
    seat.graceTimer = timer;
    const notification: ServerMessage = {
      type: 'participant_disconnected',
      playerId: seat.playerId,
      seat: seat.seat,
      graceMs: reconnectGraceMs,
      reconnectDeadlineMs,
    };
    broadcast(room, notification);
  };

  const detachFromRoom = (state: ClientState, explicitLeave: boolean): void => {
    const roomId = state.roomId;
    if (roomId === null) return;
    state.roomId = null;
    const room = rooms.get(roomId);
    if (room === undefined) {
      if (state.playerId !== null) playerRooms.delete(state.playerId);
      return;
    }
    if (room.status === 'waiting') {
      clearFillTimer(room);
      if (state.playerId !== null) playerRooms.delete(state.playerId);
      const removed = room.members.delete(state.connectionId);
      if (explicitLeave) sendJson(state.socket, { type: 'room_left', roomId });
      if (!removed) return;
      if (room.members.size === 0) {
        rooms.delete(roomId);
        return;
      }
      broadcast(room, roomStateMessage(room));
      refreshStartConditions(room);
      return;
    }

    const active = activeRuntimes.get(roomId);
    const seat = active === undefined ? undefined : findActiveSeatByState(active, state);
    const removed = room.members.delete(state.connectionId);
    if (explicitLeave) sendJson(state.socket, { type: 'room_left', roomId });
    if (active === undefined || seat === undefined) {
      // Match is already finishing/finished or this connection was superseded.
      if (state.playerId !== null) playerRooms.delete(state.playerId);
      return;
    }
    if (!removed) return;
    seat.state = null;

    if (explicitLeave || reconnectGraceMs === 0) {
      if (room.mode === 'duel') {
        active.runtime.match.forfeit(seat.playerId);
        void completeRoom(room, active.runtime);
      } else {
        abortActiveRoom(room, active, 'participant_left');
      }
      return;
    }
    beginReconnectGrace(room, active, seat);
  };

  const cleanupClient = (state: ClientState): void => {
    if (state.closed) return;
    state.closed = true;
    if (state.authTimer !== null) {
      clearTimeout(state.authTimer);
      state.authTimer = null;
    }
    connections.delete(state.socket);
    detachFromRoom(state, false);
  };

  const sendAuthFailure = (state: ClientState): void => {
    sendError(state.socket, 'auth_failed');
    closeSocket(state.socket, 1008, 'auth_failed');
  };

  const getActiveMatchForPlayer = (playerId: string): ActiveMatchResumeBinding | null => {
    for (const [roomId, active] of activeRuntimes) {
      const room = rooms.get(roomId);
      if (room === undefined || room.finishing || active.runtime.match.result !== null) continue;
      for (const seat of active.seats.values()) {
        if (seat.playerId === playerId) {
          return {
            matchId: active.runtime.match.matchId,
            mode: room.mode,
            rulesetVersion: room.rulesetVersion,
            inputClass: room.inputClass,
            seat: seat.seat,
          };
        }
      }
    }
    return null;
  };

  const attachResumedSocket = (state: ClientState, ticket: ResumeMatchTicketRecord): void => {
    const active = findActiveRuntimeByMatchId(ticket.matchId);
    const room = active === undefined ? undefined : rooms.get(active.runtime.match.roomId);
    if (
      active === undefined ||
      room === undefined ||
      room.status !== 'started' ||
      room.finishing ||
      active.runtime.match.result !== null ||
      active.runtime.match.finished
    ) {
      sendAuthFailure(state);
      return;
    }
    const seat = active.seats.get(ticket.seat);
    if (
      seat === undefined ||
      seat.playerId !== ticket.playerId ||
      ticket.mode !== room.mode ||
      ticket.rulesetVersion !== room.rulesetVersion ||
      ticket.inputClass !== room.inputClass
    ) {
      sendAuthFailure(state);
      return;
    }
    // Deterministic replay checkpoint rebuild: verify the live snapshot can be
    // reproduced from the existing kernel replay before accepting the new socket.
    try {
      active.runtime.match.restoreFromReplay();
    } catch {
      sendAuthFailure(state);
      return;
    }
    const previousState = seat.state;
    if (previousState !== null) {
      if (previousState.roomId === room.id) previousState.roomId = null;
      room.members.delete(previousState.connectionId);
      closeSocket(previousState.socket, 4001, 'session_replaced');
    }
    clearGraceTimer(seat);
    const nextSeq = active.runtime.match.resumeSeat(ticket.playerId);
    state.authenticated = true;
    state.playerId = ticket.playerId;
    state.ticketKind = 'resume';
    state.ticketScope = {
      mode: ticket.mode,
      rulesetVersion: ticket.rulesetVersion,
      inputClass: ticket.inputClass,
    };
    state.roomId = room.id;
    seat.state = state;
    state.snapshotDeltaEnabled = false;
    state.snapshotBaselineSeq = null;
    state.snapshotBaselineSnapshot = null;
    room.members.set(state.connectionId, { state, playerId: ticket.playerId, ready: true });
    playerRooms.set(ticket.playerId, room.id);
    const seats: MatchSeat[] = active.runtime.match.seats.map((matchSeat) => ({
      playerId: matchSeat.playerId,
      seat: matchSeat.seat,
    }));
    broadcastExcept(
      room,
      { type: 'participant_reconnected', playerId: ticket.playerId, seat: seat.seat },
      state.connectionId,
    );
    const resumedSnapshot = active.runtime.match.snapshot();
    const resumedAck = active.runtime.match.ackedInputSeq;
    const resumed: MatchResumedMessage = {
      type: 'match_resumed',
      protocolVersion: MATCH_PROTOCOL_VERSION,
      matchId: active.runtime.match.matchId,
      roomId: room.id,
      mode: room.mode,
      seat: seat.seat,
      rulesetVersion: room.rulesetVersion,
      inputClass: room.inputClass,
      tickRate: MATCH_TICK_RATE,
      seats,
      reconnected: true,
      nextSeq,
      snapshot: resumedSnapshot,
      ackedInputSeq: resumedAck,
      ...(snapshotDelta ? { snapshotDelta: true as const } : {}),
    };
    sendJson(state.socket, resumed);
  };

  const handleJoin = (state: ClientState, message: JoinClientMessage): void => {
    const socket = state.socket;
    if (state.ticketKind !== 'lobby') {
      sendError(socket, 'ticket_scope_mismatch');
      return;
    }
    if (state.roomId !== null || state.playerId === null || state.ticketScope === null) {
      sendError(socket, 'already_in_room');
      return;
    }
    const scope = state.ticketScope;
    if (
      message.mode !== scope.mode ||
      message.rulesetVersion !== scope.rulesetVersion ||
      message.inputClass !== scope.inputClass
    ) {
      sendError(socket, 'ticket_scope_mismatch');
      return;
    }
    if (playerRooms.has(state.playerId)) {
      sendError(socket, 'already_in_room');
      return;
    }

    let room: Room | undefined;
    if (message.roomId === undefined) {
      if (rooms.size >= maxRooms) {
        sendError(socket, 'room_limit_reached');
        return;
      }
      let roomId = roomIdFactory();
      while (rooms.has(roomId)) roomId = roomIdFactory();
      room = {
        id: roomId,
        mode: message.mode,
        rulesetVersion: message.rulesetVersion,
        inputClass: message.inputClass,
        maxPlayers: MAX_PLAYERS_BY_MODE[message.mode],
        status: 'waiting',
        finishing: false,
        fillTimer: null,
        members: new Map(),
      };
      rooms.set(roomId, room);
    } else {
      room = rooms.get(message.roomId);
      if (room === undefined) {
        sendError(socket, 'room_not_found');
        return;
      }
      if (
        room.mode !== message.mode ||
        room.rulesetVersion !== message.rulesetVersion ||
        room.inputClass !== message.inputClass
      ) {
        sendError(socket, 'criteria_mismatch');
        return;
      }
      if (room.status === 'started') {
        sendError(socket, 'room_started');
        return;
      }
      if (room.members.size >= room.maxPlayers) {
        sendError(socket, 'room_full');
        return;
      }
    }

    room.members.set(state.connectionId, { state, playerId: state.playerId, ready: false });
    state.roomId = room.id;
    playerRooms.set(state.playerId, room.id);
    broadcast(room, roomStateMessage(room));
    if (room.members.size === room.maxPlayers) {
      broadcast(room, {
        type: 'match_ready',
        roomId: room.id,
        mode: room.mode,
        rulesetVersion: room.rulesetVersion,
        inputClass: room.inputClass,
        participants: participantsOf(room),
      });
    }
    refreshStartConditions(room);
  };

  const handleSetReady = (state: ClientState, ready: boolean): void => {
    const socket = state.socket;
    if (state.roomId === null) {
      sendError(socket, 'not_in_room');
      return;
    }
    const room = rooms.get(state.roomId);
    if (room === undefined) {
      state.roomId = null;
      if (state.playerId !== null) playerRooms.delete(state.playerId);
      sendError(socket, 'not_in_room');
      return;
    }
    if (room.status === 'started') {
      sendError(socket, 'room_started');
      return;
    }
    const member = room.members.get(state.connectionId);
    if (member === undefined) {
      sendError(socket, 'not_in_room');
      return;
    }
    member.ready = ready;
    broadcast(room, roomStateMessage(room));
    refreshStartConditions(room);
  };

  const handleLeave = (state: ClientState): void => {
    if (state.roomId === null) {
      sendError(state.socket, 'not_in_room');
      return;
    }
    detachFromRoom(state, true);
  };

  const handleInput = (state: ClientState, message: InputClientMessage): void => {
    const socket = state.socket;
    if (state.roomId === null || state.playerId === null) {
      sendError(socket, 'match_not_active');
      return;
    }
    const active = activeRuntimes.get(state.roomId);
    if (active === undefined) {
      sendError(socket, 'match_not_active');
      return;
    }
    const seatNumber = active.runtime.match.seatForPlayer(state.playerId);
    const seat = seatNumber === null ? undefined : active.seats.get(seatNumber);
    if (seat === undefined || seat.state !== state) {
      sendError(socket, 'match_not_active');
      return;
    }
    const result = active.runtime.match.acceptInput(state.playerId, message.seq, message.input, nowMs());
    if (result.ok) return;
    if (result.reason === 'rate_limited') {
      sendError(socket, 'rate_limited');
    } else if (result.reason === 'stale_seq') {
      sendError(socket, 'stale_input_seq');
    } else if (result.reason === 'invalid_input') {
      sendError(socket, 'invalid_input');
    } else {
      sendError(socket, 'match_not_active');
    }
  };

  const handleMessage = async (state: ClientState, data: RawData, isBinary: boolean): Promise<void> => {
    const socket = state.socket;
    if (isBinary) {
      sendError(socket, 'binary_not_supported');
      closeSocket(socket, 1003, 'binary_not_supported');
      return;
    }
    const parsed = parseClientMessage(rawDataToString(data));
    if (!parsed.ok) {
      sendError(socket, parsed.code);
      if (parsed.code !== 'invalid_input') closeSocket(socket, 1008, parsed.code);
      return;
    }
    const message: ClientMessage = parsed.message;

    if (!state.authenticated) {
      if (message.type !== 'auth') {
        sendError(socket, 'authentication_required');
        closeSocket(socket, 1008, 'authentication_required');
        return;
      }
      if (state.authTimer !== null) {
        clearTimeout(state.authTimer);
        state.authTimer = null;
      }
      const redeemed = await matchTicketService.redeem(message.ticket);
      if (state.closed) return;
      if (!redeemed.ok) {
        sendAuthFailure(state);
        return;
      }
      const redeemedTicket = redeemed.ticket;
      if (redeemedTicket.kind === 'resume') {
        if (!isResumeMatchTicket(redeemedTicket)) {
          sendAuthFailure(state);
          return;
        }
        attachResumedSocket(state, redeemedTicket);
        return;
      }
      state.authenticated = true;
      state.playerId = redeemedTicket.playerId;
      state.ticketKind = 'lobby';
      state.ticketScope = {
        mode: redeemedTicket.mode,
        rulesetVersion: redeemedTicket.rulesetVersion,
        inputClass: redeemedTicket.inputClass,
      };
      sendJson(socket, {
        type: 'welcome',
        playerId: state.playerId,
        connectionId: state.connectionId,
        ...(snapshotDelta ? { snapshotDelta: true as const } : {}),
      });
      return;
    }

    if (message.type === 'auth') {
      sendError(socket, 'already_authenticated');
      closeSocket(socket, 1008, 'already_authenticated');
      return;
    }
    if (message.type === 'ping') {
      sendJson(socket, { type: 'pong' });
      return;
    }
    if (message.type === 'enable_snapshot_delta') {
      if (snapshotDelta && !state.snapshotDeltaEnabled) {
        state.snapshotDeltaEnabled = true;
        state.snapshotBaselineSeq = null;
        state.snapshotBaselineSnapshot = null;
      }
      return;
    }
    if (message.type === 'leave') {
      handleLeave(state);
      return;
    }
    if (message.type === 'set_ready') {
      handleSetReady(state, message.ready);
      return;
    }
    if (message.type === 'input') {
      handleInput(state, message);
      return;
    }
    handleJoin(state, message);
  };

  wss.on('connection', (socket: WebSocket) => {
    socket.on('error', () => {
      // Close handler performs room/connection cleanup.
    });
    if (closed || connections.size >= maxConnections) {
      sendError(socket, 'too_many_connections');
      closeSocket(socket, 1013, 'too_many_connections');
      return;
    }
    const state: ClientState = {
      socket,
      connectionId: connectionIdFactory(),
      isAlive: true,
      authenticated: false,
      playerId: null,
      ticketKind: null,
      ticketScope: null,
      roomId: null,
      authTimer: null,
      closed: false,
      snapshotDeltaEnabled: false,
      snapshotBaselineSeq: null,
      snapshotBaselineSnapshot: null,
    };
    connections.set(socket, state);

    socket.on('pong', () => {
      state.isAlive = true;
    });
    socket.on('message', (data: RawData, isBinary: boolean) => {
      void handleMessage(state, data, isBinary).catch(() => {
        if (!state.closed) {
          sendError(socket, 'internal_error');
          closeSocket(socket, 1011, 'internal_error');
        }
      });
    });
    socket.on('close', () => {
      cleanupClient(state);
    });

    const authTimer = setTimeout(() => {
      if (state.authenticated || state.closed) return;
      sendError(socket, 'auth_timeout');
      closeSocket(socket, 1008, 'auth_timeout');
    }, authTimeoutMs);
    authTimer.unref();
    state.authTimer = authTimer;
  });

  const heartbeat = setInterval(() => {
    for (const state of connections.values()) {
      if (state.closed) continue;
      if (!state.isAlive) {
        state.socket.terminate();
        continue;
      }
      state.isAlive = false;
      try {
        state.socket.ping();
      } catch {
        state.socket.terminate();
      }
    }
  }, heartbeatIntervalMs);
  heartbeat.unref();

  const matchLoopTimer = autoAdvanceMatches
    ? setInterval(() => {
        if (closed) return;
        const current = nowMs();
        for (const [roomId, entry] of [...activeRuntimes]) {
          if (closed) return;
          const elapsed = current - entry.lastAutoAdvanceMs;
          entry.lastAutoAdvanceMs = current;
          if (!(elapsed > 0)) continue;
          try {
            const pending = advanceRuntime(entry, elapsed, maxTicksPerAdvance);
            if (pending !== null) void pending;
          } catch {
            const room = rooms.get(roomId);
            if (room !== undefined) {
              activeRuntimes.delete(roomId);
              entry.runtime.match.abort('internal_error');
              void completeRoom(room, entry.runtime);
            }
          }
        }
      }, matchLoopIntervalMs)
    : null;
  if (matchLoopTimer !== null) matchLoopTimer.unref();

  const advanceMatches = async (deltaMs: number): Promise<void> => {
    if (typeof deltaMs !== 'number' || !Number.isFinite(deltaMs) || deltaMs < 0) {
      throw new RangeError('deltaMs must be a finite non-negative number');
    }
    const pending: Promise<void>[] = [];
    for (const [roomId, entry] of [...activeRuntimes]) {
      const room = rooms.get(roomId);
      if (room === undefined || room.finishing) continue;
      const completion = advanceRuntime(entry, deltaMs, MAX_TICKS_PER_MANUAL_ADVANCE);
      if (completion !== null) pending.push(completion);
    }
    await Promise.all(pending);
  };

  let closePromise: Promise<void> | null = null;
  return {
    path,
    advanceMatches,
    getActiveMatchForPlayer,
    close(): Promise<void> {
      if (closePromise !== null) return closePromise;
      closed = true;
      options.server.off('upgrade', handleUpgrade);
      if (matchLoopTimer !== null) clearInterval(matchLoopTimer);
      clearInterval(heartbeat);
      for (const room of rooms.values()) clearFillTimer(room);
      for (const active of activeRuntimes.values()) clearGraceTimers(active);
      for (const state of connections.values()) {
        state.closed = true;
        if (state.authTimer !== null) {
          clearTimeout(state.authTimer);
          state.authTimer = null;
        }
        state.socket.terminate();
      }
      activeRuntimes.clear();
      finishingRooms.clear();
      connections.clear();
      rooms.clear();
      playerRooms.clear();
      closePromise = new Promise<void>((resolve) => {
        wss.close(() => resolve());
      });
      return closePromise;
    },
  };
}
