-- Client View. A client is NOT a member of the workspace: they have no row in memberships, so every existing rule
-- refuses them everything. What they may see or do goes through the client_* functions below and nothing else.

-- ------------------------------------------------------------------------------
-- Who the clients are, and which projects each is shown
-- ------------------------------------------------------------------------------
create table public.client_people (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  email text not null check (email = lower(btrim(email)) and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' and char_length(email) <= 254),
  name text not null check (name = btrim(name) and char_length(name) between 1 and 80),
  user_id uuid references auth.users(id) on delete set null,
  -- only a hash of the invite link is kept; it is cleared once used
  token_hash text,
  token_expires_at timestamptz,
  invited_by uuid references auth.users(id) on delete set null,
  accepted_at timestamptz,
  removed_at timestamptz,
  created_at timestamptz not null default now(),
  unique (org_id, id),
  unique (org_id, email)
);
create unique index idx_client_people_token on public.client_people (token_hash) where token_hash is not null;
create index idx_client_people_user on public.client_people (user_id) where user_id is not null;

create table public.client_projects (
  org_id uuid not null references public.organizations(id) on delete cascade,
  client_id uuid not null,
  project_id uuid not null,
  created_at timestamptz not null default now(),
  primary key (org_id, client_id, project_id),
  foreign key (org_id, client_id) references public.client_people (org_id, id) on delete cascade,
  foreign key (org_id, project_id) references public.projects (org_id, id) on delete cascade
);
create index idx_client_projects_project on public.client_projects (org_id, project_id);

do $$
declare t text;
begin
  foreach t in array array['client_people', 'client_projects'] loop
    execute format('create trigger trg_%s_immutable_org before update on public.%I for each row execute function private.prevent_org_id_change()', t, t);
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy %I on public.%I for select to authenticated using (private.feature_level(org_id, ''board'') >= 1)', t || '_select', t);
    execute format('create policy %I on public.%I for insert to authenticated with check (false)', t || '_insert', t);
    execute format('create policy %I on public.%I for update to authenticated using (false) with check (false)', t || '_update', t);
    execute format('create policy %I on public.%I for delete to authenticated using (false)', t || '_delete', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
end;
$$;
grant select on public.client_projects to authenticated;
-- the link's hash is never read by anyone signed in
grant select (id, org_id, email, name, user_id, invited_by, accepted_at, removed_at, token_expires_at, created_at) on public.client_people to authenticated;

-- ------------------------------------------------------------------------------
-- What a task, a version and a comment remember about the client
-- ------------------------------------------------------------------------------
alter table public.tickets add column client_hidden boolean not null default false;
alter table public.tickets add column client_state text check (client_state in ('awaiting', 'changes', 'approved'));
alter table public.tickets add column client_version_id uuid;
alter table public.tickets add column client_brief_by uuid;
alter table public.tickets add column client_brief_text text check (char_length(client_brief_text) <= 5000);
alter table public.tickets add constraint tickets_client_version_fk
  foreign key (org_id, id, client_version_id) references public.ticket_versions (org_id, ticket_id, id) on delete set null (client_version_id);
alter table public.tickets add constraint tickets_client_brief_fk
  foreign key (org_id, client_brief_by) references public.client_people (org_id, id) on delete set null (client_brief_by);

alter table public.ticket_versions add column sent_to_client_at timestamptz;
alter table public.ticket_versions add column client_decision text check (client_decision in ('approved', 'changes'));
alter table public.ticket_versions add column client_note text check (char_length(client_note) <= 1000);

alter table public.ticket_comments add column client_visible boolean not null default false;
alter table public.ticket_comments add column client_id uuid;
alter table public.ticket_comments add constraint ticket_comments_client_fk
  foreign key (org_id, client_id) references public.client_people (org_id, id) on delete set null (client_id);

alter table public.ticket_activity drop constraint ticket_activity_action_check;
alter table public.ticket_activity add constraint ticket_activity_action_check
  check (action in ('created', 'assigned', 'moved', 'submitted', 'accepted', 'sent_back', 'edited', 'version', 'delivered', 'undelivered', 'rule',
                    'client_sent', 'client_approved', 'client_changes', 'client_brief'));

-- Reopened by the team: what the client was asked to check, or approved, no longer stands.
create function private.client_reopened() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.status = 'done' and new.status <> 'done' and old.client_state is not null and new.client_state is not distinct from old.client_state then
    new.client_state := null;
    new.client_version_id := null;
  end if;
  return new;
end;
$$;
create trigger trg_tickets_client_reopened before update of status on public.tickets
  for each row execute function private.client_reopened();

-- Moved to another project: what one project's clients were sent or shown does not travel to the next one's.
create function private.client_moved() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.project_id is distinct from old.project_id then
    update public.ticket_versions set sent_to_client_at = null, client_decision = null, client_note = null
      where org_id = new.org_id and ticket_id = new.id and sent_to_client_at is not null;
    update public.ticket_comments set client_visible = false where org_id = new.org_id and ticket_id = new.id and client_visible;
    new.client_state := null;
    new.client_version_id := null;
  end if;
  return new;
end;
$$;
create trigger trg_tickets_client_moved before update of project_id on public.tickets
  for each row execute function private.client_moved();

-- ------------------------------------------------------------------------------
-- Helpers
-- ------------------------------------------------------------------------------
-- The caller as a client of this workspace, or null.
create function private.client_id(p_org uuid) returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select c.id from public.client_people c
  join public.organizations o on o.id = c.org_id and o.status = 'active'
  where c.org_id = p_org and c.user_id = (select auth.uid()) and c.accepted_at is not null and c.removed_at is null;
$$;

-- A task the calling client may see: in a project shared with them, not a subtask, not hidden. Anything else is "not found".
create function private.client_ticket(p_ticket uuid, p_hold boolean default false) returns public.tickets
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.tickets;
begin
  if p_hold then
    select * into v from public.tickets t where t.id = p_ticket for update;
  else
    select * into v from public.tickets t where t.id = p_ticket;
  end if;
  if v.id is null or v.client_hidden or v.parent_id is not null or v.project_id is null
     or not exists (select 1 from public.client_projects cp join public.projects p on p.org_id = cp.org_id and p.id = cp.project_id
                    where cp.org_id = v.org_id and cp.client_id = private.client_id(v.org_id) and cp.project_id = v.project_id and p.status <> 'archived') then
    raise exception 'That was not found.' using errcode = 'P0002';
  end if;
  return v;
end;
$$;

create function private.client_stage(t public.tickets) returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when t.delivered_at is not null then 'delivered'
    when t.client_state = 'approved' then 'approved'
    when t.client_state = 'awaiting' and t.client_version_id is not null then 'review'
    when t.client_state = 'changes' then 'changes'
    when t.status = 'on_hold' then 'on_hold'
    else 'production'
  end;
$$;

-- Tell the people working on a task what its client did.
create function private.client_told(p_ticket public.tickets, p_type text, p_title text, p_body text) returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid;
begin
  for v_user in
    select distinct u from unnest(array[p_ticket.assignee_id, p_ticket.reviewer_id,
      (select p.lead_id from public.projects p where p.org_id = p_ticket.org_id and p.id = p_ticket.project_id)]) u where u is not null
  loop
    perform private.board_notify(p_ticket, v_user, p_type, p_title, p_body);
  end loop;
end;
$$;

-- Owners and admins decide who from outside is let in.
create function private.client_manager(p_org uuid) returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.memberships m join public.organizations o on o.id = m.org_id and o.status = 'active'
                 where m.org_id = p_org and m.user_id = (select auth.uid()) and m.status = 'active' and m.role in ('owner', 'admin'));
$$;

-- ------------------------------------------------------------------------------
-- The team's side
-- ------------------------------------------------------------------------------
create function public.client_invite(p_org uuid, p_email text, p_name text, p_token_hash text, p_projects uuid[])
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_name text := btrim(coalesce(p_name, ''));
  v_projects uuid[] := coalesce((select array_agg(distinct x) from unnest(p_projects) x where x is not null), '{}');
  v public.client_people;
  v_needs_link boolean;
begin
  if not private.client_manager(p_org) then
    raise exception 'Only an owner or admin can invite a client.' using errcode = '42501';
  end if;
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or char_length(v_email) > 254 then
    raise exception 'Type a full email address.' using errcode = '22023';
  end if;
  if char_length(v_name) not between 1 and 80 then
    raise exception 'Type the client''s name.' using errcode = '22023';
  end if;
  if coalesce(p_token_hash, '') !~ '^[0-9a-f]{64}$' then
    raise exception 'The invite link could not be made.' using errcode = '22023';
  end if;
  if cardinality(v_projects) not between 1 and 50
     or (select count(*) from public.projects p where p.org_id = p_org and p.id = any (v_projects)) <> cardinality(v_projects) then
    raise exception 'Choose at least one project of this workspace.' using errcode = '22023';
  end if;
  if exists (select 1 from public.memberships m join auth.users u on u.id = m.user_id
             where m.org_id = p_org and m.status = 'active' and lower(u.email) = v_email) then
    raise exception 'That person is already in your team, and sees the projects as a teammate.' using errcode = '22023';
  end if;

  select * into v from public.client_people c where c.org_id = p_org and c.email = v_email for update;
  v_needs_link := v.id is null or v.removed_at is not null or v.accepted_at is null or v.user_id is null;
  if v.id is null then
    if (select count(*) from public.client_people c where c.org_id = p_org and c.removed_at is null) >= 200 then
      raise exception 'A workspace can have 200 clients at most.' using errcode = '22023';
    end if;
    insert into public.client_people (org_id, email, name, token_hash, token_expires_at, invited_by)
    values (p_org, v_email, v_name, p_token_hash, now() + interval '7 days', (select auth.uid()))
    returning * into v;
  elsif v_needs_link then
    update public.client_people set name = v_name, user_id = null, accepted_at = null, removed_at = null,
      token_hash = p_token_hash, token_expires_at = now() + interval '7 days', invited_by = (select auth.uid())
    where id = v.id;
  end if;
  insert into public.client_projects (org_id, client_id, project_id)
  select p_org, v.id, x from unnest(v_projects) x
  on conflict do nothing;

  insert into public.audit_log (org_id, org_slug, actor_id, action, target_type, target_id)
  select o.id, o.slug, (select auth.uid()), 'client.invited', 'client', v.id::text from public.organizations o where o.id = p_org;
  return jsonb_build_object('id', v.id, 'needsLink', v_needs_link);
end;
$$;

create function public.client_set_projects(p_client uuid, p_projects uuid[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.client_people;
  v_projects uuid[] := coalesce((select array_agg(distinct x) from unnest(p_projects) x where x is not null), '{}');
begin
  select * into v from public.client_people c where c.id = p_client;
  if v.id is null or v.removed_at is not null or not private.client_manager(v.org_id) then
    raise exception 'Only an owner or admin can change what a client sees.' using errcode = '42501';
  end if;
  if cardinality(v_projects) > 50
     or (select count(*) from public.projects p where p.org_id = v.org_id and p.id = any (v_projects)) <> cardinality(v_projects) then
    raise exception 'Choose projects of this workspace.' using errcode = '22023';
  end if;
  delete from public.client_projects cp where cp.org_id = v.org_id and cp.client_id = v.id and cp.project_id <> all (v_projects);
  insert into public.client_projects (org_id, client_id, project_id)
  select v.org_id, v.id, x from unnest(v_projects) x
  on conflict do nothing;
end;
$$;

create function public.client_remove(p_client uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.client_people;
begin
  select * into v from public.client_people c where c.id = p_client for update;
  if v.id is null or not private.client_manager(v.org_id) then
    raise exception 'Only an owner or admin can remove a client.' using errcode = '42501';
  end if;
  delete from public.client_projects cp where cp.org_id = v.org_id and cp.client_id = v.id;
  update public.client_people set removed_at = now(), token_hash = null, token_expires_at = null where id = v.id;
  insert into public.audit_log (org_id, org_slug, actor_id, action, target_type, target_id)
  select o.id, o.slug, (select auth.uid()), 'client.removed', 'client', v.id::text from public.organizations o where o.id = v.org_id;
end;
$$;

-- Ask the client to check the accepted version. The team's own check comes first, always.
create function public.ticket_client_send(p_ticket uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.tickets;
  x public.ticket_versions;
  v_actor uuid := (select auth.uid());
  v_level int;
begin
  select * into v from public.tickets t where t.id = p_ticket for update;
  v_level := case when v.id is null then 0 else private.board_level(v.org_id, v_actor) end;
  if not (v_level >= 3 or (v_level = 2 and v.reviewer_id = v_actor) is true) then
    raise exception 'Only the checker, or someone with full board access, can send work to the client.' using errcode = '42501';
  end if;
  if v.parent_id is not null or v.client_hidden or v.project_id is null
     or not exists (select 1 from public.client_projects cp where cp.org_id = v.org_id and cp.project_id = v.project_id) then
    raise exception 'This task is not shown to a client.' using errcode = '22023';
  end if;
  if v.status <> 'done' then
    raise exception 'Accept the work yourselves first, then send it to the client.' using errcode = '22023';
  end if;
  if v.delivered_at is not null then
    raise exception 'This work has already been delivered.' using errcode = '22023';
  end if;
  select * into x from public.ticket_versions w where w.org_id = v.org_id and w.ticket_id = v.id order by w.number desc limit 1;
  if x.id is null or x.decision is distinct from 'accepted' then
    raise exception 'Add the work as a version and accept it, then send it to the client.' using errcode = '22023';
  end if;
  if v.client_state = 'awaiting' and v.client_version_id = x.id then
    return;
  end if;
  if x.client_decision = 'changes' then
    raise exception 'The client asked for changes to this version. Add a new one first.' using errcode = '22023';
  end if;
  update public.ticket_versions set sent_to_client_at = now(), client_decision = null, client_note = null where id = x.id;
  update public.tickets set client_state = 'awaiting', client_version_id = x.id where id = v.id;
  perform private.board_log(v, 'client_sent', jsonb_build_object('number', x.number));
end;
$$;

create function public.ticket_client_hide(p_ticket uuid, p_hidden boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.tickets;
begin
  select * into v from public.tickets t where t.id = p_ticket;
  if v.id is null or private.board_level(v.org_id, (select auth.uid())) < 3 then
    raise exception 'Only someone with full board access can choose what the client sees.' using errcode = '42501';
  end if;
  update public.tickets set client_hidden = coalesce(p_hidden, false) where id = v.id;
end;
$$;

-- A team comment is private unless its writer (or someone with full board access) shows it to the client.
create function public.ticket_comment_share(p_comment uuid, p_visible boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  c public.ticket_comments;
  v_actor uuid := (select auth.uid());
  v_level int;
begin
  select * into c from public.ticket_comments x where x.id = p_comment;
  v_level := case when c.id is null then 0 else private.board_level(c.org_id, v_actor) end;
  if not (v_level >= 3 or (v_level = 2 and c.author_id = v_actor) is true) then
    raise exception 'You cannot change who sees this comment.' using errcode = '42501';
  end if;
  if c.client_id is not null then
    raise exception 'The client wrote this one, so they see it.' using errcode = '22023';
  end if;
  update public.ticket_comments set client_visible = coalesce(p_visible, false) where id = c.id;
end;
$$;

-- Delivery now waits for the client, when the client was asked.
create or replace function public.board_deliver_ticket(p_ticket uuid, p_delivered boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.tickets;
  v_actor uuid := (select auth.uid());
  v_level int;
begin
  select * into v from public.tickets t where t.id = p_ticket for update;
  v_level := case when v.id is null then 0 else private.board_level(v.org_id, v_actor) end;
  if v_actor is null or not (v_level >= 3 or (v_level = 2 and v.reviewer_id = v_actor) is true) then
    raise exception 'Only the checker, or someone with full board access, can mark work as delivered.' using errcode = '42501';
  end if;
  if v.status <> 'done' then
    raise exception 'Only finished work can be delivered. Accept it first.' using errcode = '22023';
  end if;
  if (v.delivered_at is not null) = p_delivered then
    return;
  end if;
  if p_delivered and v.client_state in ('awaiting', 'changes') then
    raise exception 'The client has not approved this yet.' using errcode = '22023';
  end if;
  if p_delivered and v.client_state = 'approved'
     and v.client_version_id is distinct from (select w.id from public.ticket_versions w where w.org_id = v.org_id and w.ticket_id = v.id order by w.number desc limit 1) then
    raise exception 'The client approved an older version. Send the newest one to them first.' using errcode = '22023';
  end if;
  update public.tickets set delivered_at = case when p_delivered then now() end, delivered_by = case when p_delivered then v_actor end
  where id = v.id;
  perform private.board_log(v, case when p_delivered then 'delivered' else 'undelivered' end);
  if p_delivered then
    perform private.board_notify(v, v.reporter_id, 'ticket_decision', 'Delivered', null);
  end if;
end;
$$;

-- ------------------------------------------------------------------------------
-- The client's side
-- ------------------------------------------------------------------------------
create function public.client_accept(p_token text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := (select auth.uid());
  v_email text;
  v_confirmed timestamptz;
  v public.client_people;
begin
  select u.email, u.email_confirmed_at into v_email, v_confirmed from auth.users u where u.id = v_actor;
  if v_email is null or v_confirmed is null then
    raise exception 'Confirm your email address first, then open the link again.' using errcode = '42501';
  end if;
  select c.* into v from public.client_people c
  where c.token_hash = encode(sha256(convert_to(coalesce(p_token, ''), 'UTF8')), 'hex') and c.removed_at is null and c.token_expires_at > now()
  for update;
  if v.id is null or not exists (select 1 from public.organizations o where o.id = v.org_id and o.status = 'active') then
    raise exception 'This link has been used or has expired. Ask for a new one.' using errcode = '22023';
  end if;
  if v.email <> lower(v_email) then
    raise exception 'This invitation was sent to a different email address.' using errcode = '42501';
  end if;
  update public.client_people set user_id = v_actor, accepted_at = now(), token_hash = null, token_expires_at = null where id = v.id;
  return v.org_id;
end;
$$;

create function public.is_client()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.client_people c join public.organizations o on o.id = c.org_id and o.status = 'active'
                 where c.user_id = (select auth.uid()) and c.accepted_at is not null and c.removed_at is null);
$$;

create function public.client_home()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'orgId', o.id, 'orgName', o.name, 'clientName', c.name,
    'projects', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', p.id, 'name', p.name, 'dueDate', p.due_date,
        'tasks', (
          select coalesce(jsonb_agg(jsonb_build_object(
            'id', t.id, 'title', t.title, 'type', t.type, 'stage', private.client_stage(t), 'dueDate', t.due_date,
            'mine', t.client_brief_by = c.id) order by t.due_date nulls last, t.number), '[]'::jsonb)
          from (select * from public.tickets x where x.org_id = c.org_id and x.project_id = p.id and x.parent_id is null and not x.client_hidden
                order by x.created_at desc limit 300) t
        )) order by p.name), '[]'::jsonb)
      from public.client_projects cp
      join public.projects p on p.org_id = cp.org_id and p.id = cp.project_id and p.status <> 'archived'
      where cp.org_id = c.org_id and cp.client_id = c.id
    )) order by o.name), '[]'::jsonb)
  from public.client_people c
  join public.organizations o on o.id = c.org_id and o.status = 'active'
  where c.user_id = (select auth.uid()) and c.accepted_at is not null and c.removed_at is null;
$$;

create function public.client_task(p_ticket uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.tickets := private.client_ticket(p_ticket);
  v_me uuid := private.client_id(v.org_id);
begin
  return jsonb_build_object(
    'id', v.id, 'orgId', v.org_id, 'title', v.title, 'type', v.type, 'stage', private.client_stage(v), 'dueDate', v.due_date,
    'format', v.format, 'size', v.size, 'deliveredAt', v.delivered_at,
    'projectName', (select p.name from public.projects p where p.org_id = v.org_id and p.id = v.project_id),
    'orgName', (select o.name from public.organizations o where o.id = v.org_id),
    -- the client's own words, never the team's description of the task
    'brief', case when v.client_brief_by = v_me then v.client_brief_text end,
    'awaitingVersionId', case when v.client_state = 'awaiting' then v.client_version_id end,
    -- only versions the team sent; the team's notes on them stay with the team
    'versions', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', w.id, 'number', w.number, 'sentAt', w.sent_to_client_at, 'decision', w.client_decision, 'note', w.client_note,
        'files', (select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'name', a.name, 'contentType', a.content_type, 'path', a.path) order by a.created_at), '[]'::jsonb)
                  from public.ticket_attachments a where a.org_id = v.org_id and a.ticket_id = v.id and a.version_id = w.id and a.path is not null)
      ) order by w.number desc), '[]'::jsonb)
      from public.ticket_versions w where w.org_id = v.org_id and w.ticket_id = v.id and w.sent_to_client_at is not null
    ),
    'comments', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', m.id, 'body', m.body, 'at', m.created_at, 'mine', m.client_id is not distinct from v_me,
        'fromTeam', m.client_id is null,
        'name', coalesce((select cp.name from public.client_people cp where cp.org_id = v.org_id and cp.id = m.client_id),
                         (select nullif(pr.full_name, '') from public.profiles pr where pr.id = m.author_id), 'Team')
      ) order by m.created_at), '[]'::jsonb)
      from public.ticket_comments m where m.org_id = v.org_id and m.ticket_id = v.id and m.client_visible
    )
  );
