-- ==============================================================================
-- Migration: 20270106000080_create_video.sql
-- Purpose:   Videos from the Create screen: filmed scenes (written first, filmed on the person's yes) and moving slides.
-- Adds:      create_drafts.video_job_id
-- Changes:   create_drafts may name videos and YouTube; start_create_ideas, private.create_step, create_next
-- The videos themselves are made by Video Studio's own steps, so their prices, limits and access rules apply unchanged.
-- ==============================================================================

alter table public.create_drafts add column video_job_id uuid references public.video_jobs(id) on delete set null;
create index idx_create_drafts_video on public.create_drafts (video_job_id) where video_job_id is not null;

alter table public.create_drafts drop constraint create_drafts_platforms_check;
alter table public.create_drafts add constraint create_drafts_platforms_check
  check (cardinality(platforms) between 1 and 5 and platforms <@ array['instagram', 'linkedin', 'facebook', 'x', 'youtube']);
alter table public.create_drafts drop constraint create_drafts_formats_check;
alter table public.create_drafts add constraint create_drafts_formats_check
  check (cardinality(formats) between 1 and 2 and formats <@ array['picture', 'slides', 'video', 'motion']);

-- ------------------------------------------------------------------------------
-- Three ideas, as before, now also for videos
-- ------------------------------------------------------------------------------
create or replace function public.start_create_ideas(p_org uuid, p_brand uuid, p_user uuid, p_input jsonb)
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
    if coalesce(cardinality(v_platforms), 0) not between 1 and 5 or not (v_platforms <@ array['instagram', 'linkedin', 'facebook', 'x', 'youtube'])
       or (select count(distinct x) from unnest(v_platforms) x) <> cardinality(v_platforms) then
      raise exception 'Choose each platform once.' using errcode = 'P0001';
    end if;
    -- videos, or pictures and slides: one kind of request at a time
    if coalesce(cardinality(v_formats), 0) not between 1 and 2
       or not (v_formats <@ array['picture', 'slides'] or v_formats <@ array['video', 'motion']) then
      raise exception 'There is nothing you may make here.' using errcode = 'P0001';
    end if;
    if 'youtube' = any (v_platforms) and not (v_formats <@ array['video', 'motion']) then
      raise exception 'YouTube takes videos only.' using errcode = 'P0001';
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
-- The next step of a draft that is being made, now also for videos
-- ------------------------------------------------------------------------------
create or replace function private.create_step(d public.create_drafts)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_idea jsonb := d.ideas->d.picked;
  s public.studio_jobs%rowtype;
  c public.carousel_jobs%rowtype;
  v public.video_jobs%rowtype;
  p public.plan_posts%rowtype;
  v_input jsonb;
  v_job uuid;
  v_row uuid;
begin
  select * into s from public.studio_jobs x where x.id = d.studio_job_id;
  select * into c from public.carousel_jobs x where x.id = d.carousel_job_id;
  select * into v from public.video_jobs x where x.id = d.video_job_id;
  if s.status in ('drafting', 'generating', 'done') or c.status in ('drafting', 'rendering', 'done')
     or v.status in ('drafting', 'generating', 'done') or (v.status = 'draft_ready' and v.mode = 'clips') then
    return null; -- being worked on, or finished: nothing to pay for again
  end if;

  v_input := jsonb_build_object('topic', left(coalesce(nullif(v_idea->>'title', ''), d.ask), 1000), 'platform', d.platforms[1], 'also', coalesce(d.settings->'also', '[]'::jsonb), 'source_kind', 'topic');
  select * into p from public.plan_posts x where x.id = d.plan_post_id;
  if p.id is not null then
    v_input := v_input || jsonb_build_object('source_kind', 'strategy', 'strategy_id', p.strategy_id, 'calendar_index', p.position, 'plan_post_id', p.id);
  elsif d.signal_id is not null then
    v_input := v_input || jsonb_build_object('source_kind', 'trend', 'signal_id', d.signal_id);
  end if;

  -- Filmed scenes: only the scenes are written here. Filming them is paid for on the person's own yes.
  if v_idea->>'format' = 'video' then
    select x.job_id, x.row_id into v_job, v_row from public.start_video_job('video.storyboard', d.org_id, d.brand_id, d.created_by,
      v_input || jsonb_strip_nulls(jsonb_build_object('video_type', coalesce(v_idea->>'videoType', 'ops-broll'), 'engine', 'gemini-omni-1.2-flash', 'resolution', '720p',
        'aspect_ratio', d.settings->'aspect_ratio', 'shot_count', d.settings->'scenes', 'seconds', d.settings->'seconds', 'voiceover', d.settings->'voiceover', 'music', d.settings->'music',
        'estimate_usd', d.settings->'estimate_usd'))) x;
    update public.create_drafts set job_id = v_job, sent_at = now(), video_job_id = v_row where id = d.id;
    return v_job;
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

  -- Moving slides: the slides are written, then made into a video straight away (free unless a voice or music was asked for).
  if v_idea->>'format' = 'motion' and c.id is not null and jsonb_array_length(c.outline) >= 3 then
    if (select count(*) from public.video_jobs x where x.org_id = d.org_id and x.status = 'generating') >= 2 then return null; end if;
    select x.job_id, x.row_id into v_job, v_row from public.start_video_job('video.motion', d.org_id, d.brand_id, d.created_by,
      jsonb_build_object('carousel_job_id', c.id, 'voiceover', coalesce(d.settings->'voiceover', 'false'::jsonb), 'voice_id', case when (d.settings->>'voiceover')::boolean then 'Charon' end,
        'music', coalesce(d.settings->'music', 'false'::jsonb))) x;
    -- the post's words go with the video, as they were written for the slides
    update public.video_jobs set copy = jsonb_strip_nulls(jsonb_build_object('title', left(coalesce(nullif(v_idea->>'title', ''), d.ask), 80), 'body', c.copy->'body', 'hashtags', c.copy->'hashtags')) where id = v_row;
    update public.create_drafts set job_id = v_job, sent_at = now(), video_job_id = v_row where id = d.id;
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

create or replace function public.create_next(p_job uuid default null)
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
  v_mode text;
  v_format text;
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

    v_status := null; v_mode := null;
    v_format := d.ideas->d.picked->>'format';
    if v_format in ('video', 'motion') and d.video_job_id is not null then
      select x.status, x.error_message, x.mode into v_status, v_error, v_mode from public.video_jobs x where x.id = d.video_job_id;
    elsif v_format = 'video' then
      v_status := null;
    elsif v_format = 'motion' then
      select x.status, x.error_message into v_status, v_error from public.carousel_jobs x where x.id = d.carousel_job_id;
      if v_status = 'done' then v_status := 'draft_ready'; end if; -- drawn in its studio: the video is still to be made
    elsif v_format = 'picture' then
      select x.status, x.error_message into v_status, v_error from public.studio_jobs x where x.id = d.studio_job_id;
    else
      select x.status, x.error_message into v_status, v_error from public.carousel_jobs x where x.id = d.carousel_job_id;
    end if;

    begin
      if v_status is null then
        raise exception 'The work on this post was deleted.' using errcode = 'P0001';
      elsif v_status = 'done' or (v_status = 'draft_ready' and v_mode = 'clips') then
        -- a filmed video stops at its scenes: filming them is the person's own yes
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
