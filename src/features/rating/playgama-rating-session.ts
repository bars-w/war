/**
 * Pure domain session for the separate Playgama personal rating ladder.
 *
 * No SDK, DOM, network, renderer, clock or randomness is imported here. The
 * adapter supplies two ports: Bridge Storage persistence and Playgama SaaS
 * Leaderboards publication.
 *
 * Trust boundary:
 * - `startMatch` accepts the remote player's rating/counters from
 *   `playerProperties` as a trusted input. The local side of that snapshot must
 *   match the saved personal state. There is no cryptographic authentication of
 *   who the opponent is or what rating they claimed.
 * - `completeMatch` requires the input's starting players to equal the pending
 *   snapshot saved on this device, then checks the host proposal with
 *   `verifyRatedMatchProposal`. The host still chooses the outcome and can
 *   fabricate a mutually consistent result; this is a client-trusted ladder,
 *   not an authoritative server rating.
 *
 * Durability and delivery model:
 * - Every transition is written as one complete plain-JSON snapshot. Memory is
 *   updated only after `storage.save` resolves. A rejected save leaves both
 *   memory and storage on the previous state.
 * - A pending match is saved before play and cleared in the same snapshot that
 *   commits its result. `settlePendingOnLoad` must be called after opening a
 *   restored session with a pending match; it applies at most one forfeit.
 * - After the local result is saved, only the local perspective's non-zero
 *   delta is submitted to the optional leaderboard. There is no automatic
 *   retry and no durable outbox: a rejected submission returns
 *   `leaderboard-failed` with the local rating already committed. Repeating
 *   the same match id is a duplicate no-op and never resubmits.
 * - Playgama's Sum leaderboard is not idempotent by `matchId`. A failure can
 *   leave it unknown whether the platform applied the delta (for example, the
 *   request reached the server but the acknowledgement was lost). Automatically
 *   retrying could therefore double-count. This session deliberately chooses
 *   at-most-once automatic submission and exposes the error instead. A crash
 *   after the local save but before/during submission can leave the personal
 *   rating and the public Sum table out of sync; reconciling that needs an
 *   explicit future policy, not a blind retry here.
 * - A forfeit is applied only when a client runs again. If the client never
 *   launches again, the platform cannot apply its loss without a server.
 */

import type {
  MatchOutcome,
  PlayerSlot,
  RatingMatchInput,
  RatingMatchResult,
  RatingPlayer,
  RatingProposal,
} from './rating';
import { RATING_FLOOR, RATING_START, calculateRatedMatch, verifyRatedMatchProposal } from './rating';

/** Version of the plain-JSON snapshot schema. */
export const PLAYGAMA_RATING_SNAPSHOT_VERSION = 1 as const;
/** Suggested Bridge Storage key; the adapter owns the actual key/value calls. */
export const PLAYGAMA_RATING_STORAGE_KEY = 'sector07.playgamaRating.v1';
/** Playgama SaaS Leaderboards id configured in Sum mode. */
export const PLAYGAMA_DUEL_LEADERBOARD_ID = 'duel_rating_net';

/**
 * Persistence port for the personal rating snapshot (Bridge Storage in the
 * real adapter). `load` resolves the stored JSON text or `null` when the key is
 * absent. `save` resolves only after the platform confirms the write and
 * rejects otherwise. The adapter should store one string under
 * `PLAYGAMA_RATING_STORAGE_KEY`.
 */
export interface PlaygamaRatingStorage {
  load(): Promise<string | null>;
  save(json: string): Promise<void>;
}

/**
 * Publication port for the public Sum leaderboard. `submitDelta` should call
 * `leaderboards.setScore(PLAYGAMA_DUEL_LEADERBOARD_ID, delta)`; `matchId` is
 * supplied for adapter logging/correlation only because the SaaS Sum API does
 * not use it for deduplication. A resolved promise means the SDK acknowledged
 * the call, not that the backend can prove exactly-once delivery.
 *
 * `isAvailable` is optional. Returning `false` hides/disables public table
 * actions while the personal ladder keeps working. Omitting the whole port has
 * the same effect for publication.
 */
export interface PlaygamaLeaderboard {
  isAvailable?(): boolean | Promise<boolean>;
  submitDelta(delta: number, matchId: string): Promise<void>;
}

