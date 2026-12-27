-- Planning views (Timeline, task calendar, Workload): a task may now say when work on it begins.
alter table public.tickets add column start_date date;
alter table public.tickets add constraint tickets_start_before_due check (start_date is null or due_date is null or start_date <= due_date);

drop function public.board_create_ticket(uuid, text, text, text, text, text, uuid, uuid, uuid, date, uuid, text, text, text, uuid, int);
create function public.board_create_ticket(
  p_org uuid, p_title text, p_description text, p_type text, p_priority text, p_status text,
  p_brand uuid, p_assignee uuid, p_reviewer uuid, p_due date,
  p_project uuid default null, p_format text default null, p_size text default null, p_source text default null,
  p_parent uuid default null, p_estimate int default null, p_start date default null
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

  if p_start > p_due then
    raise exception 'The start date has to be on or before the due date.' using errcode = '22023';
  end if;
  insert into public.board_counters as c (org_id, last_number) values (p_org, 1)
    on conflict (org_id) do update set last_number = c.last_number + 1
    returning c.last_number into v_number;

  insert into public.tickets (org_id, brand_id, number, title, description, type, priority, status, position, reporter_id, assignee_id, reviewer_id, due_date, submitted_at,
                              project_id, format, size, source, parent_id, estimate_minutes, start_date)
  values (p_org, p_brand, v_number, btrim(p_title), coalesce(btrim(p_description), ''), p_type, p_priority, p_status,
          coalesce((select max(t.position) from public.tickets t where t.org_id = p_org and t.status = p_status), 0) + 1000,
          v_actor, p_assignee, p_reviewer, p_due, case when p_status = 'in_review' then now() end,
          p_project, nullif(btrim(p_format), ''), nullif(btrim(p_size), ''), p_source, p_parent, p_estimate, p_start)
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
                 'project_id', 'format', 'size', 'source', 'parent_id', 'estimate_minutes', 'progress', 'start_date') then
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
  if p_changes ? 'start_date' then v.start_date := nullif(p_changes ->> 'start_date', '')::date; end if;
  if v.start_date > v.due_date then
    raise exception 'The start date has to be on or before the due date.' using errcode = '22023';
  end if;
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
    parent_id = v.parent_id, estimate_minutes = v.estimate_minutes, progress = v.progress, start_date = v.start_date
    where id = v.id;

  if v.assignee_id is distinct from v_old.assignee_id then
    perform private.board_log(v, 'assigned', jsonb_build_object('from', v_old.assignee_id, 'to', v.assignee_id));
    perform private.board_notify(v, v.assignee_id, 'ticket_assigned', 'Task for you', null);
  end if;
  if (v.title, v.description, v.type, v.priority, v.due_date, v.brand_id, v.reviewer_id, v.reporter_id, v.project_id, v.format, v.size, v.source,
      v.parent_id, v.estimate_minutes, v.progress, v.start_date)
     is distinct from (v_old.title, v_old.description, v_old.type, v_old.priority, v_old.due_date, v_old.brand_id, v_old.reviewer_id, v_old.reporter_id,
                       v_old.project_id, v_old.format, v_old.size, v_old.source, v_old.parent_id, v_old.estimate_minutes, v_old.progress, v_old.start_date) then
    perform private.board_log(v, 'edited');
  end if;
  -- someone newly asked to check work that is already waiting hears about it
  if v.status = 'in_review' and v.reviewer_id is distinct from v_old.reviewer_id then
    perform private.board_notify(v, v.reviewer_id, 'ticket_review', 'Please check', null);
  end if;
end;
$$;

revoke all on function public.board_create_ticket(uuid,text,text,text,text,text,uuid,uuid,uuid,date,uuid,text,text,text,uuid,integer,date) from public, anon;
grant execute on function public.board_create_ticket(uuid,text,text,text,text,text,uuid,uuid,uuid,date,uuid,text,text,text,uuid,integer,date) to authenticated, service_role;
