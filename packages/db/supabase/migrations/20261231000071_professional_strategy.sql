-- ==============================================================================
-- Migration: 20261231000071_professional_strategy.sql
-- Adds: what a strategy is for, where each planned post finds its reader, and the "made with AI" label.
--
--   * strategies.goal and goal_target: what the person chose. Empty: the AI suggests one (kept in sections.goal_plan).
--   * strategies.starts_on: the first day of the plan, so a part written again later still fits the same days.
--   * plan_posts.stage: discover, consider or act. It travels with the calendar like the pillar does.
--   * start_content_job takes the goal, and goal_plan can be written again like any other part.
--   * guard_post_approval keeps made_with_ai on a post, next to the Story choice it already kept.
-- ==============================================================================
alter table public.strategies
  add column goal text not null default '' check (goal in ('', 'awareness', 'engagement', 'leads', 'sales')),
  add column goal_target int check (goal_target > 0),
  add column starts_on date;
alter table public.plan_posts add column stage text check (stage in ('discover', 'consider', 'act'));

-- One more column in what it returns, so it is made anew.
drop function private.calendar_rows(jsonb);
create function private.calendar_rows(p_calendar jsonb)
returns table (ord bigint, title text, platform text, content_type text, scheduled_date date, hook text, pillar text, stage text)
language sql
stable
set search_path = ''
as $$
  select t.ord,
         left(coalesce(nullif(btrim(t.x->>'title'), ''), 'Untitled post'), 500),
         left(btrim(coalesce(t.x->>'platform', '')), 40),
         left(btrim(coalesce(t.x->>'content_type', '')), 40),
         case when pg_catalog.pg_input_is_valid(coalesce(t.x->>'scheduled_date', ''), 'date') then (t.x->>'scheduled_date')::date end,
         left(nullif(btrim(t.x->>'hook'), ''), 1000),
         left(nullif(btrim(t.x->>'pillar'), ''), 200),
         case when t.x->>'stage' in ('discover', 'consider', 'act') then t.x->>'stage' end
  from jsonb_array_elements(p_calendar) with ordinality as t(x, ord)
  where jsonb_typeof(t.x) = 'object';
$$;

create or replace function private.plan_calendar(p_strategy uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(
    jsonb_build_object('id', p.id, 'scheduled_date', p.scheduled_date, 'platform', p.platform, 'content_type', p.content_type, 'title', p.title)
      || jsonb_strip_nulls(jsonb_build_object('hook', p.hook, 'pillar', p.pillar, 'stage', p.stage))
    order by p.position), '[]'::jsonb)
  from public.plan_posts p where p.strategy_id = p_strategy;
$$;

create or replace function private.sync_plan_posts()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- our own write at the end of this function
  if pg_trigger_depth() > 1 then return null; end if;

  -- Wait for anyone starting on one of these posts at this moment, so that it is seen as begun below.
  perform 1 from public.plan_posts p where p.strategy_id = new.id for update;
  delete from public.plan_posts p where p.strategy_id = new.id and not private.plan_post_begun(p.id);

  -- A post that stays takes the place of one new post for the same day and platform, so a plan does not grow each time.
  insert into public.plan_posts (org_id, brand_id, strategy_id, position, title, platform, content_type, scheduled_date, hook, pillar, stage)
  select new.org_id, new.brand_id, new.id, 0, r.title, r.platform, r.content_type, r.scheduled_date, r.hook, r.pillar, r.stage
  from (
    select c.*, row_number() over (partition by c.scheduled_date, lower(c.platform) order by c.ord) as nth
    from private.calendar_rows(new.content_calendar) c
  ) r
  where r.nth > (select count(*) from public.plan_posts k
                  where k.strategy_id = new.id and k.scheduled_date is not distinct from r.scheduled_date and lower(k.platform) = lower(r.platform))
  order by r.ord
  limit greatest(0, 200 - (select count(*) from public.plan_posts k where k.strategy_id = new.id));

  -- By day; posts for any day last. Within a day: the order they were written in.
  update public.plan_posts p set position = o.n
  from (
    select k.id, row_number() over (order by k.scheduled_date nulls last, c.ord nulls first, k.created_at, k.id) - 1 as n
    from public.plan_posts k
    left join lateral (
      select min(r.ord) as ord from private.calendar_rows(new.content_calendar) r
      where r.title = k.title and r.scheduled_date is not distinct from k.scheduled_date and r.platform = k.platform
    ) c on true
    where k.strategy_id = new.id
  ) o
  where p.id = o.id and p.position is distinct from o.n;

  update public.strategies set content_calendar = private.plan_calendar(new.id) where id = new.id;
  return null;
end;
$$;

