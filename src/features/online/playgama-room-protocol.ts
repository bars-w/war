/**
 * Pure wire protocol for Playgama Bridge relay rooms (one JSON message per SDK
 * `multiplayer.send(type, data, {to})`). No SDK, DOM, timers or storage live
 * here. Every parser accepts unknown input and returns a fresh plain object or
 * `null`; unknown fields are dropped, malformed envelopes are rejected.
 *
 * Protocol v1 (all messages are JSON data; `v` is always 1):
 * - `hello` (guest -> host): `{v, game, rulesetVersion, mode, rating}`;
 *   announces the lobby member and its optional starting RatingPlayer.
 * - `ready` (guest -> host): `{v, ready, rating}`; sets the guest ready flag
 *   and refreshes its announced rating. Host marks itself ready locally.
 * - `lobby_state` (host -> others): `{v, game, rulesetVersion, mode, hostId,
 *   roomId, maxPlayers, players:[{playerId,name,ready,seat}], canStart}`.
 * - `match_start` (host -> others): authoritative seats, matchId, ruleset,
 *   seed, tick rate, snapshot cadence, level, optional initial rating pair and
 *   the canonical `replayConfig` used to create the deterministic kernel.
 * - `input` (guest -> host): `{seq, input}` (the exact shape requested by the
 *   task). Host validates the sender seat, strict SeatInput, monotonic seq and
 *   60/s token bucket.
 * - `replay_chunk` (host -> others): contiguous tick interval `[fromTick,
 *   toTick)` plus the canonical accepted-input changes that become effective at
 *   ticks inside it and the host's last accepted input seq per seat. Together
 *   with `match_start.replayConfig` it lets any peer rebuild the exact
 *   `MatchReplay` (`restoreMatchKernel`) without resending the whole O(tick) log.
 * - `snapshot` (host -> others): `{v, game, rulesetVersion, roomId, matchId,
 *   seq, tick, serverTimeMs, snapshot}` at 10-15 Hz; host consumes locally.
 * - `match_end` (host -> others): final snapshot, outcome/score/winner ids and
 *   optional duel `{input: RatingMatchInput, proposal: RatingProposal}`.
 * - `match_aborted` (host -> others): notified abort such as `participant_left`
 *   in siege.
 * - `forfeit` (guest -> host): `{v, matchId}`; the guest also applies its own
 *   pending forfeit locally once.
 */
import type { KernelSnapshot, MatchKernelConfig, SeatInput } from '../battle/kernel/match-kernel';
import type { MatchOutcome, RatingMatchInput, RatingPlayer, RatingProposal } from '../rating/rating';
import { RATING_FLOOR } from '../rating/rating';
import {
  hasPlaygamaControlCharacters,
  PLAYGAMA_GAME_ID,
  PLAYGAMA_RULESET_VERSION,
} from './playgama-multiplayer-port';

export { PLAYGAMA_GAME_ID, PLAYGAMA_RULESET_VERSION } from './playgama-multiplayer-port';

export const PLAYGAMA_PROTOCOL_VERSION = 1 as const;
export const PLAYGAMA_MATCH_TICK_RATE = 180 as const;
/** 180 / 12 = 15 snapshots per second. */
export const PLAYGAMA_SNAPSHOT_EVERY_TICKS = 12;
export const PLAYGAMA_INPUT_RATE_PER_SECOND = 60;
export const PLAYGAMA_INPUT_BURST = 60;
export const PLAYGAMA_MAX_PLAYERS_BY_MODE = Object.freeze({ duel: 2, siege: 4 } as const);
export const PLAYGAMA_MIN_SNAPSHOT_EVERY_TICKS = 12; // 15 Hz
export const PLAYGAMA_MAX_SNAPSHOT_EVERY_TICKS = 18; // 10 Hz
/**
 * Deterministic replay is O(tick) to keep and to restore synchronously, so
 * host migration is bounded to 200 s at 180 Hz (36 000 ticks). A longer active
 * match keeps running normally, but stops broadcasting replay chunks; a later
 * host migration then aborts with `replay_incomplete` instead of guessing.
 */
export const PLAYGAMA_MAX_REPLAY_TICKS = 36_000;
/** Maximum tick span per replay chunk; normal chunks cover one snapshot cadence (12..18 ticks). */
export const PLAYGAMA_MAX_REPLAY_CHUNK_TICKS = 36;
/** At most one change per seat per tick, with four seats in the largest Playgama room. */
export const PLAYGAMA_MAX_REPLAY_CHANGES_PER_CHUNK = PLAYGAMA_MAX_REPLAY_CHUNK_TICKS * 4;

