-- ==============================================================================
-- Migration: 20270104000077_create_box.sql
-- Purpose:   The Create screen: say what you want, pick one of three ideas, get a finished post for every platform.
-- Adds:      create_drafts (what was asked, the ideas, and the post made from one of them);
--            start_create_ideas, start_create_post, create_next; studio_jobs.reference_use
-- Changes:   private.take_job_look (also takes what an attached picture is for),
--            public.rescue_stuck_jobs (ideas that were being thought of when the worker died)
-- The posts themselves are made by the studios' own steps, so their rules, prices and limits apply unchanged.
-- ==============================================================================

-- What the attached picture is: the look to copy, or the thing to show in the new picture.
alter table public.studio_jobs add column reference_use text not null default 'look' check (reference_use in ('look', 'show'));

create table public.create_drafts (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  brand_id uuid not null references public.brands(id) on delete cascade,
  -- thinking: the ideas are being written. ready: pick one. making: the picked one is being made.
  status text not null default 'thinking' check (status in ('thinking', 'ready', 'making', 'done', 'failed')),
  -- what the person asked for, and what they said after seeing ideas
  ask text not null check (length(btrim(ask)) between 1 and 4000),
  notes jsonb not null default '[]'::jsonb check (jsonb_typeof(notes) = 'array' and jsonb_array_length(notes) <= 6 and pg_column_size(notes) <= 16000),
  source_kind text not null default 'topic' check (source_kind in ('topic', 'trend', 'strategy', 'post')),
  signal_id uuid references public.trend_signals(id) on delete set null,
  plan_post_id uuid references public.plan_posts(id) on delete set null,
  source_post_id uuid references public.scheduled_posts(id) on delete set null,
  -- the first one is the main one
  platforms text[] not null check (cardinality(platforms) between 1 and 4 and platforms <@ array['instagram', 'linkedin', 'facebook', 'x']),
  -- what may be suggested: what this person may make
  formats text[] not null check (cardinality(formats) between 1 and 2 and formats <@ array['picture', 'slides']),
  -- 'brand' = the look of this brand; 'own' = as described in look_text; otherwise a look from the gallery or a saved one
  style_id text not null default 'brand' check (style_id ~ '^[a-z0-9-]{1,60}$'),
  look_text text check (length(look_text) <= 600),
  file_path text check (file_path is null or (length(file_path) <= 500 and file_path like 'org/' || org_id::text || '/%' and position('..' in file_path) = 0)),
  file_name text check (length(file_name) <= 200),
  file_kind text check (file_kind in ('picture', 'pdf')),
  file_use text not null default 'show' check (file_use in ('look', 'show')),
  check ((file_path is null) = (file_kind is null)),
  -- [{"format": "picture" or "slides", "title", "what", "opening", "look", "slides"}]
  ideas jsonb not null default '[]'::jsonb check (jsonb_typeof(ideas) = 'array' and jsonb_array_length(ideas) <= 3 and pg_column_size(ideas) <= 20000),
  -- {"text", "answers": []}: the one thing worth knowing, if there is one
  question jsonb check (question is null or (jsonb_typeof(question) = 'object' and pg_column_size(question) <= 2000)),
  -- what the attached file says that the post needs
  material text check (length(material) <= 3000),
  picked int check (picked between 0 and 2),
  -- {"model", "aspect_ratio", "variant_count", "also"}: chosen when the idea was picked
  settings jsonb not null default '{}'::jsonb check (jsonb_typeof(settings) = 'object' and pg_column_size(settings) <= 2000),
  studio_job_id uuid references public.studio_jobs(id) on delete set null,
  carousel_job_id uuid references public.carousel_jobs(id) on delete set null,
  -- the step under way, and when it was last handed to the queue
  job_id uuid references public.jobs(id) on delete set null,
  sent_at timestamptz,
  tries int not null default 0 check (tries between 0 and 9),
  error_message text check (length(error_message) <= 1000),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index idx_create_drafts_org on public.create_drafts (org_id, brand_id, created_at desc);
create index idx_create_drafts_making on public.create_drafts (id) where status = 'making';
create index idx_create_drafts_job on public.create_drafts (job_id) where job_id is not null;
create index idx_create_drafts_studio on public.create_drafts (studio_job_id) where studio_job_id is not null;
create index idx_create_drafts_carousel on public.create_drafts (carousel_job_id) where carousel_job_id is not null;
create index idx_create_drafts_signal on public.create_drafts (signal_id) where signal_id is not null;
create index idx_create_drafts_plan_post on public.create_drafts (plan_post_id) where plan_post_id is not null;
create index idx_create_drafts_source_post on public.create_drafts (source_post_id) where source_post_id is not null;

create trigger trg_create_drafts_updated_at before update on public.create_drafts
  for each row execute function private.set_updated_at();
create trigger trg_create_drafts_immutable_org before update on public.create_drafts
  for each row execute function private.prevent_org_id_change();
create trigger trg_create_drafts_immutable_brand before update on public.create_drafts
  for each row execute function private.prevent_brand_id_change();

-- Members read; only the server writes, like the studios' own work.
alter table public.create_drafts enable row level security;
create policy create_drafts_select on public.create_drafts for select to authenticated using (private.is_member(org_id));
create policy create_drafts_insert on public.create_drafts for insert to authenticated with check (false);
create policy create_drafts_update on public.create_drafts for update to authenticated using (false);
create policy create_drafts_delete on public.create_drafts for delete to authenticated using (false);
revoke all on public.create_drafts from anon, authenticated;
grant select on public.create_drafts to authenticated;
grant all on public.create_drafts to service_role;

-- ------------------------------------------------------------------------------
-- What the attached picture is for travels with the job, like the described look
-- ------------------------------------------------------------------------------
create or replace function private.take_job_look()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_text text;
  v_use text;
begin
  select left(btrim(coalesce(j.input_ref->>'look_text', '')), 600), j.input_ref->>'reference_use' into v_text, v_use from public.jobs j where j.id = new.job_id and j.org_id = new.org_id;
  if v_use is not null then new.reference_use := v_use; end if;
  if new.style_id = 'own' and coalesce(v_text, '') <> '' then new.look := jsonb_build_object('text', v_text); end if;
  return new;
end;
$$;

-- ------------------------------------------------------------------------------
-- A draft's twin, for when the first one already has a post: that post stays, and this is a new one
-- ------------------------------------------------------------------------------
create function private.copy_create_draft(d public.create_drafts, p_user uuid)
returns uuid
language sql
security definer
set search_path = ''
as $$
  insert into public.create_drafts (org_id, brand_id, status, ask, notes, source_kind, signal_id, plan_post_id, source_post_id, platforms, formats, style_id, look_text,
    file_path, file_name, file_kind, file_use, ideas, question, material, created_by)
  values (d.org_id, d.brand_id, 'ready', d.ask, d.notes, d.source_kind, d.signal_id, d.plan_post_id, d.source_post_id, d.platforms, d.formats, d.style_id, d.look_text,
    d.file_path, d.file_name, d.file_kind, d.file_use, d.ideas, d.question, d.material, p_user)
  returning id;
$$;

-- ------------------------------------------------------------------------------
-- Three ideas: for a new request, or again for one that is there ({"draft_id", "note"?})
-- ------------------------------------------------------------------------------
create function public.start_create_ideas(p_org uuid, p_brand uuid, p_user uuid, p_input jsonb)
returns table (job_id uuid, row_id uuid)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  d public.create_drafts%rowtype;
  v_status text;
  v_row uuid;
  v_job uuid;
  v_note text := left(btrim(coalesce(p_input->>'note', '')), 1000);
  v_source text := coalesce(p_input->>'source_kind', 'topic');
  v_path text := nullif(p_input->>'file_path', '');
  v_kind text;
  v_platforms text[];
  v_formats text[];
begin
  select o.status into v_status from public.organizations o where o.id = p_org;
  if v_status is distinct from 'active' then
    raise exception 'This workspace is not active.' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.brands b where b.id = p_brand and b.org_id = p_org) then
    raise exception 'That brand does not belong to this workspace.' using errcode = 'P0001';
  end if;

  if p_input ? 'draft_id' then
    select * into d from public.create_drafts x where x.id = (p_input->>'draft_id')::uuid and x.org_id = p_org and x.brand_id = p_brand for update;
    if d.id is null then
      raise exception 'That was not found. Start again with what you want to post.' using errcode = 'P0001';
    end if;
    if d.status = 'thinking' then
      raise exception 'The ideas are still being written. Wait for them to appear.' using errcode = 'P0001';
    end if;
    if v_note <> '' and jsonb_array_length(d.notes) >= 6 then
      raise exception 'That is a lot of changes for one idea. Start again with a new sentence.' using errcode = 'P0001';
    end if;
    v_row := case when d.picked is null then d.id else private.copy_create_draft(d, p_user) end;
  else
    if length(btrim(coalesce(p_input->>'ask', ''))) not between 1 and 4000 then
      raise exception 'Say what you want to post, in up to 4,000 characters.' using errcode = 'P0001';
    end if;
    if v_source not in ('topic', 'trend', 'strategy', 'post') then
      raise exception 'Unknown source.' using errcode = 'P0001';
    end if;
    if v_source = 'trend' and not exists (select 1 from public.trend_signals s where s.id = (p_input->>'signal_id')::uuid and s.org_id = p_org and s.brand_id = p_brand) then
      raise exception 'That trend does not belong to this brand.' using errcode = 'P0001';
    end if;
    if v_source = 'strategy' and not exists (select 1 from public.plan_posts p join public.strategies s on s.id = p.strategy_id
        where p.id = (p_input->>'plan_post_id')::uuid and p.org_id = p_org and p.brand_id = p_brand and s.status in ('completed', 'approved')) then
      raise exception 'That planned post is no longer in the plan.' using errcode = 'P0001';
    end if;
    if v_source = 'post' and not exists (select 1 from public.scheduled_posts p where p.id = (p_input->>'post_id')::uuid and p.org_id = p_org and p.brand_id = p_brand) then
      raise exception 'That post does not belong to this brand.' using errcode = 'P0001';
    end if;
    if v_path is not null then
      select case m.kind when 'reference-image' then 'picture' when 'pdf' then 'pdf' end into v_kind from public.media_assets m where m.path = v_path and m.org_id = p_org;
      if v_kind is null then
        raise exception 'That file was not found in this workspace.' using errcode = 'P0001';
      end if;
    end if;
    select array_agg(t.x order by t.n) into v_platforms from jsonb_array_elements_text(coalesce(p_input->'platforms', '[]'::jsonb)) with ordinality as t(x, n);
    select array_agg(t.x order by t.n) into v_formats from jsonb_array_elements_text(coalesce(p_input->'formats', '[]'::jsonb)) with ordinality as t(x, n);
    if coalesce(cardinality(v_platforms), 0) not between 1 and 4 or not (v_platforms <@ array['instagram', 'linkedin', 'facebook', 'x'])
       or (select count(distinct x) from unnest(v_platforms) x) <> cardinality(v_platforms) then
      raise exception 'Choose each platform once.' using errcode = 'P0001';
    end if;
    if coalesce(cardinality(v_formats), 0) not between 1 and 2 or not (v_formats <@ array['picture', 'slides']) then
      raise exception 'There is nothing you may make here.' using errcode = 'P0001';
    end if;

    insert into public.create_drafts (org_id, brand_id, ask, source_kind, signal_id, plan_post_id, source_post_id, platforms, formats, style_id, look_text, file_path, file_name, file_kind, file_use, created_by)
    values (p_org, p_brand, btrim(p_input->>'ask'), v_source,
      case when v_source = 'trend' then (p_input->>'signal_id')::uuid end,
      case when v_source = 'strategy' then (p_input->>'plan_post_id')::uuid end,
      case when v_source = 'post' then (p_input->>'post_id')::uuid end,
      v_platforms, v_formats, coalesce(nullif(p_input->>'style_id', ''), 'brand'), left(nullif(btrim(p_input->>'look_text'), ''), 600),
      v_path, left(nullif(p_input->>'file_name', ''), 200), v_kind, coalesce(nullif(p_input->>'file_use', ''), 'show'), p_user)
    returning id into v_row;
  end if;

  insert into public.jobs (org_id, brand_id, kind, status, input_ref, created_by)
  values (p_org, p_brand, 'create.ideas', 'queued', jsonb_build_object('draft_id', v_row), p_user) returning id into v_job;
  update public.create_drafts x set status = 'thinking', job_id = v_job, error_message = null,
    notes = case when v_note = '' then x.notes else x.notes || to_jsonb(v_note) end
  where x.id = v_row;
  return query select v_job, v_row;
