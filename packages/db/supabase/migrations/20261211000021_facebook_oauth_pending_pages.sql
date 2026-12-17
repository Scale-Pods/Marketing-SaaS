-- ==============================================================================
-- Migration: 20261211000021_facebook_oauth_pending_pages.sql
-- Description:
--   1. Discover and replace any existing platform CHECK constraints on
--      public.social_connections and public.oauth_states via pg_constraint
--      to allow ('linkedin', 'youtube', 'facebook', 'instagram', 'x').
--   2. Create public.oauth_pending_pages for short-lived two-step Meta Page
--      selection, matching oauth_states security (org_id NOT NULL + trigger,
--      4 per-command RLS policies, anon revoked, non-secret SELECT grant).
-- ==============================================================================

-- 1. Safely replace platform CHECK constraints on social_connections and oauth_states
do $$
declare
  r record;
begin
  for r in
    select c.conname, t.relname
    from pg_constraint c
    join pg_class t on t.oid = c.conrelid
    join pg_namespace n on n.oid = t.relnamespace
    join pg_attribute a on a.attrelid = t.oid and a.attnum = any (c.conkey)
    where n.nspname = 'public'
      and t.relname in ('social_connections', 'oauth_states')
      and c.contype = 'c'
      and a.attname = 'platform'
  loop
    execute format('alter table public.%I drop constraint if exists %I', r.relname, r.conname);
  end loop;
end $$;

alter table public.social_connections
  add constraint social_connections_platform_check
  check (platform in ('linkedin', 'youtube', 'facebook', 'instagram', 'x'));

alter table public.oauth_states
  add constraint oauth_states_platform_check
  check (platform in ('linkedin', 'youtube', 'facebook', 'instagram', 'x'));

-- 2. Short-lived pending Page selection tickets (10-minute TTL, backend only)
create table if not exists public.oauth_pending_pages (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  brand_id uuid not null references public.brands(id) on delete cascade,
  platform text not null
    check (platform in ('facebook', 'instagram')),
  user_token_secret_id uuid not null,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_oauth_pending_pages_org_id
  on public.oauth_pending_pages (org_id);

create index if not exists idx_oauth_pending_pages_expires_at
  on public.oauth_pending_pages (expires_at);

drop trigger if exists trg_oauth_pending_pages_sync_org on public.oauth_pending_pages;
create trigger trg_oauth_pending_pages_sync_org
  before insert or update on public.oauth_pending_pages
  for each row execute function private.sync_brand_org_id();

alter table public.oauth_pending_pages enable row level security;

drop policy if exists oauth_pending_pages_select on public.oauth_pending_pages;
create policy oauth_pending_pages_select
  on public.oauth_pending_pages
  for select
  to authenticated
  using (
    private.has_role(org_id, array['owner', 'admin']::public.org_role[])
    and user_id = auth.uid()
  );

drop policy if exists oauth_pending_pages_insert on public.oauth_pending_pages;
create policy oauth_pending_pages_insert
  on public.oauth_pending_pages
  for insert
  to authenticated
  with check (false);

drop policy if exists oauth_pending_pages_update on public.oauth_pending_pages;
create policy oauth_pending_pages_update
  on public.oauth_pending_pages
  for update
  to authenticated
  using (false);

drop policy if exists oauth_pending_pages_delete on public.oauth_pending_pages;
create policy oauth_pending_pages_delete
  on public.oauth_pending_pages
  for delete
  to authenticated
  using (false);

-- Never expose user_token_secret_id to browser roles; zero privileges for anon
revoke all on public.oauth_pending_pages from public, anon, authenticated;
grant select (
  id,
  org_id,
  brand_id,
  platform,
  expires_at,
  created_at
) on public.oauth_pending_pages to authenticated;