export type PlaygamaMatchMode = keyof typeof PLAYGAMA_MAX_PLAYERS_BY_MODE;
export type PlaygamaInputClass = 'keyboard_mouse' | 'touch';
export type PlaygamaSnapshotEveryTicks =
  | typeof PLAYGAMA_MIN_SNAPSHOT_EVERY_TICKS
  | 13
  | 14
  | 15
  | 16
  | 17
  | typeof PLAYGAMA_MAX_SNAPSHOT_EVERY_TICKS;

export const PLAYGAMA_MESSAGE_TYPES = Object.freeze([
  'hello',
  'ready',
  'lobby_state',
  'match_start',
  'input',
  'replay_chunk',
  'snapshot',
  'match_end',
  'match_aborted',
  'forfeit',
] as const);

export type PlaygamaRoomMessageType = (typeof PLAYGAMA_MESSAGE_TYPES)[number];

export interface PlaygamaSeatAssignment {
  readonly playerId: string;
  readonly seat: number;
  readonly name: string;
}

export interface PlaygamaRatedStart {
  readonly a: RatingPlayer;
  readonly b: RatingPlayer;
}

export interface PlaygamaMatchStart {
  readonly v: typeof PLAYGAMA_PROTOCOL_VERSION;
  readonly game: typeof PLAYGAMA_GAME_ID;
  readonly rulesetVersion: typeof PLAYGAMA_RULESET_VERSION;
  readonly mode: PlaygamaMatchMode;
  readonly inputClass: PlaygamaInputClass;
  readonly roomId: string;
  readonly matchId: string;
  readonly seed: number;
  readonly tickRate: typeof PLAYGAMA_MATCH_TICK_RATE;
  readonly snapshotEveryTicks: PlaygamaSnapshotEveryTicks;
  readonly levelId: string;
  readonly maxPlayers: 2 | 4;
  readonly seats: readonly PlaygamaSeatAssignment[];
  readonly botSeats: readonly number[];
  readonly rating: PlaygamaRatedStart | null;
  /** Canonical kernel config (normalized seed, numeric matchId, hero, humans, modifiers). */
  readonly replayConfig: MatchKernelConfig;
}

export interface PlaygamaLobbyPlayer {
  readonly playerId: string;
  readonly name: string;
  readonly ready: boolean;
  readonly seat: number | null;
}

export interface PlaygamaLobbyState {
  readonly v: typeof PLAYGAMA_PROTOCOL_VERSION;
  readonly game: typeof PLAYGAMA_GAME_ID;
  readonly rulesetVersion: typeof PLAYGAMA_RULESET_VERSION;
  readonly mode: PlaygamaMatchMode;
  readonly hostId: string;
  readonly roomId: string;
  readonly maxPlayers: 2 | 4;
  readonly players: readonly PlaygamaLobbyPlayer[];
  readonly canStart: boolean;
}

export interface PlaygamaHelloMessage {
  readonly v: typeof PLAYGAMA_PROTOCOL_VERSION;
  readonly game: typeof PLAYGAMA_GAME_ID;
  readonly rulesetVersion: typeof PLAYGAMA_RULESET_VERSION;
  readonly mode: PlaygamaMatchMode;
  readonly rating: RatingPlayer | null;
}

export interface PlaygamaReadyMessage {
  readonly v: typeof PLAYGAMA_PROTOCOL_VERSION;
  readonly ready: boolean;
  readonly rating: RatingPlayer | null;
}

export interface PlaygamaInputMessage {
  readonly seq: number;
  readonly input: SeatInput;
}

/** One effective seat-input replacement applied at `tick` and carried forward until the next change. */
export interface PlaygamaReplayChange {
  readonly tick: number;
  readonly seat: number;
  readonly input: SeatInput;
}

/** Last accepted input sequence per seat known to the authoritative host. */
export interface PlaygamaReplaySeatSeq {
  readonly seat: number;
  readonly seq: number;
}

export interface PlaygamaReplayChunk {
  readonly v: typeof PLAYGAMA_PROTOCOL_VERSION;
  readonly game: typeof PLAYGAMA_GAME_ID;
  readonly rulesetVersion: typeof PLAYGAMA_RULESET_VERSION;
  readonly roomId: string;
  readonly matchId: string;
  readonly fromTick: number;
  readonly toTick: number;
  readonly changes: readonly PlaygamaReplayChange[];
  readonly lastSeq: readonly PlaygamaReplaySeatSeq[];
}

export interface PlaygamaSnapshotPayload {
  readonly v: typeof PLAYGAMA_PROTOCOL_VERSION;
  readonly game: typeof PLAYGAMA_GAME_ID;
  readonly rulesetVersion: typeof PLAYGAMA_RULESET_VERSION;
  readonly roomId: string;
  readonly matchId: string;
  /** Monotonic per-match snapshot sequence starting at 1. */
  readonly seq: number;
  readonly tick: number;
  readonly serverTimeMs: number;
  readonly snapshot: KernelSnapshot;
}