end;
$$;

-- ------------------------------------------------------------------------------
-- From a picked idea to a finished post
-- ------------------------------------------------------------------------------

-- The next step of a draft that is being made. Returns the job it started, or null when there is nothing to start now.
-- Raises P0001 with a readable reason when it is refused.
create function private.create_step(d public.create_drafts)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_idea jsonb := d.ideas->d.picked;
  s public.studio_jobs%rowtype;
  c public.carousel_jobs%rowtype;
  p public.plan_posts%rowtype;
  v_input jsonb;
  v_job uuid;
  v_row uuid;
begin
  select * into s from public.studio_jobs x where x.id = d.studio_job_id;
  select * into c from public.carousel_jobs x where x.id = d.carousel_job_id;
  if s.status in ('drafting', 'generating', 'done') or c.status in ('drafting', 'rendering', 'done') then
    return null; -- being worked on, or finished: nothing to pay for again
  end if;

  v_input := jsonb_build_object('topic', left(coalesce(nullif(v_idea->>'title', ''), d.ask), 1000), 'platform', d.platforms[1], 'also', coalesce(d.settings->'also', '[]'::jsonb), 'source_kind', 'topic');
  select * into p from public.plan_posts x where x.id = d.plan_post_id;
  if p.id is not null then
    v_input := v_input || jsonb_build_object('source_kind', 'strategy', 'strategy_id', p.strategy_id, 'calendar_index', p.position, 'plan_post_id', p.id);
  elsif d.signal_id is not null then
    v_input := v_input || jsonb_build_object('source_kind', 'trend', 'signal_id', d.signal_id);
  end if;

  if v_idea->>'format' = 'picture' then
    if s.id is not null and coalesce(s.image_prompt, '') <> '' then
      select x.job_id into v_job from public.start_studio_job('studio.generate', d.org_id, d.brand_id, d.created_by, jsonb_build_object('studio_job_id', s.id)) x;
      update public.create_drafts set job_id = v_job, sent_at = now() where id = d.id;
    else
      select x.job_id, x.row_id into v_job, v_row from public.start_studio_job('studio.brief', d.org_id, d.brand_id, d.created_by, v_input || jsonb_strip_nulls(jsonb_build_object(
        'style_id', case when d.style_id = 'brand' then 'own' else d.style_id end,
        -- the brand's look is described with the idea, so each of the three can differ
        'look_text', case d.style_id when 'brand' then v_idea->>'look' when 'own' then d.look_text end,
        'model', d.settings->'model', 'aspect_ratio', d.settings->'aspect_ratio', 'variant_count', coalesce(d.settings->'variant_count', '1'::jsonb),
        'reference_media_path', case when d.file_kind = 'picture' then d.file_path end, 'reference_use', case when d.file_kind = 'picture' then d.file_use end))) x;
      update public.create_drafts set job_id = v_job, sent_at = now(), studio_job_id = v_row where id = d.id;
    end if;
    return v_job;
  end if;

  if c.id is null or jsonb_array_length(c.outline) < 3 then
    select x.job_id, x.row_id into v_job, v_row from public.start_carousel_job('carousel.outline', d.org_id, d.brand_id, d.created_by,
      v_input || jsonb_build_object('aspect_ratio', '4:5', 'slide_count', coalesce(d.settings->'slide_count', v_idea->'slides', '5'::jsonb))) x;
    update public.create_drafts set job_id = v_job, sent_at = now(), carousel_job_id = v_row where id = d.id;
  else
    -- Two at a time in a workspace; the next one waits its turn.
    if (select count(*) from public.carousel_jobs x where x.org_id = d.org_id and x.status = 'rendering') >= 2 then return null; end if;
    select x.job_id into v_job from public.start_carousel_job('carousel.render', d.org_id, d.brand_id, d.created_by, jsonb_build_object('carousel_job_id', c.id, 'exports', '["png", "pdf"]'::jsonb)) x;
    update public.create_drafts set job_id = v_job, sent_at = now() where id = d.id;
  end if;
  return v_job;
