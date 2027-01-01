-- ==============================================================================
-- Migration: 20270103000076_platform_versions.sql
-- Purpose:   One idea for several platforms, in all three studios, and looks in a person's own words.
-- Adds:      versions on studio_jobs, carousel_jobs and video_jobs; studio_jobs.look; content_items.version_of;
--            style_presets.brand_colours and example_path
-- Changes:   private.studio_to_content, private.carousel_to_content, private.video_to_content (also save the versions),
--            private.link_item_to_plan (a version is not the planned post)
-- No new table. All writes stay with the server, as before.
-- ==============================================================================

-- [{"platform", "aspect_ratio"?, "hook"?, "body", "hashtags": [], "cta"?, "content_item_id"?}]: the other platforms of a post
alter table public.studio_jobs add column versions jsonb not null default '[]'::jsonb
  check (jsonb_typeof(versions) = 'array' and jsonb_array_length(versions) <= 4 and pg_column_size(versions) <= 60000);
alter table public.carousel_jobs add column versions jsonb not null default '[]'::jsonb
  check (jsonb_typeof(versions) = 'array' and jsonb_array_length(versions) <= 4 and pg_column_size(versions) <= 60000);
alter table public.video_jobs add column versions jsonb not null default '[]'::jsonb
  check (jsonb_typeof(versions) = 'array' and jsonb_array_length(versions) <= 4 and pg_column_size(versions) <= 60000);

-- A look in someone's own words (style_id = 'own'): {"text"} as typed, then {"direction", "avoid", "renders_text", "brand_colours"}
alter table public.studio_jobs add column look jsonb not null default '{}'::jsonb
  check (jsonb_typeof(look) = 'object' and pg_column_size(look) <= 8000);
-- False when a saved look has colours of its own.
alter table public.style_presets add column brand_colours boolean not null default true;
-- A small picture made with the look, shown on its card. Only a file of the same workspace.
alter table public.style_presets add column example_path text
  check (example_path is null or (length(example_path) <= 500 and example_path like 'org/' || org_id::text || '/%' and position('..' in example_path) = 0));

-- The post this one is a version of, for another platform.
alter table public.content_items add column version_of uuid references public.content_items(id) on delete set null;
create index idx_content_items_version_of on public.content_items (version_of) where version_of is not null;

-- ------------------------------------------------------------------------------
-- What was asked for, taken from the job (start_*_job keeps the whole request in jobs.input_ref)
-- ------------------------------------------------------------------------------
create function private.take_job_versions()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_also jsonb;
  v_carousel uuid := (to_jsonb(new)->>'carousel_job_id')::uuid;
begin
  select j.input_ref->'also' into v_also from public.jobs j where j.id = new.job_id and j.org_id = new.org_id;

  if v_also is null and v_carousel is not null then
    -- a video made from a carousel goes to the same platforms, with the same words
    select coalesce(jsonb_agg(t.x - 'content_item_id' order by t.n), '[]'::jsonb) into new.versions
    from public.carousel_jobs c cross join lateral jsonb_array_elements(c.versions) with ordinality as t(x, n)
    where c.id = v_carousel and c.org_id = new.org_id and c.brand_id = new.brand_id;
    return new;
  end if;
  if v_also is null or jsonb_typeof(v_also) = 'null' then return new; end if;

  if jsonb_typeof(v_also) <> 'array' or jsonb_array_length(v_also) > 4
     or exists (select 1 from jsonb_array_elements(v_also) x
                where jsonb_typeof(x) <> 'object' or coalesce(x->>'platform', '') not in ('instagram', 'linkedin', 'facebook', 'x', 'youtube')
                   or x->>'platform' = new.platform
                   or coalesce(x->>'aspect_ratio', '1:1') not in ('1:1', '4:5', '9:16', '16:9', '3:2', '2:3'))
     or (select count(*) <> count(distinct x->>'platform') from jsonb_array_elements(v_also) x) then
    raise exception 'Choose each platform once.' using errcode = 'P0001';
  end if;
  select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object('platform', t.x->'platform', 'aspect_ratio', t.x->'aspect_ratio')) order by t.n), '[]'::jsonb) into new.versions
  from jsonb_array_elements(v_also) with ordinality as t(x, n);
  return new;
