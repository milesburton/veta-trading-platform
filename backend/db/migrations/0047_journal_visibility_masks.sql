-- Visibility masks on journal events (ADR 0022, phase 2). The journal sets desk, visible_to and
-- requires on each new event; existing rows keep 0 (owner, admin and compliance only) until the
-- batched backfill. Adding a column with a constant default does not rewrite the table.
BEGIN;

ALTER TABLE journal.events ADD COLUMN IF NOT EXISTS visible_to BIGINT NOT NULL DEFAULT 0;
ALTER TABLE journal.events ADD COLUMN IF NOT EXISTS requires BIGINT NOT NULL DEFAULT 0;

-- Lets the journal find an order's desk for its child and expiry events, which carry none.
-- Only rows written with a desk are indexed, so this starts empty.
CREATE INDEX IF NOT EXISTS idx_events_order_desk
  ON journal.events (order_id) WHERE desk IS NOT NULL;

INSERT INTO public.schema_migrations (version) VALUES ('0047_journal_visibility_masks')
  ON CONFLICT (version) DO NOTHING;

COMMIT;
