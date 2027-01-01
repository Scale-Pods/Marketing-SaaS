-- ==============================================================================
-- Migration: 20270102000075_ai_apps.sql
-- Adds: Growth OS can be used from other AI apps (Claude and others) through the Model Context Protocol.
--
--   * ai_app_connections: one row for each app a person connected to one workspace, with the rights they gave it:
--       look    - look things up
--       prepare - also prepare steps, which the person carries out with a button in Growth OS
--       act     - also carry out the ordinary ones after the person said yes in that app
--     Whatever they chose, an app never gets more than the person's own access, which is checked at every call.
--   * ai_app_tokens: the keys we give an app, kept only as hashes. They open our connection address and nothing else. The app
--     never receives a database sign-in: the one used for its calls stays in the Vault and never leaves the server.
--   * A prepared step is an Ask AI card without a chat. It is pressed, or carried out, by the same code.
--   * An owner or admin can switch this off for the workspace (ai_chat_settings.apps_on).
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. Connections and keys
-- ------------------------------------------------------------------------------
create table public.ai_app_connections (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  client_id text not null check (length(client_id) between 1 and 4000),
  -- what the app calls itself, and the address it comes from: the second cannot be made up
  app_name text not null check (length(app_name) between 1 and 120),
  app_host text not null check (length(app_host) between 1 and 255),
  rights text not null check (rights in ('look', 'prepare', 'act')),
  -- the person had passed two-factor when they allowed it
  two_factor boolean not null default false,
  -- where the person is, so that "today" and planned times are theirs
  time_zone text not null default 'UTC' check (length(time_zone) between 1 and 60),
  session_secret_id uuid,
  session_id uuid,
  -- null until the app has collected its keys
  connected_at timestamptz,
  last_used_at timestamptz,
  created_at timestamptz not null default now(),
  unique (id, org_id)
);
create index idx_ai_app_connections_org on public.ai_app_connections (org_id, created_at desc);
create index idx_ai_app_connections_user on public.ai_app_connections (user_id, org_id);

create table public.ai_app_tokens (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  connection_id uuid not null,
  kind text not null check (kind in ('code', 'access', 'refresh')),
  hash text not null unique check (hash ~ '^[0-9a-f]{64}$'),
  -- of a code: what the app has to show to collect its keys
  challenge text,
  redirect_uri text,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now(),
  foreign key (connection_id, org_id) references public.ai_app_connections (id, org_id) on delete cascade,
  check ((kind = 'code') = (challenge is not null and redirect_uri is not null))
);
create index idx_ai_app_tokens_org on public.ai_app_tokens (org_id);
create index idx_ai_app_tokens_connection on public.ai_app_tokens (connection_id, kind);

create trigger trg_ai_app_connections_immutable_org before update on public.ai_app_connections
  for each row execute function private.prevent_org_id_change();
create trigger trg_ai_app_tokens_immutable_org before update on public.ai_app_tokens
  for each row execute function private.prevent_org_id_change();

alter table public.ai_app_connections enable row level security;
alter table public.ai_app_tokens enable row level security;
-- Your own, and for owners and admins everyone's: they have to know what can reach the workspace.
create policy ai_app_connections_select on public.ai_app_connections for select to authenticated
  using (private.is_member(org_id) and (user_id = (select auth.uid()) or private.has_role(org_id, array['owner', 'admin']::public.org_role[])));
create policy ai_app_connections_insert on public.ai_app_connections for insert to authenticated with check (false);
create policy ai_app_connections_update on public.ai_app_connections for update to authenticated using (false);
create policy ai_app_connections_delete on public.ai_app_connections for delete to authenticated using (false);
create policy ai_app_tokens_select on public.ai_app_tokens for select to authenticated using (false);
create policy ai_app_tokens_insert on public.ai_app_tokens for insert to authenticated with check (false);
create policy ai_app_tokens_update on public.ai_app_tokens for update to authenticated using (false);
create policy ai_app_tokens_delete on public.ai_app_tokens for delete to authenticated using (false);
revoke all on public.ai_app_connections, public.ai_app_tokens from public, anon, authenticated;
grant select (id, org_id, user_id, app_name, app_host, rights, connected_at, last_used_at, created_at) on public.ai_app_connections to authenticated;
grant all on public.ai_app_connections, public.ai_app_tokens to service_role;

-- A connection that goes takes its stored sign-in with it, and ends it.
create function private.ai_app_cleanup()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from vault.secrets where id = old.session_secret_id;
  delete from auth.sessions where id = old.session_id and user_id = old.user_id;
  return old;
