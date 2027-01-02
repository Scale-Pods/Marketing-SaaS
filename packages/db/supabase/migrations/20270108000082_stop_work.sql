-- ==============================================================================
-- Migration: 20270108000082_stop_work.sql
-- Purpose:   Stop something that is being made: a post on the Create screen, or a video being filmed.
-- Adds:      jobs.stop_requested; stop_work
-- A job that has not started is cancelled at once. A running one is asked to stop: the worker checks between slides and
-- scenes. What was already made and paid for is kept.
-- ==============================================================================

alter table public.jobs add column stop_requested boolean not null default false;

create function public.stop_work(p_org uuid, p_draft uuid default null, p_video uuid default null)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  d public.create_drafts%rowtype;
  v public.video_jobs%rowtype;
  v_job uuid;
  v_msg constant text := 'You stopped this. Press Try again to carry on.';
begin
  if p_draft is not null then
    select * into d from public.create_drafts x where x.id = p_draft and x.org_id = p_org for update;
    if d.id is null or d.status not in ('thinking', 'making') then
      raise exception 'Nothing is being made there any more.' using errcode = 'P0001';
    end if;
    v_job := d.job_id;
    -- at once, so that no next step is started
    update public.create_drafts
      set status = case when d.status = 'thinking' and jsonb_array_length(d.ideas) > 0 then 'ready' else 'failed' end,
          job_id = null, error_message = v_msg
      where id = d.id;
  elsif p_video is not null then
    select * into v from public.video_jobs x where x.id = p_video and x.org_id = p_org for update;
    if v.id is null or v.status not in ('drafting', 'generating') then
      raise exception 'Nothing is being made there any more.' using errcode = 'P0001';
    end if;
    v_job := v.job_id;
  else
    raise exception 'Say what to stop.' using errcode = 'P0001';
  end if;
  if v_job is null then
    return 'stopped';
  end if;

  update public.jobs set stop_requested = true where id = v_job and org_id = p_org and status in ('queued', 'running');
  -- not running: it is cancelled, and anything held for another try is given back
  update public.jobs set status = 'canceled', error_code = 'STOPPED', error_message = v_msg, finished_at = now()
    where id = v_job and org_id = p_org and status = 'queued';
  if found then
    perform public.credits_release(p_org, v_job);
    update public.studio_jobs set status = 'failed', error_message = v_msg where job_id = v_job and org_id = p_org and status in ('drafting', 'generating');
    update public.carousel_jobs set status = 'failed', error_message = v_msg where job_id = v_job and org_id = p_org and status in ('drafting', 'rendering');
    update public.video_jobs set status = 'failed', error_message = v_msg where job_id = v_job and org_id = p_org and status in ('drafting', 'generating');
    return 'stopped';
  end if;
  return 'stopping';
end;
$$;
revoke all on function public.stop_work(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.stop_work(uuid, uuid, uuid) to service_role;
