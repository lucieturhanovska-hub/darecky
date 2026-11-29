-- =====================================================================
-- Dárečky – database schema for Supabase
-- Run once in: Supabase dashboard → SQL Editor → New query → paste → Run
--
-- Security model
--   * One Supabase project = one family. Every signed-in user is a family
--     member; public sign-up must be switched OFF (see README).
--   * Members are created only by an admin, through the `admin-members`
--     edge function. Login is "username + password"; behind the scenes the
--     username maps to the e-mail <username>@<LOGIN_DOMAIN>.
--   * Who buys what (claims) is never readable directly. It is exposed only
--     through get_claims(), which hides claims on your own items (surprise!)
--     and hides the buyer of anonymous claims.
-- =====================================================================

create extension if not exists pgcrypto;

-- ---------- tables ----------------------------------------------------

create table public.profiles (
  id                   uuid primary key references auth.users(id) on delete cascade,
  username             text not null unique check (username ~ '^[a-z0-9-]{1,40}$'),
  name                 text not null check (length(name) between 1 and 40),
  color                text not null default 'pink',
  is_admin             boolean not null default false,
  must_change_password boolean not null default true,
  created_at           timestamptz not null default now()
);

create table public.occasions (
  id         uuid primary key default gen_random_uuid(),
  name       text not null check (length(name) between 1 and 80),
  emoji      text not null default '🎁' check (length(emoji) <= 8),
  created_by uuid default auth.uid() references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);

create table public.items (
  id          uuid primary key default gen_random_uuid(),
  owner_id    uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  occasion_ids uuid[] not null default '{}' check (cardinality(occasion_ids) <= 20),
  title       text not null check (length(title) between 1 and 200),
  url         text check (url is null or (url ~* '^https?://' and length(url) <= 2000)),
  price       integer check (price is null or price between 0 and 10000000),
  prio        smallint not null default 2 check (prio between 1 and 3),
  note        text check (note is null or length(note) <= 1000),
  created_at  timestamptz not null default now()
);
create index items_owner_idx on public.items(owner_id);
create index items_occasion_ids_idx on public.items using gin (occasion_ids);

-- A claim = "someone is buying this". One claim per item at most.
create table public.claims (
  item_id      uuid primary key references public.items(id) on delete cascade,
  organizer_id uuid not null references public.profiles(id) on delete cascade,
  anonymous    boolean not null default false,
  is_group     boolean not null default false,   -- "let's chip in together"
  bought       boolean not null default false,
  created_at   timestamptz not null default now(),
  check (not (anonymous and is_group))
);

-- People chipping in on a group claim (the organizer is one of them).
create table public.claim_participants (
  item_id   uuid not null references public.claims(item_id) on delete cascade,
  user_id   uuid not null references public.profiles(id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (item_id, user_id)
);

-- ---------- row level security ------------------------------------------

alter table public.profiles           enable row level security;
alter table public.occasions          enable row level security;
alter table public.items              enable row level security;
alter table public.claims             enable row level security;   -- no policies: RPC only
alter table public.claim_participants enable row level security;   -- no policies: RPC only

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select is_admin from profiles where id = auth.uid()), false);
$$;

-- profiles: family can see each other; changes only via edge function / RPC
create policy "family reads profiles" on public.profiles
  for select to authenticated using (true);

-- occasions: everyone sees, adds and renames; delete only when no wish uses it
create policy "family reads occasions" on public.occasions
  for select to authenticated using (true);
create policy "family adds occasions" on public.occasions
  for insert to authenticated with check (created_by = auth.uid());
create policy "family edits occasions" on public.occasions
  for update to authenticated using (true) with check (true);
create policy "family deletes empty occasions" on public.occasions
  for delete to authenticated
  using (not exists (select 1 from public.items i where occasions.id = any (i.occasion_ids)));

-- items: everyone sees all wishes; only the owner manages their own
create policy "family reads items" on public.items
  for select to authenticated using (true);
create policy "owner adds items" on public.items
  for insert to authenticated with check (owner_id = auth.uid());
create policy "owner edits items" on public.items
  for update to authenticated using (owner_id = auth.uid()) with check (owner_id = auth.uid());
create policy "owner deletes items" on public.items
  for delete to authenticated using (owner_id = auth.uid());

-- ---------- functions (RPC) ---------------------------------------------

-- Names for the login screen (works before login). First names only.
create or replace function public.login_names()
returns table (username text, name text, color text)
language sql stable security definer set search_path = public as $$
  select username, name, color from profiles order by created_at;
$$;

