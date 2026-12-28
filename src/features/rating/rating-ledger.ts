/**
 * Pure, deterministic domain journal of rated "Duel" matches for the
 * authoritative VK/Android server. It is independent of PostgreSQL, network,
 * DOM, renderer, SDK, clock and randomness; the only dependency is the shared
 * Elo module `./rating`, which owns all rating math.
 *
 * State is a plain JSON-serializable snapshot:
 * `{ version: 1, players: Record<playerId, { rating, matchesPlayed }>, matches: Record<matchId, record> }`.
 * Functions never mutate their inputs. Successful writes (a new registration
 * or a new match record) return a new deeply frozen state: unfrozen entries
 * from a plain JSON snapshot are copied into frozen records, while entries
 * that are already frozen are shared by reference (structural sharing). Treat
 * every snapshot as immutable. A JSON round-trip produces an equivalent plain
 * snapshot for a last-write persistence adapter; a duplicate or refused
 * request returns the input state object unchanged.
 *
 * Match application rules:
 * - A request is `{ matchId, rulesetVersion, players: { a, b }, outcome, rated: true }`.
 *   Ratings, match counts and tiers are read only from the ledger state; any
 *   extra field (for example a client-supplied rating) is rejected.
 * - `rated` must be the literal `true`. This explicit opt-in keeps training,
 *   bot and PvE submissions out of the rated journal.
 * - Decisive outcomes `A` and `B` call `calculateRatedMatch` and update both
 *   players in one returned state. K factors, rounding, zero-sum projection
 *   and the rating floor are inherited from `./rating`.
 * - `draw` and `annulled` are accepted as journal records without changing
 *   ratings or counters (zero deltas, `ratingApplied: false`), matching
 *   `./rating`. They are recorded so that a later decisive result with the
 *   same `matchId` is rejected as a conflict instead of changing the ladder.
 *   Callers that do not want to journal unrated outcomes simply do not submit
 *   them.
 * - Replaying the same `matchId` with the same `rulesetVersion`, `playerA`,
 *   `playerB` and `outcome` returns `applied: false, reason: 'duplicate'` with
 *   the identical state object. The same `matchId` with any other content is
 *   refused with `reason: 'conflict'`.
 * - Expected refusals are typed `{ ok: false, reason, state, message }` values
 *   and always return the input state object unchanged. Refusals are checked
 *   in this order: state schema, request shape, `rated`, `matchId`,
 *   `rulesetVersion`, player ids, `outcome`, distinct players, duplicate or
 *   conflict, player existence. A refused request never consumes its matchId.
 *
 * Safe ids (`matchId` and player ids) are 1..64 ASCII characters matching
 * `/^[A-Za-z0-9][A-Za-z0-9._:-]*$/`, excluding `__proto__`, `constructor` and
 * `prototype`. `rulesetVersion` is either a finite number or a non-empty,
 * non-padded string of at most 64 characters without control characters.
 */

import { RATING_FLOOR, RATING_START, RatingValidationError, calculateRatedMatch } from './rating';
import type {
  MatchOutcome,
  RatingChange,
  RatingMatchInput,
  RatingMatchResult,
  RatingPlayer,
  RatingTier,
} from './rating';

/** Schema version of `RatingLedgerState`; bump it when the persisted shape changes. */
export const RATING_LEDGER_VERSION = 1;

const MAX_ID_LENGTH = 64;
const MAX_RULESET_VERSION_LENGTH = 64;
const SAFE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]*$/;
const RESERVED_KEYS: ReadonlySet<string> = new Set(['__proto__', 'constructor', 'prototype']);
const REQUEST_KEYS: ReadonlySet<string> = new Set([
  'matchId',
  'rulesetVersion',
  'players',
  'outcome',
  'rated',
]);

/** Stored player ladder entry. Only `registerPlayer` and `applyRatedMatch` may produce it. */
export type RatingLedgerPlayer = RatingPlayer;

export type RatingLedgerRulesetVersion = string | number;

