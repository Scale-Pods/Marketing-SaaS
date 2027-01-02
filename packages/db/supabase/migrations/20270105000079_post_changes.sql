-- ==============================================================================
-- Migration: 20270105000079_post_changes.sql
-- Purpose:   Change a finished post by saying what to change, with earlier versions kept.
-- Adds:      studio_jobs.history, carousel_jobs.history; unsaved on both (changed since it was last saved); start_post_change
-- Changes:   public.rescue_stuck_jobs (a change, or another picture, whose worker died leaves the post as it was)
-- ==============================================================================

-- [{"copy", "versions", "outline"?, "note", "at"}]: earlier versions of the words, the newest last
alter table public.studio_jobs add column history jsonb not null default '[]'::jsonb
  check (jsonb_typeof(history) = 'array' and jsonb_array_length(history) <= 10 and pg_column_size(history) <= 300000);
alter table public.carousel_jobs add column history jsonb not null default '[]'::jsonb
  check (jsonb_typeof(history) = 'array' and jsonb_array_length(history) <= 10 and pg_column_size(history) <= 500000);

-- Changed since it was last saved to Creative Review: the screen says so until it is saved again.
alter table public.studio_jobs add column unsaved boolean not null default false;
alter table public.carousel_jobs add column unsaved boolean not null default false;

-- ------------------------------------------------------------------------------
-- One change to a finished post: new words (studio.revise, carousel.revise) or one more picture made from an existing
-- one (studio.generate). The row is claimed, so a second click while it works pays for nothing.
-- ------------------------------------------------------------------------------
create function public.start_post_change(p_kind text, p_org uuid, p_user uuid, p_row uuid, p_note text, p_from int default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_status text;
  v_note text := left(btrim(coalesce(p_note, '')), 300);
  v_input jsonb;
  v_job uuid;
  s public.studio_jobs%rowtype;
  c public.carousel_jobs%rowtype;
begin
  if p_kind not in ('studio.revise', 'studio.generate', 'carousel.revise') then
    raise exception 'Unknown job kind.' using errcode = 'P0001';
  end if;
  select o.status into v_status from public.organizations o where o.id = p_org;
  if v_status is distinct from 'active' then
    raise exception 'This workspace is not active.' using errcode = 'P0001';
  end if;
  if v_note = '' then
    raise exception 'Say what should change.' using errcode = 'P0001';
  end if;

  if p_kind = 'carousel.revise' then
    select * into c from public.carousel_jobs x where x.id = p_row and x.org_id = p_org for update;
    if c.id is null then
      raise exception 'That carousel was not found.' using errcode = 'P0001';
    end if;
    if c.status in ('drafting', 'rendering') then
      raise exception 'This is still being worked on. Wait for it to finish.' using errcode = 'P0001';
    end if;
    if jsonb_array_length(c.outline) < 3 then
      raise exception 'There are no slides to change yet.' using errcode = 'P0001';
    end if;
    v_input := jsonb_build_object('carousel_job_id', c.id, 'change', jsonb_build_object('note', v_note, 'was', c.status));
    insert into public.jobs (org_id, brand_id, kind, status, input_ref, created_by)
    values (p_org, c.brand_id, p_kind, 'queued', v_input, p_user) returning id into v_job;
    update public.carousel_jobs set status = 'drafting', job_id = v_job, error_message = null where id = c.id;
    return v_job;
  end if;

  select * into s from public.studio_jobs x where x.id = p_row and x.org_id = p_org for update;
  if s.id is null then
    raise exception 'That studio job was not found.' using errcode = 'P0001';
  end if;
  if s.status in ('drafting', 'generating') then
    raise exception 'This is still being worked on. Wait for it to finish.' using errcode = 'P0001';
  end if;
  -- only a finished post is changed this way: before that, its brief is edited
  if s.status <> 'done' then
    raise exception 'There is no finished post to change yet.' using errcode = 'P0001';
  end if;
  if p_kind = 'studio.generate' then
    if s.post_type <> 'single' then
      raise exception 'Redo the slide you want changed.' using errcode = 'P0001';
    end if;
    if p_from is null or p_from < 0 or p_from >= jsonb_array_length(s.outputs) then
      raise exception 'Choose the picture to change.' using errcode = 'P0001';
    end if;
  end if;

  v_input := jsonb_build_object('studio_job_id', s.id, 'change', jsonb_strip_nulls(jsonb_build_object('note', v_note, 'was', s.status, 'from', p_from)));
  insert into public.jobs (org_id, brand_id, kind, status, input_ref, created_by)
  values (p_org, s.brand_id, p_kind, 'queued', v_input, p_user) returning id into v_job;
  update public.studio_jobs set status = case when p_kind = 'studio.generate' then 'generating' else 'drafting' end, job_id = v_job, error_message = null where id = s.id;
  return v_job;
end;
$$;
revoke all on function public.start_post_change(text, uuid, uuid, uuid, text, int) from public, anon, authenticated;
grant execute on function public.start_post_change(text, uuid, uuid, uuid, text, int) to service_role;

-- ------------------------------------------------------------------------------
-- A worker that died while changing a post: the post stays as it was. Everything else as before.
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
    select id, org_id, input_ref from public.jobs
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

    -- first, so the lines below find nothing left to fail
    if r.input_ref ? 'change' then
      update public.studio_jobs set status = 'done', error_message = v_msg
        where job_id = r.id and status in ('drafting', 'generating');
      update public.carousel_jobs set status = 'done', error_message = v_msg
        where job_id = r.id and status = 'drafting';
    end if;

    -- a post that already has pictures keeps them when another one could not be made
    update public.studio_jobs set status = 'done', error_message = v_msg
      where job_id = r.id and status = 'generating' and jsonb_array_length(outputs) > 0;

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
