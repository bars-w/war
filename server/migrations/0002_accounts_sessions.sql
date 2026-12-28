-- WAR · Сектор 07 — internal accounts, opaque sessions and Android guest recovery.
-- Depends on 0001_rating.sql (rating_players).
-- Target: real PostgreSQL; exercised by tests on pg-mem, which is only an emulator.
--
-- Only SHA-256 hex digests of bearer tokens and recovery codes are stored.
-- Raw secrets are returned to the client once and never persisted or logged.
-- Internal player ids: `vk-<vk_user_id>` for VK and `guest-<uuid>` for Android.

CREATE TABLE IF NOT EXISTS auth_accounts (
  player_id TEXT PRIMARY KEY REFERENCES rating_players (player_id),
  provider TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT auth_accounts_provider_check CHECK (provider IN ('vk', 'android_guest'))
);

-- One VK user maps to exactly one internal account, and one account has at most
-- one VK identity. VK user ids are decimal strings from verified launch params.
CREATE TABLE IF NOT EXISTS auth_vk_identities (
  vk_user_id TEXT PRIMARY KEY,
  player_id TEXT NOT NULL UNIQUE REFERENCES auth_accounts (player_id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT auth_vk_identities_id_not_empty CHECK (vk_user_id <> '')
);

-- Sessions are looked up by token hash; revoked_at NULL means not revoked.
-- A session is active only while revoked_at IS NULL AND expires_at > now.
CREATE TABLE IF NOT EXISTS auth_sessions (
  token_hash TEXT PRIMARY KEY,
  player_id TEXT NOT NULL REFERENCES auth_accounts (player_id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  CONSTRAINT auth_sessions_hash_not_empty CHECK (token_hash <> ''),
  CONSTRAINT auth_sessions_expiry_order CHECK (expires_at > created_at),
  CONSTRAINT auth_sessions_revoked_order CHECK (revoked_at IS NULL OR revoked_at >= created_at)
);

CREATE INDEX IF NOT EXISTS auth_sessions_player_idx ON auth_sessions (player_id);

-- Long-lived recovery code hashes for Android guest accounts. The code may be
-- reused to obtain fresh sessions until revoked (revocation/rotation UI is a
-- next-step feature; current API only issues and consumes recovery codes).
CREATE TABLE IF NOT EXISTS auth_recovery_codes (
  code_hash TEXT PRIMARY KEY,
  player_id TEXT NOT NULL REFERENCES auth_accounts (player_id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  revoked_at TIMESTAMPTZ,
  CONSTRAINT auth_recovery_codes_hash_not_empty CHECK (code_hash <> ''),
  CONSTRAINT auth_recovery_codes_revoked_order CHECK (revoked_at IS NULL OR revoked_at >= created_at)
);

CREATE INDEX IF NOT EXISTS auth_recovery_codes_player_idx ON auth_recovery_codes (player_id);
