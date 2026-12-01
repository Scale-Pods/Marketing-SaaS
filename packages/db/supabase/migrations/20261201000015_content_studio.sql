-- ==============================================================================
-- Migration: 20261201000015_content_studio.sql
-- Phase:     P07a (content engine and AI Studio), database part
-- Adds:      studio_jobs, content_items, content_item_media, style_presets (per-workspace overrides);
--            start_studio_job (job + studio row in ONE transaction, server only);
--            save_studio_to_content (turns a finished studio job into a content item, members with edit access);
--            rescue_stuck_jobs now also fails studio jobs whose worker died.
--
-- Rules
--  * Studio jobs and content items are written by the server only. Members read them.
--    Editing a prompt or copy goes through a server action that checks access, never a browser write.
--  * The built-in looks live in code (packages/shared/src/studio.ts) so their wording is versioned and reviewed.
--    style_presets only holds a workspace's own overrides.
--  * Every stored media path must sit under the workspace's own prefix: org/{org_id}/...
--  * A studio job can only have one generation running at a time (status 'generating' is claimed atomically).
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- Tables
-- ------------------------------------------------------------------------------
create table public.studio_jobs (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  brand_id uuid not null references public.brands(id) on delete cascade,
  -- the job currently working on this row (brief, then each generation)
  job_id uuid references public.jobs(id) on delete set null,
  status text not null default 'drafting' check (status in ('drafting', 'draft_ready', 'generating', 'done', 'failed')),
  post_type text not null default 'single' check (post_type in ('single', 'carousel')),
  source_kind text not null default 'topic' check (source_kind in ('topic', 'trend', 'strategy')),
  -- {"signal_id": ...} or {"strategy_id": ..., "calendar_index": n}
  source_ref jsonb not null default '{}'::jsonb check (jsonb_typeof(source_ref) = 'object' and pg_column_size(source_ref) <= 2000),
  topic text not null check (length(topic) between 1 and 1000),
  platform text not null check (platform in ('instagram', 'linkedin', 'facebook', 'x', 'youtube')),
  aspect_ratio text not null check (aspect_ratio in ('1:1', '4:5', '9:16', '16:9', '3:2', '2:3')),
  style_id text not null check (style_id ~ '^[a-z0-9-]{1,60}$'),
  model text not null check (length(model) between 1 and 80),
  variant_count int not null default 1 check (variant_count between 1 and 4),
  slide_count int check (slide_count is null or slide_count between 3 and 8),
  reference_media_path text check (reference_media_path is null or reference_media_path like 'org/' || org_id::text || '/%'),
  -- {"hook", "body", "hashtags": [], "cta"}
  copy jsonb not null default '{}'::jsonb check (jsonb_typeof(copy) = 'object' and pg_column_size(copy) <= 40000),
  subject text check (subject is null or length(subject) <= 2000),
  poster_line text check (poster_line is null or length(poster_line) <= 80),
  -- the full image prompt (subject + art direction). Editable before generating.
  image_prompt text check (image_prompt is null or length(image_prompt) <= 4000),
  -- carousel: [{"idx", "title", "caption", "subject", "image_prompt", "status", "error", "output": {...}}]
  slides jsonb not null default '[]'::jsonb check (jsonb_typeof(slides) = 'array' and jsonb_array_length(slides) <= 8 and pg_column_size(slides) <= 200000),
  -- single: [{"path", "raw_path", "thumb_path", "width", "height", "stamped"}]
  outputs jsonb not null default '[]'::jsonb check (jsonb_typeof(outputs) = 'array' and jsonb_array_length(outputs) <= 8 and pg_column_size(outputs) <= 40000),
  content_item_id uuid,
  error_message text check (error_message is null or length(error_message) <= 1000),
  cost_credits int not null default 0 check (cost_credits >= 0),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (post_type = 'single' or slide_count is not null)
);
create index idx_studio_jobs_org_brand on public.studio_jobs (org_id, brand_id, created_at desc);
create index idx_studio_jobs_org_job on public.studio_jobs (org_id, job_id);

