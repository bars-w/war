/**
 * Strict JSON protocol for the realtime lobby. Gameplay simulation, snapshots
 * and results are intentionally absent: `match_start` only opens a room for a
 * future authoritative MatchKernel.
 */
import {
  isInputClass,
  isMatchMode,
  MATCH_RULESET_VERSION,
  type InputClass,
  type MatchMode,
  type MatchRulesetVersion,
} from './match-tickets';

export interface AuthClientMessage {
  readonly type: 'auth';
  readonly ticket: string;
}

export interface JoinClientMessage {
  readonly type: 'join';
  readonly mode: MatchMode;
  readonly rulesetVersion: MatchRulesetVersion;
  readonly inputClass: InputClass;
  /** Omit to create a fresh room; include to join that existing room. */
  readonly roomId?: string;
}

export interface LeaveClientMessage {
  readonly type: 'leave';
}

export interface SetReadyClientMessage {
  readonly type: 'set_ready';
  readonly ready: boolean;
}

export interface PingClientMessage {
  readonly type: 'ping';
}

export type ClientMessage =
  AuthClientMessage | JoinClientMessage | LeaveClientMessage | SetReadyClientMessage | PingClientMessage;

export type ProtocolErrorCode = 'invalid_json' | 'invalid_message' | 'unknown_message_type';

export type ParseClientMessageResult =
  | { readonly ok: true; readonly message: ClientMessage }
  | { readonly ok: false; readonly code: ProtocolErrorCode };

export interface RoomParticipant {
  readonly playerId: string;
  readonly ready: boolean;
  readonly leader: boolean;
}

export interface RoomStateMessage {
  readonly type: 'room_state';
  readonly roomId: string;
  readonly mode: MatchMode;
  readonly rulesetVersion: MatchRulesetVersion;
  readonly inputClass: InputClass;
  readonly maxPlayers: number;
  readonly status: 'waiting' | 'started';
  readonly participants: readonly RoomParticipant[];
}

export interface MatchReadyMessage {
  readonly type: 'match_ready';
  readonly roomId: string;
  readonly mode: MatchMode;
  readonly rulesetVersion: MatchRulesetVersion;
  readonly inputClass: InputClass;
  readonly participants: readonly RoomParticipant[];
}

export interface MatchStartMessage {
  readonly type: 'match_start';
  readonly roomId: string;
  readonly mode: MatchMode;
  readonly rulesetVersion: MatchRulesetVersion;
  readonly inputClass: InputClass;
  readonly participants: readonly RoomParticipant[];
}

export interface MatchAbortedMessage {
  readonly type: 'match_aborted';
  readonly roomId: string;
  readonly reason: 'participant_left';
}

export type RealtimeErrorCode =
  | 'invalid_json'
  | 'invalid_message'
  | 'unknown_message_type'
  | 'binary_not_supported'
  | 'authentication_required'
  | 'auth_timeout'
  | 'auth_failed'
  | 'already_authenticated'
  | 'too_many_connections'
  | 'internal_error'
  | 'already_in_room'
  | 'not_in_room'
  | 'room_not_found'
  | 'criteria_mismatch'
  | 'room_started'
  | 'room_full'
  | 'room_limit_reached'
  | 'ticket_scope_mismatch';

export interface ErrorMessage {
  readonly type: 'error';
  readonly code: RealtimeErrorCode;
}

export interface WelcomeMessage {
  readonly type: 'welcome';
  readonly playerId: string;
  readonly connectionId: string;
}

export type ServerMessage =
  | WelcomeMessage
  | RoomStateMessage
  | MatchReadyMessage
  | MatchStartMessage
  | MatchAbortedMessage
  | ErrorMessage
  | { readonly type: 'pong' }
  | { readonly type: 'room_left'; readonly roomId: string };

const ROOM_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasExactKeys(record: Readonly<Record<string, unknown>>, keys: readonly string[]): boolean {
  const actual = Object.keys(record);
  return actual.length === keys.length && keys.every((key) => Object.hasOwn(record, key));
}

function invalid(): ParseClientMessageResult {
  return { ok: false, code: 'invalid_message' };
}

/**
 * Parses one complete text frame. Every message has an exact key set: unknown
 * fields, wrong types and unknown types are protocol violations, not ignored.
 */
export function parseClientMessage(raw: string): ParseClientMessageResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, code: 'invalid_json' };
  }
  if (!isRecord(parsed) || typeof parsed.type !== 'string') return invalid();
  const type = parsed.type;

  if (type === 'auth') {
    if (!hasExactKeys(parsed, ['type', 'ticket'])) return invalid();
    const ticket = parsed.ticket;
    if (typeof ticket !== 'string' || ticket.length === 0 || ticket.length > 256) return invalid();
    return { ok: true, message: { type: 'auth', ticket } };
  }

  if (type === 'ping') {
    if (!hasExactKeys(parsed, ['type'])) return invalid();
    return { ok: true, message: { type: 'ping' } };
  }

  if (type === 'leave') {
    if (!hasExactKeys(parsed, ['type'])) return invalid();
    return { ok: true, message: { type: 'leave' } };
  }

  if (type === 'set_ready') {
    if (!hasExactKeys(parsed, ['type', 'ready'])) return invalid();
    const ready = parsed.ready;
    if (typeof ready !== 'boolean') return invalid();
    return { ok: true, message: { type: 'set_ready', ready } };
  }

  if (type === 'join') {
    const required = ['type', 'mode', 'rulesetVersion', 'inputClass'];
    const keys = Object.keys(parsed);
    const hasRoomId = Object.hasOwn(parsed, 'roomId');
    if (!required.every((key) => Object.hasOwn(parsed, key))) return invalid();
    if (keys.some((key) => key !== 'roomId' && !required.includes(key))) return invalid();
    if (keys.length !== required.length + (hasRoomId ? 1 : 0)) return invalid();
    const mode = parsed.mode;
    const rulesetVersion = parsed.rulesetVersion;
    const inputClass = parsed.inputClass;
    if (!isMatchMode(mode) || rulesetVersion !== MATCH_RULESET_VERSION || !isInputClass(inputClass)) {
      return invalid();
    }
    if (hasRoomId) {
      const roomId = parsed.roomId;
      if (typeof roomId !== 'string' || !ROOM_ID_PATTERN.test(roomId)) return invalid();
      return {
        ok: true,
        message: { type: 'join', mode, rulesetVersion: MATCH_RULESET_VERSION, inputClass, roomId },
      };
    }
    return {
      ok: true,
      message: { type: 'join', mode, rulesetVersion: MATCH_RULESET_VERSION, inputClass },
    };
  }

  return { ok: false, code: 'unknown_message_type' };
}
