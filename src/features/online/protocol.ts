/**
 * Transport-independent JSON protocol for the authoritative WAR realtime
 * server (`/ws` + `POST /matches/tickets`). This module is browser- and
 * Node-safe: it uses no DOM, Node APIs, server imports, network or global state.
 *
 * Incoming envelopes are parsed defensively: malformed frames never throw,
 * unknown top-level message types are reported as typed decode errors, and
 * extra fields are ignored/stripped. Outgoing frames are rebuilt from the
 * exact server-side key set so callers cannot smuggle `seat` or `playerId`.
 */
import type { KernelSnapshot, MatchKernelConfig, SeatInput } from '../battle/kernel/match-kernel';
import { validateSnapshotDelta, type SnapshotDelta } from './snapshot-delta';

export const MATCH_RULESET_VERSION = '1' as const;
export const MATCH_PROTOCOL_VERSION = 1 as const;
export const MATCH_TICK_RATE = 180 as const;

export type MatchRulesetVersion = typeof MATCH_RULESET_VERSION;
export type MatchMode = 'duel' | 'siege';
export type InputClass = 'keyboard_mouse' | 'touch';
export type MatchOutcome = 'A' | 'B' | 'draw' | 'annulled';
export type MatchEndReason = 'completed' | 'forfeit' | 'aborted';
export type MatchRatingStatus = 'applied' | 'duplicate' | 'failed' | 'not_applicable';

export const MAX_PLAYERS_BY_MODE: Readonly<Record<MatchMode, number>> = Object.freeze({
  duel: 2,
  siege: 4,
});

export const ROOM_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/;

export function isMatchMode(value: unknown): value is MatchMode {
  return value === 'duel' || value === 'siege';
}

export function isInputClass(value: unknown): value is InputClass {
  return value === 'keyboard_mouse' || value === 'touch';
}

export function isMatchRatingStatus(value: unknown): value is MatchRatingStatus {
  return value === 'applied' || value === 'duplicate' || value === 'failed' || value === 'not_applicable';
}

export function isRoomId(value: unknown): value is string {
  return typeof value === 'string' && ROOM_ID_PATTERN.test(value);
}

/** Last accepted input sequence per human seat (decimal seat index -> seq). */
export type AckedInputSeq = Readonly<Record<string, number>>;

export interface AuthClientMessage {
  readonly type: 'auth';
  readonly ticket: string;
}

export interface JoinClientMessage {
  readonly type: 'join';
  readonly mode: MatchMode;
  readonly rulesetVersion: MatchRulesetVersion;
  readonly inputClass: InputClass;
  /** Omit to create a fresh room; include to join an existing room. */
  readonly roomId?: string;
}

export interface SetReadyClientMessage {
  readonly type: 'set_ready';
  readonly ready: boolean;
}

export interface LeaveClientMessage {
  readonly type: 'leave';
}

export interface PingClientMessage {
  readonly type: 'ping';
}

/** Opt-in negotiation sent only after a server advertises `snapshotDelta` in welcome/match_resumed. */
export interface EnableSnapshotDeltaClientMessage {
  readonly type: 'enable_snapshot_delta';
}

/** Input is bound to the authenticated player's server-assigned seat. */
export interface InputClientMessage {
  readonly type: 'input';
  readonly seq: number;
  readonly input: SeatInput;
}

export type ClientMessage =
  | AuthClientMessage
  | JoinClientMessage
  | SetReadyClientMessage
  | LeaveClientMessage
  | PingClientMessage
  | EnableSnapshotDeltaClientMessage
  | InputClientMessage;

export type ProtocolDecodeErrorCode =
  'invalid_json' | 'invalid_message' | 'unknown_message_type' | 'invalid_snapshot_delta';

export interface ProtocolDecodeError {
  readonly code: ProtocolDecodeErrorCode;
}

export type DecodeServerMessageResult =
  | { readonly ok: true; readonly message: ServerMessage }
  | { readonly ok: false; readonly error: ProtocolDecodeError };

export interface WelcomeMessage {
  readonly type: 'welcome';
  readonly playerId: string;
  readonly connectionId: string;
  /** Server supports opt-in compact `snapshot_delta` frames for this connection. */
  readonly snapshotDelta?: true;
}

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

export interface MatchSeat {
  readonly playerId: string;
  readonly seat: number;
}

export interface MatchStartMessage {
  readonly type: 'match_start';
  readonly protocolVersion: typeof MATCH_PROTOCOL_VERSION;
  readonly roomId: string;
  readonly matchId: string;
  readonly mode: MatchMode;
  readonly rulesetVersion: MatchRulesetVersion;
  readonly inputClass: InputClass;
  readonly tickRate: typeof MATCH_TICK_RATE;
  readonly seats: readonly MatchSeat[];
  readonly participants: readonly RoomParticipant[];
  /**
   * Deterministic kernel config actually used by the server match. Optional
   * for compatibility with older servers; absent means prediction stays off.
   */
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
  /** Logical server match time derived from tick. */
  readonly serverTimeMs: number;
  readonly snapshot: KernelSnapshot;
  /** Optional additive acknowledgement map; absent seats have no accepted positive seq yet. */
  readonly ackedInputSeq?: AckedInputSeq;
}