export interface PlaygamaMatchEndRating {
  readonly input: RatingMatchInput;
  readonly proposal: RatingProposal;
}

export interface PlaygamaMatchEnd {
  readonly v: typeof PLAYGAMA_PROTOCOL_VERSION;
  readonly game: typeof PLAYGAMA_GAME_ID;
  readonly rulesetVersion: typeof PLAYGAMA_RULESET_VERSION;
  readonly roomId: string;
  readonly matchId: string;
  readonly mode: PlaygamaMatchMode;
  readonly reason: 'completed' | 'forfeit';
  readonly outcome: MatchOutcome;
  readonly winnerPlayerIds: readonly string[];
  readonly score: readonly number[];
  readonly tick: number;
  readonly finalSnapshot: KernelSnapshot;
  readonly rating: PlaygamaMatchEndRating | null;
}

export interface PlaygamaMatchAborted {
  readonly v: typeof PLAYGAMA_PROTOCOL_VERSION;
  readonly game: typeof PLAYGAMA_GAME_ID;
  readonly rulesetVersion: typeof PLAYGAMA_RULESET_VERSION;
  readonly roomId: string;
  readonly matchId: string;
  readonly mode: PlaygamaMatchMode;
  readonly reason: 'participant_left';
}

export interface PlaygamaForfeitMessage {
  readonly v: typeof PLAYGAMA_PROTOCOL_VERSION;
  readonly matchId: string;
}

const MAX_ID_LENGTH = 128;
const MAX_MATCH_ID_LENGTH = 64;
const MAX_NAME_LENGTH = 32;
const MAX_MODIFIER_SECONDS = 86_400;
const MAX_MODIFIER_LIMIT = 1_000_000;
const MAX_MODIFIER_IMPULSE = 1_000_000;
const MATCH_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/;
const LEVEL_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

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

function isProtocolId(value: unknown): value is string {
  if (typeof value !== 'string' || value.length === 0 || value.length > MAX_ID_LENGTH) return false;
  return value.trim().length > 0 && !hasPlaygamaControlCharacters(value);
}

function isMatchId(value: unknown): value is string {
  return typeof value === 'string' && value.length <= MAX_MATCH_ID_LENGTH && MATCH_ID_PATTERN.test(value);
}

function isMatchMode(value: unknown): value is PlaygamaMatchMode {
  return value === 'duel' || value === 'siege';
}

function isInputClass(value: unknown): value is PlaygamaInputClass {
  return value === 'keyboard_mouse' || value === 'touch';
}

function isEnvelope(value: unknown): value is Record<string, unknown> {
  return (
    isRecord(value) &&
    value.v === PLAYGAMA_PROTOCOL_VERSION &&
    value.game === PLAYGAMA_GAME_ID &&
    value.rulesetVersion === PLAYGAMA_RULESET_VERSION
  );
}

function isPlayerName(value: unknown): value is string {
  return typeof value === 'string' && value.length <= MAX_NAME_LENGTH && !hasPlaygamaControlCharacters(value);
}

const REPLAY_CONFIG_KEYS: ReadonlySet<string> = new Set([
  'seed',
  'matchId',
  'hero',
  'mode',
  'levelId',
  'humans',
  'modifiers',
]);
const REPLAY_MODIFIER_KEYS: ReadonlySet<string> = new Set(['seconds', 'limit', 'surge']);
const REPLAY_SURGE_KEYS: ReadonlySet<string> = new Set(['interval', 'warning', 'damage', 'push']);
const REPLAY_HUMAN_KEYS: ReadonlySet<string> = new Set(['index', 'callsign']);

function hasOnlyKeys(record: Readonly<Record<string, unknown>>, allowed: ReadonlySet<string>): boolean {
  return Object.keys(record).every((key) => allowed.has(key));
}

