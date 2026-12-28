-- WAR · Сектор 07 — authoritative VK/Android duel ladder, schema v1.
-- Target: real PostgreSQL. The SQL is also exercised on pg-mem in server tests;
-- see server/README.md for what that emulator does and does not prove.
--
-- Only storage lives here. Elo, K factors, zero-sum projection and the rating
-- floor (100) are owned by the pure TypeScript modules in src/features/rating.

-- One row per internal player. `rating` is always an integer produced by the
-- pure model; 1000 is the shared starting rating (RATING_START).
CREATE TABLE IF NOT EXISTS rating_players (
  player_id TEXT PRIMARY KEY,
  rating INTEGER NOT NULL DEFAULT 1000,
  rated_matches INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT rating_players_id_not_empty CHECK (player_id <> ''),
  CONSTRAINT rating_players_rating_floor CHECK (rating >= 100),
  CONSTRAINT rating_players_matches_non_negative CHECK (rated_matches >= 0)
);

-- Audit trail and idempotency ledger. One row per journaled matchId.
-- `a_*` describes player_a's seat and `b_*` describes player_b's seat.
-- ruleset_version_type preserves the distinction between 1 and "1" because the
-- pure ledger treats them as different submissions for the same matchId.
CREATE TABLE IF NOT EXISTS rating_matches (
  match_id TEXT PRIMARY KEY,
  ruleset_version TEXT NOT NULL,
  ruleset_version_type TEXT NOT NULL,
  player_a TEXT NOT NULL REFERENCES rating_players (player_id),
  player_b TEXT NOT NULL REFERENCES rating_players (player_id),
  outcome TEXT NOT NULL,
  rating_applied BOOLEAN NOT NULL,
  a_rating_before INTEGER NOT NULL,
  a_rating_after INTEGER NOT NULL,
  a_delta INTEGER NOT NULL,
  a_matches_before INTEGER NOT NULL,
  a_matches_after INTEGER NOT NULL,
  b_rating_before INTEGER NOT NULL,
  b_rating_after INTEGER NOT NULL,
  b_delta INTEGER NOT NULL,
  b_matches_before INTEGER NOT NULL,
  b_matches_after INTEGER NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT rating_matches_id_not_empty CHECK (match_id <> ''),
  CONSTRAINT rating_matches_ruleset_version_type CHECK (ruleset_version_type IN ('string', 'number')),
  CONSTRAINT rating_matches_outcome CHECK (outcome IN ('A', 'B', 'draw', 'annulled')),
  CONSTRAINT rating_matches_distinct_players CHECK (player_a <> player_b),
  CONSTRAINT rating_matches_applied_matches_outcome CHECK (rating_applied = (outcome IN ('A', 'B'))),
  CONSTRAINT rating_matches_rating_values CHECK (
    a_rating_before >= 100
    AND a_rating_after >= 100
    AND b_rating_before >= 100
    AND b_rating_after >= 100
  ),
  CONSTRAINT rating_matches_counters_non_negative CHECK (
    a_matches_before >= 0
    AND a_matches_after >= 0
    AND b_matches_before >= 0
    AND b_matches_after >= 0
  ),
  CONSTRAINT rating_matches_delta_matches_ratings CHECK (
    a_delta = a_rating_after - a_rating_before AND b_delta = b_rating_after - b_rating_before
  ),
  CONSTRAINT rating_matches_zero_sum CHECK (a_delta + b_delta = 0),
  CONSTRAINT rating_matches_counter_progress CHECK (
    (
      rating_applied
      AND a_matches_after = a_matches_before + 1
      AND b_matches_after = b_matches_before + 1
    )
    OR (
      NOT rating_applied
      AND a_matches_after = a_matches_before
      AND b_matches_after = b_matches_before
      AND a_delta = 0
      AND b_delta = 0
    )
  )
);

-- Future leaderboard reads (ORDER BY rating DESC, player_id) and per-player audit reads.
CREATE INDEX IF NOT EXISTS rating_players_rating_idx ON rating_players (rating DESC, player_id);
CREATE INDEX IF NOT EXISTS rating_matches_player_a_history_idx ON rating_matches (player_a, created_at);
CREATE INDEX IF NOT EXISTS rating_matches_player_b_history_idx ON rating_matches (player_b, created_at);
