-- Desk chat. Messages are a compliance record (MiFID II): rows can be inserted but never changed
-- or removed, and each conversation's messages are hash-chained (see backend/src/rfq/chat.ts).
BEGIN;

CREATE TABLE IF NOT EXISTS rfq.chat_conversations (
  conversation_id TEXT        PRIMARY KEY,
  state           TEXT        NOT NULL,
  data            JSONB       NOT NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS rfq.chat_messages (
  message_id      TEXT        PRIMARY KEY,
  conversation_id TEXT        NOT NULL,
  seq             INTEGER     NOT NULL,
  sender_id       TEXT        NOT NULL,
  sender_name     TEXT        NOT NULL,
  kind            TEXT        NOT NULL,
  body            TEXT        NOT NULL,
  sent_at_ms      BIGINT      NOT NULL,
  hash            TEXT        NOT NULL,
  data            JSONB       NOT NULL,
  recorded_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (conversation_id, seq)
);
CREATE INDEX IF NOT EXISTS idx_chat_messages_sent   ON rfq.chat_messages (sent_at_ms DESC);
CREATE INDEX IF NOT EXISTS idx_chat_messages_sender ON rfq.chat_messages (sender_id, sent_at_ms DESC);

-- Read positions are not part of the record and may move.
CREATE TABLE IF NOT EXISTS rfq.chat_reads (
  conversation_id TEXT        NOT NULL,
  user_id         TEXT        NOT NULL,
  last_seq        INTEGER     NOT NULL,
  read_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (conversation_id, user_id)
);

CREATE OR REPLACE FUNCTION rfq.chat_messages_immutable() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'rfq.chat_messages is a compliance record: % is not allowed', TG_OP;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS chat_messages_immutable ON rfq.chat_messages;
CREATE TRIGGER chat_messages_immutable
  BEFORE UPDATE OR DELETE ON rfq.chat_messages
  FOR EACH ROW EXECUTE FUNCTION rfq.chat_messages_immutable();

DROP TRIGGER IF EXISTS chat_messages_no_truncate ON rfq.chat_messages;
CREATE TRIGGER chat_messages_no_truncate
  BEFORE TRUNCATE ON rfq.chat_messages
  FOR EACH STATEMENT EXECUTE FUNCTION rfq.chat_messages_immutable();

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_service') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON rfq.chat_conversations TO app_service;
    GRANT SELECT, INSERT, UPDATE ON rfq.chat_reads TO app_service;
    GRANT SELECT, INSERT ON rfq.chat_messages TO app_service;
    REVOKE UPDATE, DELETE, TRUNCATE ON rfq.chat_messages FROM app_service;
  END IF;
END
$$;

INSERT INTO public.schema_migrations (version) VALUES ('0045_desk_chat')
  ON CONFLICT (version) DO NOTHING;

COMMIT;
