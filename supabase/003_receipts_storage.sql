-- 003: private storage for receipt photos.
-- Files live at receipts/<group_id>/<random>.jpg; only members of that group
-- can upload or view them. expenses.receipt_url stores that path.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('receipts', 'receipts', false, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

-- True if the file's first folder is a group the current user belongs to.
-- CASE makes sure a non-uuid folder name is rejected instead of erroring.
create or replace function public.can_access_receipt(object_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when (storage.foldername(object_name))[1] ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      then public.is_group_member(((storage.foldername(object_name))[1])::uuid)
    else false
  end
$$;

revoke all on function public.can_access_receipt(text) from public, anon;
grant execute on function public.can_access_receipt(text) to authenticated;

drop policy if exists "receipts: members read" on storage.objects;
create policy "receipts: members read" on storage.objects
  for select to authenticated
  using (bucket_id = 'receipts' and public.can_access_receipt(name));

drop policy if exists "receipts: members upload" on storage.objects;
create policy "receipts: members upload" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'receipts' and public.can_access_receipt(name));