/**
 * Compact patch relative to the previously delivered snapshot with `baseSeq`.
 * `baseSeq === seq - 1` normally; any mismatch/missing baseline makes the
 * client ignore this frame and wait for a full `snapshot` keyframe.
 */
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
  /** Same acknowledgement metadata as a full snapshot; present on every delta from new servers. */
  readonly ackedInputSeq?: AckedInputSeq;
}

/** Sent to other connected participants when a seat enters server-side disconnect grace. */
export interface ParticipantDisconnectedMessage {
  readonly type: 'participant_disconnected';
  readonly playerId: string;
  readonly seat: number;
  readonly graceMs: number;
  /** Absolute wall-clock deadline in epoch milliseconds (`Date.now() + graceMs` on the server). */
  readonly reconnectDeadlineMs: number;
}

/** Sent to other connected participants when a disconnected seat resumes before grace expiry. */
export interface ParticipantReconnectedMessage {
  readonly type: 'participant_reconnected';
  readonly playerId: string;
  readonly seat: number;
}

/**
 * First and only match re-attachment message sent to a socket authenticated with
 * a resume ticket (no `welcome` is sent on that socket). `nextSeq` is the next
 * input sequence this client must use for its seat (always 1 on the current server).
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
  readonly tickRate: typeof MATCH_TICK_RATE;
  readonly seats: readonly MatchSeat[];
  readonly reconnected: true;
  readonly nextSeq: number;
  readonly snapshot: KernelSnapshot;
  /** Server supports opt-in compact `snapshot_delta` after this full resume keyframe. */
  readonly snapshotDelta?: true;
  /** Current per-seat accepted input sequences after resume (resumed seat is reset). */
  readonly ackedInputSeq?: AckedInputSeq;
}

export interface MatchRatingDelta {
  readonly playerId: string;
  readonly ratingBefore: number;
  readonly ratingAfter: number;
  readonly delta: number;
  readonly matchesPlayedBefore: number;
  readonly matchesPlayedAfter: number;
  readonly tierId: string;
  readonly tierName: string;
}

export interface MatchEndRating {
  readonly status: MatchRatingStatus;
  /** Present only for `applied` / `duplicate` when new rating deltas exist. */
  readonly deltas?: readonly MatchRatingDelta[];
}

export interface MatchEndMessage {
  readonly type: 'match_end';
  readonly protocolVersion: typeof MATCH_PROTOCOL_VERSION;
  readonly roomId: string;
  readonly matchId: string;
  readonly mode: MatchMode;
  readonly rulesetVersion: MatchRulesetVersion;
  readonly reason: MatchEndReason;
  readonly outcome: MatchOutcome;
  readonly winnerPlayerIds: readonly string[];
  readonly score: readonly number[];
  readonly tick: number;
  readonly finalSnapshot: KernelSnapshot;
  readonly rating: MatchEndRating;
}

export interface MatchAbortedMessage {
  readonly type: 'match_aborted';
  readonly roomId: string;
  readonly reason: 'participant_left';
}

export const REALTIME_ERROR_CODES = [
  'invalid_json',
  'invalid_message',
  'unknown_message_type',
  'invalid_input',
  'binary_not_supported',
  'authentication_required',
  'auth_timeout',
  'auth_failed',
  'already_authenticated',
  'too_many_connections',
  'internal_error',
  'already_in_room',
  'not_in_room',
  'room_not_found',
  'criteria_mismatch',
  'room_started',
  'room_full',
  'room_limit_reached',
  'ticket_scope_mismatch',
  'rate_limited',
  'stale_input_seq',
  'match_not_active',
] as const;

export type RealtimeErrorCode = (typeof REALTIME_ERROR_CODES)[number];

const REALTIME_ERROR_CODE_SET: ReadonlySet<string> = new Set(REALTIME_ERROR_CODES);

export function isRealtimeErrorCode(value: unknown): value is RealtimeErrorCode {
  return typeof value === 'string' && REALTIME_ERROR_CODE_SET.has(value);
}

export interface ErrorMessage {
  readonly type: 'error';
  readonly code: RealtimeErrorCode;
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

export class ProtocolEncodeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ProtocolEncodeError';
  }
}

export const SEAT_INPUT_BOOLEAN_KEYS = [
  'fire',
  'shield',
  'jump',
  'jet',
  'up',
  'crouch',
  'down',
  'reload',
  'interact',
  'overload',
  'recover',
  'preset',
  'deploy',
  'wrist',
] as const;

const MAX_AIM_COORDINATE = 100_000;
const MAX_SWAP_SLOT = 6;
const MAX_ORDER = 6;
const MAX_SPAWN_CHOICE = 63;

export type SeatInputNormalization =
  { readonly ok: true; readonly input: SeatInput } | { readonly ok: false };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isNonNegativeSafeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function isPositiveSafeInteger(value: unknown): value is number {
  return isNonNegativeSafeInteger(value) && value >= 1;
}

function isIntegerInRange(value: unknown, minimum: number, maximum: number): value is number {
  return isNonNegativeSafeInteger(value) && value >= minimum && value <= maximum;
}

