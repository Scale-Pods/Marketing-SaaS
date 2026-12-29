-- ==============================================================================
-- Migration: 20261231000065_task_rules.sql
-- Purpose:   Task rules: small jobs the board does by itself. Both are off until someone turns them on.
--
--   * overdue    tells the people on a task once its due date has passed, once or again every few days.
--                One message per person, however many tasks. From 9 in the morning, India time.
--   * sent_back  when a checker sends a task back, adds a "Fix: ..." subtask for the person doing it, and marks
--                that subtask done when the task is accepted. A subtask has no subtasks, so none is added to one.
--   * Kept separate from Automations, which answers comments on social posts.
--   * Changing the rules needs full board access. Signed-in people only read these tables.
-- ==============================================================================

create table public.task_rules (
  org_id uuid primary key references public.organizations(id) on delete cascade,
  overdue_on boolean not null default false,
  -- 0: once for each due date
  overdue_repeat_days smallint not null default 0 check (overdue_repeat_days in (0, 1, 3, 7)),
  -- also tell the checker and the project's lead
  overdue_tell_leads boolean not null default true,
  sendback_on boolean not null default false,
  sendback_due_days smallint not null default 1 check (sendback_due_days between 0 and 30),
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now()
);

-- What a rule did: shown on the screen, and what stops a reminder being sent twice.
create table public.task_rule_runs (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  rule text not null check (rule in ('overdue', 'sent_back')),
  ticket_id uuid not null,
  -- the day it ran, in India time
  day date not null,
  -- overdue: the date that had passed, so a new date can be reminded about again
  due_date date,
  -- who was told, or who was given the subtask
  person_id uuid references auth.users(id) on delete set null,
  made_ticket_id uuid,
  created_at timestamptz not null default now(),
  foreign key (org_id, ticket_id) references public.tickets (org_id, id) on delete cascade,
  foreign key (org_id, made_ticket_id) references public.tickets (org_id, id) on delete set null (made_ticket_id)
);
create index idx_task_rule_runs_org on public.task_rule_runs (org_id, created_at desc);
create index idx_task_rule_runs_ticket on public.task_rule_runs (org_id, ticket_id, rule);
create trigger trg_task_rules_immutable_org before update on public.task_rules
  for each row execute function private.prevent_org_id_change();
create trigger trg_task_rule_runs_immutable_org before update on public.task_rule_runs
  for each row execute function private.prevent_org_id_change();

do $$
declare
  t text;
begin
  foreach t in array array['task_rules', 'task_rule_runs'] loop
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

create function public.task_rules_save(p_org uuid, p_overdue_on boolean, p_repeat int, p_tell_leads boolean, p_sendback_on boolean, p_due_days int)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := (select auth.uid());
begin
  if private.board_level(p_org, v_actor) < 3 then
    raise exception 'Changing task rules needs full access to the board.' using errcode = '42501';
  end if;
  insert into public.task_rules (org_id, overdue_on, overdue_repeat_days, overdue_tell_leads, sendback_on, sendback_due_days, updated_by)
  values (p_org, p_overdue_on, p_repeat, p_tell_leads, p_sendback_on, p_due_days, v_actor)
  on conflict (org_id) do update set overdue_on = excluded.overdue_on, overdue_repeat_days = excluded.overdue_repeat_days,
    overdue_tell_leads = excluded.overdue_tell_leads, sendback_on = excluded.sendback_on, sendback_due_days = excluded.sendback_due_days,
    updated_by = excluded.updated_by, updated_at = now();
  insert into public.audit_log (org_id, org_slug, actor_id, action, target_type, target_id, metadata)
  select p_org, o.slug, v_actor, 'task_rules.changed', 'organization', p_org::text,
         jsonb_build_object('overdue_on', p_overdue_on, 'repeat_days', p_repeat, 'tell_leads', p_tell_leads, 'sendback_on', p_sendback_on, 'due_days', p_due_days)
  from public.organizations o where o.id = p_org;
end;
$$;

-- ------------------------------------------------------------------------------
-- Sent back, and accepted
-- ------------------------------------------------------------------------------
alter table public.ticket_activity drop constraint ticket_activity_action_check;
alter table public.ticket_activity add constraint ticket_activity_action_check
  check (action in ('created', 'assigned', 'moved', 'submitted', 'accepted', 'sent_back', 'edited', 'version', 'delivered', 'undelivered', 'rule'));

