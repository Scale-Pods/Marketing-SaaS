-- ==============================================================================
-- Migration: 20261211000019_social_connections_org_id.sql
-- Description: Add NOT NULL indexed org_id to social_connections (and oauth_states),
--              backfill from brands.org_id, keep synced/immutable via trigger,
--              switch SELECT RLS to private.is_member(org_id), and include org_id
--              in authenticated column SELECT grant.
-- ==============================================================================

-- 1. Trigger helper: derive org_id from brand_id on insert, keep immutable on update
create or replace function private.sync_brand_org_id()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_org_id uuid;
begin
  if tg_op = 'UPDATE' then
    if new.brand_id is distinct from old.brand_id then
      raise exception 'Cannot transfer records across brands';
    end if;
    if new.org_id is distinct from old.org_id then
      raise exception 'Cannot transfer records across organizations';
    end if;
    return new;
  end if;

  select b.org_id into v_org_id
  from public.brands b
  where b.id = new.brand_id;

  if v_org_id is null then
    raise exception 'Brand % not found', new.brand_id;
  end if;

  if new.org_id is not null and new.org_id <> v_org_id then
    raise exception 'org_id does not match brand organization';
  end if;

  new.org_id := v_org_id;
  return new;
end;
$$;

alter function private.sync_brand_org_id() owner to postgres;
revoke all on function private.sync_brand_org_id() from public, anon, authenticated;

-- 2. social_connections: add org_id, backfill from brands, set NOT NULL, FK & index
alter table public.social_connections
  add column if not exists org_id uuid references public.organizations(id) on delete cascade;

update public.social_connections sc
set org_id = b.org_id
from public.brands b
where b.id = sc.brand_id
  and sc.org_id is null;

alter table public.social_connections
  alter column org_id set not null;

create index if not exists idx_social_connections_org_id
  on public.social_connections (org_id);

drop trigger if exists trg_social_connections_sync_org on public.social_connections;
create trigger trg_social_connections_sync_org
  before insert or update on public.social_connections
  for each row execute function private.sync_brand_org_id();

-- 3. Switch social_connections SELECT policy to private.is_member(org_id) & grant org_id
drop policy if exists social_connections_select on public.social_connections;
create policy social_connections_select
  on public.social_connections
  for select
  to authenticated
  using (private.is_member(org_id));

revoke select on public.social_connections from public, anon, authenticated;
grant select (
  id, org_id, brand_id, platform, account_id, account_name,
  status, expires_at, scopes, connected_by, created_at, updated_at
) on public.social_connections to authenticated;

-- 4. oauth_states: add org_id, backfill, NOT NULL, index, trigger, and 4 per-command policies
alter table public.oauth_states
  add column if not exists org_id uuid references public.organizations(id) on delete cascade;

update public.oauth_states os
set org_id = b.org_id
from public.brands b
where b.id = os.brand_id
  and os.org_id is null;

alter table public.oauth_states
  alter column org_id set not null;

create index if not exists idx_oauth_states_org_id
  on public.oauth_states (org_id);

drop trigger if exists trg_oauth_states_sync_org on public.oauth_states;
create trigger trg_oauth_states_sync_org
  before insert or update on public.oauth_states
  for each row execute function private.sync_brand_org_id();

drop policy if exists oauth_states_deny_all on public.oauth_states;
drop policy if exists oauth_states_select on public.oauth_states;
create policy oauth_states_select
  on public.oauth_states
  for select
  to authenticated
  using (private.has_role(org_id, array['owner', 'admin']::public.org_role[]));

drop policy if exists oauth_states_insert on public.oauth_states;
create policy oauth_states_insert
  on public.oauth_states
  for insert
  to authenticated
  with check (false);

drop policy if exists oauth_states_update on public.oauth_states;
create policy oauth_states_update
  on public.oauth_states
  for update
  to authenticated
  using (false);

drop policy if exists oauth_states_delete on public.oauth_states;
create policy oauth_states_delete
  on public.oauth_states
  for delete
  to authenticated
  using (false);
