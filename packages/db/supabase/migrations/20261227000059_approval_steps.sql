-- ==============================================================================
-- Approval steps: a workspace may have a post approved by one to three people in turn
--
--   approval_steps     who approves each step: a person, a team, a custom role, a built-in role, or anyone who may approve.
--   review_requests    one row per step of a post, tied together by round_id. A post is approved only by the last step.
--
-- Rules, enforced here:
--   * A step is decided by someone it names, who has Full access to Creative Review. Owners and admins may stand in.
--   * If nobody it names can act (they left, or they wrote the post), anyone who may approve can.
--   * On a two-person plan the writer and sender never approve, and one person approves only one step of a post
--     unless nobody else can.
--   * Sending back ends the round: the writer changes it and it starts again at step 1.
--   * No steps configured, or a plan without maker-checker: exactly the single approval there was before.
-- ==============================================================================

create table public.approval_steps (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  position smallint not null check (position between 1 and 3),
  name text not null check (name = btrim(name) and char_length(name) between 1 and 40),
  -- At most one of these; none means anyone who may approve. Deliberately no foreign keys: clearing the value when a
  -- person or team goes would widen who may approve. A step naming someone who is gone falls to owners and admins.
  user_id uuid,
  team_id uuid,
  custom_role_id uuid,
  role public.org_role check (role in ('owner', 'admin', 'editor', 'reviewer')),
  created_at timestamptz not null default now(),
  unique (org_id, position),
  check (num_nonnulls(user_id, team_id, custom_role_id, role) <= 1)
);

alter table public.review_requests
  add column step smallint not null default 1 check (step between 1 and 3),
  add column steps smallint not null default 1 check (steps between 1 and 3),
  add column step_name text check (char_length(step_name) <= 40),
  add column round_id uuid not null default gen_random_uuid();
create index idx_review_requests_round on public.review_requests (org_id, round_id);

-- 1. Who may decide a step --------------------------------------------------------------

-- How many steps apply to this workspace now. 0 = the single approval.
create function private.approval_step_count(p_org uuid)
returns integer
language sql stable security definer set search_path = ''
as $$
  select case when private.maker_checker_on(p_org)
    then (select count(*)::int from public.approval_steps s where s.org_id = p_org) else 0 end;
$$;

-- Is this person one the step names?
create function private.step_names(p_org uuid, p_position integer, p_user uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1
    from public.approval_steps s
    join public.memberships m on m.org_id = s.org_id and m.user_id = p_user and m.status = 'active'
    where s.org_id = p_org and s.position = p_position and (
      num_nonnulls(s.user_id, s.team_id, s.custom_role_id, s.role) = 0
      or s.user_id = m.user_id
      or s.custom_role_id = m.custom_role_id
      or s.role = m.role
      or exists (select 1 from public.team_members t where t.org_id = s.org_id and t.team_id = s.team_id and t.user_id = m.user_id)
    )
  );
$$;

