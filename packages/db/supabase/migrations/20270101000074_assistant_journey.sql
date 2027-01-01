-- ==============================================================================
-- Migration: 20270101000074_assistant_journey.sql
-- Adds: Ask AI can offer every step of the journey, and one press makes a plan from nothing.
--
--   * Five more kinds of card: the business details, a plan (report, trends and strategy in one go), a plan's posts, putting
--     approved posts on the schedule, and plans that make themselves. As before a card does nothing until its person presses it.
--   * The board's cards are carried out by the database. These are carried out by the server, through the same actions as the
--     buttons on the screens, so rights, prices and limits are the same ones. claim and settle around it make a card work once.
--   * plan_builds: one row for each plan made in one go. plan_build_next() decides what comes next, like plan_repeat_next.
--     Nobody's approval is replaced: the finished plan waits for a person.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. Cards
-- ------------------------------------------------------------------------------
alter table public.ai_chat_actions drop constraint ai_chat_actions_kind_check;
alter table public.ai_chat_actions add constraint ai_chat_actions_kind_check
  check (kind in ('create_task', 'change_task', 'send_for_check', 'save_business', 'build_plan', 'make_posts', 'schedule_posts', 'repeat_plans'));
alter table public.ai_chat_actions drop constraint ai_chat_actions_status_check;
alter table public.ai_chat_actions add constraint ai_chat_actions_status_check check (status in ('pending', 'running', 'done', 'dismissed'));
-- what came of it: {"text", "href", "say", "build"}
alter table public.ai_chat_actions add column result jsonb check (result is null or (jsonb_typeof(result) = 'object' and pg_column_size(result) <= 4000));
alter table public.ai_chat_actions add column claimed_at timestamptz;

-- The press. Holds the card for whoever carries it out, so that two presses do it once.
create function public.ai_chat_action_claim(p_action uuid, p_user uuid)
returns table (kind text, params jsonb)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  a public.ai_chat_actions%rowtype;
begin
  select * into a from public.ai_chat_actions x where x.id = p_action and x.user_id = p_user for update;
  if a.id is null or a.kind in ('create_task', 'change_task', 'send_for_check')
     or not exists (select 1 from public.memberships m where m.org_id = a.org_id and m.user_id = p_user and m.status = 'active')
     or not exists (select 1 from public.ai_chat_messages m where m.id = a.message_id and m.status in ('done', 'stopped')) then
    raise exception 'NOT_FOUND' using errcode = 'P0002';
  end if;
  if a.status = 'done' then
    raise exception 'That was done already.' using errcode = '22023';
  elsif a.status = 'dismissed' then
    raise exception 'That card was dismissed. Ask again if you still want it.' using errcode = '22023';
  elsif a.status = 'running' and a.claimed_at > now() - interval '10 minutes' then
    raise exception 'It is being done already.' using errcode = '22023';
  end if;
  update public.ai_chat_actions x set status = 'running', claimed_at = now() where x.id = a.id;
  return query select a.kind, a.params;
end;
$$;

-- Done, with what came of it; or not done, and the card can be pressed again.
create function public.ai_chat_action_settle(p_action uuid, p_user uuid, p_result jsonb)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.ai_chat_actions x
    set status = case when p_result is null then 'pending' else 'done' end, result = p_result, decided_at = case when p_result is null then null else now() end, claimed_at = null
    where x.id = p_action and x.user_id = p_user and x.status = 'running';
  return found;
end;
$$;