/** Untrusted submission accepted by `applyRatedMatch`; every field is validated at runtime. */
export interface RatingLedgerMatchRequest {
  readonly matchId: string;
  readonly rulesetVersion: RatingLedgerRulesetVersion;
  readonly players: {
    readonly a: string;
    readonly b: string;
  };
  readonly outcome: MatchOutcome;
  /** Must be the literal `true`: only explicitly rated duel submissions are journaled. */
  readonly rated: true;
}

/** Per-player audit trail of one processed match, including values before and after. */
export interface RatingLedgerMatchSide {
  readonly playerId: string;
  readonly ratingBefore: number;
  readonly ratingAfter: number;
  /** Integer rating change produced by `./rating`; zero for draws, annulments and a floored loss. */
  readonly delta: number;
  readonly matchesPlayedBefore: number;
  readonly matchesPlayedAfter: number;
  /** Tier after the match, as returned by `calculateRatedMatch`. */
  readonly tier: RatingTier;
}

/** Immutable audit record of one processed match. Contains no timestamps or random data. */
export interface RatingLedgerMatchRecord {
  readonly matchId: string;
  readonly rulesetVersion: RatingLedgerRulesetVersion;
  readonly playerA: string;
  readonly playerB: string;
  readonly outcome: MatchOutcome;
  /** Mirrors `RatingMatchResult.rated`: true only for decisive `A`/`B` results. */
  readonly ratingApplied: boolean;
  readonly a: RatingLedgerMatchSide;
  readonly b: RatingLedgerMatchSide;
}

/** Plain JSON-serializable ledger snapshot. Treat every instance as immutable. */
export interface RatingLedgerState {
  readonly version: typeof RATING_LEDGER_VERSION;
  readonly players: Readonly<Record<string, RatingLedgerPlayer>>;
  readonly matches: Readonly<Record<string, RatingLedgerMatchRecord>>;
}

export type RatingLedgerRejectionReason =
  | 'invalid_state'
  | 'invalid_request'
  | 'not_rated'
  | 'invalid_match_id'
  | 'invalid_ruleset_version'
  | 'invalid_player_id'
  | 'invalid_outcome'
  | 'same_player'
  | 'conflict'
  | 'unknown_player';

export type RatingLedgerRegisterRejectionReason = 'invalid_state' | 'invalid_player_id';

export type RatingLedgerRegisterResult =
  | {
      readonly ok: true;
      /** True when the player was added; false for an idempotent repeat registration. */
      readonly created: boolean;
      readonly state: RatingLedgerState;
      readonly player: RatingLedgerPlayer;
    }
  | {
      readonly ok: false;
      readonly reason: RatingLedgerRegisterRejectionReason;
      /** The unchanged input state. */
      readonly state: RatingLedgerState;
      readonly message: string;
    };

export interface RatingLedgerAppliedResult {
  readonly ok: true;
  /** A new journal record was written; see `record.ratingApplied` for whether Elo changed. */
  readonly applied: true;
  readonly state: RatingLedgerState;
  readonly record: RatingLedgerMatchRecord;
}

export interface RatingLedgerDuplicateResult {
  readonly ok: true;
  /** The identical match was already journaled; the state object is unchanged. */
  readonly applied: false;
  readonly reason: 'duplicate';
  readonly state: RatingLedgerState;
  /** The previously recorded audit entry. */
  readonly record: RatingLedgerMatchRecord;
}

export interface RatingLedgerRejectedResult {
  readonly ok: false;
  readonly reason: RatingLedgerRejectionReason;
  /** The unchanged input state. */
  readonly state: RatingLedgerState;
  readonly message: string;
}

export type RatingLedgerApplyResult =
  RatingLedgerAppliedResult | RatingLedgerDuplicateResult | RatingLedgerRejectedResult;

type RequestValidation =
  | {
      readonly ok: true;
      readonly value: {
        readonly matchId: string;
        readonly rulesetVersion: RatingLedgerRulesetVersion;
        readonly playerA: string;
        readonly playerB: string;
        readonly outcome: MatchOutcome;
      };
    }
  | { readonly ok: false; readonly reason: RatingLedgerRejectionReason; readonly message: string };

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isSafeId(value: unknown): boolean {
  return (
    typeof value === 'string' &&
    value.length <= MAX_ID_LENGTH &&
    SAFE_ID_PATTERN.test(value) &&
    !RESERVED_KEYS.has(value)
  );
}

