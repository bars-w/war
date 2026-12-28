/**
 * Pure Elo rating model for rated "Duel" matches, shared by the authoritative
 * VK/Android server and the Playgama client. No DOM, renderer, SDK, network,
 * storage, clock or randomness dependencies.
 */

export const RATING_START = 1000;
/** Lowest rating this ladder supports. The floor is enforced explicitly on transfer. */
export const RATING_FLOOR = 100;
export const K_NEW = 32;
export const K_ESTABLISHED = 20;
/** A player uses K_NEW while their pre-match rated match count is below this value. */
export const K_NEW_MATCHES = 10;
export const ELO_DIVISOR = 400;

export type PlayerSlot = 'A' | 'B';
export type MatchOutcome = PlayerSlot | 'draw' | 'annulled';

export interface RatingPlayer {
  readonly rating: number;
  readonly matchesPlayed: number;
}

export interface RatingMatchInput {
  readonly a: RatingPlayer;
  readonly b: RatingPlayer;
  readonly outcome: MatchOutcome;
}

export type RatingTierId = 'trainee' | 'operator' | 'veteran' | 'master' | 'keeper';

export interface RatingTier {
  readonly id: RatingTierId;
  readonly name: string;
  /** Inclusive lower bound; null means unbounded below. */
  readonly minRating: number | null;
  /** Exclusive upper bound; null means unbounded above. */
  readonly maxRating: number | null;
}

export const RATING_TIER_THRESHOLDS = Object.freeze({
  operator: 900,
  veteran: 1100,
  master: 1300,
  keeper: 1500,
} as const);

const TIER_TRAINEE: RatingTier = Object.freeze({
  id: 'trainee',
  name: 'Стажёр',
  minRating: null,
  maxRating: RATING_TIER_THRESHOLDS.operator,
});
const TIER_OPERATOR: RatingTier = Object.freeze({
  id: 'operator',
  name: 'Оператор',
  minRating: RATING_TIER_THRESHOLDS.operator,
  maxRating: RATING_TIER_THRESHOLDS.veteran,
});
const TIER_VETERAN: RatingTier = Object.freeze({
  id: 'veteran',
  name: 'Ветеран',
  minRating: RATING_TIER_THRESHOLDS.veteran,
  maxRating: RATING_TIER_THRESHOLDS.master,
});
const TIER_MASTER: RatingTier = Object.freeze({
  id: 'master',
  name: 'Мастер',
  minRating: RATING_TIER_THRESHOLDS.master,
  maxRating: RATING_TIER_THRESHOLDS.keeper,
});
const TIER_KEEPER: RatingTier = Object.freeze({
  id: 'keeper',
  name: 'Хранитель',
  minRating: RATING_TIER_THRESHOLDS.keeper,
  maxRating: null,
});

export const RATING_TIERS: readonly RatingTier[] = Object.freeze([
  TIER_TRAINEE,
  TIER_OPERATOR,
  TIER_VETERAN,
  TIER_MASTER,
  TIER_KEEPER,
]);

export type RatingErrorCode =
  'invalid-input' | 'invalid-rating' | 'invalid-matches' | 'invalid-outcome' | 'invalid-leaderboard';

export class RatingValidationError extends Error {
  readonly code: RatingErrorCode;

  constructor(code: RatingErrorCode, message: string) {
    super(message);
    this.name = 'RatingValidationError';
    this.code = code;
  }
}

export interface RatingChange {
  /** Rating after the match. */
  readonly rating: number;
  /** Integer rating change; always zero-sum with the opponent's delta on a decisive match. */
  readonly delta: number;
  readonly matchesPlayed: number;
  readonly tier: RatingTier;
}

export interface RatingMatchResult {
  readonly outcome: MatchOutcome;
  /** True only for a decisive result ('A' or 'B'); draws and annulments are unrated. */
  readonly rated: boolean;
  readonly a: RatingChange;
  readonly b: RatingChange;
}

export interface ProposedRatingChange {
  readonly delta: number;
  readonly newRating: number;
}

export interface RatingProposal {
  readonly a: ProposedRatingChange;
  readonly b: ProposedRatingChange;
}

export type RatingProposalVerification =
  | { readonly ok: true; readonly result: RatingMatchResult }
  | { readonly ok: false; readonly errors: readonly string[] };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readRecord(value: unknown, path: string): Record<string, unknown> {
  if (!isRecord(value)) {
    throw new RatingValidationError('invalid-input', `${path}: expected an object`);
  }
  return value;
}

function assertRating(value: unknown, path: string): asserts value is number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new RatingValidationError('invalid-rating', `${path}: rating must be a finite number`);
  }
  if (value < RATING_FLOOR) {
    throw new RatingValidationError('invalid-rating', `${path}: rating must be at least ${RATING_FLOOR}`);
  }
}

