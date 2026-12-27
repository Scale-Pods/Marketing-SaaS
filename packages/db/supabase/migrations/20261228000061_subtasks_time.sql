-- ==============================================================================
-- Migration: 20261228000061_subtasks_time.sql
-- Purpose:   Subtasks, estimated and logged time, and how far along a task is.
--
--   * A subtask is a task with a parent. One level only. It always sits in its parent's brand and project.
--   * Time is logged by the person who spent it (Edit access); they or someone with full access can remove an entry.
--     tickets.logged_minutes is the running total, kept by a trigger.
--   * Also fixes migration 060: deleting a brand no longer takes its tasks out of their project.
-- ==============================================================================

alter table public.tickets add constraint tickets_org_id_id unique (org_id, id);
alter table public.tickets
  add column parent_id uuid,
  add column estimate_minutes int check (estimate_minutes between 1 and 60000),
  add column logged_minutes int not null default 0 check (logged_minutes >= 0),
  add column progress smallint not null default 0 check (progress between 0 and 100);
-- A parent that is deleted leaves its subtasks on the board as tasks of their own.
alter table public.tickets add constraint tickets_parent
  foreign key (org_id, parent_id) references public.tickets (org_id, id) on delete set null (parent_id);
create index idx_tickets_parent on public.tickets (org_id, parent_id);

create table public.ticket_time (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  ticket_id uuid not null,
  user_id uuid references auth.users(id) on delete set null,
  minutes int not null check (minutes between 1 and 1440),
  -- the day the work was done, as the person saw it
  day date not null,
  note text not null default '' check (char_length(note) <= 200),
  created_at timestamptz not null default now(),
  foreign key (org_id, ticket_id) references public.tickets (org_id, id) on delete cascade
);
create index idx_ticket_time_org_ticket on public.ticket_time (org_id, ticket_id, day);
create trigger trg_ticket_time_immutable_org before update on public.ticket_time
  for each row execute function private.prevent_org_id_change();

-- Added to and taken from, never recounted: two people logging at once both count.
create function private.ticket_time_total()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    update public.tickets set logged_minutes = logged_minutes + new.minutes where org_id = new.org_id and id = new.ticket_id;
  else
    update public.tickets set logged_minutes = greatest(logged_minutes - old.minutes, 0) where org_id = old.org_id and id = old.ticket_id;
  end if;
  return null;
end;
$$;
create trigger trg_ticket_time_total after insert or delete on public.ticket_time
  for each row execute function private.ticket_time_total();

-- ------------------------------------------------------------------------------
-- Subtasks follow their parent
-- ------------------------------------------------------------------------------
-- Runs before trg_tickets_follow_project (triggers run in name order).
create function private.tickets_check_parent()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_parent public.tickets;
begin
  if new.parent_id is null then return new; end if;
  if tg_op = 'UPDATE' and new.parent_id is not distinct from old.parent_id then return new; end if;
  if new.parent_id = new.id then
    raise exception 'A task cannot be part of itself.' using errcode = '22023';
  end if;
  -- held until this change is saved, so it cannot become a subtask meanwhile
  select * into v_parent from public.tickets t where t.org_id = new.org_id and t.id = new.parent_id for share;
  if v_parent.id is null then
    raise exception 'That task is not in this workspace.' using errcode = '22023';
  end if;
  if v_parent.parent_id is not null then
    raise exception 'A subtask cannot have subtasks of its own.' using errcode = '22023';
  end if;
  if exists (select 1 from public.tickets t where t.org_id = new.org_id and t.parent_id = new.id) then
    raise exception 'This task has subtasks, so it cannot become one.' using errcode = '22023';
  end if;
  new.brand_id := v_parent.brand_id;
  new.project_id := v_parent.project_id;
  return new;
end;
$$;
create trigger trg_tickets_check_parent before insert or update on public.tickets
  for each row execute function private.tickets_check_parent();

create function private.tickets_carry_subtasks()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.tickets set brand_id = new.brand_id, project_id = new.project_id
  where org_id = new.org_id and parent_id = new.id
    and (brand_id is distinct from new.brand_id or project_id is distinct from new.project_id);
  return null;
end;
$$;
create trigger trg_tickets_carry_subtasks after update on public.tickets
  for each row when (old.brand_id is distinct from new.brand_id or old.project_id is distinct from new.project_id)
  execute function private.tickets_carry_subtasks();

