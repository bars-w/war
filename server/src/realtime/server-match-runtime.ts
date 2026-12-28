/**
 * Per-match application runtime: turns the authoritative match's server-only
 * result into one idempotent rating-ledger request for duel, retries transient
 * repository errors with the same matchId, and never invents deltas on
 * failure. Siege and aborted matches are not rated. Timers/sockets live in the
 * gateway; this layer is deterministic and directly unit-testable.
 */
import type {
  RatingLedgerMatchRecord,
  RatingLedgerMatchRequest,
  RatingLedgerMatchSide,
} from '../../../src/features/rating/rating-ledger';
import type { RatingRepository } from '../rating-repository';
import type { AuthoritativeMatch, AuthoritativeMatchResult } from './authoritative-match';

export const DEFAULT_MAX_RATING_ATTEMPTS = 3;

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

export type MatchRatingStatus = 'applied' | 'duplicate' | 'failed' | 'not_applicable';

export interface MatchRatingOutcome {
  readonly status: MatchRatingStatus;
  /** Empty when status is failed/not_applicable; new ratings/deltas otherwise. */
  readonly deltas: readonly MatchRatingDelta[];
}

export interface ServerMatchRuntimeOptions {
  readonly match: AuthoritativeMatch;
  readonly ratingRepository: RatingRepository;
  /** Attempts for thrown repository errors on one finalize call. Default 3. */
  readonly maxRatingAttempts?: number;
}

const NOT_APPLICABLE: MatchRatingOutcome = Object.freeze({ status: 'not_applicable', deltas: [] });
const FAILED: MatchRatingOutcome = Object.freeze({ status: 'failed', deltas: [] });

function deltaFromSide(side: RatingLedgerMatchSide): MatchRatingDelta {
  return {
    playerId: side.playerId,
    ratingBefore: side.ratingBefore,
    ratingAfter: side.ratingAfter,
    delta: side.delta,
    matchesPlayedBefore: side.matchesPlayedBefore,
    matchesPlayedAfter: side.matchesPlayedAfter,
    tierId: side.tier.id,
    tierName: side.tier.name,
  };
}

export class ServerMatchRuntime {
  readonly match: AuthoritativeMatch;
  private readonly ratingRepository: RatingRepository;
  private readonly maxRatingAttempts: number;
  private cachedOutcome: MatchRatingOutcome | null = null;
  private inFlight: Promise<MatchRatingOutcome> | null = null;

  constructor(options: ServerMatchRuntimeOptions) {
    const attempts = options.maxRatingAttempts ?? DEFAULT_MAX_RATING_ATTEMPTS;
    if (!Number.isSafeInteger(attempts) || attempts <= 0) {
      throw new RangeError('maxRatingAttempts must be a positive safe integer');
    }
    this.match = options.match;
    this.ratingRepository = options.ratingRepository;
    this.maxRatingAttempts = attempts;
  }

  /** The exact duel request sent to the rating ledger, or null for non-rated matches. */
  get ratingRequest(): RatingLedgerMatchRequest | null {
    const result = this.match.result;
    if (result === null) return null;
    if (result.mode !== 'duel' || result.reason === 'aborted' || result.outcome === 'annulled') {
      return null;
    }
    const playerA = this.match.playerForSeat(0);
    const playerB = this.match.playerForSeat(1);
    if (playerA === null || playerB === null) return null;
    return {
      matchId: result.matchId,
      rulesetVersion: '1',
      players: { a: playerA, b: playerB },
      outcome: result.outcome,
      rated: true,
    };
  }

  /**
   * Finalizes the rating for a finished duel (including draw/forfeit) at most
   * once. Transient thrown errors are retried with the same matchId, so a
   * commit with a lost response becomes a duplicate on the next attempt.
   * Typed repository refusals and exhausted retries yield `failed` with no
   * deltas and are not cached, allowing an explicit later retry.
   */
  async finalizeRating(): Promise<MatchRatingOutcome> {
    if (this.cachedOutcome !== null) return this.cachedOutcome;
    if (this.inFlight !== null) return this.inFlight;
    const result = this.match.result;
    if (result === null) throw new Error('Match is not finished');
    const request = this.ratingRequest;
    if (request === null) {
      this.cachedOutcome = NOT_APPLICABLE;
      return NOT_APPLICABLE;
    }
    const operation = this.performFinalization(result, request);
    this.inFlight = operation;
    try {
      const outcome = await operation;
      if (outcome.status !== 'failed') this.cachedOutcome = outcome;
      return outcome;
    } finally {
      this.inFlight = null;
    }
  }

  private async performFinalization(
    _result: AuthoritativeMatchResult,
    request: RatingLedgerMatchRequest,
  ): Promise<MatchRatingOutcome> {
    for (let attempt = 0; attempt < this.maxRatingAttempts; attempt += 1) {
      let response: Awaited<ReturnType<RatingRepository['applyRatedMatch']>>;
      try {
        response = await this.ratingRepository.applyRatedMatch(request);
      } catch {
        continue;
      }
      if (!response.ok) return FAILED;
      const record: RatingLedgerMatchRecord = response.record;
      const deltas = [deltaFromSide(record.a), deltaFromSide(record.b)];
      return {
        status: response.applied ? 'applied' : 'duplicate',
        deltas,
      };
    }
    return FAILED;
  }
}
