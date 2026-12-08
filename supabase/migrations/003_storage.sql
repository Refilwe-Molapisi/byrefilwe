-- Refilwe: storage buckets and access policies.
-- Run after 002_rls.sql.
--
-- Buckets are private. Public streaming is granted per folder:
--   portfolio-audio/public/*  -> readable by anyone (published samples)
--   portfolio-audio/drafts/*  -> administrators only (unpublished)
-- Enquiry attachments and project deliverables never have public policies;
-- administrators reach them through short lived signed URLs.

insert into storage.buckets (id, name, public, file_size_limit)
values
  ('portfolio-audio', 'portfolio-audio', false, 26214400),
  ('enquiry-attachments', 'enquiry-attachments', false, 10485760),
  ('project-deliverables', 'project-deliverables', false, 104857600)
on conflict (id) do nothing;

-- Portfolio audio ------------------------------------------------------------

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

-- Enquiry attachments ----------------------------------------------------------

drop policy if exists "enquiry_attachments_admin_all" on storage.objects;
create policy "enquiry_attachments_admin_all" on storage.objects
  for all to authenticated
  using (bucket_id = 'enquiry-attachments' and public.is_admin())
  with check (bucket_id = 'enquiry-attachments' and public.is_admin());

-- Project deliverables -------------------------------------------------------------

drop policy if exists "project_deliverables_admin_all" on storage.objects;
create policy "project_deliverables_admin_all" on storage.objects
  for all to authenticated
  using (bucket_id = 'project-deliverables' and public.is_admin())
  with check (bucket_id = 'project-deliverables' and public.is_admin());