-- ------------------------------------------------------------------------------
-- 2. A plan in one go
-- ------------------------------------------------------------------------------
create table public.plan_builds (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  brand_id uuid not null references public.brands(id) on delete cascade,
  -- the parts that are made, in this order
  want_report boolean not null,
  want_trends boolean not null,
  want_plan boolean not null,
  scope text not null default 'week' check (scope in ('day', 'week', 'month')),
  starts_on date not null,
  goal text not null default '' check (goal in ('', 'awareness', 'engagement', 'leads', 'sales')),
  goal_target int check (goal_target is null or goal_target > 0),
  ai text not null default 'fast' check (ai in ('fast', 'claude', 'gemini', 'openai')),
  trend_sources text[] not null default '{}' check (cardinality(trend_sources) <= 12),
  state text not null check (state in ('report', 'trends', 'writing', 'done', 'failed')),
  message text check (message is null or length(message) <= 1000),
  report_job_id uuid references public.jobs(id) on delete set null,
  trend_job_id uuid references public.jobs(id) on delete set null,
  plan_job_id uuid references public.jobs(id) on delete set null,
  strategy_id uuid references public.strategies(id) on delete set null,
  sent_at timestamptz,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  finished_at timestamptz,
  check (want_report or want_trends or want_plan)
);
create index idx_plan_builds_org on public.plan_builds (org_id, brand_id, created_at desc);
create index idx_plan_builds_report_job on public.plan_builds (report_job_id) where report_job_id is not null;
create index idx_plan_builds_trend_job on public.plan_builds (trend_job_id) where trend_job_id is not null;
create index idx_plan_builds_plan_job on public.plan_builds (plan_job_id) where plan_job_id is not null;
create index idx_plan_builds_strategy on public.plan_builds (strategy_id) where strategy_id is not null;
-- One at a time for a brand.
create unique index uq_plan_builds_open on public.plan_builds (brand_id) where state in ('report', 'trends', 'writing');

create trigger trg_plan_builds_immutable_org before update on public.plan_builds
  for each row execute function private.prevent_org_id_change();
create trigger trg_plan_builds_immutable_brand before update on public.plan_builds
  for each row execute function private.prevent_brand_id_change();

alter table public.plan_builds enable row level security;
create policy plan_builds_select on public.plan_builds for select to authenticated using (private.is_member(org_id));
create policy plan_builds_insert on public.plan_builds for insert to authenticated with check (false);
create policy plan_builds_update on public.plan_builds for update to authenticated using (false);
create policy plan_builds_delete on public.plan_builds for delete to authenticated using (false);
revoke all on public.plan_builds from public, anon, authenticated;
grant select on public.plan_builds to authenticated;

-- The strongest new trends no plan was built on yet, those of p_run first. Shared with plans that make themselves.
create function private.new_signals(p_org uuid, p_brand uuid, p_run uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(x.id), '[]'::jsonb) from (
    select s.id from public.trend_signals s
    where s.org_id = p_org and s.brand_id = p_brand and s.created_at > now() - interval '14 days'
      and not exists (select 1 from public.strategy_signals u where u.signal_id = s.id)
    order by (s.run_id = p_run) desc nulls last, s.relevance_score desc, s.created_at desc, s.id
    limit 5) x;
$$;

-- Same as in 20261231000073, with the trends picked by new_signals.
create or replace function private.plan_repeat_write(c public.plan_repeat_runs, r public.plan_repeats)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_run uuid;
  v_job uuid;
  v_row uuid;
begin
  select t.id into v_run from public.trend_runs t where t.job_id = c.trend_job_id and t.org_id = r.org_id;
  select x.job_id, x.row_id into v_job, v_row from public.start_content_job('strategy.generate', r.org_id, r.brand_id, r.created_by, jsonb_build_object(
    'ai', r.ai, 'scope', r.scope, 'platform', '', 'content_type', '', 'goal', r.goal, 'signal_ids', private.new_signals(r.org_id, r.brand_id, v_run), 'today', c.starts_on::text)
    || case when r.goal <> '' and r.goal_target is not null then jsonb_build_object('goal_target', r.goal_target) else '{}'::jsonb end) x;
  update public.plan_repeat_runs set state = 'writing', plan_job_id = v_job, strategy_id = v_row, sent_at = now() where id = c.id;
  return v_job;
end;
$$;

