-- Remove the compatibility index only when the equivalent legacy index exists.
-- Fresh installations keep idx_commercial_audit_entity from migration 008.
DO $$
BEGIN
  IF to_regclass('public.idx_audit_logs_entity') IS NOT NULL THEN
    DROP INDEX IF EXISTS public.idx_commercial_audit_entity;
  END IF;
END;
$$;
