/**
 * PostgreSQL adapter for the authoritative VK/Android duel ladder.
 *
 * `applyRatedMatch` runs in one transaction:
 *   1. validate the untrusted request with the shared pure ledger contract;
 *   2. lock both player rows with `SELECT ... FOR UPDATE` in ascending id order
 *      (same order in every process, so concurrent duels cannot deadlock);
 *   3. return duplicate/conflict if the matchId already exists;
 *   4. compute Elo from the locked database rows via the shared pure
 *      `calculateRatedMatch` (never from client-supplied ratings);
 *   5. insert the audit row (`ON CONFLICT DO NOTHING RETURNING`) and update both
 *      players; a lost unique race becomes duplicate/conflict after rollback;
 *   6. COMMIT, or ROLLBACK on any failure.
 *
 * The pool/client contract is structural and accepts a real `pg.Pool` directly.
 * `pg-mem` is used only by tests; its limitations are documented in README.md.
 */
import type { QueryResultRow } from 'pg';

import {
  applyRatedMatch as applyLedgerMatch,
  createRatingLedger,
  registerPlayer as registerLedgerPlayer,
  type RatingLedgerMatchRecord,
  type RatingLedgerMatchRequest,
  type RatingLedgerMatchSide,
  type RatingLedgerPlayer,
  type RatingLedgerRejectionReason,
  type RatingLedgerRulesetVersion,
} from '../../src/features/rating/rating-ledger';
import {
  RATING_START,
  RatingValidationError,
  calculateRatedMatch,
  tierForRating,
  type MatchOutcome,
  type RatingMatchResult,
  type RatingPlayer,
  type RatingTier,
} from '../../src/features/rating/rating';
import type { ApplyRatedMatchResult, RatingRepository, RegisterPlayerResult } from './rating-repository';

export interface PgQueryResult<Row extends QueryResultRow = QueryResultRow> {
  readonly rows: Row[];
  readonly rowCount: number | null;
}

/** Minimal `pg.PoolClient`-compatible surface used inside a transaction. */
export interface PgTransactionalClient {
  query<Row extends QueryResultRow = QueryResultRow>(
    text: string,
    values?: unknown[],
  ): Promise<PgQueryResult<Row>>;
  release(): void;
}

/** Minimal `pg.Pool`-compatible surface; a real `pg.Pool` is assignable. */
export interface PgPool {
  query<Row extends QueryResultRow = QueryResultRow>(
    text: string,
    values?: unknown[],
  ): Promise<PgQueryResult<Row>>;
  connect(): Promise<PgTransactionalClient>;
}

interface PlayerIdRow extends QueryResultRow {
  player_id: string;
}

interface PlayerRow extends QueryResultRow {
  player_id: string;
  rating: number;
  rated_matches: number;
}

interface MatchIdRow extends QueryResultRow {
  match_id: string;
}

interface MatchRow extends QueryResultRow {
  match_id: string;
  ruleset_version: string;
  ruleset_version_type: string;
  player_a: string;
  player_b: string;
  outcome: string;
  rating_applied: boolean;
  a_rating_before: number;
  a_rating_after: number;
  a_delta: number;
  a_matches_before: number;
  a_matches_after: number;
  b_rating_before: number;
  b_rating_after: number;
  b_delta: number;
  b_matches_before: number;
  b_matches_after: number;
}

const PLAYER_COLUMNS = 'player_id, rating, rated_matches';

const SELECT_PLAYER_SQL = `SELECT ${PLAYER_COLUMNS} FROM rating_players WHERE player_id = $1`;

const SELECT_PLAYER_FOR_UPDATE_SQL = `SELECT ${PLAYER_COLUMNS} FROM rating_players WHERE player_id = $1 FOR UPDATE`;

const INSERT_PLAYER_SQL = `INSERT INTO rating_players (player_id, rating, rated_matches)
VALUES ($1, $2, 0)
ON CONFLICT DO NOTHING
RETURNING player_id`;

const MATCH_COLUMNS = `match_id, ruleset_version, ruleset_version_type, player_a, player_b, outcome, rating_applied,
  a_rating_before, a_rating_after, a_delta, a_matches_before, a_matches_after,
  b_rating_before, b_rating_after, b_delta, b_matches_before, b_matches_after`;

