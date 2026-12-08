-- Refilwe: storage object access policies.
-- Run after 002_rls.sql.
-- Note: Buckets (portfolio-audio, enquiry-attachments, project-deliverables)
-- should be created through the Supabase dashboard or storage API.

-- Attempt bucket creation if permissions allow
insert into storage.buckets (id, name, public)
values
  ('portfolio-audio', 'portfolio-audio', false),
  ('enquiry-attachments', 'enquiry-attachments', false),
  ('project-deliverables', 'project-deliverables', false)
on conflict (id) do nothing;

-- Portfolio audio: public streaming for /public/*, admin for everything
drop policy if exists "portfolio_audio_public_read" on storage.objects;
create policy "portfolio_audio_public_read" on storage.objects
  for select to anon, authenticated
  using (
    bucket_id = 'portfolio-audio'
    and (storage.foldername(name))[1] = 'public'
  );

drop policy if exists "portfolio_audio_admin_all" on storage.objects;
create policy "portfolio_audio_admin_all" on storage.objects
  for all to authenticated
  using (bucket_id = 'portfolio-audio' and public.is_admin())
  with check (bucket_id = 'portfolio-audio' and public.is_admin());

-- Enquiry attachments: admin access only
drop policy if exists "enquiry_attachments_admin_all" on storage.objects;
create policy "enquiry_attachments_admin_all" on storage.objects
  for all to authenticated
  using (bucket_id = 'enquiry-attachments' and public.is_admin())
  with check (bucket_id = 'enquiry-attachments' and public.is_admin());

-- Project deliverables: admin access only
drop policy if exists "project_deliverables_admin_all" on storage.objects;
create policy "project_deliverables_admin_all" on storage.objects
  for all to authenticated
  using (bucket_id = 'project-deliverables' and public.is_admin())
  with check (bucket_id = 'project-deliverables' and public.is_admin());
