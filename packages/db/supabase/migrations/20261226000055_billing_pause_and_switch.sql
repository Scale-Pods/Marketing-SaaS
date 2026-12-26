-- ==============================================================================
-- Migration: 20261226000055_billing_pause_and_switch.sql
-- Purpose:   Two things Razorpay does that billing did not handle.
--   * A subscription can be paused (from a UPI app, for one). The paid period runs out, then the workspace is read-only.
--   * A plan can be changed in place only for cards. For UPI and bank mandates a second subscription is approved now and
--     starts when the present one ends: the next_* columns remember it. The plan in use never changes until money moves.
-- ==============================================================================

alter table public.subscriptions drop constraint subscriptions_status_check;
alter table public.subscriptions add constraint subscriptions_status_check
  check (status in ('created', 'active', 'past_due', 'halted', 'paused', 'cancelled', 'completed'));

alter table public.subscriptions
  add column next_provider_subscription_id text,
  add column next_plan_id text references public.plans(id),
  add column next_billing_interval text check (next_billing_interval in ('monthly', 'yearly')),
  add column next_confirmed boolean not null default false,
  add constraint subscriptions_next_complete check (
    (next_provider_subscription_id is null) = (next_plan_id is null)
    and (next_plan_id is null) = (next_billing_interval is null)
    and (next_provider_subscription_id is not null or not next_confirmed));

create or replace function public.billing_apply_event(
  p_org uuid,
  p_provider text,
  p_event_id text,
  p_event_type text,
  p_event_at timestamptz,
  -- everything below may be left out (PostgREST only resolves a call when every omitted argument has a default)
  p_provider_subscription_id text default null,
  p_provider_plan_id text default null,
  p_hint_plan text default null,
  p_hint_interval text default null,
  p_status text default null,
  p_period_start timestamptz default null,
  p_period_end timestamptz default null,
  p_invoice jsonb default null
) returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  c_grace constant interval := interval '7 days';
  v_org public.organizations%rowtype;
  v_sub public.subscriptions%rowtype;
  v_plan text;
  v_interval text;
  v_outcome text := 'applied';
  v_detail text;
  v_credits integer;
  v_old_credits integer;
  v_ref text;
  v_balance integer;
  v_has_previous_period boolean;
  v_grace timestamptz;