/**
 * Snapshot of an unfinished rated match, persisted before gameplay. `a` and `b`
 * are the starting values for slots A and B; `perspective` is this device's
 * side. These values are the anchor for both completion and forfeit.
 */
export interface PlaygamaPendingRatedMatch {
  readonly matchId: string;
  readonly perspective: PlayerSlot;
  readonly a: RatingPlayer;
  readonly b: RatingPlayer;
}

/**
 * Complete serializable personal state. Contains only plain JSON values:
 * numbers, strings, null, arrays and objects. `processedMatchIds` retains every
 * completed/forfeited/annulled match id so late replays stay duplicates even
 * after newer matches; `lastRatedMatchId` mirrors its tail for the protocol.
 */
export interface PlaygamaRatingSnapshot {
  readonly version: typeof PLAYGAMA_RATING_SNAPSHOT_VERSION;
  readonly rating: number;
  readonly matchesPlayed: number;
  readonly lastRatedMatchId: string | null;
  readonly processedMatchIds: readonly string[];
  readonly pendingRatedMatch: PlaygamaPendingRatedMatch | null;
}

export type PlaygamaRatingErrorCode =
  'storage-load-failed' | 'invalid-saved-state' | 'storage-save-failed' | 'leaderboard-failed';

/** Serializable typed error surfaced to the caller. */
export interface PlaygamaRatingError {
  readonly code: PlaygamaRatingErrorCode;
  readonly message: string;
}

/** Injected infrastructure ports. Omit `leaderboard` to run local-rating only. */
export interface PlaygamaRatingSessionDependencies {
  readonly storage: PlaygamaRatingStorage;
  readonly leaderboard?: PlaygamaLeaderboard | null;
}

export type PlaygamaOpenSessionResult =
  | { readonly ok: true; readonly session: PlaygamaRatingSession }
  | { readonly ok: false; readonly error: PlaygamaRatingError };

export interface PlaygamaStartMatchRequest {
  readonly matchId: string;
  readonly perspective: PlayerSlot;
  readonly a: RatingPlayer;
  readonly b: RatingPlayer;
}

export interface PlaygamaCompleteMatchRequest {
  readonly matchId: string;
  readonly perspective: PlayerSlot;
  readonly input: RatingMatchInput;
  readonly proposal: RatingProposal;
}

export interface PlaygamaForfeitMatchRequest {
  readonly matchId: string;
  readonly perspective: PlayerSlot;
}

export type PlaygamaStartRejectionReason =
  'invalid-request' | 'pending-match-exists' | 'duplicate-match-id' | 'local-snapshot-mismatch';

export type PlaygamaCompletionRejectionReason =
  | 'invalid-request'
  | 'match-not-pending'
  | 'perspective-mismatch'
  | 'verification-failed'
  | 'starting-snapshot-mismatch'
  | 'local-state-mismatch';

export type PlaygamaForfeitRejectionReason =
  'invalid-request' | 'match-not-pending' | 'perspective-mismatch' | 'local-state-mismatch';

export type PlaygamaSettleRejectionReason = 'local-state-mismatch';

/** Typed refusal: state, storage and leaderboard were left untouched. */
export interface PlaygamaRejectedResult<Reason extends string> {
  readonly status: 'rejected';
  readonly snapshot: PlaygamaRatingSnapshot;
  readonly reason: Reason;
  readonly message: string;
  /** Present for `verification-failed`; contains the deterministic formula errors. */
  readonly errors?: readonly string[];
}

/** Fields shared by every settlement that persisted a local result. */
export interface PlaygamaSettlementSummary {
  readonly snapshot: PlaygamaRatingSnapshot;
  readonly matchId: string;
  readonly perspective: PlayerSlot;
  /** Winner slot, or `draw` / `annulled`. */
  readonly outcome: MatchOutcome;
  /** False only for a draw or annulment. */
  readonly rated: boolean;
  /** The local perspective's integer Elo delta. */
  readonly delta: number;
  readonly newRating: number;
  /** New local rated-match counter (unchanged for draw/annulment). */
  readonly matchesPlayed: number;
}

export type PlaygamaLeaderboardOutcome = 'submitted' | 'skipped' | 'unavailable';