const SELECT_MATCH_SQL = `SELECT ${MATCH_COLUMNS} FROM rating_matches WHERE match_id = $1`;

const INSERT_MATCH_SQL = `INSERT INTO rating_matches (
  match_id, ruleset_version, ruleset_version_type, player_a, player_b, outcome, rating_applied,
  a_rating_before, a_rating_after, a_delta, a_matches_before, a_matches_after,
  b_rating_before, b_rating_after, b_delta, b_matches_before, b_matches_after
) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)
ON CONFLICT DO NOTHING
RETURNING match_id`;

const UPDATE_PLAYER_SQL = `UPDATE rating_players
SET rating = $2, rated_matches = $3, updated_at = now()
WHERE player_id = $1
RETURNING player_id`;

interface ValidatedRequest {
  readonly matchId: string;
  readonly rulesetVersion: RatingLedgerRulesetVersion;
  readonly playerA: string;
  readonly playerB: string;
  readonly outcome: MatchOutcome;
}

type RequestValidation =
  | { readonly ok: true; readonly value: ValidatedRequest }
  | { readonly ok: false; readonly reason: RatingLedgerRejectionReason; readonly message: string };

function isMatchOutcome(value: string): value is MatchOutcome {
  return value === 'A' || value === 'B' || value === 'draw' || value === 'annulled';
}

function normalizeRulesetVersion(version: RatingLedgerRulesetVersion): RatingLedgerRulesetVersion {
  return typeof version === 'number' && Object.is(version, -0) ? 0 : version;
}

function storedRuleset(version: RatingLedgerRulesetVersion): { text: string; type: 'string' | 'number' } {
  return typeof version === 'number'
    ? { text: String(version), type: 'number' }
    : { text: version, type: 'string' };
}

function rulesetFromRow(row: MatchRow): RatingLedgerRulesetVersion {
  if (row.ruleset_version_type === 'number') {
    const value = Number(row.ruleset_version);
    if (row.ruleset_version.trim() === '' || !Number.isFinite(value)) {
      throw new Error(`rating_matches.ruleset_version: invalid stored number "${row.ruleset_version}"`);
    }
    return value;
  }
  if (row.ruleset_version_type === 'string') return row.ruleset_version;
  throw new Error(`rating_matches.ruleset_version_type: unsupported value "${row.ruleset_version_type}"`);
}

function toRatingPlayer(row: PlayerRow): RatingPlayer {
  return { rating: row.rating, matchesPlayed: row.rated_matches };
}

function tierAt(ratingAfter: number): RatingTier {
  return tierForRating(ratingAfter);
}

function toMatchRecord(row: MatchRow): RatingLedgerMatchRecord {
  if (!isMatchOutcome(row.outcome)) {
    throw new Error(`rating_matches.outcome: unsupported value "${row.outcome}"`);
  }
  const record: RatingLedgerMatchRecord = {
    matchId: row.match_id,
    rulesetVersion: rulesetFromRow(row),
    playerA: row.player_a,
    playerB: row.player_b,
    outcome: row.outcome,
    ratingApplied: row.rating_applied,
    a: {
      playerId: row.player_a,
      ratingBefore: row.a_rating_before,
      ratingAfter: row.a_rating_after,
      delta: row.a_delta,
      matchesPlayedBefore: row.a_matches_before,
      matchesPlayedAfter: row.a_matches_after,
      tier: tierAt(row.a_rating_after),
    },
    b: {
      playerId: row.player_b,
      ratingBefore: row.b_rating_before,
      ratingAfter: row.b_rating_after,
      delta: row.b_delta,
      matchesPlayedBefore: row.b_matches_before,
      matchesPlayedAfter: row.b_matches_after,
      tier: tierAt(row.b_rating_after),
    },
  };
  return record;
}

/**
 * The pure ledger is the single source of truth for request validation. On an
 * empty ledger every well-formed rated request reaches `unknown_player`, so it
 * doubles as a validator without duplicating the field rules or error order.
 */
