-- ==============================================================================
-- Migration: 20261225000044_blog_sites.sql
-- Purpose:   Send approved blog posts to a customer's own website (WordPress first).
--
--   * blog_sites: a connected website. Its password is kept encrypted in Supabase Vault and is only read by the server,
--     through functions of the service role. Signed-in people see the website, never the login name or the secret id.
--   * blog_publications: what is known to be on the website for one post: where it is and which version. It is written
--     after the website confirmed, so sending again changes the same post there instead of adding a second one.
--   * claim_blog_publication is the gate: only an approved post, in the version that was approved, to a website of the
--     same brand, by one job at a time.
--   * Disconnecting deletes the password but keeps the row, so connecting the same website again finds its posts.
-- ==============================================================================

create table public.blog_sites (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  brand_id uuid not null references public.brands(id) on delete cascade,
  kind text not null check (kind in ('wordpress')),
  name text not null check (length(name) between 1 and 200),
  /** The website's public address. */
  url text not null check (url ~ '^https://' and length(url) <= 500),
  /** Where its interface and its admin screens are. */
  api_url text not null check (api_url ~ '^https://' and length(api_url) <= 500),
  admin_url text not null check (admin_url ~ '^https://' and length(admin_url) <= 500),
  /** The person on the website that posts are written as: shown on screen. */
  account_name text not null default '' check (length(account_name) <= 200),
  login text not null check (length(login) between 1 and 200),
  secret_id uuid,
  status text not null default 'active' check (status in ('active', 'needs_reconnect', 'disconnected')),
  connected_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (brand_id, kind, url)
);
create index idx_blog_sites_org on public.blog_sites (org_id, brand_id);

create table public.blog_publications (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  brand_id uuid not null references public.brands(id) on delete cascade,
  post_id uuid not null references public.blog_posts(id) on delete cascade,
  site_id uuid not null references public.blog_sites(id) on delete cascade,
  /** The post's own id on the website. */
  remote_id text check (length(remote_id) <= 100),
  remote_url text check (remote_url is null or (remote_url ~ '^https://' and length(remote_url) <= 2000)),
  remote_status text check (remote_status in ('live', 'draft')),
  /** The version the website confirmed. Null until the first time it worked. */
  version int,
  /** Pictures already on the website, by upload id, so they are not sent twice. */
  media jsonb not null default '{}'::jsonb check (jsonb_typeof(media) = 'object'),
  /** The job that is sending it. It holds the post only while that job is queued or running. */
  sending_job uuid references public.jobs(id) on delete set null,
  published_by uuid references auth.users(id) on delete set null,
  published_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (post_id, site_id)
);
create index idx_blog_publications_org on public.blog_publications (org_id, brand_id);
create index idx_blog_publications_site on public.blog_publications (site_id);

create trigger trg_blog_sites_updated_at before update on public.blog_sites
  for each row execute function private.set_updated_at();
create trigger trg_blog_sites_immutable_org before update on public.blog_sites
  for each row execute function private.prevent_org_id_change();
create trigger trg_blog_sites_immutable_brand before update on public.blog_sites
  for each row execute function private.prevent_brand_id_change();
create trigger trg_blog_publications_updated_at before update on public.blog_publications
  for each row execute function private.set_updated_at();
create trigger trg_blog_publications_immutable_org before update on public.blog_publications
  for each row execute function private.prevent_org_id_change();
create trigger trg_blog_publications_immutable_brand before update on public.blog_publications
  for each row execute function private.prevent_brand_id_change();

-- ------------------------------------------------------------------------------
-- RLS: members read, nobody signed in writes. Everything is written by the server.
-- ------------------------------------------------------------------------------
alter table public.blog_sites enable row level security;
create policy blog_sites_select on public.blog_sites for select to authenticated using (private.is_member(org_id));
create policy blog_sites_insert on public.blog_sites for insert to authenticated with check (false);
create policy blog_sites_update on public.blog_sites for update to authenticated using (false) with check (false);
create policy blog_sites_delete on public.blog_sites for delete to authenticated using (false);