end;
$$;

-- One file of a version that was sent to this client. Anything else is "not found".
create function public.client_file(p_attachment uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  a public.ticket_attachments;
  v public.tickets;
begin
  select * into a from public.ticket_attachments x where x.id = p_attachment;
  if a.id is null or a.version_id is null or a.path is null
     or not exists (select 1 from public.ticket_versions w where w.id = a.version_id and w.sent_to_client_at is not null) then
    raise exception 'That was not found.' using errcode = 'P0002';
  end if;
  v := private.client_ticket(a.ticket_id);
  return jsonb_build_object('path', a.path, 'name', a.name, 'contentType', a.content_type, 'orgId', v.org_id);
end;
$$;

create function public.client_comment(p_ticket uuid, p_body text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.tickets := private.client_ticket(p_ticket);
  v_me uuid := private.client_id(v.org_id);
  v_body text := btrim(coalesce(p_body, ''));
  v_id uuid;
begin
  if char_length(v_body) not between 1 and 2000 then
    raise exception 'Write a comment of up to 2000 characters.' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('client:' || v_me::text, 0));
  if (select count(*) from public.ticket_comments m where m.org_id = v.org_id and m.client_id = v_me and m.created_at > now() - interval '1 hour') >= 30 then
    raise exception 'That is a lot of comments. Please wait a while.' using errcode = '22023';
  end if;
  insert into public.ticket_comments (org_id, ticket_id, author_id, body, client_visible, client_id)
  values (v.org_id, v.id, (select auth.uid()), v_body, true, v_me)
  returning id into v_id;
  perform private.client_told(v, 'comment', 'The client commented on', left(v_body, 300));
  return v_id;
end;
$$;

create function public.client_decide(p_ticket uuid, p_version uuid, p_approve boolean, p_note text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.tickets := private.client_ticket(p_ticket, true);
  v_me uuid := private.client_id(v.org_id);
  v_name text;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
begin
  -- only the version on the client's screen, and only while it is waiting for them
  if v.client_state is distinct from 'awaiting' or v.client_version_id is null or v.client_version_id is distinct from p_version then
    raise exception 'This is no longer waiting for you. Refresh the page.' using errcode = '22023';
  end if;
  if p_approve is null then
    raise exception 'Choose approve or ask for changes.' using errcode = '22023';
  end if;
  if char_length(coalesce(v_note, '')) > 1000 then
    raise exception 'Keep it under 1000 characters.' using errcode = '22023';
  end if;
  if not p_approve and v_note is null then
    raise exception 'Say what should change.' using errcode = '22023';
  end if;
  select c.name into v_name from public.client_people c where c.id = v_me;
  update public.ticket_versions set client_decision = case when p_approve then 'approved' else 'changes' end, client_note = v_note where id = p_version;

  if p_approve then
    update public.tickets set client_state = 'approved' where id = v.id;
    perform private.board_log(v, 'client_approved', jsonb_build_object('client', v_name));
    perform private.client_told(v, 'ticket_decision', 'The client approved', v_note);
  else
    update public.tickets set client_state = 'changes', status = 'in_progress', accepted_at = null, submitted_at = null, rejection_note = v_note,
      position = coalesce((select max(t.position) from public.tickets t where t.org_id = v.org_id and t.status = 'in_progress'), 0) + 1000
    where id = v.id;
    perform private.board_log(v, 'client_changes', jsonb_build_object('client', v_name, 'note', v_note));
    perform private.client_told(v, 'ticket_decision', 'The client asked for changes on', v_note);
  end if;
  if v_note is not null then
    insert into public.ticket_comments (org_id, ticket_id, author_id, body, client_visible, client_id)
    values (v.org_id, v.id, (select auth.uid()), v_note, true, v_me);
  end if;
end;
$$;

-- A new request from a client lands in the project's backlog, for the team to take up.
-- The workspace comes from the project, never from the browser.
create function public.client_brief(p_project uuid, p_title text, p_details text, p_due date)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me uuid;
  p_org uuid;
  p public.projects;
  v public.tickets;
  v_title text := btrim(coalesce(p_title, ''));
  v_details text := btrim(coalesce(p_details, ''));
  v_number int;
  v_reporter uuid;
  v_name text;
begin
  select * into p from public.projects x where x.id = p_project and x.status <> 'archived';
  p_org := p.org_id;
  v_me := private.client_id(p_org);
  if v_me is null or p.id is null
     or not exists (select 1 from public.client_projects cp where cp.org_id = p_org and cp.client_id = v_me and cp.project_id = p.id) then
    raise exception 'That was not found.' using errcode = 'P0002';
  end if;
  if char_length(v_title) not between 1 and 200 then
    raise exception 'Give your request a short title.' using errcode = '22023';
  end if;
  if char_length(v_details) > 5000 then
    raise exception 'Keep the details under 5000 characters.' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('client:' || v_me::text, 0));
  if (select count(*) from public.tickets t where t.org_id = p_org and t.client_brief_by = v_me and t.created_at > now() - interval '1 day') >= 10 then
    raise exception 'You have sent 10 requests today. Please send more tomorrow.' using errcode = '22023';
  end if;

  -- reported by the project's lead, or the owner, so a teammate answers for it
  select m.user_id into v_reporter from public.memberships m
  where m.org_id = p_org and m.status = 'active' and (m.user_id = p.lead_id or m.role = 'owner')
  order by (m.user_id = p.lead_id) desc nulls last limit 1;
  select c.name into v_name from public.client_people c where c.id = v_me;

  insert into public.board_counters as n (org_id, last_number) values (p_org, 1)
    on conflict (org_id) do update set last_number = n.last_number + 1
    returning n.last_number into v_number;
  insert into public.tickets (org_id, brand_id, project_id, source, number, title, description, type, priority, status, position, reporter_id, due_date, client_brief_by, client_brief_text)
  values (p_org, p.brand_id, p.id, 'app', v_number, v_title, v_details, 'task', 'medium', 'backlog',
          coalesce((select max(t.position) from public.tickets t where t.org_id = p_org and t.status = 'backlog'), 0) + 1000,
          v_reporter, p_due, v_me, v_details)
  returning * into v;
  perform private.board_log(v, 'client_brief', jsonb_build_object('client', v_name));
  perform private.board_notify(v, v_reporter, 'ticket_assigned', 'New request from a client', left(v_details, 300));
  return v.id;
end;
$$;

-- ------------------------------------------------------------------------------
-- Who may call what
-- ------------------------------------------------------------------------------
do $$
declare f text;
begin
  foreach f in array array[
    'private.client_reopened()', 'private.client_moved()', 'private.client_id(uuid)', 'private.client_ticket(uuid, boolean)', 'private.client_stage(public.tickets)',
    'private.client_told(public.tickets, text, text, text)', 'private.client_manager(uuid)'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
  foreach f in array array[
    'public.client_invite(uuid, text, text, text, uuid[])', 'public.client_set_projects(uuid, uuid[])', 'public.client_remove(uuid)',
    'public.ticket_client_send(uuid)', 'public.ticket_client_hide(uuid, boolean)', 'public.ticket_comment_share(uuid, boolean)',
    'public.client_accept(text)', 'public.is_client()', 'public.client_home()', 'public.client_task(uuid)', 'public.client_file(uuid)',
    'public.client_comment(uuid, text)', 'public.client_decide(uuid, uuid, boolean, text)', 'public.client_brief(uuid, text, text, date)'
  ] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated, service_role', f);
  end loop;
end;
$$;
