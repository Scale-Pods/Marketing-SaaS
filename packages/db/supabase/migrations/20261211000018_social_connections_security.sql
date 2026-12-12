-- ==============================================================================
-- Migration: 20261211000018_social_connections_security.sql
-- Description: Lock down social_connections SELECT policy to workspace members,
--              restrict SELECT columns away from secret IDs, and add
--              delete_social_secret() for service_role cleanup on disconnect.
-- ==============================================================================

-- 1. Delete a Vault secret by id (service_role only)
create or replace function public.delete_social_secret(p_secret_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from vault.secrets where id = p_secret_id;
end;
$$;

alter function public.delete_social_secret(uuid) owner to postgres;
revoke all on function public.delete_social_secret(uuid) from public, anon, authenticated;
grant execute on function public.delete_social_secret(uuid) to service_role;

-- 2. Drop any existing SELECT policies on social_connections (e.g. "see own connections")
do $$
declare
  pol record;
begin
  for pol in
    select policyname
    from pg_policies
    where schemaname = 'public'
      and tablename = 'social_connections'
      and cmd = 'SELECT'
  loop
    execute format('drop policy if exists %I on public.social_connections', pol.policyname);
  end loop;
end $$;

-- 3. Replace with workspace-member brand access check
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

-- 4. Never expose token_secret_id or refresh_secret_id to browser roles
revoke select on public.social_connections from public, anon, authenticated;
grant select (
  id, brand_id, platform, account_id, account_name,
  status, expires_at, scopes, connected_by, created_at, updated_at
) on public.social_connections to authenticated;