end;
$$;
create trigger trg_studio_jobs_versions before insert on public.studio_jobs for each row execute function private.take_job_versions();
create trigger trg_carousel_jobs_versions before insert on public.carousel_jobs for each row execute function private.take_job_versions();
create trigger trg_video_jobs_versions before insert on public.video_jobs for each row execute function private.take_job_versions();

create function private.take_job_look()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_text text;
begin
  if new.style_id <> 'own' then return new; end if;
  select left(btrim(coalesce(j.input_ref->>'look_text', '')), 600) into v_text from public.jobs j where j.id = new.job_id and j.org_id = new.org_id;
  if coalesce(v_text, '') <> '' then new.look := jsonb_build_object('text', v_text); end if;
  return new;
end;
$$;
create trigger trg_studio_jobs_look before insert on public.studio_jobs for each row execute function private.take_job_look();

-- ------------------------------------------------------------------------------
-- A saved post's versions as posts of their own. Returns the versions with the id of each post, so saving again updates
-- the same ones. p_media: {"<shape>": [{"path", "thumb_path", "width", "height"}]}; a shape that is not there uses the
-- main post's files. Callers check access and state first.
-- ------------------------------------------------------------------------------
create function private.save_versions(p_item uuid, p_versions jsonb, p_media jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  i public.content_items%rowtype;
  o public.content_items%rowtype;
  v jsonb;
  v_id uuid;
  v_tags text[];
  v_meta jsonb;
  v_files jsonb;
  v_out jsonb := '[]'::jsonb;
begin
  select * into i from public.content_items where id = p_item;
  for v in select t.x from jsonb_array_elements(p_versions) with ordinality as t(x, n) order by t.n loop
    o := null;
    select * into o from public.content_items c where c.id = nullif(v->>'content_item_id', '')::uuid and c.org_id = i.org_id for update;
    -- What is out cannot be changed any more, and must not stop the others.
    if o.status = 'published' then
      v_out := v_out || jsonb_build_array(v);
      continue;
    end if;

    v_tags := coalesce((select array_agg(left(h, 100)) from (select jsonb_array_elements_text(coalesce(v->'hashtags', '[]'::jsonb)) h limit 30) t), '{}');
    v_meta := i.metadata || jsonb_strip_nulls(jsonb_build_object('aspect_ratio', v->'aspect_ratio'));
    if o.id is null then
      insert into public.content_items (org_id, brand_id, type, status, platform, title, body, hashtags, cta, metadata, studio_job_id, carousel_job_id, video_job_id, version_of, created_by)
      values (i.org_id, i.brand_id, i.type, 'ready', v->>'platform', left(coalesce(v->>'hook', i.title), 300), left(coalesce(v->>'body', ''), 10000), v_tags,
        left(v->>'cta', 300), v_meta, i.studio_job_id, i.carousel_job_id, i.video_job_id, i.id, i.created_by)
      returning id into v_id;
    else
      v_id := o.id;
      update public.content_items set type = i.type, title = left(coalesce(v->>'hook', i.title), 300), body = left(coalesce(v->>'body', ''), 10000),
        hashtags = v_tags, cta = left(v->>'cta', 300), metadata = v_meta, revision_count = revision_count + 1
      where id = v_id;
    end if;

    v_files := coalesce(p_media->(v->>'aspect_ratio'),
      (select jsonb_agg(jsonb_build_object('kind', m.kind, 'path', m.path, 'thumb_path', m.thumb_path, 'width', m.width, 'height', m.height) order by m.position)
       from public.content_item_media m where m.content_item_id = i.id), '[]'::jsonb);
    -- Files that are the same are left alone: changing them asks for a new review.
    if (select coalesce(jsonb_agg(m.path order by m.position), '[]'::jsonb) from public.content_item_media m where m.content_item_id = v_id)
       is distinct from (select coalesce(jsonb_agg(f.x->>'path' order by f.n), '[]'::jsonb) from jsonb_array_elements(v_files) with ordinality as f(x, n)) then
      delete from public.content_item_media where content_item_id = v_id;
      insert into public.content_item_media (org_id, content_item_id, position, kind, path, thumb_path, width, height)
      select i.org_id, v_id, f.n - 1, coalesce(f.x->>'kind', 'image'), f.x->>'path', f.x->>'thumb_path', (f.x->>'width')::int, (f.x->>'height')::int
      from jsonb_array_elements(v_files) with ordinality as f(x, n);
    end if;
    v_out := v_out || jsonb_build_array(v || jsonb_build_object('content_item_id', v_id));
  end loop;
  return v_out;
end;
$$;

revoke all on function private.take_job_versions(), private.take_job_look(), private.save_versions(uuid, jsonb, jsonb) from public, anon, authenticated;

-- ------------------------------------------------------------------------------
-- The three places a studio job becomes a post: as before, and then its versions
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
  v_media jsonb := '{}'::jsonb;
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

  if jsonb_array_length(s.versions) > 0 then
    -- Each shape's own cut of the pictures; a picture that was not cut to it is used whole.
    if v_type = 'image' then
      select jsonb_object_agg(x.shape, jsonb_build_array(coalesce(v_out->'fits'->x.shape, v_out))) into v_media
      from (select distinct e->>'aspect_ratio' as shape from jsonb_array_elements(s.versions) e where e->>'aspect_ratio' is not null) x;
    elsif v_type = 'carousel' then
      select jsonb_object_agg(x.shape, (
          select jsonb_agg(coalesce(o->'output'->'fits'->x.shape, o->'output') order by (o->>'idx')::int)
          from jsonb_array_elements(s.slides) o where o->'output'->>'path' is not null)) into v_media
      from (select distinct e->>'aspect_ratio' as shape from jsonb_array_elements(s.versions) e where e->>'aspect_ratio' is not null) x;
    end if;
    update public.studio_jobs set versions = private.save_versions(v_item, s.versions, coalesce(v_media, '{}'::jsonb)) where id = s.id;
  end if;
  return v_item;
end;
$$;

create or replace function private.carousel_to_content(p_carousel uuid, p_user uuid)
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
  if c.id is null or c.status <> 'done' or jsonb_array_length(coalesce(c.outputs->'slides', '[]'::jsonb)) = 0 then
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
    values (c.org_id, c.brand_id, 'carousel', 'ready', c.platform, v_title, left(coalesce(c.copy->>'body', ''), 10000), v_tags, v_meta, c.id, p_user)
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
      1080, case when c.aspect_ratio = '1:1' then 1080 else 1350 end);
    v_pos := v_pos + 1;
  end loop;
  if jsonb_array_length(c.versions) > 0 then
    update public.carousel_jobs set versions = private.save_versions(v_item, c.versions, '{}'::jsonb) where id = c.id;
  end if;
  return v_item;
