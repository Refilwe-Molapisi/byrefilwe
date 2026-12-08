-- ============================================================================
-- REFILWE | PHASE 3, SPRINT 1 | FILE 2 OF 3: 006_paystack_payments.sql
-- Payments, with Paystack fields for references, transaction identifiers,
-- payment channel and webhook metadata.
--
-- Run AFTER 005_quotations.sql. Safe to re-run.
--
-- Prerequisites (from Phase 1, 2 and file 1):
--   tables: clients, projects, quotations
--   functions: public.touch_updated_at(), public.is_admin()
--
-- Security model:
--   * Administrators have full access through public.is_admin().
--   * The service role keeps full access for Paystack webhook handlers
--     (service_role bypasses RLS; an explicit policy is added for clarity).
--   * Authenticated users whose email matches a client record may view
--     payments tied to that client, to an accepted quotation of that client,
--     or to a project of that client. Anonymous visitors have no access:
--     every checkout and webhook flows through server side functions.
--
-- Notes:
--   * payments.order_id is created as a plain uuid here because the orders
--     table is defined in file 3 (007_audio_commerce.sql). File 3 adds the
--     foreign key constraint once orders exists.
--   * A unique index on (payment_provider, provider_reference) gives the
--     webhook handler a natural idempotency key: Paystack references never
--     repeat, so re delivered webhooks cannot create duplicate payments.
-- ============================================================================

grant usage on schema public to anon, authenticated;

create sequence if not exists public.payment_reference_seq start 1001;

grant usage, select on sequence public.payment_reference_seq to anon, authenticated;

-- Reference: 'PAY-' || YYYY || '-XXXXX'
create or replace function public.assign_payment_reference()
returns trigger
language plpgsql
as $$
begin
  if new.payment_reference is null or new.payment_reference = '' then
    new.payment_reference := 'PAY-' || to_char(now(), 'YYYY') || '-'
      || lpad(nextval('public.payment_reference_seq')::text, 5, '0');
  end if;
  return new;
end;
$$;

-- A. Payments ------------------------------------------------------------------

create table if not exists public.payments (
  id                       uuid primary key default gen_random_uuid(),
  payment_reference        text unique,
  client_id                uuid references public.clients (id) on delete set null,
  project_id               uuid references public.projects (id) on delete set null,
  quotation_id             uuid references public.quotations (id) on delete set null,
  -- Foreign key to public.orders(id) is added by 007_audio_commerce.sql.
  order_id                 uuid,
  payment_provider         text not null default 'paystack',
  provider_transaction_id  text,
  provider_reference       text,
  amount                   numeric(12, 2) not null check (amount >= 0),
  currency                 text not null default 'ZAR',
  payment_type             text not null
                           check (payment_type in ('deposit', 'balance', 'full', 'digital_product')),
  payment_status           text not null default 'Pending'
                           check (payment_status in (
                             'Pending', 'Processing', 'Successful', 'Failed',
                             'Cancelled', 'Refunded', 'Partially Refunded')),
  payment_method           text,
  metadata                 jsonb not null default '{}'::jsonb,
  paid_at                  timestamptz,
  created_at               timestamptz not null default now(),
  updated_at               timestamptz not null default now()
);

create index if not exists idx_payments_client    on public.payments (client_id);
create index if not exists idx_payments_project   on public.payments (project_id);
create index if not exists idx_payments_quotation on public.payments (quotation_id);
create index if not exists idx_payments_order     on public.payments (order_id);
create index if not exists idx_payments_status    on public.payments (payment_status, created_at desc);

-- Idempotent webhook processing: one Paystack reference, one payment row.
create unique index if not exists uq_payments_provider_reference
  on public.payments (payment_provider, provider_reference)
  where provider_reference is not null;

drop trigger if exists trg_payment_reference on public.payments;
create trigger trg_payment_reference
  before insert on public.payments
  for each row execute function public.assign_payment_reference();

drop trigger if exists trg_payments_touch on public.payments;
create trigger trg_payments_touch
  before update on public.payments
  for each row execute function public.touch_updated_at();

-- B. Row level security -------------------------------------------------------------

alter table public.payments enable row level security;

-- Administrators: full CRUD.
drop policy if exists "payments_admin_all" on public.payments;
create policy "payments_admin_all" on public.payments
  for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- Service role (Paystack webhook functions): full access. The service role
-- bypasses RLS in any case; this policy documents the intent explicitly.
drop policy if exists "payments_service_all" on public.payments;
create policy "payments_service_all" on public.payments
  for all to service_role
  using (true)
  with check (true);

-- Client visibility. Clients do not hold Supabase accounts yet; when one
-- does, their authenticated email is matched against the clients table. A
-- client sees payments recorded directly on the client record, payments
-- belonging to one of their ACCEPTED quotations, or payments on one of
-- their projects. Nothing else.
drop policy if exists "payments_client_view" on public.payments;
create policy "payments_client_view" on public.payments
  for select to authenticated
  using (
    exists (
      select 1 from public.clients c
      where lower(c.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
        and (
          c.id = payments.client_id
          or exists (
            select 1 from public.quotations q
            where q.id = payments.quotation_id
              and q.client_id = c.id
              and q.quotation_status = 'Accepted'
          )
          or exists (
            select 1 from public.projects p
            where p.id = payments.project_id
              and p.client_id = c.id
          )
        )
    )
  );

-- C. Grants ---------------------------------------------------------------------------
-- Anonymous visitors: no grant and no policy. Checkouts and webhook events
-- are written exclusively by edge functions using the service role.

grant select, insert, update, delete on public.payments to authenticated;
grant select, insert, update, delete on public.payments to service_role;