function parseReplayModifiers(value: unknown): NonNullable<MatchKernelConfig['modifiers']> | null {
  if (!isRecord(value) || !hasOnlyKeys(value, REPLAY_MODIFIER_KEYS)) return null;
  const result: {
    seconds?: number;
    limit?: number;
    surge?: {
      readonly interval: number;
      readonly warning: number;
      readonly damage: number;
      readonly push: number;
    };
  } = {};
  if (Object.hasOwn(value, 'seconds')) {
    const seconds = value.seconds;
    if (
      typeof seconds !== 'number' ||
      !Number.isFinite(seconds) ||
      seconds <= 0 ||
      seconds > MAX_MODIFIER_SECONDS
    ) {
      return null;
    }
    result.seconds = seconds;
  }
  if (Object.hasOwn(value, 'limit')) {
    const limit = value.limit;
    if (
      typeof limit !== 'number' ||
      !Number.isSafeInteger(limit) ||
      limit <= 0 ||
      limit > MAX_MODIFIER_LIMIT
    ) {
      return null;
    }
    result.limit = limit;
  }
  if (Object.hasOwn(value, 'surge')) {
    const surge = value.surge;
    if (!isRecord(surge) || !hasOnlyKeys(surge, REPLAY_SURGE_KEYS)) return null;
    const interval = surge.interval;
    const warning = surge.warning;
    const damage = surge.damage;
    const push = surge.push;
    if (
      typeof interval !== 'number' ||
      !Number.isFinite(interval) ||
      interval <= 0 ||
      interval > MAX_MODIFIER_SECONDS
    ) {
      return null;
    }
    if (
      typeof warning !== 'number' ||
      !Number.isFinite(warning) ||
      warning < 0 ||
      warning > MAX_MODIFIER_SECONDS
    ) {
      return null;
    }
    if (
      typeof damage !== 'number' ||
      !Number.isFinite(damage) ||
      damage < 0 ||
      damage > MAX_MODIFIER_IMPULSE
    ) {
      return null;
    }
    if (typeof push !== 'number' || !Number.isFinite(push) || Math.abs(push) > MAX_MODIFIER_IMPULSE) {
      return null;
    }
    result.surge = { interval, warning, damage, push };
  }
  return result;
}

/**
 * Strict parser for the canonical kernel config sent in `match_start`. Only
 * the fields a Playgama host builds are accepted; kit/bonus/course are not part
 * of the Playgama match slice and are rejected rather than ignored.
 */
export type PlaygamaKernelReplayConfig = MatchKernelConfig & {
  readonly seed: number;
  readonly matchId: number;
  readonly hero: number;
  readonly mode: 'duel' | 'survival';
  readonly levelId: string;
  readonly humans: readonly { readonly index: number; readonly callsign: string }[];
  readonly modifiers?: NonNullable<MatchKernelConfig['modifiers']>;
};

export function parsePlaygamaKernelReplayConfig(value: unknown): PlaygamaKernelReplayConfig | null {
  if (!isRecord(value) || !hasOnlyKeys(value, REPLAY_CONFIG_KEYS)) return null;
  const seed = value.seed;
  if (typeof seed !== 'number' || !Number.isSafeInteger(seed) || seed < 0 || seed > 0xffff_ffff) return null;
  const matchId = value.matchId;
  if (!isNonNegativeSafeInteger(matchId)) return null;
  const hero = value.hero;
  if (!isIntegerInRange(hero, 0, 3)) return null;
  const mode = value.mode;
  if (mode !== 'duel' && mode !== 'survival') return null;
  const levelId = value.levelId;
  if (typeof levelId !== 'string' || !LEVEL_ID_PATTERN.test(levelId)) return null;
  const rawHumans = value.humans;
  if (!Array.isArray(rawHumans) || rawHumans.length < 1 || rawHumans.length > 4) return null;
  const humans: { readonly index: number; readonly callsign: string }[] = [];
  const seenSeats = new Set<number>();
  for (const raw of rawHumans as readonly unknown[]) {
    if (!isRecord(raw) || !hasOnlyKeys(raw, REPLAY_HUMAN_KEYS)) return null;
    const index = raw.index;
    const callsign = raw.callsign;
    if (!isIntegerInRange(index, 0, 3) || seenSeats.has(index) || !isPlayerName(callsign)) return null;
    seenSeats.add(index);
    humans.push({ index, callsign });
  }
  let modifiers: MatchKernelConfig['modifiers'];
  if (Object.hasOwn(value, 'modifiers')) {
    const parsed = parseReplayModifiers(value.modifiers);
    if (parsed === null) return null;
    modifiers = parsed;
  }
  return {
    seed,
    matchId,
    hero,
    mode,
    levelId,
    humans,
    ...(modifiers !== undefined ? { modifiers } : {}),
  };
}

export function parsePlaygamaRatingPlayer(value: unknown): RatingPlayer | null {
  if (!isRecord(value)) return null;
  const rating = value.rating;
  const matchesPlayed = value.matchesPlayed;
  if (typeof rating !== 'number' || !Number.isFinite(rating) || rating < RATING_FLOOR) return null;
  if (!isNonNegativeSafeInteger(matchesPlayed)) return null;
  return { rating, matchesPlayed };
}

function parseRatedStart(value: unknown): PlaygamaRatedStart | null {
  if (!isRecord(value)) return null;
  const a = parsePlaygamaRatingPlayer(value.a);
  const b = parsePlaygamaRatingPlayer(value.b);
  if (a === null || b === null) return null;
  return { a, b };
}

function parseOptionalRating(value: unknown): RatingPlayer | null | undefined {
  if (value === null) return null;
  const player = parsePlaygamaRatingPlayer(value);
  return player ?? undefined;
}

