/**
 * Strict versioned JSON protocol for the authoritative realtime slice:
 * first-frame auth (lobby or resume ticket), lobby rooms, bounded match input,
 * 15 Hz plain snapshots, disconnect grace notifications, authoritative match
 * resume and server-only match_end. Unknown types, extra fields and malformed
 * values are rejected; input-specific rejections are typed and do not kill the
 * socket.
 */
import type {
  KernelSnapshot,
  MatchKernelConfig,
  SeatInput,
} from '../../../src/features/battle/kernel/match-kernel';
import type { SnapshotDelta } from '../../../src/features/online/snapshot-delta';
import {
  isInputClass,
  isMatchMode,
  MATCH_RULESET_VERSION,
  type InputClass,
  type MatchMode,
  type MatchRulesetVersion,
} from './match-tickets';
import { validateSeatInput } from './seat-input';
import type { MatchRatingDelta, MatchRatingStatus } from './server-match-runtime';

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

/** Opt-in to compact snapshot_delta frames after the server advertises support. */
export interface EnableSnapshotDeltaClientMessage {
  readonly type: 'enable_snapshot_delta';
}

/** Client input is bound to the authenticated player's seat server-side; no seat/playerId is accepted. */
export interface InputClientMessage {
  readonly type: 'input';
  readonly seq: number;
  readonly input: SeatInput;
}

export type ClientMessage =
  | AuthClientMessage
  | JoinClientMessage
  | LeaveClientMessage
  | SetReadyClientMessage
  | PingClientMessage
  | EnableSnapshotDeltaClientMessage
  | InputClientMessage;

export type ProtocolErrorCode = 'invalid_json' | 'invalid_message' | 'unknown_message_type' | 'invalid_input';

export type ParseClientMessageResult =
  | { readonly ok: true; readonly message: ClientMessage }
  | { readonly ok: false; readonly code: ProtocolErrorCode };

export interface RoomParticipant {
  readonly playerId: string;
  readonly ready: boolean;
  readonly leader: boolean;
}

export interface MatchSeat {
  readonly playerId: string;
  readonly seat: number;
}

/** Last accepted input sequence per human seat (decimal seat index -> seq). */
export type AckedInputSeq = Readonly<Record<string, number>>;

/** Wire protocol version for match_start/snapshot/match_end; rulesetVersion is versioned separately. */
export const MATCH_PROTOCOL_VERSION = 1 as const;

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
  readonly protocolVersion: typeof MATCH_PROTOCOL_VERSION;
  readonly roomId: string;
  readonly matchId: string;
  readonly mode: MatchMode;
  readonly rulesetVersion: MatchRulesetVersion;
  readonly inputClass: InputClass;
  readonly tickRate: 180;
  /** Human participant -> kernel roster seat. Seeds and bot seats are not exposed. */
  readonly seats: readonly MatchSeat[];
  readonly participants: readonly RoomParticipant[];
  /** Deterministic config actually used to construct the authoritative kernel. */
  readonly simulation?: MatchKernelConfig;
}

export interface SnapshotMessage {
  readonly type: 'snapshot';
  readonly protocolVersion: typeof MATCH_PROTOCOL_VERSION;
  readonly roomId: string;
  readonly matchId: string;
  /** Monotonic per match, starts at 1. */
  readonly seq: number;
  readonly tick: number;
  /** Logical server match time derived from tick (monotonic). */
  readonly serverTimeMs: number;
  readonly snapshot: KernelSnapshot;
  /** Last accepted input seq per human seat; absent seats have no accepted positive seq. */
  readonly ackedInputSeq?: AckedInputSeq;
}

export interface SnapshotDeltaMessage {
  readonly type: 'snapshot_delta';
  readonly protocolVersion: typeof MATCH_PROTOCOL_VERSION;
  readonly roomId: string;
  readonly matchId: string;
  readonly baseSeq: number;
  readonly seq: number;
  readonly tick: number;
  readonly serverTimeMs: number;
  readonly patch: SnapshotDelta;
  /** Present on every delta from this server so input progress is never skipped. */
  readonly ackedInputSeq?: AckedInputSeq;
}