/** Local result committed and persisted; publication did not fail. */
export interface PlaygamaAppliedResult extends PlaygamaSettlementSummary {
  readonly status: 'applied';
  /**
   * `submitted`: SDK acknowledged `submitDelta`.
   * `skipped`: draw/annulment, zero delta, or no leaderboard configured.
   * `unavailable`: `isAvailable()` returned false.
   */
  readonly leaderboard: PlaygamaLeaderboardOutcome;
}

/**
 * Local result committed and persisted, but `submitDelta` rejected or the
 * availability check threw. This is not retried automatically and a duplicate
 * of the same match id stays a no-op.
 */
export interface PlaygamaLeaderboardFailedResult extends PlaygamaSettlementSummary {
  readonly status: 'leaderboard-failed';
  readonly error: PlaygamaRatingError;
}

/** Storage rejected the write: memory and persisted state are unchanged. */
export interface PlaygamaStorageFailedResult {
  readonly status: 'storage-failed';
  readonly snapshot: PlaygamaRatingSnapshot;
  readonly error: PlaygamaRatingError;
}

/** The match id was already processed; nothing was changed or submitted. */
export interface PlaygamaDuplicateResult {
  readonly status: 'duplicate';
  readonly snapshot: PlaygamaRatingSnapshot;
  readonly matchId: string;
}

export interface PlaygamaStartedResult {
  readonly status: 'started';
  readonly snapshot: PlaygamaRatingSnapshot;
  readonly pendingRatedMatch: PlaygamaPendingRatedMatch;
}

export type PlaygamaStartMatchResult =
  PlaygamaStartedResult | PlaygamaRejectedResult<PlaygamaStartRejectionReason> | PlaygamaStorageFailedResult;

export type PlaygamaCompleteMatchResult =
  | PlaygamaAppliedResult
  | PlaygamaLeaderboardFailedResult
  | PlaygamaStorageFailedResult
  | PlaygamaDuplicateResult
  | PlaygamaRejectedResult<PlaygamaCompletionRejectionReason>;

export type PlaygamaForfeitMatchResult =
  | PlaygamaAppliedResult
  | PlaygamaLeaderboardFailedResult
  | PlaygamaStorageFailedResult
  | PlaygamaDuplicateResult
  | PlaygamaRejectedResult<PlaygamaForfeitRejectionReason>;

export type PlaygamaSettlePendingResult =
  | PlaygamaAppliedResult
  | PlaygamaLeaderboardFailedResult
  | PlaygamaStorageFailedResult
  | PlaygamaRejectedResult<PlaygamaSettleRejectionReason>
  | { readonly status: 'nothing-pending'; readonly snapshot: PlaygamaRatingSnapshot };

type PlaygamaSettlementAttemptResult =
  | PlaygamaAppliedResult
  | PlaygamaLeaderboardFailedResult
  | PlaygamaStorageFailedResult
  | PlaygamaRejectedResult<PlaygamaSettleRejectionReason>;

interface SnapshotFields {
  readonly version: typeof PLAYGAMA_RATING_SNAPSHOT_VERSION;
  readonly rating: number;
  readonly matchesPlayed: number;
  readonly lastRatedMatchId: string | null;
  readonly processedMatchIds: readonly string[];
  readonly pendingRatedMatch: PlaygamaPendingRatedMatch | null;
}

interface MatchEnvelope {
  readonly matchId: string;
  readonly perspective: PlayerSlot;
}

type ParseResult<T> =
  { readonly ok: true; readonly value: T } | { readonly ok: false; readonly message: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function describeFailure(error: unknown): string {
  if (error instanceof Error && error.message.trim().length > 0) return error.message;
  if (typeof error === 'string' && error.trim().length > 0) return error;
  return 'unknown error';
}

function readMatchId(value: unknown, path: string, issues: string[]): string | null {
  if (!isNonEmptyString(value)) {
    issues.push(`${path}: expected a non-empty string`);
    return null;
  }
  return value;
}

function readPerspective(value: unknown, path: string, issues: string[]): PlayerSlot | null {
  if (value !== 'A' && value !== 'B') {
    issues.push(`${path}: expected "A" or "B"`);
    return null;
  }
  return value;
}

function readRating(value: unknown, path: string, issues: string[]): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < RATING_FLOOR) {
    issues.push(`${path}: expected a finite rating of at least ${RATING_FLOOR}`);
    return null;
  }
  return value;
}