function hasControlCharacter(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

/** Returns the canonical ruleset version, or null when the value is invalid. `-0` becomes `0`. */
function normalizeRulesetVersion(value: unknown): RatingLedgerRulesetVersion | null {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return null;
    return value === 0 ? 0 : value;
  }
  if (typeof value !== 'string') return null;
  if (value.length === 0 || value.length > MAX_RULESET_VERSION_LENGTH) return null;
  if (value.trim() !== value) return null;
  if (hasControlCharacter(value)) return null;
  return value;
}

function isMatchOutcome(value: unknown): value is MatchOutcome {
  return value === 'A' || value === 'B' || value === 'draw' || value === 'annulled';
}

function isRatingValue(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= RATING_FLOOR;
}

function isMatchCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function playerRecordProblem(value: unknown): string | null {
  if (!isPlainRecord(value)) return 'expected a player record';
  if (!isRatingValue(value.rating)) return `rating must be a finite number >= ${RATING_FLOOR}`;
  if (!isMatchCount(value.matchesPlayed)) return 'matchesPlayed must be a non-negative safe integer';
  return null;
}

function matchSideProblem(value: unknown, playerId: string): string | null {
  if (!isPlainRecord(value)) return 'expected a side record';
  if (value.playerId !== playerId) return 'playerId must match the match record';
  if (!isRatingValue(value.ratingBefore) || !isRatingValue(value.ratingAfter)) {
    return `ratingBefore/ratingAfter must be finite numbers >= ${RATING_FLOOR}`;
  }
  if (typeof value.delta !== 'number' || !Number.isSafeInteger(value.delta)) {
    return 'delta must be a safe integer';
  }
  if (!isMatchCount(value.matchesPlayedBefore) || !isMatchCount(value.matchesPlayedAfter)) {
    return 'matchesPlayed must be non-negative safe integers';
  }
  if (!isPlainRecord(value.tier) || typeof value.tier.id !== 'string') {
    return 'tier must be an object with an id';
  }
  return null;
}

function matchRecordProblem(
  matchId: string,
  value: unknown,
  players: Readonly<Record<string, unknown>>,
): string | null {
  if (!isPlainRecord(value)) return 'expected a match record';
  if (value.matchId !== matchId) return 'matchId must equal its key';
  if (normalizeRulesetVersion(value.rulesetVersion) === null) return 'invalid rulesetVersion';
  const playerA = value.playerA;
  const playerB = value.playerB;
  if (typeof playerA !== 'string' || !isSafeId(playerA)) return 'invalid player id';
  if (typeof playerB !== 'string' || !isSafeId(playerB)) return 'invalid player id';
  if (playerA === playerB) return 'players must be distinct';
  if (!Object.hasOwn(players, playerA) || !Object.hasOwn(players, playerB)) {
    return 'references an unregistered player';
  }
  if (!isMatchOutcome(value.outcome)) return 'invalid outcome';
  const decisive = value.outcome === 'A' || value.outcome === 'B';
  if (value.ratingApplied !== decisive) return 'ratingApplied must mirror the outcome';
  const problemA = matchSideProblem(value.a, playerA);
  if (problemA !== null) return `a: ${problemA}`;
  const problemB = matchSideProblem(value.b, playerB);
  if (problemB !== null) return `b: ${problemB}`;
  return null;
}

