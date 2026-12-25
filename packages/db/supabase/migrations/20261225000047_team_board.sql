-- ==============================================================================
-- Migration: 20261225000047_team_board.sql
-- Purpose:   The team board: tasks in columns, with comments, files, history and a check before "Done".
--
--   * Ported from the internal tool, with one difference: its rules let anyone who could edit a task also name
--     themselves its reviewer. Here only people with full access change who is on a task.
--   * Signed-in people only read these tables. Every change goes through a function below, which checks who is asking.
--   * Board access: view = read; edit = create, comment, and change tasks you are on; full = everything.
--   * "Done" is the reviewer's (or full access). Where the plan asks for a second person (as for posts), nobody
--     accepts their own work.
-- ==============================================================================

create table public.tickets (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  brand_id uuid references public.brands(id) on delete set null,
  -- shown as T-12, counted per workspace
  number int not null check (number >= 1),
  title text not null check (length(btrim(title)) between 1 and 200),
  description text not null default '' check (length(description) <= 5000),
  type text not null default 'task' check (type in ('task', 'design', 'copy', 'video', 'blog', 'bug')),
  priority text not null default 'medium' check (priority in ('highest', 'high', 'medium', 'low', 'lowest')),
  status text not null default 'backlog' check (status in ('backlog', 'not_started', 'in_progress', 'selected', 'in_review', 'on_hold', 'done')),
  -- order within a column; a move writes one row
  position double precision not null,
  reporter_id uuid references auth.users(id) on delete set null,
  assignee_id uuid references auth.users(id) on delete set null,
  reviewer_id uuid references auth.users(id) on delete set null,
  due_date date,
  submitted_at timestamptz,
  accepted_at timestamptz,
  rejection_note text check (rejection_note is null or length(rejection_note) <= 1000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, number)
);
create index idx_tickets_org_status on public.tickets (org_id, status, position);

create table public.ticket_comments (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  ticket_id uuid not null references public.tickets(id) on delete cascade,
  author_id uuid references auth.users(id) on delete set null,
  body text not null check (length(btrim(body)) between 1 and 2000),
  mentions uuid[] not null default '{}',
  created_at timestamptz not null default now()
);
create index idx_ticket_comments_org_ticket on public.ticket_comments (org_id, ticket_id, created_at);

create table public.ticket_activity (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  ticket_id uuid not null references public.tickets(id) on delete cascade,
  actor_id uuid references auth.users(id) on delete set null,
  action text not null check (action in ('created', 'assigned', 'moved', 'submitted', 'accepted', 'sent_back', 'edited')),
  detail jsonb not null default '{}'::jsonb check (jsonb_typeof(detail) = 'object'),
  created_at timestamptz not null default now()
);
create index idx_ticket_activity_org_ticket on public.ticket_activity (org_id, ticket_id, created_at desc);

create table public.ticket_attachments (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  ticket_id uuid not null references public.tickets(id) on delete cascade,
  path text check (path is null or (path like 'org/' || org_id::text || '/%' and length(path) <= 500)),
  link_url text check (link_url is null or (link_url ~ '^https://[^\s]+$' and length(link_url) <= 500)),
  name text not null check (length(name) between 1 and 200),
  content_type text check (length(content_type) <= 100),
  size_bytes bigint check (size_bytes between 1 and 26214400),
  uploaded_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  constraint ticket_attachments_file_or_link check (
    (path is not null and link_url is null and content_type is not null and size_bytes is not null)
    or (path is null and link_url is not null))
);
create index idx_ticket_attachments_org_ticket on public.ticket_attachments (org_id, ticket_id);

create table public.board_counters (
  org_id uuid primary key references public.organizations(id) on delete cascade,
  last_number int not null default 0
);

create trigger trg_tickets_updated_at before update on public.tickets
  for each row execute function private.set_updated_at();
create trigger trg_tickets_immutable_org before update on public.tickets
  for each row execute function private.prevent_org_id_change();
