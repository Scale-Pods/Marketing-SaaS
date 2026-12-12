-- ==============================================================================
-- Migration: 20261211000017_social_connections_base.sql
-- Description: Idempotent base schema for oauth_states, social_connections,
--              and Vault secret helpers (store_social_secret, get_social_secret).
-- ==============================================================================

-- 1. One-time OAuth state tickets (10-minute TTL, service_role only)
create table if not exists public.oauth_states (
  state text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  brand_id uuid not null references public.brands(id) on delete cascade,
  platform text not null,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_oauth_states_expires_at on public.oauth_states (expires_at);

alter table public.oauth_states enable row level security;

drop policy if exists oauth_states_deny_all on public.oauth_states;
create policy oauth_states_deny_all
  on public.oauth_states
  for all
  to authenticated
  using (false)
  with check (false);

-- 2. Social OAuth connections per brand
create table if not exists public.social_connections (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references public.brands(id) on delete cascade,
  platform text not null,
  account_id text not null,
  account_name text,
  status text not null default 'connected'
    check (status in ('connected', 'expired', 'error', 'disconnected')),
  token_secret_id uuid,
  refresh_secret_id uuid,
  expires_at timestamptz,
  scopes text[],
  connected_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint social_connections_brand_platform_account_key
    unique (brand_id, platform, account_id)
);

create index if not exists idx_social_connections_brand_id
  on public.social_connections (brand_id);

alter table public.social_connections enable row level security;

-- Base SELECT policy (refined in 20261211000018_social_connections_security.sql)
drop policy if exists social_connections_select on public.social_connections;
create policy social_connections_select
  on public.social_connections
  for select
  to authenticated
  using (
    exists (
      select 1
      from public.brands b
      where b.id = social_connections.brand_id
        and private.is_member(b.org_id)
    )
  );

drop policy if exists social_connections_insert on public.social_connections;
create policy social_connections_insert
  on public.social_connections
  for insert
  to authenticated
  with check (false);

drop policy if exists social_connections_update on public.social_connections;
create policy social_connections_update
  on public.social_connections
  for update
  to authenticated
  using (false);

drop policy if exists social_connections_delete on public.social_connections;
create policy social_connections_delete
  on public.social_connections
  for delete
  to authenticated
  using (false);

-- 3. Vault secret helpers (service_role only)
create or replace function public.store_social_secret(p_secret text, p_name text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  select vault.create_secret(p_secret, p_name) into v_id;
  return v_id;
end;
$$;

alter function public.store_social_secret(text, text) owner to postgres;
revoke all on function public.store_social_secret(text, text) from public, anon, authenticated;
grant execute on function public.store_social_secret(text, text) to service_role;

create or replace function public.get_social_secret(p_secret_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_secret text;
begin
  select decrypted_secret
  into v_secret
  from vault.decrypted_secrets
  where id = p_secret_id;
  return v_secret;
end;
$$;

alter function public.get_social_secret(uuid) owner to postgres;
revoke all on function public.get_social_secret(uuid) from public, anon, authenticated;
grant execute on function public.get_social_secret(uuid) to service_role;