/** Validates the whole persisted snapshot; returns the first problem or null when valid. */
function validateState(value: unknown): string | null {
  if (!isPlainRecord(value)) return 'state: expected an object';
  if (value.version !== RATING_LEDGER_VERSION) {
    return `state.version: expected schema version ${RATING_LEDGER_VERSION}`;
  }
  const players = value.players;
  const matches = value.matches;
  if (!isPlainRecord(players)) return 'state.players: expected a record';
  if (!isPlainRecord(matches)) return 'state.matches: expected a record';

  for (const [playerId, player] of Object.entries(players)) {
    if (!isSafeId(playerId)) return `state.players: unsafe player id "${playerId}"`;
    const problem = playerRecordProblem(player);
    if (problem !== null) return `state.players.${playerId}: ${problem}`;
  }
  for (const [matchId, record] of Object.entries(matches)) {
    if (!isSafeId(matchId)) return `state.matches: unsafe match id "${matchId}"`;
    const problem = matchRecordProblem(matchId, record, players);
    if (problem !== null) return `state.matches.${matchId}: ${problem}`;
  }
  return null;
}

function invalidRequest(reason: RatingLedgerRejectionReason, message: string): RequestValidation {
  return { ok: false, reason, message };
}

function validateRequest(request: unknown): RequestValidation {
  if (!isPlainRecord(request)) return invalidRequest('invalid_request', 'request: expected an object');
  for (const key of Object.keys(request)) {
    if (!REQUEST_KEYS.has(key)) {
      return invalidRequest('invalid_request', `request.${key}: unexpected field`);
    }
  }
  if (request.rated !== true) {
    return invalidRequest(
      'not_rated',
      'request.rated: only rated duels explicitly marked with rated: true may enter the ledger',
    );
  }

  const matchId = request.matchId;
  if (typeof matchId !== 'string' || !isSafeId(matchId)) {
    return invalidRequest(
      'invalid_match_id',
      `request.matchId: expected 1..${MAX_ID_LENGTH} safe ASCII characters`,
    );
  }
  const rulesetVersion = normalizeRulesetVersion(request.rulesetVersion);
  if (rulesetVersion === null) {
    return invalidRequest(
      'invalid_ruleset_version',
      `request.rulesetVersion: expected a finite number or a non-empty string of at most ${MAX_RULESET_VERSION_LENGTH} characters without padding or control characters`,
    );
  }

  const players = request.players;
  if (!isPlainRecord(players)) {
    return invalidRequest('invalid_player_id', 'request.players: expected an object with a and b');
  }
  for (const key of Object.keys(players)) {
    if (key !== 'a' && key !== 'b') {
      return invalidRequest('invalid_request', `request.players.${key}: unexpected field`);
    }
  }
  const playerA = players.a;
  const playerB = players.b;
  if (typeof playerA !== 'string' || !isSafeId(playerA)) {
    return invalidRequest('invalid_player_id', 'request.players.a: expected a safe player id');
  }
  if (typeof playerB !== 'string' || !isSafeId(playerB)) {
    return invalidRequest('invalid_player_id', 'request.players.b: expected a safe player id');
  }

  const outcome = request.outcome;
  if (!isMatchOutcome(outcome)) {
    return invalidRequest('invalid_outcome', 'request.outcome: expected "A", "B", "draw" or "annulled"');
  }
  if (playerA === playerB) {
    return invalidRequest('same_player', 'request.players: a and b must be different players');
  }
  return { ok: true, value: { matchId, rulesetVersion, playerA, playerB, outcome } };
}

function getOwnPlayer(
  players: Readonly<Record<string, RatingLedgerPlayer>>,
  playerId: string,
): RatingLedgerPlayer | null {
  if (!Object.hasOwn(players, playerId)) return null;
  return players[playerId] ?? null;
}

function getOwnMatch(
  matches: Readonly<Record<string, RatingLedgerMatchRecord>>,
  matchId: string,
): RatingLedgerMatchRecord | null {
  if (!Object.hasOwn(matches, matchId)) return null;
  return matches[matchId] ?? null;
}

function buildMatchSide(
  playerId: string,
  before: RatingLedgerPlayer,
  change: RatingChange,
): RatingLedgerMatchSide {
  return Object.freeze({
    playerId,
    ratingBefore: before.rating,
    ratingAfter: change.rating,
    delta: change.delta,
    matchesPlayedBefore: before.matchesPlayed,
    matchesPlayedAfter: change.matchesPlayed,
    tier: change.tier,
  });
}