-- Claims visible to the current user. Never returns claims on my own items;
-- hides the organizer of anonymous claims unless it is me.
create or replace function public.get_claims()
returns table (item_id uuid, organizer_id uuid, anonymous boolean, is_group boolean,
               bought boolean, participants uuid[], mine boolean)
language sql stable security definer set search_path = public as $$
  select c.item_id,
         case when c.anonymous and c.organizer_id <> auth.uid() then null else c.organizer_id end,
         c.anonymous, c.is_group, c.bought,
         case when c.is_group
              then array(select p.user_id from claim_participants p
                         where p.item_id = c.item_id order by p.joined_at)
         end,
         c.organizer_id = auth.uid()
           or exists (select 1 from claim_participants p
                      where p.item_id = c.item_id and p.user_id = auth.uid())
  from claims c
  join items i on i.id = c.item_id
  where auth.uid() is not null
    and i.owner_id <> auth.uid();
$$;

-- Claim an item. mode: 'named' | 'anon' | 'group'
create or replace function public.claim_item(p_item uuid, p_mode text)
returns void language plpgsql security definer set search_path = public as $$
declare v_owner uuid;
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  if p_mode not in ('named', 'anon', 'group') then raise exception 'invalid_mode'; end if;
  select owner_id into v_owner from items where id = p_item;
  if v_owner is null then raise exception 'item_not_found'; end if;
  if v_owner = auth.uid() then raise exception 'own_item'; end if;

  begin
    insert into claims (item_id, organizer_id, anonymous, is_group)
    values (p_item, auth.uid(), p_mode = 'anon', p_mode = 'group');
  exception when unique_violation then
    raise exception 'already_claimed';
  end;
  if p_mode = 'group' then
    insert into claim_participants (item_id, user_id) values (p_item, auth.uid());
  end if;
end $$;

-- Join someone's group claim.
create or replace function public.join_group(p_item uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  if not exists (select 1 from claims c join items i on i.id = c.item_id
                 where c.item_id = p_item and c.is_group and not c.bought
                   and i.owner_id <> auth.uid()) then
    raise exception 'not_joinable';
  end if;
  insert into claim_participants (item_id, user_id) values (p_item, auth.uid())
  on conflict do nothing;
end $$;

-- Release my claim, or leave a group. If the organizer leaves a group,
-- the longest-standing remaining participant takes over.
create or replace function public.leave_claim(p_item uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_claim claims%rowtype; v_next uuid;
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  select * into v_claim from claims where item_id = p_item for update;
  if not found then return; end if;

  if not v_claim.is_group then
    delete from claims where item_id = p_item and organizer_id = auth.uid();
    return;
  end if;

  delete from claim_participants where item_id = p_item and user_id = auth.uid();
  select user_id into v_next from claim_participants
   where item_id = p_item order by joined_at limit 1;
  if v_next is null then
    delete from claims where item_id = p_item;
  elsif v_claim.organizer_id = auth.uid() then
    update claims set organizer_id = v_next where item_id = p_item;
  end if;
end $$;

-- Mark as bought (organizer only).
create or replace function public.mark_bought(p_item uuid)
returns void language sql security definer set search_path = public as $$
  update claims set bought = true where item_id = p_item and organizer_id = auth.uid();
$$;

-- Called by the app after the user has set their own password.
create or replace function public.password_changed()
returns void language sql security definer set search_path = public as $$
  update profiles set must_change_password = false where id = auth.uid();
$$;

-- Change my own display name (the name shown on the login screen).
create or replace function public.update_my_name(p_name text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  p_name := btrim(p_name);
  if length(p_name) not between 1 and 40 then raise exception 'invalid_name'; end if;
  update profiles set name = p_name where id = auth.uid();
end $$;

-- Only signed-in users may call the RPCs (login_names is also for anon).
revoke execute on all functions in schema public from public, anon;
grant  execute on function public.login_names()            to anon, authenticated;
grant  execute on function public.is_admin()               to authenticated;
grant  execute on function public.get_claims()             to authenticated;
grant  execute on function public.claim_item(uuid, text)   to authenticated;
grant  execute on function public.join_group(uuid)         to authenticated;
grant  execute on function public.leave_claim(uuid)        to authenticated;
grant  execute on function public.mark_bought(uuid)        to authenticated;
grant  execute on function public.password_changed()       to authenticated;
grant  execute on function public.update_my_name(text)      to authenticated;

-- ---------- starter data --------------------------------------------------

insert into public.occasions (name, emoji, created_by) values
  ('Vánoce 2026', '🎄', null),
  ('Narozeniny',  '🎂', null),
  ('Kdykoliv',    '✨', null);
