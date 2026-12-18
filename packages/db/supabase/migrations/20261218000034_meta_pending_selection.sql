-- ==============================================================================
-- Meta (Facebook Pages, Instagram) connect: the short-lived "pick your Page or account" step.
--
-- After a customer approves the Meta login, we hold their Meta login token for at most 10 minutes while they choose
-- which Page or Instagram account to connect. The token is kept encrypted in Vault; this table only points at it.
--
--  * Rows are written and read by the server only (service role, through the functions below). A signed-in owner or
--    admin may see that a pending choice exists (never the token): the secret id is not readable by anyone.
--  * A row is single use: choosing an account claims (deletes) it. An expired row is purged by the worker.
--  * Deleting a row deletes its Vault secret (trigger), so no token outlives its choice.
-- ==============================================================================

create table public.oauth_pending_pages (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  brand_id uuid not null references public.brands(id) on delete cascade,
  platform text not null check (platform in ('facebook', 'instagram')),
  user_token_secret_id uuid not null,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
create index idx_oauth_pending_pages_org on public.oauth_pending_pages (org_id);
create index idx_oauth_pending_pages_expires on public.oauth_pending_pages (expires_at);

alter table public.oauth_pending_pages enable row level security;

create policy oauth_pending_pages_select on public.oauth_pending_pages for select to authenticated
  using (private.has_role(org_id, array['owner', 'admin']::public.org_role[]));
create policy oauth_pending_pages_insert on public.oauth_pending_pages for insert to authenticated with check (false);
create policy oauth_pending_pages_update on public.oauth_pending_pages for update to authenticated using (false) with check (false);
create policy oauth_pending_pages_delete on public.oauth_pending_pages for delete to authenticated using (false);

revoke all on public.oauth_pending_pages from anon, authenticated;
grant select (id, org_id, user_id, brand_id, platform, expires_at, created_at) on public.oauth_pending_pages to authenticated;

-- A row never changes workspace.
create trigger trg_oauth_pending_pages_immutable_org
  before update on public.oauth_pending_pages
  for each row execute function private.prevent_org_id_change();

-- When a pending row goes (claimed, or expired), its token goes too.
create or replace function private.oauth_pending_cleanup()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from vault.secrets where id = old.user_token_secret_id;
  return old;
end;
$$;
alter function private.oauth_pending_cleanup() owner to postgres;
revoke all on function private.oauth_pending_cleanup() from public, anon, authenticated;

create trigger trg_oauth_pending_cleanup
  after delete on public.oauth_pending_pages
  for each row execute function private.oauth_pending_cleanup();

-- Store the token and the pending row together: no orphan secret if the row cannot be written.
-- The brand must belong to the workspace; the lifetime is fixed here, not chosen by the caller.
create or replace function public.meta_pending_create(p_org uuid, p_user uuid, p_brand uuid, p_platform text, p_token text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_secret uuid;
  v_id uuid;
begin
  if p_token is null or length(p_token) = 0 then
    raise exception 'a token is required';
  end if;
  if p_platform not in ('facebook', 'instagram') then
    raise exception 'unknown Meta platform';
  end if;
  if not exists (select 1 from public.brands b where b.id = p_brand and b.org_id = p_org) then
    raise exception 'brand not found in this workspace';
  end if;
  v_secret := vault.create_secret(p_token, 'meta_pending:' || gen_random_uuid());
  insert into public.oauth_pending_pages (org_id, user_id, brand_id, platform, user_token_secret_id, expires_at)
    values (p_org, p_user, p_brand, p_platform, v_secret, now() + interval '10 minutes')
    returning id into v_id;
  return v_id;
end;
$$;

-- Read a pending choice without using it up (to list the Pages or accounts). Only the person who started it, in the
-- same workspace, before it expires.
create or replace function public.meta_pending_get(p_id uuid, p_org uuid, p_user uuid)
returns table (brand_id uuid, platform text, user_token text)
language sql
security definer
set search_path = ''
stable
as $$
  select r.brand_id, r.platform, s.decrypted_secret
  from public.oauth_pending_pages r
  join vault.decrypted_secrets s on s.id = r.user_token_secret_id
  where r.id = p_id and r.org_id = p_org and r.user_id = p_user and r.expires_at > now();
$$;

-- Use it up: true exactly once, for the right person, in the right workspace, before it expires.
create or replace function public.meta_pending_claim(p_id uuid, p_org uuid, p_user uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  delete from public.oauth_pending_pages
    where id = p_id and org_id = p_org and user_id = p_user and expires_at > now()
    returning id into v_id;
  return v_id is not null;
end;
$$;

-- Remove expired rows (and, through the trigger, their tokens). Returns how many.
create or replace function public.meta_pending_purge(p_limit int default 500)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_n int;
begin
  with gone as (
    delete from public.oauth_pending_pages
      where id in (select id from public.oauth_pending_pages where expires_at <= now() order by expires_at limit greatest(1, least(p_limit, 5000)))
      returning 1
  )
  select count(*) into v_n from gone;
  return v_n;
end;
$$;

alter function public.meta_pending_create(uuid, uuid, uuid, text, text) owner to postgres;
alter function public.meta_pending_get(uuid, uuid, uuid) owner to postgres;
alter function public.meta_pending_claim(uuid, uuid, uuid) owner to postgres;
alter function public.meta_pending_purge(int) owner to postgres;
revoke all on function public.meta_pending_create(uuid, uuid, uuid, text, text) from public, anon, authenticated;
revoke all on function public.meta_pending_get(uuid, uuid, uuid) from public, anon, authenticated;
revoke all on function public.meta_pending_claim(uuid, uuid, uuid) from public, anon, authenticated;
revoke all on function public.meta_pending_purge(int) from public, anon, authenticated;
grant execute on function public.meta_pending_create(uuid, uuid, uuid, text, text) to service_role;
grant execute on function public.meta_pending_get(uuid, uuid, uuid) to service_role;
grant execute on function public.meta_pending_claim(uuid, uuid, uuid) to service_role;
grant execute on function public.meta_pending_purge(int) to service_role;
