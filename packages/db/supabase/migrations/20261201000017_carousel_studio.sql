-- ==============================================================================
-- Migration: 20261201000017_carousel_studio.sql
-- Phase:     P07b (Carousel Studio: branded slide renderer)
-- Adds:      carousel_jobs; start_carousel_job (server only); save_carousel_to_content (members with edit access);
--            rescue_stuck_jobs also fails carousel rows whose worker died.
--
-- Flow: carousel.outline (AI drafts the slides, about 1 credit) -> the customer edits -> carousel.render (no AI,
-- no credits: headless browser + ffmpeg in the worker) -> PNG set, PDF, optional MP4 per slide -> R2 -> content item.
-- Rendering is CPU work, so a workspace may have at most 2 renders running at once (checked here, not in the browser).
-- ==============================================================================

create table public.carousel_jobs (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  brand_id uuid not null references public.brands(id) on delete cascade,
  job_id uuid references public.jobs(id) on delete set null,
  status text not null default 'drafting' check (status in ('drafting', 'draft_ready', 'rendering', 'done', 'failed')),
  source_kind text not null default 'topic' check (source_kind in ('topic', 'trend', 'strategy')),
  source_ref jsonb not null default '{}'::jsonb check (jsonb_typeof(source_ref) = 'object' and pg_column_size(source_ref) <= 2000),
  topic text not null check (length(topic) between 1 and 1000),
  platform text not null check (platform in ('instagram', 'linkedin', 'facebook', 'x', 'youtube')),
  aspect_ratio text not null default '4:5' check (aspect_ratio in ('4:5', '1:1')),
  slide_count int not null default 6 check (slide_count between 3 and 10),
  -- the slides (see packages/shared/src/carousel.ts). Editable before rendering.
  outline jsonb not null default '[]'::jsonb check (jsonb_typeof(outline) = 'array' and jsonb_array_length(outline) <= 10 and pg_column_size(outline) <= 60000),
  -- the post text: {"body", "hashtags": []}
  copy jsonb not null default '{}'::jsonb check (jsonb_typeof(copy) = 'object' and pg_column_size(copy) <= 20000),
  exports text[] not null default '{png}' check (exports <@ array['png', 'pdf', 'mp4']::text[] and 'png' = any (exports)),
  -- {"slides": [{"idx", "png_path", "thumb_path", "mp4_path"}], "pdf_path"}
  outputs jsonb not null default '{}'::jsonb check (jsonb_typeof(outputs) = 'object' and pg_column_size(outputs) <= 40000),
  -- {"done", "total", "stage"} while rendering
  progress jsonb not null default '{}'::jsonb check (jsonb_typeof(progress) = 'object' and pg_column_size(progress) <= 2000),
  content_item_id uuid references public.content_items(id) on delete set null,
  error_message text check (error_message is null or length(error_message) <= 1000),
  cost_credits int not null default 0 check (cost_credits >= 0),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index idx_carousel_jobs_org_brand on public.carousel_jobs (org_id, brand_id, created_at desc);
create index idx_carousel_jobs_org_job on public.carousel_jobs (org_id, job_id);
create index idx_carousel_jobs_org_rendering on public.carousel_jobs (org_id) where status = 'rendering';

alter table public.content_items add column carousel_job_id uuid references public.carousel_jobs(id) on delete set null;

create trigger trg_carousel_jobs_updated_at before update on public.carousel_jobs
  for each row execute function private.set_updated_at();
create trigger trg_carousel_jobs_immutable_org before update on public.carousel_jobs
  for each row execute function private.prevent_org_id_change();
create trigger trg_carousel_jobs_immutable_brand before update on public.carousel_jobs
  for each row execute function private.prevent_brand_id_change();

alter table public.carousel_jobs enable row level security;
create policy carousel_jobs_select on public.carousel_jobs for select to authenticated using (private.is_member(org_id));
create policy carousel_jobs_insert on public.carousel_jobs for insert to authenticated with check (false);
create policy carousel_jobs_update on public.carousel_jobs for update to authenticated using (false);
create policy carousel_jobs_delete on public.carousel_jobs for delete to authenticated
  using (private.has_role(org_id, array['owner', 'admin']::public.org_role[]));
revoke all on public.carousel_jobs from public, anon, authenticated;
grant select, delete on public.carousel_jobs to authenticated;

-- ------------------------------------------------------------------------------
-- start_carousel_job (server only)
--   carousel.outline -> new carousel row in 'drafting'
--   carousel.render  -> existing row moves to 'rendering' (one at a time per row, at most 2 per workspace)
-- ------------------------------------------------------------------------------
create or replace function public.start_carousel_job(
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
  v_source text;
  v_ref jsonb := '{}'::jsonb;
  v_count int;
  v_exports text[];
  c public.carousel_jobs%rowtype;
begin
  if p_kind not in ('carousel.outline', 'carousel.render') then
    raise exception 'Unknown job kind.' using errcode = 'P0001';
  end if;
  select o.status into v_status from public.organizations o where o.id = p_org;
  if v_status is distinct from 'active' then
    raise exception 'This workspace is not active.' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.brands b where b.id = p_brand and b.org_id = p_org) then
    raise exception 'That brand does not belong to this workspace.' using errcode = 'P0001';
  end if;

  if p_kind = 'carousel.outline' then
    v_source := coalesce(v_input->>'source_kind', 'topic');
    v_count := coalesce((v_input->>'slide_count')::int, 6);
    if v_count not between 3 and 10 then
      raise exception 'A carousel has 3 to 10 slides.' using errcode = 'P0001';
    end if;
    if v_source = 'trend' then
      if not exists (select 1 from public.trend_signals s where s.id = (v_input->>'signal_id')::uuid and s.org_id = p_org and s.brand_id = p_brand) then
        raise exception 'That trend does not belong to this brand.' using errcode = 'P0001';
      end if;
      v_ref := jsonb_build_object('signal_id', v_input->>'signal_id');
    elsif v_source = 'strategy' then
      if not exists (select 1 from public.strategies s where s.id = (v_input->>'strategy_id')::uuid and s.org_id = p_org and s.brand_id = p_brand and s.status in ('completed', 'approved')) then
        raise exception 'That strategy was not found or is not ready.' using errcode = 'P0001';
      end if;
      v_ref := jsonb_build_object('strategy_id', v_input->>'strategy_id', 'calendar_index', coalesce((v_input->>'calendar_index')::int, 0));
    elsif v_source <> 'topic' then
      raise exception 'Unknown source.' using errcode = 'P0001';
    end if;

    insert into public.jobs (org_id, brand_id, kind, status, input_ref, created_by)
    values (p_org, p_brand, p_kind, 'queued', v_input, p_user) returning id into v_job;
    insert into public.carousel_jobs (org_id, brand_id, job_id, status, source_kind, source_ref, topic, platform, aspect_ratio, slide_count, created_by)
    values (p_org, p_brand, v_job, 'drafting', v_source, v_ref, left(coalesce(v_input->>'topic', ''), 1000), v_input->>'platform',
      coalesce(v_input->>'aspect_ratio', '4:5'), v_count, p_user)
    returning id into v_row;
    return query select v_job, v_row;
    return;
  end if;

  -- carousel.render
  select * into c from public.carousel_jobs x where x.id = (v_input->>'carousel_job_id')::uuid for update;
  if c.id is null or c.org_id <> p_org or c.brand_id <> p_brand then
    raise exception 'That carousel was not found.' using errcode = 'P0001';
  end if;
  if c.status in ('drafting', 'rendering') then
    raise exception 'This carousel is still being worked on. Wait for it to finish.' using errcode = 'P0001';
  end if;
  if jsonb_array_length(c.outline) < 3 then
    raise exception 'There are no slides yet. Write the outline first.' using errcode = 'P0001';
  end if;
  -- serialize per workspace, then count renders in flight
  perform 1 from public.organizations o where o.id = p_org for update;
  select count(*) into v_count from public.carousel_jobs x where x.org_id = p_org and x.status = 'rendering';
  if v_count >= 2 then
    raise exception 'Two carousels are already rendering in this workspace. Try again when one finishes.' using errcode = 'P0001';
  end if;
  select coalesce(array_agg(distinct e), '{}') into v_exports from jsonb_array_elements_text(coalesce(v_input->'exports', '["png"]'::jsonb)) e;
  if not (v_exports <@ array['png', 'pdf', 'mp4']::text[]) then
    raise exception 'Unknown export type.' using errcode = 'P0001';
  end if;
  if not ('png' = any (v_exports)) then
    v_exports := v_exports || 'png'::text;
  end if;

  insert into public.jobs (org_id, brand_id, kind, status, input_ref, created_by)
  values (p_org, p_brand, p_kind, 'queued', jsonb_build_object('carousel_job_id', c.id), p_user) returning id into v_job;
  update public.carousel_jobs set status = 'rendering', job_id = v_job, exports = v_exports, error_message = null,
    progress = jsonb_build_object('done', 0, 'total', jsonb_array_length(c.outline), 'stage', 'queued')
  where id = c.id;
  return query select v_job, c.id;
end;
$$;

-- ------------------------------------------------------------------------------
-- save_carousel_to_content (members with edit access to Carousel Studio): a rendered carousel becomes a ready
-- content item with its slide images in order. The PDF and MP4 paths travel in metadata. Saving again updates it.
-- ------------------------------------------------------------------------------
create or replace function public.save_carousel_to_content(p_carousel uuid)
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
  if c.id is null or not private.is_member(c.org_id) or private.feature_level(c.org_id, 'carousel_studio') < 2 then
    raise exception 'You do not have access to this carousel.' using errcode = '42501';
  end if;
  if c.status <> 'done' or jsonb_array_length(coalesce(c.outputs->'slides', '[]'::jsonb)) = 0 then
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
    values (c.org_id, c.brand_id, 'carousel', 'ready', c.platform, v_title, left(coalesce(c.copy->>'body', ''), 10000), v_tags, v_meta, c.id, auth.uid())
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
      case when c.aspect_ratio = '1:1' then 1080 else 1080 end, case when c.aspect_ratio = '1:1' then 1080 else 1350 end);
    v_pos := v_pos + 1;
  end loop;
  return v_item;
end;
$$;

-- ------------------------------------------------------------------------------
-- rescue_stuck_jobs: also fails carousel rows whose job's worker died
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

    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;

alter function public.start_carousel_job(text, uuid, uuid, uuid, jsonb) owner to postgres;
alter function public.save_carousel_to_content(uuid) owner to postgres;
revoke all on function public.start_carousel_job(text, uuid, uuid, uuid, jsonb) from public, anon, authenticated;
revoke all on function public.save_carousel_to_content(uuid) from public, anon;
grant execute on function public.start_carousel_job(text, uuid, uuid, uuid, jsonb) to service_role;
grant execute on function public.save_carousel_to_content(uuid) to authenticated;