function readMatchesPlayed(value: unknown, path: string, issues: string[]): number | null {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    issues.push(`${path}: expected a non-negative safe integer`);
    return null;
  }
  return value;
}

function readPlayer(value: unknown, path: string, issues: string[]): RatingPlayer | null {
  if (!isRecord(value)) {
    issues.push(`${path}: expected an object`);
    return null;
  }
  const rating = readRating(value.rating, `${path}.rating`, issues);
  const matchesPlayed = readMatchesPlayed(value.matchesPlayed, `${path}.matchesPlayed`, issues);
  if (rating === null || matchesPlayed === null) return null;
  return Object.freeze({ rating, matchesPlayed });
}

function readProcessedMatchIds(value: unknown, path: string, issues: string[]): readonly string[] | null {
  if (!Array.isArray(value)) {
    issues.push(`${path}: expected an array`);
    return null;
  }
  const entries: readonly unknown[] = value;
  const ids: string[] = [];
  const seen = new Set<string>();
  for (const [index, entry] of entries.entries()) {
    if (!isNonEmptyString(entry)) {
      issues.push(`${path}[${index}]: expected a non-empty string`);
      continue;
    }
    if (seen.has(entry)) {
      issues.push(`${path}[${index}]: duplicate match id "${entry}"`);
      continue;
    }
    seen.add(entry);
    ids.push(entry);
  }
  return Object.freeze(ids);
}

function readPendingMatch(value: unknown, path: string, issues: string[]): PlaygamaPendingRatedMatch | null {
  if (value === null) return null;
  if (!isRecord(value)) {
    issues.push(`${path}: expected an object or null`);
    return null;
  }
  const matchId = readMatchId(value.matchId, `${path}.matchId`, issues);
  const perspective = readPerspective(value.perspective, `${path}.perspective`, issues);
  const a = readPlayer(value.a, `${path}.a`, issues);
  const b = readPlayer(value.b, `${path}.b`, issues);
  if (matchId === null || perspective === null || a === null || b === null) return null;
  return Object.freeze({ matchId, perspective, a, b });
}

function freezeSnapshot(fields: SnapshotFields): PlaygamaRatingSnapshot {
  return Object.freeze({
    version: fields.version,
    rating: fields.rating,
    matchesPlayed: fields.matchesPlayed,
    lastRatedMatchId: fields.lastRatedMatchId,
    processedMatchIds: Object.freeze([...fields.processedMatchIds]),
    pendingRatedMatch: fields.pendingRatedMatch,
  });
}

/**
 * Creates the initial frozen plain-JSON snapshot: rating 1000, zero matches,
 * no processed ids and no pending match.
 */
export function createInitialPlaygamaRatingSnapshot(): PlaygamaRatingSnapshot {
  return freezeSnapshot({
    version: PLAYGAMA_RATING_SNAPSHOT_VERSION,
    rating: RATING_START,
    matchesPlayed: 0,
    lastRatedMatchId: null,
    processedMatchIds: [],
    pendingRatedMatch: null,
  });
}

function parseRatingSnapshot(value: unknown): ParseResult<PlaygamaRatingSnapshot> {
  if (!isRecord(value)) {
    return { ok: false, message: 'snapshot: expected a plain JSON object' };
  }
  const issues: string[] = [];
  if (value.version !== PLAYGAMA_RATING_SNAPSHOT_VERSION) {
    issues.push(`version: expected ${PLAYGAMA_RATING_SNAPSHOT_VERSION}`);
  }
  const rating = readRating(value.rating, 'rating', issues);
  const matchesPlayed = readMatchesPlayed(value.matchesPlayed, 'matchesPlayed', issues);
  const processedMatchIds = readProcessedMatchIds(value.processedMatchIds, 'processedMatchIds', issues);
  const rawLastId = value.lastRatedMatchId;
  let lastRatedMatchId: string | null = null;
  if (rawLastId !== null) {
    lastRatedMatchId = readMatchId(rawLastId, 'lastRatedMatchId', issues);
  }
  if (processedMatchIds !== null) {
    if (processedMatchIds.length === 0) {
      if (rawLastId !== null) {
        issues.push('lastRatedMatchId: expected null when no match has been processed');
      }
    } else if (rawLastId === null) {
      issues.push('lastRatedMatchId: expected the most recently processed match id');
    } else if (
      lastRatedMatchId !== null &&
      processedMatchIds[processedMatchIds.length - 1] !== lastRatedMatchId
    ) {
      issues.push('lastRatedMatchId: expected the tail of processedMatchIds');
    }
  }
  const pendingRatedMatch = readPendingMatch(value.pendingRatedMatch, 'pendingRatedMatch', issues);
  if (
    pendingRatedMatch !== null &&
    processedMatchIds !== null &&
    processedMatchIds.includes(pendingRatedMatch.matchId)
  ) {
    issues.push('pendingRatedMatch.matchId: must not already be processed');
  }
  if (pendingRatedMatch !== null && rating !== null && matchesPlayed !== null) {
    const local = pendingRatedMatch.perspective === 'A' ? pendingRatedMatch.a : pendingRatedMatch.b;
    if (local.rating !== rating || local.matchesPlayed !== matchesPlayed) {
      issues.push('pendingRatedMatch: local player snapshot must match rating and matchesPlayed');
    }
  }
  if (issues.length > 0 || rating === null || matchesPlayed === null || processedMatchIds === null) {
    return { ok: false, message: issues.join('; ') };
  }
  return {
    ok: true,
    value: freezeSnapshot({
      version: PLAYGAMA_RATING_SNAPSHOT_VERSION,
      rating,
      matchesPlayed,
      lastRatedMatchId,
      processedMatchIds,
      pendingRatedMatch,
    }),
  };
}