end;
$$;

create or replace function private.video_to_content(p_video uuid, p_user uuid)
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
  if v.id is null or v.status <> 'done' or coalesce(v.outputs->>'video_path', '') = '' then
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
      jsonb_build_object('aspect_ratio', v.aspect_ratio, 'mode', v.mode, 'seconds', v.outputs->'seconds'), v.id, p_user)
    returning id into v_item;
    update public.video_jobs set content_item_id = v_item where id = v.id;
  else
    update public.content_items set title = v_title, body = left(coalesce(v.copy->>'body', ''), 10000), hashtags = v_tags, revision_count = revision_count + 1
    where id = v_item and org_id = v.org_id;
    delete from public.content_item_media where content_item_id = v_item;
  end if;
  insert into public.content_item_media (org_id, content_item_id, position, kind, path, thumb_path, width, height)
  values (v.org_id, v_item, 0, 'video', v.outputs->>'video_path', nullif(v.outputs->>'thumb_path', ''), nullif(v.outputs->>'width', '')::int, nullif(v.outputs->>'height', '')::int);
  if jsonb_array_length(v.versions) > 0 then
    update public.video_jobs set versions = private.save_versions(v_item, v.versions, '{}'::jsonb) where id = v.id;
  end if;
  return v_item;
end;
$$;

create or replace function private.link_item_to_plan()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- The plan asked for the main post. Its version for another platform does not stand in for it.
  if new.version_of is not null then
    new.plan_post_id := null;
    return new;
  end if;
  new.plan_post_id := coalesce(
    (select j.plan_post_id from public.studio_jobs j where j.id = new.studio_job_id and j.org_id = new.org_id and j.brand_id = new.brand_id),
    (select j.plan_post_id from public.carousel_jobs j where j.id = new.carousel_job_id and j.org_id = new.org_id and j.brand_id = new.brand_id),
    (select j.plan_post_id from public.video_jobs j where j.id = new.video_job_id and j.org_id = new.org_id and j.brand_id = new.brand_id));
  return new;
end;
$$;
