-- ==============================================================================
-- Migration: 20261231000072_plan_runs.sql
-- Adds: making a plan's posts with one click.
--
--   * plan_runs: one row per plan. running, stopped (by a person, or because something is needed first) or done.
--   * plan_run_posts: one row per planned post, with the day it is made and which step of which job it is at.
--   * plan_run_next(): the only place that decides what happens next. The worker asks it after every finished step and once
--     a minute, and queues the jobs it returns. Because every answer is read from the real rows, a crash, a stop or a queue
--     that was down loses nothing and pays for nothing twice.
--   * Each post runs through the studios' own jobs, so holding, charging and returning credits stay as they are:
--       picture : studio.brief -> studio.generate -> saved
--       carousel: carousel.outline -> carousel.render (no AI) -> saved
--       video   : carousel.outline -> video.motion (no AI) -> saved
--     AI film clips are never started here: one can cost more than a whole week of posts.
--   * Saving a carousel or a video to a post is now shared by the person's button and by this.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. Tables
-- ------------------------------------------------------------------------------
create table public.plan_runs (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  brand_id uuid not null references public.brands(id) on delete cascade,
  strategy_id uuid not null unique references public.strategies(id) on delete cascade,
  status text not null default 'running' check (status in ('running', 'stopped', 'done')),
  -- the look and the picture model the person chose
  style_id text not null check (style_id ~ '^[a-z0-9-]{1,60}$'),
  model text not null check (length(model) between 1 and 80),
  -- why it stopped by itself; null when a person stopped it
  stop_reason text check (stop_reason is null or length(stop_reason) <= 300),
  -- posts finished up to here have been announced
  told_at timestamptz not null default now(),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index idx_plan_runs_org on public.plan_runs (org_id, brand_id);
create index idx_plan_runs_running on public.plan_runs (id) where status = 'running';

create table public.plan_run_posts (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  run_id uuid not null references public.plan_runs(id) on delete cascade,
  plan_post_id uuid not null unique references public.plan_posts(id) on delete cascade,
  kind text not null check (kind in ('picture', 'carousel', 'video')),
  platform text not null check (platform in ('instagram', 'linkedin', 'facebook', 'x', 'youtube')),
  aspect_ratio text not null check (aspect_ratio in ('1:1', '4:5', '9:16', '16:9', '3:2', '2:3')),
  -- the day it is made
  make_on date not null,
  -- the price the person was shown
  credits int not null check (credits between 0 and 1000),
  state text not null default 'waiting' check (state in ('waiting', 'making', 'done', 'failed')),
  error_message text check (error_message is null or length(error_message) <= 1000),
  studio_job_id uuid references public.studio_jobs(id) on delete set null,
  carousel_job_id uuid references public.carousel_jobs(id) on delete set null,
  video_job_id uuid references public.video_jobs(id) on delete set null,
  -- the step under way, and when it was last handed to the queue
  job_id uuid references public.jobs(id) on delete set null,
  sent_at timestamptz,
  -- second tries it took by itself, so a hiccup nobody caused does not need a person
  tries int not null default 0 check (tries between 0 and 9),
  finished_at timestamptz,
  created_at timestamptz not null default now()
);
create index idx_plan_run_posts_org on public.plan_run_posts (org_id, run_id);
create index idx_plan_run_posts_run on public.plan_run_posts (run_id, state, make_on);
create index idx_plan_run_posts_job on public.plan_run_posts (job_id) where job_id is not null;
create index idx_plan_run_posts_studio on public.plan_run_posts (studio_job_id) where studio_job_id is not null;
create index idx_plan_run_posts_carousel on public.plan_run_posts (carousel_job_id) where carousel_job_id is not null;
create index idx_plan_run_posts_video on public.plan_run_posts (video_job_id) where video_job_id is not null;

create trigger trg_plan_runs_updated_at before update on public.plan_runs
  for each row execute function private.set_updated_at();
create trigger trg_plan_runs_immutable_org before update on public.plan_runs
  for each row execute function private.prevent_org_id_change();
create trigger trg_plan_runs_immutable_brand before update on public.plan_runs
  for each row execute function private.prevent_brand_id_change();
create trigger trg_plan_run_posts_immutable_org before update on public.plan_run_posts
  for each row execute function private.prevent_org_id_change();

-- Members read; only the server writes, like the plan itself.
alter table public.plan_runs enable row level security;
create policy plan_runs_select on public.plan_runs for select to authenticated using (private.is_member(org_id));
create policy plan_runs_insert on public.plan_runs for insert to authenticated with check (false);
create policy plan_runs_update on public.plan_runs for update to authenticated using (false);
create policy plan_runs_delete on public.plan_runs for delete to authenticated using (false);
revoke all on public.plan_runs from public, anon, authenticated;
grant select on public.plan_runs to authenticated;

alter table public.plan_run_posts enable row level security;
create policy plan_run_posts_select on public.plan_run_posts for select to authenticated using (private.is_member(org_id));
create policy plan_run_posts_insert on public.plan_run_posts for insert to authenticated with check (false);
create policy plan_run_posts_update on public.plan_run_posts for update to authenticated using (false);
create policy plan_run_posts_delete on public.plan_run_posts for delete to authenticated using (false);
revoke all on public.plan_run_posts from public, anon, authenticated;
grant select on public.plan_run_posts to authenticated;

-- ------------------------------------------------------------------------------
-- 2. A finished carousel or video as a post: one place for each, used by the button and by the run.
--    Callers check access first. The rules inside are the ones save_*_to_content always had.
-- ------------------------------------------------------------------------------
create function private.carousel_to_content(p_carousel uuid, p_user uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  c public.carousel_jobs%rowtype;
  v_item uuid;
  v_slide jsonb;
  v_pos int := 0;
  v_prefix text;
  v_tags text[];
  v_title text;
  v_meta jsonb;
begin
  select * into c from public.carousel_jobs where id = p_carousel for update;
  if c.id is null or c.status <> 'done' or jsonb_array_length(coalesce(c.outputs->'slides', '[]'::jsonb)) = 0 then
    raise exception 'Only a rendered carousel can be saved.' using errcode = 'P0001';
  end if;
  v_prefix := 'org/' || c.org_id::text || '/';
  if exists (select 1 from jsonb_array_elements(c.outputs->'slides') x where not (x->>'png_path' like v_prefix || '%'))
     or (c.outputs ? 'pdf_path' and not (c.outputs->>'pdf_path' like v_prefix || '%')) then
    raise exception 'A rendered file is outside this workspace.' using errcode = 'P0001';
  end if;

  v_tags := coalesce((select array_agg(left(h, 100)) from (select jsonb_array_elements_text(coalesce(c.copy->'hashtags', '[]'::jsonb)) h limit 30) t), '{}');
  v_title := left(coalesce(nullif(replace(c.outline->0->>'headline', E'\n', ' '), ''), c.topic), 300);
  v_meta := jsonb_build_object('aspect_ratio', c.aspect_ratio, 'pdf_path', c.outputs->'pdf_path',
    'mp4_paths', coalesce((select jsonb_agg(x->'mp4_path' order by (x->>'idx')::int) from jsonb_array_elements(c.outputs->'slides') x where x ? 'mp4_path'), '[]'::jsonb));

  v_item := c.content_item_id;
  if v_item is null then
    insert into public.content_items (org_id, brand_id, type, status, platform, title, body, hashtags, metadata, carousel_job_id, created_by)
    values (c.org_id, c.brand_id, 'carousel', 'ready', c.platform, v_title, left(coalesce(c.copy->>'body', ''), 10000), v_tags, v_meta, c.id, p_user)
    returning id into v_item;
    update public.carousel_jobs set content_item_id = v_item where id = c.id;
  else
    update public.content_items set title = v_title, body = left(coalesce(c.copy->>'body', ''), 10000), hashtags = v_tags, metadata = v_meta,
      revision_count = revision_count + 1
    where id = v_item and org_id = c.org_id;
    delete from public.content_item_media where content_item_id = v_item;
  end if;

  for v_slide in select x from jsonb_array_elements(c.outputs->'slides') x order by (x->>'idx')::int loop
    insert into public.content_item_media (org_id, content_item_id, position, kind, path, thumb_path, width, height)
    values (c.org_id, v_item, v_pos, 'image', v_slide->>'png_path', v_slide->>'thumb_path',
      1080, case when c.aspect_ratio = '1:1' then 1080 else 1350 end);
    v_pos := v_pos + 1;
  end loop;
  return v_item;
end;
$$;

create or replace function public.save_carousel_to_content(p_carousel uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_org uuid;
begin
  select org_id into v_org from public.carousel_jobs where id = p_carousel;
  if v_org is null or not private.is_member(v_org) or private.feature_level(v_org, 'carousel_studio') < 2 then
    raise exception 'You do not have access to this carousel.' using errcode = '42501';
  end if;
  return private.carousel_to_content(p_carousel, auth.uid());
end;
$$;

create function private.video_to_content(p_video uuid, p_user uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.video_jobs%rowtype;
  v_item uuid;
  v_prefix text;
  v_tags text[];
  v_title text;
begin
  select * into v from public.video_jobs where id = p_video for update;
  if v.id is null or v.status <> 'done' or coalesce(v.outputs->>'video_path', '') = '' then
    raise exception 'Only a finished video can be saved.' using errcode = 'P0001';
  end if;
  v_prefix := 'org/' || v.org_id::text || '/';
  if not (v.outputs->>'video_path' like v_prefix || '%') or (coalesce(v.outputs->>'thumb_path', '') <> '' and not (v.outputs->>'thumb_path' like v_prefix || '%')) then
    raise exception 'A rendered file is outside this workspace.' using errcode = 'P0001';
  end if;
  v_tags := coalesce((select array_agg(left(h, 100)) from (select jsonb_array_elements_text(coalesce(v.copy->'hashtags', '[]'::jsonb)) h limit 30) t), '{}');
  v_title := left(coalesce(nullif(v.copy->>'title', ''), v.topic), 300);

  v_item := v.content_item_id;
  if v_item is null then
    insert into public.content_items (org_id, brand_id, type, status, platform, title, body, hashtags, metadata, video_job_id, created_by)
    values (v.org_id, v.brand_id, 'video', 'ready', v.platform, v_title, left(coalesce(v.copy->>'body', ''), 10000), v_tags,
      jsonb_build_object('aspect_ratio', v.aspect_ratio, 'mode', v.mode, 'seconds', v.outputs->'seconds'), v.id, p_user)
    returning id into v_item;
    update public.video_jobs set content_item_id = v_item where id = v.id;
  else
    update public.content_items set title = v_title, body = left(coalesce(v.copy->>'body', ''), 10000), hashtags = v_tags, revision_count = revision_count + 1
    where id = v_item and org_id = v.org_id;
    delete from public.content_item_media where content_item_id = v_item;
  end if;
  insert into public.content_item_media (org_id, content_item_id, position, kind, path, thumb_path, width, height)
  values (v.org_id, v_item, 0, 'video', v.outputs->>'video_path', nullif(v.outputs->>'thumb_path', ''), nullif(v.outputs->>'width', '')::int, nullif(v.outputs->>'height', '')::int);
  return v_item;
end;
$$;

create or replace function public.save_video_to_content(p_video uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_org uuid;
begin
  select org_id into v_org from public.video_jobs where id = p_video;
  if v_org is null or not private.is_member(v_org) or private.feature_level(v_org, 'video_studio') < 2 then
    raise exception 'You do not have access to this video.' using errcode = '42501';
  end if;
  return private.video_to_content(p_video, auth.uid());
end;
$$;

-- ------------------------------------------------------------------------------
-- 3. Start, stop, carry on (server only; the app checks the person's access and works out p_posts)
--    p_posts: [{"id", "kind", "platform", "aspect_ratio", "make_on", "credits"}]
-- ------------------------------------------------------------------------------
create function public.start_plan_run(p_org uuid, p_strategy uuid, p_user uuid, p_style text, p_model text, p_posts jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.strategies%rowtype;
  v_run uuid;
  v_n int;
begin
  if (select o.status from public.organizations o where o.id = p_org) is distinct from 'active' then
    raise exception 'This workspace is not active.' using errcode = 'P0001';
  end if;
  select * into s from public.strategies x where x.id = p_strategy and x.org_id = p_org for update;
  if s.id is null then
    raise exception 'That plan was not found.' using errcode = 'P0001';
  end if;
  if s.status <> 'approved' then
    raise exception 'Approve the plan first. Only an approved plan is made into posts.' using errcode = 'P0001';
  end if;
  if jsonb_typeof(p_posts) is distinct from 'array' or jsonb_array_length(p_posts) not between 1 and 60 then
    raise exception 'There is nothing left to make in this plan.' using errcode = 'P0001';
  end if;
  select count(distinct p.id) into v_n from jsonb_array_elements(p_posts) x join public.plan_posts p on p.id = (x->>'id')::uuid and p.strategy_id = s.id and p.org_id = p_org;
  if v_n <> jsonb_array_length(p_posts) then
    raise exception 'The plan has changed. Open it again and try once more.' using errcode = 'P0001';
  end if;

  insert into public.plan_runs as r (org_id, brand_id, strategy_id, style_id, model, created_by)
  values (p_org, s.brand_id, s.id, p_style, p_model, p_user)
  on conflict (strategy_id) do update
    set status = 'running', stop_reason = null, style_id = excluded.style_id, model = excluded.model, created_by = excluded.created_by
  returning r.id into v_run;

  -- A post already in the run is only touched when it failed (try again: what it had finished is kept, so it is not paid for
  -- twice) or when it was made and its post is gone (made anew).
  insert into public.plan_run_posts as q (org_id, run_id, plan_post_id, kind, platform, aspect_ratio, make_on, credits)
  select p_org, v_run, (x->>'id')::uuid, x->>'kind', x->>'platform', x->>'aspect_ratio', (x->>'make_on')::date, (x->>'credits')::int
  from jsonb_array_elements(p_posts) x
  on conflict (plan_post_id) do update
    set state = 'waiting', error_message = null, job_id = null, sent_at = null, finished_at = null, tries = 0, make_on = excluded.make_on, credits = excluded.credits,
      studio_job_id = case when q.state = 'failed' then q.studio_job_id end,
      carousel_job_id = case when q.state = 'failed' then q.carousel_job_id end,
      video_job_id = case when q.state = 'failed' then q.video_job_id end
    where q.state in ('failed', 'done');
  return v_run;
end;
$$;

create function public.set_plan_run(p_org uuid, p_strategy uuid, p_user uuid, p_running boolean)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_run uuid;
begin
  if p_running then
    -- Whoever presses Carry on is the one it is made for from now on.
    update public.plan_runs r set status = 'running', stop_reason = null, created_by = p_user
      where r.org_id = p_org and r.strategy_id = p_strategy and r.status = 'stopped' returning r.id into v_run;
  else
    update public.plan_runs r set status = 'stopped', stop_reason = null
      where r.org_id = p_org and r.strategy_id = p_strategy and r.status = 'running' returning r.id into v_run;
  end if;
  return v_run;
end;
$$;

-- ------------------------------------------------------------------------------
-- 4. What happens next
-- ------------------------------------------------------------------------------

-- One step of one post. Returns the job it started, if any. Raises P0001 with a readable reason when it is refused.
create function private.plan_run_step(q public.plan_run_posts, r public.plan_runs)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  p public.plan_posts%rowtype;
  s public.studio_jobs%rowtype;
  c public.carousel_jobs%rowtype;
  v_input jsonb;
  v_job uuid;
  v_row uuid;
begin
  select * into p from public.plan_posts x where x.id = q.plan_post_id;
  v_input := jsonb_build_object('topic', p.title, 'platform', q.platform, 'aspect_ratio', q.aspect_ratio, 'source_kind', 'strategy',
    'strategy_id', p.strategy_id, 'calendar_index', p.position, 'plan_post_id', p.id);

  select * into s from public.studio_jobs x where x.id = q.studio_job_id;
  select * into c from public.carousel_jobs x where x.id = q.carousel_job_id;
  -- Being worked on, or finished and only not saved yet: nothing to start, and nothing to pay for again.
  if (q.kind = 'picture' and s.status in ('drafting', 'generating', 'done'))
     or (q.kind = 'carousel' and c.status in ('drafting', 'rendering', 'done'))
     or (q.kind = 'video' and (c.status in ('drafting', 'rendering') or exists (select 1 from public.video_jobs x where x.id = q.video_job_id and x.status in ('generating', 'done')))) then
    update public.plan_run_posts set state = 'making', job_id = null where id = q.id;
    return null;
  end if;

  if q.kind = 'picture' then
    if s.id is not null and coalesce(s.image_prompt, '') <> '' then
      select x.job_id into v_job from public.start_studio_job('studio.generate', r.org_id, r.brand_id, r.created_by, jsonb_build_object('studio_job_id', s.id)) x;
      update public.plan_run_posts set state = 'making', job_id = v_job, sent_at = now() where id = q.id;
    else
      select x.job_id, x.row_id into v_job, v_row from public.start_studio_job('studio.brief', r.org_id, r.brand_id, r.created_by,
        v_input || jsonb_build_object('style_id', r.style_id, 'model', r.model, 'variant_count', 1)) x;
      update public.plan_run_posts set state = 'making', job_id = v_job, sent_at = now(), studio_job_id = v_row where id = q.id;
    end if;
    return v_job;
  end if;

  if c.id is null or jsonb_array_length(c.outline) < 3 then
    select x.job_id, x.row_id into v_job, v_row from public.start_carousel_job('carousel.outline', r.org_id, r.brand_id, r.created_by, v_input || '{"slide_count": 6}') x;
    update public.plan_run_posts set state = 'making', job_id = v_job, sent_at = now(), carousel_job_id = v_row where id = q.id;
  elsif q.kind = 'carousel' then
    -- Two at a time in a workspace; the next one waits its turn.
    if (select count(*) from public.carousel_jobs x where x.org_id = r.org_id and x.status = 'rendering') >= 2 then return null; end if;
    select x.job_id into v_job from public.start_carousel_job('carousel.render', r.org_id, r.brand_id, r.created_by, jsonb_build_object('carousel_job_id', c.id, 'exports', '["png", "pdf"]'::jsonb)) x;
    update public.plan_run_posts set state = 'making', job_id = v_job, sent_at = now() where id = q.id;
  else
    if (select count(*) from public.video_jobs x where x.org_id = r.org_id and x.status = 'generating') >= 2 then return null; end if;
    select x.job_id, x.row_id into v_job, v_row from public.start_video_job('video.motion', r.org_id, r.brand_id, r.created_by, jsonb_build_object('carousel_job_id', c.id)) x;
    update public.plan_run_posts set state = 'making', job_id = v_job, sent_at = now(), video_job_id = v_row where id = q.id;
  end if;
  return v_job;
end;
$$;

-- Moves every run (or one, or the one a finished job belongs to) as far as it can go, and returns the jobs to queue.
create function public.plan_run_next(p_run uuid default null, p_job uuid default null)
returns table (kind text, job_id uuid)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  c_at_once constant int := 3;
  r public.plan_runs%rowtype;
  q public.plan_run_posts%rowtype;
  v_org record;
  v_go boolean;
  v_status text;
  v_error text;
  v_code text;
  v_ended boolean;
  v_job uuid;
  v_making int;
  v_held int;
  v_balance int;
  v_day date;
  v_done int;
  v_bad int;
  v_why text;
  v_reason text;
begin
  for r in
    select x.* from public.plan_runs x
    where (p_run is null or x.id = p_run)
      and (p_job is null or exists (select 1 from public.plan_run_posts y where y.run_id = x.id and y.job_id = p_job))
      and exists (select 1 from public.plan_run_posts y where y.run_id = x.id
                   and (y.state = 'making' or (x.status = 'running' and y.state = 'waiting' and y.make_on <= current_date)))
    order by x.id
    for update
  loop
    select o.status, o.ai_paused into v_org from public.organizations o where o.id = r.org_id;
    v_go := r.status = 'running' and v_org.status = 'active' and not v_org.ai_paused;
    v_reason := null;
    if r.status = 'running' and not exists (select 1 from public.strategies s where s.id = r.strategy_id and s.status = 'approved') then
      v_go := false;
      v_reason := 'This plan is no longer the approved one, so no more posts are made from it.';
    end if;

    -- ---- posts under way: finish them, or start their next step ----
    for q in select x.* from public.plan_run_posts x where x.run_id = r.id and x.state = 'making' order by x.make_on, x.created_at, x.id loop
      v_code := null;
      select j.status, j.error_code into v_status, v_code from public.jobs j where j.id = q.job_id;
      if v_status in ('queued', 'running') then
        -- Handed over long ago and never picked up: the queue lost it. A second copy does no harm, a job is claimed once.
        if v_status = 'queued' and q.sent_at < now() - interval '10 minutes' then
          update public.plan_run_posts set sent_at = now() where id = q.id;
          return query select j.kind, j.id from public.jobs j where j.id = q.job_id;
        end if;
        continue;
      end if;

      v_status := null; v_error := null; v_ended := false;
      if q.kind = 'picture' then
        select x.status, x.error_message, x.status = 'done' and x.content_item_id is null into v_status, v_error, v_ended from public.studio_jobs x where x.id = q.studio_job_id;
      elsif q.kind = 'video' and q.video_job_id is not null then
        select x.status, x.error_message, x.status = 'done' and x.content_item_id is null into v_status, v_error, v_ended from public.video_jobs x where x.id = q.video_job_id;
      else
        select x.status, x.error_message, x.status = 'done' and x.content_item_id is null into v_status, v_error, v_ended from public.carousel_jobs x where x.id = q.carousel_job_id;
      end if;

      begin
        if v_status is null then
          raise exception 'The work on this post was deleted.' using errcode = 'P0001';
        elsif v_status = 'failed' and v_go and q.tries = 0 and v_code in ('INTERNAL_ERROR', 'PROVIDER_ERROR', 'WORKER_LOST') then
          -- Not the person's doing, and nothing was charged: once more, from the step that failed.
          update public.plan_run_posts set tries = 1 where id = q.id;
          v_job := private.plan_run_step(q, r);
          if v_job is not null then return query select j.kind, j.id from public.jobs j where j.id = v_job;
          else update public.plan_run_posts set state = 'waiting', job_id = null where id = q.id;
          end if;
        elsif v_status = 'failed' then
          raise exception '%', coalesce(v_error, 'This post could not be made. Please try again.') using errcode = 'P0001';
        elsif v_status = 'done' and not (q.kind = 'video' and q.video_job_id is null) then
          -- Saving is free, so it happens even after a stop. Someone may have saved it by hand already.
          if v_ended then
            if q.kind = 'picture' then perform private.studio_to_content(q.studio_job_id, 0, r.created_by);
            elsif q.kind = 'video' then perform private.video_to_content(q.video_job_id, r.created_by);
            else perform private.carousel_to_content(q.carousel_job_id, r.created_by);
            end if;
          end if;
          update public.plan_run_posts set state = 'done', job_id = null, error_message = null, finished_at = clock_timestamp() where id = q.id;
        elsif v_status in ('drafting', 'generating', 'rendering') then
          null; -- someone is working on it in its studio
        elsif v_go then
          v_job := private.plan_run_step(q, r);
          if v_job is not null then return query select j.kind, j.id from public.jobs j where j.id = v_job; end if;
        elsif r.status = 'stopped' then
          -- Back in line, with what it has so far. Carry on picks it up from there.
          update public.plan_run_posts set state = 'waiting', job_id = null where id = q.id;
        end if;
      exception when sqlstate 'P0001' then
        update public.plan_run_posts set state = 'failed', job_id = null, error_message = left(sqlerrm, 1000), finished_at = clock_timestamp() where id = q.id;
      end;
    end loop;

    -- ---- posts whose turn it is ----
    if v_go then
      for q in
        select x.* from public.plan_run_posts x join public.plan_posts p on p.id = x.plan_post_id
        where x.run_id = r.id and x.state = 'waiting' and x.make_on <= current_date
        order by p.scheduled_date nulls last, p.position, x.id
      loop
        select count(*), coalesce(sum(x.credits), 0) into v_making, v_held from public.plan_run_posts x where x.run_id = r.id and x.state = 'making';
        exit when v_making >= c_at_once;

        select p.scheduled_date into v_day from public.plan_posts p where p.id = q.plan_post_id;
        if v_day < current_date then
          update public.plan_run_posts set state = 'failed', error_message = 'Its day passed before it could be made. Nothing was charged.', finished_at = clock_timestamp() where id = q.id;
          continue;
        end if;
        -- Someone made it, or began it, in the meantime: theirs stands.
        if q.studio_job_id is null and q.carousel_job_id is null and private.plan_post_begun(q.plan_post_id) then
          delete from public.plan_run_posts where id = q.id;
          continue;
        end if;

        select coalesce(sum(l.amount), 0) into v_balance from public.credit_ledger l where l.org_id = r.org_id;
        if v_balance < q.credits + v_held then
          -- With posts still under way the balance is not final: look again when they finish.
          if v_making = 0 then
            v_reason := 'Your credits ran out. Add credits, then press Carry on. The posts made so far are kept.';
          end if;
          exit;
        end if;

        begin
          v_job := private.plan_run_step(q, r);
          if v_job is null then continue; end if;
          return query select j.kind, j.id from public.jobs j where j.id = v_job;
        exception when sqlstate 'P0001' then
          update public.plan_run_posts set state = 'failed', job_id = null, error_message = left(sqlerrm, 1000), finished_at = clock_timestamp() where id = q.id;
        end;
      end loop;
    end if;

    -- ---- where the run stands now, and telling the person once ----
    if v_reason is not null then
      update public.plan_runs set status = 'stopped', stop_reason = v_reason where id = r.id;
    elsif r.status = 'running' and not exists (select 1 from public.plan_run_posts x where x.run_id = r.id and x.state in ('waiting', 'making')) then
      update public.plan_runs set status = 'done' where id = r.id;
    end if;

    if not exists (select 1 from public.plan_run_posts x where x.run_id = r.id and (x.state = 'making' or (v_reason is null and v_go and x.state = 'waiting' and x.make_on <= current_date))) then
      select count(*) filter (where x.state = 'done'), count(*) filter (where x.state = 'failed') into v_done, v_bad
        from public.plan_run_posts x where x.run_id = r.id and x.finished_at > r.told_at;
      if v_done + v_bad > 0 or v_reason is not null then
        select x.error_message into v_why from public.plan_run_posts x where x.run_id = r.id and x.state = 'failed' and x.finished_at > r.told_at order by x.finished_at limit 1;
        perform private.notify_user(r.org_id, r.created_by, 'plan_posts_made',
          case when v_done = 1 then '1 post is ready to check' when v_done > 1 then v_done || ' posts are ready to check'
               when v_reason is not null then 'Making your posts has stopped' when v_bad = 1 then 'A post could not be made' else 'Your posts could not be made' end,
          btrim(concat_ws(' ', v_reason,
            case when v_bad = 1 then '1 post could not be made: ' || v_why when v_bad > 1 then v_bad || ' posts could not be made. The first: ' || v_why end,
            case when v_done > 0 then 'Nothing is published until someone approves it.' end)),
          case when v_done > 0 and v_reason is null and v_bad = 0 then '/review' else '/strategy/' || r.strategy_id end);
        update public.plan_runs set told_at = clock_timestamp() where id = r.id;
      end if;
    end if;
  end loop;
end;
$$;

alter function private.carousel_to_content(uuid, uuid) owner to postgres;
alter function private.video_to_content(uuid, uuid) owner to postgres;
alter function private.plan_run_step(public.plan_run_posts, public.plan_runs) owner to postgres;
alter function public.start_plan_run(uuid, uuid, uuid, text, text, jsonb) owner to postgres;
alter function public.set_plan_run(uuid, uuid, uuid, boolean) owner to postgres;
alter function public.plan_run_next(uuid, uuid) owner to postgres;
revoke all on function private.carousel_to_content(uuid, uuid), private.video_to_content(uuid, uuid), private.plan_run_step(public.plan_run_posts, public.plan_runs) from public, anon, authenticated;
revoke all on function public.start_plan_run(uuid, uuid, uuid, text, text, jsonb), public.set_plan_run(uuid, uuid, uuid, boolean), public.plan_run_next(uuid, uuid) from public, anon, authenticated;
grant execute on function public.start_plan_run(uuid, uuid, uuid, text, text, jsonb), public.set_plan_run(uuid, uuid, uuid, boolean), public.plan_run_next(uuid, uuid) to service_role;