function isNonEmptyString(value: unknown, maxLength: number): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= maxLength;
}

function isNullableRecord(value: unknown): value is Record<string, unknown> | null {
  return value === null || isRecord(value);
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (!isRecord(value)) return false;
  const prototype = Object.getPrototypeOf(value) as unknown;
  return prototype === Object.prototype || prototype === null;
}

const INVALID_SIMULATION_VALUE: unique symbol = Symbol('invalid-simulation-value');
const SIMULATION_ALLOWED_KEYS: ReadonlySet<string> = new Set([
  'seed',
  'matchId',
  'hero',
  'mode',
  'levelId',
  'kit',
  'bonus',
  'course',
  'modifiers',
  'humans',
]);
const SIMULATION_FORBIDDEN_KEYS: ReadonlySet<string> = new Set(['__proto__', 'constructor', 'prototype']);
const MAX_SIMULATION_DEPTH = 12;
const MAX_SIMULATION_NODES = 2_048;
const MAX_SIMULATION_COLLECTION = 256;
const MAX_SIMULATION_HUMANS = 16;
const ACK_SEAT_KEY_PATTERN = /^(0|[1-9][0-9]*)$/;

interface SimulationCloneState {
  nodes: number;
}

function cloneSimulationValue(value: unknown, depth: number, state: SimulationCloneState): unknown {
  if (depth > MAX_SIMULATION_DEPTH) return INVALID_SIMULATION_VALUE;
  state.nodes += 1;
  if (state.nodes > MAX_SIMULATION_NODES) return INVALID_SIMULATION_VALUE;
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return value;
  if (typeof value === 'number') return Number.isFinite(value) ? value : INVALID_SIMULATION_VALUE;
  if (Array.isArray(value)) {
    if (value.length > MAX_SIMULATION_COLLECTION) return INVALID_SIMULATION_VALUE;
    const result: unknown[] = [];
    for (const entry of value) {
      const cloned = cloneSimulationValue(entry, depth + 1, state);
      if (cloned === INVALID_SIMULATION_VALUE) return INVALID_SIMULATION_VALUE;
      result.push(cloned);
    }
    return result;
  }
  if (!isPlainRecord(value)) return INVALID_SIMULATION_VALUE;
  const keys = Object.keys(value);
  if (keys.length > MAX_SIMULATION_COLLECTION) return INVALID_SIMULATION_VALUE;
  const result: Record<string, unknown> = {};
  for (const key of keys) {
    if (SIMULATION_FORBIDDEN_KEYS.has(key)) return INVALID_SIMULATION_VALUE;
    const cloned = cloneSimulationValue(value[key], depth + 1, state);
    if (cloned === INVALID_SIMULATION_VALUE) return INVALID_SIMULATION_VALUE;
    result[key] = cloned;
  }
  return result;
}

/**
 * Validates and detaches the optional deterministic `MatchKernelConfig`.
 * Mirrors the kernel's seed normalization (`>>> 0`) without creating a kernel.
 */
function readMatchSimulation(raw: unknown): MatchKernelConfig | null {
  if (!isPlainRecord(raw)) return null;
  const keys = Object.keys(raw);
  for (const key of keys) {
    if (!SIMULATION_ALLOWED_KEYS.has(key)) return null;
  }
  if (!Object.hasOwn(raw, 'seed') || !isFiniteNumber(raw.seed)) return null;
  const result: Record<string, unknown> = { seed: raw.seed >>> 0 };
  if (Object.hasOwn(raw, 'matchId')) {
    if (!isNonNegativeSafeInteger(raw.matchId)) return null;
    result.matchId = raw.matchId;
  }
  if (Object.hasOwn(raw, 'hero')) {
    if (!isIntegerInRange(raw.hero, 0, 3)) return null;
    result.hero = raw.hero;
  }
  if (Object.hasOwn(raw, 'mode')) {
    if (!isNonEmptyString(raw.mode, 64)) return null;
    result.mode = raw.mode;
  }
  if (Object.hasOwn(raw, 'levelId')) {
    if (!isNonEmptyString(raw.levelId, 128)) return null;
    result.levelId = raw.levelId;
  }
  const cloneState: SimulationCloneState = { nodes: 0 };
  for (const key of ['kit', 'bonus', 'modifiers'] as const) {
    if (!Object.hasOwn(raw, key)) continue;
    const cloned = cloneSimulationValue(raw[key], 1, cloneState);
    if (cloned === INVALID_SIMULATION_VALUE || !isPlainRecord(cloned)) return null;
    result[key] = cloned;
  }
  if (Object.hasOwn(raw, 'course')) {
    if (raw.course === null) {
      result.course = null;
    } else {
      const cloned = cloneSimulationValue(raw.course, 1, cloneState);
      if (cloned === INVALID_SIMULATION_VALUE || !isPlainRecord(cloned)) return null;
      result.course = cloned;
    }
  }
  if (Object.hasOwn(raw, 'humans')) {
    if (!Array.isArray(raw.humans) || raw.humans.length > MAX_SIMULATION_HUMANS) return null;
    const humans: Array<{ index: number; callsign?: string }> = [];
    const seen = new Set<number>();
    for (const entry of raw.humans) {
      if (!isPlainRecord(entry)) return null;
      for (const key of Object.keys(entry)) {
        if (key !== 'index' && key !== 'callsign') return null;
      }
      if (!Object.hasOwn(entry, 'index') || !isNonNegativeSafeInteger(entry.index)) return null;
      if (seen.has(entry.index)) return null;
      seen.add(entry.index);
      if (Object.hasOwn(entry, 'callsign')) {
        if (typeof entry.callsign !== 'string' || entry.callsign.length > 128) return null;
        humans.push({ index: entry.index, callsign: entry.callsign });
      } else {
        humans.push({ index: entry.index });
      }
    }
    result.humans = humans;
  }
  return result as unknown as MatchKernelConfig;
}