end;
$$;

-- Picks an idea and starts on it. The same idea after a failure carries on from the step that failed. An idea from a
-- draft that already has a post becomes a post of its own.
create function public.start_create_post(p_org uuid, p_user uuid, p_draft uuid, p_idea int, p_settings jsonb)
returns table (kind text, job_id uuid, row_id uuid)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  d public.create_drafts%rowtype;
  v_job uuid;
  v_id uuid;
begin
  select * into d from public.create_drafts x where x.id = p_draft and x.org_id = p_org for update;
  if d.id is null then
    raise exception 'That was not found. Start again with what you want to post.' using errcode = 'P0001';
  end if;
  if p_idea is null or p_idea < 0 or p_idea >= jsonb_array_length(d.ideas) then
    raise exception 'Choose one of the ideas.' using errcode = 'P0001';
  end if;
  if d.status = 'thinking' then
    raise exception 'The ideas are still being written. Wait for them to appear.' using errcode = 'P0001';
  end if;
  if d.status = 'making' and d.picked = p_idea then
    raise exception 'This one is already being made.' using errcode = 'P0001';
  end if;

  v_id := case when d.picked is null or (d.status = 'failed' and d.picked = p_idea) then d.id else private.copy_create_draft(d, p_user) end;
  update public.create_drafts x set status = 'making', picked = p_idea, settings = coalesce(p_settings, '{}'::jsonb), tries = 0, error_message = null, job_id = null, created_by = p_user
  where x.id = v_id returning * into d;
  v_job := private.create_step(d);
  return query select j.kind, j.id, v_id from public.jobs j where j.id = v_job union all select null, null, v_id where v_job is null;
