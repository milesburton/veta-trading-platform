-- Rates book: swaps, swaptions, caps/floors, bond options and option strategies booked by the
-- rates desk. One row per trade; the term sheet and booking mark live in data.
BEGIN;

CREATE TABLE IF NOT EXISTS rfq.rates_trades (
  trade_id    TEXT          PRIMARY KEY,
  state       TEXT          NOT NULL,
  data        JSONB         NOT NULL,
  created_at  TIMESTAMPTZ   NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ   NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_rates_trades_state   ON rfq.rates_trades (state);
CREATE INDEX IF NOT EXISTS idx_rates_trades_created ON rfq.rates_trades (created_at DESC);

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_service') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON rfq.rates_trades TO app_service;
  END IF;
END
$$;

INSERT INTO public.schema_migrations (version) VALUES ('0043_rates_trades')
  ON CONFLICT (version) DO NOTHING;

COMMIT;
