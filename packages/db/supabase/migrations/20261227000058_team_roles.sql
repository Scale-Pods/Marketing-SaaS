-- ==============================================================================
-- Who a workspace is for, named custom roles, and teams
--
--   organizations    team_size and org_kind, asked once when a workspace is made (owners and admins may change them).
--   custom_roles     a saved set of screen levels with a name ("Writer"). Written only through the functions here, which
--                    also re-apply a changed role to everyone who has it. The levels themselves stay in feature_access,
--                    so what the database already enforces does not change.
--   teams            named groups of members ("Editors"), used to filter the Board.
-- ==============================================================================

-- 1. Who the workspace is for -----------------------------------------------------------
alter table public.organizations
  add column team_size text check (team_size in ('solo', '2_5', '6_10', '11_50', '50_plus')),
  add column org_kind text check (org_kind in ('business', 'agency', 'creator', 'other'));
grant update (team_size, org_kind) on public.organizations to authenticated;

-- The same function as before with two optional answers. Dropped first: a second overload would be ambiguous.
drop function public.create_organization(text, text);
create function public.create_organization(
  p_name text,
  p_slug text,
  p_team_size text default null,
  p_kind text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid;
  v_org_id uuid;
  v_clean_slug text;
  v_clean_name text;
  v_feature text;
  v_features text[] := array[
    'brand', 'intelligence', 'competitors', 'trends', 'trend_alerts',
    'strategy', 'content_factory', 'studio', 'carousel_studio',
    'video_studio', 'review', 'board', 'calendar', 'publishing',
    'analytics', 'leads', 'team'
  ];
begin
  v_user_id := (select auth.uid());
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;

  v_clean_name := trim(p_name);
  v_clean_slug := lower(trim(p_slug));

  -- Rate limit: at most 3 organizations per user per hour
  if (select count(*) from public.organizations
      where created_by = v_user_id and created_at > now() - interval '1 hour') >= 3 then
    raise exception 'Too many workspaces created recently. Please try again later.' using errcode = '54000';
  end if;

  -- Slug format validation
  if not (v_clean_slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(v_clean_slug) between 3 and 48) then
    raise exception 'Invalid slug format. Must be 3-48 characters, lowercase alphanumeric with single hyphens.'
      using errcode = '22023';
  end if;

  -- Reserved slug check
  if v_clean_slug in (
    'api', 'app', 'admin', 'auth', 'billing', 'settings', 'workspace',
    'support', 'help', 'status', 'docs', 'system', 'root', 'login',
    'signup', 'invite', 'growthos', 'scalepods'
  ) then
    raise exception 'The requested slug is reserved.' using errcode = '22023';
  end if;

  -- Suppress individual feature audit events during batch initialization
  perform set_config('app.skip_feature_audit', 'true', true);

  insert into public.organizations (name, slug, created_by, team_size, org_kind)
  values (v_clean_name, v_clean_slug, v_user_id, p_team_size, p_kind)
  returning id into v_org_id;

  insert into public.memberships (org_id, user_id, role, status)
  values (v_org_id, v_user_id, 'owner', 'active');

  foreach v_feature in array v_features loop
    insert into public.feature_access (org_id, user_id, feature, level)
    values (v_org_id, v_user_id, v_feature, 'full');
  end loop;

  insert into public.brands (org_id, name)
  values (v_org_id, v_clean_name);

  insert into public.audit_log (org_id, org_slug, actor_id, action, target_type, target_id)
  values (v_org_id, v_clean_slug, v_user_id, 'org.created', 'organization', v_org_id::text);

  return v_org_id;
end;
$$;
alter function public.create_organization(text, text, text, text) owner to postgres;
revoke all on function public.create_organization(text, text, text, text) from public, anon;
grant execute on function public.create_organization(text, text, text, text) to authenticated;

-- 2. Helpers ----------------------------------------------------------------------------

-- May the signed-in person manage this workspace's roles and teams? Owners and admins of an active workspace.
create function private.manages_workspace(p_org uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.memberships m
    join public.organizations o on o.id = m.org_id
    where m.org_id = p_org and m.user_id = (select auth.uid()) and m.status = 'active'
      and m.role in ('owner', 'admin') and o.status = 'active'
  );
$$;

insert into public.plan_limits (plan_id, key, value) values
  ('trial', 'custom_roles', 1),
  ('starter', 'custom_roles', 0),
  ('pro', 'custom_roles', 1),
  ('agency', 'custom_roles', 1),
  ('enterprise', 'custom_roles', 1);

create function private.custom_roles_on(p_org uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(private.limit_for(p_org, 'custom_roles'), 0) <> 0;
$$;

-- 3. Custom roles -----------------------------------------------------------------------
create table public.custom_roles (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  name text not null check (name = btrim(name) and char_length(name) between 1 and 40),
  description text not null default '' check (char_length(description) <= 200),
  -- the built-in role underneath, worked out from the levels; never owner or admin
  base_role public.org_role not null check (base_role in ('editor', 'reviewer', 'viewer')),
  levels jsonb not null check (jsonb_typeof(levels) = 'object'),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, id)
);
create unique index idx_custom_roles_name on public.custom_roles (org_id, lower(name));

-- No "on delete set null" for members: trg_protect_last_owner discards updates made by another trigger, which a
-- foreign key action is. delete_custom_role clears them itself; the check waits until the end of the transaction, so
-- that deleting a whole workspace (members and roles together) works in either order.
alter table public.memberships add column custom_role_id uuid;
alter table public.memberships add constraint memberships_custom_role
  foreign key (org_id, custom_role_id) references public.custom_roles (org_id, id) deferrable initially deferred;
create index idx_memberships_custom_role on public.memberships (org_id, custom_role_id);

alter table public.invitations add column custom_role_id uuid;
alter table public.invitations add constraint invitations_custom_role
  foreign key (org_id, custom_role_id) references public.custom_roles (org_id, id) on delete set null (custom_role_id);
create index idx_invitations_custom_role on public.invitations (org_id, custom_role_id);

-- A person's custom role must match their built-in role. Changing the built-in role by itself drops the custom one.
create function private.check_membership_custom_role()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and new.role <> old.role and new.custom_role_id is not distinct from old.custom_role_id
     and current_setting('app.keep_custom_role', true) is distinct from 'true' then
    new.custom_role_id := null;
  end if;
  if new.custom_role_id is not null and not exists (
    select 1 from public.custom_roles r where r.org_id = new.org_id and r.id = new.custom_role_id and r.base_role = new.role
  ) then
    raise exception 'That custom role does not fit this person' using errcode = '23514';
  end if;
  return new;
end;
$$;
create trigger trg_memberships_custom_role before insert or update on public.memberships
  for each row execute function private.check_membership_custom_role();

-- An invitation to a custom role takes its built-in role from it, before the invite rules look at the row.
create function private.set_invitation_custom_role()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.custom_role_id is not null then
    select r.base_role into new.role from public.custom_roles r where r.org_id = new.org_id and r.id = new.custom_role_id;
    if not found then
      raise exception 'That role is not in this workspace' using errcode = '23503';
    end if;
    if not private.custom_roles_on(new.org_id) then
      raise exception 'Your plan does not include custom roles' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;
create trigger trg_invitations_custom_role before insert on public.invitations
  for each row execute function private.set_invitation_custom_role();

-- Writes a role's levels over a person's access. A screen the role does not name is closed, except two that have no
-- line of their own on the role screen and follow their parent: competitors (Business) and content factory (AI Studio).
create function private.apply_role_levels(p_org uuid, p_user uuid, p_levels jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform set_config('app.skip_feature_audit', 'true', true);
  insert into public.feature_access (org_id, user_id, feature, level)
  select p_org, p_user, f.feature,
    coalesce(p_levels ->> f.feature, case f.feature when 'competitors' then p_levels ->> 'brand' when 'content_factory' then p_levels ->> 'studio' end, 'none')
  from unnest(array[
    'brand', 'intelligence', 'competitors', 'trends', 'trend_alerts', 'strategy', 'content_factory', 'studio',
    'carousel_studio', 'video_studio', 'review', 'board', 'calendar', 'publishing', 'blog', 'analytics', 'leads', 'team'
  ]) as f(feature)
  on conflict (org_id, user_id, feature) do update set level = excluded.level, updated_at = now();
  perform set_config('app.skip_feature_audit', 'false', true);
end;
$$;

-- Accepting an invitation, as before, plus the custom role it may be for. Done here and not in a trigger on the
-- invitation: trg_protect_last_owner silently discards member updates made from inside another trigger.
create or replace function public.accept_invitation(p_token text)
returns uuid
language plpgsql
security definer
set search_path = extensions, pg_temp
as $$
declare
  v_user_id uuid;
  v_user_email text;
  v_email_confirmed_at timestamptz;
  v_invitation record;
  v_token_hash text;
  v_feature text;
  v_custom public.custom_roles;
  v_features text[] := array[
    'brand', 'intelligence', 'competitors', 'trends', 'trend_alerts',
    'strategy', 'content_factory', 'studio', 'carousel_studio',
    'video_studio', 'review', 'board', 'calendar', 'publishing',
    'analytics', 'leads', 'team'
  ];
begin
  v_user_id := (select auth.uid());
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;

  -- 1. Query auth.users directly to ensure email is verified
  select email, email_confirmed_at
  into v_user_email, v_email_confirmed_at
  from auth.users
  where id = v_user_id;

  if v_user_email is null or v_email_confirmed_at is null then
    raise exception 'A verified email address is required to accept invitations.'
      using errcode = '42501';
  end if;

  -- 2. Compute token hash using pgcrypto digest
  v_token_hash := encode(digest(p_token::bytea, 'sha256'), 'hex');

  -- 3. Atomic claim with row lock, joining organizations to check status
  select i.*, o.status as org_status, o.slug as org_slug
  into v_invitation
  from public.invitations i
  join public.organizations o on o.id = i.org_id
  where i.token_hash = v_token_hash
    and i.accepted_at is null
    and i.expires_at > now()
  for update of i;

  if v_invitation is null then
    raise exception 'Invalid or expired invitation token.' using errcode = '22023';
  end if;

  -- 4. Reject invitations for inactive, suspended, or deleted organizations
  if v_invitation.org_status != 'active' then
    raise exception 'Cannot accept invitation for an inactive or suspended organization.'
      using errcode = '42501';
  end if;

  -- 5. Enforce strict email matching
  if lower(v_invitation.email) != lower(v_user_email) then
    raise exception 'This invitation was issued to a different email address.'
      using errcode = '42501';
  end if;

  -- 6. Prevent overwriting / corrupting an existing active membership
  if exists (
    select 1 from public.memberships
    where org_id = v_invitation.org_id
      and user_id = v_user_id
  ) then
    raise exception 'You are already a member of this organization.'
      using errcode = '23505';
  end if;

  -- Suppress individual feature audit events during batch initialization
  perform set_config('app.skip_feature_audit', 'true', true);

  -- The custom role this invitation is for, if any. Its built-in role is the one on the invitation.
  select * into v_custom from public.custom_roles r where r.org_id = v_invitation.org_id and r.id = v_invitation.custom_role_id;

  -- 7. Insert new membership (fails safely on conflict)
  insert into public.memberships (org_id, user_id, role, status, custom_role_id)
  values (v_invitation.org_id, v_user_id, v_invitation.role, 'active', v_custom.id);

  -- 8. Initialize Feature Access defaults for the assigned role
  foreach v_feature in array v_features loop
    insert into public.feature_access (org_id, user_id, feature, level)
    values (
      v_invitation.org_id,
      v_user_id,
      v_feature,
      case v_invitation.role
        when 'owner' then 'full'
        when 'admin' then 'full'
        when 'editor' then 'edit'
        when 'reviewer' then case when v_feature = 'review' then 'full' else 'view' end
        else 'view'
      end
    );
  end loop;

  -- A custom role replaces those defaults with its own levels.
  if v_custom.id is not null then
    perform private.apply_role_levels(v_invitation.org_id, v_user_id, v_custom.levels);
  end if;

  -- 9. Mark token accepted
  update public.invitations
  set accepted_at = now()
  where id = v_invitation.id;

  -- 10. Audit Log Entry
  insert into public.audit_log (org_id, org_slug, actor_id, action, target_type, target_id)
  values (
    v_invitation.org_id,
    v_invitation.org_slug,
    v_user_id,
    'invitation.accepted',
    'invitation',
    v_invitation.id::text
  );

  return v_invitation.org_id;
end;
$$;
revoke all on function public.accept_invitation(text) from public, anon;
grant execute on function public.accept_invitation(text) to authenticated;

-- Create a role (p_id null) or change one. A change reaches everyone who has the role, replacing one-off changes.
create function public.save_custom_role(p_org uuid, p_id uuid, p_name text, p_description text, p_levels jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name text := btrim(coalesce(p_name, ''));
  v_base public.org_role;
  v_id uuid := p_id;
  v_member record;
begin
  if not private.manages_workspace(p_org) then
    raise exception 'Only an owner or admin can manage roles' using errcode = '42501';
  end if;
  if not private.custom_roles_on(p_org) then
    raise exception 'Your plan does not include custom roles' using errcode = '42501';
  end if;
  if char_length(v_name) not between 1 and 40 then
    raise exception 'A role name is 1 to 40 characters' using errcode = '22023';
  end if;
  if lower(v_name) in ('owner', 'admin', 'editor', 'reviewer', 'viewer') then
    raise exception 'That name belongs to a built-in role' using errcode = '22023';
  end if;
  if p_levels is null or jsonb_typeof(p_levels) <> 'object' or exists (
    select 1 from jsonb_each_text(p_levels) l
    where l.key not in ('brand', 'intelligence', 'competitors', 'trends', 'trend_alerts', 'strategy', 'content_factory', 'studio',
                        'carousel_studio', 'video_studio', 'review', 'board', 'calendar', 'publishing', 'blog', 'analytics', 'leads', 'team')
      or l.value is null or l.value not in ('none', 'view', 'edit', 'full')
  ) then
    raise exception 'Those access levels are not valid' using errcode = '22023';
  end if;
  -- managing people stays with owners and admins
  if coalesce(p_levels ->> 'team', 'none') not in ('none', 'view') then
    raise exception 'Only owners and admins manage people' using errcode = '22023';
  end if;

  v_base := case
    when exists (select 1 from jsonb_each_text(p_levels) l where l.key <> 'review' and l.value in ('edit', 'full')) then 'editor'
    when p_levels ->> 'review' = 'full' then 'reviewer'
    else 'viewer'
  end;

  if v_id is null then
    if (select count(*) from public.custom_roles r where r.org_id = p_org) >= 30 then
      raise exception 'A workspace can have 30 custom roles' using errcode = '54000';
    end if;
    insert into public.custom_roles (org_id, name, description, base_role, levels, created_by)
    values (p_org, v_name, btrim(coalesce(p_description, '')), v_base, p_levels, (select auth.uid()))
    returning id into v_id;
  else
    update public.custom_roles set name = v_name, description = btrim(coalesce(p_description, '')), base_role = v_base, levels = p_levels, updated_at = now()
    where org_id = p_org and id = v_id;
    if not found then
      raise exception 'Role not found' using errcode = 'P0002';
    end if;
    perform set_config('app.keep_custom_role', 'true', true);
    update public.memberships set role = v_base, updated_at = now() where org_id = p_org and custom_role_id = v_id and role <> v_base;
    perform set_config('app.keep_custom_role', 'false', true);
    for v_member in select m.user_id from public.memberships m where m.org_id = p_org and m.custom_role_id = v_id loop
      perform private.apply_role_levels(p_org, v_member.user_id, p_levels);
    end loop;
    update public.invitations set role = v_base where org_id = p_org and custom_role_id = v_id and accepted_at is null;
  end if;

  insert into public.audit_log (org_id, org_slug, actor_id, action, target_type, target_id, metadata)
  select p_org, o.slug, (select auth.uid()), 'role.saved', 'custom_role', v_id::text, jsonb_build_object('name', v_name, 'levels', p_levels)
  from public.organizations o where o.id = p_org;
  return v_id;
end;
$$;

-- Removing a role leaves people with the access they have; unanswered invitations to it are withdrawn, because
-- accepting one afterwards would give the built-in role, which can see more than the custom one did.
create function public.delete_custom_role(p_org uuid, p_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name text;
  v_withdrawn integer;
begin
  if not private.manages_workspace(p_org) then
    raise exception 'Only an owner or admin can manage roles' using errcode = '42501';
  end if;
  select r.name into v_name from public.custom_roles r where r.org_id = p_org and r.id = p_id;
  if v_name is null then
    raise exception 'Role not found' using errcode = 'P0002';
  end if;
  delete from public.invitations where org_id = p_org and custom_role_id = p_id and accepted_at is null;
  get diagnostics v_withdrawn = row_count;
  update public.memberships set custom_role_id = null where org_id = p_org and custom_role_id = p_id;
  delete from public.custom_roles where org_id = p_org and id = p_id;
  insert into public.audit_log (org_id, org_slug, actor_id, action, target_type, target_id, metadata)
  select p_org, o.slug, (select auth.uid()), 'role.deleted', 'custom_role', p_id::text, jsonb_build_object('name', v_name)
  from public.organizations o where o.id = p_org;
  return v_withdrawn;
end;
$$;

-- Give one person a custom role. The same people rules as changing their built-in role, and never on yourself or an owner.
create function public.assign_custom_role(p_org uuid, p_user uuid, p_role_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role public.custom_roles;
  v_current public.org_role;
begin
  if not private.manages_workspace(p_org) then
    raise exception 'Only an owner or admin can change roles' using errcode = '42501';
  end if;
  if not private.custom_roles_on(p_org) then
    raise exception 'Your plan does not include custom roles' using errcode = '42501';
  end if;
  select * into v_role from public.custom_roles r where r.org_id = p_org and r.id = p_role_id;
  if v_role.id is null then
    raise exception 'Role not found' using errcode = 'P0002';
  end if;
  select m.role into v_current from public.memberships m where m.org_id = p_org and m.user_id = p_user;
  if v_current is null or v_current = 'owner' or p_user = (select auth.uid())
     or not private.can_modify_membership(p_org, p_user, v_current)
     or not private.can_create_membership(p_org, p_user, v_role.base_role)
     or not private.can_manage_feature_access(p_org, p_user) then
    raise exception 'You are not allowed to change that person''s role' using errcode = '42501';
  end if;

  perform set_config('app.keep_custom_role', 'true', true);
  update public.memberships set role = v_role.base_role, custom_role_id = v_role.id, updated_at = now() where org_id = p_org and user_id = p_user;
  perform set_config('app.keep_custom_role', 'false', true);
  perform private.apply_role_levels(p_org, p_user, v_role.levels);

  insert into public.audit_log (org_id, org_slug, actor_id, action, target_type, target_id, metadata)
  select p_org, o.slug, (select auth.uid()), 'membership.custom_role', 'membership', p_user::text, jsonb_build_object('role', v_role.name)
  from public.organizations o where o.id = p_org;
end;
$$;

-- 4. Teams ------------------------------------------------------------------------------
create table public.teams (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  name text not null check (name = btrim(name) and char_length(name) between 1 and 40),
  description text not null default '' check (char_length(description) <= 200),
  created_by uuid default auth.uid() references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, id)
);
create unique index idx_teams_name on public.teams (org_id, lower(name));

-- A key of its own, on purpose: with (org_id, team_id, user_id) as the key the API reads this table as a second path
-- between memberships and organizations, and every "my workspaces" request fails as ambiguous.
create table public.team_members (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  team_id uuid not null,
  user_id uuid not null,
  created_at timestamptz not null default now(),
  unique (org_id, team_id, user_id),
  foreign key (org_id, team_id) references public.teams (org_id, id) on delete cascade,
  foreign key (org_id, user_id) references public.memberships (org_id, user_id) on delete cascade
);
create index idx_team_members_user on public.team_members (org_id, user_id);

create function private.check_team_limit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select count(*) from public.teams t where t.org_id = new.org_id) >= 50 then
    raise exception 'A workspace can have 50 teams' using errcode = '54000';
  end if;
  return new;
end;
$$;
create trigger trg_teams_limit before insert on public.teams for each row execute function private.check_team_limit();
create trigger trg_teams_immutable_org before update on public.teams for each row execute function private.prevent_org_id_change();

-- Make or change a team and its people in one step. Runs as the caller, so row-level security decides.
create function public.save_team(p_org uuid, p_id uuid, p_name text, p_description text, p_members uuid[])
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_id uuid := p_id;
begin
  if v_id is null then
    insert into public.teams (org_id, name, description) values (p_org, btrim(p_name), btrim(coalesce(p_description, '')))
    returning id into v_id;
  else
    update public.teams set name = btrim(p_name), description = btrim(coalesce(p_description, '')), updated_at = now()
    where org_id = p_org and id = v_id;
    if not found then
      raise exception 'You are not allowed to change that team' using errcode = '42501';
    end if;
  end if;
  delete from public.team_members where org_id = p_org and team_id = v_id and not (user_id = any (coalesce(p_members, '{}')));
  insert into public.team_members (org_id, team_id, user_id)
  select p_org, v_id, u from unnest(coalesce(p_members, '{}')) as u
  on conflict do nothing;
  return v_id;
end;
$$;

-- 5. Row-level security and privileges ----------------------------------------------------
alter table public.custom_roles enable row level security;
create policy custom_roles_select on public.custom_roles for select to authenticated using (private.is_member(org_id));
create policy custom_roles_insert on public.custom_roles for insert to authenticated with check (false);
create policy custom_roles_update on public.custom_roles for update to authenticated using (false) with check (false);
create policy custom_roles_delete on public.custom_roles for delete to authenticated using (false);
revoke all on public.custom_roles from public, anon, authenticated;
grant select on public.custom_roles to authenticated;
grant all on public.custom_roles to service_role;

alter table public.teams enable row level security;
create policy teams_select on public.teams for select to authenticated using (private.is_member(org_id));
create policy teams_insert on public.teams for insert to authenticated with check (private.manages_workspace(org_id));
create policy teams_update on public.teams for update to authenticated using (private.manages_workspace(org_id)) with check (private.manages_workspace(org_id));
create policy teams_delete on public.teams for delete to authenticated using (private.manages_workspace(org_id));
revoke all on public.teams from public, anon, authenticated;
grant select, delete on public.teams to authenticated;
grant insert (org_id, name, description) on public.teams to authenticated;
grant update (name, description, updated_at) on public.teams to authenticated;
grant all on public.teams to service_role;

alter table public.team_members enable row level security;
create policy team_members_select on public.team_members for select to authenticated using (private.is_member(org_id));
create policy team_members_insert on public.team_members for insert to authenticated with check (private.manages_workspace(org_id));
create policy team_members_update on public.team_members for update to authenticated using (false) with check (false);
create policy team_members_delete on public.team_members for delete to authenticated using (private.manages_workspace(org_id));
revoke all on public.team_members from public, anon, authenticated;
grant select, insert, delete on public.team_members to authenticated;
grant all on public.team_members to service_role;

do $$
declare f text;
begin
  foreach f in array array[
    'private.check_membership_custom_role()', 'private.set_invitation_custom_role()', 'private.apply_role_levels(uuid,uuid,jsonb)',
    'private.check_team_limit()', 'private.custom_roles_on(uuid)'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
  foreach f in array array[
    'private.manages_workspace(uuid)', 'public.save_custom_role(uuid,uuid,text,text,jsonb)', 'public.delete_custom_role(uuid,uuid)',
    'public.assign_custom_role(uuid,uuid,uuid)', 'public.save_team(uuid,uuid,text,text,uuid[])'
  ] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated, service_role', f);
  end loop;
end;
$$;