create table public.content_items (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  brand_id uuid not null references public.brands(id) on delete cascade,
  type text not null check (type in ('image', 'carousel', 'caption', 'video')),
  status text not null default 'draft' check (status in ('draft', 'ready', 'in_review', 'approved', 'rejected', 'scheduled', 'published', 'archived')),
  platform text check (platform is null or platform in ('instagram', 'linkedin', 'facebook', 'x', 'youtube')),
  title text check (title is null or length(title) <= 300),
  body text check (body is null or length(body) <= 10000),
  hashtags text[] not null default '{}' check (cardinality(hashtags) <= 30),
  cta text check (cta is null or length(cta) <= 300),
  metadata jsonb not null default '{}'::jsonb check (jsonb_typeof(metadata) = 'object' and pg_column_size(metadata) <= 40000),
  studio_job_id uuid references public.studio_jobs(id) on delete set null,
  submitted_by uuid references auth.users(id) on delete set null,
  reviewer_id uuid references auth.users(id) on delete set null,
  revision_count int not null default 0 check (revision_count >= 0),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index idx_content_items_org_brand on public.content_items (org_id, brand_id, status, created_at desc);

alter table public.studio_jobs
  add constraint studio_jobs_content_item_fk foreign key (content_item_id) references public.content_items(id) on delete set null;

create table public.content_item_media (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  content_item_id uuid not null references public.content_items(id) on delete cascade,
  position int not null check (position between 0 and 19),
  kind text not null check (kind in ('image', 'video', 'pdf')),
  path text not null check (path like 'org/' || org_id::text || '/%' and length(path) <= 500),
  thumb_path text check (thumb_path is null or (thumb_path like 'org/' || org_id::text || '/%' and length(thumb_path) <= 500)),
  width int check (width is null or width between 1 and 10000),
  height int check (height is null or height between 1 and 10000),
  created_at timestamptz not null default now(),
  unique (content_item_id, position)
);
create index idx_content_item_media_org_item on public.content_item_media (org_id, content_item_id, position);

create table public.style_presets (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  style_key text not null check (style_key ~ '^[a-z0-9-]{1,60}$'),
  label text not null check (length(label) between 1 and 80),
  direction text not null check (length(direction) between 1 and 2000),
  avoid text not null default '' check (length(avoid) <= 1000),
  default_ratio text not null default '1:1' check (default_ratio in ('1:1', '4:5', '9:16', '16:9', '3:2', '2:3')),
  renders_text boolean not null default false,
  enabled boolean not null default true,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, style_key)
);
create index idx_style_presets_org on public.style_presets (org_id, style_key);

-- ------------------------------------------------------------------------------
-- Triggers (updated_at, immutable org/brand)
-- ------------------------------------------------------------------------------
create trigger trg_studio_jobs_updated_at before update on public.studio_jobs
  for each row execute function private.set_updated_at();
create trigger trg_studio_jobs_immutable_org before update on public.studio_jobs
  for each row execute function private.prevent_org_id_change();
create trigger trg_studio_jobs_immutable_brand before update on public.studio_jobs
  for each row execute function private.prevent_brand_id_change();
create trigger trg_content_items_updated_at before update on public.content_items
  for each row execute function private.set_updated_at();
create trigger trg_content_items_immutable_org before update on public.content_items
  for each row execute function private.prevent_org_id_change();
create trigger trg_content_items_immutable_brand before update on public.content_items
  for each row execute function private.prevent_brand_id_change();
create trigger trg_content_item_media_immutable_org before update on public.content_item_media
  for each row execute function private.prevent_org_id_change();
create trigger trg_style_presets_updated_at before update on public.style_presets
  for each row execute function private.set_updated_at();
create trigger trg_style_presets_immutable_org before update on public.style_presets
  for each row execute function private.prevent_org_id_change();

-- ------------------------------------------------------------------------------
-- RLS
-- ------------------------------------------------------------------------------
alter table public.studio_jobs enable row level security;
alter table public.content_items enable row level security;
alter table public.content_item_media enable row level security;
alter table public.style_presets enable row level security;