function validateMatchRequest(request: RatingLedgerMatchRequest): RequestValidation {
  const probe = applyLedgerMatch(createRatingLedger(), request);
  if (probe.ok) {
    return {
      ok: false,
      reason: 'invalid_request',
      message: 'request: an empty ledger cannot accept a match',
    };
  }
  if (probe.reason !== 'unknown_player') {
    return { ok: false, reason: probe.reason, message: probe.message };
  }
  return {
    ok: true,
    value: {
      matchId: request.matchId,
      rulesetVersion: normalizeRulesetVersion(request.rulesetVersion),
      playerA: request.players.a,
      playerB: request.players.b,
      outcome: request.outcome,
    },
  };
}

function buildSide(
  playerId: string,
  before: RatingPlayer,
  after: RatingMatchResult['a'],
): RatingLedgerMatchSide {
  return {
    playerId,
    ratingBefore: before.rating,
    ratingAfter: after.rating,
    delta: after.delta,
    matchesPlayedBefore: before.matchesPlayed,
    matchesPlayedAfter: after.matchesPlayed,
    tier: after.tier,
  };
}

function buildRecord(
  input: ValidatedRequest,
  beforeA: RatingPlayer,
  beforeB: RatingPlayer,
  result: RatingMatchResult,
): RatingLedgerMatchRecord {
  return {
    matchId: input.matchId,
    rulesetVersion: input.rulesetVersion,
    playerA: input.playerA,
    playerB: input.playerB,
    outcome: result.outcome,
    ratingApplied: result.rated,
    a: buildSide(input.playerA, beforeA, result.a),
    b: buildSide(input.playerB, beforeB, result.b),
  };
}

function matchInsertValues(record: RatingLedgerMatchRecord): unknown[] {
  const stored = storedRuleset(record.rulesetVersion);
  return [
    record.matchId,
    stored.text,
    stored.type,
    record.playerA,
    record.playerB,
    record.outcome,
    record.ratingApplied,
    record.a.ratingBefore,
    record.a.ratingAfter,
    record.a.delta,
    record.a.matchesPlayedBefore,
    record.a.matchesPlayedAfter,
    record.b.ratingBefore,
    record.b.ratingAfter,
    record.b.delta,
    record.b.matchesPlayedBefore,
    record.b.matchesPlayedAfter,
  ];
}

function sameMatchContent(record: RatingLedgerMatchRecord, input: ValidatedRequest): boolean {
  return (
    record.matchId === input.matchId &&
    record.rulesetVersion === input.rulesetVersion &&
    record.playerA === input.playerA &&
    record.playerB === input.playerB &&
    record.outcome === input.outcome
  );
}

function resolveExistingMatch(
  record: RatingLedgerMatchRecord,
  input: ValidatedRequest,
): ApplyRatedMatchResult {
  if (sameMatchContent(record, input)) {
    return { ok: true, applied: false, reason: 'duplicate', record };
  }
  return {
    ok: false,
    reason: 'conflict',
    message: `matchId "${input.matchId}" is already recorded with different content`,
  };
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === '23505';
}

export class PostgresRatingRepository implements RatingRepository {
  constructor(private readonly pool: PgPool) {}

  async getPlayer(playerId: string): Promise<RatingLedgerPlayer | null> {
    const result = await this.pool.query<PlayerRow>(SELECT_PLAYER_SQL, [playerId]);
    const row = result.rows[0];
    return row === undefined ? null : toRatingPlayer(row);
  }

  async getMatch(matchId: string): Promise<RatingLedgerMatchRecord | null> {
    const result = await this.pool.query<MatchRow>(SELECT_MATCH_SQL, [matchId]);
    const row = result.rows[0];
    return row === undefined ? null : toMatchRecord(row);
  }

  async registerPlayer(playerId: string): Promise<RegisterPlayerResult> {
    const probe = registerLedgerPlayer(createRatingLedger(), playerId);
    if (!probe.ok) return { ok: false, reason: probe.reason, message: probe.message };

    const inserted = await this.pool.query<PlayerIdRow>(INSERT_PLAYER_SQL, [playerId, RATING_START]);
    const created = inserted.rows.length > 0;
    const stored = await this.pool.query<PlayerRow>(SELECT_PLAYER_SQL, [playerId]);
    const row = stored.rows[0];
    if (row === undefined) {
      throw new Error(`rating_players: player "${playerId}" is missing after registration`);
    }
    return { ok: true, created, player: toRatingPlayer(row) };
  }