-- Named by the step, or an owner or admin standing in; and able to approve at all.
create function private.step_named_or_manager(p_org uuid, p_position integer, p_user uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select private.review_level(p_org, p_user) >= 3 and (
    private.step_names(p_org, p_position, p_user)
    or exists (select 1 from public.memberships m where m.org_id = p_org and m.user_id = p_user and m.role in ('owner', 'admin'))
  );
$$;

-- May this person act on the step (send it back)? Falls open to any approver when nobody named could act.
create function private.step_member(p_org uuid, p_item uuid, p_position integer, p_sender uuid, p_user uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select private.review_level(p_org, p_user) >= 3 and (
    private.step_named_or_manager(p_org, p_position, p_user)
    or not exists (
      select 1 from public.memberships m
      where m.org_id = p_org and m.status = 'active'
        and m.user_id is distinct from p_sender and not private.wrote_item(p_item, m.user_id)
        and private.step_named_or_manager(p_org, p_position, m.user_id))
  );
$$;

create function private.approved_in_round(p_org uuid, p_round uuid, p_user uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.review_requests r
    where r.org_id = p_org and r.round_id = p_round and r.status = 'approved' and r.decided_by = p_user);
$$;

-- May this person approve the step? One person, one step, while somebody else can take it.
create function private.can_approve_step(p_org uuid, p_item uuid, p_position integer, p_round uuid, p_sender uuid, p_user uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select private.step_member(p_org, p_item, p_position, p_sender, p_user) and (
    not private.two_person_rule(p_org, p_user)
    or p_round is null
    or not private.approved_in_round(p_org, p_round, p_user)
    or not exists (
      select 1 from public.memberships m
      where m.org_id = p_org and m.status = 'active' and m.user_id <> p_user
        and m.user_id is distinct from p_sender and not private.wrote_item(p_item, m.user_id)
        and not private.approved_in_round(p_org, p_round, m.user_id)
        and private.step_named_or_manager(p_org, p_position, m.user_id))
  );
$$;

-- Tell the people a waiting step is for: those it names, or else whoever can take it.
create function private.notify_step(p_request uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v record;
  v_users uuid[];
  v_user uuid;
  v_title text;
begin
  select r.org_id, r.content_item_id, r.step, r.steps, r.step_name, r.round_id, r.submitted_by, r.note,
         coalesce(nullif(c.title, ''), c.type) as label
  into v
  from public.review_requests r join public.content_items c on c.id = r.content_item_id
  where r.id = p_request and r.status = 'pending';
  if v.org_id is null then return; end if;

  select coalesce(array_agg(m.user_id) filter (where private.step_names(v.org_id, v.step, m.user_id)), '{}')
  into v_users
  from public.memberships m
  where m.org_id = v.org_id and m.status = 'active' and m.user_id is distinct from v.submitted_by
    and not private.wrote_item(v.content_item_id, m.user_id)
    and private.can_approve_step(v.org_id, v.content_item_id, v.step, v.round_id, v.submitted_by, m.user_id);
  if cardinality(v_users) = 0 then
    select coalesce(array_agg(m.user_id), '{}') into v_users
    from public.memberships m
    where m.org_id = v.org_id and m.status = 'active' and m.user_id is distinct from v.submitted_by
      and not private.wrote_item(v.content_item_id, m.user_id)
      and private.can_approve_step(v.org_id, v.content_item_id, v.step, v.round_id, v.submitted_by, m.user_id);
  end if;

  v_title := 'Review requested'
    || case when v.steps > 1 then ' (step ' || v.step || ' of ' || v.steps || coalesce(': ' || v.step_name, '') || ')' else '' end
    || ': ' || v.label;
  foreach v_user in array v_users loop
    perform private.notify_user(v.org_id, v_user, 'assigned_for_review', v_title, v.note, '/review?item=' || v.content_item_id::text);
  end loop;
end;
$$;

-- 2. The review functions, with steps ---------------------------------------------------

create or replace function public.submit_for_review(p_item uuid, p_reviewer uuid default null, p_note text default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := (select auth.uid());
  v_item record;
  v_id uuid;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_label text;
  v_user uuid;
  v_steps integer;
begin
  if v_actor is null then
    raise exception 'Sign in to send for review' using errcode = '42501';
  end if;
  if v_note is not null and length(v_note) > 1000 then
    raise exception 'The note is too long (1000 characters at most)' using errcode = '22023';
  end if;

  select ci.id, ci.org_id, ci.status, ci.title, ci.type into v_item from public.content_items ci where ci.id = p_item for update;
  if not found or private.review_level(v_item.org_id, v_actor) < 2 then
    raise exception 'You are not allowed to send this item for review' using errcode = '42501';
  end if;
  if v_item.status not in ('draft', 'ready', 'rejected') then
    raise exception 'Only drafts, ready items and sent-back items can be sent for review' using errcode = '22023';
  end if;
  v_steps := private.approval_step_count(v_item.org_id);
  if p_reviewer is not null then
    if v_steps > 0 then
      raise exception 'This workspace uses approval steps, so each step decides who reviews' using errcode = '22023';
    end if;
    if private.review_level(v_item.org_id, p_reviewer) < 3 then
      raise exception 'That person cannot review in this workspace' using errcode = '22023';
    end if;
    if private.two_person_rule(v_item.org_id, p_reviewer) then
      if p_reviewer = v_actor then
        raise exception 'You cannot choose yourself as the reviewer (maker-checker)' using errcode = '22023';
      end if;
      if private.wrote_item(p_item, p_reviewer) then
        raise exception 'That person wrote or last changed this post, so choose someone else (maker-checker)' using errcode = '22023';
      end if;
    end if;
  end if;

  insert into public.review_requests (org_id, content_item_id, submitted_by, reviewer_id, note, step, steps, step_name)
  values (v_item.org_id, p_item, v_actor, p_reviewer, v_note, 1, greatest(v_steps, 1),
          (select s.name from public.approval_steps s where v_steps > 0 and s.org_id = v_item.org_id and s.position = 1))
  returning id into v_id;

  update public.content_items set status = 'in_review', submitted_by = v_actor, reviewer_id = p_reviewer where id = p_item;

  insert into public.content_activity (org_id, content_item_id, actor_id, kind, note)
  values (v_item.org_id, p_item, v_actor, 'submitted', v_note);

  if v_steps > 0 then
    perform private.notify_step(v_id);
    return v_id;
  end if;

  v_label := coalesce(nullif(v_item.title, ''), v_item.type);
  for v_user in
    select m.user_id from public.memberships m
    where m.org_id = v_item.org_id and m.status = 'active' and m.user_id <> v_actor
      and (case when p_reviewer is not null then m.user_id = p_reviewer else private.review_level(v_item.org_id, m.user_id) >= 3 end)
      -- do not ask someone who is not allowed to approve it
      and not (private.maker_checker_on(v_item.org_id) and private.wrote_item(p_item, m.user_id))
  loop
    perform private.notify_user(v_item.org_id, v_user, 'assigned_for_review', 'Review requested: ' || v_label, v_note, '/review?item=' || p_item::text);
  end loop;
  return v_id;
end;
$$;

create or replace function private.decide_one(p_item uuid, p_decision text, p_note text, p_actor uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_item record;
  v_req record;
  v_slug text;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_role public.org_role;
  v_label text;
  v_self boolean := false;
  v_count integer;
  v_total integer;
  v_final boolean := true;
  v_step_name text;
  v_step_text text;
  v_next uuid;
begin
  if p_actor is null then
    raise exception 'Sign in to review' using errcode = '42501';
  end if;
  if p_decision not in ('approve', 'send_back') then
    raise exception 'Unknown decision' using errcode = '22023';
  end if;
  if v_note is not null and length(v_note) > 1000 then
    raise exception 'The note is too long (1000 characters at most)' using errcode = '22023';
  end if;

  select ci.id, ci.org_id, ci.title, ci.type, ci.status, ci.created_by into v_item from public.content_items ci where ci.id = p_item for update;
  if not found or private.review_level(v_item.org_id, p_actor) < 3 then
    raise exception 'You are not allowed to review this item' using errcode = '42501';
  end if;
  v_count := private.approval_step_count(v_item.org_id);

  select * into v_req from public.review_requests r where r.content_item_id = p_item and r.status = 'pending' for update;
  if not found then
    if v_item.status <> 'ready' then
      raise exception 'This item is not waiting for review';
    end if;
    -- decided straight from the queue: record it as the writer's request, so they hear the outcome
    insert into public.review_requests (org_id, content_item_id, submitted_by, steps)
    values (v_item.org_id, p_item, v_item.created_by, greatest(v_count, 1))
    returning * into v_req;
  end if;

  select m.role into v_role from public.memberships m where m.org_id = v_item.org_id and m.user_id = p_actor;
  if v_count = 0 and v_req.reviewer_id is not null and v_req.reviewer_id <> p_actor and v_role not in ('owner', 'admin') then
    raise exception 'This review was assigned to someone else';
  end if;
  if p_decision = 'approve' and private.two_person_rule(v_item.org_id, p_actor) then
    if v_req.submitted_by = p_actor then
      raise exception 'You submitted this item, so someone else has to approve it (maker-checker)' using errcode = '42501';
    end if;
    if private.wrote_item(p_item, p_actor) then
      raise exception 'You wrote or last changed this post, so someone else has to approve it (maker-checker)' using errcode = '42501';
    end if;
  end if;

  if v_count > 0 then
    select s.name into v_step_name from public.approval_steps s where s.org_id = v_item.org_id and s.position = v_req.step;
    if not private.step_member(v_item.org_id, p_item, v_req.step, v_req.submitted_by, p_actor) then
      raise exception 'This step (%) is for someone else to decide', coalesce(v_step_name, 'step ' || v_req.step) using errcode = '42501';
    end if;
    if p_decision = 'approve'
       and not private.can_approve_step(v_item.org_id, p_item, v_req.step, v_req.round_id, v_req.submitted_by, p_actor) then
      raise exception 'You approved an earlier step of this post, so someone else has to approve this one' using errcode = '42501';
    end if;
  end if;

  if p_decision = 'approve' and private.solo_approver(v_item.org_id, p_actor) then
    v_self := coalesce(v_req.submitted_by = p_actor, false) or private.wrote_item(p_item, p_actor);
  end if;

  -- the only possible approver finishes it in one go: there is nobody to hand the next step to
  v_total := case when v_count = 0 or private.solo_approver(v_item.org_id, p_actor) then v_req.step else greatest(v_req.step, v_count) end;
  v_final := p_decision = 'send_back' or v_req.step >= v_total;
  v_step_text := case when v_count > 1 then 'Step ' || v_req.step || ' of ' || greatest(v_req.step, v_count) || coalesce(': ' || v_step_name, '') || '.' end;

  update public.review_requests
  set status = case when p_decision = 'approve' then 'approved' else 'sent_back' end,
      decided_by = p_actor, decided_at = now(), decision_note = v_note,
      steps = case when p_decision = 'approve' then v_total else greatest(v_total, v_req.step) end,
      step_name = v_step_name
  where id = v_req.id;

  if not v_final then
    insert into public.review_requests (org_id, content_item_id, submitted_by, note, step, steps, step_name, round_id)
    values (v_item.org_id, p_item, v_req.submitted_by, v_req.note, v_req.step + 1, v_total,
            (select s.name from public.approval_steps s where s.org_id = v_item.org_id and s.position = v_req.step + 1), v_req.round_id)
    returning id into v_next;
    update public.content_items set status = 'in_review', submitted_by = v_req.submitted_by, reviewer_id = null where id = p_item;
  else
    update public.content_items
    set status = case when p_decision = 'approve' then 'approved' else 'rejected' end,
        reviewer_id = p_actor
    where id = p_item;
  end if;

  insert into public.content_activity (org_id, content_item_id, actor_id, kind, note)
  values (v_item.org_id, p_item, p_actor, case when p_decision = 'approve' then 'approved' else 'sent_back' end,
          nullif(left(concat_ws(' ', v_step_text,
            case when v_self then 'Approved their own post: nobody else in the workspace can approve.' end, v_note), 1000), ''));

  select o.slug into v_slug from public.organizations o where o.id = v_item.org_id;
  insert into public.audit_log (org_id, org_slug, actor_id, action, target_type, target_id, metadata)
  values (v_item.org_id, coalesce(v_slug, 'unknown'), p_actor,
          case when p_decision <> 'approve' then 'review.sent_back' when v_final then 'review.approved' else 'review.step_approved' end,
          'content_item', p_item::text,
          jsonb_build_object('request_id', v_req.id, 'note', v_note, 'self_approved', v_self, 'step', v_req.step, 'steps', v_total));

  if not v_final then
    perform private.notify_step(v_next);
    return v_req.id;
  end if;

  v_label := coalesce(nullif(v_item.title, ''), v_item.type);
  if v_req.submitted_by is not null and v_req.submitted_by <> p_actor then
    perform private.notify_user(
      v_item.org_id, v_req.submitted_by,
      case when p_decision = 'approve' then 'approved' else 'sent_back' end,
      case when p_decision = 'approve' then 'Approved: ' else 'Sent back: ' end || v_label,
      v_note, '/review?item=' || p_item::text);
  end if;
  return v_req.id;
end;
$$;

-- holds for server code too
create or replace function private.guard_review_request()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    if old.status <> 'pending' then
      if new is distinct from old then
        raise exception 'A finished review cannot be changed' using errcode = '42501';
      end if;
      return new;
    end if;
    if new.content_item_id <> old.content_item_id or new.submitted_by is distinct from old.submitted_by
       or new.created_at <> old.created_at or new.step <> old.step or new.round_id <> old.round_id then
      raise exception 'A review request cannot be moved or reassigned' using errcode = '42501';
    end if;
  end if;

  if new.status in ('approved', 'sent_back') then
    if new.decided_by is null or new.decided_at is null then
      raise exception 'A decision records who made it and when' using errcode = '23514';
    end if;
    if private.review_level(new.org_id, new.decided_by) < 3 then
      raise exception 'Only people who may approve can decide a review' using errcode = '42501';
    end if;
    if new.status = 'approved' and private.two_person_rule(new.org_id, new.decided_by) then
      if new.submitted_by is not null and new.decided_by = new.submitted_by then
        raise exception 'The person who submitted an item cannot approve it (maker-checker)' using errcode = '42501';
      end if;
      if private.wrote_item(new.content_item_id, new.decided_by) then
        raise exception 'The person who wrote or last changed a post cannot approve it (maker-checker)' using errcode = '42501';
      end if;
    end if;
    if private.approval_step_count(new.org_id) > 0 then
      if not private.step_member(new.org_id, new.content_item_id, new.step, new.submitted_by, new.decided_by) then
        raise exception 'This step is for someone else to decide' using errcode = '42501';
      end if;
      if new.status = 'approved' then
        if not private.can_approve_step(new.org_id, new.content_item_id, new.step, new.round_id, new.submitted_by, new.decided_by) then
          raise exception 'This person approved an earlier step of the post' using errcode = '42501';
        end if;
        if new.steps < private.approval_step_count(new.org_id) and not private.solo_approver(new.org_id, new.decided_by) then
          raise exception 'A post has to pass every approval step' using errcode = '42501';
        end if;
      end if;
    end if;
  end if;
  return new;
end;
$$;

-- "approved" now needs the last step, not any step
create or replace function private.guard_content_item_status()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status is not distinct from old.status then
    return new;
  end if;

  if new.status = 'approved' then
    if not (old.status = 'scheduled' and old.approved_at is not null) and not exists (
      select 1 from public.review_requests r
      where r.content_item_id = new.id and r.status = 'approved' and r.step >= r.steps
        and r.decided_by is not null and r.decided_at = now()
    ) then
      raise exception 'An item becomes approved only through an approved review' using errcode = '42501';
    end if;
  elsif new.status = 'in_review' then
    if not exists (select 1 from public.review_requests r where r.content_item_id = new.id and r.status = 'pending') then
      raise exception 'An item goes into review only with a review request' using errcode = '42501';
    end if;
  end if;

  -- leaving review by any other road withdraws the open request
  if old.status = 'in_review' and new.status not in ('in_review', 'approved', 'rejected') then
    update public.review_requests set status = 'cancelled' where content_item_id = new.id and status = 'pending';
  end if;
  return new;
end;
$$;

-- 3. What the screens need --------------------------------------------------------------

-- For each post still to be approved: which step it is at, and what the caller may do with it.
create function public.review_steps(p_org uuid, p_items uuid[])
returns table (item_id uuid, step integer, steps integer, step_name text, can_approve boolean, can_send_back boolean, named boolean, waiting_for text[])
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_me uuid := (select auth.uid());
  v_count integer;
begin
  if private.review_level(p_org, v_me) < 1 then return; end if;
  v_count := private.approval_step_count(p_org);
  if v_count = 0 then return; end if;

  return query
    with posts as (
      select c.id, coalesce(r.step, 1)::int as at_step, r.round_id,
             case when r.id is null then c.created_by else r.submitted_by end as sender
      from public.content_items c
      left join public.review_requests r on r.content_item_id = c.id and r.status = 'pending'
      where c.org_id = p_org and c.id = any (p_items[1:300]) and c.status in ('ready', 'in_review')
    )
    select p.id, p.at_step, greatest(p.at_step, v_count),
           (select s.name from public.approval_steps s where s.org_id = p_org and s.position = p.at_step),
           private.can_approve_step(p_org, p.id, p.at_step, p.round_id, p.sender, v_me),
           private.step_member(p_org, p.id, p.at_step, p.sender, v_me),
           private.step_names(p_org, p.at_step, v_me),
           (select coalesce(array_agg(w.name order by w.name), '{}') from (
              select coalesce(nullif(btrim(pr.full_name), ''), pr.email, 'Teammate') as name
              from public.memberships m join public.profiles pr on pr.id = m.user_id
              where m.org_id = p_org and m.status = 'active' and m.user_id is distinct from p.sender
                and not private.wrote_item(p.id, m.user_id)
                and private.step_names(p_org, p.at_step, m.user_id)
                and private.review_level(p_org, m.user_id) >= 3
              order by 1 limit 5) w)
    from posts p;
end;
$$;

-- Replace the workspace's steps (an empty list goes back to a single approval).
create function public.save_approval_steps(p_org uuid, p_steps jsonb)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_step jsonb;
  v_position integer := 0;
  v_name text;
  v_kind text;
  v_value text;
begin
  if not private.manages_workspace(p_org) then
    raise exception 'Only an owner or admin can set approval steps' using errcode = '42501';
  end if;
  if p_steps is null or jsonb_typeof(p_steps) <> 'array' or jsonb_array_length(p_steps) > 3 then
    raise exception 'Use between none and three steps' using errcode = '22023';
  end if;
  if jsonb_array_length(p_steps) > 0 and not private.maker_checker_on(p_org) then
    raise exception 'Your plan does not include approval steps' using errcode = '42501';
  end if;

  delete from public.approval_steps where org_id = p_org;
  for v_step in select value from jsonb_array_elements(p_steps) loop
    v_position := v_position + 1;
    v_name := btrim(coalesce(v_step ->> 'name', ''));
    v_kind := v_step ->> 'kind';
    v_value := v_step ->> 'value';
    if char_length(v_name) not between 1 and 40 then
      raise exception 'Give each step a name of 1 to 40 characters' using errcode = '22023';
    end if;
    if v_kind is null or v_kind not in ('anyone', 'role', 'custom_role', 'team', 'user') or (v_kind <> 'anyone' and v_value is null) then
      raise exception 'Choose who approves each step' using errcode = '22023';
    end if;
    if (v_kind = 'role' and v_value not in ('owner', 'admin', 'editor', 'reviewer'))
       or (v_kind = 'custom_role' and not exists (select 1 from public.custom_roles x where x.org_id = p_org and x.id::text = v_value))
       or (v_kind = 'team' and not exists (select 1 from public.teams x where x.org_id = p_org and x.id::text = v_value))
       or (v_kind = 'user' and not exists (select 1 from public.memberships x where x.org_id = p_org and x.user_id::text = v_value and x.status = 'active')) then
      raise exception 'Someone or something chosen for a step is not in this workspace' using errcode = '22023';
    end if;
    insert into public.approval_steps (org_id, position, name, user_id, team_id, custom_role_id, role)
    values (p_org, v_position, v_name,
      case when v_kind = 'user' then v_value::uuid end,
      case when v_kind = 'team' then v_value::uuid end,
      case when v_kind = 'custom_role' then v_value::uuid end,
      case when v_kind = 'role' then v_value::public.org_role end);
    if not exists (
      select 1 from public.memberships m where m.org_id = p_org and m.status = 'active'
        and private.review_level(p_org, m.user_id) >= 3 and private.step_names(p_org, v_position, m.user_id)
    ) then
      raise exception 'Nobody chosen for step "%" can approve. Give them Full access to Creative Review first.', v_name using errcode = '22023';
    end if;
  end loop;

  insert into public.audit_log (org_id, org_slug, actor_id, action, target_type, target_id, metadata)
  select p_org, o.slug, (select auth.uid()), 'approval.steps_saved', 'organization', p_org::text, jsonb_build_object('steps', p_steps)
  from public.organizations o where o.id = p_org;
end;
$$;

-- 4. Row-level security and privileges ----------------------------------------------------
alter table public.approval_steps enable row level security;
create policy approval_steps_select on public.approval_steps for select to authenticated using (private.is_member(org_id));
create policy approval_steps_insert on public.approval_steps for insert to authenticated with check (false);
create policy approval_steps_update on public.approval_steps for update to authenticated using (false) with check (false);
create policy approval_steps_delete on public.approval_steps for delete to authenticated using (false);
revoke all on public.approval_steps from public, anon, authenticated;
grant select on public.approval_steps to authenticated;
grant all on public.approval_steps to service_role;

do $$
declare f text;
begin
  foreach f in array array[
    'private.approval_step_count(uuid)', 'private.step_names(uuid,integer,uuid)', 'private.step_named_or_manager(uuid,integer,uuid)',
    'private.step_member(uuid,uuid,integer,uuid,uuid)', 'private.approved_in_round(uuid,uuid,uuid)',
    'private.can_approve_step(uuid,uuid,integer,uuid,uuid,uuid)', 'private.notify_step(uuid)', 'private.decide_one(uuid,text,text,uuid)'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
  foreach f in array array['public.review_steps(uuid,uuid[])', 'public.save_approval_steps(uuid,jsonb)'] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated, service_role', f);
  end loop;
end;
$$;