alter table public.blog_publications enable row level security;
create policy blog_publications_select on public.blog_publications for select to authenticated using (private.is_member(org_id));
create policy blog_publications_insert on public.blog_publications for insert to authenticated with check (false);
create policy blog_publications_update on public.blog_publications for update to authenticated using (false) with check (false);
create policy blog_publications_delete on public.blog_publications for delete to authenticated using (false);

revoke all on public.blog_sites from anon, authenticated;
revoke all on public.blog_publications from anon, authenticated;
-- login and secret_id are left out on purpose
grant select (id, org_id, brand_id, kind, name, url, api_url, admin_url, account_name, status, connected_by, created_at, updated_at)
  on public.blog_sites to authenticated;
grant select on public.blog_publications to authenticated;
grant all on public.blog_sites to service_role;
grant all on public.blog_publications to service_role;

-- ------------------------------------------------------------------------------
-- The password
-- ------------------------------------------------------------------------------
create or replace function private.blog_site_cleanup()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from vault.secrets where id = old.secret_id;
  return old;
end;
$$;
alter function private.blog_site_cleanup() owner to postgres;
revoke all on function private.blog_site_cleanup() from public, anon, authenticated;
create trigger trg_blog_site_cleanup after delete on public.blog_sites
  for each row execute function private.blog_site_cleanup();

-- Connect a website, or connect it again. The caller has checked the login with the website first.
create or replace function public.blog_site_save(
  p_org uuid, p_brand uuid, p_user uuid, p_kind text, p_url text, p_name text,
  p_api_url text, p_admin_url text, p_account_name text, p_login text, p_secret text
) returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_secret uuid;
begin
  if p_secret is null or length(p_secret) = 0 then
    raise exception 'a password is required';
  end if;
  if not exists (select 1 from public.brands b where b.id = p_brand and b.org_id = p_org) then
    raise exception 'brand not found in this workspace';
  end if;

  insert into public.blog_sites (org_id, brand_id, kind, url, name, api_url, admin_url, account_name, login, connected_by)
    values (p_org, p_brand, p_kind, p_url, p_name, p_api_url, p_admin_url, coalesce(p_account_name, ''), p_login, p_user)
    on conflict (brand_id, kind, url) do update
      set name = excluded.name, api_url = excluded.api_url, admin_url = excluded.admin_url, account_name = excluded.account_name,
          login = excluded.login, connected_by = excluded.connected_by, status = 'active'
    returning id, secret_id into v_id, v_secret;

  if v_secret is null then
    v_secret := vault.create_secret(p_secret, 'blog_site:' || v_id || ':' || gen_random_uuid());
    update public.blog_sites set secret_id = v_secret where id = v_id;
  else
    perform vault.update_secret(v_secret, p_secret);
  end if;
  return v_id;
end;
$$;

create or replace function public.blog_site_login(p_site uuid)
returns table (login text, secret text)
language sql
stable
security definer
set search_path = ''
as $$
  select s.login, d.decrypted_secret
  from public.blog_sites s
  join vault.decrypted_secrets d on d.id = s.secret_id
  where s.id = p_site;
$$;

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
  update public.blog_sites set status = 'disconnected', secret_id = null where id = p_site;
  delete from vault.secrets where id = v_secret;
  return true;
end;
$$;

-- ------------------------------------------------------------------------------
-- Sending a post
-- ------------------------------------------------------------------------------
-- Every rule about what may leave, checked at the moment it is sent. What to send comes from the job row; its workspace
-- must own all of it. Running it twice for the same job is fine: that is a retry.
create or replace function public.claim_blog_publication(p_job uuid)
returns table (publication_id uuid, post_id uuid, site_id uuid)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_job record;
  v_post record;
  v_site record;
  v_id uuid;