-- studio_jobs: members read; only the server writes; owners and admins may delete
create policy studio_jobs_select on public.studio_jobs for select to authenticated using (private.is_member(org_id));
create policy studio_jobs_insert on public.studio_jobs for insert to authenticated with check (false);
create policy studio_jobs_update on public.studio_jobs for update to authenticated using (false);
create policy studio_jobs_delete on public.studio_jobs for delete to authenticated
  using (private.has_role(org_id, array['owner', 'admin']::public.org_role[]));

-- content_items: members read; only the server writes (P08 adds the review flow); owners and admins may delete
create policy content_items_select on public.content_items for select to authenticated using (private.is_member(org_id));
create policy content_items_insert on public.content_items for insert to authenticated with check (false);
create policy content_items_update on public.content_items for update to authenticated using (false);
create policy content_items_delete on public.content_items for delete to authenticated
  using (private.has_role(org_id, array['owner', 'admin']::public.org_role[]));

-- content_item_media: members read; written with its item by the server
create policy content_item_media_select on public.content_item_media for select to authenticated using (private.is_member(org_id));
create policy content_item_media_insert on public.content_item_media for insert to authenticated with check (false);
create policy content_item_media_update on public.content_item_media for update to authenticated using (false);
create policy content_item_media_delete on public.content_item_media for delete to authenticated using (false);

-- style_presets: members read; owners and admins manage their workspace's own looks
create policy style_presets_select on public.style_presets for select to authenticated using (private.is_member(org_id));
create policy style_presets_insert on public.style_presets for insert to authenticated
  with check (private.has_role(org_id, array['owner', 'admin']::public.org_role[]));
create policy style_presets_update on public.style_presets for update to authenticated
  using (private.has_role(org_id, array['owner', 'admin']::public.org_role[]))
  with check (private.has_role(org_id, array['owner', 'admin']::public.org_role[]));
create policy style_presets_delete on public.style_presets for delete to authenticated
  using (private.has_role(org_id, array['owner', 'admin']::public.org_role[]));

revoke all on public.studio_jobs, public.content_items, public.content_item_media, public.style_presets from public, anon, authenticated;
grant select, delete on public.studio_jobs, public.content_items to authenticated;
grant select on public.content_item_media to authenticated;
grant select, insert, update, delete on public.style_presets to authenticated;

