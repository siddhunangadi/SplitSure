-- SplitSure: add an expense where each person owes a different amount.
-- Run once in the Supabase SQL Editor (splitsure-dev now, splitsure-prod at release).
--
-- Example: you paid ₹900 for two friends: Ravi owes ₹600 and Meera owes ₹300.
-- You are not in the list, so you owe nothing and are owed ₹900.
--
-- Like add_expense (002), it saves the expense and its splits together
-- (all-or-nothing) and runs as the logged-in user, so the RLS rules still apply.

create function public.add_expense_exact(
  p_group_id     uuid,
  p_description  text,
  p_amount       numeric,
  p_paid_by      uuid,
  p_split_with   uuid[],
  p_amounts      numeric[],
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
  v_count      int;
  i            int;
begin
  if not public.is_group_member(p_group_id) then
    raise exception 'You are not in this group';
  end if;

  if p_amount is null or p_amount <= 0 or p_amount <> round(p_amount, 2) then
    raise exception 'Amount must be more than 0, with at most 2 decimals';
  end if;

  v_count := coalesce(cardinality(p_split_with), 0);
  if v_count = 0 then
    raise exception 'Choose at least one person to split with';
  end if;

  if coalesce(cardinality(p_amounts), 0) <> v_count then
    raise exception 'Each person needs exactly one amount';
  end if;

  if (select count(distinct person) from unnest(p_split_with) as person) <> v_count then
    raise exception 'A person is listed twice';
  end if;

  if exists (select 1 from unnest(p_amounts) as a where a is null or a <= 0 or a <> round(a, 2)) then
    raise exception 'Each amount must be more than 0, with at most 2 decimals';
  end if;

  if (select sum(a) from unnest(p_amounts) as a) <> p_amount then
    raise exception 'The amounts must add up to the total';
  end if;

  -- The payer and everyone in the split must be members of this group
  if exists (
    select 1 from unnest(p_split_with || p_paid_by) as person
    where not exists (
      select 1 from public.group_members gm
      where gm.group_id = p_group_id and gm.user_id = person
    )
  ) then
    raise exception 'Everyone in the split must be a member of the group';
  end if;

  insert into public.expenses (group_id, paid_by, description, amount, spent_on, receipt_url, created_by)
  values (p_group_id, p_paid_by, trim(p_description), p_amount, coalesce(p_spent_on, current_date), p_receipt_url, (select auth.uid()))
  returning id into v_expense_id;

  for i in 1 .. v_count loop
    insert into public.expense_splits (expense_id, user_id, amount)
    values (v_expense_id, p_split_with[i], p_amounts[i]);
  end loop;

  return v_expense_id;
end;
$$;

revoke execute on function public.add_expense_exact(uuid, text, numeric, uuid, uuid[], numeric[], date, text) from anon, public;
grant execute on function public.add_expense_exact(uuid, text, numeric, uuid, uuid[], numeric[], date, text) to authenticated;
