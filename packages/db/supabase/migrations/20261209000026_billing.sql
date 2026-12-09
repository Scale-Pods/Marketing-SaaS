-- ==============================================================================
-- P10 — Billing and entitlements
-- Adds:      plans, subscriptions, billing_events, invoices (mirror), the 'free' (read-only) plan,
--            trial credits, billing_apply_event (the ONLY way plan state changes), checkout bookkeeping,
--            downgrade blockers, expiry enforcement, and an AI hold while payment has failed.
-- Rules:     plan state changes only from verified payment webhooks (the server calls billing_apply_event);
--            amounts are integers in the smallest unit (paise); events are order-tolerant and idempotent;
--            nothing is ever deleted for non-payment.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. Plans (global configuration, read by the billing screen; prices are data, not code)
-- ------------------------------------------------------------------------------
create table public.plans (
  id text primary key,
  name text not null,
  tagline text,
  sort_order int not null default 0,
  currency text not null default 'INR' check (currency ~ '^[A-Z]{3}$'),
  monthly_price_minor int not null default 0 check (monthly_price_minor >= 0),
  yearly_price_minor int not null default 0 check (yearly_price_minor >= 0),
  provider_plan_monthly text,
  provider_plan_yearly text,
  purchasable boolean not null default false,
  features text[] not null default '{}'
);
create unique index uq_plans_provider_monthly on public.plans (provider_plan_monthly) where provider_plan_monthly is not null;
create unique index uq_plans_provider_yearly on public.plans (provider_plan_yearly) where provider_plan_yearly is not null;