function assertMatches(value: unknown, path: string): asserts value is number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new RatingValidationError(
      'invalid-matches',
      `${path}: matchesPlayed must be a non-negative safe integer`,
    );
  }
}

function isMatchOutcome(value: unknown): value is MatchOutcome {
  return value === 'A' || value === 'B' || value === 'draw' || value === 'annulled';
}

function validatePlayer(value: unknown, path: string): RatingPlayer {
  const record = readRecord(value, path);
  const rating = record.rating;
  const matchesPlayed = record.matchesPlayed;
  assertRating(rating, `${path}.rating`);
  assertMatches(matchesPlayed, `${path}.matchesPlayed`);
  return { rating, matchesPlayed };
}

function validateMatchInput(value: unknown): RatingMatchInput {
  const record = readRecord(value, 'match');
  const a = validatePlayer(record.a, 'a');
  const b = validatePlayer(record.b, 'b');
  const outcome = record.outcome;
  if (!isMatchOutcome(outcome)) {
    throw new RatingValidationError(
      'invalid-outcome',
      'match.outcome: expected "A", "B", "draw" or "annulled"',
    );
  }
  return { a, b, outcome };
}

/** K=32 for the first 10 rated matches (pre-match counts 0..9), then K=20. */
export function kFactorForMatches(matchesPlayed: number): number {
  assertMatches(matchesPlayed, 'matchesPlayed');
  return matchesPlayed < K_NEW_MATCHES ? K_NEW : K_ESTABLISHED;
}

/** Expected score of A: 1 / (1 + 10 ^ ((R_B - R_A) / 400)). */
export function expectedScore(ratingA: number, ratingB: number): number {
  assertRating(ratingA, 'ratingA');
  assertRating(ratingB, 'ratingB');
  return 1 / (1 + 10 ** ((ratingB - ratingA) / ELO_DIVISOR));
}

/** Resolves a finite rating to its cosmetic tier; any value below 900 is "Стажёр". */
export function tierForRating(rating: number): RatingTier {
  if (typeof rating !== 'number' || !Number.isFinite(rating)) {
    throw new RatingValidationError('invalid-rating', 'rating: expected a finite number');
  }
  if (rating < RATING_TIER_THRESHOLDS.operator) return TIER_TRAINEE;
  if (rating < RATING_TIER_THRESHOLDS.veteran) return TIER_OPERATOR;
  if (rating < RATING_TIER_THRESHOLDS.master) return TIER_VETERAN;
  if (rating < RATING_TIER_THRESHOLDS.keeper) return TIER_MASTER;
  return TIER_KEEPER;
}

/** Rounds halves away from zero so positive and negative deltas are symmetric. */
function roundHalfAwayFromZero(value: number): number {
  const magnitude = Math.round(Math.abs(value));
  if (magnitude === 0) return 0;
  return value < 0 ? -magnitude : magnitude;
}

function changedPlayer(player: RatingPlayer, delta: number): RatingChange {
  const rating = player.rating + delta;
  return {
    rating,
    delta,
    matchesPlayed: player.matchesPlayed + 1,
    tier: tierForRating(rating),
  };
}

function unchangedPlayer(player: RatingPlayer): RatingChange {
  return {
    rating: player.rating,
    delta: 0,
    matchesPlayed: player.matchesPlayed,
    tier: tierForRating(player.rating),
  };
}

/**
 * Applies one rated duel using the single Elo formula for every platform.
 *
 * For a decisive result the raw per-player Elo changes are
 * `rawA = K_A * (S_A - E_A)` and `rawB = K_B * (S_B - E_B) = -K_B * (S_A - E_A)`.
 * With different K values their sum is not zero. To keep the rating ladder a
 * zero-sum transfer, the pair uses the least-squares projection of (rawA, rawB)
 * onto the zero-sum line: `d = (rawA - rawB) / 2 = ((K_A + K_B) / 2) * (S_A - E_A)`.
 * The transfer is rounded half away from zero to an integer, with
 * `deltaA = d` and `deltaB = -d`. When both K values match this is exactly the
 * ordinary Elo delta rounded to an integer.
 *
 * RATING_FLOOR is explicit, not hidden: the loser pays at most the integer room
 * between their rating and the floor, and the winner receives exactly that capped
 * transfer, so the deltas stay zero-sum. A decisive match at the floor can thus
 * change counters without changing ratings. Draws and annulments never change
 * ratings or counters (zero deltas, `rated: false`).
 *
 * Throws RatingValidationError for malformed, non-finite or out-of-range input.
 */
