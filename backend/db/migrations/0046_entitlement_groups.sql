-- Entitlement groups and user group masks (ADR 0022, phase 1).
-- A group owns one bit of a 63-bit mask. Bits are never reused: a removed group is retired,
-- so old rows cannot become visible to a new group. Desk groups follow allowed_desks; wall
-- groups are granted by admins.
BEGIN;

CREATE TABLE IF NOT EXISTS users.entitlement_groups (
  bit        SMALLINT    PRIMARY KEY CHECK (bit BETWEEN 0 AND 62),
  name       TEXT        NOT NULL UNIQUE,
  kind       TEXT        NOT NULL CHECK (kind IN ('desk', 'wall')),
  retired_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO users.entitlement_groups (bit, name, kind) VALUES
  (0, 'equity', 'desk'),
  (1, 'derivatives', 'desk'),
  (2, 'fi', 'desk'),
  (3, 'fx', 'desk'),
  (4, 'commodities', 'desk'),
  (5, 'rfq', 'desk')
ON CONFLICT (bit) DO NOTHING;

ALTER TABLE users.trading_limits
  ADD COLUMN IF NOT EXISTS entitlements BIGINT NOT NULL DEFAULT 0;

-- The desk bits for a comma-separated allowed_desks value.
CREATE OR REPLACE FUNCTION users.desk_mask(desks TEXT) RETURNS BIGINT AS $$
  SELECT COALESCE(bit_or(1::BIGINT << g.bit), 0)
  FROM users.entitlement_groups g
  WHERE g.kind = 'desk'
    AND g.retired_at IS NULL
    AND g.name = ANY (regexp_split_to_array(trim(COALESCE(desks, '')), '\s*,\s*'));
$$ LANGUAGE sql STABLE;

-- Every bit owned by a desk group, retired or not.
CREATE OR REPLACE FUNCTION users.all_desk_bits() RETURNS BIGINT AS $$
  SELECT COALESCE(bit_or(1::BIGINT << bit), 0)
  FROM users.entitlement_groups
  WHERE kind = 'desk';
$$ LANGUAGE sql STABLE;

-- Keep desk bits in step with allowed_desks on every write path; wall bits are left alone.
CREATE OR REPLACE FUNCTION users.sync_desk_entitlements() RETURNS trigger AS $$
BEGIN
  NEW.entitlements := (NEW.entitlements & ~users.all_desk_bits()) | users.desk_mask(NEW.allowed_desks);
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trading_limits_desk_entitlements ON users.trading_limits;
CREATE TRIGGER trading_limits_desk_entitlements
  BEFORE INSERT OR UPDATE OF allowed_desks, entitlements ON users.trading_limits
  FOR EACH ROW EXECUTE FUNCTION users.sync_desk_entitlements();

-- Backfill: the trigger recomputes the desk bits for every existing row.
UPDATE users.trading_limits SET allowed_desks = allowed_desks;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_service') THEN
    GRANT SELECT ON users.entitlement_groups TO app_service;
    GRANT EXECUTE ON FUNCTION users.desk_mask(TEXT), users.all_desk_bits(),
      users.sync_desk_entitlements() TO app_service;
  END IF;
END
$$;

INSERT INTO public.schema_migrations (version) VALUES ('0046_entitlement_groups')
  ON CONFLICT (version) DO NOTHING;

COMMIT;