revoke all on function private.calendar_rows(jsonb) from public, anon, authenticated;

-- Same as in 20261218000032, with the goal, the first day and one more part.
create or replace function public.start_content_job(
  p_kind text, p_org uuid, p_brand uuid, p_user uuid, p_input jsonb default '{}'::jsonb
) returns table (job_id uuid, row_id uuid)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_status text;
  v_job uuid;
  v_row uuid;
  v_input jsonb := coalesce(p_input, '{}'::jsonb);
  v_sources text[];
  v_scope text;
  v_goal text;
  v_target int;
  v_starts date;
  v_signal_ids uuid[];
  v_found int;
  v_snapshot jsonb;
  v_strategy uuid;
  v_section text;
  c_sources constant text[] := array['Reddit', 'Instagram', 'YouTube', 'Google Search', 'Google Trends', 'X', 'LinkedIn', 'Google News', 'Hacker News'];
  c_sections constant text[] := array['goal_plan', 'campaign_planning', 'weekly_content_strategy', 'content_pillars', 'platform_strategy', 'lead_generation_strategy', 'cta_strategy', 'content_calendar'];
begin
  if p_kind not in ('intelligence.generate', 'trends.scan', 'strategy.generate', 'strategy.regenerate_section', 'competitors.discover') then
    raise exception 'Unknown job kind.' using errcode = 'P0001';
  end if;

  select o.status into v_status from public.organizations o where o.id = p_org;
  if v_status is distinct from 'active' then
    raise exception 'This workspace is not active.' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.brands b where b.id = p_brand and b.org_id = p_org) then
    raise exception 'That brand does not belong to this workspace.' using errcode = 'P0001';
  end if;

  -- validate input first, so a refusal creates nothing
  if p_kind = 'trends.scan' then
    select coalesce(array_agg(x), c_sources) into v_sources from jsonb_array_elements_text(coalesce(v_input->'sources', '[]'::jsonb)) x;
    if cardinality(v_sources) = 0 then v_sources := c_sources; end if;
    if exists (select 1 from unnest(v_sources) s where s <> all (c_sources)) then
      raise exception 'Unknown trend source.' using errcode = 'P0001';
    end if;
  elsif p_kind = 'strategy.generate' then
    v_scope := coalesce(v_input->>'scope', 'week');
    if v_scope not in ('day', 'week', 'month') then
      raise exception 'Scope must be day, week or month.' using errcode = 'P0001';
    end if;
    v_goal := coalesce(v_input->>'goal', '');
    if v_goal not in ('', 'awareness', 'engagement', 'leads', 'sales') then
      raise exception 'Unknown goal.' using errcode = 'P0001';
    end if;
    -- A number only means something with a goal. Anything that is not a sensible whole number is left to the AI.
    if v_goal <> '' and v_input->>'goal_target' ~ '^[1-9][0-9]{0,8}$' then v_target := (v_input->>'goal_target')::int; end if;
    v_starts := case when pg_catalog.pg_input_is_valid(coalesce(v_input->>'today', ''), 'date') then (v_input->>'today')::date else current_date end;
    select coalesce(array_agg(x::uuid), '{}') into v_signal_ids from jsonb_array_elements_text(coalesce(v_input->'signal_ids', '[]'::jsonb)) x;
    if cardinality(v_signal_ids) > 50 then
      raise exception 'Choose at most 50 signals.' using errcode = 'P0001';
    end if;
    select count(*) into v_found from public.trend_signals s where s.id = any (v_signal_ids) and s.org_id = p_org and s.brand_id = p_brand;
    if v_found <> cardinality(v_signal_ids) then
      raise exception 'One of the chosen signals does not belong to this brand.' using errcode = 'P0001';
    end if;
    select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'source', s.source, 'topic', s.topic)), '[]'::jsonb) into v_snapshot
      from public.trend_signals s where s.id = any (v_signal_ids);
  elsif p_kind = 'strategy.regenerate_section' then
    v_strategy := (v_input->>'strategy_id')::uuid;
    v_section := v_input->>'section';
    if v_section is null or v_section <> all (c_sections) then
      raise exception 'Unknown strategy section.' using errcode = 'P0001';
    end if;
    if not exists (select 1 from public.strategies s where s.id = v_strategy and s.org_id = p_org and s.brand_id = p_brand and s.status in ('completed', 'approved')) then
      raise exception 'That strategy was not found or is not ready.' using errcode = 'P0001';
    end if;
  end if;

  insert into public.jobs (org_id, brand_id, kind, status, input_ref, created_by)
  values (p_org, p_brand, p_kind, 'queued', v_input, p_user)
  returning id into v_job;

  if p_kind = 'intelligence.generate' then
    insert into public.intelligence_reports (org_id, brand_id, job_id, status, created_by)
    values (p_org, p_brand, v_job, 'processing', p_user) returning id into v_row;
  elsif p_kind = 'trends.scan' then
    insert into public.trend_runs (org_id, brand_id, job_id, status, sources_requested, created_by)
    values (p_org, p_brand, v_job, 'pending', v_sources, p_user) returning id into v_row;
  elsif p_kind = 'strategy.generate' then
    insert into public.strategies (org_id, brand_id, job_id, status, scope, platform, content_type, goal, goal_target, starts_on, source_signal_ids, source_signals_snapshot, created_by)
    values (p_org, p_brand, v_job, 'processing', v_scope, left(coalesce(v_input->>'platform', ''), 40), left(coalesce(v_input->>'content_type', ''), 40), v_goal, v_target, v_starts, v_signal_ids, v_snapshot, p_user)
    returning id into v_row;
    insert into public.strategy_signals (org_id, strategy_id, signal_id)
      select p_org, v_row, x from unnest(v_signal_ids) x;
  elsif p_kind = 'strategy.regenerate_section' then
    v_row := v_strategy;
  else
    -- competitors.discover has no placeholder row: candidates are inserted as they are found
    v_row := v_job;
  end if;

  return query select v_job, v_row;
