-- SplitSure: initial database schema
-- Run once in the Supabase SQL Editor: first on splitsure-dev, later on splitsure-prod.
--
-- Tables
--   profiles        one row per user (name, email), filled automatically on sign-up
--   groups          a group of people sharing costs (a trip, a flat...)
--   group_members   who is in which group
--   expenses        one bill paid by one person
--   expense_splits  how much of a bill each person owes
--   settlements     a payment from one member to another (Razorpay)
--
-- Security
--   Row Level Security (RLS) is on for every table. The browser (publishable key)
--   can only read and write rows of groups the logged-in user belongs to.
--   The FastAPI backend connects with DATABASE_URL as the database owner, which
--   skips RLS, so the backend must check permissions itself.

-- ---------------------------------------------------------------------------
-- 1. Tables
-- ---------------------------------------------------------------------------

create table public.profiles (
  id          uuid primary key references auth.users (id) on delete cascade,
  full_name   text,
  email       text,
  created_at  timestamptz not null default now()
);

create table public.groups (
  id           uuid primary key default gen_random_uuid(),
  name         text not null check (char_length(name) between 1 and 80),
  currency     text not null default 'INR',
  invite_code  text not null unique default upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8)),
  created_by   uuid not null references public.profiles (id),
  created_at   timestamptz not null default now()
);

create table public.group_members (
  group_id   uuid not null references public.groups (id) on delete cascade,
  user_id    uuid not null references public.profiles (id) on delete cascade,
  role       text not null default 'member' check (role in ('owner', 'member')),
  joined_at  timestamptz not null default now(),
  primary key (group_id, user_id)
);

create table public.expenses (
  id           uuid primary key default gen_random_uuid(),
  group_id     uuid not null references public.groups (id) on delete cascade,
  paid_by      uuid not null references public.profiles (id),
  description  text not null check (char_length(description) between 1 and 200),
  amount       numeric(12, 2) not null check (amount > 0),
  spent_on     date not null default current_date,
  receipt_url  text,
  created_by   uuid not null references public.profiles (id),
  created_at   timestamptz not null default now()
);

create table public.expense_splits (
  expense_id  uuid not null references public.expenses (id) on delete cascade,
  user_id     uuid not null references public.profiles (id),
  amount      numeric(12, 2) not null check (amount >= 0),
  primary key (expense_id, user_id)
);

create table public.settlements (
  id                   uuid primary key default gen_random_uuid(),
  group_id             uuid not null references public.groups (id) on delete cascade,
  from_user            uuid not null references public.profiles (id),
  to_user              uuid not null references public.profiles (id),
  amount               numeric(12, 2) not null check (amount > 0),
  status               text not null default 'pending' check (status in ('pending', 'paid', 'failed')),
  razorpay_order_id    text unique,
  razorpay_payment_id  text unique,
  created_at           timestamptz not null default now(),
  paid_at              timestamptz,
  check (from_user <> to_user)
);

-- Indexes for the lookups the app does most
create index on public.group_members (user_id);
create index on public.expenses (group_id, spent_on desc);
create index on public.expense_splits (user_id);
create index on public.settlements (group_id);

-- ---------------------------------------------------------------------------
-- 2. Automatic rows
-- ---------------------------------------------------------------------------

-- A profile is created for every new sign-up, using the name typed on the form
create function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, full_name, email)
  values (new.id, new.raw_user_meta_data ->> 'full_name', new.email);
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Users who signed up before this script ran get a profile too
insert into public.profiles (id, full_name, email)
select id, raw_user_meta_data ->> 'full_name', email
from auth.users
on conflict (id) do nothing;

-- Whoever creates a group becomes its owner automatically
create function public.handle_new_group()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.group_members (group_id, user_id, role)
  values (new.id, new.created_by, 'owner');
  return new;
end;
$$;

create trigger on_group_created
  after insert on public.groups
  for each row execute function public.handle_new_group();

-- ---------------------------------------------------------------------------
-- 3. Helper functions used by the security rules
-- ---------------------------------------------------------------------------

-- Is the logged-in user a member of this group?
-- "security definer" lets it read group_members without triggering that
-- table's own rules again (which would loop forever).
create function public.is_group_member(gid uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.group_members
    where group_id = gid and user_id = (select auth.uid())
  );
$$;

