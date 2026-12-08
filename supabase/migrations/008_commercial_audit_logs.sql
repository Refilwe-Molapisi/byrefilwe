-- ============================================================================
-- REFILWE | PHASE 3, SPRINT 3 | FILE 1 OF 2: 008_commercial_audit_logs.sql
-- An append only audit trail for commercial events: checkouts created,
-- Paystack webhook events received, payments settled, downloads granted and
-- entitlement changes.
--
-- Run AFTER 007_audio_commerce.sql. Safe to re-run.
--
-- Prerequisites (from Phase 1 and 2):
--   functions: public.touch_updated_at(), public.is_admin()
--
-- Security model:
--   * The service role (edge functions, in particular the Paystack webhook
--     handler) writes audit rows and bypasses RLS by design; an explicit
--     policy documents that intent.
--   * Administrators can read the trail. Nobody else can read or write it,
--     and there is deliberately no public grant at all.
--   * Nothing updates or deletes rows once written; the table stays append
--     only so the trail can be trusted during reconciliation.
-- ============================================================================

grant usage on schema public to anon, authenticated;

-- A. Commercial audit log -------------------------------------------------------

create table if not exists public.commercial_audit_logs (
  id           uuid primary key default gen_random_uuid(),
  event_type   text not null,
  -- What the event is about: 'payment', 'order', 'quotation',
  -- 'download_entitlement' or 'checkout'.
  entity_type  text,
  entity_id    uuid,
  -- The human reference involved, for example PAY-2026-01004 or
  -- ORD-2026-00031, so the trail stays readable without joins.
  reference    text,
  -- Who produced the event: 'paystack', 'checkout', 'download',
  -- 'administration' or a client email address.
  actor        text,
  summary      text,
  payload      jsonb not null default '{}'::jsonb,
  created_at   timestamptz not null default now()
);

create index if not exists idx_commercial_audit_event
  on public.commercial_audit_logs (event_type, created_at desc);
create index if not exists idx_commercial_audit_entity
  on public.commercial_audit_logs (entity_type, entity_id);
create index if not exists idx_commercial_audit_reference
  on public.commercial_audit_logs (reference);

-- B. Row level security ---------------------------------------------------------

alter table public.commercial_audit_logs enable row level security;

-- Administrators: read the trail (and nothing needs to change afterwards).
drop policy if exists "commercial_audit_admin_select" on public.commercial_audit_logs;
create policy "commercial_audit_admin_select" on public.commercial_audit_logs
  for select to authenticated
  using (public.is_admin());

-- Service role (edge functions): full access for writing events.
drop policy if exists "commercial_audit_service_all" on public.commercial_audit_logs;
create policy "commercial_audit_service_all" on public.commercial_audit_logs
  for all to service_role
  using (true)
  with check (true);

-- C. Grants -----------------------------------------------------------------------
-- No anon grant at all: audit rows are written exclusively by the service
-- role inside edge functions and read by administrators.

grant select, insert, update, delete on public.commercial_audit_logs to authenticated;
grant select, insert, update, delete on public.commercial_audit_logs to service_role;
