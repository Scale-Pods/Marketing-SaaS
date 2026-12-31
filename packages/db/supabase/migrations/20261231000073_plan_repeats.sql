-- ==============================================================================
-- Migration: 20261231000073_plan_repeats.sql
-- Adds: the next plan made by itself, every week or month.
--
--   * plan_repeats: one row per brand. What to make, when the next plan starts, and the monthly credit limit. Only an owner
--     or admin turns it on, because it spends credits while nobody is looking.
--   * plan_repeat_runs: one row each time. A plan was made, is being made, was skipped (and why) or failed (and why).
--   * plan_repeat_next(): decides what happens next, like plan_run_next. Three days before a plan starts: a trend scan if
--     wanted, then the plan, through the same jobs as the buttons. Then the person is told. Nobody's approval is replaced:
--     the plan waits, and no post is made from it before someone approves it.
--   * It never passes its limit: what this month's plans really cost, plus the most the next one may take, has to fit. It
--     turns itself off when the last plan was never approved, or when the person it works for is no longer an owner or admin.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. Tables
-- ------------------------------------------------------------------------------
create table public.plan_repeats (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  brand_id uuid not null unique references public.brands(id) on delete cascade,
  status text not null default 'on' check (status in ('on', 'off')),
  -- why it turned itself off; null when a person did
  stop_reason text check (stop_reason is null or length(stop_reason) <= 300),
  scope text not null check (scope in ('week', 'month')),
  next_start date not null,
  -- the day of the month it was set to: a plan of the 31st starts on the 28th in February and on the 31st again in March
  start_day int not null check (start_day between 1 and 31),
  goal text not null default '' check (goal in ('', 'awareness', 'engagement', 'leads', 'sales')),
  goal_target int check (goal_target is null or goal_target > 0),
  ai text not null default 'fast' check (ai in ('fast', 'claude', 'gemini', 'openai')),
  -- a trend scan first, in these sources
  fresh_trends boolean not null default false,
  trend_sources text[] not null default '{}' check (cardinality(trend_sources) <= 12),
  -- the most a plan may take, and the price of its scan, as shown when it was set
  plan_credits int not null check (plan_credits between 1 and 10000),
  trend_credits int not null default 0 check (trend_credits between 0 and 10000),
  monthly_limit int not null check (monthly_limit between 1 and 100000),
  -- someone pressed Make it now
  make_now boolean not null default false,
  -- turned on, or changed, at
  on_since timestamptz not null default now(),
  -- the owner or admin it works for: they are told, and it stops when they no longer are one
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index idx_plan_repeats_org on public.plan_repeats (org_id, brand_id);
create index idx_plan_repeats_due on public.plan_repeats (next_start) where status = 'on';

create table public.plan_repeat_runs (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  repeat_id uuid not null references public.plan_repeats(id) on delete cascade,
  -- the first day of the plan
  starts_on date not null,
  state text not null check (state in ('trends', 'writing', 'done', 'failed', 'skipped')),
  message text check (message is null or length(message) <= 1000),
  trend_job_id uuid references public.jobs(id) on delete set null,
  plan_job_id uuid references public.jobs(id) on delete set null,
  strategy_id uuid references public.strategies(id) on delete set null,
  -- when the step under way was last handed to the queue
  sent_at timestamptz,
  tries int not null default 0 check (tries between 0 and 9),
  created_at timestamptz not null default now(),
  finished_at timestamptz
);
create index idx_plan_repeat_runs_org on public.plan_repeat_runs (org_id, repeat_id, created_at desc);
create index idx_plan_repeat_runs_repeat on public.plan_repeat_runs (repeat_id, created_at desc);
create index idx_plan_repeat_runs_trend_job on public.plan_repeat_runs (trend_job_id) where trend_job_id is not null;
create index idx_plan_repeat_runs_plan_job on public.plan_repeat_runs (plan_job_id) where plan_job_id is not null;
create index idx_plan_repeat_runs_strategy on public.plan_repeat_runs (strategy_id) where strategy_id is not null;
-- One at a time, whatever happens.
create unique index uq_plan_repeat_runs_open on public.plan_repeat_runs (repeat_id) where state in ('trends', 'writing');

create trigger trg_plan_repeats_updated_at before update on public.plan_repeats
  for each row execute function private.set_updated_at();
create trigger trg_plan_repeats_immutable_org before update on public.plan_repeats
  for each row execute function private.prevent_org_id_change();
create trigger trg_plan_repeats_immutable_brand before update on public.plan_repeats
  for each row execute function private.prevent_brand_id_change();
create trigger trg_plan_repeat_runs_immutable_org before update on public.plan_repeat_runs
  for each row execute function private.prevent_org_id_change();

-- Members read; only the server writes.
alter table public.plan_repeats enable row level security;
create policy plan_repeats_select on public.plan_repeats for select to authenticated using (private.is_member(org_id));
create policy plan_repeats_insert on public.plan_repeats for insert to authenticated with check (false);
create policy plan_repeats_update on public.plan_repeats for update to authenticated using (false);
create policy plan_repeats_delete on public.plan_repeats for delete to authenticated using (false);
revoke all on public.plan_repeats from public, anon, authenticated;
grant select on public.plan_repeats to authenticated;

alter table public.plan_repeat_runs enable row level security;
create policy plan_repeat_runs_select on public.plan_repeat_runs for select to authenticated using (private.is_member(org_id));
create policy plan_repeat_runs_insert on public.plan_repeat_runs for insert to authenticated with check (false);
create policy plan_repeat_runs_update on public.plan_repeat_runs for update to authenticated using (false);
create policy plan_repeat_runs_delete on public.plan_repeat_runs for delete to authenticated using (false);
revoke all on public.plan_repeat_runs from public, anon, authenticated;
grant select on public.plan_repeat_runs to authenticated;

-- ------------------------------------------------------------------------------
-- 2. Small rules
-- ------------------------------------------------------------------------------

-- The start after this one. The same as nextPlanStart in packages/shared/src/plan-repeat.ts.
create function private.next_plan_start(p_scope text, p_start date, p_day int)
returns date
language sql
immutable
set search_path = ''
as $$
  select case when p_scope = 'week' then p_start + 7
    else (date_trunc('month', p_start)::date + interval '1 month')::date
      + least(p_day, extract(day from date_trunc('month', p_start)::date + interval '2 months' - interval '1 day')::int) - 1 end;
$$;

-- Owners and admins are the ones who may let it spend by itself.
create function private.may_repeat_plans(p_org uuid, p_user uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.memberships m where m.org_id = p_org and m.user_id = p_user and m.status = 'active' and m.role in ('owner', 'admin'));
$$;

-- What the plans it made this month really cost.
create function private.plan_repeat_spent(p_repeat uuid)
returns int
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(sum(j.cost_credits), 0)::int
  from public.plan_repeat_runs c join public.jobs j on j.id in (c.trend_job_id, c.plan_job_id)
  where c.repeat_id = p_repeat and c.created_at >= date_trunc('month', now() at time zone 'utc') at time zone 'utc';
$$;

-- For the screen: the same number the limit is checked against.
create function public.plan_repeat_spent(p_repeat uuid)
returns int
language sql
stable
security definer
set search_path = ''
as $$
  select private.plan_repeat_spent(r.id) from public.plan_repeats r where r.id = p_repeat and private.is_member(r.org_id);
$$;

-- ------------------------------------------------------------------------------
-- 3. Turn it on, change it, turn it off, make one now (server only)
--    p_settings: {"scope", "first_start", "goal", "goal_target", "ai", "fresh_trends", "trend_sources", "plan_credits",
--                 "trend_credits", "monthly_limit"}
-- ------------------------------------------------------------------------------
create function public.set_plan_repeat(p_org uuid, p_brand uuid, p_user uuid, p_settings jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_start date;
begin
  if not private.may_repeat_plans(p_org, p_user) then
    raise exception 'Only an owner or admin can change this.' using errcode = '42501';
  end if;
  if not exists (select 1 from public.brands b where b.id = p_brand and b.org_id = p_org) then
    raise exception 'That brand does not belong to this workspace.' using errcode = 'P0001';
  end if;
  -- No settings: turn it off. A plan that is being written is finished; a scan that is running is not turned into a plan.
  if p_settings is null then
    update public.plan_repeats set status = 'off', stop_reason = null, make_now = false where org_id = p_org and brand_id = p_brand returning id into v_id;
    return v_id;
  end if;

  v_start := (p_settings->>'first_start')::date;
  if v_start is null or v_start <= current_date or v_start > current_date + 61 then
    raise exception 'The first plan has to start tomorrow or later, within the next 60 days.' using errcode = 'P0001';
  end if;
  if (p_settings->>'monthly_limit')::int < (p_settings->>'plan_credits')::int + (p_settings->>'trend_credits')::int then
    raise exception 'One plan can take up to % credits, so the monthly limit has to be at least that.', (p_settings->>'plan_credits')::int + (p_settings->>'trend_credits')::int using errcode = 'P0001';
  end if;
  insert into public.plan_repeats as r (org_id, brand_id, scope, next_start, start_day, goal, goal_target, ai, fresh_trends, trend_sources, plan_credits, trend_credits, monthly_limit, created_by)
  values (p_org, p_brand, p_settings->>'scope', v_start, extract(day from v_start)::int, coalesce(p_settings->>'goal', ''), (p_settings->>'goal_target')::int, p_settings->>'ai',
    coalesce((p_settings->>'fresh_trends')::boolean, false), coalesce((select array_agg(x) from jsonb_array_elements_text(p_settings->'trend_sources') x), '{}'),
    (p_settings->>'plan_credits')::int, (p_settings->>'trend_credits')::int, (p_settings->>'monthly_limit')::int, p_user)
  on conflict (brand_id) do update
    set status = 'on', stop_reason = null, make_now = false, on_since = now(), scope = excluded.scope, next_start = excluded.next_start, start_day = excluded.start_day, goal = excluded.goal,
      goal_target = excluded.goal_target, ai = excluded.ai, fresh_trends = excluded.fresh_trends, trend_sources = excluded.trend_sources, plan_credits = excluded.plan_credits,
      trend_credits = excluded.trend_credits, monthly_limit = excluded.monthly_limit, created_by = excluded.created_by
  returning r.id into v_id;
  return v_id;
end;
$$;

-- Null when it is off, or one is being made already. When the last one since it was set failed or was skipped and its first day is still ahead,
-- that is the one made; the rhythm goes on after it as before.
create function public.make_next_plan_now(p_org uuid, p_brand uuid, p_user uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if not private.may_repeat_plans(p_org, p_user) then
    raise exception 'Only an owner or admin can change this.' using errcode = '42501';
  end if;
  update public.plan_repeats r set make_now = true,
      next_start = coalesce((select y.starts_on from (select c.* from public.plan_repeat_runs c where c.repeat_id = r.id order by c.created_at desc limit 1) y
        where y.created_at >= r.on_since and y.state in ('failed', 'skipped') and y.starts_on > current_date and y.starts_on < r.next_start), r.next_start)
    where r.org_id = p_org and r.brand_id = p_brand and r.status = 'on'
      and not exists (select 1 from public.plan_repeat_runs c where c.repeat_id = r.id and c.state in ('trends', 'writing'))
    returning r.id into v_id;
  return v_id;
end;
$$;

-- ------------------------------------------------------------------------------
-- 4. What happens next
-- ------------------------------------------------------------------------------

-- Starts writing the plan of this run. Returns the job. The trends are the strongest new ones, this scan's first.
create function private.plan_repeat_write(c public.plan_repeat_runs, r public.plan_repeats)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_run uuid;
  v_signals jsonb;
  v_job uuid;
  v_row uuid;
begin
  select t.id into v_run from public.trend_runs t where t.job_id = c.trend_job_id and t.org_id = r.org_id;
  select coalesce(jsonb_agg(x.id), '[]'::jsonb) into v_signals from (
    select s.id from public.trend_signals s
    where s.org_id = r.org_id and s.brand_id = r.brand_id and s.created_at > now() - interval '14 days'
      -- one that a plan was already built on is not news
      and not exists (select 1 from public.strategy_signals u where u.signal_id = s.id)
    order by (s.run_id = v_run) desc nulls last, s.relevance_score desc, s.created_at desc, s.id
    limit 5) x;
  select x.job_id, x.row_id into v_job, v_row from public.start_content_job('strategy.generate', r.org_id, r.brand_id, r.created_by, jsonb_build_object(
    'ai', r.ai, 'scope', r.scope, 'platform', '', 'content_type', '', 'goal', r.goal, 'signal_ids', v_signals, 'today', c.starts_on::text)
    || case when r.goal <> '' and r.goal_target is not null then jsonb_build_object('goal_target', r.goal_target) else '{}'::jsonb end) x;
  update public.plan_repeat_runs set state = 'writing', plan_job_id = v_job, strategy_id = v_row, sent_at = now() where id = c.id;
  return v_job;
end;
$$;

create function private.tell_plan_repeat(r public.plan_repeats, p_title text, p_body text, p_link text)
returns void
language sql
security definer
set search_path = ''
as $$
  select private.notify_user(r.org_id, m.user_id, 'plan_ready', p_title, p_body, p_link)
  from public.memberships m
  where m.org_id = r.org_id and m.status = 'active'
    -- the one it works for; when they are gone, the owners
    and (m.user_id = r.created_by or (m.role = 'owner' and not private.may_repeat_plans(r.org_id, r.created_by)));
$$;

-- Moves every repeat (or one, or the one a finished job belongs to) as far as it can go, and returns the jobs to queue.
create function public.plan_repeat_next(p_job uuid default null, p_repeat uuid default null)
returns table (kind text, job_id uuid)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  c public.plan_repeat_runs%rowtype;
  r public.plan_repeats%rowtype;
  v_org record;
  v_status text;
  v_code text;
  v_error text;
  v_current uuid;
  v_job uuid;
  v_topics text[];
  v_need int;
  v_spent int;
  v_balance int;
  v_why text;
  v_start date;
  v_when text;
begin
  -- ---- under way: the scan is followed by the plan, the plan by a message ----
  for c in
    select x.* from public.plan_repeat_runs x
    where x.state in ('trends', 'writing') and (p_repeat is null or x.repeat_id = p_repeat) and (p_job is null or p_job in (x.trend_job_id, x.plan_job_id))
    order by x.created_at, x.id
    for update skip locked
  loop
    select * into r from public.plan_repeats x where x.id = c.repeat_id;
    v_current := case when c.state = 'trends' then c.trend_job_id else c.plan_job_id end;
    v_status := null; v_code := null; v_error := null;
    select j.status, j.error_code, j.error_message into v_status, v_code, v_error from public.jobs j where j.id = v_current;
    if v_status in ('queued', 'running') then
      -- Handed over long ago and never picked up: the queue lost it. A job is claimed once, so a second copy does no harm.
      if v_status = 'queued' and c.sent_at < now() - interval '10 minutes' then
        update public.plan_repeat_runs set sent_at = now() where id = c.id;
        return query select j.kind, j.id from public.jobs j where j.id = v_current;
      end if;
      continue;
    end if;
    v_when := to_char(c.starts_on, 'FMDD FMMonth');

    if c.state = 'writing' and v_status = 'done' then
      update public.plan_repeat_runs set state = 'done', message = null, finished_at = now() where id = c.id;
      perform private.tell_plan_repeat(r, 'Your next plan is ready to check', 'It starts on ' || v_when || '. No post is made from it before someone approves it.', '/strategy/' || c.strategy_id);
      continue;
    end if;
    -- Nothing new is paid for after it was turned off.
    if r.status = 'off' and c.state = 'trends' then
      update public.plan_repeat_runs set state = 'skipped', message = 'It was turned off before the plan was written.', finished_at = now() where id = c.id;
      continue;
    end if;
    select o.status, o.ai_paused into v_org from public.organizations o where o.id = r.org_id;
    if v_org.status <> 'active' or v_org.ai_paused then continue; end if;

    begin
      -- A scan that failed does not cost the plan: it is written with the trends that are there.
      if c.state = 'trends' then
        v_job := private.plan_repeat_write(c, r);
      elsif c.tries = 0 and r.status = 'on' and coalesce(v_code, 'WORKER_LOST') in ('INTERNAL_ERROR', 'PROVIDER_ERROR', 'WORKER_LOST') then
        -- Nobody's doing, and nothing was charged: once more. The attempt that failed leaves the list.
        update public.plan_repeat_runs set tries = 1 where id = c.id;
        delete from public.strategies s where s.id = c.strategy_id and s.status = 'failed';
        v_job := private.plan_repeat_write(c, r);
      else
        raise exception '%', coalesce(v_error, 'The plan could not be written. Nothing was charged.') using errcode = 'P0001';
      end if;
      return query select j.kind, j.id from public.jobs j where j.id = v_job;
    exception when sqlstate 'P0001' then
      update public.plan_repeat_runs set state = 'failed', message = left(sqlerrm, 1000), finished_at = now() where id = c.id;
      -- Asked for ahead of its day: it gets its turn on that day.
      update public.plan_repeats x set next_start = c.starts_on where x.id = c.repeat_id and c.starts_on - 3 > current_date and c.starts_on < x.next_start;
      perform private.tell_plan_repeat(r, 'Your next plan could not be made', 'The plan for ' || v_when || ': ' || sqlerrm || ' You can press “Make it now” to try again, or make one yourself.', '/strategy');
    end;
  end loop;
  if p_job is not null then return; end if;

  -- ---- due: three days before the start, or when someone asked for it now ----
  for r in
    select x.* from public.plan_repeats x
    where x.status = 'on' and (p_repeat is null or x.id = p_repeat) and (x.make_now or x.next_start - 3 <= current_date)
      and not exists (select 1 from public.plan_repeat_runs y where y.repeat_id = x.id and y.state in ('trends', 'writing'))
    order by x.next_start, x.id
    for update skip locked
  loop
    select o.status, o.ai_paused into v_org from public.organizations o where o.id = r.org_id;
    if v_org.status <> 'active' or v_org.ai_paused then continue; end if;

    -- Its start went by while everything was paused: on to the next one that can still be used.
    v_start := r.next_start;
    while v_start < current_date loop v_start := private.next_plan_start(r.scope, v_start, r.start_day); end loop;
    if v_start <> r.next_start then
      update public.plan_repeats set next_start = v_start where id = r.id;
      if not r.make_now and v_start - 3 > current_date then continue; end if;
    end if;
    v_when := to_char(v_start, 'FMDD FMMonth');

    v_why := null;
    if not private.may_repeat_plans(r.org_id, r.created_by) then
      v_why := 'The person who turned this on is no longer an owner or admin. Turn it on again to carry on.';
    elsif not r.make_now and exists (
      select 1 from public.strategies s
      where s.id = (select y.strategy_id from public.plan_repeat_runs y where y.repeat_id = r.id and y.state = 'done' and y.created_at >= r.on_since order by y.created_at desc limit 1)
        and s.status = 'completed'
        -- a plan someone chose since then counts as an answer too
        and not exists (select 1 from public.strategies a where a.brand_id = r.brand_id and a.status = 'approved' and a.approved_at >= s.created_at)) then
      v_why := 'Nobody approved the last plan it made, so it stopped instead of making another. Turn it on again when you want more.';
    end if;
    if v_why is not null then
      update public.plan_repeats set status = 'off', stop_reason = v_why, make_now = false where id = r.id;
      perform private.tell_plan_repeat(r, 'Plans no longer make themselves', v_why, '/strategy');
      continue;
    end if;

    v_need := r.plan_credits + case when r.fresh_trends then r.trend_credits else 0 end;
    v_spent := private.plan_repeat_spent(r.id);
    select coalesce(sum(l.amount), 0) into v_balance from public.credit_ledger l where l.org_id = r.org_id;
    if v_spent + v_need > r.monthly_limit then
      v_why := format('It would pass your limit of %s credits a month: %s used, and a plan can take up to %s.', r.monthly_limit, v_spent, v_need);
    elsif v_balance < v_need then
      v_why := format('A plan can take up to %s credits and you have %s.', v_need, v_balance);
    end if;
    -- Refused ahead of its day: it gets its turn on that day.
    update public.plan_repeats set make_now = false,
      next_start = case when v_why is not null and v_start - 3 > current_date then v_start else private.next_plan_start(r.scope, v_start, r.start_day) end where id = r.id;
    if v_why is not null then
      insert into public.plan_repeat_runs (org_id, repeat_id, starts_on, state, message, finished_at) values (r.org_id, r.id, v_start, 'skipped', v_why, now());
      perform private.tell_plan_repeat(r, 'Your next plan was not made', 'The plan for ' || v_when || ' was skipped. ' || v_why, '/strategy');
      continue;
    end if;

    insert into public.plan_repeat_runs (org_id, repeat_id, starts_on, state) values (r.org_id, r.id, v_start, 'writing') returning * into c;
    begin
      v_topics := null;
      if r.fresh_trends then
        select i.search_topics into v_topics from public.intelligence_reports i
          where i.org_id = r.org_id and i.brand_id = r.brand_id and i.status = 'completed' and i.search_topics <> '{}' order by i.created_at desc limit 1;
      end if;
      if v_topics is null then
        v_job := private.plan_repeat_write(c, r);
      else
        select x.job_id into v_job from public.start_content_job('trends.scan', r.org_id, r.brand_id, r.created_by, jsonb_build_object('sources', r.trend_sources, 'counts', '{}'::jsonb, 'topics', v_topics)) x;
        update public.plan_repeat_runs set state = 'trends', trend_job_id = v_job, sent_at = now() where id = c.id;
      end if;
      return query select j.kind, j.id from public.jobs j where j.id = v_job;
    exception when sqlstate 'P0001' then
      update public.plan_repeat_runs set state = 'failed', message = left(sqlerrm, 1000), finished_at = now() where id = c.id;
      -- Asked for ahead of its day: it gets its turn on that day.
      update public.plan_repeats x set next_start = c.starts_on where x.id = c.repeat_id and c.starts_on - 3 > current_date and c.starts_on < x.next_start;
      perform private.tell_plan_repeat(r, 'Your next plan could not be made', 'The plan for ' || v_when || ': ' || sqlerrm, '/strategy');
    end;
  end loop;
end;
$$;

do $$
declare f text;
begin
  foreach f in array array['private.next_plan_start(text, date, int)', 'private.may_repeat_plans(uuid, uuid)', 'private.plan_repeat_spent(uuid)', 'private.plan_repeat_write(public.plan_repeat_runs, public.plan_repeats)',
    'private.tell_plan_repeat(public.plan_repeats, text, text, text)', 'public.plan_repeat_spent(uuid)', 'public.set_plan_repeat(uuid, uuid, uuid, jsonb)', 'public.make_next_plan_now(uuid, uuid, uuid)', 'public.plan_repeat_next(uuid, uuid)'] loop
    execute format('alter function %s owner to postgres', f);
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
end;
$$;
grant execute on function public.plan_repeat_spent(uuid) to authenticated;
grant execute on function public.set_plan_repeat(uuid, uuid, uuid, jsonb), public.make_next_plan_now(uuid, uuid, uuid), public.plan_repeat_next(uuid, uuid) to service_role;
