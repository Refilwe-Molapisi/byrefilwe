-- REFILWE | PHASE 3 | Compatibility repair for commercial audit logging.
--
-- The live database already contains an earlier commercial_audit_logs table
-- (action, entity_type, actor_id, metadata). Current edge functions write the
-- newer event_type/reference/actor/summary/payload shape. Keep every legacy
-- column and row, add the current fields, and normalize writes for both shapes.
-- Run after 008_commercial_audit_logs.sql; safe to re-run.

ALTER TABLE public.commercial_audit_logs
  ADD COLUMN IF NOT EXISTS event_type text,
  ADD COLUMN IF NOT EXISTS reference text,
  ADD COLUMN IF NOT EXISTS actor text,
  ADD COLUMN IF NOT EXISTS summary text,
  ADD COLUMN IF NOT EXISTS payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS action text,
  ADD COLUMN IF NOT EXISTS actor_id uuid,
  ADD COLUMN IF NOT EXISTS metadata jsonb NOT NULL DEFAULT '{}'::jsonb;

-- Preserve the older record details while populating the fields used now.
UPDATE public.commercial_audit_logs
SET event_type = COALESCE(event_type, action, 'legacy_event'),
    actor = COALESCE(actor, actor_id::text),
    summary = COALESCE(summary, action),
    payload = CASE
      WHEN payload = '{}'::jsonb THEN COALESCE(metadata, '{}'::jsonb)
      ELSE payload
    END;

ALTER TABLE public.commercial_audit_logs
  ALTER COLUMN event_type SET NOT NULL,
  ALTER COLUMN payload SET DEFAULT '{}'::jsonb,
  ALTER COLUMN payload SET NOT NULL;

CREATE INDEX IF NOT EXISTS idx_commercial_audit_event
  ON public.commercial_audit_logs (event_type, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_commercial_audit_entity
  ON public.commercial_audit_logs (entity_type, entity_id);
CREATE INDEX IF NOT EXISTS idx_commercial_audit_reference
  ON public.commercial_audit_logs (reference);

CREATE OR REPLACE FUNCTION public.normalize_commercial_audit_log_compat()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  NEW.event_type := COALESCE(NEW.event_type, NEW.action, 'legacy_event');
  NEW.action := COALESCE(NEW.action, NEW.event_type);
  NEW.entity_type := COALESCE(NEW.entity_type, 'unknown');
  NEW.actor := COALESCE(NEW.actor, NEW.actor_id::text);
  NEW.summary := COALESCE(NEW.summary, NEW.action);

  IF NEW.payload IS NULL OR NEW.payload = '{}'::jsonb THEN
    NEW.payload := COALESCE(NEW.metadata, '{}'::jsonb);
  END IF;
  IF NEW.metadata IS NULL OR NEW.metadata = '{}'::jsonb THEN
    NEW.metadata := COALESCE(NEW.payload, '{}'::jsonb);
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_commercial_audit_log_compat
  ON public.commercial_audit_logs;
CREATE TRIGGER trg_commercial_audit_log_compat
  BEFORE INSERT ON public.commercial_audit_logs
  FOR EACH ROW
  EXECUTE FUNCTION public.normalize_commercial_audit_log_compat();

ALTER TABLE public.commercial_audit_logs ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "admin_audit_logs" ON public.commercial_audit_logs;
DROP POLICY IF EXISTS "commercial_audit_admin_select" ON public.commercial_audit_logs;
DROP POLICY IF EXISTS "commercial_audit_service_all" ON public.commercial_audit_logs;

CREATE POLICY "commercial_audit_admin_select"
  ON public.commercial_audit_logs
  FOR SELECT TO authenticated
  USING (public.is_admin());
CREATE POLICY "commercial_audit_service_insert"
  ON public.commercial_audit_logs
  FOR INSERT TO service_role
  WITH CHECK (true);

GRANT USAGE ON SCHEMA public TO authenticated, service_role;
REVOKE ALL ON TABLE public.commercial_audit_logs FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.commercial_audit_logs TO authenticated;
GRANT INSERT ON TABLE public.commercial_audit_logs TO service_role;