-- Join a group with its invite code (the "Join group with barcode" button)
create function public.join_group(code text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  gid uuid;
begin
  if (select auth.uid()) is null then
    raise exception 'Not logged in';
  end if;

  select id into gid from public.groups where invite_code = upper(trim(code));
  if gid is null then
    raise exception 'Invalid invite code';
  end if;

  insert into public.group_members (group_id, user_id)
  values (gid, (select auth.uid()))
  on conflict do nothing;

  return gid;
end;
$$;

-- ---------------------------------------------------------------------------
-- 4. Row Level Security
-- ---------------------------------------------------------------------------

alter table public.profiles       enable row level security;
alter table public.groups         enable row level security;
alter table public.group_members  enable row level security;
alter table public.expenses       enable row level security;
alter table public.expense_splits enable row level security;
alter table public.settlements    enable row level security;

-- profiles: see yourself and people who share a group with you; edit only yourself
create policy "profiles: read self and group mates" on public.profiles
  for select to authenticated
  using (
    id = (select auth.uid())
    or exists (
      select 1 from public.group_members gm
      where gm.user_id = profiles.id and public.is_group_member(gm.group_id)
    )
  );

create policy "profiles: update self" on public.profiles
  for update to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

-- groups: members can see; anyone logged in can create; only the creator edits or deletes
create policy "groups: members read" on public.groups
  for select to authenticated
  using (public.is_group_member(id) or created_by = (select auth.uid()));

create policy "groups: create as yourself" on public.groups
  for insert to authenticated
  with check (created_by = (select auth.uid()));

create policy "groups: creator updates" on public.groups
  for update to authenticated
  using (created_by = (select auth.uid()))
  with check (created_by = (select auth.uid()));

create policy "groups: creator deletes" on public.groups
  for delete to authenticated
  using (created_by = (select auth.uid()));

-- group_members: members see the member list; members can add people;
-- you can leave a group yourself. Joining by code goes through join_group().
create policy "group_members: members read" on public.group_members
  for select to authenticated
  using (public.is_group_member(group_id));

create policy "group_members: members add" on public.group_members
  for insert to authenticated
  with check (public.is_group_member(group_id) and role = 'member');

create policy "group_members: leave" on public.group_members
  for delete to authenticated
  using (user_id = (select auth.uid()));

-- expenses: members read and add; only the person who added one edits or deletes it
create policy "expenses: members read" on public.expenses
  for select to authenticated
  using (public.is_group_member(group_id));

create policy "expenses: members add" on public.expenses
  for insert to authenticated
  with check (
    public.is_group_member(group_id)
    and created_by = (select auth.uid())
  );

create policy "expenses: creator updates" on public.expenses
  for update to authenticated
  using (created_by = (select auth.uid()))
  with check (created_by = (select auth.uid()) and public.is_group_member(group_id));

create policy "expenses: creator deletes" on public.expenses
  for delete to authenticated
  using (created_by = (select auth.uid()));

-- expense_splits: follow the expense they belong to
create policy "expense_splits: members read" on public.expense_splits
  for select to authenticated
  using (exists (
    select 1 from public.expenses e
    where e.id = expense_splits.expense_id and public.is_group_member(e.group_id)
  ));

create policy "expense_splits: expense creator writes" on public.expense_splits
  for all to authenticated
  using (exists (
    select 1 from public.expenses e
    where e.id = expense_splits.expense_id and e.created_by = (select auth.uid())
  ))
  with check (exists (
    select 1 from public.expenses e
    where e.id = expense_splits.expense_id and e.created_by = (select auth.uid())
  ));

-- settlements: members read; you can only start a payment from yourself.
-- Marking one as "paid" is done by the backend after Razorpay confirms it,
-- so there is no update rule for the browser.
create policy "settlements: members read" on public.settlements
  for select to authenticated
  using (public.is_group_member(group_id));

create policy "settlements: start your own" on public.settlements
  for insert to authenticated
  with check (
    from_user = (select auth.uid())
    and status = 'pending'
    and public.is_group_member(group_id)
  );

-- ---------------------------------------------------------------------------
-- 5. Who may use the tables through the Data API
-- ---------------------------------------------------------------------------

-- Logged-out visitors get nothing; logged-in users get access, limited by the rules above
revoke all on public.profiles, public.groups, public.group_members,
  public.expenses, public.expense_splits, public.settlements from anon;

grant select, insert, update, delete on public.profiles, public.groups, public.group_members,
  public.expenses, public.expense_splits, public.settlements to authenticated;

revoke execute on function public.join_group(text) from anon, public;
grant execute on function public.join_group(text) to authenticated;
revoke execute on function public.is_group_member(uuid) from anon, public;
grant execute on function public.is_group_member(uuid) to authenticated;
revoke execute on function public.handle_new_user() from anon, authenticated, public;
revoke execute on function public.handle_new_group() from anon, authenticated, public;