end;
$$;

-- Moves every post being made (or the one a finished job belongs to) to its next step, and returns the jobs to queue.
create function public.create_next(p_job uuid default null)
returns table (kind text, job_id uuid)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  d public.create_drafts%rowtype;
  v_status text;
  v_error text;
  v_code text;
  v_job uuid;
begin
  for d in
    select x.* from public.create_drafts x where x.status = 'making' and (p_job is null or x.job_id = p_job) order by x.id for update skip locked
  loop
    v_code := null; v_status := null; v_error := null;
    select j.status, j.error_code into v_status, v_code from public.jobs j where j.id = d.job_id;
    if v_status in ('queued', 'running') then
      -- Handed over long ago and never picked up: the queue lost it. A second copy does no harm, a job is claimed once.
      if v_status = 'queued' and d.sent_at < now() - interval '10 minutes' then
        update public.create_drafts set sent_at = now() where id = d.id;
        return query select j.kind, j.id from public.jobs j where j.id = d.job_id;
      end if;
      continue;
    end if;

    v_status := null;
    if d.ideas->d.picked->>'format' = 'picture' then
      select x.status, x.error_message into v_status, v_error from public.studio_jobs x where x.id = d.studio_job_id;
    else
      select x.status, x.error_message into v_status, v_error from public.carousel_jobs x where x.id = d.carousel_job_id;
    end if;

    begin
      if v_status is null then
        raise exception 'The work on this post was deleted.' using errcode = 'P0001';
      elsif v_status = 'done' then
        update public.create_drafts set status = 'done', job_id = null, error_message = null where id = d.id;
      elsif v_status = 'failed' and d.tries = 0 and v_code in ('INTERNAL_ERROR', 'PROVIDER_ERROR', 'WORKER_LOST') then
        -- Not the person's doing, and nothing was charged: once more, from the step that failed.
        update public.create_drafts set tries = 1 where id = d.id;
        v_job := private.create_step(d);
        return query select j.kind, j.id from public.jobs j where j.id = v_job;
      elsif v_status = 'failed' then
        raise exception '%', coalesce(v_error, 'This post could not be made. Please try again.') using errcode = 'P0001';
      elsif v_status = 'draft_ready' then
        v_job := private.create_step(d);
        return query select j.kind, j.id from public.jobs j where j.id = v_job;
      end if; -- otherwise someone is working on it in its studio
    exception when sqlstate 'P0001' then
      update public.create_drafts set status = 'failed', job_id = null, error_message = left(sqlerrm, 1000) where id = d.id;
    end;
  end loop;