function readAckedInputSeq(raw: unknown): AckedInputSeq | null {
  if (!isPlainRecord(raw)) return null;
  const keys = Object.keys(raw);
  if (keys.length > MAX_PLAYERS_BY_MODE.siege) return null;
  const result: Record<string, number> = {};
  for (const key of keys) {
    if (!ACK_SEAT_KEY_PATTERN.test(key)) return null;
    const seat = Number(key);
    if (!Number.isSafeInteger(seat) || seat < 0 || seat >= MAX_PLAYERS_BY_MODE.siege) return null;
    const seq = raw[key];
    if (!isNonNegativeSafeInteger(seq)) return null;
    result[key] = seq;
  }
  return result;
}

/**
 * Runtime mirror of the server's strict SeatInput validator. Supported fields
 * are checked against the same ranges; unknown fields (including `seat` and
 * `playerId`) are dropped and never reach the wire.
 */
export function normalizeSeatInput(value: unknown): SeatInputNormalization {
  if (!isRecord(value)) return { ok: false };
  const result: { -readonly [K in keyof SeatInput]: SeatInput[K] } = {};

  for (const key of SEAT_INPUT_BOOLEAN_KEYS) {
    if (!Object.hasOwn(value, key)) continue;
    const raw = value[key];
    if (raw === undefined) continue;
    if (typeof raw !== 'boolean') return { ok: false };
    result[key] = raw;
  }

  if (Object.hasOwn(value, 'move')) {
    const raw = value.move;
    if (raw !== undefined) {
      if (!isFiniteNumber(raw) || raw < -1 || raw > 1) return { ok: false };
      result.move = raw;
    }
  }

  for (const key of ['aimX', 'aimY'] as const) {
    if (!Object.hasOwn(value, key)) continue;
    const raw = value[key];
    if (raw === undefined) continue;
    if (!isFiniteNumber(raw) || Math.abs(raw) > MAX_AIM_COORDINATE) return { ok: false };
    result[key] = raw;
  }

  if (Object.hasOwn(value, 'swap')) {
    const raw = value.swap;
    if (raw !== undefined) {
      if (raw === false) {
        result.swap = false;
      } else if (isIntegerInRange(raw, -1, MAX_SWAP_SLOT)) {
        result.swap = raw;
      } else {
        return { ok: false };
      }
    }
  }

  if (Object.hasOwn(value, 'order')) {
    const raw = value.order;
    if (raw !== undefined) {
      if (typeof raw === 'boolean') {
        result.order = raw;
      } else if (isIntegerInRange(raw, 0, MAX_ORDER)) {
        result.order = raw;
      } else {
        return { ok: false };
      }
    }
  }

  if (Object.hasOwn(value, 'spawnChoice')) {
    const raw = value.spawnChoice;
    if (raw !== undefined) {
      if (!isIntegerInRange(raw, 0, MAX_SPAWN_CHOICE)) return { ok: false };
      result.spawnChoice = raw;
    }
  }

  return { ok: true, input: result };
}

function invalidEncode(reason: string): never {
  throw new ProtocolEncodeError(`Invalid client message: ${reason}`);
}

/**
 * Serializes one typed client frame. Only exact protocol fields are emitted,
 * so extra runtime properties on caller objects are ignored.
 */
export function encodeClientMessage(message: ClientMessage): string {
  if (!isRecord(message)) invalidEncode('message must be an object');
  switch (message.type) {
    case 'auth': {
      if (!isNonEmptyString(message.ticket, 256)) invalidEncode('auth ticket must be a short string');
      return JSON.stringify({ type: 'auth', ticket: message.ticket });
    }
    case 'join': {
      if (!isMatchMode(message.mode)) invalidEncode('join mode is invalid');
      if (message.rulesetVersion !== MATCH_RULESET_VERSION) invalidEncode('rulesetVersion is invalid');
      if (!isInputClass(message.inputClass)) invalidEncode('inputClass is invalid');
      const hasRoomId = Object.hasOwn(message, 'roomId') && message.roomId !== undefined;
      if (hasRoomId && !isRoomId(message.roomId)) invalidEncode('roomId is invalid');
      return JSON.stringify({
        type: 'join',
        mode: message.mode,
        rulesetVersion: MATCH_RULESET_VERSION,
        inputClass: message.inputClass,
        ...(hasRoomId ? { roomId: message.roomId } : {}),
      });
    }
    case 'set_ready': {
      if (typeof message.ready !== 'boolean') invalidEncode('ready must be a boolean');
      return JSON.stringify({ type: 'set_ready', ready: message.ready });
    }
    case 'leave':
      return JSON.stringify({ type: 'leave' });
    case 'ping':
      return JSON.stringify({ type: 'ping' });
    case 'enable_snapshot_delta':
      return JSON.stringify({ type: 'enable_snapshot_delta' });
    case 'input': {
      if (!isNonNegativeSafeInteger(message.seq)) {
        invalidEncode('seq must be a non-negative safe integer');
      }
      const normalized = normalizeSeatInput(message.input);
      if (!normalized.ok) invalidEncode('SeatInput is invalid');
      return JSON.stringify({ type: 'input', seq: message.seq, input: normalized.input });
    }
    default:
      return invalidEncode('unknown message type');
  }
}

