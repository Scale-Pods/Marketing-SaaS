-- ==============================================================================
-- Migration: 20261211000022_social_connections_health_failures.sql
-- Description: Track consecutive health-check failures on social_connections
--              (backend-only; not granted to authenticated or anon) so Meta
--              tokens are only marked expired after two consecutive invalid-token
--              checks.
-- ==============================================================================

alter table public.social_connections
  add column if not exists health_fail_count integer not null default 0;
