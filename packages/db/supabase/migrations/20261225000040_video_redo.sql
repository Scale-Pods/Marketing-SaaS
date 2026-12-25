-- ==============================================================================
-- Migration: 20261225000040_video_redo.sql
-- Adds: redoing ONE part of a finished AI clips video: a single shot, the voiceover or the music.
--
--   * start_video_job (video.generate) takes redo_shot (the shot's number) or redo_audio ('voice' | 'music'). Only that
--     part is opened up, in the same transaction that checks the USD 5 limit and claims the video. The old file is kept
--     aside as previous_clip_path / previous_voice_path / previous_music_path.
--   * If the run then fails for ANY reason (the service refused, the queue was down, the worker died), the old take is put
--     back by a trigger, so a redo can never leave a hole in a video that was complete.
-- ==============================================================================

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
  v_shots jsonb;
  v_audio jsonb;
  v_redo_shot int;
  v_redo_audio text;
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

  v_shots := v.shots;
  v_audio := v.audio;
  v_redo_shot := (v_input->>'redo_shot')::int;
  v_redo_audio := v_input->>'redo_audio';

  if v_redo_shot is not null or v_redo_audio is not null then
    if exists (select 1 from jsonb_array_elements(v.shots) s where s->>'status' is distinct from 'done') then
      raise exception 'Make the whole video first, then redo one part of it.' using errcode = 'P0001';
    end if;
  end if;

  if v_redo_shot is not null then
    if not exists (select 1 from jsonb_array_elements(v.shots) s where (s->>'idx')::int = v_redo_shot and coalesce(s->>'clip_path', '') <> '') then
      raise exception 'That shot was not found.' using errcode = 'P0001';
    end if;
    select jsonb_agg(
        case when (t.s->>'idx')::int = v_redo_shot
          then t.s || jsonb_build_object('status', 'pending', 'previous_clip_path', t.s->>'clip_path', 'clip_path', null, 'error', null)
          else t.s end
        order by t.ord)
      into v_shots
      from jsonb_array_elements(v.shots) with ordinality as t(s, ord);
  end if;

  if v_redo_audio is not null then
    if v_redo_audio = 'voice' then
      if not v.voiceover or coalesce(v.voice_script, '') = '' or coalesce(v.audio->>'voice_path', '') = '' then
        raise exception 'This video has no voiceover to record again.' using errcode = 'P0001';
      end if;
    elsif v_redo_audio = 'music' then
      if not v.music or coalesce(v.audio->>'music_path', '') = '' then
        raise exception 'This video has no music to make again.' using errcode = 'P0001';
      end if;
    else
      raise exception 'Only a shot, the voiceover or the music can be redone.' using errcode = 'P0001';
    end if;
    v_audio := (v.audio - (v_redo_audio || '_path'))
      || jsonb_build_object('previous_' || v_redo_audio || '_path', v.audio->>(v_redo_audio || '_path'));
  end if;

  insert into public.jobs (org_id, brand_id, kind, status, input_ref, created_by)
  values (p_org, p_brand, p_kind, 'queued', jsonb_build_object('video_job_id', v.id), p_user) returning id into v_job;
  update public.video_jobs set status = 'generating', job_id = v_job, error_message = null, estimated_usd = v_estimate, shots = v_shots, audio = v_audio,
    progress = jsonb_build_object('done', (select count(*) from jsonb_array_elements(v_shots) s where s->>'status' = 'done'), 'total', jsonb_array_length(v_shots), 'stage', 'queued')
  where id = v.id;
  return query select v_job, v.id;
end;
$$;

-- ------------------------------------------------------------------------------
-- A run that fails puts back whatever it was replacing. A trigger, so every way of failing is covered.
-- ------------------------------------------------------------------------------
create or replace function private.restore_video_takes()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_kept boolean := false;
  v_part text;
begin
  if exists (select 1 from jsonb_array_elements(new.shots) s where s->>'previous_clip_path' is not null and s->>'status' is distinct from 'done') then
    select jsonb_agg(
        case when t.s->>'previous_clip_path' is not null and t.s->>'status' is distinct from 'done'
          then (t.s - 'previous_clip_path') || jsonb_build_object('status', 'done', 'clip_path', t.s->>'previous_clip_path', 'error', null)
          else t.s end
        order by t.ord)
      into new.shots
      from jsonb_array_elements(new.shots) with ordinality as t(s, ord);
    v_kept := true;
  end if;

  foreach v_part in array array['voice', 'music'] loop
    if new.audio->>('previous_' || v_part || '_path') is not null and new.audio->>(v_part || '_path') is null then
      new.audio := (new.audio - ('previous_' || v_part || '_path'))
        || jsonb_build_object(v_part || '_path', new.audio->>('previous_' || v_part || '_path'));
      v_kept := true;
    end if;
  end loop;

  if v_kept then
    new.error_message := left('The new take could not be made, so your old one was kept. Press Try again to rebuild the video for free. ' || coalesce(new.error_message, ''), 1000);
  end if;
  return new;
end;
$$;

create trigger trg_video_jobs_restore_takes before update on public.video_jobs
  for each row when (old.status = 'generating' and new.status = 'failed')
  execute function private.restore_video_takes();

alter function public.start_video_job(text, uuid, uuid, uuid, jsonb) owner to postgres;
revoke all on function public.start_video_job(text, uuid, uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.start_video_job(text, uuid, uuid, uuid, jsonb) to service_role;
revoke all on function private.restore_video_takes() from public, anon, authenticated;
