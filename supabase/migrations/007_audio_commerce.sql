-- ============================================================================
-- REFILWE | PHASE 3, SPRINT 1 | FILE 3 OF 3: 007_audio_commerce.sql
-- Digital commerce: licences, audio products, orders, order items and
-- download entitlements for the audio shop.
--
-- Run AFTER 006_paystack_payments.sql. Safe to re-run.
--
-- Prerequisites (from Phase 1, 2 and files 1 and 2):
--   tables: portfolio_categories, payments, clients
--   functions: public.touch_updated_at(), public.is_admin()
--
-- Security model:
--   * Anyone can read ACTIVE licences and PUBLISHED audio products. Prices
--     and public descriptions only: product_file_path and preview paths are
--     storage paths, never URLs, and the product file itself lives in a
--     private bucket.
--   * Administrators have full CRUD on all commerce tables.
--   * Orders, order items and download entitlements have NO public access.
--     Checkout, payment verification and signed download URLs are handled
--     by server side functions with the service role.
-- ============================================================================

grant usage on schema public to anon, authenticated;

create sequence if not exists public.order_reference_seq start 1001;

grant usage, select on sequence public.order_reference_seq to anon, authenticated;

-- Amount helpers ------------------------------------------------------------------

-- Order line total is always quantity times unit price.
create or replace function public.compute_order_line_total()
returns trigger
language plpgsql
as $$
begin
  new.line_total := round(coalesce(new.quantity, 0) * coalesce(new.unit_price, 0), 2);
  return new;
end;
$$;

-- After any order item change, refresh the parent order's subtotal.
create or replace function public.refresh_order_totals()
returns trigger
language plpgsql
as $$
declare
  target_uuid uuid := coalesce(new.order_id, old.order_id);
begin
  update public.orders
     set subtotal = child.total
    from (
      select coalesce(sum(line_total), 0) as total
      from public.order_items
      where order_id = target_uuid
    ) as child
   where orders.id = target_uuid;
  return null;
end;
$$;

-- Order rollup: total = subtotal - discount.
create or replace function public.compute_order_amounts()
returns trigger
language plpgsql
as $$
begin
  new.total_amount := round(coalesce(new.subtotal, 0) - coalesce(new.discount, 0), 2);
  return new;
end;
$$;

-- Reference: 'ORD-' || YYYY || '-XXXXX'
create or replace function public.assign_order_reference()
returns trigger
language plpgsql
as $$
begin
  if new.order_reference is null or new.order_reference = '' then
    new.order_reference := 'ORD-' || to_char(now(), 'YYYY') || '-'
      || lpad(nextval('public.order_reference_seq')::text, 5, '0');
  end if;
  return new;
end;
$$;

-- A. Licences ---------------------------------------------------------------------