-- Starts the first wanted part from p_from on. Returns its job, or null when nothing is left to make.
create function private.plan_build_step(b public.plan_builds, p_from text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_from text := p_from;
  v_topics text[];
  v_run uuid;
  v_job uuid;
  v_row uuid;
begin
  if v_from = 'report' then
    if b.want_report then
      select x.job_id into v_job from public.start_content_job('intelligence.generate', b.org_id, b.brand_id, b.created_by, jsonb_build_object('ai', b.ai)) x;
      update public.plan_builds set state = 'report', report_job_id = v_job, sent_at = now() where id = b.id;
      return v_job;
    end if;
    v_from := 'trends';
  end if;
  if v_from = 'trends' then
    if b.want_trends then
      select i.search_topics into v_topics from public.intelligence_reports i
        where i.org_id = b.org_id and i.brand_id = b.brand_id and i.status = 'completed' and i.search_topics <> '{}' order by i.created_at desc limit 1;
      if v_topics is not null then
        select x.job_id into v_job from public.start_content_job('trends.scan', b.org_id, b.brand_id, b.created_by, jsonb_build_object('sources', b.trend_sources, 'counts', '{}'::jsonb, 'topics', v_topics)) x;
        update public.plan_builds set state = 'trends', trend_job_id = v_job, sent_at = now() where id = b.id;
        return v_job;
      elsif not b.want_plan then
        raise exception 'There is no report with topics to search for yet.' using errcode = 'P0001';
      end if;
    end if;
    v_from := 'writing';
  end if;
  if v_from = 'writing' and b.want_plan then
    select t.id into v_run from public.trend_runs t where t.job_id = b.trend_job_id and t.org_id = b.org_id;
    select x.job_id, x.row_id into v_job, v_row from public.start_content_job('strategy.generate', b.org_id, b.brand_id, b.created_by, jsonb_build_object(
      'ai', b.ai, 'scope', b.scope, 'platform', '', 'content_type', '', 'goal', b.goal, 'signal_ids', private.new_signals(b.org_id, b.brand_id, v_run), 'today', b.starts_on::text)
      || case when b.goal <> '' and b.goal_target is not null then jsonb_build_object('goal_target', b.goal_target) else '{}'::jsonb end) x;
    update public.plan_builds set state = 'writing', plan_job_id = v_job, strategy_id = v_row, sent_at = now() where id = b.id;
    return v_job;
  end if;
  return null;
end;
$$;

-- Server only: the app checks the person's access and shows the price first.
-- p_settings: {"report", "trends", "plan", "scope", "starts_on", "goal", "goal_target", "ai", "trend_sources"}
create function public.start_plan_build(p_org uuid, p_brand uuid, p_user uuid, p_settings jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  b public.plan_builds%rowtype;
begin
  if not exists (select 1 from public.brands x where x.id = p_brand and x.org_id = p_org) then
    raise exception 'That brand does not belong to this workspace.' using errcode = 'P0001';
  end if;
  begin
    insert into public.plan_builds (org_id, brand_id, want_report, want_trends, want_plan, scope, starts_on, goal, goal_target, ai, trend_sources, state, created_by)
    values (p_org, p_brand, (p_settings->>'report')::boolean, (p_settings->>'trends')::boolean, (p_settings->>'plan')::boolean, coalesce(p_settings->>'scope', 'week'),
      coalesce((p_settings->>'starts_on')::date, current_date), coalesce(p_settings->>'goal', ''), (p_settings->>'goal_target')::int, coalesce(p_settings->>'ai', 'fast'),
      coalesce((select array_agg(x) from jsonb_array_elements_text(p_settings->'trend_sources') x), '{}'), 'report', p_user)
    returning * into b;
  exception when unique_violation then
    raise exception 'One is being made for this brand already. Wait until it is ready.' using errcode = 'P0001';
  end;
  perform private.plan_build_step(b, 'report');
  return b.id;
end;
$$;

-- Moves every build (or one, or the one a finished job belongs to) on, and returns the jobs to queue.
create function public.plan_build_next(p_job uuid default null, p_build uuid default null)
returns table (kind text, job_id uuid)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  b public.plan_builds%rowtype;
  v_org record;
  v_status text;
  v_error text;
  v_current uuid;
  v_job uuid;
begin
  for b in
    select x.* from public.plan_builds x
    where x.state in ('report', 'trends', 'writing') and (p_build is null or x.id = p_build) and (p_job is null or p_job in (x.report_job_id, x.trend_job_id, x.plan_job_id))
    order by x.created_at, x.id
    for update skip locked
  loop
    v_current := case b.state when 'report' then b.report_job_id when 'trends' then b.trend_job_id else b.plan_job_id end;
    v_status := null; v_error := null;
    select j.status, j.error_message into v_status, v_error from public.jobs j where j.id = v_current;
    if v_status in ('queued', 'running') then
      -- Not handed over yet, or long ago and never picked up. A job is claimed once, so a second copy does no harm.
      if v_status = 'queued' and (p_build is not null or b.sent_at < now() - interval '10 minutes') then
        update public.plan_builds set sent_at = now() where id = b.id;
        return query select j.kind, j.id from public.jobs j where j.id = v_current;
      end if;
      continue;
    end if;
    select o.status, o.ai_paused into v_org from public.organizations o where o.id = b.org_id;
    if v_org.status <> 'active' or v_org.ai_paused then continue; end if;

    begin
      -- Without fresh trends a plan is still written. Without a report or a plan there is nothing to go on with.
      if v_status is distinct from 'done' and not (b.state = 'trends' and b.want_plan) then
        raise exception '%', coalesce(v_error, 'It could not be made. Nothing was charged for this part.') using errcode = 'P0001';
      end if;
      v_job := case b.state when 'report' then private.plan_build_step(b, 'trends') when 'trends' then private.plan_build_step(b, 'writing') end;
      if v_job is not null then
        return query select j.kind, j.id from public.jobs j where j.id = v_job;
        continue;
      end if;
      update public.plan_builds set state = 'done', finished_at = now() where id = b.id;
      perform private.notify_user(b.org_id, b.created_by, 'plan_ready',
        case when b.want_plan then 'Your plan is ready to check' when b.want_trends then 'Your trends are ready' else 'Your report is ready' end,
        case when b.want_plan then 'Read it, change what you like, then approve it. No post is made before that.' else 'It is there to read.' end,
        case when b.want_plan then '/strategy/' || b.strategy_id when b.want_trends then '/trends' else '/intelligence' end);
    exception when sqlstate 'P0001' then
      update public.plan_builds set state = 'failed', message = left(sqlerrm, 1000), finished_at = now() where id = b.id;
      perform private.notify_user(b.org_id, b.created_by, 'plan_ready', 'Your plan could not be made', sqlerrm || ' What was finished before that is kept.', '/strategy');
    end;
  end loop;
end;
$$;

do $$
declare f text;
begin
  foreach f in array array['public.ai_chat_action_claim(uuid, uuid)', 'public.ai_chat_action_settle(uuid, uuid, jsonb)', 'private.new_signals(uuid, uuid, uuid)', 'private.plan_repeat_write(public.plan_repeat_runs, public.plan_repeats)',
    'private.plan_build_step(public.plan_builds, text)', 'public.start_plan_build(uuid, uuid, uuid, jsonb)', 'public.plan_build_next(uuid, uuid)'] loop
    execute format('alter function %s owner to postgres', f);
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
end;
$$;
grant execute on function public.ai_chat_action_claim(uuid, uuid), public.ai_chat_action_settle(uuid, uuid, jsonb), public.start_plan_build(uuid, uuid, uuid, jsonb), public.plan_build_next(uuid, uuid) to service_role;
