-- ==============================================================================
-- Migration: 20261202000018_video_studio.sql
-- Phase:     P07c (Video Studio)
-- Adds:      video_jobs; start_video_job (server only, enforces the per-video spend ceiling and concurrency);
--            save_video_to_content (members with edit access); rescue_stuck_jobs covers video rows;
--            video model prices (per second, by resolution) and audio prices in ai_cost_table.
--
-- Two ways to make a video (video_jobs.mode):
--   motion : the slides of a carousel, animated and joined into one video. No AI, no credits.
--   clips  : AI video clips (Veo), one per shot. Metered, with a hard ceiling per video (USD 5).
--
-- Rules enforced HERE (not only in the screen):
--   * Money already spent on a video (cost_usd, of shots finished in earlier runs) plus the estimate of a new run can
--     never exceed the ceiling. A run is refused before any job exists.
--   * A workspace may have at most 2 videos being made at once.
--   * Finished shots are never made (or paid for) twice: a new run only covers shots that are not 'done'.
-- ==============================================================================

create table public.video_jobs (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  brand_id uuid not null references public.brands(id) on delete cascade,
  job_id uuid references public.jobs(id) on delete set null,
  status text not null default 'drafting' check (status in ('drafting', 'draft_ready', 'generating', 'done', 'failed')),
  mode text not null check (mode in ('motion', 'clips')),
  video_type text not null default 'problem-fix' check (video_type ~ '^[a-z0-9-]{1,60}$'),
  topic text not null check (length(topic) between 1 and 1000),
  platform text not null check (platform in ('instagram', 'linkedin', 'facebook', 'x', 'youtube')),
  aspect_ratio text not null default '9:16' check (aspect_ratio in ('9:16', '16:9', '4:5', '1:1')),
  engine text check (engine is null or engine in ('veo-3.1-lite', 'veo-3.1-fast', 'veo-3.1-standard')),
  resolution text check (resolution is null or resolution in ('720p', '1080p', '4k')),
  -- motion mode: the carousel whose slides become the video
  carousel_job_id uuid references public.carousel_jobs(id) on delete set null,
  -- clips mode: [{"idx", "seconds", "prompt", "negative", "on_screen_text", "status", "clip_path", "cost_usd", "error"}]
  shots jsonb not null default '[]'::jsonb check (jsonb_typeof(shots) = 'array' and jsonb_array_length(shots) <= 6 and pg_column_size(shots) <= 100000),
  copy jsonb not null default '{}'::jsonb check (jsonb_typeof(copy) = 'object' and pg_column_size(copy) <= 20000),
  voiceover boolean not null default false,
  voice_id text check (voice_id is null or voice_id ~ '^[A-Za-z]{2,30}$'),
  voice_script text check (voice_script is null or length(voice_script) <= 1500),
  music boolean not null default false,
  music_prompt text check (music_prompt is null or length(music_prompt) <= 300),
  -- {"voice_path", "music_path", "cost_usd"}
  audio jsonb not null default '{}'::jsonb check (jsonb_typeof(audio) = 'object' and pg_column_size(audio) <= 4000),
  -- {"video_path", "thumb_path", "seconds", "width", "height"}
  outputs jsonb not null default '{}'::jsonb check (jsonb_typeof(outputs) = 'object' and pg_column_size(outputs) <= 8000),
  -- {"done", "total", "stage"}
  progress jsonb not null default '{}'::jsonb check (jsonb_typeof(progress) = 'object' and pg_column_size(progress) <= 4000),
  -- what this run is expected to cost (shown to the customer first) and what the whole video has really cost so far
  estimated_usd numeric(10, 4) not null default 0 check (estimated_usd >= 0),
  cost_usd numeric(10, 4) not null default 0 check (cost_usd >= 0),
  cost_credits int not null default 0 check (cost_credits >= 0),
  content_item_id uuid references public.content_items(id) on delete set null,
  error_message text check (error_message is null or length(error_message) <= 1000),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (mode = 'motion' or (engine is not null and resolution is not null))
);
create index idx_video_jobs_org_brand on public.video_jobs (org_id, brand_id, created_at desc);
create index idx_video_jobs_org_job on public.video_jobs (org_id, job_id);
create index idx_video_jobs_org_generating on public.video_jobs (org_id) where status = 'generating';

alter table public.content_items add column video_job_id uuid references public.video_jobs(id) on delete set null;

create trigger trg_video_jobs_updated_at before update on public.video_jobs
  for each row execute function private.set_updated_at();
create trigger trg_video_jobs_immutable_org before update on public.video_jobs
  for each row execute function private.prevent_org_id_change();
create trigger trg_video_jobs_immutable_brand before update on public.video_jobs
  for each row execute function private.prevent_brand_id_change();