create table if not exists public.licences (
  id                  uuid primary key default gen_random_uuid(),
  licence_name        text not null check (length(licence_name) between 1 and 200),
  licence_description text,
  permitted_usage     text,
  prohibited_usage    text,
  permitted_media     text,
  territory           text not null default 'Worldwide',
  licence_duration    text not null default 'Perpetual',
  price_adjustment    numeric(12, 2) not null default 0,
  active              boolean not null default true,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

drop trigger if exists trg_licences_touch on public.licences;
create trigger trg_licences_touch
  before update on public.licences
  for each row execute function public.touch_updated_at();

-- B. Audio products --------------------------------------------------------------------

create table if not exists public.audio_products (
  id                 uuid primary key default gen_random_uuid(),
  product_name       text not null check (length(product_name) between 1 and 200),
  slug               text not null unique,
  short_description  text,
  full_description   text,
  category_id        uuid references public.portfolio_categories (id) on delete set null,
  product_type       text not null default 'audio',
  cover_image_path   text,
  preview_audio_path text,
  -- Storage path inside a PRIVATE bucket. Never a public URL.
  product_file_path  text not null,
  price              numeric(12, 2) not null check (price >= 0),
  currency           text not null default 'ZAR',
  publication_status text not null default 'Draft'
                     check (publication_status in ('Draft', 'Published', 'Unpublished', 'Archived')),
  featured           boolean not null default false,
  display_order      integer not null default 0,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);

create index if not exists idx_audio_products_status on public.audio_products (publication_status, display_order);
create index if not exists idx_audio_products_category on public.audio_products (category_id);

drop trigger if exists trg_audio_products_touch on public.audio_products;
create trigger trg_audio_products_touch
  before update on public.audio_products
  for each row execute function public.touch_updated_at();

-- C. Orders ---------------------------------------------------------------------------

create table if not exists public.orders (
  id              uuid primary key default gen_random_uuid(),
  order_reference text unique,
  customer_name   text not null check (length(customer_name) between 1 and 200),
  customer_email  text not null check (length(customer_email) between 3 and 200),
  subtotal        numeric(12, 2) not null default 0 check (subtotal >= 0),
  discount        numeric(12, 2) not null default 0 check (discount >= 0),
  total_amount    numeric(12, 2) not null default 0 check (total_amount >= 0),
  currency        text not null default 'ZAR',
  payment_status  text not null default 'Pending',
  order_status    text not null default 'New',
  payment_id      uuid references public.payments (id) on delete set null,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

create index if not exists idx_orders_email on public.orders (lower(customer_email));
create index if not exists idx_orders_payment on public.orders (payment_id);
create index if not exists idx_orders_created on public.orders (created_at desc);

drop trigger if exists trg_order_reference on public.orders;
create trigger trg_order_reference
  before insert on public.orders
  for each row execute function public.assign_order_reference();

drop trigger if exists trg_order_amounts on public.orders;
create trigger trg_order_amounts
  before insert or update on public.orders
  for each row execute function public.compute_order_amounts();

drop trigger if exists trg_orders_touch on public.orders;
create trigger trg_orders_touch
  before update on public.orders
  for each row execute function public.touch_updated_at();

-- D. Order items -------------------------------------------------------------------------

create table if not exists public.order_items (
  id                     uuid primary key default gen_random_uuid(),
  order_id               uuid not null references public.orders (id) on delete cascade,
  product_id             uuid not null references public.audio_products (id) on delete restrict,
  product_name_snapshot  text not null,
  quantity               integer not null default 1 check (quantity > 0),
  unit_price             numeric(12, 2) not null check (unit_price >= 0),
  licence_id             uuid references public.licences (id) on delete set null,
  -- Immutable copy of the licence terms at purchase time.
  licence_snapshot       jsonb not null default '{}'::jsonb,
  line_total             numeric(12, 2) not null default 0 check (line_total >= 0)
);

create index if not exists idx_order_items_order   on public.order_items (order_id);
create index if not exists idx_order_items_product on public.order_items (product_id);

drop trigger if exists trg_order_line_total on public.order_items;
create trigger trg_order_line_total
  before insert or update on public.order_items
  for each row execute function public.compute_order_line_total();

drop trigger if exists trg_order_item_refresh_order on public.order_items;
create trigger trg_order_item_refresh_order
  after insert or update or delete on public.order_items
  for each row execute function public.refresh_order_totals();

-- E. Download entitlements -------------------------------------------------------------------

create table if not exists public.download_entitlements (
  id             uuid primary key default gen_random_uuid(),
  order_id       uuid not null references public.orders (id) on delete cascade,
  customer_email text not null,
  product_id     uuid not null references public.audio_products (id) on delete cascade,
  download_limit integer not null default 5 check (download_limit > 0),
  download_count integer not null default 0 check (download_count >= 0),
  expires_at     timestamptz,
  revoked        boolean not null default false,
  created_at     timestamptz not null default now()
);

create index if not exists idx_entitlements_order  on public.download_entitlements (order_id);
create index if not exists idx_entitlements_email  on public.download_entitlements (lower(customer_email));

-- One entitlement per product per order.
create unique index if not exists uq_entitlements_order_product
  on public.download_entitlements (order_id, product_id);

-- F. Link payments.order_id to orders now that orders exists ------------------

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'payments_order_id_fkey'
      and conrelid = 'public.payments'::regclass
  ) then
    alter table public.payments
      add constraint payments_order_id_fkey
      foreign key (order_id) references public.orders (id)
      on delete set null;
  end if;
end $$;

-- G. Row level security ------------------------------------------------------------------

alter table public.licences             enable row level security;
alter table public.audio_products       enable row level security;
alter table public.orders               enable row level security;
alter table public.order_items          enable row level security;
alter table public.download_entitlements enable row level security;

-- Licences: public reads active rows only.
drop policy if exists "licences_public_select_active" on public.licences;
create policy "licences_public_select_active" on public.licences
  for select to anon, authenticated
  using (active = true);

drop policy if exists "licences_admin_all" on public.licences;
create policy "licences_admin_all" on public.licences
  for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- Audio products: public reads published rows only.
drop policy if exists "audio_products_public_select_published" on public.audio_products;
create policy "audio_products_public_select_published" on public.audio_products
  for select to anon, authenticated
  using (publication_status = 'Published');

drop policy if exists "audio_products_admin_all" on public.audio_products;
create policy "audio_products_admin_all" on public.audio_products
  for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- Orders, order items, entitlements: administrators only. The service role
-- writes on behalf of checkout, payment webhook and download functions and
-- bypasses RLS by design.
drop policy if exists "orders_admin_all" on public.orders;
create policy "orders_admin_all" on public.orders
  for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());

drop policy if exists "order_items_admin_all" on public.order_items;
create policy "order_items_admin_all" on public.order_items
  for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());

drop policy if exists "entitlements_admin_all" on public.download_entitlements;
create policy "entitlements_admin_all" on public.download_entitlements
  for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- H. Grants -------------------------------------------------------------------------------
-- Public: read access to licences and published products only.
-- Everyone else: administrators through RLS, functions through service role.

grant select on public.licences to anon, authenticated;
grant select on public.audio_products to anon, authenticated;

grant select, insert, update, delete on public.licences to authenticated;
grant select, insert, update, delete on public.audio_products to authenticated;
grant select, insert, update, delete on public.orders to authenticated;
grant select, insert, update, delete on public.order_items to authenticated;
grant select, insert, update, delete on public.download_entitlements to authenticated;