function parseStartRequest(request: unknown): ParseResult<PlaygamaStartMatchRequest> {
  if (!isRecord(request)) {
    return { ok: false, message: 'start request: expected an object' };
  }
  const issues: string[] = [];
  const matchId = readMatchId(request.matchId, 'matchId', issues);
  const perspective = readPerspective(request.perspective, 'perspective', issues);
  const a = readPlayer(request.a, 'a', issues);
  const b = readPlayer(request.b, 'b', issues);
  if (issues.length > 0 || matchId === null || perspective === null || a === null || b === null) {
    return { ok: false, message: issues.join('; ') };
  }
  return { ok: true, value: Object.freeze({ matchId, perspective, a, b }) };
}

function parseMatchEnvelope(value: unknown, label: string): ParseResult<MatchEnvelope> {
  if (!isRecord(value)) {
    return { ok: false, message: `${label} request: expected an object` };
  }
  const issues: string[] = [];
  const matchId = readMatchId(value.matchId, 'matchId', issues);
  const perspective = readPerspective(value.perspective, 'perspective', issues);
  if (matchId === null || perspective === null) {
    return { ok: false, message: issues.join('; ') };
  }
  return { ok: true, value: Object.freeze({ matchId, perspective }) };
}

function samePlayer(left: RatingPlayer, right: RatingPlayer): boolean {
  return left.rating === right.rating && left.matchesPlayed === right.matchesPlayed;
}

function forfeitResult(pending: PlaygamaPendingRatedMatch): RatingMatchResult {
  const outcome: MatchOutcome = pending.perspective === 'A' ? 'B' : 'A';
  return calculateRatedMatch({ a: pending.a, b: pending.b, outcome });
}

/**
 * Stateful orchestrator over pure validation, Elo calculations and persistence
 * ports. Obtain an instance with `openPlaygamaRatingSession` (or
 * `PlaygamaRatingSession.open`); the constructor is intentionally private so a
 * session always starts from validated saved state or defaults. Mutating calls
 * on one instance are serialized, so concurrent duplicate completions/forfeits
 * and racing starts cannot double-apply or double-publish.
 */
export class PlaygamaRatingSession {
  private readonly storage: PlaygamaRatingStorage;
  private readonly leaderboard: PlaygamaLeaderboard | null;
  private state: PlaygamaRatingSnapshot;
  private tail: Promise<void> = Promise.resolve();

  private constructor(deps: PlaygamaRatingSessionDependencies, initialState: PlaygamaRatingSnapshot) {
    this.storage = deps.storage;
    this.leaderboard = deps.leaderboard ?? null;
    this.state = initialState;
  }

