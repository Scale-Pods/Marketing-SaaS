-- ==============================================================================
-- Migration: 20261226000056_billing_monthly_credits.sql
-- Purpose:   A yearly plan is charged once a year, and credits were granted only on a charge, so a yearly customer got
--            one month's credits for twelve months. The worker now calls this every hour: in each further month of the
--            paid year the plan's monthly credits are granted, and what was left from the month before expires, exactly
--            as at a monthly renewal. The first month still arrives with the payment itself.
-- ==============================================================================
create function public.billing_grant_monthly_credits()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
  v_month integer;
  v_credits integer;
  v_ref text;
  v_balance integer;
  v_count integer := 0;
begin
  for r in
    select s.org_id, s.plan_id, s.provider_subscription_id, s.current_period_start as started
    from public.subscriptions s
    join public.organizations o on o.id = s.org_id
    where s.billing_interval = 'yearly'
      -- paused stops future charges, not the year already paid for
      and s.status in ('active', 'paused')
      and o.status = 'active' and o.plan_id = s.plan_id
      and s.current_period_end > now()
      and s.current_period_start + interval '1 month' <= now()
  loop
    -- the same lock every credit movement of a workspace takes
    perform 1 from public.organizations where id = r.org_id for update;

    select max(k) into v_month from generate_series(1, 11) k where r.started + make_interval(months => k) <= now();
    select value into v_credits from public.plan_limits where plan_id = r.plan_id and key = 'credits_month';
    if coalesce(v_credits, 0) <= 0 then
      continue;
    end if;

    -- only the current month is granted: a missed earlier one would have expired by now anyway
    v_ref := 'month:' || coalesce(r.provider_subscription_id, r.org_id::text) || ':' || extract(epoch from r.started)::bigint || ':' || v_month;
    if exists (select 1 from public.credit_ledger where org_id = r.org_id and kind = 'grant' and ref = v_ref) then
      continue;
    end if;

    select coalesce(sum(amount), 0) into v_balance from public.credit_ledger where org_id = r.org_id;
    if v_balance > 0 then
      insert into public.credit_ledger (org_id, kind, amount, ref) values (r.org_id, 'expire', -v_balance, 'expire:' || v_ref);
    end if;
    insert into public.credit_ledger (org_id, kind, amount, ref) values (r.org_id, 'grant', v_credits, v_ref);
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;

alter function public.billing_grant_monthly_credits() owner to postgres;
revoke all on function public.billing_grant_monthly_credits() from public, anon, authenticated;
grant execute on function public.billing_grant_monthly_credits() to service_role;
