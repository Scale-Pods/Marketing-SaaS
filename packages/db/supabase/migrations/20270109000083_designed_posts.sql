-- ==============================================================================
-- Migration: 20270109000083_designed_posts.sql
-- Purpose:   Designed posts: the picture model draws the artwork, and the headline, points and logo are set on top.
-- Adds:      studio_jobs.design; start_studio_design (change the words or layout, free); two picture models' prices
-- Changes:   private.create_step notes the chosen layout on the picture job
-- ==============================================================================

alter table public.studio_jobs add column design jsonb check (design is null or jsonb_typeof(design) = 'object');

insert into public.ai_cost_table (model, provider, capability, unit, usd_per_unit) values
  ('gemini-nano-banana-3', 'google', 'image', 'per_image', 0.034),
  ('gemini-3-pro-image', 'google', 'image', 'per_image', 0.135)
on conflict (model) do nothing;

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
      -- a designed post: the layout is chosen now, its words are written with the post
      if d.settings->>'design' in ('headline', 'picture', 'list') then
        update public.studio_jobs set design = jsonb_build_object('layout', d.settings->>'design') where id = v_row;
      end if;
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

create function public.start_studio_design(p_org uuid, p_user uuid, p_row uuid, p_design jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.studio_jobs%rowtype;
  v_job uuid;
begin
  if not exists (select 1 from public.organizations o where o.id = p_org and o.status = 'active') then
    raise exception 'This workspace is not active.' using errcode = 'P0001';
  end if;
  select * into s from public.studio_jobs x where x.id = p_row and x.org_id = p_org for update;
  if s.id is null or s.design is null or jsonb_array_length(s.outputs) = 0 then
    raise exception 'That picture has no words to change.' using errcode = 'P0001';
  end if;
  if s.status <> 'done' then
    raise exception 'This is still being worked on. Wait for it to finish.' using errcode = 'P0001';
  end if;
  if p_design is null or jsonb_typeof(p_design) <> 'object' or coalesce(p_design->>'headline', '') = '' then
    raise exception 'The picture needs a headline.' using errcode = 'P0001';
  end if;

  insert into public.jobs (org_id, brand_id, kind, status, input_ref, created_by)
  values (p_org, s.brand_id, 'studio.generate', 'queued', jsonb_build_object('studio_job_id', s.id, 'compose', true), p_user)
  returning id into v_job;
  update public.studio_jobs set design = p_design, status = 'generating', job_id = v_job, error_message = null, unsaved = true where id = s.id;
  return v_job;
end;
$$;
revoke all on function public.start_studio_design(uuid, uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.start_studio_design(uuid, uuid, uuid, jsonb) to service_role;
