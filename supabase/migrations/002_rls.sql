-- Refilwe: Row Level Security policies
-- Run after 001_schema.sql

-- 1. Role validation functions
create or replace function public.has_role(_user_id uuid, _role public.app_role)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.user_roles
    where user_id = _user_id and role = _role
  );
$$;

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(public.has_role(auth.uid(), 'admin'::public.app_role), false);
$$;

grant execute on function public.has_role(uuid, public.app_role) to authenticated;
grant execute on function public.is_admin() to anon, authenticated;

-- 2. Enable RLS
alter table public.profiles             enable row level security;
alter table public.user_roles           enable row level security;
alter table public.enquiries            enable row level security;
alter table public.enquiry_attachments  enable row level security;
alter table public.clients              enable row level security;
alter table public.projects             enable row level security;
alter table public.deliverables         enable row level security;
alter table public.portfolio_categories enable row level security;
alter table public.audio_samples        enable row level security;

-- 3. Profiles policies
drop policy if exists "profiles_select_own" on public.profiles;
create policy "profiles_select_own" on public.profiles
  for select to authenticated
  using (id = auth.uid() or public.is_admin());

drop policy if exists "profiles_update_own" on public.profiles;
create policy "profiles_update_own" on public.profiles
  for update to authenticated
  using (id = auth.uid())
  with check (id = auth.uid());

-- 4. User roles policies
drop policy if exists "roles_select_own_or_admin" on public.user_roles;
create policy "roles_select_own_or_admin" on public.user_roles
  for select to authenticated
  using (user_id = auth.uid() or public.is_admin());

drop policy if exists "roles_admin_manage" on public.user_roles;
create policy "roles_admin_manage" on public.user_roles
  for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- 5. Enquiries policies
drop policy if exists "enquiries_public_insert" on public.enquiries;
create policy "enquiries_public_insert" on public.enquiries
  for insert to anon, authenticated
  with check (true);

drop policy if exists "enquiries_admin_all" on public.enquiries;
create policy "enquiries_admin_all" on public.enquiries
  for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- 6. Enquiry attachments policies
drop policy if exists "enquiry_attachments_admin_all" on public.enquiry_attachments;
create policy "enquiry_attachments_admin_all" on public.enquiry_attachments
  for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- 7. Clients policies
drop policy if exists "clients_admin_all" on public.clients;
create policy "clients_admin_all" on public.clients
  for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- 8. Projects policies
drop policy if exists "projects_admin_all" on public.projects;
create policy "projects_admin_all" on public.projects
  for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- 9. Deliverables policies
drop policy if exists "deliverables_admin_all" on public.deliverables;
create policy "deliverables_admin_all" on public.deliverables
  for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- 10. Portfolio categories policies
drop policy if exists "categories_public_select_active" on public.portfolio_categories;
create policy "categories_public_select_active" on public.portfolio_categories
  for select to anon, authenticated
  using (active = true);

drop policy if exists "categories_admin_all" on public.portfolio_categories;
create policy "categories_admin_all" on public.portfolio_categories
  for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- 11. Audio samples policies
drop policy if exists "samples_public_select_published" on public.audio_samples;
create policy "samples_public_select_published" on public.audio_samples
  for select to anon, authenticated
  using (published = true);

drop policy if exists "samples_admin_all" on public.audio_samples;
create policy "samples_admin_all" on public.audio_samples
  for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());
