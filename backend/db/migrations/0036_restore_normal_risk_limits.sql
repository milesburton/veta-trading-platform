-- The latest saved limits were a load-test relaxation from May 2026 with the
-- breakers off. Save normal limits on top, unless someone has changed them since.
BEGIN;

INSERT INTO risk.config_versions (created_by, reason, config)
SELECT 'system', 'restore normal limits after load-test relaxation', '{
  "fatFingerPct": 5,
  "maxOpenOrders": 50,
  "duplicateWindowMs": 500,
  "maxOrdersPerSecond": 10,
  "maxAdvPct": 10,
  "maxGrossNotional": 5000000,
  "maxDailyLoss": -50000,
  "maxConcentrationPct": 25,
  "haltMovePercent": 10,
  "breakerCooldownMs": 60000,
  "breakersEnabled": true,
  "selfCrossEnabled": true,
  "marketHoursEnforced": true
}'::jsonb
FROM (SELECT reason FROM risk.config_versions ORDER BY id DESC LIMIT 1) AS latest
WHERE latest.reason LIKE 'load-test-relaxation%';

INSERT INTO public.schema_migrations (version) VALUES ('0036_restore_normal_risk_limits')
  ON CONFLICT (version) DO NOTHING;

COMMIT;
