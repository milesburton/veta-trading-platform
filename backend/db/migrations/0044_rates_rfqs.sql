-- Rates RFQs: one row per request to a dealer panel, with its quotes and events in data.
BEGIN;

CREATE TABLE IF NOT EXISTS rfq.rates_rfqs (
  rfq_id      TEXT          PRIMARY KEY,
  state       TEXT          NOT NULL,
  data        JSONB         NOT NULL,
  created_at  TIMESTAMPTZ   NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ   NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_rates_rfqs_state   ON rfq.rates_rfqs (state);
CREATE INDEX IF NOT EXISTS idx_rates_rfqs_created ON rfq.rates_rfqs (created_at DESC);

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_service') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON rfq.rates_rfqs TO app_service;
  END IF;
END
$$;

INSERT INTO public.schema_migrations (version) VALUES ('0044_rates_rfqs')
  ON CONFLICT (version) DO NOTHING;

COMMIT;
