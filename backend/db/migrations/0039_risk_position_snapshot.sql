-- Risk engine positions survive restarts (one row, rewritten every few seconds).
BEGIN;

CREATE TABLE IF NOT EXISTS risk.position_snapshot (
  id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  snapshot JSONB NOT NULL,
  saved_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO public.schema_migrations (version) VALUES ('0039_risk_position_snapshot')
  ON CONFLICT (version) DO NOTHING;

COMMIT;
