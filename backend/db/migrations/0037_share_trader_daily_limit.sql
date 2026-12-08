-- Matches SYNTHETIC_TRADER_DAILY_NOTIONAL_CAP for this trader in compose.yml.
BEGIN;

UPDATE users.trading_limits
SET max_daily_notional = 5000000
WHERE user_id = 'synthetic-trader-equity-high-touch'
  AND max_daily_notional = 1000000;

INSERT INTO public.schema_migrations (version) VALUES ('0037_share_trader_daily_limit')
  ON CONFLICT (version) DO NOTHING;

COMMIT;