begin
  if p_event_id is null or length(p_event_id) = 0 or p_provider is null or p_event_at is null then
    raise exception 'INVALID_EVENT: id, provider and time are required' using errcode = 'P0001';
  end if;
  if p_status is not null and p_status not in ('active', 'past_due', 'halted', 'paused', 'cancelled', 'completed') then
    raise exception 'INVALID_EVENT: unknown status %', p_status using errcode = 'P0001';
  end if;

  select * into v_org from public.organizations where id = p_org for update;
  if v_org.id is null then
    raise exception 'ORG_NOT_FOUND' using errcode = 'P0001';
  end if;

  if exists (select 1 from public.billing_events where provider = p_provider and event_id = p_event_id) then
    return 'duplicate';
  end if;

  select * into v_sub from public.subscriptions where org_id = p_org;

  -- About the plan chosen to start when the present one ends: its approval confirms it, and its end (the customer took
  -- the approval back) forgets it. Neither touches the plan in use.
  if v_sub.next_provider_subscription_id is not null and p_provider_subscription_id = v_sub.next_provider_subscription_id then
    if p_event_type = 'authenticated' then
      update public.subscriptions set next_confirmed = true, updated_at = now() where org_id = p_org;
      v_detail := 'the next plan is approved';
    elsif p_status in ('halted', 'cancelled', 'completed') then
      update public.subscriptions set next_provider_subscription_id = null, next_plan_id = null, next_billing_interval = null,
        next_confirmed = false, updated_at = now() where org_id = p_org;
      v_detail := 'the next plan was withdrawn';
    end if;
    if v_detail is not null then
      insert into public.billing_events (org_id, provider, event_id, event_type, provider_subscription_id, status, event_at, outcome, detail)
      values (p_org, p_provider, p_event_id, p_event_type, p_provider_subscription_id, p_status, p_event_at, 'applied', v_detail);
      return 'applied';
    end if;
  end if;

  -- The present plan has ended and the next one is approved: hand over, keeping access until its first charge
  -- (a week at most, after which the hourly check makes the workspace read-only).
  if p_status in ('cancelled', 'completed') and v_sub.next_confirmed
     and p_provider_subscription_id = v_sub.provider_subscription_id then
    update public.subscriptions set
      provider_subscription_id = next_provider_subscription_id, plan_id = next_plan_id, billing_interval = next_billing_interval,
      status = 'active', cancel_requested = false, grace_ends_at = p_event_at + c_grace, last_event_at = p_event_at,
      next_provider_subscription_id = null, next_plan_id = null, next_billing_interval = null, next_confirmed = false, updated_at = now()
    where org_id = p_org;
    insert into public.billing_events (org_id, provider, event_id, event_type, provider_subscription_id, status, event_at, outcome, detail)
    values (p_org, p_provider, p_event_id, p_event_type, p_provider_subscription_id, p_status, p_event_at, 'applied', 'handed over to the next plan');
    return 'applied';
  end if;

  -- Which of our plans is this? The provider's plan id is the source of truth; our own note is the fallback.
  if p_status in ('active', 'past_due', 'halted', 'paused') then
    select id, case when provider_plan_monthly = p_provider_plan_id then 'monthly' else 'yearly' end
      into v_plan, v_interval
      from public.plans
      where purchasable and p_provider_plan_id is not null
        and p_provider_plan_id in (coalesce(provider_plan_monthly, ''), coalesce(provider_plan_yearly, ''));
    if v_plan is null and p_hint_plan is not null then
      select id into v_plan from public.plans where id = p_hint_plan and purchasable;
      v_interval := coalesce(p_hint_interval, 'monthly');
    end if;
    if v_plan is null then
      -- Money may have moved for something we cannot map: fail loudly so the provider retries and we see it.
      raise exception 'UNKNOWN_PLAN: provider plan % does not match any plan', coalesce(p_provider_plan_id, '(none)') using errcode = 'P0001';
    end if;
    if v_interval not in ('monthly', 'yearly') then v_interval := 'monthly'; end if;
  end if;

  if p_status is null then
    v_detail := case when p_event_type = 'invoice_paid' then 'invoice only' else 'no change of state' end;
  elsif v_sub.id is not null
        and v_sub.provider_subscription_id is not null
        and p_provider_subscription_id is not null
        and v_sub.provider_subscription_id <> p_provider_subscription_id
        and v_sub.status in ('active', 'past_due', 'halted', 'paused')
        and p_status <> 'active' then
    -- A late event about an older subscription must not undo the current one.
    v_outcome := 'ignored';
    v_detail := 'event is about another subscription';
  elsif v_sub.last_event_at is not null and p_event_at < v_sub.last_event_at
        and (v_sub.provider_subscription_id is not distinct from p_provider_subscription_id) then
    v_outcome := 'stale';
    v_detail := 'older than the latest known state';
  end if;

  if p_status is not null and v_outcome = 'applied' then
    if p_status = 'active' then
      select value into v_credits from public.plan_limits where plan_id = v_plan and key = 'credits_month';
      v_credits := coalesce(nullif(v_credits, -1), 0);

      -- credits: once per billing period; a mid-period upgrade adds only the difference
      if p_period_start is not null and v_credits > 0 and p_event_type in ('activated', 'charged') then
        v_ref := 'period:' || coalesce(p_provider_subscription_id, p_org::text) || ':' || extract(epoch from p_period_start)::bigint;
        if not exists (select 1 from public.credit_ledger where org_id = p_org and kind = 'grant' and ref = v_ref) then
          select exists (select 1 from public.credit_ledger where org_id = p_org and kind = 'grant' and ref like 'period:%')
            into v_has_previous_period;
          -- monthly credits do not roll over: what is left from the last period expires at renewal
          if v_has_previous_period then
            select coalesce(sum(amount), 0) into v_balance from public.credit_ledger where org_id = p_org;
            if v_balance > 0 then
              insert into public.credit_ledger (org_id, kind, amount, ref) values (p_org, 'expire', -v_balance, 'expire:' || v_ref);
            end if;
          end if;
          insert into public.credit_ledger (org_id, kind, amount, ref) values (p_org, 'grant', v_credits, v_ref);
        elsif v_sub.id is not null and v_sub.plan_id <> v_plan and v_sub.status = 'active' then
          select coalesce(nullif(value, -1), 0) into v_old_credits from public.plan_limits where plan_id = v_sub.plan_id and key = 'credits_month';
          if v_credits > coalesce(v_old_credits, 0) then
            insert into public.credit_ledger (org_id, kind, amount, ref)
              values (p_org, 'grant', v_credits - coalesce(v_old_credits, 0), v_ref || ':to:' || v_plan)
              on conflict (org_id, ref) where kind = 'grant' and ref is not null do nothing;
          end if;
        end if;
      end if;

      -- resuming pays for nothing by itself: an already ended period stays read-only until the charge arrives
      if not (p_event_type = 'resumed' and coalesce(p_period_end, p_event_at) <= p_event_at) then
        update public.organizations set plan_id = v_plan where id = p_org and plan_id <> v_plan;
      end if;
      v_grace := null;
    elsif p_status = 'paused' then
      -- paused is not unpaid: the period already paid for runs out, then the hourly check makes it read-only
      v_grace := greatest(coalesce(v_sub.current_period_end, p_event_at), p_event_at);
      v_plan := coalesce(v_sub.plan_id, v_plan);
      v_interval := coalesce(v_sub.billing_interval, v_interval);
    elsif p_status in ('past_due', 'halted') then
      -- grace period: AI is paused (billing_hold) but nothing is removed
      v_grace := coalesce(v_sub.grace_ends_at, p_event_at + c_grace);
      v_plan := coalesce(v_plan, v_sub.plan_id);
    else
      -- cancelled or completed: access ran to the end of the paid period; now the workspace is read-only
      v_plan := coalesce(v_sub.plan_id, 'free');
      v_interval := coalesce(v_sub.billing_interval, 'monthly');
      v_grace := null;
      update public.organizations set plan_id = 'free' where id = p_org and plan_id <> 'free';
    end if;

    insert into public.subscriptions (org_id, provider, provider_subscription_id, plan_id, billing_interval, status,
                                      current_period_start, current_period_end, grace_ends_at, last_event_at)
    values (p_org, p_provider, p_provider_subscription_id, v_plan, v_interval, p_status,
            p_period_start, p_period_end, v_grace, p_event_at)
    on conflict (org_id) do update set
      provider = excluded.provider,
      provider_subscription_id = coalesce(excluded.provider_subscription_id, public.subscriptions.provider_subscription_id),
      plan_id = excluded.plan_id,
      billing_interval = excluded.billing_interval,
      status = excluded.status,
      current_period_start = coalesce(excluded.current_period_start, public.subscriptions.current_period_start),
      current_period_end = coalesce(excluded.current_period_end, public.subscriptions.current_period_end),
      grace_ends_at = excluded.grace_ends_at,
      cancel_requested = case
        when excluded.status in ('cancelled', 'completed') then false
        when excluded.provider_subscription_id is distinct from public.subscriptions.provider_subscription_id then false
        else public.subscriptions.cancel_requested end,
      next_provider_subscription_id = case when excluded.provider_subscription_id = public.subscriptions.next_provider_subscription_id then null else public.subscriptions.next_provider_subscription_id end,
      next_plan_id = case when excluded.provider_subscription_id = public.subscriptions.next_provider_subscription_id then null else public.subscriptions.next_plan_id end,
      next_billing_interval = case when excluded.provider_subscription_id = public.subscriptions.next_provider_subscription_id then null else public.subscriptions.next_billing_interval end,
      next_confirmed = case when excluded.provider_subscription_id = public.subscriptions.next_provider_subscription_id then false else public.subscriptions.next_confirmed end,
      last_event_at = greatest(excluded.last_event_at, public.subscriptions.last_event_at),
      updated_at = now();
  end if;

  if p_invoice is not null and v_outcome <> 'ignored' then
    insert into public.invoices (org_id, provider, provider_invoice_id, provider_payment_id, provider_subscription_id,
                                 amount_minor, currency, status, hosted_url, period_start, period_end, paid_at)
    values (p_org, p_provider, p_invoice->>'provider_invoice_id', p_invoice->>'provider_payment_id', p_provider_subscription_id,
            (p_invoice->>'amount_minor')::int, p_invoice->>'currency', coalesce(p_invoice->>'status', 'issued'),
            p_invoice->>'hosted_url', p_period_start, p_period_end,
            case when p_invoice->>'status' = 'paid' then p_event_at end)
    on conflict (provider, provider_invoice_id) do update set
      status = case when public.invoices.status = 'paid' then 'paid' else excluded.status end,
      provider_payment_id = coalesce(excluded.provider_payment_id, public.invoices.provider_payment_id),
      hosted_url = coalesce(excluded.hosted_url, public.invoices.hosted_url),
      paid_at = coalesce(public.invoices.paid_at, excluded.paid_at);
  end if;

  insert into public.billing_events (org_id, provider, event_id, event_type, provider_subscription_id, status, event_at, outcome, detail)
  values (p_org, p_provider, p_event_id, p_event_type, p_provider_subscription_id, p_status, p_event_at, v_outcome, v_detail);

  return v_outcome;