create or replace function private.tickets_follow_project()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_brand uuid;
begin
  if new.project_id is null then return new; end if;
  select p.brand_id into v_brand from public.projects p where p.org_id = new.org_id and p.id = new.project_id;
  if v_brand is null then return new; end if;
  if tg_op = 'INSERT' or new.project_id is distinct from old.project_id then
    new.brand_id := v_brand;
  elsif new.brand_id is distinct from old.brand_id and new.brand_id is distinct from v_brand then
    -- A brand being deleted clears itself from everything; that is not someone moving the task out of the project.
    if new.brand_id is not null or exists (select 1 from public.brands b where b.id = old.brand_id) then
      new.project_id := null;
    end if;
  end if;
  return new;
end;
$$;

-- ------------------------------------------------------------------------------
-- Changes
-- ------------------------------------------------------------------------------
drop function public.board_create_ticket(uuid, text, text, text, text, text, uuid, uuid, uuid, date, uuid, text, text, text);
create function public.board_create_ticket(
  p_org uuid, p_title text, p_description text, p_type text, p_priority text, p_status text,
  p_brand uuid, p_assignee uuid, p_reviewer uuid, p_due date,
  p_project uuid default null, p_format text default null, p_size text default null, p_source text default null,
  p_parent uuid default null, p_estimate int default null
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
  if p_project is not null and not exists (select 1 from public.projects p where p.id = p_project and p.org_id = p_org) then
    raise exception 'That project is not in this workspace.' using errcode = '22023';
  end if;

  insert into public.board_counters as c (org_id, last_number) values (p_org, 1)
    on conflict (org_id) do update set last_number = c.last_number + 1
    returning c.last_number into v_number;

  insert into public.tickets (org_id, brand_id, number, title, description, type, priority, status, position, reporter_id, assignee_id, reviewer_id, due_date, submitted_at,
                              project_id, format, size, source, parent_id, estimate_minutes)
  values (p_org, p_brand, v_number, btrim(p_title), coalesce(btrim(p_description), ''), p_type, p_priority, p_status,
          coalesce((select max(t.position) from public.tickets t where t.org_id = p_org and t.status = p_status), 0) + 1000,
          v_actor, p_assignee, p_reviewer, p_due, case when p_status = 'in_review' then now() end,
          p_project, nullif(btrim(p_format), ''), nullif(btrim(p_size), ''), p_source, p_parent, p_estimate)
  returning * into v;

  perform private.board_log(v, 'created');
  perform private.board_notify(v, v.assignee_id, 'ticket_assigned', 'Task for you', null);
  if v.status = 'in_review' then
    perform private.board_notify(v, v.reviewer_id, 'ticket_review', 'Please check', null);
  end if;
  return v.id;
end;
$$;

create or replace function public.board_update_ticket(p_ticket uuid, p_changes jsonb)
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
    if k not in ('title', 'description', 'type', 'priority', 'due_date', 'brand_id', 'assignee_id', 'reviewer_id', 'reporter_id',
                 'project_id', 'format', 'size', 'source', 'parent_id', 'estimate_minutes', 'progress') then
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
  if p_changes ? 'project_id' then
    v.project_id := nullif(p_changes ->> 'project_id', '')::uuid;
    if v.project_id is not null and not exists (select 1 from public.projects p where p.id = v.project_id and p.org_id = v.org_id) then
      raise exception 'That project is not in this workspace.' using errcode = '22023';
    end if;
  end if;
  if p_changes ? 'parent_id' then v.parent_id := nullif(p_changes ->> 'parent_id', '')::uuid; end if;
  if v.parent_id is not null and v.parent_id is not distinct from v_old.parent_id
     and (v.brand_id is distinct from v_old.brand_id or v.project_id is distinct from v_old.project_id) then
    raise exception 'A subtask stays in its parent''s brand and project. Change them on the parent task.' using errcode = '22023';
  end if;
  if p_changes ? 'estimate_minutes' then v.estimate_minutes := nullif(p_changes ->> 'estimate_minutes', '')::int; end if;
  if p_changes ? 'progress' then v.progress := coalesce((p_changes ->> 'progress')::int, 0); end if;
  if p_changes ? 'format' then v.format := nullif(btrim(p_changes ->> 'format'), ''); end if;
  if p_changes ? 'size' then v.size := nullif(btrim(p_changes ->> 'size'), ''); end if;
  if p_changes ? 'source' then v.source := nullif(p_changes ->> 'source', ''); end if;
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
    due_date = v.due_date, brand_id = v.brand_id, assignee_id = v.assignee_id, reviewer_id = v.reviewer_id, reporter_id = v.reporter_id,
    project_id = v.project_id, format = v.format, size = v.size, source = v.source,
    parent_id = v.parent_id, estimate_minutes = v.estimate_minutes, progress = v.progress
    where id = v.id;

  if v.assignee_id is distinct from v_old.assignee_id then
    perform private.board_log(v, 'assigned', jsonb_build_object('from', v_old.assignee_id, 'to', v.assignee_id));
    perform private.board_notify(v, v.assignee_id, 'ticket_assigned', 'Task for you', null);
  end if;
  if (v.title, v.description, v.type, v.priority, v.due_date, v.brand_id, v.reviewer_id, v.reporter_id, v.project_id, v.format, v.size, v.source,
      v.parent_id, v.estimate_minutes, v.progress)
     is distinct from (v_old.title, v_old.description, v_old.type, v_old.priority, v_old.due_date, v_old.brand_id, v_old.reviewer_id, v_old.reporter_id,
                       v_old.project_id, v_old.format, v_old.size, v_old.source, v_old.parent_id, v_old.estimate_minutes, v_old.progress) then
    perform private.board_log(v, 'edited');
  end if;
  -- someone newly asked to check work that is already waiting hears about it
  if v.status = 'in_review' and v.reviewer_id is distinct from v_old.reviewer_id then
    perform private.board_notify(v, v.reviewer_id, 'ticket_review', 'Please check', null);
  end if;
end;
$$;

create function public.board_log_time(p_ticket uuid, p_minutes int, p_day date, p_note text default '')
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.tickets;
  v_actor uuid := (select auth.uid());
  v_id uuid;
begin
  select * into v from public.tickets t where t.id = p_ticket for update;
  if v.id is null or private.board_level(v.org_id, v_actor) < 2 then
    raise exception 'You are not allowed to log time on this task.' using errcode = '42501';
  end if;
  if p_minutes is null or p_minutes not between 1 and 1440 then
    raise exception 'Log between 1 minute and 24 hours at a time.' using errcode = '22023';
  end if;
  -- a day ahead of the server's is already today somewhere
  if p_day is null or p_day > current_date + 1 then
    raise exception 'Time is logged for a day that has happened.' using errcode = '22023';
  end if;
  if (select count(*) from public.ticket_time e where e.org_id = v.org_id and e.ticket_id = v.id) >= 500 then
    raise exception 'This task has 500 time entries. Remove some old ones first.' using errcode = '54000';
  end if;
  insert into public.ticket_time (org_id, ticket_id, user_id, minutes, day, note)
  values (v.org_id, v.id, v_actor, p_minutes, p_day, btrim(coalesce(p_note, '')))
  returning id into v_id;
  return v_id;
end;
$$;

create function public.board_delete_time(p_entry uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.ticket_time;
  v_actor uuid := (select auth.uid());
  v_level int;
begin
  select * into v from public.ticket_time e where e.id = p_entry for update;
  v_level := case when v.id is null then 0 else private.board_level(v.org_id, v_actor) end;
  if v_actor is null or not (v_level >= 3 or (v_level = 2 and v.user_id = v_actor) is true) then
    raise exception 'You can only remove your own time. Someone with full board access can remove any.' using errcode = '42501';
  end if;
  delete from public.ticket_time where id = v.id;
end;
$$;

-- ------------------------------------------------------------------------------
-- Who may read and run
-- ------------------------------------------------------------------------------
alter table public.ticket_time enable row level security;
create policy ticket_time_select on public.ticket_time for select to authenticated using (private.feature_level(org_id, 'board') >= 1);
create policy ticket_time_insert on public.ticket_time for insert to authenticated with check (false);
create policy ticket_time_update on public.ticket_time for update to authenticated using (false) with check (false);
create policy ticket_time_delete on public.ticket_time for delete to authenticated using (false);
revoke all on public.ticket_time from public, anon, authenticated;
grant select on public.ticket_time to authenticated;
grant all on public.ticket_time to service_role;

revoke all on function private.ticket_time_total() from public, anon, authenticated;
revoke all on function private.tickets_check_parent() from public, anon, authenticated;
revoke all on function private.tickets_carry_subtasks() from public, anon, authenticated;
do $$
declare f text;
begin
  foreach f in array array[
    'public.board_create_ticket(uuid,text,text,text,text,text,uuid,uuid,uuid,date,uuid,text,text,text,uuid,integer)', 'public.board_update_ticket(uuid,jsonb)',
    'public.board_log_time(uuid,integer,date,text)', 'public.board_delete_time(uuid)'
  ] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated, service_role', f);
  end loop;
end;
$$;