  /**
   * Loads and validates the personal snapshot. Missing storage (`null`) yields
   * defaults; unreadable storage or corrupt JSON/schema returns a typed error
   * and never overwrites the save. This method does not settle a pending match;
   * call `session.settlePendingOnLoad()` once startup decides to enforce it.
   */
  static async open(deps: PlaygamaRatingSessionDependencies): Promise<PlaygamaOpenSessionResult> {
    let loaded: unknown;
    try {
      loaded = await deps.storage.load();
    } catch (error) {
      return {
        ok: false,
        error: {
          code: 'storage-load-failed',
          message: `Playgama rating storage load failed: ${describeFailure(error)}`,
        },
      };
    }
    if (loaded === null || loaded === undefined) {
      return { ok: true, session: new PlaygamaRatingSession(deps, createInitialPlaygamaRatingSnapshot()) };
    }
    if (typeof loaded !== 'string') {
      return {
        ok: false,
        error: {
          code: 'invalid-saved-state',
          message: 'Invalid stored Playgama rating snapshot: expected JSON text or null',
        },
      };
    }
    let decoded: unknown;
    try {
      decoded = JSON.parse(loaded) as unknown;
    } catch {
      return {
        ok: false,
        error: {
          code: 'invalid-saved-state',
          message: 'Invalid stored Playgama rating snapshot: malformed JSON',
        },
      };
    }
    const parsed = parseRatingSnapshot(decoded);
    if (!parsed.ok) {
      return {
        ok: false,
        error: {
          code: 'invalid-saved-state',
          message: `Invalid stored Playgama rating snapshot: ${parsed.message}`,
        },
      };
    }
    return { ok: true, session: new PlaygamaRatingSession(deps, parsed.value) };
  }

  /** Current immutable plain-JSON snapshot. */
  snapshot(): PlaygamaRatingSnapshot {
    return this.state;
  }

  /**
   * Validates the starting snapshot and persists it as `pendingRatedMatch`
   * before gameplay begins. Does not change rating, counters or last match id.
   * Rejects while another pending match exists, for an already processed match
   * id, or when the local side disagrees with saved personal state. On save
   * failure the previous state remains current.
   */
  startMatch(request: PlaygamaStartMatchRequest): Promise<PlaygamaStartMatchResult> {
    return this.enqueue(() => this.runStartMatch(request));
  }

  private async runStartMatch(request: PlaygamaStartMatchRequest): Promise<PlaygamaStartMatchResult> {
    const parsed = parseStartRequest(request);
    if (!parsed.ok) {
      return { status: 'rejected', snapshot: this.state, reason: 'invalid-request', message: parsed.message };
    }
    const { matchId, perspective, a, b } = parsed.value;
    const pending = this.state.pendingRatedMatch;
    if (pending !== null) {
      return {
        status: 'rejected',
        snapshot: this.state,
        reason: 'pending-match-exists',
        message: `A rated match is already pending: "${pending.matchId}"`,
      };
    }
    if (this.isProcessed(matchId)) {
      return {
        status: 'rejected',
        snapshot: this.state,
        reason: 'duplicate-match-id',
        message: `Match "${matchId}" has already been processed`,
      };
    }
    const local = perspective === 'A' ? a : b;
    if (local.rating !== this.state.rating || local.matchesPlayed !== this.state.matchesPlayed) {
      return {
        status: 'rejected',
        snapshot: this.state,
        reason: 'local-snapshot-mismatch',
        message:
          `Local start snapshot (${local.rating}, ${local.matchesPlayed} matches) does not match ` +
          `saved personal state (${this.state.rating}, ${this.state.matchesPlayed} matches)`,
      };
    }
    const pendingRatedMatch: PlaygamaPendingRatedMatch = Object.freeze({ matchId, perspective, a, b });
    const candidate = freezeSnapshot({
      version: PLAYGAMA_RATING_SNAPSHOT_VERSION,
      rating: this.state.rating,
      matchesPlayed: this.state.matchesPlayed,
      lastRatedMatchId: this.state.lastRatedMatchId,
      processedMatchIds: this.state.processedMatchIds,
      pendingRatedMatch,
    });
    const saveError = await this.save(candidate);
    if (saveError !== null) return { status: 'storage-failed', snapshot: this.state, error: saveError };
    this.state = candidate;
    return { status: 'started', snapshot: candidate, pendingRatedMatch };
  }

