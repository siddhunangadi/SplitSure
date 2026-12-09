-- SplitSure: add an expense and split it equally, in one step.
-- Run once in the Supabase SQL Editor (splitsure-dev now, splitsure-prod at release).
--
-- Why a function: an expense and its splits must be saved together. If the app
-- saved them one by one and the second part failed, the group would have a bill
-- that nobody owes. Inside a function it is all-or-nothing.
--
-- "security invoker" means it runs as the logged-in user, so all the
-- Row Level Security rules from 001 still apply.

create function public.add_expense(
  p_group_id     uuid,
  p_description  text,
  p_amount       numeric,
  p_paid_by      uuid,
  p_split_with   uuid[],
  p_spent_on     date default current_date,
  p_receipt_url  text default null
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_expense_id uuid;
  v_people     uuid[];
  v_count      int;
  v_cents      bigint;
  v_each       bigint;
  v_extra      int;
  i            int;
begin
  if not public.is_group_member(p_group_id) then
    raise exception 'You are not in this group';
  end if;

  if p_amount is null or p_amount <= 0 then
    raise exception 'Amount must be more than 0';
  end if;

  -- Remove duplicates from the list of people sharing the bill
  select array_agg(distinct person) into v_people from unnest(p_split_with) as person;
  v_count := coalesce(cardinality(v_people), 0);
  if v_count = 0 then
    raise exception 'Choose at least one person to split with';
  end if;

  -- The payer and everyone in the split must be members of this group
  if exists (
    select 1 from unnest(v_people || p_paid_by) as person
    where not exists (
      select 1 from public.group_members gm
      where gm.group_id = p_group_id and gm.user_id = person
    )
  ) then
    raise exception 'Everyone in the split must be a member of the group';
  end if;

  insert into public.expenses (group_id, paid_by, description, amount, spent_on, receipt_url, created_by)
  values (p_group_id, p_paid_by, trim(p_description), round(p_amount, 2), coalesce(p_spent_on, current_date), p_receipt_url, (select auth.uid()))
  returning id into v_expense_id;

  -- Split in paise so nothing is lost to rounding:
  -- ₹100 between 3 people = ₹33.34 + ₹33.33 + ₹33.33
  v_cents := round(p_amount * 100);
  v_each  := v_cents / v_count;
  v_extra := v_cents % v_count;

  for i in 1 .. v_count loop
    insert into public.expense_splits (expense_id, user_id, amount)
    values (v_expense_id, v_people[i], (v_each + case when i <= v_extra then 1 else 0 end) / 100.0);
  end loop;

  return v_expense_id;
end;
$$;

revoke execute on function public.add_expense(uuid, text, numeric, uuid, uuid[], date, text) from anon, public;
grant execute on function public.add_expense(uuid, text, numeric, uuid, uuid[], date, text) to authenticated;