create function private.tickets_run_rules()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := (select auth.uid());
  v_rules public.task_rules;
  v_sub public.tickets;
  v_number int;
  v_title text;
  v_assignee uuid;
  v_checker uuid;
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if new.status = 'done' then
    -- the subtasks a rule added were about this round of work
    for v_sub in
      update public.tickets t set status = 'done', accepted_at = now(), rejection_note = null
      where t.org_id = new.org_id and t.status <> 'done' and t.id in (
        select r.made_ticket_id from public.task_rule_runs r where r.org_id = new.org_id and r.ticket_id = new.id and r.rule = 'sent_back')
      returning t.*
    loop
      perform private.board_log(v_sub, 'rule', jsonb_build_object('closed', true));
    end loop;
    return null;
  end if;

  -- sent back: out of review, with the reason the checker gave
  if old.status <> 'in_review' or new.status = 'in_review' or new.rejection_note is null or new.parent_id is not null then
    return null;
  end if;
  select * into v_rules from public.task_rules s where s.org_id = new.org_id;
  if v_rules.sendback_on is not true then
    return null;
  end if;

  v_title := left('Fix: ' || btrim(split_part(replace(new.rejection_note, E'\r', ''), E'\n', 1)), 200);
  v_assignee := case when private.board_level(new.org_id, new.assignee_id) >= 2 then new.assignee_id end;
  v_checker := case when private.board_level(new.org_id, v_actor) >= 2 then v_actor else new.reviewer_id end;
  insert into public.board_counters as c (org_id, last_number) values (new.org_id, 1)
    on conflict (org_id) do update set last_number = c.last_number + 1
    returning c.last_number into v_number;
  insert into public.tickets (org_id, number, title, description, type, priority, status, position, reporter_id, assignee_id, reviewer_id, due_date, parent_id)
  values (new.org_id, v_number, v_title, new.rejection_note, new.type, new.priority, 'not_started',
          coalesce((select max(t.position) from public.tickets t where t.org_id = new.org_id and t.status = 'not_started'), 0) + 1000,
          v_actor, v_assignee, v_checker, v_today + v_rules.sendback_due_days, new.id)
  returning * into v_sub;

  perform private.board_log(v_sub, 'created');
  perform private.board_log(new, 'rule', jsonb_build_object('made', v_sub.number));
  -- no second message: the person has just been told the task came back
  insert into public.task_rule_runs (org_id, rule, ticket_id, day, person_id, made_ticket_id)
  values (new.org_id, 'sent_back', new.id, v_today, v_assignee, v_sub.id);
  return null;
end;
$$;
create trigger trg_tickets_run_rules after update of status on public.tickets
  for each row when (old.status is distinct from new.status)
  execute function private.tickets_run_rules();

-- ------------------------------------------------------------------------------
-- Overdue (the worker asks every hour)
-- ------------------------------------------------------------------------------
create function public.task_rules_remind(p_now timestamptz default now())
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_local timestamp := p_now at time zone 'Asia/Kolkata';
  v_today date := (p_now at time zone 'Asia/Kolkata')::date;
  v_due jsonb;
  v_n int;
  r record;
begin
  if extract(hour from v_local) < 9 then
    return 0;
  end if;
  -- two workers asking at once must not send twice
  perform pg_advisory_xact_lock(hashtextextended('task_rules_remind', 0));

  -- each late task with each person to tell; "main" is whoever it is waiting on
  select coalesce(jsonb_agg(to_jsonb(x)), '[]') into v_due
  from (
    select distinct d.org_id, d.id, d.number, d.title, d.due_date, w.who, (w.who = d.main) is true as main
    from (
      select t.org_id, t.id, t.number, t.title, t.due_date, t.reviewer_id, p.lead_id, s.overdue_tell_leads as leads,
             case when t.status = 'in_review' and t.reviewer_id is not null then t.reviewer_id else coalesce(t.assignee_id, t.reporter_id) end as main
      from public.task_rules s
      join public.organizations o on o.id = s.org_id and o.status = 'active'
      join public.tickets t on t.org_id = s.org_id
      left join public.projects p on p.org_id = t.org_id and p.id = t.project_id
      where s.overdue_on and t.status not in ('done', 'on_hold') and t.due_date < v_today
        and not exists (
          select 1 from public.task_rule_runs q
          where q.org_id = t.org_id and q.ticket_id = t.id and q.rule = 'overdue' and q.due_date = t.due_date
            and (s.overdue_repeat_days = 0 or q.day > v_today - s.overdue_repeat_days))
    ) d
    cross join lateral unnest(array[d.main, case when d.leads then d.reviewer_id end, case when d.leads then d.lead_id end]) as w(who)
    where w.who is not null and private.board_level(d.org_id, w.who) >= 1
  ) x;

  insert into public.task_rule_runs (org_id, rule, ticket_id, day, due_date, person_id)
  select distinct on (x.org_id, x.id) x.org_id, 'overdue', x.id, v_today, x.due_date, x.who
  from jsonb_to_recordset(v_due) as x(org_id uuid, id uuid, due_date date, who uuid, main boolean)
  order by x.org_id, x.id, x.main desc;
  get diagnostics v_n = row_count;

  for r in
    select x.org_id, x.who, count(*)::int as n, min(x.number) as number, min(x.title) as title, min(x.due_date) as due,
           string_agg('T-' || x.number || ' ' || x.title, ', ' order by x.due_date, x.number) as names
    from jsonb_to_recordset(v_due) as x(org_id uuid, number int, title text, due_date date, who uuid)
    group by x.org_id, x.who
  loop
    perform private.notify_user(r.org_id, r.who, 'ticket_overdue',
      case when r.n = 1 then 'Overdue: T-' || r.number || ' ' || r.title else r.n || ' tasks are overdue' end,
      case when r.n = 1 then 'It was due on ' || to_char(r.due, 'FMDD Mon YYYY') || '.' else left(r.names, 900) end,
      case when r.n = 1 then '/board?ticket=' || r.number else '/board' end);
  end loop;
  return v_n;
end;
$$;

revoke all on function private.tickets_run_rules() from public, anon, authenticated;
revoke all on function public.task_rules_save(uuid, boolean, int, boolean, boolean, int) from public, anon, authenticated;
revoke all on function public.task_rules_remind(timestamptz) from public, anon, authenticated;
grant execute on function public.task_rules_save(uuid, boolean, int, boolean, boolean, int) to authenticated, service_role;
grant execute on function public.task_rules_remind(timestamptz) to service_role;
