-- =====================================================================
-- Dárečky – migration 002
-- Run once in: Supabase dashboard → SQL Editor → New query → paste → Run
--
--  1) a wish can belong to several occasions (items.occasion_ids)
--  2) any family member can rename an occasion; delete only when it is empty
--  3) members can change their own display name (the name on the login screen)
-- =====================================================================

-- 1) several occasions per wish ---------------------------------------
alter table public.items add column occasion_ids uuid[] not null default '{}';
update public.items set occasion_ids = array[occasion_id] where occasion_id is not null;
alter table public.items drop column occasion_id;
alter table public.items add constraint items_occasion_ids_max check (cardinality(occasion_ids) <= 20);
create index items_occasion_ids_idx on public.items using gin (occasion_ids);

-- 2) occasions: rename by anyone, delete only when no wish uses it -----
drop policy if exists "creator edits occasion"   on public.occasions;
drop policy if exists "creator deletes occasion" on public.occasions;

create policy "family edits occasions" on public.occasions
  for update to authenticated using (true) with check (true);
create policy "family deletes empty occasions" on public.occasions
  for delete to authenticated
  using (not exists (select 1 from public.items i where occasions.id = any (i.occasion_ids)));

-- 3) change my own display name ----------------------------------------
create or replace function public.update_my_name(p_name text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  p_name := btrim(p_name);
  if length(p_name) not between 1 and 40 then raise exception 'invalid_name'; end if;
  update profiles set name = p_name where id = auth.uid();
end $$;

revoke execute on function public.update_my_name(text) from public, anon;
grant  execute on function public.update_my_name(text) to authenticated;