end;
$$;
create trigger trg_ai_app_cleanup after delete on public.ai_app_connections
  for each row execute function private.ai_app_cleanup();

-- ------------------------------------------------------------------------------
-- 2. The workspace's switch
-- ------------------------------------------------------------------------------
alter table public.ai_chat_settings add column apps_on boolean not null default true;
grant select (apps_on) on public.ai_chat_settings to authenticated;

create function public.ai_apps_allow(p_org uuid, p_on boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_on is null or not private.has_role(p_org, array['owner', 'admin']::public.org_role[]) then
    raise exception 'Only the owner and admins decide this.' using errcode = '42501';
  end if;
  insert into public.ai_chat_settings (org_id, apps_on, updated_by) values (p_org, p_on, (select auth.uid()))
  on conflict (org_id) do update set apps_on = excluded.apps_on, updated_by = excluded.updated_by, updated_at = now();
end;
$$;

create function private.ai_apps_on(p_org uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select s.apps_on from public.ai_chat_settings s where s.org_id = p_org), true);
$$;

-- ------------------------------------------------------------------------------
-- 3. Connecting, by the server only
-- ------------------------------------------------------------------------------
-- The person said yes. Keeps what they agreed to, and a code the app can swap for its keys once, within five minutes.
create function public.ai_app_connect(p_org uuid, p_user uuid, p_client text, p_name text, p_host text, p_rights text, p_two_factor boolean, p_time_zone text, p_code text, p_challenge text, p_redirect text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role public.org_role;
  v_id uuid;
begin
  select m.role into v_role from public.memberships m where m.org_id = p_org and m.user_id = p_user and m.status = 'active';
  if v_role is null then
    raise exception 'You are not in this workspace.' using errcode = '42501';
  end if;
  if not private.ai_apps_on(p_org) then
    raise exception 'AI apps are switched off in this workspace. An owner or admin can change that in Settings, AI apps.' using errcode = '42501';
  end if;
  if v_role = 'viewer' and p_rights <> 'look' then
    raise exception 'Viewers can only let an app look things up.' using errcode = '42501';
  end if;
  -- ones never collected, or whose keys have all run out
  delete from public.ai_app_connections c where c.user_id = p_user
    and not exists (select 1 from public.ai_app_tokens t where t.connection_id = c.id and t.expires_at > now() and (t.used_at is null or t.kind = 'refresh'));
  if (select count(*) from public.ai_app_connections c where c.user_id = p_user and c.org_id = p_org) >= 20 then
    raise exception 'You have 20 AI apps connected. Remove one first.' using errcode = '22023';
  end if;
  insert into public.ai_app_connections (org_id, user_id, client_id, app_name, app_host, rights, two_factor, time_zone)
  values (p_org, p_user, p_client, p_name, p_host, p_rights, coalesce(p_two_factor, false), coalesce(nullif(p_time_zone, ''), 'UTC')) returning id into v_id;
  insert into public.ai_app_tokens (org_id, connection_id, kind, hash, challenge, redirect_uri, expires_at)
  values (p_org, v_id, 'code', p_code, p_challenge, p_redirect, now() + interval '5 minutes');
  return v_id;
end;
$$;

-- A new pair of keys: one for an hour, and one to renew it with, for 60 days from its last use.
create function private.ai_app_keys(c public.ai_app_connections, p_access text, p_refresh text)
returns void
language sql
security definer
set search_path = ''
as $$
  delete from public.ai_app_tokens t where t.connection_id = c.id and (t.expires_at < now() or (t.kind = 'refresh' and t.used_at < now() - interval '1 day'));
  insert into public.ai_app_tokens (org_id, connection_id, kind, hash, expires_at)
  values (c.org_id, c.id, 'access', p_access, now() + interval '1 hour'), (c.org_id, c.id, 'refresh', p_refresh, now() + interval '60 days');
$$;

-- The app swaps its code. p_challenge is worked out by the server from the secret the app shows. A code shown twice ends the
-- connection: somebody else may have it.
create function public.ai_app_exchange(p_code text, p_client text, p_redirect text, p_challenge text, p_access text, p_refresh text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  t public.ai_app_tokens%rowtype;
  c public.ai_app_connections%rowtype;
begin
  select * into t from public.ai_app_tokens x where x.hash = p_code and x.kind = 'code' for update;
  if t.id is null then return false; end if;
  select * into c from public.ai_app_connections x where x.id = t.connection_id for update;
  if t.used_at is not null then
    delete from public.ai_app_connections x where x.id = c.id;
    return false;
  end if;
  if t.expires_at <= now() or c.client_id is distinct from p_client or t.redirect_uri is distinct from p_redirect or t.challenge is distinct from p_challenge then
    return false;
  end if;
  update public.ai_app_tokens x set used_at = now() where x.id = t.id;
  update public.ai_app_connections x set connected_at = now() where x.id = c.id;
  perform private.ai_app_keys(c, p_access, p_refresh);
  return true;
end;
$$;

-- The app renews its keys. The old renewal key still works for a minute, for an answer that got lost on the way; after that,
-- using it again ends the connection.
create function public.ai_app_renew(p_old text, p_client text, p_access text, p_refresh text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  t public.ai_app_tokens%rowtype;
  c public.ai_app_connections%rowtype;
begin
  select * into t from public.ai_app_tokens x where x.hash = p_old and x.kind = 'refresh' for update;
  if t.id is null then return false; end if;
  select * into c from public.ai_app_connections x where x.id = t.connection_id for update;
  if t.expires_at <= now() or c.client_id is distinct from p_client then return false; end if;
  if t.used_at < now() - interval '1 minute' then
    delete from public.ai_app_connections x where x.id = c.id;
    return false;
  end if;
  update public.ai_app_tokens x set used_at = coalesce(x.used_at, now()) where x.id = t.id;
  perform private.ai_app_keys(c, p_access, p_refresh);
  return true;
end;
$$;

-- Who a key belongs to, or nothing. Asked at every call, so leaving the workspace or the switch takes effect at once.
create function public.ai_app_open(p_access text)
returns table (connection_id uuid, org_id uuid, user_id uuid, app_name text, rights text, two_factor boolean, time_zone text, session text)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  c public.ai_app_connections%rowtype;
  v_role public.org_role;
begin
  select x.* into c from public.ai_app_connections x join public.ai_app_tokens t on t.connection_id = x.id
    where t.hash = p_access and t.kind = 'access' and t.expires_at > now();
  if c.id is null or not private.ai_apps_on(c.org_id) then return; end if;
  select m.role into v_role from public.memberships m where m.org_id = c.org_id and m.user_id = c.user_id and m.status = 'active';
  if v_role is null then return; end if;
  if c.last_used_at is null or c.last_used_at < now() - interval '1 minute' then
    update public.ai_app_connections x set last_used_at = now() where x.id = c.id;
  end if;
  return query select c.id, c.org_id, c.user_id, c.app_name, case when v_role = 'viewer' then 'look' else c.rights end, c.two_factor, c.time_zone,
    (select d.decrypted_secret from vault.decrypted_secrets d where d.id = c.session_secret_id);
end;
$$;

-- The sign-in the server uses for this connection's calls.
create function public.ai_app_session_save(p_connection uuid, p_session text, p_session_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  c public.ai_app_connections%rowtype;
begin
  select * into c from public.ai_app_connections x where x.id = p_connection for update;
  if c.id is null then return; end if;
  if c.session_secret_id is null then
    c.session_secret_id := vault.create_secret(p_session, 'ai_app:' || c.id);
  else
    perform vault.update_secret(c.session_secret_id, p_session);
  end if;
  if c.session_id is distinct from p_session_id then
    delete from auth.sessions s where s.id = c.session_id and s.user_id = c.user_id;
  end if;
  update public.ai_app_connections x set session_secret_id = c.session_secret_id, session_id = p_session_id where x.id = c.id;
end;
$$;

-- Your own, or anyone's for an owner or admin.
create function public.ai_app_remove(p_connection uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name text;
begin
  delete from public.ai_app_connections c where c.id = p_connection and private.is_member(c.org_id)
    and (c.user_id = (select auth.uid()) or private.has_role(c.org_id, array['owner', 'admin']::public.org_role[]))
  returning c.app_name into v_name;
  return v_name;
end;
$$;

-- The app gives its keys back.
create function public.ai_app_give_back(p_key text)
returns void
language sql
security definer
set search_path = ''
as $$
  delete from public.ai_app_connections c using public.ai_app_tokens t where t.hash = p_key and t.kind in ('access', 'refresh') and c.id = t.connection_id;
$$;

-- After a password change: every app this person connected, in every workspace.
create function public.ai_apps_remove_mine()
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_n int;
begin
  delete from public.ai_app_connections c where c.user_id = (select auth.uid());
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

-- ------------------------------------------------------------------------------
-- 4. Steps an app prepared: cards without a chat
-- ------------------------------------------------------------------------------
alter table public.ai_chat_actions alter column chat_id drop not null;
alter table public.ai_chat_actions alter column message_id drop not null;
alter table public.ai_chat_actions add column connection_id uuid references public.ai_app_connections(id) on delete set null;
alter table public.ai_chat_actions add column app_name text check (app_name is null or length(app_name) <= 120);
-- carried out by the app after the person said yes there, not with the button here
alter table public.ai_chat_actions add column by_app boolean not null default false;
alter table public.ai_chat_actions add constraint ai_chat_actions_from check ((chat_id is null) = (message_id is null) and (message_id is null) = (app_name is not null));
create index idx_ai_chat_actions_connection on public.ai_chat_actions (connection_id, created_at) where connection_id is not null;

create function public.ai_app_step_add(p_connection uuid, p_kind text, p_params jsonb, p_show jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  c public.ai_app_connections%rowtype;
  v_id uuid;
begin
  select * into c from public.ai_app_connections x where x.id = p_connection for update;
  if c.id is null or c.rights = 'look' then
    raise exception 'This app may only look things up.' using errcode = '42501';
  end if;
  if (select count(*) from public.ai_chat_actions a where a.connection_id = c.id and a.created_at > now() - interval '1 day') >= 100 then
    raise exception 'This app has prepared 100 steps in a day. Try again tomorrow.' using errcode = '22023';
  end if;
  insert into public.ai_chat_actions (org_id, user_id, kind, params, show, connection_id, app_name)
  values (c.org_id, c.user_id, p_kind, p_params, p_show, c.id, c.app_name) returning id into v_id;
  return v_id;
end;
$$;

-- May the app carry this step out itself? What goes public, repeats by itself or approves a plan always needs the button.
create function public.ai_app_step_take(p_connection uuid, p_step uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  c public.ai_app_connections%rowtype;
  a public.ai_chat_actions%rowtype;
begin
  select * into c from public.ai_app_connections x where x.id = p_connection for update;
  select * into a from public.ai_chat_actions x where x.id = p_step and x.connection_id = p_connection and x.user_id = c.user_id for update;
  if c.id is null or a.id is null then
    raise exception 'NOT_FOUND' using errcode = 'P0002';
  end if;
  if c.rights <> 'act' or a.kind in ('schedule_posts', 'repeat_plans') or (a.kind = 'make_posts' and coalesce(a.params ->> 'approve', 'true') <> 'false') then
    raise exception 'NEEDS_BUTTON' using errcode = '42501';
  end if;
  if a.status <> 'pending' then
    raise exception 'That step is % already.', case a.status when 'done' then 'done' when 'dismissed' then 'dismissed' else 'being done' end using errcode = '22023';
  end if;
  if a.created_at < now() - interval '1 hour' then
    raise exception 'That step was prepared more than an hour ago. Prepare it again, so its price and dates are right.' using errcode = '22023';
  end if;
  if (select count(*) from public.ai_chat_actions x where x.connection_id = c.id and x.by_app and x.decided_at > now() - interval '1 day') >= 30 then
    raise exception 'This app has carried out 30 steps in a day. The person can still press the button.' using errcode = '22023';
  end if;
  update public.ai_chat_actions x set by_app = true where x.id = a.id;
  return a.kind;
end;
$$;

-- As in 20270101000074 and 20261231000066: a card of an app has no answer to wait for.
create or replace function public.ai_chat_action_claim(p_action uuid, p_user uuid)
returns table (kind text, params jsonb)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  a public.ai_chat_actions%rowtype;
begin
  select * into a from public.ai_chat_actions x where x.id = p_action and x.user_id = p_user for update;
  if a.id is null or a.kind in ('create_task', 'change_task', 'send_for_check')
     or not exists (select 1 from public.memberships m where m.org_id = a.org_id and m.user_id = p_user and m.status = 'active')
     or (a.message_id is not null and not exists (select 1 from public.ai_chat_messages m where m.id = a.message_id and m.status in ('done', 'stopped'))) then
    raise exception 'NOT_FOUND' using errcode = 'P0002';
  end if;
  if a.status = 'done' then
    raise exception 'That was done already.' using errcode = '22023';
  elsif a.status = 'dismissed' then
    raise exception 'That card was dismissed. Ask again if you still want it.' using errcode = '22023';
  elsif a.status = 'running' and a.claimed_at > now() - interval '10 minutes' then
    raise exception 'It is being done already.' using errcode = '22023';
  end if;
  update public.ai_chat_actions x set status = 'running', claimed_at = now() where x.id = a.id;
  return query select a.kind, a.params;
end;
$$;

create or replace function public.ai_chat_action_confirm(p_action uuid)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  a public.ai_chat_actions%rowtype;
  p jsonb;
  t public.tickets%rowtype;
  v_number int;
  v_id uuid;
begin
  -- held, so a second press waits and then finds it done
  select * into a from public.ai_chat_actions x where x.id = p_action and x.user_id = (select auth.uid()) for update;
  if a.id is null or not private.is_member(a.org_id) then
    raise exception 'NOT_FOUND' using errcode = 'P0002';
  end if;
  if a.status = 'done' then
    return a.ticket_number;
  end if;
  if a.status = 'dismissed' then
    raise exception 'That card was dismissed. Ask again if you still want it.' using errcode = '22023';
  end if;
  if a.message_id is not null and not exists (select 1 from public.ai_chat_messages m where m.id = a.message_id and m.status in ('done', 'stopped')) then
    raise exception 'NOT_FOUND' using errcode = 'P0002';
  end if;
  p := a.params;

  if a.kind = 'create_task' then
    v_id := public.board_create_ticket(
      a.org_id, p ->> 'title', coalesce(p ->> 'description', ''), coalesce(p ->> 'type', 'task'), coalesce(p ->> 'priority', 'medium'), 'not_started',
      nullif(p ->> 'brand_id', '')::uuid, nullif(p ->> 'assignee_id', '')::uuid, nullif(p ->> 'reviewer_id', '')::uuid, nullif(p ->> 'due_date', '')::date,
      p_project => nullif(p ->> 'project_id', '')::uuid);
    select x.number into v_number from public.tickets x where x.id = v_id;
  else
    select * into t from public.tickets x where x.id = nullif(p ->> 'ticket_id', '')::uuid and x.org_id = a.org_id;
    if t.id is null then
      raise exception 'That task no longer exists.' using errcode = 'P0002';
    end if;
    v_number := t.number;
    if a.kind = 'change_task' then
      if jsonb_typeof(p -> 'changes') is distinct from 'object' or p -> 'changes' = '{}'::jsonb
         or (p -> 'changes') - array['assignee_id', 'reviewer_id', 'due_date', 'priority'] <> '{}'::jsonb then
        raise exception 'That cannot be changed from a card.' using errcode = '22023';
      end if;
      perform public.board_update_ticket(t.id, p -> 'changes');
    else
      if t.status in ('done', 'in_review') then
        raise exception 'That task is already %.', case t.status when 'done' then 'finished' else 'waiting to be checked' end using errcode = '22023';
      end if;
      perform public.board_move_ticket(t.id, 'in_review');
    end if;
  end if;

  update public.ai_chat_actions x set status = 'done', ticket_number = v_number, decided_at = now() where x.id = a.id;
  return v_number;
end;
$$;

do $$
declare f text;
begin
  foreach f in array array['private.ai_app_cleanup()', 'private.ai_apps_on(uuid)', 'private.ai_app_keys(public.ai_app_connections, text, text)', 'public.ai_apps_allow(uuid, boolean)', 'public.ai_app_remove(uuid)', 'public.ai_apps_remove_mine()',
    'public.ai_app_connect(uuid, uuid, text, text, text, text, boolean, text, text, text, text)', 'public.ai_app_exchange(text, text, text, text, text, text)', 'public.ai_app_renew(text, text, text, text)', 'public.ai_app_open(text)', 'public.ai_app_give_back(text)',
    'public.ai_app_session_save(uuid, text, uuid)', 'public.ai_app_step_add(uuid, text, jsonb, jsonb)', 'public.ai_app_step_take(uuid, uuid)'] loop
    execute format('alter function %s owner to postgres', f);
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
end;
$$;
grant execute on function public.ai_apps_allow(uuid, boolean), public.ai_app_remove(uuid), public.ai_apps_remove_mine() to authenticated, service_role;
grant execute on function public.ai_app_connect(uuid, uuid, text, text, text, text, boolean, text, text, text, text), public.ai_app_exchange(text, text, text, text, text, text), public.ai_app_renew(text, text, text, text), public.ai_app_open(text), public.ai_app_give_back(text),
  public.ai_app_session_save(uuid, text, uuid), public.ai_app_step_add(uuid, text, jsonb, jsonb), public.ai_app_step_take(uuid, uuid) to service_role;
