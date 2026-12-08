-- Refilwe voiceover business: core relational schema
-- Run order: 001_schema.sql -> 002_rls.sql -> 003_storage.sql -> 004_seed.sql

create extension if not exists pgcrypto;

-- 1. Reference number sequences
create sequence if not exists public.enquiry_reference_seq start 1001;
create sequence if not exists public.project_reference_seq start 1001;

-- 2. Updated_at maintenance helper
create or replace function public.touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- 3. Profiles table
create table if not exists public.profiles (
  id          uuid primary key references auth.users (id) on delete cascade,
  full_name   text        not null default '',
  email       text        not null default '',
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

drop trigger if exists trg_profiles_touch on public.profiles;
create trigger trg_profiles_touch before update on public.profiles
  for each row execute function public.touch_updated_at();

-- 4. Isolated Roles (prevents client-side privilege escalation)
do $$
begin
  if not exists (select 1 from pg_type where typname = 'app_role' and typnamespace = 'public'::regnamespace) then
    create type public.app_role as enum ('admin', 'client');
  end if;
end
$$;

create table if not exists public.user_roles (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references auth.users (id) on delete cascade,
  role       public.app_role not null default 'client',
  created_at timestamptz not null default now(),
  unique (user_id, role)
);

-- 5. Auto-sync profiles & studio owner admin assignment
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, full_name, email)
  values (
    new.id,
    coalesce(new.raw_user_meta_data->>'full_name', ''),
    coalesce(new.email, '')
  )
  on conflict (id) do update
  set
    email = excluded.email,
    full_name = case when public.profiles.full_name = '' then excluded.full_name else public.profiles.full_name end;

  if lower(coalesce(new.email, '')) = 'byrefilwe@icloud.com' then
    insert into public.user_roles (user_id, role)
    values (new.id, 'admin'::public.app_role)
    on conflict (user_id, role) do nothing;
  end if;

  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Backfill profile/roles for any existing auth user
insert into public.profiles (id, full_name, email)
select id, coalesce(raw_user_meta_data->>'full_name', ''), coalesce(email, '')
from auth.users
on conflict (id) do nothing;

insert into public.user_roles (user_id, role)
select id, 'admin'::public.app_role
from auth.users
where lower(email) = 'byrefilwe@icloud.com'
on conflict (user_id, role) do nothing;

-- 6. Enquiries table
create table if not exists public.enquiries (
  id                      uuid primary key default gen_random_uuid(),
  reference_number        text unique,
  full_name               text not null check (length(full_name) between 1 and 120),
  email                   text not null check (length(email) between 3 and 200),
  organisation            text,
  project_type            text,
  project_description     text,
  script_available        text,
  estimated_word_count    integer check (estimated_word_count >= 0),
  estimated_duration      text,
  intended_usage          text,
  preferred_delivery_date date,
  additional_information  text,
  status                  text not null default 'New'
                          check (status in (
                            'New', 'Reviewed', 'Awaiting Client Response',
                            'Quoted', 'Accepted', 'Declined',
                            'Converted to Project', 'Archived')),
  source                  text not null default 'work_with_me'
                          check (source in ('work_with_me', 'contact')),
  internal_notes          text,
  created_at              timestamptz not null default now(),
  updated_at              timestamptz not null default now()
);

create index if not exists idx_enquiries_status on public.enquiries (status, created_at desc);
create index if not exists idx_enquiries_email on public.enquiries (lower(email));
create index if not exists idx_enquiries_created on public.enquiries (created_at desc);

create or replace function public.assign_enquiry_reference()
returns trigger
language plpgsql
as $$
begin
  if new.reference_number is null or new.reference_number = '' then
    new.reference_number := 'RQ-' || to_char(now(), 'YYYY') || '-'
      || lpad(nextval('public.enquiry_reference_seq')::text, 5, '0');
  end if;
  return new;
end;
$$;

drop trigger if exists trg_enquiry_reference on public.enquiries;
create trigger trg_enquiry_reference before insert on public.enquiries
  for each row execute function public.assign_enquiry_reference();

drop trigger if exists trg_enquiries_touch on public.enquiries;
create trigger trg_enquiries_touch before update on public.enquiries
  for each row execute function public.touch_updated_at();

-- 7. Enquiry attachments
create table if not exists public.enquiry_attachments (
  id           uuid primary key default gen_random_uuid(),
  enquiry_id   uuid not null references public.enquiries (id) on delete cascade,
  file_name    text not null,
  storage_path text not null,
  file_type    text,
  file_size    bigint,
  created_at   timestamptz not null default now()
);

create index if not exists idx_enquiry_attachments_enquiry on public.enquiry_attachments (enquiry_id);