  async applyRatedMatch(request: RatingLedgerMatchRequest): Promise<ApplyRatedMatchResult> {
    const validation = validateMatchRequest(request);
    if (!validation.ok) {
      return { ok: false, reason: validation.reason, message: validation.message };
    }
    const input = validation.value;
    const client = await this.pool.connect();
    let transactionOpen = false;

    try {
      await client.query('BEGIN ISOLATION LEVEL READ COMMITTED');
      transactionOpen = true;

      // Lock rows in ascending id order, regardless of which player sits in seat A.
      const locked = new Map<string, PlayerRow>();
      const lockOrder = [input.playerA, input.playerB].sort((left, right) =>
        left < right ? -1 : left > right ? 1 : 0,
      );
      for (const playerId of lockOrder) {
        const lockedRow = await client.query<PlayerRow>(SELECT_PLAYER_FOR_UPDATE_SQL, [playerId]);
        const row = lockedRow.rows[0];
        if (row !== undefined) locked.set(playerId, row);
      }

      const existingRows = await client.query<MatchRow>(SELECT_MATCH_SQL, [input.matchId]);
      const existingRow = existingRows.rows[0];
      if (existingRow !== undefined) {
        const existing = toMatchRecord(existingRow);
        await client.query('ROLLBACK');
        transactionOpen = false;
        return resolveExistingMatch(existing, input);
      }

      const rowA = locked.get(input.playerA);
      const rowB = locked.get(input.playerB);
      if (rowA === undefined || rowB === undefined) {
        const missingSlot = rowA === undefined ? 'a' : 'b';
        const missingId = rowA === undefined ? input.playerA : input.playerB;
        await client.query('ROLLBACK');
        transactionOpen = false;
        return {
          ok: false,
          reason: 'unknown_player',
          message: `request.players.${missingSlot}: player "${missingId}" is not registered`,
        };
      }

      const beforeA = toRatingPlayer(rowA);
      const beforeB = toRatingPlayer(rowB);
      let result: RatingMatchResult;
      try {
        result = calculateRatedMatch({ a: beforeA, b: beforeB, outcome: input.outcome });
      } catch (error) {
        if (error instanceof RatingValidationError) {
          await client.query('ROLLBACK');
          transactionOpen = false;
          return { ok: false, reason: 'invalid_state', message: `state: ${error.message}` };
        }
        throw error;
      }

      const record = buildRecord(input, beforeA, beforeB, result);
      const inserted = await client.query<MatchIdRow>(INSERT_MATCH_SQL, matchInsertValues(record));
      if (inserted.rows.length === 0) {
        // Another transaction with disjoint player locks committed this matchId first.
        await client.query('ROLLBACK');
        transactionOpen = false;
        const committed = await this.resolveCommittedMatch(input);
        if (committed !== null) return committed;
        throw new Error(
          `rating_matches: insert for "${input.matchId}" conflicted without a readable committed row`,
        );
      }

      await this.updatePlayer(client, input.playerA, result.a.rating, result.a.matchesPlayed);
      await this.updatePlayer(client, input.playerB, result.b.rating, result.b.matchesPlayed);

      await client.query('COMMIT');
      transactionOpen = false;
      return { ok: true, applied: true, record };
    } catch (error) {
      if (transactionOpen) {
        try {
          await client.query('ROLLBACK');
        } catch (rollbackError) {
          throw new AggregateError(
            [rollbackError, error],
            'Rating transaction failed and ROLLBACK also failed',
            { cause: rollbackError },
          );
        }
      }
      if (isUniqueViolation(error)) {
        const committed = await this.resolveCommittedMatch(input);
        if (committed !== null) return committed;
      }
      throw error;
    } finally {
      client.release();
    }
  }

  private async updatePlayer(
    client: PgTransactionalClient,
    playerId: string,
    rating: number,
    ratedMatches: number,
  ): Promise<void> {
    const updated = await client.query<PlayerIdRow>(UPDATE_PLAYER_SQL, [playerId, rating, ratedMatches]);
    if (updated.rows.length !== 1) {
      throw new Error(`rating_players: expected to update player "${playerId}"`);
    }
  }

  private async resolveCommittedMatch(input: ValidatedRequest): Promise<ApplyRatedMatchResult | null> {
    const existing = await this.getMatch(input.matchId);
    return existing === null ? null : resolveExistingMatch(existing, input);
  }
}
