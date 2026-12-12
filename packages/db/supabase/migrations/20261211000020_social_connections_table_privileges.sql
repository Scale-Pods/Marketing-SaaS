-- ==============================================================================
-- Migration: 20261211000020_social_connections_table_privileges.sql
-- Description: Revoke all default table privileges from public, anon, and
--              authenticated on social_connections and oauth_states, and grant
--              column-level SELECT only on non-secret columns to authenticated.
--              Leaves service_role privileges untouched.
-- ==============================================================================

-- 1. social_connections: revoke all from public/anon/authenticated, grant non-secret SELECT
revoke all on public.social_connections from public, anon, authenticated;

grant select (
  id,
  org_id,
  brand_id,
  platform,
  account_id,
  account_name,
  status,
  expires_at,
  scopes,
  connected_by,
  created_at,
  updated_at
) on public.social_connections to authenticated;

-- 2. oauth_states: revoke all from public/anon/authenticated, grant non-secret SELECT
--    needed for isolation.sql's positive-control SELECT (never state or code_verifier)
revoke all on public.oauth_states from public, anon, authenticated;

grant select (
  org_id,
  brand_id,
  platform,
  expires_at,
  created_at
) on public.oauth_states to authenticated;
