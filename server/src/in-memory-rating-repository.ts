/**
 * In-process adapter over the pure rating ledger. Intended for tests, local
 * development and deterministic simulations — not for production persistence.
 * It delegates all validation, Elo, idempotency and freezing to
 * `src/features/rating/rating-ledger.ts`; it only holds the current snapshot.
 */
import {
  applyRatedMatch as applyLedgerMatch,
  createRatingLedger,
  getMatch as getLedgerMatch,
  getRating as getLedgerRating,
  registerPlayer as registerLedgerPlayer,
} from '../../src/features/rating/rating-ledger';
import type {
  RatingLedgerMatchRecord,
  RatingLedgerMatchRequest,
  RatingLedgerPlayer,
  RatingLedgerState,
} from '../../src/features/rating/rating-ledger';
import type { ApplyRatedMatchResult, RatingRepository, RegisterPlayerResult } from './rating-repository';

export class InMemoryRatingRepository implements RatingRepository {
  private state: RatingLedgerState;

  /**
   * Accepts an optional plain ledger snapshot (for example a JSON round-trip)
   * to resume local state. An invalid snapshot produces typed `invalid_state`
   * refusals on writes and `null` lookups, mirroring the pure ledger.
   */
  constructor(initialState: RatingLedgerState = createRatingLedger()) {
    this.state = initialState;
  }

  registerPlayer(playerId: string): Promise<RegisterPlayerResult> {
    const result = registerLedgerPlayer(this.state, playerId);
    if (!result.ok) {
      return Promise.resolve({ ok: false, reason: result.reason, message: result.message });
    }
    this.state = result.state;
    return Promise.resolve({ ok: true, created: result.created, player: result.player });
  }

  getPlayer(playerId: string): Promise<RatingLedgerPlayer | null> {
    return Promise.resolve(getLedgerRating(this.state, playerId));
  }

  getMatch(matchId: string): Promise<RatingLedgerMatchRecord | null> {
    return Promise.resolve(getLedgerMatch(this.state, matchId));
  }

  applyRatedMatch(request: RatingLedgerMatchRequest): Promise<ApplyRatedMatchResult> {
    const result = applyLedgerMatch(this.state, request);
    if (!result.ok) {
      return Promise.resolve({ ok: false, reason: result.reason, message: result.message });
    }
    if (!result.applied) {
      return Promise.resolve({
        ok: true,
        applied: false,
        reason: result.reason,
        record: result.record,
      });
    }
    this.state = result.state;
    return Promise.resolve({ ok: true, applied: true, record: result.record });
  }
}