function freezePlayer(player: RatingLedgerPlayer): RatingLedgerPlayer {
  if (Object.isFrozen(player)) return player;
  return Object.freeze({ rating: player.rating, matchesPlayed: player.matchesPlayed });
}

function freezeTier(tier: RatingTier): RatingTier {
  if (Object.isFrozen(tier)) return tier;
  return Object.freeze({
    id: tier.id,
    name: tier.name,
    minRating: tier.minRating,
    maxRating: tier.maxRating,
  });
}

function isFrozenSide(side: RatingLedgerMatchSide): boolean {
  return Object.isFrozen(side) && Object.isFrozen(side.tier);
}

function freezeSide(side: RatingLedgerMatchSide): RatingLedgerMatchSide {
  if (isFrozenSide(side)) return side;
  return Object.freeze({
    playerId: side.playerId,
    ratingBefore: side.ratingBefore,
    ratingAfter: side.ratingAfter,
    delta: side.delta,
    matchesPlayedBefore: side.matchesPlayedBefore,
    matchesPlayedAfter: side.matchesPlayedAfter,
    tier: freezeTier(side.tier),
  });
}

function freezeMatchRecord(record: RatingLedgerMatchRecord): RatingLedgerMatchRecord {
  if (Object.isFrozen(record) && isFrozenSide(record.a) && isFrozenSide(record.b)) return record;
  return Object.freeze({
    matchId: record.matchId,
    rulesetVersion: record.rulesetVersion,
    playerA: record.playerA,
    playerB: record.playerB,
    outcome: record.outcome,
    ratingApplied: record.ratingApplied,
    a: freezeSide(record.a),
    b: freezeSide(record.b),
  });
}

/** Copies unfrozen entries into frozen records so new states never alias mutable input data. */
function freezePlayers(
  players: Readonly<Record<string, RatingLedgerPlayer>>,
): Readonly<Record<string, RatingLedgerPlayer>> {
  const frozen: Record<string, RatingLedgerPlayer> = {};
  for (const [playerId, player] of Object.entries(players)) {
    frozen[playerId] = freezePlayer(player);
  }
  return Object.freeze(frozen);
}

/** Copies unfrozen entries into frozen records so new states never alias mutable input data. */
function freezeMatches(
  matches: Readonly<Record<string, RatingLedgerMatchRecord>>,
): Readonly<Record<string, RatingLedgerMatchRecord>> {
  const frozen: Record<string, RatingLedgerMatchRecord> = {};
  for (const [matchId, record] of Object.entries(matches)) {
    frozen[matchId] = freezeMatchRecord(record);
  }
  return Object.freeze(frozen);
}

/** Creates an empty versioned ledger with freshly frozen containers. */
export function createRatingLedger(): RatingLedgerState {
  return Object.freeze({
    version: RATING_LEDGER_VERSION,
    players: Object.freeze({}),
    matches: Object.freeze({}),
  });
}

/**
 * Returns the stored rating snapshot of a registered player, or null when the
 * id is unsafe or absent. Lookups only consider own properties of `players`.
 */
export function getRating(state: RatingLedgerState, playerId: string): RatingLedgerPlayer | null {
  if (!isSafeId(playerId)) return null;
  return getOwnPlayer(state.players, playerId);
}

/** Returns the stored audit record of a processed match, or null when the id is unsafe or absent. */
export function getMatch(state: RatingLedgerState, matchId: string): RatingLedgerMatchRecord | null {
  if (!isSafeId(matchId)) return null;
  return getOwnMatch(state.matches, matchId);
}

/**
 * Registers a player at `RATING_START` with zero rated matches. Re-registering
 * an existing player is idempotent: it returns the same state object and the
 * current rating snapshot without resetting anything. Invalid ids and invalid
 * state snapshots produce typed refusals with the input state unchanged.
 */