export interface MatchEndRating {
  readonly status: MatchRatingStatus;
  /** Present only when new ratings/deltas are available (applied/duplicate). */
  readonly deltas?: readonly MatchRatingDelta[];
}

export interface MatchEndMessage {
  readonly type: 'match_end';
  readonly protocolVersion: typeof MATCH_PROTOCOL_VERSION;
  readonly roomId: string;
  readonly matchId: string;
  readonly mode: MatchMode;
  readonly rulesetVersion: MatchRulesetVersion;
  readonly reason: 'completed' | 'forfeit' | 'aborted';
  /** Duel: A/B/draw/annulled; siege: A = human team win, B = bots win, draw, annulled. */
  readonly outcome: 'A' | 'B' | 'draw' | 'annulled';
  readonly winnerPlayerIds: readonly string[];
  readonly score: readonly number[];
  readonly tick: number;
  readonly finalSnapshot: KernelSnapshot;
  readonly rating: MatchEndRating;
}

/** Sent to other connected participants when a seat enters disconnect grace. */
export interface ParticipantDisconnectedMessage {
  readonly type: 'participant_disconnected';
  readonly playerId: string;
  readonly seat: number;
  readonly graceMs: number;
  /** Absolute wall-clock deadline in epoch milliseconds (Date.now() + graceMs). */
  readonly reconnectDeadlineMs: number;
}

/** Sent to other connected participants when a grace seat resumes. */
export interface ParticipantReconnectedMessage {
  readonly type: 'participant_reconnected';
  readonly playerId: string;
  readonly seat: number;
}

/**
 * First (and only) match re-attachment message sent to a socket authenticated
 * with a resume ticket. Contains the current plain kernel snapshot and resets
 * the input sequence expectation for the resumed seat to `nextSeq` (1).
 */
export interface MatchResumedMessage {
  readonly type: 'match_resumed';
  readonly protocolVersion: typeof MATCH_PROTOCOL_VERSION;
  readonly matchId: string;
  readonly roomId: string;
  readonly mode: MatchMode;
  readonly seat: number;
  readonly rulesetVersion: MatchRulesetVersion;
  readonly inputClass: InputClass;
  readonly tickRate: 180;
  readonly seats: readonly MatchSeat[];
  readonly reconnected: true;
  /** Next expected input sequence for this seat after resume (always 1). */
  readonly nextSeq: number;
  readonly snapshot: KernelSnapshot;
  readonly snapshotDelta?: true;
  readonly ackedInputSeq?: AckedInputSeq;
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
  | 'invalid_input'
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
  | 'ticket_scope_mismatch'
  | 'rate_limited'
  | 'stale_input_seq'
  | 'match_not_active';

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
  | SnapshotMessage
  | SnapshotDeltaMessage
  | MatchEndMessage
  | MatchAbortedMessage
  | ParticipantDisconnectedMessage
  | ParticipantReconnectedMessage
  | MatchResumedMessage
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

  if (type === 'enable_snapshot_delta') {
    if (!hasExactKeys(parsed, ['type'])) return invalid();
    return { ok: true, message: { type: 'enable_snapshot_delta' } };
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

  if (type === 'input') {
    if (!hasExactKeys(parsed, ['type', 'seq', 'input'])) {
      return { ok: false, code: 'invalid_input' };
    }
    const seq = parsed.seq;
    if (typeof seq !== 'number' || !Number.isSafeInteger(seq) || seq < 0) {
      return { ok: false, code: 'invalid_input' };
    }
    const input = validateSeatInput(parsed.input);
    if (!input.ok) return { ok: false, code: 'invalid_input' };
    return { ok: true, message: { type: 'input', seq, input: input.input } };
  }

  return { ok: false, code: 'unknown_message_type' };
}