  /**
   * Verifies the host input/proposal against the frozen pending snapshot and
   * commits only the local perspective's verified delta and counter. A draw or
   * annulment commits zero delta, leaves counters unchanged, clears pending and
   * marks the id processed without calling the leaderboard.
   *
   * Any processed id returns `duplicate` before touching state or ports.
   * Verified decisive non-zero deltas are published after the local save; a
   * publisher failure returns `leaderboard-failed` with the local rating
   * already committed and is not retried automatically.
   */
  completeMatch(request: PlaygamaCompleteMatchRequest): Promise<PlaygamaCompleteMatchResult> {
    return this.enqueue(() => this.runCompleteMatch(request));
  }

  private async runCompleteMatch(
    request: PlaygamaCompleteMatchRequest,
  ): Promise<PlaygamaCompleteMatchResult> {
    const parsed = parseMatchEnvelope(request, 'complete');
    if (!parsed.ok) return this.rejectCompletion('invalid-request', parsed.message);
    const { matchId, perspective } = parsed.value;
    if (this.isProcessed(matchId)) {
      return { status: 'duplicate', snapshot: this.state, matchId };
    }
    const pending = this.state.pendingRatedMatch;
    if (pending === null || pending.matchId !== matchId) {
      return this.rejectCompletion('match-not-pending', `No pending rated match with id "${matchId}"`);
    }
    if (perspective !== pending.perspective) {
      return this.rejectCompletion(
        'perspective-mismatch',
        `Pending match "${matchId}" belongs to perspective ${pending.perspective}`,
      );
    }
    const verdict = verifyRatedMatchProposal(request.input, request.proposal);
    if (!verdict.ok) {
      return this.rejectCompletion(
        'verification-failed',
        'The rating proposal does not match the deterministic Elo result',
        verdict.errors,
      );
    }
    const input = request.input;
    if (!samePlayer(input.a, pending.a) || !samePlayer(input.b, pending.b)) {
      return this.rejectCompletion(
        'starting-snapshot-mismatch',
        `The completion start snapshot does not match the saved pending match "${matchId}"`,
      );
    }
    return this.applyVerifiedResult(matchId, perspective, verdict.result);
  }

  /**
   * Voluntary exit after the start: applies a loss for the local perspective
   * from the persisted pending snapshot, saves, then publishes the local delta.
   * Repeating the same processed id returns `duplicate` and never penalizes
   * twice. A later winning completion for that id is also a duplicate no-op.
   */
  forfeitMatch(request: PlaygamaForfeitMatchRequest): Promise<PlaygamaForfeitMatchResult> {
    return this.enqueue(() => this.runForfeitMatch(request));
  }

  private async runForfeitMatch(request: PlaygamaForfeitMatchRequest): Promise<PlaygamaForfeitMatchResult> {
    const parsed = parseMatchEnvelope(request, 'forfeit');
    if (!parsed.ok) {
      return { status: 'rejected', snapshot: this.state, reason: 'invalid-request', message: parsed.message };
    }
    const { matchId, perspective } = parsed.value;
    if (this.isProcessed(matchId)) {
      return { status: 'duplicate', snapshot: this.state, matchId };
    }
    const pending = this.state.pendingRatedMatch;
    if (pending === null || pending.matchId !== matchId) {
      return {
        status: 'rejected',
        snapshot: this.state,
        reason: 'match-not-pending',
        message: `No pending rated match with id "${matchId}"`,
      };
    }
    if (perspective !== pending.perspective) {
      return {
        status: 'rejected',
        snapshot: this.state,
        reason: 'perspective-mismatch',
        message: `Pending match "${matchId}" belongs to perspective ${pending.perspective}`,
      };
    }
    return this.applyVerifiedResult(matchId, perspective, forfeitResult(pending));
  }

  /**
   * Startup recovery: if a restored snapshot still has `pendingRatedMatch`,
   * applies the local loss from its saved starting values exactly once. With
   * no pending match returns `nothing-pending`. On save failure pending stays
   * for a later retry; after a leaderboard failure pending is already cleared,
   * so another call returns `nothing-pending` rather than penalizing or
   * resubmitting again.
   */
  settlePendingOnLoad(): Promise<PlaygamaSettlePendingResult> {
    return this.enqueue(() => this.runSettlePendingOnLoad());
  }

