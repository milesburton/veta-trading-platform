BEGIN;

CREATE SCHEMA IF NOT EXISTS rfq;

-- Buy-side RFQs (client requests for quotes)
CREATE TABLE IF NOT EXISTS rfq.rfq_records (
  rfq_id      TEXT          PRIMARY KEY,
  state       TEXT          NOT NULL,
  data        JSONB         NOT NULL,
  created_at  TIMESTAMPTZ   NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ   NOT NULL DEFAULT now(),
  expires_at  TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_rfq_records_state   ON rfq.rfq_records (state);
CREATE INDEX IF NOT EXISTS idx_rfq_records_created ON rfq.rfq_records (created_at DESC);

-- Sell-side RFQs (dealer / sales workflow)
CREATE TABLE IF NOT EXISTS rfq.sell_side_rfqs (
  rfq_id      TEXT          PRIMARY KEY,
  state       TEXT          NOT NULL,
  data        JSONB         NOT NULL,
  created_at  TIMESTAMPTZ   NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ   NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_ss_rfqs_state ON rfq.sell_side_rfqs (state);

INSERT INTO public.schema_migrations (version) VALUES ('0041_rfq_store')
  ON CONFLICT (version) DO NOTHING;

COMMIT;
