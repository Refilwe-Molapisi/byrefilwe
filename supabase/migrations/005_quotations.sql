-- ============================================================================
-- REFILWE | PHASE 3, SPRINT 1 | FILE 1 OF 3: 005_quotations.sql
-- Quotations and quotation line items.
--
-- Run this in the Supabase SQL Editor AFTER 004_seed.sql. The script is
-- safe to re-run: every object uses IF NOT EXISTS / OR REPLACE / guards.
--
-- Prerequisites (from Phase 1 and 2):
--   tables: profiles, enquiries, clients, projects, portfolio_categories
--   functions: public.touch_updated_at(), public.is_admin()
--
-- Security model:
--   * Administrators (profiles.role = 'admin') have full CRUD through the
--     public.is_admin() helper.
--   * Anonymous visitors and non admin users can SELECT a quotation and its
--     line items ONLY when the request carries the quotation's public token
--     in the `x-quotation-token` header, the token has not expired and the
--     quotation is in a client visible state. The public acceptance page
--     and the quotation email link both send this header.
--   * Nobody outside the service role and administrators can create,
--     change or delete quotations, so accepted quotations are locked
--     against client side alteration.
-- ============================================================================

grant usage on schema public to anon, authenticated;

-- Reference sequence ----------------------------------------------------------

create sequence if not exists public.quotation_reference_seq start 1001;

grant usage, select on sequence public.quotation_reference_seq to anon, authenticated;

-- Amount helpers ----------------------------------------------------------------

-- Line total is always quantity times unit price, rounded to cents.
create or replace function public.compute_line_item_total()
returns trigger
language plpgsql
as $$
begin
  new.line_total := round(coalesce(new.quantity, 0) * coalesce(new.unit_price, 0), 2);
  return new;
end;
$$;

-- After any line item change, refresh the parent quotation's subtotal. The
-- parent's BEFORE trigger then recomputes total, deposit and balance.
create or replace function public.refresh_quotation_totals()
returns trigger
language plpgsql
as $$
declare
  target_uuid uuid := coalesce(new.quotation_id, old.quotation_id);
begin
  update public.quotations
     set subtotal = child.total
    from (
      select coalesce(sum(line_total), 0) as total
      from public.quotation_line_items
      where quotation_id = target_uuid
    ) as child
   where quotations.id = target_uuid;
  return null;
end;
$$;

-- Financial rollup: total = subtotal - discount + tax, deposit follows the
-- configured percentage, balance is what remains. These columns therefore
-- can never drift from the line items.
create or replace function public.compute_quotation_amounts()
returns trigger
language plpgsql
as $$
begin
  new.total_amount := round(
    coalesce(new.subtotal, 0) - coalesce(new.discount, 0) + coalesce(new.tax_amount, 0), 2);
  new.deposit_amount := round(
    new.total_amount * coalesce(new.deposit_percentage, 0) / 100.0, 2);
  new.balance_amount := round(
    new.total_amount - coalesce(new.deposit_amount, 0), 2);
  return new;
end;
$$;

-- Reference: 'QT-' || YYYY || '-XXXXX'
create or replace function public.assign_quotation_reference()
returns trigger
language plpgsql
as $$
begin
  if new.quotation_reference is null or new.quotation_reference = '' then
    new.quotation_reference := 'QT-' || to_char(now(), 'YYYY') || '-'
      || lpad(nextval('public.quotation_reference_seq')::text, 5, '0');
  end if;
  return new;
end;
$$;

-- Token header helper. PostgREST exposes request headers through the
-- request.headers setting; the public quotation page sends the token in the
-- `x-quotation-token` header. When the header is absent the comparison
-- fails safely.
create or replace function public.quotation_request_token()
returns text
language sql
stable
as $$
  select coalesce(
    nullif(
      current_setting('request.headers', true)::jsonb ->> 'x-quotation-token',
      ''
    ),
    'no-token-supplied'
  );
$$;

grant execute on function public.quotation_request_token() to anon, authenticated;

-- A. Quotations -------------------------------------------------------------------