begin
  select j.id, j.org_id, j.input_ref into v_job from public.jobs j where j.id = p_job and j.kind = 'blog.publish' and j.status in ('queued', 'running');
  if not found then
    raise exception 'This is not a job that sends a blog post.' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.organizations o where o.id = v_job.org_id and o.status = 'active') then
    raise exception 'This workspace is not active, so nothing was published.' using errcode = 'P0001';
  end if;

  select b.id, b.brand_id, b.status, b.version into v_post
    from public.blog_posts b where b.id = (v_job.input_ref ->> 'postId')::uuid and b.org_id = v_job.org_id;
  if not found then
    raise exception 'That post was not found, so nothing was published.' using errcode = 'P0001';
  end if;
  if v_post.status <> 'approved' or v_post.version is distinct from (v_job.input_ref ->> 'version')::int then
    raise exception 'This post was changed after it was approved, so it was not published. Get it approved again first.' using errcode = 'P0001';
  end if;

  select s.id, s.status into v_site
    from public.blog_sites s where s.id = (v_job.input_ref ->> 'siteId')::uuid and s.org_id = v_job.org_id and s.brand_id = v_post.brand_id;
  if not found then
    raise exception 'That website is not connected to this brand, so nothing was published.' using errcode = 'P0001';
  end if;
  if v_site.status <> 'active' then
    raise exception 'That website has to be connected again first. An owner or admin can do it in Channels.' using errcode = 'P0001';
  end if;

  insert into public.blog_publications as p (org_id, brand_id, post_id, site_id, sending_job)
    values (v_job.org_id, v_post.brand_id, v_post.id, v_site.id, p_job)
    on conflict on constraint blog_publications_post_id_site_id_key do update set sending_job = p_job
      where p.sending_job is null or p.sending_job = p_job
         or not exists (select 1 from public.jobs j where j.id = p.sending_job and j.status in ('queued', 'running'))
    returning p.id into v_id;
  if v_id is null then
    raise exception 'This post is already being sent to that website. Wait until it is done.' using errcode = 'P0001';
  end if;
  return query select v_id, v_post.id, v_site.id;
end;
$$;

-- The website confirmed. Written together with the audit entry, and only by the job that holds the post.
create or replace function public.complete_blog_publication(p_job uuid, p_publication uuid, p_url text, p_status text, p_version int)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_pub record;
  v_actor uuid;
  v_slug text;
  v_site text;
begin
  select j.created_by into v_actor from public.jobs j where j.id = p_job;
  update public.blog_publications p
     set remote_url = p_url, remote_status = p_status, version = p_version, published_by = v_actor, published_at = now(), sending_job = null
   where p.id = p_publication and p.sending_job = p_job and p.remote_id is not null
  returning p.* into v_pub;
  if not found then
    raise exception 'this job does not hold that publication';
  end if;
  select o.slug into v_slug from public.organizations o where o.id = v_pub.org_id;
  select s.url into v_site from public.blog_sites s where s.id = v_pub.site_id;
  insert into public.audit_log (org_id, org_slug, actor_id, action, target_type, target_id, metadata)
  values (v_pub.org_id, coalesce(v_slug, 'unknown'), v_actor, 'blog.published', 'blog_post', v_pub.post_id::text,
          jsonb_build_object('version', p_version, 'website', v_site, 'as', p_status));
end;
$$;

do $$
declare
  f text;
begin
  foreach f in array array[
    'public.blog_site_save(uuid, uuid, uuid, text, text, text, text, text, text, text, text)',
    'public.blog_site_login(uuid)',
    'public.blog_site_disconnect(uuid, uuid)',
    'public.claim_blog_publication(uuid)',
    'public.complete_blog_publication(uuid, uuid, text, text, int)'
  ] loop
    execute format('alter function %s owner to postgres', f);
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end;
$$;
