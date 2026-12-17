-- ==============================================================================
-- Migration: 20261217000029_direct_social_credentials
-- Purpose  : Let us connect channels straight through each platform's official API
--            (LinkedIn, YouTube, later Meta and X) inside the one social_accounts model.
--
--  * social_connect_states remembers which platform the customer chose, so the
--    callback never trusts the platform named in the URL.
--  * social_account_credentials keeps one encrypted login per connected account
--    (Supabase Vault). Browser roles can never read the secrets or write the table; only
--    the server can, through two service-role functions. Owners and admins may read the
--    expiry date and scopes (to show "reconnect soon"), never the secret ids.
--  * Removing a channel removes its login: deleting the account cascades to the
--    credentials row, and a trigger deletes the Vault secrets.
--  * Retires the earlier edge-function tables (social_connections, oauth_states) that
--    were created by hand, outside migrations. They only held two disconnected test rows.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. Connect state: which platform was chosen
-- ------------------------------------------------------------------------------
alter table public.social_connect_states
  add column platform text check (platform is null or platform in ('instagram', 'facebook', 'linkedin', 'linkedin_page', 'youtube', 'x', 'tiktok', 'threads', 'pinterest'));

drop function public.consume_connect_state(text);
create function public.consume_connect_state(p_hash text)
returns table (org_id uuid, brand_id uuid, user_id uuid, platform text)
language sql
security definer
set search_path = ''
as $$
  update public.social_connect_states s
     set used_at = now()
   where s.state_hash = p_hash and s.used_at is null and s.expires_at > now()
  returning s.org_id, s.brand_id, s.user_id, s.platform;
$$;
alter function public.consume_connect_state(text) owner to postgres;
revoke all on function public.consume_connect_state(text) from public, anon, authenticated;
grant execute on function public.consume_connect_state(text) to service_role;

