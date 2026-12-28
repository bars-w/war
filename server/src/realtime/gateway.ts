/**
 * WebSocket lobby gateway on `/ws` (attachable to the existing Node HTTP
 * server). Transport security: the first frame must be `{type:"auth",ticket}`
 * within the auth timeout; tickets never travel in URLs or logs. After auth,
 * the gateway manages deterministic waiting rooms only. `match_start` reserves
 * the room for a future authoritative MatchKernel and never fabricates game
 * snapshots, damage or results.
 */
import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';

import { WebSocket, WebSocketServer, type RawData } from 'ws';

import type { AuthService } from '../auth/auth-service';
import {
  MAX_PLAYERS_BY_MODE,
  type InputClass,
  type MatchMode,
  type MatchRulesetVersion,
  type MatchTicketService,
} from './match-tickets';
import {
  parseClientMessage,
  type ClientMessage,
  type ErrorMessage,
  type JoinClientMessage,
  type RealtimeErrorCode,
  type RoomParticipant,
  type ServerMessage,
} from './protocol';

export const DEFAULT_WS_PATH = '/ws';
export const DEFAULT_AUTH_TIMEOUT_MS = 2000;
export const DEFAULT_HEARTBEAT_INTERVAL_MS = 30_000;
export const DEFAULT_MAX_FRAME_BYTES = 8 * 1024;
export const DEFAULT_MAX_ROOMS = 100;
export const DEFAULT_MAX_CONNECTIONS = 500;

export interface RealtimeGatewayOptions {
  /** Existing Node HTTP server; the gateway only adds the upgrade handler for `path`. */
  readonly server: Server;
  /** Present for the shared auth stack and future match-kernel authorization hooks. */
  readonly authService: AuthService;
  readonly matchTicketService: MatchTicketService;
  readonly path?: string;
  readonly authTimeoutMs?: number;
  readonly heartbeatIntervalMs?: number;
  readonly maxFrameBytes?: number;
  readonly maxRooms?: number;
  readonly maxConnections?: number;
  readonly connectionIdFactory?: () => string;
  readonly roomIdFactory?: () => string;
}

export interface RealtimeGateway {
  readonly path: string;
  /** Idempotent: terminates all sockets, clears rooms/timers and detaches from HTTP upgrades. */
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
  ticketScope: TicketScope | null;
  roomId: string | null;
  authTimer: NodeJS.Timeout | null;
  closed: boolean;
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
  readonly members: Map<string, RoomMember>;
}

function positiveIntegerOption(value: number | undefined, fallback: number, name: string): number {
  const resolved = value ?? fallback;
  if (!Number.isSafeInteger(resolved) || resolved <= 0) {
    throw new RangeError(`${name} must be a positive safe integer`);
  }
  return resolved;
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
 * Creates and attaches the realtime lobby gateway to an existing HTTP server.
 * Call after creating/binding the HTTP server (for tests, listen on
 * `127.0.0.1:0` first) and before connecting WebSocket clients.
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
  const connectionIdFactory = options.connectionIdFactory ?? (() => randomUUID());
  const roomIdFactory = options.roomIdFactory ?? (() => `room-${randomUUID()}`);
  const matchTicketService = options.matchTicketService;

  const wss = new WebSocketServer({
    server: options.server,
    path,
    maxPayload: maxFrameBytes,
    perMessageDeflate: false,
  });
  wss.on('error', () => {
    // Socket-level failures are handled per connection; never crash the process.
  });

  const connections = new Map<WebSocket, ClientState>();
  const rooms = new Map<string, Room>();
  const playerRooms = new Map<string, string>();
  let closed = false;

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

  const maybeStartRoom = (room: Room): void => {
    if (room.status !== 'waiting' || room.members.size !== room.maxPlayers) return;
    for (const member of room.members.values()) {
      if (!member.ready) return;
    }
    room.status = 'started';
    broadcast(room, {
      type: 'match_start',
      roomId: room.id,
      mode: room.mode,
      rulesetVersion: room.rulesetVersion,
      inputClass: room.inputClass,
      participants: participantsOf(room),
    });
  };

  const detachFromRoom = (state: ClientState, acknowledge: boolean): void => {
    const roomId = state.roomId;
    if (roomId === null) return;
    state.roomId = null;
    if (state.playerId !== null) playerRooms.delete(state.playerId);
    const room = rooms.get(roomId);
    if (room === undefined) return;
    const removed = room.members.delete(state.connectionId);
    if (acknowledge) sendJson(state.socket, { type: 'room_left', roomId });
    if (!removed) return;

    if (room.status === 'started') {
      rooms.delete(roomId);
      const remaining = [...room.members.values()];
      room.members.clear();
      for (const member of remaining) {
        member.state.roomId = null;
        playerRooms.delete(member.playerId);
        if (!member.state.closed) {
          sendJson(member.state.socket, {
            type: 'match_aborted',
            roomId,
            reason: 'participant_left',
          });
        }
      }
      return;
    }

    if (room.members.size === 0) {
      rooms.delete(roomId);
      return;
    }
    broadcast(room, roomStateMessage(room));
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

  const handleJoin = (state: ClientState, message: JoinClientMessage): void => {
    const socket = state.socket;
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
      maybeStartRoom(room);
    }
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
    maybeStartRoom(room);
  };

  const handleLeave = (state: ClientState): void => {
    if (state.roomId === null) {
      sendError(state.socket, 'not_in_room');
      return;
    }
    detachFromRoom(state, true);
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
      closeSocket(socket, 1008, parsed.code);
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
        sendError(socket, 'auth_failed');
        closeSocket(socket, 1008, 'auth_failed');
        return;
      }
      state.authenticated = true;
      state.playerId = redeemed.ticket.playerId;
      state.ticketScope = {
        mode: redeemed.ticket.mode,
        rulesetVersion: redeemed.ticket.rulesetVersion,
        inputClass: redeemed.ticket.inputClass,
      };
      sendJson(socket, {
        type: 'welcome',
        playerId: state.playerId,
        connectionId: state.connectionId,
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
    if (message.type === 'leave') {
      handleLeave(state);
      return;
    }
    if (message.type === 'set_ready') {
      handleSetReady(state, message.ready);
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
      ticketScope: null,
      roomId: null,
      authTimer: null,
      closed: false,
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

  let closePromise: Promise<void> | null = null;
  return {
    path,
    close(): Promise<void> {
      if (closePromise !== null) return closePromise;
      closed = true;
      clearInterval(heartbeat);
      for (const state of connections.values()) {
        state.closed = true;
        if (state.authTimer !== null) {
          clearTimeout(state.authTimer);
          state.authTimer = null;
        }
        state.socket.terminate();
      }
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