end;
$$;

create or replace function public.billing_start_checkout(
  p_org uuid, p_provider text, p_provider_subscription_id text, p_plan text, p_interval text
) returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_sub public.subscriptions%rowtype;
begin
  perform 1 from public.organizations where id = p_org for update;
  if not found then
    raise exception 'ORG_NOT_FOUND' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.plans where id = p_plan and purchasable) then
    raise exception 'PLAN_NOT_AVAILABLE: % cannot be bought', p_plan using errcode = 'P0001';
  end if;
  if p_interval not in ('monthly', 'yearly') then
    raise exception 'INVALID_INTERVAL' using errcode = 'P0001';
  end if;
  select * into v_sub from public.subscriptions where org_id = p_org;
  if v_sub.id is not null and v_sub.status in ('active', 'past_due', 'halted', 'paused') then
    raise exception 'ALREADY_SUBSCRIBED: change the plan instead of starting a new subscription' using errcode = 'P0001';
  end if;
  insert into public.subscriptions (org_id, provider, provider_subscription_id, plan_id, billing_interval, status)
  values (p_org, p_provider, p_provider_subscription_id, p_plan, p_interval, 'created')
  on conflict (org_id) do update set
    provider = excluded.provider,
    provider_subscription_id = excluded.provider_subscription_id,
    plan_id = excluded.plan_id,
    billing_interval = excluded.billing_interval,
    status = 'created',
    grace_ends_at = null,
    cancel_requested = false,
    next_provider_subscription_id = null,
    next_plan_id = null,
    next_billing_interval = null,
    next_confirmed = false,
    updated_at = now();