-- ------------------------------------------------------------------------------
-- start_studio_job (server only): creates the job and claims/creates the studio row in ONE transaction.
--   studio.brief    -> new studio row in 'drafting'
--   studio.generate -> existing studio row moves to 'generating' (refused if one is already running)
-- The app checks the model, style and ratio against the code registry; the database checks shape,
-- ownership and state, so a modified request cannot point at another workspace's data.
-- ------------------------------------------------------------------------------
create or replace function public.start_studio_job(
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
  v_post_type text;
  v_source text;
  v_ref jsonb := '{}'::jsonb;
  v_slides int;
  v_ref_path text;
  v_studio public.studio_jobs%rowtype;
  v_slide int;
begin
  if p_kind not in ('studio.brief', 'studio.generate') then
    raise exception 'Unknown job kind.' using errcode = 'P0001';
  end if;

  select o.status into v_status from public.organizations o where o.id = p_org;
  if v_status is distinct from 'active' then
    raise exception 'This workspace is not active.' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.brands b where b.id = p_brand and b.org_id = p_org) then
    raise exception 'That brand does not belong to this workspace.' using errcode = 'P0001';
  end if;

  if p_kind = 'studio.brief' then
    v_post_type := coalesce(v_input->>'post_type', 'single');
    v_source := coalesce(v_input->>'source_kind', 'topic');
    if v_post_type not in ('single', 'carousel') then
      raise exception 'Post type must be single or carousel.' using errcode = 'P0001';
    end if;
    if v_post_type = 'carousel' then
      v_slides := coalesce((v_input->>'slide_count')::int, 5);
      if v_slides not between 3 and 8 then
        raise exception 'A carousel has 3 to 8 slides.' using errcode = 'P0001';
      end if;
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
    v_ref_path := nullif(v_input->>'reference_media_path', '');
    if v_ref_path is not null and not exists (
      select 1 from public.media_assets m where m.path = v_ref_path and m.org_id = p_org and m.kind in ('reference-image', 'post-image', 'logo')
    ) then
      raise exception 'That reference image was not found in this workspace.' using errcode = 'P0001';
    end if;

    insert into public.jobs (org_id, brand_id, kind, status, input_ref, created_by)
    values (p_org, p_brand, p_kind, 'queued', v_input, p_user)
    returning id into v_job;

    insert into public.studio_jobs (org_id, brand_id, job_id, status, post_type, source_kind, source_ref, topic, platform,
      aspect_ratio, style_id, model, variant_count, slide_count, reference_media_path, created_by)
    values (p_org, p_brand, v_job, 'drafting', v_post_type, v_source, v_ref, left(coalesce(v_input->>'topic', ''), 1000),
      v_input->>'platform', v_input->>'aspect_ratio', v_input->>'style_id', v_input->>'model',
      case when v_post_type = 'carousel' then 1 else coalesce((v_input->>'variant_count')::int, 1) end,
      v_slides, v_ref_path, p_user)
    returning id into v_row;
    return query select v_job, v_row;
    return;
  end if;

  -- studio.generate: claim the studio row
  select * into v_studio from public.studio_jobs s where s.id = (v_input->>'studio_job_id')::uuid for update;
  if v_studio.id is null or v_studio.org_id <> p_org or v_studio.brand_id <> p_brand then
    raise exception 'That studio job was not found.' using errcode = 'P0001';
  end if;
  if v_studio.status in ('drafting', 'generating') then
    raise exception 'This is still being worked on. Wait for it to finish.' using errcode = 'P0001';
  end if;
  if v_studio.post_type = 'single' and coalesce(v_studio.image_prompt, '') = '' then
    raise exception 'There is no image prompt yet. Write the brief first.' using errcode = 'P0001';
  end if;
  if v_studio.post_type = 'carousel' and jsonb_array_length(v_studio.slides) = 0 then
    raise exception 'There are no slides yet. Write the brief first.' using errcode = 'P0001';
  end if;
  if v_input ? 'slide' then
    v_slide := (v_input->>'slide')::int;
    if v_studio.post_type <> 'carousel' or v_slide < 0 or v_slide >= jsonb_array_length(v_studio.slides) then
      raise exception 'That slide does not exist.' using errcode = 'P0001';
    end if;
  end if;

  insert into public.jobs (org_id, brand_id, kind, status, input_ref, created_by)
  values (p_org, p_brand, p_kind, 'queued', jsonb_build_object('studio_job_id', v_studio.id, 'slide', v_slide), p_user)
  returning id into v_job;
  update public.studio_jobs set status = 'generating', job_id = v_job, error_message = null where id = v_studio.id;
  return query select v_job, v_studio.id;
end;
$$;

-- ------------------------------------------------------------------------------
-- save_studio_to_content (members with edit access to the Studio): a finished studio job becomes a
-- content item in 'ready'. Single posts use the chosen variant; carousels use every finished slide in order.
-- Saving the same studio job again updates the same content item (no duplicates).
-- ------------------------------------------------------------------------------
create or replace function public.save_studio_to_content(p_studio uuid, p_variant int default 0)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.studio_jobs%rowtype;
  v_item uuid;
  v_out jsonb;
  v_pos int := 0;
  v_slide jsonb;