-- ------------------------------------------------------------------------------
-- 2. Credentials: one encrypted login per connected account
-- ------------------------------------------------------------------------------
create table public.social_account_credentials (
  social_account_id uuid primary key references public.social_accounts(id) on delete cascade,
  org_id uuid not null references public.organizations(id) on delete cascade,
  access_secret_id uuid not null,
  refresh_secret_id uuid,
  expires_at timestamptz,
  scopes text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index idx_social_account_credentials_org on public.social_account_credentials (org_id);

alter table public.social_account_credentials enable row level security;

-- Owners and admins may see WHEN a login expires (to show "reconnect soon"), never the secret ids or the secrets.
-- Nobody signed in can write. Four per-command policies keep it inside the standard policy catalogue.
create policy social_account_credentials_select on public.social_account_credentials for select to authenticated
  using (private.has_role(org_id, array['owner', 'admin']::public.org_role[]));
create policy social_account_credentials_insert on public.social_account_credentials for insert to authenticated with check (false);
create policy social_account_credentials_update on public.social_account_credentials for update to authenticated using (false) with check (false);
create policy social_account_credentials_delete on public.social_account_credentials for delete to authenticated using (false);

revoke all on public.social_account_credentials from anon, authenticated;
grant select (social_account_id, org_id, expires_at, scopes, created_at, updated_at) on public.social_account_credentials to authenticated;

-- When a credentials row goes (disconnect, or its account is deleted), its secrets go too.
create or replace function private.social_credentials_cleanup()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from vault.secrets where id in (old.access_secret_id, old.refresh_secret_id);
  return old;
end;
$$;
alter function private.social_credentials_cleanup() owner to postgres;
revoke all on function private.social_credentials_cleanup() from public, anon, authenticated;

create trigger trg_social_credentials_cleanup
  after delete on public.social_account_credentials
  for each row execute function private.social_credentials_cleanup();

-- Save (or replace) the login for one account. org_id always comes from the account row, never from the caller.
--   p_replace = true : a fresh connection. The refresh token becomes exactly what was given (possibly none).
--   p_replace = false: a refresh. A missing refresh token keeps the one we already hold.
create or replace function public.social_credentials_save(
  p_account uuid, p_access text, p_refresh text, p_expires timestamptz, p_scopes text[], p_replace boolean
) returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_org uuid;
  v_row public.social_account_credentials;
  v_access uuid;
  v_refresh uuid;
begin
  if p_access is null or length(p_access) = 0 then
    raise exception 'an access token is required';
  end if;
  select a.org_id into v_org from public.social_accounts a where a.id = p_account;
  if v_org is null then
    raise exception 'social account not found';
  end if;

  select * into v_row from public.social_account_credentials where social_account_id = p_account for update;
  if found then
    perform vault.update_secret(v_row.access_secret_id, p_access);
    v_access := v_row.access_secret_id;
    if p_refresh is not null then
      if v_row.refresh_secret_id is null then
        v_refresh := vault.create_secret(p_refresh, 'social_refresh:' || p_account || ':' || gen_random_uuid());
      else
        perform vault.update_secret(v_row.refresh_secret_id, p_refresh);
        v_refresh := v_row.refresh_secret_id;
      end if;
    elsif p_replace then
      v_refresh := null;
    else
      v_refresh := v_row.refresh_secret_id;
    end if;
    update public.social_account_credentials
       set access_secret_id = v_access,
           refresh_secret_id = v_refresh,
           expires_at = p_expires,
           scopes = coalesce(p_scopes, '{}'),
           updated_at = now()
     where social_account_id = p_account;
    -- A reconnect that came without a refresh token must not leave the old one behind.
    if p_replace and p_refresh is null and v_row.refresh_secret_id is not null then
      delete from vault.secrets where id = v_row.refresh_secret_id;
    end if;
  else
    v_access := vault.create_secret(p_access, 'social_access:' || p_account || ':' || gen_random_uuid());
    if p_refresh is not null then
      v_refresh := vault.create_secret(p_refresh, 'social_refresh:' || p_account || ':' || gen_random_uuid());
    end if;
    insert into public.social_account_credentials (social_account_id, org_id, access_secret_id, refresh_secret_id, expires_at, scopes)
      values (p_account, v_org, v_access, v_refresh, p_expires, coalesce(p_scopes, '{}'));
  end if;
end;
$$;

create or replace function public.social_credentials_load(p_account uuid)
returns table (access_token text, refresh_token text, expires_at timestamptz, scopes text[])
language sql
security definer
set search_path = ''
stable
as $$
  select a.decrypted_secret, r.decrypted_secret, c.expires_at, c.scopes
    from public.social_account_credentials c
    join vault.decrypted_secrets a on a.id = c.access_secret_id
    left join vault.decrypted_secrets r on r.id = c.refresh_secret_id
   where c.social_account_id = p_account;
$$;

alter function public.social_credentials_save(uuid, text, text, timestamptz, text[], boolean) owner to postgres;
alter function public.social_credentials_load(uuid) owner to postgres;
revoke all on function public.social_credentials_save(uuid, text, text, timestamptz, text[], boolean) from public, anon, authenticated;
revoke all on function public.social_credentials_load(uuid) from public, anon, authenticated;
grant execute on function public.social_credentials_save(uuid, text, text, timestamptz, text[], boolean) to service_role;
grant execute on function public.social_credentials_load(uuid) to service_role;

-- ------------------------------------------------------------------------------
-- 3. Retire the hand-made edge-function tables (and their Vault secrets), if present
-- ------------------------------------------------------------------------------
do $$
begin
  if to_regclass('public.social_connections') is not null then
    delete from vault.secrets where id in (
      select token_secret_id from public.social_connections where token_secret_id is not null
      union
      select refresh_secret_id from public.social_connections where refresh_secret_id is not null
    );
    drop table public.social_connections cascade;
  end if;
end;
$$;
drop table if exists public.oauth_states cascade;
drop function if exists public.store_social_secret(text, text);
drop function if exists public.get_social_secret(uuid);
drop function if exists public.delete_social_secret(uuid);