function decodeFailure(code: ProtocolDecodeErrorCode): DecodeServerMessageResult {
  return { ok: false, error: { code } };
}

function readParticipants(raw: unknown): RoomParticipant[] | null {
  if (!Array.isArray(raw)) return null;
  const result: RoomParticipant[] = [];
  const seen = new Set<string>();
  for (const entry of raw) {
    if (!isRecord(entry)) return null;
    const playerId = entry.playerId;
    if (!isNonEmptyString(playerId, 256) || seen.has(playerId)) return null;
    if (typeof entry.ready !== 'boolean' || typeof entry.leader !== 'boolean') return null;
    seen.add(playerId);
    result.push({ playerId, ready: entry.ready, leader: entry.leader });
  }
  return result;
}

function readSeats(raw: unknown, mode: MatchMode): MatchSeat[] | null {
  if (!Array.isArray(raw)) return null;
  const maxPlayers = MAX_PLAYERS_BY_MODE[mode];
  if (mode === 'duel' && raw.length !== maxPlayers) return null;
  if (mode === 'siege' && (raw.length < 1 || raw.length > maxPlayers)) return null;

  const seats: MatchSeat[] = [];
  const seenPlayers = new Set<string>();
  const seenSeats = new Set<number>();
  for (const entry of raw) {
    if (!isRecord(entry)) return null;
    const playerId = entry.playerId;
    const seat = entry.seat;
    if (!isNonEmptyString(playerId, 256) || seenPlayers.has(playerId)) return null;
    if (!isIntegerInRange(seat, 0, maxPlayers - 1) || seenSeats.has(seat)) return null;
    seenPlayers.add(playerId);
    seenSeats.add(seat);
    seats.push({ playerId, seat });
  }
  // The server assigns human seats densely from 0 in join order.
  for (let index = 0; index < raw.length; index += 1) {
    if (!seenSeats.has(index)) return null;
  }
  return seats;
}

/** Runtime validator for a full or reconstructed plain KernelSnapshot. */
export function readKernelSnapshot(raw: unknown): KernelSnapshot | null {
  if (!isRecord(raw)) return null;
  const mode = raw.mode;
  const levelId = raw.levelId;
  const valid =
    isFiniteNumber(raw.rulesetVersion) &&
    isNonNegativeSafeInteger(raw.tick) &&
    isFiniteNumber(raw.elapsedSeconds) &&
    isFiniteNumber(raw.matchId) &&
    typeof mode === 'string' &&
    mode.length > 0 &&
    typeof levelId === 'string' &&
    isFiniteNumber(raw.phase) &&
    typeof raw.finished === 'boolean' &&
    isFiniteNumber(raw.time) &&
    isFiniteNumber(raw.timeLimit) &&
    isFiniteNumber(raw.scoreLimit) &&
    Array.isArray(raw.score) &&
    raw.score.every(isFiniteNumber) &&
    Array.isArray(raw.fighters) &&
    Array.isArray(raw.projectiles) &&
    Array.isArray(raw.devices) &&
    isNullableRecord(raw.control) &&
    isNullableRecord(raw.objective) &&
    isNullableRecord(raw.round) &&
    isNullableRecord(raw.trial) &&
    isNullableRecord(raw.surge);
  if (!valid) return null;

  // Keep only the known top-level shape; unknown fields are tolerated and dropped.
  return {
    rulesetVersion: raw.rulesetVersion as number,
    tick: raw.tick as number,
    elapsedSeconds: raw.elapsedSeconds as number,
    matchId: raw.matchId as number,
    mode: mode as KernelSnapshot['mode'],
    levelId,
    phase: raw.phase as number,
    finished: raw.finished as boolean,
    time: raw.time as number,
    timeLimit: raw.timeLimit as number,
    scoreLimit: raw.scoreLimit as number,
    score: raw.score as readonly number[],
    fighters: raw.fighters as KernelSnapshot['fighters'],
    projectiles: raw.projectiles as KernelSnapshot['projectiles'],
    devices: raw.devices as KernelSnapshot['devices'],
    control: raw.control as KernelSnapshot['control'],
    objective: raw.objective as KernelSnapshot['objective'],
    round: raw.round as KernelSnapshot['round'],
    trial: raw.trial as KernelSnapshot['trial'],
    surge: raw.surge as KernelSnapshot['surge'],
  };
}