alter table public.video_jobs enable row level security;
create policy video_jobs_select on public.video_jobs for select to authenticated using (private.is_member(org_id));
create policy video_jobs_insert on public.video_jobs for insert to authenticated with check (false);
create policy video_jobs_update on public.video_jobs for update to authenticated using (false);
create policy video_jobs_delete on public.video_jobs for delete to authenticated
  using (private.has_role(org_id, array['owner', 'admin']::public.org_role[]));
revoke all on public.video_jobs from public, anon, authenticated;
grant select, delete on public.video_jobs to authenticated;

-- ------------------------------------------------------------------------------
-- start_video_job (server only)
--   video.storyboard : new clips-mode row in 'drafting' (the AI writes the shots)
--   video.generate   : existing clips row -> 'generating'. Refuses a run that would take the whole video over the ceiling.
--   video.motion     : new motion-mode row (from a carousel) straight to 'generating'. Free.
-- p_input.estimate_usd is the server's price for THIS run; the database adds what the video has already cost.
-- ------------------------------------------------------------------------------
create or replace function public.start_video_job(
  p_kind text, p_org uuid, p_brand uuid, p_user uuid, p_input jsonb default '{}'::jsonb
) returns table (job_id uuid, row_id uuid)
language plpgsql
security definer
set search_path = ''
as $$
declare
  c_ceiling constant numeric := 5;
  v_status text;
  v_job uuid;
  v_row uuid;
  v_input jsonb := coalesce(p_input, '{}'::jsonb);
  v_source text;
  v_estimate numeric;
  v_running int;
  v_car public.carousel_jobs%rowtype;
  v public.video_jobs%rowtype;
begin
  if p_kind not in ('video.storyboard', 'video.generate', 'video.motion') then
    raise exception 'Unknown job kind.' using errcode = 'P0001';
  end if;
  select o.status into v_status from public.organizations o where o.id = p_org;
  if v_status is distinct from 'active' then
    raise exception 'This workspace is not active.' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.brands b where b.id = p_brand and b.org_id = p_org) then
    raise exception 'That brand does not belong to this workspace.' using errcode = 'P0001';
  end if;

  if p_kind = 'video.storyboard' then
    v_estimate := coalesce((v_input->>'estimate_usd')::numeric, 0);
    if v_estimate > c_ceiling then
      raise exception 'This video would cost more than the USD 5 limit for one video.' using errcode = 'P0001';
    end if;
    v_source := coalesce(v_input->>'source_kind', 'topic');
    insert into public.jobs (org_id, brand_id, kind, status, input_ref, created_by)
    values (p_org, p_brand, p_kind, 'queued', v_input, p_user) returning id into v_job;
    insert into public.video_jobs (org_id, brand_id, job_id, status, mode, video_type, topic, platform, aspect_ratio, engine, resolution,
      voiceover, voice_id, music, estimated_usd, created_by)
    values (p_org, p_brand, v_job, 'drafting', 'clips', v_input->>'video_type', left(coalesce(v_input->>'topic', ''), 1000), v_input->>'platform',
      coalesce(v_input->>'aspect_ratio', '9:16'), v_input->>'engine', v_input->>'resolution',
      coalesce((v_input->>'voiceover')::boolean, false), nullif(v_input->>'voice_id', ''), coalesce((v_input->>'music')::boolean, false), v_estimate, p_user)
    returning id into v_row;
    return query select v_job, v_row;
    return;
  end if;

  select count(*) into v_running from public.video_jobs x where x.org_id = p_org and x.status = 'generating';
  if v_running >= 2 then
    raise exception 'Two videos are already being made in this workspace. Try again when one finishes.' using errcode = 'P0001';
  end if;

  if p_kind = 'video.motion' then
    select * into v_car from public.carousel_jobs x where x.id = (v_input->>'carousel_job_id')::uuid;
    if v_car.id is null or v_car.org_id <> p_org or v_car.brand_id <> p_brand then
      raise exception 'That carousel was not found.' using errcode = 'P0001';
    end if;
    if v_car.status not in ('draft_ready', 'done') or jsonb_array_length(v_car.outline) < 3 then
      raise exception 'The carousel needs its slides written first.' using errcode = 'P0001';
    end if;
    insert into public.jobs (org_id, brand_id, kind, status, input_ref, created_by)
    values (p_org, p_brand, p_kind, 'queued', jsonb_build_object('carousel_job_id', v_car.id), p_user) returning id into v_job;
    insert into public.video_jobs (org_id, brand_id, job_id, status, mode, video_type, topic, platform, aspect_ratio, carousel_job_id,
      voiceover, voice_id, voice_script, music, music_prompt, progress, created_by)
    values (p_org, p_brand, v_job, 'generating', 'motion', 'motion-graphics', left(v_car.topic, 1000), v_car.platform,
      case when v_car.aspect_ratio = '1:1' then '1:1' else '4:5' end, v_car.id,
      coalesce((v_input->>'voiceover')::boolean, false), nullif(v_input->>'voice_id', ''), left(v_input->>'voice_script', 1500),
      coalesce((v_input->>'music')::boolean, false), left(v_input->>'music_prompt', 300),
      jsonb_build_object('done', 0, 'total', jsonb_array_length(v_car.outline), 'stage', 'queued'), p_user)
    returning id into v_row;
    return query select v_job, v_row;
    return;
  end if;

  -- video.generate
  select * into v from public.video_jobs x where x.id = (v_input->>'video_job_id')::uuid for update;
  if v.id is null or v.org_id <> p_org or v.brand_id <> p_brand or v.mode <> 'clips' then
    raise exception 'That video was not found.' using errcode = 'P0001';
  end if;
  if v.status in ('drafting', 'generating') then
    raise exception 'This video is still being worked on. Wait for it to finish.' using errcode = 'P0001';
  end if;
  if jsonb_array_length(v.shots) < 1 then
    raise exception 'There are no shots yet. Write the storyboard first.' using errcode = 'P0001';
  end if;
  v_estimate := coalesce((v_input->>'estimate_usd')::numeric, 0);
  if v_estimate < 0 or v.cost_usd + v_estimate > c_ceiling then
    raise exception 'This would take the video over the USD 5 limit for one video (already spent: USD %). Shorten the video or use a cheaper engine.', round(v.cost_usd, 2) using errcode = 'P0001';
  end if;

  insert into public.jobs (org_id, brand_id, kind, status, input_ref, created_by)
  values (p_org, p_brand, p_kind, 'queued', jsonb_build_object('video_job_id', v.id), p_user) returning id into v_job;
  update public.video_jobs set status = 'generating', job_id = v_job, error_message = null, estimated_usd = v_estimate,
    progress = jsonb_build_object('done', (select count(*) from jsonb_array_elements(v.shots) s where s->>'status' = 'done'), 'total', jsonb_array_length(v.shots), 'stage', 'queued')
  where id = v.id;
  return query select v_job, v.id;
