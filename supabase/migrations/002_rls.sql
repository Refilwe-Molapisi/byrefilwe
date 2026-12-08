-- Refilwe: Row Level Security policies.
-- Run after 001_schema.sql.
--
-- Security model:
--   * Anonymous visitors may INSERT enquiries but can never SELECT, UPDATE
--     or DELETE any business record.
--   * Only authenticated users with a profiles row of role 'admin' manage
--     business records. Frontend checks are a convenience only; the database
--     is the enforcement layer.
--   * Anonymous visitors may SELECT active portfolio categories and
--     PUBLISHED audio samples only.

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and role = 'admin'
  );
$$;

grant execute on function public.is_admin() to anon, authenticated;

alter table public.profiles            enable row level security;
alter table public.enquiries           enable row level security;
alter table public.enquiry_attachments enable row level security;
alter table public.clients             enable row level security;
alter table public.projects            enable row level security;
alter table public.deliverables        enable row level security;
alter table public.portfolio_categories enable row level security;
alter table public.audio_samples       enable row level security;

-- Profiles --------------------------------------------------------------------

drop policy if exists "profiles_select_own" on public.profiles;
create policy "profiles_select_own" on public.profiles
  for select to authenticated
  using (id = auth.uid());

drop policy if exists "profiles_admin_select_all" on public.profiles;
create policy "profiles_admin_select_all" on public.profiles
  for select to authenticated
  using (public.is_admin());

drop policy if exists "profiles_update_own" on public.profiles;
create policy "profiles_update_own" on public.profiles
  for update to authenticated
  using (id = auth.uid())
  with check (id = auth.uid());

-- No insert or delete policies: profiles are provisioned by the owner from
-- the SQL editor or the Supabase dashboard (service role bypasses RLS).

-- Enquiries --------------------------------------------------------------------

drop policy if exists "enquiries_public_insert" on public.enquiries;
create policy "enquiries_public_insert" on public.enquiries
  for insert to anon, authenticated
  with check (true);

drop policy if exists "enquiries_admin_all" on public.enquiries;
create policy "enquiries_admin_all" on public.enquiries
  for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- Enquiry attachments -----------------------------------------------------------

drop policy if exists "enquiry_attachments_admin_all" on public.enquiry_attachments;
create policy "enquiry_attachments_admin_all" on public.enquiry_attachments
  for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- Rows are written by the submit-enquiry edge function with the service
-- role, which bypasses RLS. Anonymous users have no policies at all here.

-- Clients -------------------------------------------------------------------------

drop policy if exists "clients_admin_all" on public.clients;
create policy "clients_admin_all" on public.clients
  for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- Projects -------------------------------------------------------------------------

drop policy if exists "projects_admin_all" on public.projects;
create policy "projects_admin_all" on public.projects
  for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- Deliverables -----------------------------------------------------------------------

drop policy if exists "deliverables_admin_all" on public.deliverables;
create policy "deliverables_admin_all" on public.deliverables
  for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- Portfolio categories ------------------------------------------------------------------

drop policy if exists "categories_public_select_active" on public.portfolio_categories;
create policy "categories_public_select_active" on public.portfolio_categories
  for select to anon, authenticated
  using (active = true);

drop policy if exists "categories_admin_all" on public.portfolio_categories;
create policy "categories_admin_all" on public.portfolio_categories
  for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- Audio samples ---------------------------------------------------------------------------

drop policy if exists "samples_public_select_published" on public.audio_samples;
create policy "samples_public_select_published" on public.audio_samples
  for select to anon, authenticated
  using (published = true);

drop policy if exists "samples_admin_all" on public.audio_samples;
create policy "samples_admin_all" on public.audio_samples
  for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());
