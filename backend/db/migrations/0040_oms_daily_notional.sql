BEGIN;

CREATE SCHEMA IF NOT EXISTS oms;

CREATE TABLE IF NOT EXISTS oms.daily_notional (
  user_id    TEXT           NOT NULL,
  day_key    TEXT           NOT NULL,  -- 'YYYY-MM-DD' in America/New_York
  total      NUMERIC(20, 4) NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ    NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, day_key)
);

INSERT INTO public.schema_migrations (version) VALUES ('0040_oms_daily_notional')
  ON CONFLICT (version) DO NOTHING;

COMMIT;