create trigger trg_ticket_comments_immutable_org before update on public.ticket_comments
  for each row execute function private.prevent_org_id_change();
create trigger trg_ticket_activity_immutable_org before update on public.ticket_activity
  for each row execute function private.prevent_org_id_change();
create trigger trg_ticket_attachments_immutable_org before update on public.ticket_attachments
  for each row execute function private.prevent_org_id_change();
create trigger trg_board_counters_immutable_org before update on public.board_counters
  for each row execute function private.prevent_org_id_change();

-- ------------------------------------------------------------------------------
-- RLS: people with board access read; nobody signed in writes
-- ------------------------------------------------------------------------------
do $$
declare
  t text;
begin
  foreach t in array array['tickets', 'ticket_comments', 'ticket_activity', 'ticket_attachments', 'board_counters'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy %I on public.%I for select to authenticated using (private.feature_level(org_id, ''board'') >= 1)', t || '_select', t);
    execute format('create policy %I on public.%I for insert to authenticated with check (false)', t || '_insert', t);
    execute format('create policy %I on public.%I for update to authenticated using (false) with check (false)', t || '_update', t);
    execute format('create policy %I on public.%I for delete to authenticated using (false)', t || '_delete', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
end;
$$;

-- ------------------------------------------------------------------------------
-- Who may do what
-- ------------------------------------------------------------------------------
-- A person's board level (0 none, 1 view, 2 edit, 3 full), for someone other than the caller too. 0 while the workspace
-- is not active, so nothing can be written then.
create function private.board_level(p_org uuid, p_user uuid)
returns integer
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_role public.org_role;
  v_org_status text;
  v_level text;
begin
  if p_user is null then return 0; end if;
  select m.role, o.status into v_role, v_org_status
  from public.memberships m
  join public.organizations o on o.id = m.org_id
  where m.org_id = p_org and m.user_id = p_user and m.status = 'active';
  if v_role is null or v_org_status <> 'active' then return 0; end if;

  select fa.level into v_level from public.feature_access fa where fa.org_id = p_org and fa.user_id = p_user and fa.feature = 'board';
  if v_level is not null then
    return case v_level when 'full' then 3 when 'edit' then 2 when 'view' then 1 else 0 end;
  end if;
  return case v_role when 'owner' then 3 when 'admin' then 3 when 'editor' then 2 when 'reviewer' then 1 when 'viewer' then 1 else 0 end;
end;
$$;

-- The task, held for this change, if the caller may change it: full access, or edit access and being on it.
create function private.board_ticket_to_change(p_ticket uuid)
returns public.tickets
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
  if v_actor is null or not (v_level >= 3 or (v_level = 2 and v_actor in (v.reporter_id, v.assignee_id, v.reviewer_id)) is true) then
    raise exception 'You can only change tasks you are on. Someone with full board access can change any task.' using errcode = '42501';
  end if;
  return v;
end;
$$;

-- People named on a task must be able to act on it.
create function private.board_check_person(p_org uuid, p_user uuid)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_user is not null and private.board_level(p_org, p_user) < 2 then
    raise exception 'That person cannot work on the board. Give them Edit access to the board first.' using errcode = '22023';
  end if;
end;
$$;

create function private.board_notify(p_ticket public.tickets, p_user uuid, p_type text, p_title text, p_body text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_user is not null and p_user is distinct from (select auth.uid()) then
    perform private.notify_user(p_ticket.org_id, p_user, p_type, p_title || ': T-' || p_ticket.number || ' ' || p_ticket.title, p_body, '/board?ticket=' || p_ticket.number);
  end if;
end;
$$;

create function private.board_log(p_ticket public.tickets, p_action text, p_detail jsonb default '{}'::jsonb)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.ticket_activity (org_id, ticket_id, actor_id, action, detail)
  values (p_ticket.org_id, p_ticket.id, (select auth.uid()), p_action, p_detail);
$$;

-- ------------------------------------------------------------------------------
-- Changes
-- ------------------------------------------------------------------------------
create function public.board_create_ticket(
  p_org uuid, p_title text, p_description text, p_type text, p_priority text, p_status text,
  p_brand uuid, p_assignee uuid, p_reviewer uuid, p_due date
) returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := (select auth.uid());
  v_level int := private.board_level(p_org, (select auth.uid()));
  v public.tickets;
  v_number int;
begin
  if v_level < 2 then
    raise exception 'You are not allowed to create tasks here.' using errcode = '42501';
  end if;
  if p_status in ('done') then
    raise exception 'A new task cannot start as done.' using errcode = '22023';
  end if;
  if v_level < 3 and p_assignee is not null and p_assignee <> v_actor then
    raise exception 'Only someone with full board access can give a task to someone else.' using errcode = '42501';
  end if;
  perform private.board_check_person(p_org, p_assignee);
  perform private.board_check_person(p_org, p_reviewer);
  if p_brand is not null and not exists (select 1 from public.brands b where b.id = p_brand and b.org_id = p_org) then
    raise exception 'That brand does not belong to this workspace.' using errcode = '22023';
  end if;

  insert into public.board_counters as c (org_id, last_number) values (p_org, 1)
    on conflict (org_id) do update set last_number = c.last_number + 1
    returning c.last_number into v_number;

  insert into public.tickets (org_id, brand_id, number, title, description, type, priority, status, position, reporter_id, assignee_id, reviewer_id, due_date, submitted_at)
  values (p_org, p_brand, v_number, btrim(p_title), coalesce(btrim(p_description), ''), p_type, p_priority, p_status,
          coalesce((select max(t.position) from public.tickets t where t.org_id = p_org and t.status = p_status), 0) + 1000,
          v_actor, p_assignee, p_reviewer, p_due, case when p_status = 'in_review' then now() end)
  returning * into v;

  perform private.board_log(v, 'created');
  perform private.board_notify(v, v.assignee_id, 'ticket_assigned', 'Task for you', null);
  if v.status = 'in_review' then
    perform private.board_notify(v, v.reviewer_id, 'ticket_review', 'Please check', null);
  end if;
  return v.id;
end;
$$;

-- The words, type, priority, date and brand; and, with full access, who is on it. Only what is named is changed.
create function public.board_update_ticket(p_ticket uuid, p_changes jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.tickets := private.board_ticket_to_change(p_ticket);
  v_old public.tickets := v;
  k text;
begin
  for k in select jsonb_object_keys(p_changes) loop
    if k not in ('title', 'description', 'type', 'priority', 'due_date', 'brand_id', 'assignee_id', 'reviewer_id', 'reporter_id') then
      raise exception 'That cannot be changed here.' using errcode = '22023';
    end if;
  end loop;
  if p_changes ?| array['assignee_id', 'reviewer_id', 'reporter_id'] and private.board_level(v.org_id, (select auth.uid())) < 3 then
    raise exception 'Only someone with full board access can change who is on a task.' using errcode = '42501';
  end if;

  if p_changes ? 'title' then v.title := btrim(p_changes ->> 'title'); end if;
  if p_changes ? 'description' then v.description := coalesce(btrim(p_changes ->> 'description'), ''); end if;
  if p_changes ? 'type' then v.type := p_changes ->> 'type'; end if;
  if p_changes ? 'priority' then v.priority := p_changes ->> 'priority'; end if;
  if p_changes ? 'due_date' then v.due_date := nullif(p_changes ->> 'due_date', '')::date; end if;
  if p_changes ? 'brand_id' then
    v.brand_id := nullif(p_changes ->> 'brand_id', '')::uuid;
    if v.brand_id is not null and not exists (select 1 from public.brands b where b.id = v.brand_id and b.org_id = v.org_id) then
      raise exception 'That brand does not belong to this workspace.' using errcode = '22023';
    end if;
  end if;
  if p_changes ? 'assignee_id' then
    v.assignee_id := nullif(p_changes ->> 'assignee_id', '')::uuid;
    perform private.board_check_person(v.org_id, v.assignee_id);
  end if;
  if p_changes ? 'reviewer_id' then
    v.reviewer_id := nullif(p_changes ->> 'reviewer_id', '')::uuid;
    perform private.board_check_person(v.org_id, v.reviewer_id);
  end if;
  if p_changes ? 'reporter_id' then
    v.reporter_id := nullif(p_changes ->> 'reporter_id', '')::uuid;
    if v.reporter_id is not null and private.board_level(v.org_id, v.reporter_id) < 1 then
      raise exception 'That person is not on this board.' using errcode = '22023';
    end if;
  end if;

  if v is not distinct from v_old then
    return;
  end if;
  update public.tickets set title = v.title, description = v.description, type = v.type, priority = v.priority,
    due_date = v.due_date, brand_id = v.brand_id, assignee_id = v.assignee_id, reviewer_id = v.reviewer_id, reporter_id = v.reporter_id
    where id = v.id;

  if v.assignee_id is distinct from v_old.assignee_id then
    perform private.board_log(v, 'assigned', jsonb_build_object('from', v_old.assignee_id, 'to', v.assignee_id));
    perform private.board_notify(v, v.assignee_id, 'ticket_assigned', 'Task for you', null);
  end if;
  if (v.title, v.description, v.type, v.priority, v.due_date, v.brand_id, v.reviewer_id, v.reporter_id)
     is distinct from (v_old.title, v_old.description, v_old.type, v_old.priority, v_old.due_date, v_old.brand_id, v_old.reviewer_id, v_old.reporter_id) then
    perform private.board_log(v, 'edited');
  end if;
  -- someone newly asked to check work that is already waiting hears about it
  if v.status = 'in_review' and v.reviewer_id is distinct from v_old.reviewer_id then
    perform private.board_notify(v, v.reviewer_id, 'ticket_review', 'Please check', null);
  end if;
end;
$$;

create function public.board_move_ticket(p_ticket uuid, p_status text, p_position double precision default null, p_note text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.tickets := private.board_ticket_to_change(p_ticket);
  v_actor uuid := (select auth.uid());
  v_decides boolean;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_old text := v.status;
  v_position double precision := p_position;
begin
  if p_status is null or p_status not in ('backlog', 'not_started', 'in_progress', 'selected', 'in_review', 'on_hold', 'done') then
    raise exception 'Unknown column.' using errcode = '22023';
  end if;
  v_decides := private.board_level(v.org_id, v_actor) >= 3 or (v.reviewer_id = v_actor) is true;
  if v_position is null or p_status <> v_old and p_position is null then
    v_position := coalesce((select max(t.position) from public.tickets t where t.org_id = v.org_id and t.status = p_status and t.id <> v.id), 0) + 1000;
  end if;

  if p_status = v_old then
    if p_position is not null then
      update public.tickets set position = p_position where id = v.id;
    end if;
    return;
  end if;

  if p_status = 'done' then
    if not v_decides then
      raise exception 'Only the reviewer can mark this done. Move it to In Review instead.' using errcode = '42501';
    end if;
    if private.two_person_rule(v.org_id, v_actor) and v.assignee_id = v_actor then
      raise exception 'You did this task, so someone else has to accept it.' using errcode = '42501';
    end if;
    update public.tickets set status = p_status, position = v_position, accepted_at = now(), rejection_note = null where id = v.id;
    perform private.board_log(v, 'accepted');
    perform private.board_notify(v, v.assignee_id, 'ticket_decision', 'Accepted', null);
  elsif v_old = 'done' then
    if not v_decides then
      raise exception 'Only the reviewer can reopen a finished task.' using errcode = '42501';
    end if;
    update public.tickets set status = p_status, position = v_position, accepted_at = null, submitted_at = null where id = v.id;
    perform private.board_log(v, 'moved', jsonb_build_object('from', v_old, 'to', p_status));
  elsif v_old = 'in_review' then
    if (v.assignee_id = v_actor) is true then
      -- the person who did it takes it back
      update public.tickets set status = p_status, position = v_position, submitted_at = null where id = v.id;
      perform private.board_log(v, 'moved', jsonb_build_object('from', v_old, 'to', p_status));
    else
      if not v_decides then
        raise exception 'This task is waiting to be checked. Only the reviewer can send it back.' using errcode = '42501';
      end if;
      if v_note is null then
        raise exception 'Say what needs to change, so the person doing it knows.' using errcode = 'P0001';
      end if;
      update public.tickets set status = p_status, position = v_position, submitted_at = null, rejection_note = v_note where id = v.id;
      perform private.board_log(v, 'sent_back', jsonb_build_object('note', v_note));
      perform private.board_notify(v, v.assignee_id, 'ticket_decision', 'Sent back', v_note);
    end if;
  elsif p_status = 'in_review' then
    update public.tickets set status = p_status, position = v_position, submitted_at = now(), rejection_note = null where id = v.id;
    perform private.board_log(v, 'submitted');
    perform private.board_notify(v, v.reviewer_id, 'ticket_review', 'Please check', null);
  else
    update public.tickets set status = p_status, position = v_position where id = v.id;
    perform private.board_log(v, 'moved', jsonb_build_object('from', v_old, 'to', p_status));
  end if;
end;
$$;

create function public.board_delete_ticket(p_ticket uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_org uuid;
begin
  select t.org_id into v_org from public.tickets t where t.id = p_ticket for update;
  if v_org is null or private.board_level(v_org, (select auth.uid())) < 3 then
    raise exception 'Only someone with full board access can delete a task.' using errcode = '42501';
  end if;
  delete from public.tickets where id = p_ticket;
end;
$$;

create function public.board_add_comment(p_ticket uuid, p_body text, p_mentions uuid[] default '{}')
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.tickets;
  v_actor uuid := (select auth.uid());
  v_body text := btrim(coalesce(p_body, ''));
  v_mentions uuid[] := coalesce((select array_agg(distinct m) from unnest(p_mentions) m where m is not null), '{}');
  v_id uuid;
  v_user uuid;
begin
  select * into v from public.tickets t where t.id = p_ticket;
  if v.id is null or private.board_level(v.org_id, v_actor) < 2 then
    raise exception 'You are not allowed to comment on this task.' using errcode = '42501';
  end if;
  if cardinality(v_mentions) > 10 then
    raise exception 'Mention 10 people at most.' using errcode = '22023';
  end if;
  foreach v_user in array v_mentions loop
    if private.board_level(v.org_id, v_user) < 1 then
      raise exception 'You can only mention people who can see this board.' using errcode = '22023';
    end if;
  end loop;

  insert into public.ticket_comments (org_id, ticket_id, author_id, body, mentions) values (v.org_id, v.id, v_actor, v_body, v_mentions)
  returning id into v_id;

  foreach v_user in array v_mentions loop
    perform private.board_notify(v, v_user, 'mentioned', 'You were mentioned on', left(v_body, 300));
  end loop;
  for v_user in
    select distinct u from unnest(array[v.assignee_id, v.reviewer_id, v.reporter_id]) u where u is not null and u <> all (v_mentions)
  loop
    perform private.board_notify(v, v_user, 'comment', 'New comment on', left(v_body, 300));
  end loop;
  return v_id;
end;
$$;

-- A file that was uploaded and checked (it has a record in this workspace), or an https link.
create function public.board_add_attachment(p_ticket uuid, p_name text, p_path text default null, p_link text default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.tickets;
  v_actor uuid := (select auth.uid());
  v_media record;
  v_link text := nullif(btrim(coalesce(p_link, '')), '');
  v_name text := left(btrim(coalesce(p_name, '')), 200);
  v_id uuid;
begin
  select * into v from public.tickets t where t.id = p_ticket for update;
  if v.id is null or private.board_level(v.org_id, v_actor) < 2 then
    raise exception 'You are not allowed to add files to this task.' using errcode = '42501';
  end if;
  if (select count(*) from public.ticket_attachments a where a.ticket_id = v.id) >= 25 then
    raise exception 'A task can have 25 files and links at most.' using errcode = '22023';
  end if;
  if (p_path is null) = (v_link is null) then
    raise exception 'Attach a file or a link, not both.' using errcode = '22023';
  end if;

  if p_path is not null then
    select m.path, m.content_type, m.size_bytes into v_media
      from public.media_assets m where m.path = p_path and m.org_id = v.org_id and m.kind = 'ticket-file';
    if not found then
      raise exception 'That file was not found. Upload it again.' using errcode = '22023';
    end if;
    insert into public.ticket_attachments (org_id, ticket_id, path, name, content_type, size_bytes, uploaded_by)
      values (v.org_id, v.id, v_media.path, coalesce(nullif(v_name, ''), 'File'), v_media.content_type, v_media.size_bytes, v_actor)
      returning id into v_id;
  else
    if v_link !~ '^https://[^\s]+$' or length(v_link) > 500 then
      raise exception 'A link has to start with https://.' using errcode = '22023';
    end if;
    insert into public.ticket_attachments (org_id, ticket_id, link_url, name, uploaded_by)
      values (v.org_id, v.id, v_link, coalesce(nullif(v_name, ''), left(v_link, 200)), v_actor)
      returning id into v_id;
  end if;
  return v_id;
end;
$$;

create function public.board_remove_attachment(p_attachment uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v record;
  v_level int;
begin
  select a.id, a.org_id, a.uploaded_by into v from public.ticket_attachments a where a.id = p_attachment;
  v_level := case when v.id is null then 0 else private.board_level(v.org_id, (select auth.uid())) end;
  if not (v_level >= 3 or (v_level = 2 and v.uploaded_by = (select auth.uid())) is true) then
    raise exception 'Only the person who added it, or someone with full board access, can remove it.' using errcode = '42501';
  end if;
  delete from public.ticket_attachments where id = p_attachment;
end;
$$;

-- The people on this board, with what each may do. Nothing for someone who cannot see the board.
create function public.board_people(p_org uuid)
returns table (user_id uuid, full_name text, avatar_url text, level integer)
language sql
stable
security definer
set search_path = ''
as $$
  select m.user_id, coalesce(nullif(btrim(p.full_name), ''), nullif(split_part(p.email, '@', 1), ''), 'Teammate'), nullif(p.avatar_url, ''),
         private.board_level(p_org, m.user_id)
  from public.memberships m
  join public.profiles p on p.id = m.user_id
  where m.org_id = p_org and m.status = 'active' and private.feature_level(p_org, 'board') >= 1
    and private.board_level(p_org, m.user_id) >= 1
  order by 2, 1;
$$;

do $$
declare
  f text;
begin
  foreach f in array array[
    'private.board_level(uuid, uuid)', 'private.board_ticket_to_change(uuid)', 'private.board_check_person(uuid, uuid)',
    'private.board_notify(public.tickets, uuid, text, text, text)', 'private.board_log(public.tickets, text, jsonb)'
  ] loop
    execute format('alter function %s owner to postgres', f);
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
  foreach f in array array[
    'public.board_create_ticket(uuid, text, text, text, text, text, uuid, uuid, uuid, date)', 'public.board_update_ticket(uuid, jsonb)',
    'public.board_move_ticket(uuid, text, double precision, text)', 'public.board_delete_ticket(uuid)', 'public.board_add_comment(uuid, text, uuid[])',
    'public.board_add_attachment(uuid, text, text, text)', 'public.board_remove_attachment(uuid)', 'public.board_people(uuid)'
  ] loop
    execute format('alter function %s owner to postgres', f);
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated, service_role', f);
  end loop;
end;
$$;

-- Files added to tasks.
alter table public.media_assets drop constraint if exists media_assets_kind_check;
alter table public.media_assets
  add constraint media_assets_kind_check
  check (kind in ('logo', 'post-image', 'post-video', 'pdf', 'reference-image', 'brand-cover', 'brand-asset', 'blog-image', 'ticket-file'));