export function parseKernelSnapshotRaw(raw: unknown): KernelSnapshot | null {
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
    (raw.control === null || isRecord(raw.control)) &&
    (raw.objective === null || isRecord(raw.objective)) &&
    (raw.round === null || isRecord(raw.round)) &&
    (raw.trial === null || isRecord(raw.trial)) &&
    (raw.surge === null || isRecord(raw.surge));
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

export type PlaygamaSeatInputValidation =
  { readonly ok: true; readonly input: SeatInput } | { readonly ok: false };

export const PLAYGAMA_MAX_AIM_COORDINATE = 100_000;
export const PLAYGAMA_MAX_SWAP_SLOT = 6;
export const PLAYGAMA_MAX_ORDER = 6;
export const PLAYGAMA_MAX_SPAWN_CHOICE = 63;

export const PLAYGAMA_SEAT_INPUT_BOOLEAN_KEYS = [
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

const SEAT_INPUT_BOOLEAN_SET: ReadonlySet<string> = new Set(PLAYGAMA_SEAT_INPUT_BOOLEAN_KEYS);
const SEAT_INPUT_ALLOWED_KEYS: ReadonlySet<string> = new Set([
  ...PLAYGAMA_SEAT_INPUT_BOOLEAN_KEYS,
  'move',
  'aimX',
  'aimY',
  'swap',
  'order',
  'spawnChoice',
]);

/**
 * Strict wire validator mirroring the authoritative server's SeatInput rules
 * without importing `server/**`: only whitelisted fields, finite numbers in
 * range, booleans where required, unknown fields rejected (not silently kept).
 */
export function normalizePlaygamaSeatInput(value: unknown): PlaygamaSeatInputValidation {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return { ok: false };
  const record = value as Readonly<Record<string, unknown>>;
  const result: { -readonly [K in keyof SeatInput]: SeatInput[K] } = {};
  for (const key of Object.keys(record)) {
    if (!SEAT_INPUT_ALLOWED_KEYS.has(key)) return { ok: false };
    const raw = record[key];
    if (SEAT_INPUT_BOOLEAN_SET.has(key)) {
      if (typeof raw !== 'boolean') return { ok: false };
      result[key as (typeof PLAYGAMA_SEAT_INPUT_BOOLEAN_KEYS)[number]] = raw;
      continue;
    }
    if (key === 'move') {
      if (!isFiniteNumber(raw) || raw < -1 || raw > 1) return { ok: false };
      result.move = raw;
      continue;
    }
    if (key === 'aimX' || key === 'aimY') {
      if (!isFiniteNumber(raw) || Math.abs(raw) > PLAYGAMA_MAX_AIM_COORDINATE) return { ok: false };
      result[key] = raw;
      continue;
    }
    if (key === 'swap') {
      if (raw !== false && !isIntegerInRange(raw, -1, PLAYGAMA_MAX_SWAP_SLOT)) return { ok: false };
      result.swap = raw;
      continue;
    }
    if (key === 'order') {
      if (typeof raw !== 'boolean' && !isIntegerInRange(raw, 0, PLAYGAMA_MAX_ORDER)) {
        return { ok: false };
      }
      result.order = raw;
      continue;
    }
    if (key === 'spawnChoice') {
      if (!isIntegerInRange(raw, 0, PLAYGAMA_MAX_SPAWN_CHOICE)) return { ok: false };
      result.spawnChoice = raw;
    }
  }
  return { ok: true, input: result };
}

export function parsePlaygamaInputMessage(value: unknown): PlaygamaInputMessage | null {
  if (!isRecord(value)) return null;
  for (const key of Object.keys(value)) {
    if (key !== 'seq' && key !== 'input') return null;
  }
  if (!isNonNegativeSafeInteger(value.seq)) return null;
  const normalized = normalizePlaygamaSeatInput(value.input);
  if (!normalized.ok) return null;
  return { seq: value.seq, input: normalized.input };
}

export function parsePlaygamaHelloMessage(value: unknown): PlaygamaHelloMessage | null {
  if (!isEnvelope(value) || !isMatchMode(value.mode)) return null;
  const rating = parseOptionalRating(value.rating);
  if (rating === undefined) return null;
  return {
    v: PLAYGAMA_PROTOCOL_VERSION,
    game: PLAYGAMA_GAME_ID,
    rulesetVersion: PLAYGAMA_RULESET_VERSION,
    mode: value.mode,
    rating,
  };
}

export function parsePlaygamaReadyMessage(value: unknown): PlaygamaReadyMessage | null {
  if (!isRecord(value) || value.v !== PLAYGAMA_PROTOCOL_VERSION) return null;
  if (typeof value.ready !== 'boolean') return null;
  const rating = parseOptionalRating(value.rating);
  if (rating === undefined) return null;
  return { v: PLAYGAMA_PROTOCOL_VERSION, ready: value.ready, rating };
}

export function parsePlaygamaForfeitMessage(value: unknown): PlaygamaForfeitMessage | null {
  if (!isRecord(value) || value.v !== PLAYGAMA_PROTOCOL_VERSION) return null;
  if (!isMatchId(value.matchId)) return null;
  return { v: PLAYGAMA_PROTOCOL_VERSION, matchId: value.matchId };
}

export function parsePlaygamaLobbyState(value: unknown): PlaygamaLobbyState | null {
  if (!isEnvelope(value) || !isMatchMode(value.mode)) return null;
  if (!isProtocolId(value.hostId) || !isProtocolId(value.roomId)) return null;
  const maxPlayers = PLAYGAMA_MAX_PLAYERS_BY_MODE[value.mode];
  if (value.maxPlayers !== maxPlayers || typeof value.canStart !== 'boolean') return null;
  if (!Array.isArray(value.players)) return null;
  const rawPlayers = value.players as readonly unknown[];
  if (rawPlayers.length === 0 || rawPlayers.length > maxPlayers) return null;
  const players: PlaygamaLobbyPlayer[] = [];
  const seenIds = new Set<string>();
  const seenSeats = new Set<number>();
  for (const raw of rawPlayers) {
    if (!isRecord(raw)) return null;
    if (!isProtocolId(raw.playerId) || !isPlayerName(raw.name)) return null;
    if (typeof raw.ready !== 'boolean') return null;
    if (raw.seat !== null && !isIntegerInRange(raw.seat, 0, maxPlayers - 1)) return null;
    if (raw.seat !== null && (!raw.ready || seenSeats.has(raw.seat))) return null;
    if (seenIds.has(raw.playerId)) return null;
    seenIds.add(raw.playerId);
    if (raw.seat !== null) seenSeats.add(raw.seat);
    players.push({
      playerId: raw.playerId,
      name: raw.name,
      ready: raw.ready,
      seat: raw.seat,
    });
  }
  return {
    v: PLAYGAMA_PROTOCOL_VERSION,
    game: PLAYGAMA_GAME_ID,
    rulesetVersion: PLAYGAMA_RULESET_VERSION,
    mode: value.mode,
    hostId: value.hostId,
    roomId: value.roomId,
    maxPlayers,
    players,
    canStart: value.canStart,
  };
}

export function parsePlaygamaMatchStart(value: unknown): PlaygamaMatchStart | null {
  if (!isEnvelope(value) || !isMatchMode(value.mode) || !isInputClass(value.inputClass)) return null;
  if (!isProtocolId(value.roomId) || !isMatchId(value.matchId)) return null;
  if (!isFiniteNumber(value.seed)) return null;
  if (value.tickRate !== PLAYGAMA_MATCH_TICK_RATE) return null;
  const snapshotEveryTicks = value.snapshotEveryTicks;
  if (
    !isIntegerInRange(
      snapshotEveryTicks,
      PLAYGAMA_MIN_SNAPSHOT_EVERY_TICKS,
      PLAYGAMA_MAX_SNAPSHOT_EVERY_TICKS,
    )
  ) {
    return null;
  }
  if (typeof value.levelId !== 'string' || !LEVEL_ID_PATTERN.test(value.levelId)) return null;
  const mode = value.mode;
  const maxPlayers = PLAYGAMA_MAX_PLAYERS_BY_MODE[mode];
  if (value.maxPlayers !== maxPlayers) return null;
  if (!Array.isArray(value.seats) || !Array.isArray(value.botSeats)) return null;
  const rawSeats = value.seats as readonly unknown[];
  if (mode === 'duel' && rawSeats.length !== 2) return null;
  if (mode === 'siege' && (rawSeats.length < 1 || rawSeats.length > maxPlayers)) return null;
  const seats: PlaygamaSeatAssignment[] = [];
  const seenPlayers = new Set<string>();
  for (const [index, raw] of rawSeats.entries()) {
    if (!isRecord(raw)) return null;
    if (!isProtocolId(raw.playerId) || raw.seat !== index || !isPlayerName(raw.name)) return null;
    if (seenPlayers.has(raw.playerId)) return null;
    seenPlayers.add(raw.playerId);
    seats.push({ playerId: raw.playerId, seat: index, name: raw.name });
  }
  const rawBotSeats = value.botSeats as readonly unknown[];
  const expectedBots = maxPlayers - seats.length;
  if (rawBotSeats.length !== expectedBots) return null;
  const botSeats: number[] = [];
  for (const [index, raw] of rawBotSeats.entries()) {
    if (raw !== seats.length + index) return null;
    botSeats.push(raw);
  }
  let rating: PlaygamaRatedStart | null;
  if (value.rating === null) {
    rating = null;
  } else {
    if (mode !== 'duel') return null;
    const parsedRating = parseRatedStart(value.rating);
    if (parsedRating === null) return null;
    rating = parsedRating;
  }
  const replayConfig = parsePlaygamaKernelReplayConfig(value.replayConfig);
  if (replayConfig === null) return null;
  if (replayConfig.seed !== value.seed >>> 0) return null;
  if (replayConfig.mode !== (mode === 'duel' ? 'duel' : 'survival')) return null;
  if (replayConfig.levelId !== value.levelId) return null;
  if (replayConfig.humans.length !== seats.length) return null;
  for (const [index, seat] of seats.entries()) {
    const human = replayConfig.humans[index];
    if (human === undefined || human.index !== seat.seat || human.callsign !== seat.name) return null;
  }
  return {
    v: PLAYGAMA_PROTOCOL_VERSION,
    game: PLAYGAMA_GAME_ID,
    rulesetVersion: PLAYGAMA_RULESET_VERSION,
    mode,
    inputClass: value.inputClass,
    roomId: value.roomId,
    matchId: value.matchId,
    seed: value.seed,
    tickRate: PLAYGAMA_MATCH_TICK_RATE,
    snapshotEveryTicks: snapshotEveryTicks as PlaygamaSnapshotEveryTicks,
    levelId: value.levelId,
    maxPlayers,
    seats,
    botSeats,
    rating,
    replayConfig,
  };
}

export function parsePlaygamaReplayChunk(value: unknown): PlaygamaReplayChunk | null {
  if (!isEnvelope(value)) return null;
  if (!isProtocolId(value.roomId) || !isMatchId(value.matchId)) return null;
  const fromTick = value.fromTick;
  const toTick = value.toTick;
  if (!isNonNegativeSafeInteger(fromTick) || !isNonNegativeSafeInteger(toTick)) return null;
  if (toTick <= fromTick || toTick > PLAYGAMA_MAX_REPLAY_TICKS) return null;
  if (toTick - fromTick > PLAYGAMA_MAX_REPLAY_CHUNK_TICKS) return null;
  if (!Array.isArray(value.changes) || !Array.isArray(value.lastSeq)) return null;
  const rawChanges = value.changes as readonly unknown[];
  if (rawChanges.length > PLAYGAMA_MAX_REPLAY_CHANGES_PER_CHUNK) return null;
  if (rawChanges.length > (toTick - fromTick) * 4) return null;
  const changes: PlaygamaReplayChange[] = [];
  let lastTick = -1;
  let lastSeat = -1;
  for (const raw of rawChanges) {
    if (!isRecord(raw) || Object.keys(raw).length !== 3) return null;
    if (!Object.hasOwn(raw, 'tick') || !Object.hasOwn(raw, 'seat') || !Object.hasOwn(raw, 'input'))
      return null;
    const tick = raw.tick;
    const seat = raw.seat;
    if (!isIntegerInRange(tick, fromTick, toTick - 1)) return null;
    if (!isIntegerInRange(seat, 0, 3)) return null;
    if (tick < lastTick || (tick === lastTick && seat <= lastSeat)) return null;
    const normalized = normalizePlaygamaSeatInput(raw.input);
    if (!normalized.ok) return null;
    lastTick = tick;
    lastSeat = seat;
    changes.push({ tick, seat, input: normalized.input });
  }
  const rawLastSeq = value.lastSeq as readonly unknown[];
  if (rawLastSeq.length > 4) return null;
  const lastSeq: PlaygamaReplaySeatSeq[] = [];
  let previousSeat = -1;
  for (const raw of rawLastSeq) {
    if (!isRecord(raw) || Object.keys(raw).length !== 2) return null;
    if (!Object.hasOwn(raw, 'seat') || !Object.hasOwn(raw, 'seq')) return null;
    const seat = raw.seat;
    const seq = raw.seq;
    if (!isIntegerInRange(seat, 0, 3) || seat <= previousSeat) return null;
    if (!isNonNegativeSafeInteger(seq)) return null;
    previousSeat = seat;
    lastSeq.push({ seat, seq });
  }
  return {
    v: PLAYGAMA_PROTOCOL_VERSION,
    game: PLAYGAMA_GAME_ID,
    rulesetVersion: PLAYGAMA_RULESET_VERSION,
    roomId: value.roomId,
    matchId: value.matchId,
    fromTick,
    toTick,
    changes,
    lastSeq,
  };
}

export function parsePlaygamaSnapshotPayload(value: unknown): PlaygamaSnapshotPayload | null {
  if (!isEnvelope(value)) return null;
  if (!isProtocolId(value.roomId) || !isMatchId(value.matchId)) return null;
  if (!isPositiveSafeInteger(value.seq) || !isNonNegativeSafeInteger(value.tick)) return null;
  if (!isFiniteNumber(value.serverTimeMs) || value.serverTimeMs < 0) return null;
  const snapshot = parseKernelSnapshotRaw(value.snapshot);
  if (snapshot === null || snapshot.tick !== value.tick) return null;
  return {
    v: PLAYGAMA_PROTOCOL_VERSION,
    game: PLAYGAMA_GAME_ID,
    rulesetVersion: PLAYGAMA_RULESET_VERSION,
    roomId: value.roomId,
    matchId: value.matchId,
    seq: value.seq,
    tick: value.tick,
    serverTimeMs: value.serverTimeMs,
    snapshot,
  };
}

function isMatchOutcomeValue(value: unknown): value is MatchOutcome {
  return value === 'A' || value === 'B' || value === 'draw' || value === 'annulled';
}

function parseProposedSide(value: unknown): { readonly delta: number; readonly newRating: number } | null {
  if (!isRecord(value)) return null;
  if (!isFiniteNumber(value.delta) || !isFiniteNumber(value.newRating)) return null;
  return { delta: value.delta, newRating: value.newRating };
}

function parseEndRating(value: unknown): PlaygamaMatchEndRating | null {
  if (!isRecord(value) || !isRecord(value.input) || !isRecord(value.proposal)) return null;
  const a = parsePlaygamaRatingPlayer(value.input.a);
  const b = parsePlaygamaRatingPlayer(value.input.b);
  const outcome = value.input.outcome;
  if (a === null || b === null || !isMatchOutcomeValue(outcome)) return null;
  const proposedA = parseProposedSide(value.proposal.a);
  const proposedB = parseProposedSide(value.proposal.b);
  if (proposedA === null || proposedB === null) return null;
  return {
    input: { a, b, outcome },
    proposal: { a: proposedA, b: proposedB },
  };
}

export function parsePlaygamaMatchEnd(value: unknown): PlaygamaMatchEnd | null {
  if (!isEnvelope(value) || !isMatchMode(value.mode)) return null;
  if (!isProtocolId(value.roomId) || !isMatchId(value.matchId)) return null;
  const reason = value.reason;
  if (reason !== 'completed' && reason !== 'forfeit') return null;
  const outcome = value.outcome;
  if (outcome !== 'A' && outcome !== 'B' && outcome !== 'draw') return null;
  if (!Array.isArray(value.winnerPlayerIds) || !Array.isArray(value.score)) return null;
  const rawWinners = value.winnerPlayerIds as readonly unknown[];
  if (rawWinners.length > 4) return null;
  const winnerPlayerIds: string[] = [];
  for (const raw of rawWinners) {
    if (!isProtocolId(raw) || winnerPlayerIds.includes(raw)) return null;
    winnerPlayerIds.push(raw);
  }
  const rawScore = value.score as readonly unknown[];
  if (rawScore.length < 2 || rawScore.length > 4 || !rawScore.every(isFiniteNumber)) return null;
  const score = [...rawScore];
  if (!isNonNegativeSafeInteger(value.tick)) return null;
  const finalSnapshot = parseKernelSnapshotRaw(value.finalSnapshot);
  if (finalSnapshot === null || finalSnapshot.tick !== value.tick) return null;
  const expectedMode = value.mode === 'duel' ? 'duel' : 'survival';
  if (finalSnapshot.mode !== expectedMode) return null;
  if (reason === 'completed' && !finalSnapshot.finished) return null;
  let rating: PlaygamaMatchEndRating | null;
  if (value.rating === null) {
    rating = null;
  } else {
    if (value.mode !== 'duel') return null;
    const parsed = parseEndRating(value.rating);
    if (parsed === null) return null;
    rating = parsed;
  }
  return {
    v: PLAYGAMA_PROTOCOL_VERSION,
    game: PLAYGAMA_GAME_ID,
    rulesetVersion: PLAYGAMA_RULESET_VERSION,
    roomId: value.roomId,
    matchId: value.matchId,
    mode: value.mode,
    reason,
    outcome,
    winnerPlayerIds,
    score,
    tick: value.tick,
    finalSnapshot,
    rating,
  };
}

export function parsePlaygamaMatchAborted(value: unknown): PlaygamaMatchAborted | null {
  if (!isEnvelope(value) || !isMatchMode(value.mode)) return null;
  if (!isProtocolId(value.roomId) || !isMatchId(value.matchId)) return null;
  if (value.reason !== 'participant_left') return null;
  return {
    v: PLAYGAMA_PROTOCOL_VERSION,
    game: PLAYGAMA_GAME_ID,
    rulesetVersion: PLAYGAMA_RULESET_VERSION,
    roomId: value.roomId,
    matchId: value.matchId,
    mode: value.mode,
    reason: 'participant_left',
  };
}
