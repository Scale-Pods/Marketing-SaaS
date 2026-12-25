-- ==============================================================================
-- Migration: 20261225000046_blog_live.sql
-- Purpose:   A third kind of website: one the customer built, which reads its posts from us.
--
--   * Nothing is sent to it. It asks with a key that opens only the posts shown on that one website. Only the key's
--     SHA-256 fingerprint is kept, so nobody, us included, can read the key back.
--   * blog_publications.live is the copy the website gets, made from the approved version when someone publishes. Editing
--     the post afterwards changes nothing there until it is approved and published again.
--   * Its pictures are reachable at a lasting address only while a shown post uses them (blog_live_picture).
-- ==============================================================================
alter table public.blog_sites drop constraint blog_sites_kind_check;
alter table public.blog_sites add constraint blog_sites_kind_check check (kind in ('wordpress', 'webflow', 'custom'));
alter table public.blog_sites
  add column key_hash text check (key_hash ~ '^[0-9a-f]{64}$'),
  add column last_read_at timestamptz;
create unique index idx_blog_sites_key on public.blog_sites (key_hash) where key_hash is not null;
-- key_hash is left out on purpose
grant select (last_read_at) on public.blog_sites to authenticated;

alter table public.blog_publications
  add column live jsonb check (live is null or (jsonb_typeof(live) = 'object' and octet_length(live::text) <= 2000000)),
  add column live_slug text check (length(live_slug) <= 100);
create unique index idx_blog_publications_live_slug on public.blog_publications (site_id, live_slug) where live is not null;

-- ------------------------------------------------------------------------------
-- Connecting, and connecting again with a new key
-- ------------------------------------------------------------------------------
create function public.blog_site_connect_custom(
  p_org uuid, p_brand uuid, p_user uuid, p_url text, p_name text, p_key_hash text, p_kit text
) returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if p_key_hash is null or p_kit is null or p_kit not in ('php', 'python', 'node', 'react') then
    raise exception 'a custom website needs a key and what it is made with';
  end if;
  if not exists (select 1 from public.brands b where b.id = p_brand and b.org_id = p_org) then
    raise exception 'brand not found in this workspace';
  end if;
  insert into public.blog_sites (org_id, brand_id, kind, url, name, api_url, admin_url, login, connected_by, settings, key_hash)
    values (p_org, p_brand, 'custom', p_url, p_name, p_url, p_url, '', p_user, jsonb_build_object('kit', p_kit), p_key_hash)
    on conflict (brand_id, kind, url) do update
      set name = excluded.name, connected_by = excluded.connected_by, settings = excluded.settings, key_hash = excluded.key_hash,
          status = 'active', last_read_at = null
    returning id into v_id;
  return v_id;
end;
$$;

