-- 0040 created the oms schema after 0033 granted app_service its schemas, so the
-- application login could not use oms.daily_notional. Grant it the same as the rest.
BEGIN;

GRANT USAGE ON SCHEMA oms TO app_service;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA oms TO app_service;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA oms TO app_service;
ALTER DEFAULT PRIVILEGES IN SCHEMA oms
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO app_service;
ALTER DEFAULT PRIVILEGES IN SCHEMA oms
  GRANT USAGE, SELECT ON SEQUENCES TO app_service;

INSERT INTO public.schema_migrations (version) VALUES ('0042_oms_app_service_grants')
  ON CONFLICT (version) DO NOTHING;

COMMIT;