function readRatingDelta(raw: unknown): MatchRatingDelta | null {
  if (!isRecord(raw)) return null;
  const playerId = raw.playerId;
  const tierId = raw.tierId;
  const tierName = raw.tierName;
  if (!isNonEmptyString(playerId, 256)) return null;
  if (
    !isFiniteNumber(raw.ratingBefore) ||
    !isFiniteNumber(raw.ratingAfter) ||
    !isFiniteNumber(raw.delta) ||
    !isNonNegativeSafeInteger(raw.matchesPlayedBefore) ||
    !isNonNegativeSafeInteger(raw.matchesPlayedAfter) ||
    !isNonEmptyString(tierId, 128) ||
    typeof tierName !== 'string'
  ) {
    return null;
  }
  return {
    playerId,
    ratingBefore: raw.ratingBefore,
    ratingAfter: raw.ratingAfter,
    delta: raw.delta,
    matchesPlayedBefore: raw.matchesPlayedBefore,
    matchesPlayedAfter: raw.matchesPlayedAfter,
    tierId,
    tierName,
  };
}

function readRating(raw: unknown): MatchEndRating | null {
  if (!isRecord(raw)) return null;
  const status = raw.status;
  if (!isMatchRatingStatus(status)) return null;
  const rawDeltas = raw.deltas;
  if (rawDeltas === undefined) return { status };
  if (status === 'failed' || status === 'not_applicable') return null;
  if (!Array.isArray(rawDeltas) || rawDeltas.length === 0) return null;
  const deltas: MatchRatingDelta[] = [];
  for (const entry of rawDeltas) {
    const delta = readRatingDelta(entry);
    if (delta === null) return null;
    deltas.push(delta);
  }
  return { status, deltas };
}

function readRoomCore(record: Readonly<Record<string, unknown>>): {
  readonly roomId: string;
  readonly mode: MatchMode;
  readonly inputClass: InputClass;
} | null {
  const roomId = record.roomId;
  const mode = record.mode;
  const inputClass = record.inputClass;
  if (!isNonEmptyString(roomId, 256)) return null;
  if (!isMatchMode(mode) || record.rulesetVersion !== MATCH_RULESET_VERSION) return null;
  if (!isInputClass(inputClass)) return null;
  return { roomId, mode, inputClass };
}

function decodeWelcome(record: Readonly<Record<string, unknown>>): ServerMessage | null {
  const playerId = record.playerId;
  const connectionId = record.connectionId;
  if (!isNonEmptyString(playerId, 256) || !isNonEmptyString(connectionId, 256)) return null;
  return {
    type: 'welcome',
    playerId,
    connectionId,
    ...(record.snapshotDelta === true ? { snapshotDelta: true as const } : {}),
  };
}

function decodeRoomState(record: Readonly<Record<string, unknown>>): ServerMessage | null {
  const core = readRoomCore(record);
  if (core === null) return null;
  if (record.maxPlayers !== MAX_PLAYERS_BY_MODE[core.mode]) return null;
  if (record.status !== 'waiting' && record.status !== 'started') return null;
  const participants = readParticipants(record.participants);
  if (
    participants === null ||
    participants.length === 0 ||
    participants.length > MAX_PLAYERS_BY_MODE[core.mode]
  ) {
    return null;
  }
  return {
    type: 'room_state',
    roomId: core.roomId,
    mode: core.mode,
    rulesetVersion: MATCH_RULESET_VERSION,
    inputClass: core.inputClass,
    maxPlayers: record.maxPlayers,
    status: record.status,
    participants,
  };
}

function decodeMatchReady(record: Readonly<Record<string, unknown>>): ServerMessage | null {
  const core = readRoomCore(record);
  if (core === null) return null;
  const participants = readParticipants(record.participants);
  if (participants === null || participants.length !== MAX_PLAYERS_BY_MODE[core.mode]) return null;
  return {
    type: 'match_ready',
    roomId: core.roomId,
    mode: core.mode,
    rulesetVersion: MATCH_RULESET_VERSION,
    inputClass: core.inputClass,
    participants,
  };
}

function decodeMatchStart(record: Readonly<Record<string, unknown>>): ServerMessage | null {
  const core = readRoomCore(record);
  if (core === null) return null;
  const matchId = record.matchId;
  if (!isNonEmptyString(matchId, 256)) return null;
  if (record.protocolVersion !== MATCH_PROTOCOL_VERSION || record.tickRate !== MATCH_TICK_RATE) {
    return null;
  }
  const seats = readSeats(record.seats, core.mode);
  const participants = readParticipants(record.participants);
  if (seats === null || participants === null || participants.length !== seats.length) return null;
  const seatPlayers = new Set(seats.map((seat) => seat.playerId));
  for (const participant of participants) {
    if (!seatPlayers.has(participant.playerId)) return null;
  }
  let simulation: MatchKernelConfig | undefined;
  if (Object.hasOwn(record, 'simulation')) {
    const parsed = readMatchSimulation(record.simulation);
    if (parsed === null) return null;
    simulation = parsed;
  }
  return {
    type: 'match_start',
    protocolVersion: MATCH_PROTOCOL_VERSION,
    roomId: core.roomId,
    matchId,
    mode: core.mode,
    rulesetVersion: MATCH_RULESET_VERSION,
    inputClass: core.inputClass,
    tickRate: MATCH_TICK_RATE,
    seats,
    participants,
    ...(simulation !== undefined ? { simulation } : {}),
  };
}