-- Disconnecting also ends the key.
create or replace function public.blog_site_disconnect(p_site uuid, p_org uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_secret uuid;
begin
  select s.secret_id into v_secret from public.blog_sites s where s.id = p_site and s.org_id = p_org for update;
  if not found then
    return false;
  end if;
  update public.blog_sites set status = 'disconnected', secret_id = null, key_hash = null where id = p_site;
  delete from vault.secrets where id = v_secret;
  return true;
end;
$$;

-- ------------------------------------------------------------------------------
-- Showing a post, and taking it down
-- ------------------------------------------------------------------------------
-- The same rules as for sending (claim_blog_publication), checked while the post is held still.
create function public.blog_live_publish(
  p_org uuid, p_user uuid, p_post uuid, p_site uuid, p_version int, p_url text, p_data jsonb, p_pictures jsonb
) returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_post record;
  v_site record;
  v_slug text;
begin
  select o.slug into v_slug from public.organizations o where o.id = p_org and o.status = 'active';
  if not found then
    raise exception 'This workspace is not active, so nothing was published.' using errcode = 'P0001';
  end if;
  select b.id, b.brand_id, b.status, b.version, b.slug into v_post
    from public.blog_posts b where b.id = p_post and b.org_id = p_org for update;
  if not found then
    raise exception 'That post was not found, so nothing was published.' using errcode = 'P0001';
  end if;
  if v_post.status <> 'approved' or v_post.version is distinct from p_version or (p_data ->> 'slug') is distinct from v_post.slug then
    raise exception 'This post was changed after it was approved, so it was not published. Get it approved again first.' using errcode = 'P0001';
  end if;
  select s.url into v_site
    from public.blog_sites s
    where s.id = p_site and s.org_id = p_org and s.brand_id = v_post.brand_id and s.kind = 'custom' and s.status = 'active';
  if not found then
    raise exception 'That website is not connected to this brand, so nothing was published.' using errcode = 'P0001';
  end if;

  begin
    insert into public.blog_publications (org_id, brand_id, post_id, site_id, remote_id, remote_url, remote_status, version, media, published_by, published_at, live, live_slug)
      values (p_org, v_post.brand_id, p_post, p_site, v_post.slug, p_url, 'live', p_version, p_pictures, p_user, now(), p_data, v_post.slug)
      on conflict on constraint blog_publications_post_id_site_id_key do update
        set remote_id = excluded.remote_id, remote_url = excluded.remote_url, remote_status = 'live', version = excluded.version,
            media = excluded.media, published_by = excluded.published_by, published_at = excluded.published_at,
            live = excluded.live, live_slug = excluded.live_slug;
  exception when unique_violation then
    raise exception 'Another post on this website already has the address name “%”. Give this post a different one.', v_post.slug using errcode = 'P0001';
  end;

  insert into public.audit_log (org_id, org_slug, actor_id, action, target_type, target_id, metadata)
  values (p_org, v_slug, p_user, 'blog.published', 'blog_post', p_post::text, jsonb_build_object('version', p_version, 'website', v_site.url, 'as', 'live'));
end;
$$;

create function public.blog_live_remove(p_org uuid, p_user uuid, p_post uuid, p_site uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_url text;
  v_slug text;
begin
  delete from public.blog_publications p where p.org_id = p_org and p.post_id = p_post and p.site_id = p_site and p.live is not null;
  if not found then
    return false;
  end if;
  select o.slug into v_slug from public.organizations o where o.id = p_org;
  select s.url into v_url from public.blog_sites s where s.id = p_site;
  insert into public.audit_log (org_id, org_slug, actor_id, action, target_type, target_id, metadata)
  values (p_org, coalesce(v_slug, 'unknown'), p_user, 'blog.unpublished', 'blog_post', p_post::text, jsonb_build_object('website', v_url));
  return true;
end;
$$;

-- ------------------------------------------------------------------------------
-- What the website asks for. A suspended workspace's website keeps its posts; a deleted one's does not.
-- ------------------------------------------------------------------------------
create function public.blog_live_read(p_key_hash text, p_slug text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_site uuid;
begin
  select s.id into v_site
    from public.blog_sites s
    join public.organizations o on o.id = s.org_id and o.status <> 'deleted'
    where s.key_hash = p_key_hash and s.kind = 'custom' and s.status = 'active';
  if not found then
    return null;
  end if;
  update public.blog_sites set last_read_at = now()
    where id = v_site and (last_read_at is null or last_read_at < now() - interval '1 minute');
  if p_slug is not null then
    return jsonb_build_object('post', (select p.live from public.blog_publications p where p.site_id = v_site and p.live_slug = p_slug and p.live is not null));
  end if;
  return jsonb_build_object('posts', (
    select coalesce(jsonb_agg(x.card order by x.day desc, x.live_slug desc), '[]'::jsonb)
    from (
      select p.live - array['html', 'css', 'fonts', 'structuredData'] as card, p.live ->> 'date' as day, p.live_slug
      from public.blog_publications p
      where p.site_id = v_site and p.live is not null
      order by p.live ->> 'date' desc, p.live_slug desc
      limit 500
    ) x
  ));
end;
$$;

-- Where a picture is stored, only while a post shown on that website uses it.
create function public.blog_live_picture(p_site uuid, p_asset uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select m.path
  from public.blog_sites s
  join public.organizations o on o.id = s.org_id and o.status <> 'deleted'
  join public.media_assets m on m.id = p_asset and m.org_id = s.org_id
  where s.id = p_site and s.kind = 'custom' and s.status = 'active'
    and exists (select 1 from public.blog_publications p where p.site_id = s.id and p.live is not null and p.media ? p_asset::text);
$$;

do $$
declare
  f text;
begin
  foreach f in array array[
    'public.blog_site_connect_custom(uuid, uuid, uuid, text, text, text, text)',
    'public.blog_site_disconnect(uuid, uuid)',
    'public.blog_live_publish(uuid, uuid, uuid, uuid, int, text, jsonb, jsonb)',
    'public.blog_live_remove(uuid, uuid, uuid, uuid)',
    'public.blog_live_read(text, text)',
    'public.blog_live_picture(uuid, uuid)'
  ] loop
    execute format('alter function %s owner to postgres', f);
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end;
$$;