-- INR prices are PLACEHOLDERS (input #13 in docs/build-plan/00-decisions-and-inputs.md is not answered yet).
-- Change them in a new migration once confirmed. Yearly is ten months' price.
insert into public.plans (id, name, tagline, sort_order, monthly_price_minor, yearly_price_minor, purchasable, features) values
  ('trial',      'Trial',      '14 days on Pro, no card needed',        0,        0,        0, false, array['14 days of Pro features','200 credits to try everything']),
  ('free',       'Free (read-only)', 'Your data stays safe; AI and new items are paused', 1, 0, 0, false, array['View everything you made','Pick a plan to continue']),
  ('starter',    'Starter',    'For a solo founder or one small brand', 10,   399900,  3999000, true,  array['1 brand · 5 channels · 2 seats','1,000 credits a month','Simple approvals']),
  ('pro',        'Pro',        'For a growing team and its brands',     20,  1199900, 11999000, true,  array['3 brands · 15 channels · 5 seats','4,000 credits a month','Maker-checker reviews']),
  ('agency',     'Agency',     'For agencies running many brands',      30,  3199900, 31999000, true,  array['15 brands · 75 channels · 15 seats','15,000 credits a month','Unlimited comment automations']),
  ('enterprise', 'Enterprise', 'Custom limits, set up with our team',   40,        0,        0, false, array['Unlimited everything','Talk to us']);

-- The read-only plan: every creation limit is zero, so nothing new can be added, but nothing is removed.
insert into public.plan_limits (plan_id, key, value)
  select 'free', key, case when key = 'history_days' then value else 0 end
  from public.plan_limits where plan_id = 'starter';

alter table public.plans enable row level security;
create policy plans_select on public.plans for select to authenticated using (true);
create policy plans_insert on public.plans for insert to authenticated with check (false);
create policy plans_update on public.plans for update to authenticated using (false);
create policy plans_delete on public.plans for delete to authenticated using (false);
revoke all on public.plans from public, anon, authenticated;
grant select on public.plans to authenticated;

-- ------------------------------------------------------------------------------
-- 2. Subscriptions, billing events and invoices (written only by billing functions)
-- ------------------------------------------------------------------------------
create table public.subscriptions (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null unique references public.organizations(id) on delete cascade,
  provider text not null check (provider in ('razorpay', 'stripe', 'manual')),
  provider_subscription_id text,
  plan_id text not null references public.plans(id),
  billing_interval text not null check (billing_interval in ('monthly', 'yearly')),
  status text not null check (status in ('created', 'active', 'past_due', 'halted', 'cancelled', 'completed')),
  current_period_start timestamptz,
  current_period_end timestamptz,
  grace_ends_at timestamptz,
  cancel_requested boolean not null default false,
  last_event_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index uq_subscriptions_provider_id on public.subscriptions (provider, provider_subscription_id) where provider_subscription_id is not null;

create table public.billing_events (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  provider text not null,
  event_id text not null,
  event_type text not null,
  provider_subscription_id text,
  status text,
  event_at timestamptz not null,
  outcome text not null check (outcome in ('applied', 'stale', 'ignored')),
  detail text,
  created_at timestamptz not null default now(),
  unique (provider, event_id)
);
create index idx_billing_events_org_created on public.billing_events (org_id, created_at desc);

create table public.invoices (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  provider text not null,
  provider_invoice_id text not null,
  provider_payment_id text,
  provider_subscription_id text,
  amount_minor int not null check (amount_minor >= 0),
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  status text not null check (status in ('issued', 'paid', 'failed', 'void')),
  hosted_url text,
  period_start timestamptz,
  period_end timestamptz,
  paid_at timestamptz,
  created_at timestamptz not null default now(),
  unique (provider, provider_invoice_id)
);
create index idx_invoices_org_created on public.invoices (org_id, created_at desc);

alter table public.subscriptions enable row level security;
alter table public.billing_events enable row level security;
alter table public.invoices enable row level security;

create policy subscriptions_select on public.subscriptions for select to authenticated using (private.is_member(org_id));
create policy subscriptions_insert on public.subscriptions for insert to authenticated with check (false);
create policy subscriptions_update on public.subscriptions for update to authenticated using (false);
create policy subscriptions_delete on public.subscriptions for delete to authenticated using (false);

create policy billing_events_select on public.billing_events for select to authenticated
  using (private.has_role(org_id, array['owner', 'admin']::public.org_role[]));
create policy billing_events_insert on public.billing_events for insert to authenticated with check (false);
create policy billing_events_update on public.billing_events for update to authenticated using (false);
create policy billing_events_delete on public.billing_events for delete to authenticated using (false);

create policy invoices_select on public.invoices for select to authenticated
  using (private.has_role(org_id, array['owner', 'admin']::public.org_role[]));
create policy invoices_insert on public.invoices for insert to authenticated with check (false);
create policy invoices_update on public.invoices for update to authenticated using (false);
create policy invoices_delete on public.invoices for delete to authenticated using (false);

revoke all on public.subscriptions, public.billing_events, public.invoices from public, anon, authenticated;
grant select on public.subscriptions, public.billing_events, public.invoices to authenticated;

-- ------------------------------------------------------------------------------
-- 3. Trial credits: a new workspace gets the trial allowance once (spec: 200 credits, no card)
-- ------------------------------------------------------------------------------
create or replace function private.grant_trial_credits()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_credits integer;
begin
  select value into v_credits from public.plan_limits where plan_id = new.plan_id and key = 'credits_month';
  if new.plan_id = 'trial' and v_credits is not null and v_credits > 0 then
    insert into public.credit_ledger (org_id, kind, amount, ref)
    values (new.id, 'grant', v_credits, 'trial-grant')
    on conflict (org_id, ref) where kind = 'grant' and ref is not null do nothing;
  end if;
  return new;
end;
$$;
alter function private.grant_trial_credits() owner to postgres;
revoke all on function private.grant_trial_credits() from public, anon, authenticated;

create trigger trg_organizations_trial_credits after insert on public.organizations
  for each row execute function private.grant_trial_credits();

-- Workspaces created before billing existed get the same allowance, once.
insert into public.credit_ledger (org_id, kind, amount, ref)
  select o.id, 'grant', pl.value, 'trial-grant'
  from public.organizations o
  join public.plan_limits pl on pl.plan_id = 'trial' and pl.key = 'credits_month'
  where o.plan_id = 'trial' and pl.value > 0
  on conflict (org_id, ref) where kind = 'grant' and ref is not null do nothing;

-- ------------------------------------------------------------------------------
-- 4. The AI hold: spending credits pauses while payment has failed or the trial/plan has ended.
--    Publishing, analytics, review and reading keep working; no data is touched.
-- ------------------------------------------------------------------------------
create or replace function private.billing_hold(p_org uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when o.plan_id = 'trial' and o.trial_ends_at is not null and o.trial_ends_at < now() then 'TRIAL_ENDED'
    when o.plan_id = 'free' then 'NO_PLAN'
    when s.status in ('past_due', 'halted') then 'PAYMENT_FAILED'
    else null
  end
  from public.organizations o
  left join public.subscriptions s on s.org_id = o.id
  where o.id = p_org;
$$;
alter function private.billing_hold(uuid) owner to postgres;
revoke all on function private.billing_hold(uuid) from public, anon, authenticated;

-- Same function as P04, with the hold added after the workspace-status check.
create or replace function public.credits_reserve(
  p_org uuid, p_user uuid, p_job uuid, p_amount int, p_ref text default 'reserve'
) returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_status text;
  v_balance int;
  v_existing uuid;
  v_cap int;
  v_spent int;
  v_id uuid;
  v_hold text;
begin
  if p_amount is null or p_amount <= 0 then
    raise exception 'INVALID_AMOUNT: reservation must be positive' using errcode = 'P0001';
  end if;
  if p_job is null then
    raise exception 'INVALID_JOB: a reservation needs a job id' using errcode = 'P0001';
  end if;

  -- serialize all credit movements of this org
  select status into v_status from public.organizations where id = p_org for update;
  if v_status is null then
    raise exception 'ORG_NOT_FOUND' using errcode = 'P0001';
  end if;
  if v_status <> 'active' then
    raise exception 'ORG_NOT_ACTIVE: this workspace cannot spend credits' using errcode = 'P0001';
  end if;

  -- idempotent: the same job is reserved once
  select id into v_existing from public.credit_ledger
    where org_id = p_org and job_id = p_job and kind = 'reserve';
  if v_existing is not null then
    return v_existing;
  end if;

  v_hold := private.billing_hold(p_org);
  if v_hold is not null then
    raise exception 'BILLING_HOLD: %', v_hold using errcode = 'P0001';
  end if;

  select coalesce(sum(amount), 0) into v_balance from public.credit_ledger where org_id = p_org;
  if v_balance < p_amount then
    raise exception 'INSUFFICIENT_CREDITS: balance % is below the % needed', v_balance, p_amount using errcode = 'P0001';
  end if;

  -- per-member monthly cap
  if p_user is not null then
    select monthly_credit_cap into v_cap from public.memberships
      where org_id = p_org and user_id = p_user and status = 'active';
    if v_cap is not null then
      select coalesce(-sum(amount), 0) into v_spent from public.credit_ledger
        where org_id = p_org and user_id = p_user
          and kind in ('reserve', 'adjust', 'release')
          and created_at >= date_trunc('month', now());
      if v_spent + p_amount > v_cap then
        raise exception 'MEMBER_CAP_REACHED: monthly cap of % credits', v_cap using errcode = 'P0001';
      end if;
    end if;
  end if;

  insert into public.credit_ledger (org_id, user_id, job_id, kind, amount, ref)
  values (p_org, p_user, p_job, 'reserve', -p_amount, p_ref)
  returning id into v_id;
  return v_id;
end;
$$;
alter function public.credits_reserve(uuid, uuid, uuid, int, text) owner to postgres;
revoke all on function public.credits_reserve(uuid, uuid, uuid, int, text) from public, anon, authenticated;
grant execute on function public.credits_reserve(uuid, uuid, uuid, int, text) to service_role;

-- ------------------------------------------------------------------------------
-- 5. billing_apply_event: the one place where a verified provider event changes plan state
--    Idempotent by (provider, event_id); order-tolerant by event time; credits granted once per billing period.
--    Returns 'applied', 'stale' (older than what we already know), 'ignored' (another subscription) or 'duplicate'.
-- ------------------------------------------------------------------------------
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
  if p_status is not null and p_status not in ('active', 'past_due', 'halted', 'cancelled', 'completed') then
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

  -- Which of our plans is this? The provider's plan id is the source of truth; our own note is the fallback.
  if p_status in ('active', 'past_due', 'halted') then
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
    v_detail := 'invoice only';
  elsif v_sub.id is not null
        and v_sub.provider_subscription_id is not null
        and p_provider_subscription_id is not null
        and v_sub.provider_subscription_id <> p_provider_subscription_id
        and v_sub.status in ('active', 'past_due', 'halted')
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

      update public.organizations set plan_id = v_plan where id = p_org and plan_id <> v_plan;
      v_grace := null;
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
      cancel_requested = case when excluded.status in ('cancelled', 'completed') then false else public.subscriptions.cancel_requested end,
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

-- ------------------------------------------------------------------------------
-- 6. Checkout bookkeeping (server only): remember the subscription we asked the provider to create.
--    This does NOT change the plan; only a verified payment event does.
-- ------------------------------------------------------------------------------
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
  if v_sub.id is not null and v_sub.status in ('active', 'past_due', 'halted') then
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
    updated_at = now();
end;
$$;

-- Note that the owner asked to cancel at the end of the period (display only; the provider's event ends access).
create or replace function public.billing_mark_cancel_requested(p_org uuid, p_requested boolean)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.subscriptions set cancel_requested = p_requested, updated_at = now()
  where org_id = p_org and status in ('active', 'past_due');
$$;

-- ------------------------------------------------------------------------------
-- 7. Downgrade blockers: exactly what must be removed before a lower plan can be chosen
--    Owners and admins only; anyone else gets an empty list.
-- ------------------------------------------------------------------------------
create or replace function public.billing_downgrade_blockers(p_org uuid, p_plan text)
returns table (limit_key text, plan_limit int, used_count int, over_by int)
language sql
stable
security definer
set search_path = ''
as $$
  with used as (
    select 'brands'::text as k, (select count(*)::int from public.brands where org_id = p_org and status = 'active') as u
    union all select 'channels', (select count(*)::int from public.social_accounts where org_id = p_org and status <> 'disconnected')
    union all select 'seats', (select count(*)::int from public.memberships where org_id = p_org and status in ('active', 'invited'))
    union all select 'automations', (select count(*)::int from public.comment_automations where org_id = p_org and enabled)
    union all select 'watches', (select count(*)::int from public.trend_watches where org_id = p_org)
  )
  select used.k, pl.value, used.u, used.u - pl.value
  from used
  join public.plan_limits pl on pl.plan_id = p_plan and pl.key = used.k
  where private.has_role(p_org, array['owner', 'admin']::public.org_role[])
    and pl.value <> -1 and used.u > pl.value
  order by used.k;
$$;

-- ------------------------------------------------------------------------------
-- 8. Expiry: a trial that ended without a plan, and a grace period that ran out, become read-only.
--    Run by the worker every hour; nothing is deleted. Returns how many workspaces moved.
-- ------------------------------------------------------------------------------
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
    and not exists (select 1 from public.subscriptions s where s.org_id = o.id and s.status in ('active', 'past_due', 'halted'));
  get diagnostics v_n = row_count;
  v_count := v_count + v_n;

  update public.organizations o set plan_id = 'free'
  from public.subscriptions s
  where s.org_id = o.id and s.status in ('past_due', 'halted') and s.grace_ends_at is not null and s.grace_ends_at < now()
    and o.plan_id <> 'free';
  get diagnostics v_n = row_count;
  v_count := v_count + v_n;

  return v_count;
end;
$$;

-- ------------------------------------------------------------------------------
-- 9. Privileges: billing functions are for the server only (service_role); the blocker list is for members
-- ------------------------------------------------------------------------------
alter function public.billing_apply_event(uuid, text, text, text, timestamptz, text, text, text, text, text, timestamptz, timestamptz, jsonb) owner to postgres;
alter function public.billing_start_checkout(uuid, text, text, text, text) owner to postgres;
alter function public.billing_mark_cancel_requested(uuid, boolean) owner to postgres;
alter function public.billing_downgrade_blockers(uuid, text) owner to postgres;
alter function public.billing_enforce_expiry() owner to postgres;

revoke all on function public.billing_apply_event(uuid, text, text, text, timestamptz, text, text, text, text, text, timestamptz, timestamptz, jsonb) from public, anon, authenticated;
revoke all on function public.billing_start_checkout(uuid, text, text, text, text) from public, anon, authenticated;
revoke all on function public.billing_mark_cancel_requested(uuid, boolean) from public, anon, authenticated;
revoke all on function public.billing_downgrade_blockers(uuid, text) from public, anon;
revoke all on function public.billing_enforce_expiry() from public, anon, authenticated;

grant execute on function public.billing_apply_event(uuid, text, text, text, timestamptz, text, text, text, text, text, timestamptz, timestamptz, jsonb) to service_role;
grant execute on function public.billing_start_checkout(uuid, text, text, text, text) to service_role;
grant execute on function public.billing_mark_cancel_requested(uuid, boolean) to service_role;
grant execute on function public.billing_downgrade_blockers(uuid, text) to authenticated, service_role;
grant execute on function public.billing_enforce_expiry() to service_role;