function decodeSnapshot(record: Readonly<Record<string, unknown>>): ServerMessage | null {
  const roomId = record.roomId;
  const matchId = record.matchId;
  const seq = record.seq;
  const tick = record.tick;
  const serverTimeMs = record.serverTimeMs;
  if (record.protocolVersion !== MATCH_PROTOCOL_VERSION) return null;
  if (!isNonEmptyString(roomId, 256) || !isNonEmptyString(matchId, 256)) return null;
  if (!isPositiveSafeInteger(seq) || !isNonNegativeSafeInteger(tick)) return null;
  if (!isFiniteNumber(serverTimeMs) || serverTimeMs < 0) return null;
  const snapshot = readKernelSnapshot(record.snapshot);
  if (snapshot === null) return null;
  let ackedInputSeq: AckedInputSeq | undefined;
  if (Object.hasOwn(record, 'ackedInputSeq')) {
    const parsed = readAckedInputSeq(record.ackedInputSeq);
    if (parsed === null) return null;
    ackedInputSeq = parsed;
  }
  return {
    type: 'snapshot',
    protocolVersion: MATCH_PROTOCOL_VERSION,
    roomId,
    matchId,
    seq,
    tick,
    serverTimeMs,
    snapshot,
    ...(ackedInputSeq !== undefined ? { ackedInputSeq } : {}),
  };
}

function decodeSnapshotDelta(record: Readonly<Record<string, unknown>>): ServerMessage | null {
  const roomId = record.roomId;
  const matchId = record.matchId;
  const baseSeq = record.baseSeq;
  const seq = record.seq;
  const tick = record.tick;
  const serverTimeMs = record.serverTimeMs;
  if (record.protocolVersion !== MATCH_PROTOCOL_VERSION) return null;
  if (!isNonEmptyString(roomId, 256) || !isNonEmptyString(matchId, 256)) return null;
  if (!isPositiveSafeInteger(baseSeq) || !isPositiveSafeInteger(seq)) return null;
  if (baseSeq >= seq) return null;
  if (!isNonNegativeSafeInteger(tick)) return null;
  if (!isFiniteNumber(serverTimeMs) || serverTimeMs < 0) return null;
  const patch = validateSnapshotDelta(record.patch);
  if (patch === null) return null;
  let ackedInputSeq: AckedInputSeq | undefined;
  if (Object.hasOwn(record, 'ackedInputSeq')) {
    const parsed = readAckedInputSeq(record.ackedInputSeq);
    if (parsed === null) return null;
    ackedInputSeq = parsed;
  }
  return {
    type: 'snapshot_delta',
    protocolVersion: MATCH_PROTOCOL_VERSION,
    roomId,
    matchId,
    baseSeq,
    seq,
    tick,
    serverTimeMs,
    patch,
    ...(ackedInputSeq !== undefined ? { ackedInputSeq } : {}),
  };
}

function readParticipantSeat(value: unknown): number | null {
  if (!isIntegerInRange(value, 0, MAX_PLAYERS_BY_MODE.siege - 1)) return null;
  return value;
}

function decodeParticipantDisconnected(record: Readonly<Record<string, unknown>>): ServerMessage | null {
  const playerId = record.playerId;
  const seat = readParticipantSeat(record.seat);
  const graceMs = record.graceMs;
  const reconnectDeadlineMs = record.reconnectDeadlineMs;
  if (!isNonEmptyString(playerId, 256) || seat === null) return null;
  if (!isNonNegativeSafeInteger(graceMs) || !isNonNegativeSafeInteger(reconnectDeadlineMs)) return null;
  return {
    type: 'participant_disconnected',
    playerId,
    seat,
    graceMs,
    reconnectDeadlineMs,
  };
}

function decodeParticipantReconnected(record: Readonly<Record<string, unknown>>): ServerMessage | null {
  const playerId = record.playerId;
  const seat = readParticipantSeat(record.seat);
  if (!isNonEmptyString(playerId, 256) || seat === null) return null;
  return { type: 'participant_reconnected', playerId, seat };
}