end;
$$;

create or replace function public.billing_mark_cancel_requested(p_org uuid, p_requested boolean)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.subscriptions set cancel_requested = p_requested, updated_at = now()
  where org_id = p_org and status in ('active', 'past_due', 'halted', 'paused');
$$;

create or replace function public.billing_enforce_expiry()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer := 0;
  v_n integer;
begin
  update public.organizations o set plan_id = 'free'
  where o.plan_id = 'trial' and o.trial_ends_at is not null and o.trial_ends_at < now()
    and not exists (select 1 from public.subscriptions s where s.org_id = o.id and s.status in ('active', 'past_due', 'halted', 'paused'));
  get diagnostics v_n = row_count;
  v_count := v_count + v_n;

  update public.organizations o set plan_id = 'free'
  from public.subscriptions s
  where s.org_id = o.id and s.status in ('active', 'past_due', 'halted', 'paused') and s.grace_ends_at is not null and s.grace_ends_at < now()
    and o.plan_id <> 'free';
  get diagnostics v_n = row_count;
  v_count := v_count + v_n;

  return v_count;
end;
$$;

-- Server only: remember (or, with a null id, forget) the plan chosen to start when the present one ends.
create function public.billing_schedule_change(
  p_org uuid, p_provider text, p_provider_subscription_id text default null, p_plan text default null, p_interval text default null
) returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform 1 from public.organizations where id = p_org for update;
  if p_provider_subscription_id is not null then
    if not exists (select 1 from public.plans where id = p_plan and purchasable) then
      raise exception 'PLAN_NOT_AVAILABLE: % cannot be bought', p_plan using errcode = 'P0001';
    end if;
    if p_interval is null or p_interval not in ('monthly', 'yearly') then
      raise exception 'INVALID_INTERVAL' using errcode = 'P0001';
    end if;
  end if;
  update public.subscriptions set
    next_provider_subscription_id = p_provider_subscription_id,
    next_plan_id = case when p_provider_subscription_id is null then null else p_plan end,
    next_billing_interval = case when p_provider_subscription_id is null then null else p_interval end,
    next_confirmed = false,
    updated_at = now()
  where org_id = p_org and provider = p_provider;
  if not found then
    raise exception 'NO_SUBSCRIPTION: there is no plan to change' using errcode = 'P0001';
  end if;
end;
$$;

-- Server only: the provider says the chosen plan's payment has been approved.
create function public.billing_confirm_change(p_org uuid, p_provider_subscription_id text) returns void
language sql
security definer
set search_path = ''
as $$
  update public.subscriptions set next_confirmed = true, updated_at = now()
  where org_id = p_org and next_provider_subscription_id = p_provider_subscription_id;
$$;

-- A paused or chosen-next plan can still charge a card, so both block deleting the workspace.
create or replace function private.will_be_charged(p_org uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.subscriptions s
    where s.org_id = p_org and s.provider <> 'manual'
      and ((s.status in ('active', 'past_due', 'halted', 'paused') and not s.cancel_requested) or s.next_provider_subscription_id is not null)
  );
$$;

alter function public.billing_schedule_change(uuid, text, text, text, text) owner to postgres;
alter function public.billing_confirm_change(uuid, text) owner to postgres;
revoke all on function public.billing_schedule_change(uuid, text, text, text, text) from public, anon, authenticated;
revoke all on function public.billing_confirm_change(uuid, text) from public, anon, authenticated;
grant execute on function public.billing_schedule_change(uuid, text, text, text, text) to service_role;
grant execute on function public.billing_confirm_change(uuid, text) to service_role;