export function registerPlayer(state: RatingLedgerState, playerId: string): RatingLedgerRegisterResult {
  const stateProblem = validateState(state);
  if (stateProblem !== null) {
    return { ok: false, reason: 'invalid_state', state, message: stateProblem };
  }
  if (!isSafeId(playerId)) {
    return {
      ok: false,
      reason: 'invalid_player_id',
      state,
      message: `playerId: expected 1..${MAX_ID_LENGTH} safe ASCII characters and not a reserved key`,
    };
  }

  const existing = getOwnPlayer(state.players, playerId);
  if (existing !== null) {
    return { ok: true, created: false, state, player: existing };
  }

  const player: RatingLedgerPlayer = Object.freeze({ rating: RATING_START, matchesPlayed: 0 });
  const players = Object.freeze({ ...freezePlayers(state.players), [playerId]: player });
  const nextState: RatingLedgerState = Object.freeze({
    version: RATING_LEDGER_VERSION,
    players,
    matches: freezeMatches(state.matches),
  });
  return { ok: true, created: true, state: nextState, player };
}

/**
 * Journals one rated duel submission and, for a decisive outcome, applies the
 * Elo result computed by `./rating` to both registered players in a single new
 * state. See the module documentation for validation order, idempotency,
 * conflict handling and draw/annulment semantics. Never mutates `state` or
 * `request`; returns a typed result instead of throwing for bad input or state.
 */
export function applyRatedMatch(
  state: RatingLedgerState,
  request: RatingLedgerMatchRequest,
): RatingLedgerApplyResult {
  const stateProblem = validateState(state);
  if (stateProblem !== null) {
    return { ok: false, reason: 'invalid_state', state, message: stateProblem };
  }

  const validation = validateRequest(request);
  if (!validation.ok) {
    return { ok: false, reason: validation.reason, state, message: validation.message };
  }
  const { matchId, rulesetVersion, playerA, playerB, outcome } = validation.value;

  const existing = getOwnMatch(state.matches, matchId);
  if (existing !== null) {
    const sameContent =
      existing.matchId === matchId &&
      existing.rulesetVersion === rulesetVersion &&
      existing.playerA === playerA &&
      existing.playerB === playerB &&
      existing.outcome === outcome;
    if (sameContent) {
      return { ok: true, applied: false, reason: 'duplicate', state, record: existing };
    }
    return {
      ok: false,
      reason: 'conflict',
      state,
      message: `matchId "${matchId}" is already recorded with different content`,
    };
  }

  const beforeA = getOwnPlayer(state.players, playerA);
  const beforeB = getOwnPlayer(state.players, playerB);
  if (beforeA === null || beforeB === null) {
    const missingSlot = beforeA === null ? 'a' : 'b';
    const missingId = beforeA === null ? playerA : playerB;
    return {
      ok: false,
      reason: 'unknown_player',
      state,
      message: `request.players.${missingSlot}: player "${missingId}" is not registered`,
    };
  }

  let result: RatingMatchResult;
  try {
    const input: RatingMatchInput = { a: beforeA, b: beforeB, outcome };
    result = calculateRatedMatch(input);
  } catch (error) {
    if (error instanceof RatingValidationError) {
      return { ok: false, reason: 'invalid_state', state, message: `state: ${error.message}` };
    }
    throw error;
  }

  const record: RatingLedgerMatchRecord = Object.freeze({
    matchId,
    rulesetVersion,
    playerA,
    playerB,
    outcome: result.outcome,
    ratingApplied: result.rated,
    a: buildMatchSide(playerA, beforeA, result.a),
    b: buildMatchSide(playerB, beforeB, result.b),
  });
  const afterA: RatingLedgerPlayer = Object.freeze({
    rating: result.a.rating,
    matchesPlayed: result.a.matchesPlayed,
  });
  const afterB: RatingLedgerPlayer = Object.freeze({
    rating: result.b.rating,
    matchesPlayed: result.b.matchesPlayed,
  });
  const players = Object.freeze({
    ...freezePlayers(state.players),
    [playerA]: afterA,
    [playerB]: afterB,
  });
  const matches = Object.freeze({ ...freezeMatches(state.matches), [matchId]: record });
  const nextState: RatingLedgerState = Object.freeze({
    version: RATING_LEDGER_VERSION,
    players,
    matches,
  });
  return { ok: true, applied: true, state: nextState, record };
}