end;
$$;

-- ------------------------------------------------------------------------------
-- save_video_to_content (members with edit access to Video Studio): a finished video becomes a ready content item.
-- ------------------------------------------------------------------------------
create or replace function public.save_video_to_content(p_video uuid)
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
  if v.id is null or not private.is_member(v.org_id) or private.feature_level(v.org_id, 'video_studio') < 2 then
    raise exception 'You do not have access to this video.' using errcode = '42501';
  end if;
  if v.status <> 'done' or coalesce(v.outputs->>'video_path', '') = '' then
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
      jsonb_build_object('aspect_ratio', v.aspect_ratio, 'mode', v.mode, 'seconds', v.outputs->'seconds'), v.id, auth.uid())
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

-- ------------------------------------------------------------------------------
-- rescue_stuck_jobs: also fails video rows whose job's worker died (finished shots and their cost are kept)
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

    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;

alter function public.start_video_job(text, uuid, uuid, uuid, jsonb) owner to postgres;
alter function public.save_video_to_content(uuid) owner to postgres;
revoke all on function public.start_video_job(text, uuid, uuid, uuid, jsonb) from public, anon, authenticated;
revoke all on function public.save_video_to_content(uuid) from public, anon;
grant execute on function public.start_video_job(text, uuid, uuid, uuid, jsonb) to service_role;
grant execute on function public.save_video_to_content(uuid) to authenticated;

-- ------------------------------------------------------------------------------
-- Prices (placeholders: check against Google's price page before launch).
-- Video: USD per second, one row per engine at each resolution it offers ("<engine>@<resolution>").
-- Audio: the voiceover is priced per 1k tokens (a fraction of a cent for a short script); music is a flat price per clip.
-- ------------------------------------------------------------------------------
insert into public.ai_cost_table (model, provider, capability, unit, usd_per_unit) values
  ('veo-3.1-lite@720p', 'google', 'video', 'per_second', 0.05),
  ('veo-3.1-lite@1080p', 'google', 'video', 'per_second', 0.08),
  ('veo-3.1-fast@720p', 'google', 'video', 'per_second', 0.10),
  ('veo-3.1-fast@1080p', 'google', 'video', 'per_second', 0.12),
  ('veo-3.1-fast@4k', 'google', 'video', 'per_second', 0.30),
  ('veo-3.1-standard@720p', 'google', 'video', 'per_second', 0.40),
  ('veo-3.1-standard@1080p', 'google', 'video', 'per_second', 0.40),
  ('veo-3.1-standard@4k', 'google', 'video', 'per_second', 0.60),
  ('gemini-2.5-flash-preview-tts', 'google', 'speech', 'per_1k_tokens', 0.01),
  ('lyria-3-clip-preview', 'google', 'music', 'per_clip', 0.04)
on conflict (model) do nothing;
