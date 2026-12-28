/**
 * Domain port for the authoritative VK/Android duel ladder.
 *
 * The request, player snapshot, audit record and rejection reasons are the
 * shared pure-ledger vocabulary from `src/features/rating/rating-ledger.ts`.
 * Implementations add only persistence concerns (identity, idempotency and
 * atomicity); Elo itself stays in `src/features/rating/rating.ts`.
 */
import type {
  RatingLedgerMatchRecord,
  RatingLedgerMatchRequest,
  RatingLedgerPlayer,
  RatingLedgerRegisterRejectionReason,
  RatingLedgerRejectionReason,
} from '../../src/features/rating/rating-ledger';

export type RegisterPlayerRejectionReason = RatingLedgerRegisterRejectionReason;

export type ApplyRatedMatchRejectionReason = RatingLedgerRejectionReason;

export type RegisterPlayerResult =
  | {
      readonly ok: true;
      /** True only when this call inserted the player; false for an idempotent repeat. */
      readonly created: boolean;
      /** Current stored snapshot: a repeat registration never resets ladder progress. */
      readonly player: RatingLedgerPlayer;
    }
  | {
      readonly ok: false;
      readonly reason: RegisterPlayerRejectionReason;
      readonly message: string;
    };

export type ApplyRatedMatchResult =
  | {
      readonly ok: true;
      /** A new journal record was committed; see `record.ratingApplied` for whether Elo changed. */
      readonly applied: true;
      readonly record: RatingLedgerMatchRecord;
    }
  | {
      readonly ok: true;
      /** The identical match was already committed; ladder progress was not touched again. */
      readonly applied: false;
      readonly reason: 'duplicate';
      /** The previously committed audit record. */
      readonly record: RatingLedgerMatchRecord;
    }
  | {
      readonly ok: false;
      readonly reason: ApplyRatedMatchRejectionReason;
      readonly message: string;
    };

/**
 * Authoritative rating storage.
 *
 * `applyRatedMatch` must be atomic and idempotent by `matchId`: a replay with
 * identical content returns `duplicate` without touching players, and a replay
 * with different content returns `conflict`. Infrastructure failures are not
 * typed refusals: implementations roll back and reject the returned promise so
 * the caller can retry the same `matchId` safely.
 */
export interface RatingRepository {
  registerPlayer(playerId: string): Promise<RegisterPlayerResult>;
  getPlayer(playerId: string): Promise<RatingLedgerPlayer | null>;
  getMatch(matchId: string): Promise<RatingLedgerMatchRecord | null>;
  applyRatedMatch(request: RatingLedgerMatchRequest): Promise<ApplyRatedMatchResult>;
}
