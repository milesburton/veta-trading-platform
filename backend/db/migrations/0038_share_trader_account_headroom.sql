-- The share trader now caps itself on filled value (SYNTHETIC_TRADER_DAILY_NOTIONAL_CAP,
-- 5M) while the OMS counts every order placed, so give the account 3x headroom.
BEGIN;

UPDATE users.trading_limits
SET max_daily_notional = 15000000
WHERE user_id = 'synthetic-trader-equity-high-touch'
  AND max_daily_notional = 5000000;

INSERT INTO public.schema_migrations (version) VALUES ('0038_share_trader_account_headroom')
  ON CONFLICT (version) DO NOTHING;

COMMIT;