export function calculateRatedMatch(input: RatingMatchInput): RatingMatchResult {
  const { a, b, outcome } = validateMatchInput(input);

  if (outcome === 'draw' || outcome === 'annulled') {
    return {
      outcome,
      rated: false,
      a: unchangedPlayer(a),
      b: unchangedPlayer(b),
    };
  }

  const kA = kFactorForMatches(a.matchesPlayed);
  const kB = kFactorForMatches(b.matchesPlayed);
  const expectedA = expectedScore(a.rating, b.rating);
  const winnerA = outcome === 'A';
  const scoreA = winnerA ? 1 : 0;

  const rawDeltaA = kA * (scoreA - expectedA);
  const rawDeltaB = kB * (expectedA - scoreA);
  const projectedA = (rawDeltaA - rawDeltaB) / 2;
  const roundedTransfer = roundHalfAwayFromZero(projectedA);

  const loser = winnerA ? b : a;
  const loserRoom = Math.max(0, Math.floor(loser.rating - RATING_FLOOR));
  const magnitude = Math.min(Math.abs(roundedTransfer), loserRoom);
  const deltaA = magnitude === 0 ? 0 : roundedTransfer < 0 ? -magnitude : magnitude;
  const deltaB = deltaA === 0 ? 0 : -deltaA;

  return {
    outcome,
    rated: true,
    a: changedPlayer(a, deltaA),
    b: changedPlayer(b, deltaB),
  };
}

function checkProposedNumber(value: unknown, path: string, expected: number, errors: string[]): void {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    errors.push(`${path}: expected a finite number`);
    return;
  }
  if (value !== expected) {
    errors.push(`${path}: expected ${expected}, received ${value}`);
  }
}

function checkProposedSide(value: unknown, path: string, expected: RatingChange, errors: string[]): void {
  if (!isRecord(value)) {
    errors.push(`${path}: expected an object with delta and newRating`);
    return;
  }
  checkProposedNumber(value.delta, `${path}.delta`, expected.delta, errors);
  checkProposedNumber(value.newRating, `${path}.newRating`, expected.rating, errors);
}

/**
 * Recomputes a Playgama host proposal and accepts it only if both proposed deltas
 * and both proposed new ratings exactly match the deterministic calculation.
 * Returns a typed rejection instead of throwing for invalid input or malformed
 * proposals.
 *
 * This is a consistency check, not cryptographic authenticity: a modified host or
 * client that controls both the starting snapshot and the proposal can still
 * fabricate a mutually consistent result. VK/Android rely on the authoritative
 * server; Playgama remains a separate, client-trusted ladder. Match idempotency
 * (`matchId` / `lastRatedMatchId`) and applying only the local player's own delta
 * belong to the caller.
 */
export function verifyRatedMatchProposal(
  input: RatingMatchInput,
  proposal: RatingProposal,
): RatingProposalVerification {
  let expected: RatingMatchResult;
  try {
    expected = calculateRatedMatch(input);
  } catch (error) {
    if (error instanceof RatingValidationError) {
      return { ok: false, errors: [`match input: ${error.message}`] };
    }
    throw error;
  }

  const rawProposal: unknown = proposal;
  if (!isRecord(rawProposal)) {
    return { ok: false, errors: ['proposal: expected an object with a and b'] };
  }
  const errors: string[] = [];
  checkProposedSide(rawProposal.a, 'a', expected.a, errors);
  checkProposedSide(rawProposal.b, 'b', expected.b, errors);
  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, result: expected };
}

/**
 * Converts a Playgama SaaS Leaderboards "Sum" score (the sum of rating deltas)
 * into the public ladder rating: RATING_START + score.
 */
export function publicRatingFromScore(score: number): number {
  if (typeof score !== 'number' || !Number.isFinite(score)) {
    throw new RatingValidationError('invalid-leaderboard', 'score: expected a finite number');
  }
  const rating = RATING_START + score;
  if (!Number.isFinite(rating)) {
    throw new RatingValidationError('invalid-leaderboard', 'score: rating overflow');
  }
  return rating;
}

/** Sums validated match deltas and converts the total with publicRatingFromScore. */
export function publicRatingFromDeltas(deltas: readonly number[]): number {
  if (!Array.isArray(deltas)) {
    throw new RatingValidationError('invalid-leaderboard', 'deltas: expected an array of finite numbers');
  }
  let total = 0;
  for (const [index, delta] of deltas.entries()) {
    if (typeof delta !== 'number' || !Number.isFinite(delta)) {
      throw new RatingValidationError('invalid-leaderboard', `deltas[${index}]: expected a finite number`);
    }
    total += delta;
  }
  return publicRatingFromScore(total);
}