-- 8. Clients
create table if not exists public.clients (
  id            uuid primary key default gen_random_uuid(),
  full_name     text not null default '',
  email         text not null default '',
  organisation  text,
  telephone     text,
  notes         text,
  client_status text not null default 'lead' check (client_status in ('lead', 'active', 'inactive')),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create unique index if not exists uq_clients_email on public.clients (lower(email)) where email <> '';
create index if not exists idx_clients_status on public.clients (client_status);

drop trigger if exists trg_clients_touch on public.clients;
create trigger trg_clients_touch before update on public.clients
  for each row execute function public.touch_updated_at();

-- 9. Projects
create table if not exists public.projects (
  id                  uuid primary key default gen_random_uuid(),
  project_reference   text unique,
  client_id           uuid references public.clients (id) on delete restrict,
  enquiry_id          uuid references public.enquiries (id) on delete set null,
  project_name        text not null,
  project_type        text,
  project_description text,
  script_details      text,
  usage_scope         text,
  agreed_fee          numeric(12, 2) check (agreed_fee >= 0),
  deposit_amount      numeric(12, 2) default 0 check (deposit_amount >= 0),
  balance_amount      numeric(12, 2) default 0,
  project_status      text not null default 'Awaiting Quote'
                      check (project_status in (
                        'Awaiting Quote', 'Quote Sent', 'Awaiting Deposit',
                        'In Production', 'Awaiting Review',
                        'Revision Requested', 'Completed', 'Cancelled')),
  deadline            date,
  internal_notes      text,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

create index if not exists idx_projects_status on public.projects (project_status);
create index if not exists idx_projects_client on public.projects (client_id);
create index if not exists idx_projects_deadline on public.projects (deadline);

create or replace function public.assign_project_reference()
returns trigger
language plpgsql
as $$
begin
  if new.project_reference is null or new.project_reference = '' then
    new.project_reference := 'PRJ-' || to_char(now(), 'YYYY') || '-'
      || lpad(nextval('public.project_reference_seq')::text, 5, '0');
  end if;
  return new;
end;
$$;

drop trigger if exists trg_project_reference on public.projects;
create trigger trg_project_reference before insert on public.projects
  for each row execute function public.assign_project_reference();

create or replace function public.recalculate_project_balance()
returns trigger
language plpgsql
as $$
begin
  new.balance_amount := coalesce(new.agreed_fee, 0) - coalesce(new.deposit_amount, 0);
  return new;
end;
$$;

drop trigger if exists trg_project_balance on public.projects;
create trigger trg_project_balance before insert or update on public.projects
  for each row execute function public.recalculate_project_balance();

drop trigger if exists trg_projects_touch on public.projects;
create trigger trg_projects_touch before update on public.projects
  for each row execute function public.touch_updated_at();

-- 10. Portfolio categories
create table if not exists public.portfolio_categories (
  id            uuid primary key default gen_random_uuid(),
  name          text not null,
  slug          text not null unique,
  description   text,
  display_order integer not null default 0,
  active        boolean not null default true,
  created_at    timestamptz not null default now()
);

-- 11. Audio samples
create table if not exists public.audio_samples (
  id                 uuid primary key default gen_random_uuid(),
  title              text not null,
  slug               text not null unique,
  description        text,
  category_id        uuid not null references public.portfolio_categories (id) on delete restrict,
  audio_storage_path text not null,
  duration_seconds   integer check (duration_seconds >= 0),
  display_order      integer not null default 0,
  featured           boolean not null default false,
  published          boolean not null default false,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);

create index if not exists idx_audio_samples_published on public.audio_samples (published, display_order);
create index if not exists idx_audio_samples_category on public.audio_samples (category_id);

drop trigger if exists trg_audio_samples_touch on public.audio_samples;
create trigger trg_audio_samples_touch before update on public.audio_samples
  for each row execute function public.touch_updated_at();

-- 12. Deliverables
create table if not exists public.deliverables (
  id           uuid primary key default gen_random_uuid(),
  project_id   uuid not null references public.projects (id) on delete cascade,
  file_name    text not null,
  storage_path text not null,
  file_type    text,
  file_size    bigint,
  description  text,
  created_at   timestamptz not null default now()
);

create index if not exists idx_deliverables_project on public.deliverables (project_id);

-- 13. Grants for schema, tables, and sequences
grant usage on schema public to anon, authenticated;
grant all on all tables in schema public to authenticated;
grant select, insert on public.enquiries to anon;
grant select on public.portfolio_categories to anon;
grant select on public.audio_samples to anon;
grant usage, select on all sequences in schema public to anon, authenticated;
  