function decodeMatchResumed(record: Readonly<Record<string, unknown>>): ServerMessage | null {
  const matchId = record.matchId;
  const roomId = record.roomId;
  const mode = record.mode;
  const inputClass = record.inputClass;
  const seat = record.seat;
  const nextSeq = record.nextSeq;
  if (record.protocolVersion !== MATCH_PROTOCOL_VERSION || record.tickRate !== MATCH_TICK_RATE) {
    return null;
  }
  if (!isNonEmptyString(matchId, 256) || !isNonEmptyString(roomId, 256)) return null;
  if (!isMatchMode(mode) || !isInputClass(inputClass)) return null;
  if (record.rulesetVersion !== MATCH_RULESET_VERSION) return null;
  const seats = readSeats(record.seats, mode);
  if (seats === null) return null;
  if (!isIntegerInRange(seat, 0, MAX_PLAYERS_BY_MODE[mode] - 1)) return null;
  if (!seats.some((entry) => entry.seat === seat)) return null;
  if (record.reconnected !== true || !isPositiveSafeInteger(nextSeq)) return null;
  const snapshot = readKernelSnapshot(record.snapshot);
  if (snapshot === null) return null;
  let ackedInputSeq: AckedInputSeq | undefined;
  if (Object.hasOwn(record, 'ackedInputSeq')) {
    const parsed = readAckedInputSeq(record.ackedInputSeq);
    if (parsed === null) return null;
    ackedInputSeq = parsed;
  }
  return {
    type: 'match_resumed',
    protocolVersion: MATCH_PROTOCOL_VERSION,
    matchId,
    roomId,
    mode,
    seat,
    rulesetVersion: MATCH_RULESET_VERSION,
    inputClass,
    tickRate: MATCH_TICK_RATE,
    seats,
    reconnected: true,
    nextSeq,
    snapshot,
    ...(record.snapshotDelta === true ? { snapshotDelta: true as const } : {}),
    ...(ackedInputSeq !== undefined ? { ackedInputSeq } : {}),
  };
}

function decodeMatchEnd(record: Readonly<Record<string, unknown>>): ServerMessage | null {
  const roomId = record.roomId;
  const mode = record.mode;
  const matchId = record.matchId;
  const reason = record.reason;
  const outcome = record.outcome;
  const tick = record.tick;
  const score = record.score;
  const winnerPlayerIds = record.winnerPlayerIds;
  if (record.protocolVersion !== MATCH_PROTOCOL_VERSION) return null;
  if (!isNonEmptyString(roomId, 256) || !isNonEmptyString(matchId, 256)) return null;
  if (!isMatchMode(mode) || record.rulesetVersion !== MATCH_RULESET_VERSION) return null;
  if (reason !== 'completed' && reason !== 'forfeit' && reason !== 'aborted') return null;
  if (outcome !== 'A' && outcome !== 'B' && outcome !== 'draw' && outcome !== 'annulled') {
    return null;
  }
  if (
    !Array.isArray(winnerPlayerIds) ||
    !winnerPlayerIds.every((id): id is string => isNonEmptyString(id, 256))
  ) {
    return null;
  }
  if (!Array.isArray(score) || !score.every(isFiniteNumber)) return null;
  if (!isNonNegativeSafeInteger(tick)) return null;
  const finalSnapshot = readKernelSnapshot(record.finalSnapshot);
  const rating = readRating(record.rating);
  if (finalSnapshot === null || rating === null) return null;
  return {
    type: 'match_end',
    protocolVersion: MATCH_PROTOCOL_VERSION,
    roomId,
    matchId,
    mode,
    rulesetVersion: MATCH_RULESET_VERSION,
    reason,
    outcome,
    winnerPlayerIds: [...winnerPlayerIds],
    score: [...score],
    tick,
    finalSnapshot,
    rating,
  };
}

/**
 * Decodes and validates one complete server text frame. Never throws: broken
 * JSON, unexpected shapes and unknown message types return typed failures.
 */
export function decodeServerMessage(raw: string): DecodeServerMessageResult {
  if (typeof raw !== 'string') return decodeFailure('invalid_json');
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch {
    return decodeFailure('invalid_json');
  }
  if (!isRecord(parsed) || typeof parsed.type !== 'string') return decodeFailure('invalid_message');
  let message: ServerMessage | null;
  switch (parsed.type) {
    case 'welcome':
      message = decodeWelcome(parsed);
      break;
    case 'room_state':
      message = decodeRoomState(parsed);
      break;
    case 'match_ready':
      message = decodeMatchReady(parsed);
      break;
    case 'match_start':
      message = decodeMatchStart(parsed);
      break;
    case 'snapshot':
      message = decodeSnapshot(parsed);
      break;
    case 'snapshot_delta':
      message = decodeSnapshotDelta(parsed);
      if (message === null) return decodeFailure('invalid_snapshot_delta');
      break;
    case 'match_end':
      message = decodeMatchEnd(parsed);
      break;
    case 'participant_disconnected':
      message = decodeParticipantDisconnected(parsed);
      break;
    case 'participant_reconnected':
      message = decodeParticipantReconnected(parsed);
      break;
    case 'match_resumed':
      message = decodeMatchResumed(parsed);
      break;
    case 'match_aborted': {
      const roomId = parsed.roomId;
      if (!isNonEmptyString(roomId, 256) || parsed.reason !== 'participant_left') {
        message = null;
      } else {
        message = { type: 'match_aborted', roomId, reason: 'participant_left' };
      }
      break;
    }
    case 'room_left': {
      const roomId = parsed.roomId;
      message = isNonEmptyString(roomId, 256) ? { type: 'room_left', roomId } : null;
      break;
    }
    case 'pong':
      message = { type: 'pong' };
      break;
    case 'error': {
      const code = parsed.code;
      message = isRealtimeErrorCode(code) ? { type: 'error', code } : null;
      break;
    }
    default:
      return decodeFailure('unknown_message_type');
  }
  if (message === null) return decodeFailure('invalid_message');
  return { ok: true, message };
}