  private async runSettlePendingOnLoad(): Promise<PlaygamaSettlePendingResult> {
    const pending = this.state.pendingRatedMatch;
    if (pending === null) return { status: 'nothing-pending', snapshot: this.state };
    return this.applyVerifiedResult(pending.matchId, pending.perspective, forfeitResult(pending));
  }

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.tail.then(operation);
    this.tail = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  private rejectCompletion(
    reason: PlaygamaCompletionRejectionReason,
    message: string,
    errors?: readonly string[],
  ): PlaygamaRejectedResult<PlaygamaCompletionRejectionReason> {
    if (errors === undefined) {
      return { status: 'rejected', snapshot: this.state, reason, message };
    }
    return { status: 'rejected', snapshot: this.state, reason, message, errors };
  }

  private isProcessed(matchId: string): boolean {
    return this.state.lastRatedMatchId === matchId || this.state.processedMatchIds.includes(matchId);
  }

  private async save(candidate: PlaygamaRatingSnapshot): Promise<PlaygamaRatingError | null> {
    try {
      const json = JSON.stringify(candidate);
      if (json === undefined) {
        return {
          code: 'storage-save-failed',
          message: 'Playgama rating storage save failed: snapshot could not be serialized',
        };
      }
      await this.storage.save(json);
      return null;
    } catch (error) {
      return {
        code: 'storage-save-failed',
        message: `Playgama rating storage save failed: ${describeFailure(error)}`,
      };
    }
  }

  private async applyVerifiedResult(
    matchId: string,
    perspective: PlayerSlot,
    result: RatingMatchResult,
  ): Promise<PlaygamaSettlementAttemptResult> {
    const state = this.state;
    const change = perspective === 'A' ? result.a : result.b;
    const newRating = state.rating + change.delta;
    const newMatchesPlayed = state.matchesPlayed + (result.rated ? 1 : 0);
    if (change.rating !== newRating || change.matchesPlayed !== newMatchesPlayed) {
      return {
        status: 'rejected',
        snapshot: state,
        reason: 'local-state-mismatch',
        message: 'The verified local result does not extend the saved personal rating state',
      };
    }
    const candidate = freezeSnapshot({
      version: PLAYGAMA_RATING_SNAPSHOT_VERSION,
      rating: newRating,
      matchesPlayed: newMatchesPlayed,
      lastRatedMatchId: matchId,
      processedMatchIds: [...state.processedMatchIds, matchId],
      pendingRatedMatch: null,
    });
    const saveError = await this.save(candidate);
    if (saveError !== null) return { status: 'storage-failed', snapshot: state, error: saveError };
    this.state = candidate;
    return this.publish({
      snapshot: candidate,
      matchId,
      perspective,
      outcome: result.outcome,
      rated: result.rated,
      delta: change.delta,
      newRating,
      matchesPlayed: newMatchesPlayed,
    });
  }

  private async publish(
    summary: PlaygamaSettlementSummary,
  ): Promise<PlaygamaAppliedResult | PlaygamaLeaderboardFailedResult> {
    if (!summary.rated || summary.delta === 0) {
      return { ...summary, status: 'applied', leaderboard: 'skipped' };
    }
    const leaderboard = this.leaderboard;
    if (leaderboard === null) {
      return { ...summary, status: 'applied', leaderboard: 'skipped' };
    }
    if (leaderboard.isAvailable !== undefined) {
      let available: boolean;
      try {
        available = await leaderboard.isAvailable();
      } catch (error) {
        return this.leaderboardFailure(summary, error);
      }
      if (!available) return { ...summary, status: 'applied', leaderboard: 'unavailable' };
    }
    try {
      await leaderboard.submitDelta(summary.delta, summary.matchId);
    } catch (error) {
      return this.leaderboardFailure(summary, error);
    }
    return { ...summary, status: 'applied', leaderboard: 'submitted' };
  }

  private leaderboardFailure(
    summary: PlaygamaSettlementSummary,
    error: unknown,
  ): PlaygamaLeaderboardFailedResult {
    return {
      ...summary,
      status: 'leaderboard-failed',
      error: {
        code: 'leaderboard-failed',
        message: `Playgama leaderboard publication failed: ${describeFailure(error)}`,
      },
    };
  }
}

/**
 * Opens the Playgama personal rating session from Bridge Storage. This is the
 * preferred composition-root entry point; see `PlaygamaRatingSession.open`.
 */
export function openPlaygamaRatingSession(
  deps: PlaygamaRatingSessionDependencies,
): Promise<PlaygamaOpenSessionResult> {
  return PlaygamaRatingSession.open(deps);
}
