-- ==============================================================================
-- Migration: 20261201000016_content_batches.sql
-- Phase:     P07a step 5 (content engine: "make this week's posts from the approved calendar")
-- Adds:      content_batches; studio_jobs.batch_id + auto_mode; start_content_batch (server only);
--            auto_save_studio (server only); save_studio_to_content now shares its logic with auto-save.
--
-- How a batch runs
--  * start_content_batch creates the batch, and for every chosen calendar item a studio row plus its brief job, in
--    ONE transaction. Each item then runs as its own jobs (brief -> picture -> save), so each step has its own
--    credit reservation and the rescue job can return it if the worker dies.
--  * auto_mode = 'images': after the brief the worker starts the picture, then saves a ready content item.
--    auto_mode = 'caption': after the brief the worker saves a caption-only content item (no picture, no image cost).
--  * Video is never made by a batch (the app skips it before calling this function).
-- ==============================================================================

create table public.content_batches (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  brand_id uuid not null references public.brands(id) on delete cascade,
  strategy_id uuid references public.strategies(id) on delete set null,
  mode text not null check (mode in ('images', 'caption')),
  style_id text not null check (style_id ~ '^[a-z0-9-]{1,60}$'),
  model text not null check (length(model) between 1 and 80),
  item_count int not null check (item_count between 1 and 14),
  -- [{"calendar_index", "title", "reason"}]: items the customer chose that were not made, with the reason
  skipped jsonb not null default '[]'::jsonb check (jsonb_typeof(skipped) = 'array' and jsonb_array_length(skipped) <= 200 and pg_column_size(skipped) <= 40000),
  estimated_credits int not null default 0 check (estimated_credits >= 0),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index idx_content_batches_org_brand on public.content_batches (org_id, brand_id, created_at desc);

alter table public.studio_jobs
  add column batch_id uuid references public.content_batches(id) on delete set null,
  add column auto_mode text check (auto_mode is null or auto_mode in ('images', 'caption'));
create index idx_studio_jobs_org_batch on public.studio_jobs (org_id, batch_id) where batch_id is not null;

create trigger trg_content_batches_immutable_org before update on public.content_batches
  for each row execute function private.prevent_org_id_change();

alter table public.content_batches enable row level security;
create policy content_batches_select on public.content_batches for select to authenticated using (private.is_member(org_id));
create policy content_batches_insert on public.content_batches for insert to authenticated with check (false);
create policy content_batches_update on public.content_batches for update to authenticated using (false);
create policy content_batches_delete on public.content_batches for delete to authenticated
  using (private.has_role(org_id, array['owner', 'admin']::public.org_role[]));
revoke all on public.content_batches from public, anon, authenticated;
grant select, delete on public.content_batches to authenticated;

-- ------------------------------------------------------------------------------
-- private.studio_to_content: the one place a studio job becomes a content item.
--   single post with pictures -> 'image' item with the chosen picture
--   carousel                  -> 'carousel' item with every finished slide in order
--   single post, no pictures  -> 'caption' item (captions-only batches)
-- Saving the same studio job again updates the same item. Callers check access and state first.
-- ------------------------------------------------------------------------------
create or replace function private.studio_to_content(p_studio uuid, p_variant int, p_user uuid)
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
  v_type text;
  v_tags text[];
begin
  select * into s from public.studio_jobs where id = p_studio for update;
  if s.id is null then
    raise exception 'That studio job was not found.' using errcode = 'P0001';
  end if;
  v_type := case when s.post_type = 'carousel' then 'carousel' when jsonb_array_length(s.outputs) = 0 then 'caption' else 'image' end;
  v_tags := coalesce((select array_agg(left(h, 100)) from (select jsonb_array_elements_text(coalesce(s.copy->'hashtags', '[]'::jsonb)) h limit 30) t), '{}');

  v_item := s.content_item_id;
  if v_item is null then
    insert into public.content_items (org_id, brand_id, type, status, platform, title, body, hashtags, cta, metadata, studio_job_id, created_by)
    values (s.org_id, s.brand_id, v_type, 'ready', s.platform,
      left(coalesce(s.copy->>'hook', s.topic), 300), left(coalesce(s.copy->>'body', ''), 10000), v_tags, left(s.copy->>'cta', 300),
      jsonb_build_object('style_id', s.style_id, 'model', s.model, 'aspect_ratio', s.aspect_ratio, 'batch_id', s.batch_id), s.id, p_user)
    returning id into v_item;
    update public.studio_jobs set content_item_id = v_item where id = s.id;
  else
    update public.content_items set
      type = v_type,
      title = left(coalesce(s.copy->>'hook', s.topic), 300), body = left(coalesce(s.copy->>'body', ''), 10000), cta = left(s.copy->>'cta', 300),
      hashtags = v_tags, revision_count = revision_count + 1
    where id = v_item and org_id = s.org_id;
    delete from public.content_item_media where content_item_id = v_item;
  end if;

  if v_type = 'image' then
    v_out := s.outputs -> p_variant;
    insert into public.content_item_media (org_id, content_item_id, position, kind, path, thumb_path, width, height)
    values (s.org_id, v_item, 0, 'image', v_out->>'path', v_out->>'thumb_path', (v_out->>'width')::int, (v_out->>'height')::int);
  elsif v_type = 'carousel' then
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

-- The customer's own "Save to content" (members with edit access to the Studio). Same rules as before.
create or replace function public.save_studio_to_content(p_studio uuid, p_variant int default 0)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.studio_jobs%rowtype;
begin
  select * into s from public.studio_jobs where id = p_studio;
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
  return private.studio_to_content(p_studio, p_variant, auth.uid());
end;
$$;

-- The worker's save at the end of a batch item (server only). Refuses anything that is not a finished batch item.
create or replace function public.auto_save_studio(p_studio uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.studio_jobs%rowtype;
begin
  select * into s from public.studio_jobs where id = p_studio;
  if s.id is null or s.auto_mode is null then
    raise exception 'That is not a batch item.' using errcode = 'P0001';
  end if;
  if s.auto_mode = 'caption' and s.status <> 'draft_ready' then
    raise exception 'The caption is not ready yet.' using errcode = 'P0001';
  end if;
  if s.auto_mode = 'images' then
    if s.status <> 'done' then
      raise exception 'The pictures are not ready yet.' using errcode = 'P0001';
    end if;
    if s.post_type = 'single' and jsonb_array_length(s.outputs) = 0 then
      raise exception 'There is no picture to save.' using errcode = 'P0001';
    end if;
    if s.post_type = 'carousel' and not exists (select 1 from jsonb_array_elements(s.slides) x where x->'output'->>'path' is not null) then
      raise exception 'No slide has a picture yet.' using errcode = 'P0001';
    end if;
  end if;
  return private.studio_to_content(p_studio, 0, s.created_by);
end;
$$;

-- ------------------------------------------------------------------------------
-- start_content_batch (server only): the batch, and for each item a studio row and its brief job, together.
-- p_items: [{"calendar_index", "platform", "post_type", "aspect_ratio"}] chosen by the app's selection rules.
-- The topic is read from the strategy's own calendar here, not taken from the request.
-- ------------------------------------------------------------------------------
create or replace function public.start_content_batch(
  p_org uuid, p_brand uuid, p_user uuid, p_strategy uuid, p_mode text, p_style text, p_model text,
  p_items jsonb, p_skipped jsonb default '[]'::jsonb, p_estimate int default 0
) returns table (batch_id uuid, job_id uuid, studio_job_id uuid)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_status text;
  v_calendar jsonb;
  v_batch uuid;
  v_job uuid;
  v_row uuid;
  v_item jsonb;
  v_idx int;
  v_entry jsonb;
  v_topic text;
  v_input jsonb;
  v_post text;
begin
  select o.status into v_status from public.organizations o where o.id = p_org;
  if v_status is distinct from 'active' then
    raise exception 'This workspace is not active.' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.brands b where b.id = p_brand and b.org_id = p_org) then
    raise exception 'That brand does not belong to this workspace.' using errcode = 'P0001';
  end if;
  select s.content_calendar into v_calendar from public.strategies s
    where s.id = p_strategy and s.org_id = p_org and s.brand_id = p_brand and s.status = 'approved';
  if v_calendar is null then
    raise exception 'Approve a strategy for this brand first. A batch uses the approved calendar.' using errcode = 'P0001';
  end if;
  if p_mode not in ('images', 'caption') then
    raise exception 'Unknown batch mode.' using errcode = 'P0001';
  end if;
  if p_style !~ '^[a-z0-9-]{1,60}$' or length(coalesce(p_model, '')) not between 1 and 80 then
    raise exception 'Choose a look and an image model.' using errcode = 'P0001';
  end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) not between 1 and 14 then
    raise exception 'A batch makes 1 to 14 posts.' using errcode = 'P0001';
  end if;

  -- validate every item before creating anything
  for v_item in select x from jsonb_array_elements(p_items) x loop
    v_idx := (v_item->>'calendar_index')::int;
    if v_idx is null or v_idx < 0 or v_idx >= jsonb_array_length(v_calendar) then
      raise exception 'A chosen item is not in the calendar.' using errcode = 'P0001';
    end if;
    if coalesce(v_item->>'platform', '') not in ('instagram', 'linkedin', 'facebook', 'x', 'youtube')
      or coalesce(v_item->>'post_type', '') not in ('single', 'carousel')
      or coalesce(v_item->>'aspect_ratio', '') not in ('1:1', '4:5', '9:16', '16:9', '3:2', '2:3') then
      raise exception 'A chosen item has an unsupported platform, type or ratio.' using errcode = 'P0001';
    end if;
  end loop;

  insert into public.content_batches (org_id, brand_id, strategy_id, mode, style_id, model, item_count, skipped, estimated_credits, created_by)
  values (p_org, p_brand, p_strategy, p_mode, p_style, p_model, jsonb_array_length(p_items), coalesce(p_skipped, '[]'::jsonb), greatest(coalesce(p_estimate, 0), 0), p_user)
  returning id into v_batch;

  for v_item in select x from jsonb_array_elements(p_items) x loop
    v_idx := (v_item->>'calendar_index')::int;
    v_entry := v_calendar -> v_idx;
    v_topic := left(trim(coalesce(v_entry->>'title', 'Calendar item') || case when coalesce(v_entry->>'hook', '') <> '' then '. ' || (v_entry->>'hook') else '' end), 1000);
    -- a captions-only batch never draws, so it never needs a carousel's slides
    v_post := case when p_mode = 'caption' then 'single' else v_item->>'post_type' end;
    v_input := jsonb_build_object('batch_id', v_batch, 'calendar_index', v_idx);

    insert into public.jobs (org_id, brand_id, kind, status, input_ref, created_by)
    values (p_org, p_brand, 'studio.brief', 'queued', v_input, p_user)
    returning id into v_job;

    insert into public.studio_jobs (org_id, brand_id, job_id, status, post_type, source_kind, source_ref, topic, platform,
      aspect_ratio, style_id, model, variant_count, slide_count, batch_id, auto_mode, created_by)
    values (p_org, p_brand, v_job, 'drafting', v_post, 'strategy', jsonb_build_object('strategy_id', p_strategy, 'calendar_index', v_idx),
      v_topic, v_item->>'platform', v_item->>'aspect_ratio', p_style, p_model, 1,
      case when v_post = 'carousel' then 5 else null end, v_batch, p_mode, p_user)
    returning id into v_row;

    return query select v_batch, v_job, v_row;
  end loop;
end;
$$;

alter function private.studio_to_content(uuid, int, uuid) owner to postgres;
alter function public.save_studio_to_content(uuid, int) owner to postgres;
alter function public.auto_save_studio(uuid) owner to postgres;
alter function public.start_content_batch(uuid, uuid, uuid, uuid, text, text, text, jsonb, jsonb, int) owner to postgres;
revoke all on function private.studio_to_content(uuid, int, uuid) from public, anon, authenticated;
revoke all on function public.save_studio_to_content(uuid, int) from public, anon;
revoke all on function public.auto_save_studio(uuid) from public, anon, authenticated;
revoke all on function public.start_content_batch(uuid, uuid, uuid, uuid, text, text, text, jsonb, jsonb, int) from public, anon, authenticated;
grant execute on function public.save_studio_to_content(uuid, int) to authenticated;
grant execute on function public.auto_save_studio(uuid) to service_role;
grant execute on function public.start_content_batch(uuid, uuid, uuid, uuid, text, text, text, jsonb, jsonb, int) to service_role;