begin
  select * into s from public.studio_jobs where id = p_studio for update;
  if s.id is null or not private.is_member(s.org_id) or private.feature_level(s.org_id, 'studio') < 2 then
    raise exception 'You do not have access to this studio job.' using errcode = '42501';
  end if;
  if s.status <> 'done' then
    raise exception 'Only a finished studio job can be saved.' using errcode = 'P0001';
  end if;
  if s.post_type = 'single' and (p_variant is null or p_variant < 0 or p_variant >= jsonb_array_length(s.outputs)) then
    raise exception 'Choose one of the generated images.' using errcode = 'P0001';
  end if;
  if s.post_type = 'carousel' and not exists (select 1 from jsonb_array_elements(s.slides) x where x->'output'->>'path' is not null) then
    raise exception 'No slide has an image yet.' using errcode = 'P0001';
  end if;

  v_item := s.content_item_id;
  if v_item is null then
    insert into public.content_items (org_id, brand_id, type, status, platform, title, body, hashtags, cta, metadata, studio_job_id, created_by)
    values (s.org_id, s.brand_id, case when s.post_type = 'carousel' then 'carousel' else 'image' end, 'ready', s.platform,
      left(coalesce(s.copy->>'hook', s.topic), 300), left(coalesce(s.copy->>'body', ''), 10000),
      coalesce((select array_agg(left(h, 100)) from (select jsonb_array_elements_text(coalesce(s.copy->'hashtags', '[]'::jsonb)) h limit 30) t), '{}'),
      left(s.copy->>'cta', 300), jsonb_build_object('style_id', s.style_id, 'model', s.model, 'aspect_ratio', s.aspect_ratio), s.id, auth.uid())
    returning id into v_item;
    update public.studio_jobs set content_item_id = v_item where id = s.id;
  else
    update public.content_items set
      title = left(coalesce(s.copy->>'hook', s.topic), 300), body = left(coalesce(s.copy->>'body', ''), 10000), cta = left(s.copy->>'cta', 300),
      hashtags = coalesce((select array_agg(left(h, 100)) from (select jsonb_array_elements_text(coalesce(s.copy->'hashtags', '[]'::jsonb)) h limit 30) t), '{}'),
      revision_count = revision_count + 1
    where id = v_item and org_id = s.org_id;
    delete from public.content_item_media where content_item_id = v_item;
  end if;

  if s.post_type = 'single' then
    v_out := s.outputs -> p_variant;
    insert into public.content_item_media (org_id, content_item_id, position, kind, path, thumb_path, width, height)
    values (s.org_id, v_item, 0, 'image', v_out->>'path', v_out->>'thumb_path', (v_out->>'width')::int, (v_out->>'height')::int);
  else
    for v_slide in select x from jsonb_array_elements(s.slides) x order by (x->>'idx')::int loop
      if v_slide->'output'->>'path' is not null then
        insert into public.content_item_media (org_id, content_item_id, position, kind, path, thumb_path, width, height)
        values (s.org_id, v_item, v_pos, 'image', v_slide->'output'->>'path', v_slide->'output'->>'thumb_path',
          (v_slide->'output'->>'width')::int, (v_slide->'output'->>'height')::int);
        v_pos := v_pos + 1;
      end if;
    end loop;
  end if;
  return v_item;
end;
$$;

-- ------------------------------------------------------------------------------
-- rescue_stuck_jobs: also fails studio rows whose job's worker died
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

    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;

alter function public.start_studio_job(text, uuid, uuid, uuid, jsonb) owner to postgres;
alter function public.save_studio_to_content(uuid, int) owner to postgres;
revoke all on function public.start_studio_job(text, uuid, uuid, uuid, jsonb) from public, anon, authenticated;
revoke all on function public.save_studio_to_content(uuid, int) from public, anon;
grant execute on function public.start_studio_job(text, uuid, uuid, uuid, jsonb) to service_role;
grant execute on function public.save_studio_to_content(uuid, int) to authenticated;

-- ------------------------------------------------------------------------------
-- Image model prices (placeholders: check against each provider's price page before launch).
-- unit per_image = one square image at medium quality; the worker counts a tall or wide OpenAI image as 1.5.
-- ------------------------------------------------------------------------------
insert into public.ai_cost_table (model, provider, capability, unit, usd_per_unit) values
  ('gpt-image-1-mini', 'openai', 'image', 'per_image', 0.011),
  ('gpt-image-1', 'openai', 'image', 'per_image', 0.042),
  ('gemini-3.1-flash-lite-image', 'google', 'image', 'per_image', 0.034)
on conflict (model) do nothing;