create table if not exists public.quotations (
  id                   uuid primary key default gen_random_uuid(),
  quotation_reference  text unique,
  client_id            uuid references public.clients (id) on delete restrict,
  enquiry_id           uuid references public.enquiries (id) on delete set null,
  project_id           uuid references public.projects (id) on delete set null,
  quotation_title      text not null check (length(quotation_title) between 1 and 200),
  project_description  text,
  currency             text not null default 'ZAR',
  subtotal             numeric(12, 2) not null default 0 check (subtotal >= 0),
  discount             numeric(12, 2) not null default 0 check (discount >= 0),
  tax_amount           numeric(12, 2) not null default 0 check (tax_amount >= 0),
  total_amount         numeric(12, 2) not null default 0 check (total_amount >= 0),
  deposit_percentage   numeric(5, 2) not null default 50.00 check (deposit_percentage between 0 and 100),
  deposit_amount       numeric(12, 2) not null default 0 check (deposit_amount >= 0),
  balance_amount       numeric(12, 2) not null default 0 check (balance_amount >= 0),
  validity_date        date,
  payment_terms        text,
  revision_terms       text,
  usage_licence_summary text,
  quotation_status     text not null default 'Draft'
                       check (quotation_status in (
                         'Draft', 'Sent', 'Viewed', 'Accepted',
                         'Declined', 'Expired', 'Cancelled')),
  -- The client's reply when they request a revision or decline.
  client_response_note text,
  public_token         text unique default encode(gen_random_bytes(32), 'hex'),
  token_expires_at     timestamptz,
  sent_at              timestamptz,
  accepted_at          timestamptz,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);

create index if not exists idx_quotations_client   on public.quotations (client_id);
create index if not exists idx_quotations_enquiry  on public.quotations (enquiry_id);
create index if not exists idx_quotations_project  on public.quotations (project_id);
create index if not exists idx_quotations_status   on public.quotations (quotation_status, created_at desc);
create index if not exists idx_quotations_token    on public.quotations (public_token);

drop trigger if exists trg_quotation_reference on public.quotations;
create trigger trg_quotation_reference
  before insert on public.quotations
  for each row execute function public.assign_quotation_reference();

drop trigger if exists trg_quotation_amounts on public.quotations;
create trigger trg_quotation_amounts
  before insert or update on public.quotations
  for each row execute function public.compute_quotation_amounts();

drop trigger if exists trg_quotations_touch on public.quotations;
create trigger trg_quotations_touch
  before update on public.quotations
  for each row execute function public.touch_updated_at();

-- B. Quotation line items ------------------------------------------------------------

create table if not exists public.quotation_line_items (
  id            uuid primary key default gen_random_uuid(),
  quotation_id  uuid not null references public.quotations (id) on delete cascade,
  description   text not null check (length(description) between 1 and 500),
  quantity      numeric(10, 2) not null default 1 check (quantity > 0),
  unit          text not null default 'item',
  unit_price    numeric(12, 2) not null default 0 check (unit_price >= 0),
  line_total    numeric(12, 2) not null default 0 check (line_total >= 0),
  display_order integer not null default 0
);

create index if not exists idx_quotation_line_items_quotation
  on public.quotation_line_items (quotation_id, display_order);

drop trigger if exists trg_line_item_total on public.quotation_line_items;
create trigger trg_line_item_total
  before insert or update on public.quotation_line_items
  for each row execute function public.compute_line_item_total();

drop trigger if exists trg_line_item_refresh_quotation on public.quotation_line_items;
create trigger trg_line_item_refresh_quotation
  after insert or update or delete on public.quotation_line_items
  for each row execute function public.refresh_quotation_totals();

-- C. Row level security ------------------------------------------------------------------

alter table public.quotations          enable row level security;
alter table public.quotation_line_items enable row level security;

-- Administrators: full CRUD.
drop policy if exists "quotations_admin_all" on public.quotations;
create policy "quotations_admin_all" on public.quotations
  for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- Public token read. The caller must send the quotation's token in the
-- `x-quotation-token` header. Expired tokens and quotations in Draft,
-- Expired or Cancelled state are never readable.
drop policy if exists "quotations_token_read" on public.quotations;
create policy "quotations_token_read" on public.quotations
  for select to anon, authenticated
  using (
    public_token = public.quotation_request_token()
    and token_expires_at > now()
    and quotation_status in ('Sent', 'Viewed', 'Accepted', 'Declined')
  );

drop policy if exists "quotation_line_items_admin_all" on public.quotation_line_items;
create policy "quotation_line_items_admin_all" on public.quotation_line_items
  for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- Line items inherit their parent quotation's visibility: the inner SELECT
-- runs under the caller's own RLS, so it only finds the quotation when the
-- token header matches a valid, unexpired, client visible quotation.
drop policy if exists "quotation_line_items_token_read" on public.quotation_line_items;
create policy "quotation_line_items_token_read" on public.quotation_line_items
  for select to anon, authenticated
  using (
    exists (
      select 1 from public.quotations q
      where q.id = quotation_id
    )
  );

-- D. Grants ------------------------------------------------------------------------------
-- RLS decides which rows each role sees; grants make sure no permission
-- error stands in front of a valid policy.

grant select, insert, update, delete on public.quotations to authenticated;
grant select on public.quotations to anon;

grant select, insert, update, delete on public.quotation_line_items to authenticated;
grant select on public.quotation_line_items to anon;
