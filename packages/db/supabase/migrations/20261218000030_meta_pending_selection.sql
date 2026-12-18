-- ==============================================================================
-- Migration: 20261218000030_meta_pending_selection.sql
-- Description:
--   1. Ensure public.oauth_pending_pages exists with Vault auto-cleanup trigger
--      (matching 20261217000029_direct_social_credentials) so temporary Meta
--      user/system-user tokens are deleted from vault.secrets on finalize/expiry.
--   2. Add service_role-only Vault helpers for oauth_pending_pages (since
--      migration 29 dropped store_social_secret / get_social_secret).
--   3. Add backend-only health_fail_count to public.social_account_credentials
--      for consecutive invalid-token checks.
-- ==============================================================================

-- 1. Automatic Vault cleanup when a pending row is deleted (finalized or expired)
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

drop trigger if exists trg_oauth_pending_cleanup on public.oauth_pending_pages;
create trigger trg_oauth_pending_cleanup
  after delete on public.oauth_pending_pages
  for each row execute function private.oauth_pending_cleanup();

-- 2. Service-role-only Vault helpers for short-lived pending Meta tokens
create or replace function public.meta_pending_store_secret(p_secret text, p_name text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if p_secret is null or length(p_secret) = 0 then
    raise exception 'a secret is required';
  end if;
  select vault.create_secret(p_secret, p_name) into v_id;
  return v_id;
end;
$$;

alter function public.meta_pending_store_secret(text, text) owner to postgres;
revoke all on function public.meta_pending_store_secret(text, text) from public, anon, authenticated;
grant execute on function public.meta_pending_store_secret(text, text) to service_role;

create or replace function public.meta_pending_load_secret(p_secret_id uuid)
returns text
language sql
security definer
set search_path = ''
stable
as $$
  select decrypted_secret
  from vault.decrypted_secrets
  where id = p_secret_id;
$$;

alter function public.meta_pending_load_secret(uuid) owner to postgres;
revoke all on function public.meta_pending_load_secret(uuid) from public, anon, authenticated;
grant execute on function public.meta_pending_load_secret(uuid) to service_role;

-- 3. Backend-only consecutive health-check failure counter on social_account_credentials
alter table public.social_account_credentials
  add column if not exists health_fail_count integer not null default 0;