end;
$$;

-- Same as in 20261223000039, with one more choice kept.
create or replace function private.guard_post_approval()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_item public.content_items%rowtype;
  v_caption text;
  v_reason text;
begin
  if tg_op = 'UPDATE' then
    if new.content_item_id is distinct from old.content_item_id then
      -- the one legitimate change: the content was deleted and the foreign key cleared the link
      if new.content_item_id is null and pg_trigger_depth() > 1
         and not exists (select 1 from public.content_items c where c.id = old.content_item_id) then
        if new.status = 'scheduled' then
          new.status := 'canceled';
          new.scheduled_for := null;
          new.last_error_code := 'CONTENT_DELETED';
          new.last_error_message := 'The content this post was made from was deleted, so it will not be sent.';
        end if;
        return new;
      end if;
      raise exception 'A post stays linked to the content it was made from.' using errcode = 'P0001';
    end if;
    -- already on its way, or finished: leave it exactly as the engine has it
    if new.status in ('publishing', 'published') or old.status = 'publishing' then
      return new;
    end if;
  elsif new.status in ('publishing', 'published') then
    return new;
  end if;

  if new.content_item_id is null then
    -- file paths are only ever copied from approved content, never written by hand
    if exists (select 1 from jsonb_array_elements(new.media) m where jsonb_typeof(m) = 'object' and m ? 'path') then
      raise exception 'Attach files with the upload button.' using errcode = 'P0001';
    end if;
  else
    select * into v_item from public.content_items c where c.id = new.content_item_id;
    if not found or v_item.org_id <> new.org_id or v_item.brand_id <> new.brand_id then
      raise exception 'That content was not found for this brand.' using errcode = 'P0001';
    end if;
    -- the content decides what is posted, whatever the request said
    if new.status in ('draft', 'scheduled') then
      v_caption := public.post_caption(v_item);
      if new.status = 'scheduled' and length(v_caption) > 5000 then
        raise exception 'The text is longer than 5,000 characters. Shorten it before publishing.' using errcode = 'P0001';
      end if;
      new.caption := left(v_caption, 5000);
      new.media := coalesce((
        select jsonb_agg(jsonb_build_object('path', m.path, 'kind', m.kind) order by m.position)
        from public.content_item_media m where m.content_item_id = v_item.id), '[]'::jsonb);
      -- Two choices are made when publishing and add no words, so they are kept: an Instagram Story instead of the feed,
      -- and that the files were made with AI. Everything else is dropped.
      new.platform_options := (case when new.platform_options ->> 'placement' = 'story' then jsonb_build_object('placement', 'story') else '{}'::jsonb end)
        || (case when new.platform_options -> 'made_with_ai' = 'true'::jsonb then jsonb_build_object('made_with_ai', true) else '{}'::jsonb end);
    end if;
  end if;

  if new.status = 'scheduled' and (
       tg_op = 'INSERT' or old.status is distinct from 'scheduled' or new.scheduled_for is distinct from old.scheduled_for
       or new.caption is distinct from old.caption or new.media is distinct from old.media) then
    v_reason := private.publish_block_reason(new.org_id, new.content_item_id, new.brand_id);
    if v_reason is not null then
      raise exception '%', v_reason using errcode = 'P0001';
    end if;
    if tg_op = 'INSERT' or old.status is distinct from 'scheduled' then
      new.last_error_code := null;
      new.last_error_message := null;
    end if;
  end if;
  return new;
end;
$$;
