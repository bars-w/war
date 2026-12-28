-- WAR · Сектор 07 — VK Games vote payments: server-side orders, events and purchase ledger.
-- Depends on 0001_rating.sql (rating_players) and 0002_accounts_sessions.sql (auth_accounts).
-- Target: real PostgreSQL; exercised in CI only on pg-mem, which is an emulator.
--
-- No raw VK signatures, secrets, tokens or notification payloads are stored here.
-- Internal player id for a VK user is `vk-<vk_user_id>` (existing auth mapping).
-- VK documents that test-mode and live order_id values may coincide, so every
-- order/event/ledger key includes `environment` ('live' or 'test').
-- `amount` is the documented item_price in VK votes; `item_discount` is stored
-- separately. `grant_kind` snapshots the catalog grant at purchase time (never
-- chosen by the client); live/test ledger rows are tagged with environment.

CREATE TABLE IF NOT EXISTS server_purchase_orders (
  app_order_id SERIAL NOT NULL UNIQUE,
  environment TEXT NOT NULL,
  order_id TEXT NOT NULL,
  player_id TEXT NOT NULL REFERENCES auth_accounts (player_id),
  vk_user_id TEXT NOT NULL,
  item_id TEXT NOT NULL,
  vk_item_id TEXT NOT NULL,
  item_title TEXT NOT NULL,
  item_photo_url TEXT NOT NULL,
  item_price INTEGER NOT NULL,
  item_discount INTEGER NOT NULL DEFAULT 0,
  amount INTEGER NOT NULL,
  currency TEXT NOT NULL,
  status TEXT NOT NULL,
  grant_kind TEXT NOT NULL,
  grant_key TEXT NOT NULL,
  grant_amount INTEGER NOT NULL,
  vk_date BIGINT NOT NULL,
  notification_type TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL,
  charged_at TIMESTAMPTZ,
  refunded_at TIMESTAMPTZ,
  PRIMARY KEY (environment, order_id),
  CONSTRAINT server_purchase_orders_env_check CHECK (environment IN ('live', 'test')),
  CONSTRAINT server_purchase_orders_order_id_not_empty CHECK (order_id <> ''),
  CONSTRAINT server_purchase_orders_vk_user_not_empty CHECK (vk_user_id <> ''),
  CONSTRAINT server_purchase_orders_item_not_empty CHECK (item_id <> '' AND vk_item_id <> ''),
  CONSTRAINT server_purchase_orders_status_check CHECK (status IN ('chargeable', 'refunded')),
  CONSTRAINT server_purchase_orders_currency_check CHECK (currency = 'VK'),
  CONSTRAINT server_purchase_orders_amount_non_negative CHECK (
    amount >= 0 AND item_price >= 0 AND item_discount >= 0
  ),
  CONSTRAINT server_purchase_orders_discount_check CHECK (item_discount <= 1000 AND (item_discount = 0 OR item_discount < item_price)),
  CONSTRAINT server_purchase_orders_amount_matches_price CHECK (amount = item_price),
  CONSTRAINT server_purchase_orders_grant_kind_check CHECK (grant_kind IN ('entitlement', 'premium_currency')),
  CONSTRAINT server_purchase_orders_grant_amount_check CHECK (
    (grant_kind = 'entitlement' AND grant_amount = 0 AND grant_key <> '')
    OR (grant_kind = 'premium_currency' AND grant_key = 'premium_currency' AND grant_amount > 0)
  ),
  CONSTRAINT server_purchase_orders_notification_type_check CHECK (
    notification_type IN ('order_status_change', 'order_status_change_test')
  ),
  CONSTRAINT server_purchase_orders_status_timestamps_check CHECK (
    (status = 'chargeable' AND charged_at IS NOT NULL AND refunded_at IS NULL)
    OR (status = 'refunded' AND refunded_at IS NOT NULL)
  ),
  CONSTRAINT server_purchase_orders_refund_order_check CHECK (
    refunded_at IS NULL OR charged_at IS NULL OR refunded_at >= charged_at
  ),
  CONSTRAINT server_purchase_orders_timestamp_order_check CHECK (updated_at >= created_at)
);

CREATE INDEX IF NOT EXISTS server_purchase_orders_player_idx
  ON server_purchase_orders (player_id, environment, created_at);

CREATE TABLE IF NOT EXISTS server_purchase_order_events (
  environment TEXT NOT NULL,
  order_id TEXT NOT NULL,
  status TEXT NOT NULL,
  notification_type TEXT NOT NULL,
  vk_date BIGINT NOT NULL,
  received_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (environment, order_id, status),
  CONSTRAINT server_purchase_order_events_order_fk FOREIGN KEY (environment, order_id)
    REFERENCES server_purchase_orders (environment, order_id),
  CONSTRAINT server_purchase_order_events_env_check CHECK (environment IN ('live', 'test')),
  CONSTRAINT server_purchase_order_events_status_check CHECK (status IN ('chargeable', 'refunded')),
  CONSTRAINT server_purchase_order_events_type_check CHECK (
    notification_type IN ('order_status_change', 'order_status_change_test')
  ),
  CONSTRAINT server_purchase_order_events_date_non_negative CHECK (vk_date >= 0)
);

CREATE TABLE IF NOT EXISTS server_entitlements (
  environment TEXT NOT NULL,
  order_id TEXT NOT NULL,
  player_id TEXT NOT NULL REFERENCES auth_accounts (player_id),
  entitlement_id TEXT NOT NULL,
  granted_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  PRIMARY KEY (environment, order_id, entitlement_id),
  CONSTRAINT server_entitlements_order_fk FOREIGN KEY (environment, order_id)
    REFERENCES server_purchase_orders (environment, order_id),
  CONSTRAINT server_entitlements_env_check CHECK (environment IN ('live', 'test')),
  CONSTRAINT server_entitlements_id_not_empty CHECK (entitlement_id <> ''),
  CONSTRAINT server_entitlements_revoked_order CHECK (revoked_at IS NULL OR revoked_at >= granted_at)
);

CREATE INDEX IF NOT EXISTS server_entitlements_player_idx
  ON server_entitlements (player_id, environment, entitlement_id);

CREATE TABLE IF NOT EXISTS server_currency_ledger (
  environment TEXT NOT NULL,
  order_id TEXT NOT NULL,
  direction TEXT NOT NULL,
  player_id TEXT NOT NULL REFERENCES auth_accounts (player_id),
  currency TEXT NOT NULL,
  amount INTEGER NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (environment, order_id, direction),
  CONSTRAINT server_currency_ledger_order_fk FOREIGN KEY (environment, order_id)
    REFERENCES server_purchase_orders (environment, order_id),
  CONSTRAINT server_currency_ledger_env_check CHECK (environment IN ('live', 'test')),
  CONSTRAINT server_currency_ledger_direction_check CHECK (direction IN ('credit', 'debit')),
  CONSTRAINT server_currency_ledger_currency_check CHECK (currency = 'premium_currency'),
  CONSTRAINT server_currency_ledger_amount_positive CHECK (amount > 0)
);

CREATE INDEX IF NOT EXISTS server_currency_ledger_player_idx
  ON server_currency_ledger (player_id, environment, currency);