end;
$$;

revoke all on function private.take_job_look(), private.copy_create_draft(public.create_drafts, uuid), private.create_step(public.create_drafts) from public, anon, authenticated;
revoke all on function public.start_create_ideas(uuid, uuid, uuid, jsonb), public.start_create_post(uuid, uuid, uuid, int, jsonb), public.create_next(uuid) from public, anon, authenticated;
grant execute on function public.start_create_ideas(uuid, uuid, uuid, jsonb), public.start_create_post(uuid, uuid, uuid, int, jsonb), public.create_next(uuid) to service_role;

-- ------------------------------------------------------------------------------
-- A worker that died while thinking of ideas: as before, and now these too. Earlier ideas stay on the screen.
-- ------------------------------------------------------------------------------
create or replace function public.rescue_stuck_jobs(p_minutes int default 10)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
  v_count int := 0;
  v_msg constant text := 'The worker stopped responding before this finished. Anything already completed was kept and any reserved credits were returned. Please try again.';
begin
  for r in
    select id, org_id from public.jobs
    where status = 'running'
      and coalesce(heartbeat_at, started_at, created_at) < now() - make_interval(mins => p_minutes)
    for update skip locked
  loop
    update public.jobs
      set status = 'failed',
          error_code = 'WORKER_LOST',
          error_message = 'The worker stopped responding while running this job. Any reserved credits were returned. Please try again.',
          finished_at = now()
      where id = r.id and status = 'running';
    perform public.credits_release(r.org_id, r.id);

    update public.intelligence_reports set status = 'failed', error_message = v_msg
      where job_id = r.id and status in ('pending', 'processing');
    update public.trend_runs set status = 'failed', error_message = v_msg, finished_at = now()
      where job_id = r.id and status in ('pending', 'running');
    update public.strategies set status = 'failed', error_detail = v_msg
      where job_id = r.id and status = 'processing';
    update public.trend_watch_runs set status = 'failed', error_message = v_msg, finished_at = now()
      where job_id = r.id and status = 'running';
    update public.studio_jobs set status = 'failed', error_message = v_msg
      where job_id = r.id and status in ('drafting', 'generating');
    update public.carousel_jobs set status = 'failed', error_message = v_msg
      where job_id = r.id and status in ('drafting', 'rendering');
    update public.video_jobs set status = 'failed', error_message = v_msg
      where job_id = r.id and status in ('drafting', 'generating');
    update public.create_drafts set status = case when jsonb_array_length(ideas) > 0 then 'ready' else 'failed' end, error_message = v_msg
      where job_id = r.id and status = 'thinking';

    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;
