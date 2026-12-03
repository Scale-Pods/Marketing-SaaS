-- ==============================================================================
-- Migration: 20261205000022_publish_approval.sql
-- Phase:     P05 + P08 (approved posts reach Publishing; publishing needs approval)
-- Purpose:
--   1. On plans with maker-checker, a post can be scheduled or sent only if it is
--      made from content that someone approved. Enforced here for every writer,
--      including "post now" by server code, and re-checked when the engine claims.
--   2. A post made from content carries exactly the approved text and files; a
--      change to the content takes it off the schedule.
--   3. A one-person workspace (nobody else can approve) may approve its own post;
--      the history says so. It ends when a second approver joins.
--   4. create_manual_content: a post typed into the composer becomes content, so
--      it can be reviewed like any other.
-- Changes:   content_items.approved_at, title_in_caption; scheduled_posts.content_item_id;
--            post_caption, can_self_approve, create_manual_content; new triggers;
--            claim_due_posts, guard_post_changes, guard_content_item_status,
--            guard_review_request, decide_one, submit_for_review replaced.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- Columns
-- ------------------------------------------------------------------------------
alter table public.content_items
  -- set when approved, cleared by any change or by going back into drafting or review
  add column approved_at timestamptz,
  -- Studio posts keep the opening line in `title`; elsewhere the title is only a label
  add column title_in_caption boolean not null default false;

update public.content_items c
set approved_at = coalesce(
  (select max(r.decided_at) from public.review_requests r where r.content_item_id = c.id and r.status = 'approved'),
  case when c.status = 'approved' then c.updated_at end)
where c.status in ('approved', 'scheduled', 'published');

update public.content_items set title_in_caption = true where studio_job_id is not null;

alter table public.scheduled_posts
  add column content_item_id uuid references public.content_items(id) on delete set null;
create index idx_scheduled_posts_content_item on public.scheduled_posts (content_item_id, status) where content_item_id is not null;

-- ------------------------------------------------------------------------------
-- The one definition of "the text that gets posted". Selectable as a column
-- (`select *, post_caption`), so the reviewer sees what Publishing will send.
-- ------------------------------------------------------------------------------
create or replace function public.post_caption(i public.content_items)
returns text
language sql
stable
set search_path = ''
as $$
  select concat_ws(E'\n\n',
    case when i.title_in_caption and nullif(btrim(i.title), '') is not null
              and strpos(coalesce(i.body, ''), btrim(i.title)) <> 1 then btrim(i.title) end,
    nullif(btrim(coalesce(i.body, '')), ''),
    case when nullif(btrim(i.cta), '') is not null and strpos(coalesce(i.body, ''), btrim(i.cta)) = 0 then btrim(i.cta) end,
    nullif(array_to_string(i.hashtags, ' '), ''));
$$;

create or replace function private.mark_studio_title()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.studio_job_id is not null then
    new.title_in_caption := true;
  end if;
  return new;
end;
$$;
create trigger trg_content_items_studio_title before insert on public.content_items
  for each row execute function private.mark_studio_title();

-- ------------------------------------------------------------------------------
-- Approval stamp
-- ------------------------------------------------------------------------------
-- Named to run after the content and status guards have settled the new status.
create or replace function private.stamp_approval()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.status in ('draft', 'ready', 'in_review', 'rejected', 'archived') then
    new.approved_at := null;
  elsif new.status = 'approved' and new.approved_at is null then
    new.approved_at := now();
  end if;
  return new;
end;
$$;
create trigger trg_content_items_zz_approval_stamp before update on public.content_items
  for each row execute function private.stamp_approval();

-- An item may also return to "approved" from the schedule, if nothing about it changed.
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
      where r.content_item_id = new.id and r.status = 'approved'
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

-- ------------------------------------------------------------------------------
-- When may a post go out?
-- ------------------------------------------------------------------------------
-- Null = yes. Otherwise the reason, in words a customer can act on.
create or replace function private.publish_block_reason(p_org uuid, p_item uuid, p_brand uuid)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_status text;
  v_approved timestamptz;
begin
  if p_item is null then
    if private.maker_checker_on(p_org) then
      return 'On this plan a post must be approved before it can be published. Send it to Creative Review first.';
    end if;
    return null;
  end if;

  select c.status, c.approved_at into v_status, v_approved
  from public.content_items c where c.id = p_item and c.org_id = p_org and c.brand_id = p_brand;
  if not found then
    return 'The content this post came from was not found.';
  end if;
  if v_status = 'in_review' then
    return 'This post is waiting for review.';
  elsif v_status = 'rejected' then
    return 'This post was sent back. Change it and send it for review again.';
  elsif v_status = 'archived' then
    return 'This post is archived.';
  end if;
  if private.maker_checker_on(p_org) and v_approved is null then
    return 'This post has not been approved yet.';
  end if;
  return null;
end;
$$;

-- Updates made by our own triggers (depth > 1) are not a browser acting on the row.
create or replace function private.guard_post_changes()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role text := (select auth.role());
begin
  if v_role is distinct from 'authenticated' or pg_trigger_depth() > 1 then
    return new;
  end if;

  if tg_op = 'INSERT' then
    if new.status not in ('draft', 'scheduled') then
      raise exception 'New posts can only be drafts or scheduled.' using errcode = 'P0001';
    end if;
    if new.provider_post_id is not null or new.post_url is not null or new.locked_at is not null
       or new.published_at is not null or new.last_error_code is not null or new.last_error_message is not null or new.attempts <> 0 then
      raise exception 'Publishing fields are set by the server only.' using errcode = 'P0001';
    end if;
  else
    if new.provider_post_id is distinct from old.provider_post_id or new.post_url is distinct from old.post_url
       or new.locked_at is distinct from old.locked_at or new.published_at is distinct from old.published_at
       or new.attempts is distinct from old.attempts or new.last_error_code is distinct from old.last_error_code
       or new.last_error_message is distinct from old.last_error_message then
      raise exception 'Publishing fields are set by the server only.' using errcode = 'P0001';
    end if;
    if new.status is distinct from old.status then
      if not (
        (old.status in ('draft', 'scheduled', 'failed', 'canceled') and new.status in ('draft', 'scheduled', 'canceled'))
      ) then
        raise exception 'You cannot change a post from % to %.', old.status, new.status using errcode = 'P0001';
      end if;
    elsif old.status in ('publishing', 'published') then
      raise exception 'A post that is publishing or published cannot be edited here.' using errcode = 'P0001';
    end if;
  end if;

  -- Scheduling rule: at least ~5 minutes ahead (30 s of clock slack).
  if new.status = 'scheduled' and (tg_op = 'INSERT' or old.status is distinct from 'scheduled' or new.scheduled_for is distinct from old.scheduled_for) then
    if new.scheduled_for is null or new.scheduled_for < now() + interval '4 minutes 30 seconds' then
      raise exception 'Choose a time at least 5 minutes from now.' using errcode = 'P0001';
    end if;
  end if;

  -- Retrying a failed post starts it fresh.
  if tg_op = 'UPDATE' and old.status = 'failed' and new.status in ('scheduled', 'draft') then
    new.last_error_code := null;
    new.last_error_message := null;
    new.attempts := 0;
  end if;
  return new;
end;
$$;

-- Holds for server code too. Named to run after the other post triggers.
create or replace function private.guard_post_approval()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_item public.content_items%rowtype;
  v_caption text;
  v_reason text;
begin
  if tg_op = 'UPDATE' then
    if new.content_item_id is distinct from old.content_item_id then
      -- the one legitimate change: the content was deleted and the foreign key cleared the link
      if new.content_item_id is null and pg_trigger_depth() > 1
         and not exists (select 1 from public.content_items c where c.id = old.content_item_id) then
        if new.status = 'scheduled' then
          new.status := 'canceled';
          new.scheduled_for := null;
          new.last_error_code := 'CONTENT_DELETED';
          new.last_error_message := 'The content this post was made from was deleted, so it will not be sent.';
        end if;
        return new;
      end if;
      raise exception 'A post stays linked to the content it was made from.' using errcode = 'P0001';
    end if;
    -- already on its way, or finished: leave it exactly as the engine has it
    if new.status in ('publishing', 'published') or old.status = 'publishing' then
      return new;
    end if;
  elsif new.status in ('publishing', 'published') then
    return new;
  end if;

  if new.content_item_id is null then
    -- file paths are only ever copied from approved content, never written by hand
    if exists (select 1 from jsonb_array_elements(new.media) m where jsonb_typeof(m) = 'object' and m ? 'path') then
      raise exception 'Attach files with the upload button.' using errcode = 'P0001';
    end if;
  else
    select * into v_item from public.content_items c where c.id = new.content_item_id;
    if not found or v_item.org_id <> new.org_id or v_item.brand_id <> new.brand_id then
      raise exception 'That content was not found for this brand.' using errcode = 'P0001';
    end if;
    -- the content decides what is posted, whatever the request said
    if new.status in ('draft', 'scheduled') then
      v_caption := public.post_caption(v_item);
      if new.status = 'scheduled' and length(v_caption) > 5000 then
        raise exception 'The text is longer than 5,000 characters. Shorten it before publishing.' using errcode = 'P0001';
      end if;
      new.caption := left(v_caption, 5000);
      new.media := coalesce((
        select jsonb_agg(jsonb_build_object('path', m.path, 'kind', m.kind) order by m.position)
        from public.content_item_media m where m.content_item_id = v_item.id), '[]'::jsonb);
      new.platform_options := '{}'::jsonb;
    end if;
  end if;

  if new.status = 'scheduled' and (
       tg_op = 'INSERT' or old.status is distinct from 'scheduled' or new.scheduled_for is distinct from old.scheduled_for
       or new.caption is distinct from old.caption or new.media is distinct from old.media) then
    v_reason := private.publish_block_reason(new.org_id, new.content_item_id, new.brand_id);
    if v_reason is not null then
      raise exception '%', v_reason using errcode = 'P0001';
    end if;
    if tg_op = 'INSERT' or old.status is distinct from 'scheduled' then
      new.last_error_code := null;
      new.last_error_message := null;
    end if;
  end if;
  return new;
end;
$$;
create trigger trg_scheduled_posts_y_approval before insert or update on public.scheduled_posts
  for each row execute function private.guard_post_approval();

-- The content item shows where its posts are.
create or replace function private.sync_item_from_posts()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_item record;
  v_next text;
begin
  if tg_op = 'DELETE' then
    v_id := old.content_item_id;
  else
    if tg_op = 'UPDATE' and new.status is not distinct from old.status then
      return null;
    end if;
    v_id := new.content_item_id;
  end if;
  if v_id is null then
    return null;
  end if;

  select c.org_id, c.brand_id, c.status, c.approved_at into v_item from public.content_items c where c.id = v_id for update;
  -- closing an account or deleting a brand removes both; there is nothing to keep in step
  if not found or not exists (select 1 from public.brands b where b.id = v_item.brand_id)
     or not exists (select 1 from public.organizations o where o.id = v_item.org_id) then
    return null;
  end if;

  if exists (select 1 from public.scheduled_posts p where p.content_item_id = v_id and p.status in ('scheduled', 'publishing')) then
    if v_item.status in ('draft', 'ready', 'approved') then
      v_next := 'scheduled';
    end if;
  elsif v_item.status = 'scheduled' then
    if exists (select 1 from public.scheduled_posts p where p.content_item_id = v_id and p.status = 'published') then
      v_next := 'published';
    elsif v_item.approved_at is not null then
      v_next := 'approved';
    else
      v_next := 'ready';
    end if;
  end if;

  if v_next is not null then
    update public.content_items set status = v_next where id = v_id;
  end if;
  return null;
end;
$$;
create trigger trg_scheduled_posts_sync_item after insert or update or delete on public.scheduled_posts
  for each row execute function private.sync_item_from_posts();

-- A changed (or re-opened) item takes its waiting posts off the schedule, with the reason.
create or replace function private.unschedule_changed_item()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.scheduled_posts
  set status = 'draft', scheduled_for = null, last_error_code = 'CONTENT_CHANGED',
      last_error_message = 'The post was changed after it was scheduled, so it was taken off the schedule. Approve it again if needed, then schedule it.'
  where content_item_id = new.id and status = 'scheduled';
  return null;
end;
$$;
create trigger trg_content_items_unschedule after update on public.content_items
  for each row
  when (new.status is distinct from old.status and new.status in ('draft', 'ready', 'in_review', 'rejected', 'archived'))
  execute function private.unschedule_changed_item();

-- The engine re-checks at the moment of sending (a plan may have changed since scheduling).
create or replace function public.claim_due_posts(p_limit int default 10)
returns table (id uuid, org_id uuid, brand_id uuid)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  -- say why, instead of leaving a post that may not go out sitting on the schedule
  update public.scheduled_posts p
     set status = 'failed', locked_at = null, last_error_code = 'NOT_APPROVED',
         last_error_message = left(private.publish_block_reason(p.org_id, p.content_item_id, p.brand_id), 1000)
   where p.id in (
     select sp.id from public.scheduled_posts sp
      where sp.status = 'scheduled' and sp.scheduled_for <= now()
        and private.publish_block_reason(sp.org_id, sp.content_item_id, sp.brand_id) is not null
      for update skip locked
   );

  return query
  update public.scheduled_posts p
     set status = 'publishing', locked_at = now(), attempts = p.attempts + 1
   where p.id in (
     select sp.id from public.scheduled_posts sp
      where sp.status = 'scheduled'
        and sp.scheduled_for <= now()
        and exists (select 1 from public.organizations o where o.id = sp.org_id and o.status = 'active')
        and private.publish_block_reason(sp.org_id, sp.content_item_id, sp.brand_id) is null
      order by sp.scheduled_for
      for update skip locked
      limit least(greatest(coalesce(p_limit, 10), 1), 100)
   )
  returning p.id, p.org_id, p.brand_id;
end;
$$;

-- ------------------------------------------------------------------------------
-- A one-person workspace may approve its own work
-- ------------------------------------------------------------------------------
create or replace function private.solo_approver(p_org uuid, p_user uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.maker_checker_on(p_org)
     and private.review_level(p_org, p_user) >= 3
     and not exists (
       select 1 from public.memberships m
       where m.org_id = p_org and m.status = 'active' and m.user_id <> p_user
         and private.review_level(p_org, m.user_id) >= 3);
$$;

-- Does the "someone else must approve" rule apply to this person here?
create or replace function private.two_person_rule(p_org uuid, p_user uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.maker_checker_on(p_org) and not private.solo_approver(p_org, p_user);
$$;

create or replace function public.can_self_approve(p_org uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.solo_approver(p_org, (select auth.uid()));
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

  select ci.id, ci.org_id, ci.title, ci.type into v_item from public.content_items ci where ci.id = p_item for update;
  if not found or private.review_level(v_item.org_id, p_actor) < 3 then
    raise exception 'You are not allowed to review this item' using errcode = '42501';
  end if;

  select * into v_req from public.review_requests r where r.content_item_id = p_item and r.status = 'pending' for update;
  if not found then
    raise exception 'This item is not waiting for review';
  end if;

  select m.role into v_role from public.memberships m where m.org_id = v_item.org_id and m.user_id = p_actor;
  if v_req.reviewer_id is not null and v_req.reviewer_id <> p_actor and v_role not in ('owner', 'admin') then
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
  if p_decision = 'approve' and private.solo_approver(v_item.org_id, p_actor) then
    v_self := coalesce(v_req.submitted_by = p_actor, false) or private.wrote_item(p_item, p_actor);
  end if;

  update public.review_requests
  set status = case when p_decision = 'approve' then 'approved' else 'sent_back' end,
      decided_by = p_actor, decided_at = now(), decision_note = v_note
  where id = v_req.id;

  update public.content_items
  set status = case when p_decision = 'approve' then 'approved' else 'rejected' end,
      reviewer_id = p_actor
  where id = p_item;

  insert into public.content_activity (org_id, content_item_id, actor_id, kind, note)
  values (v_item.org_id, p_item, p_actor, case when p_decision = 'approve' then 'approved' else 'sent_back' end,
          case when v_self then left(concat_ws(' ', 'Approved their own post: nobody else in the workspace can approve.', v_note), 1000) else v_note end);

  select o.slug into v_slug from public.organizations o where o.id = v_item.org_id;
  insert into public.audit_log (org_id, org_slug, actor_id, action, target_type, target_id, metadata)
  values (v_item.org_id, coalesce(v_slug, 'unknown'), p_actor,
          case when p_decision = 'approve' then 'review.approved' else 'review.sent_back' end,
          'content_item', p_item::text,
          jsonb_build_object('request_id', v_req.id, 'note', v_note, 'self_approved', v_self));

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
       or new.created_at <> old.created_at then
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
  end if;
  return new;
end;
$$;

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
  if p_reviewer is not null then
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

  insert into public.review_requests (org_id, content_item_id, submitted_by, reviewer_id, note)
  values (v_item.org_id, p_item, v_actor, p_reviewer, v_note)
  returning id into v_id;

  update public.content_items set status = 'in_review', submitted_by = v_actor, reviewer_id = p_reviewer where id = p_item;

  insert into public.content_activity (org_id, content_item_id, actor_id, kind, note)
  values (v_item.org_id, p_item, v_actor, 'submitted', v_note);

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

-- ------------------------------------------------------------------------------
-- A post typed into the composer becomes content, so it can be reviewed.
-- ------------------------------------------------------------------------------
create or replace function public.create_manual_content(
  p_brand uuid, p_body text, p_hashtags text[] default '{}', p_platform text default null, p_assets uuid[] default '{}')
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := (select auth.uid());
  v_org uuid;
  v_body text := btrim(coalesce(p_body, ''));
  v_assets uuid[] := coalesce(p_assets, '{}');
  v_tags text[];
  v_files int;
  v_found int;
  v_type text;
  v_item uuid;
begin
  if v_actor is null then
    raise exception 'Sign in to create a post' using errcode = '42501';
  end if;
  select b.org_id into v_org from public.brands b where b.id = p_brand;
  if v_org is null or not private.is_member(v_org) or private.feature_level(v_org, 'publishing') < 2 then
    raise exception 'You are not allowed to create posts for this brand' using errcode = '42501';
  end if;
  if length(v_body) > 5000 then
    raise exception 'The text is too long (5,000 characters at most)' using errcode = '22023';
  end if;
  v_files := cardinality(v_assets);
  if v_files > 10 then
    raise exception 'Attach at most 10 files' using errcode = '22023';
  end if;
  if v_body = '' and v_files = 0 then
    raise exception 'Write some text or attach a file' using errcode = '22023';
  end if;

  select coalesce(array_agg(left(btrim(h), 100)), '{}') into v_tags
  from unnest(coalesce(p_hashtags, '{}')) h where btrim(h) <> '';
  if cardinality(v_tags) > 30 then
    raise exception 'Use at most 30 hashtags' using errcode = '22023';
  end if;

  -- every file must be a confirmed upload of this workspace (and of this brand, if it has one)
  select count(*),
         case when v_files = 0 then 'caption'
              when bool_or(m.kind = 'post-video') then 'video'
              when v_files > 1 or bool_or(m.kind = 'pdf') then 'carousel'
              else 'image' end
    into v_found, v_type
  from public.media_assets m
  where m.id = any (v_assets) and m.org_id = v_org and (m.brand_id is null or m.brand_id = p_brand)
    and m.kind in ('post-image', 'post-video', 'pdf');
  if v_found <> v_files then
    raise exception 'One of the files was not found. Attach it again.' using errcode = '22023';
  end if;

  insert into public.content_items (org_id, brand_id, type, status, platform, title, body, hashtags, created_by)
  values (v_org, p_brand, v_type, 'ready',
          case when p_platform in ('instagram', 'linkedin', 'facebook', 'x', 'youtube') then p_platform end,
          nullif(left(split_part(v_body, E'\n', 1), 120), ''), v_body, v_tags, v_actor)
  returning id into v_item;

  insert into public.content_item_media (org_id, content_item_id, position, kind, path, width, height)
  select v_org, v_item, (a.ord - 1)::int,
         case m.kind when 'post-video' then 'video' when 'pdf' then 'pdf' else 'image' end,
         m.path, m.width, m.height
  from unnest(v_assets) with ordinality a(id, ord)
  join public.media_assets m on m.id = a.id;

  return v_item;
end;
$$;

-- ------------------------------------------------------------------------------
-- Privileges
-- ------------------------------------------------------------------------------
revoke all on function private.mark_studio_title() from public, anon, authenticated;
revoke all on function private.stamp_approval() from public, anon, authenticated;
revoke all on function private.publish_block_reason(uuid, uuid, uuid) from public, anon, authenticated;
revoke all on function private.guard_post_approval() from public, anon, authenticated;
revoke all on function private.sync_item_from_posts() from public, anon, authenticated;
revoke all on function private.unschedule_changed_item() from public, anon, authenticated;
revoke all on function private.solo_approver(uuid, uuid) from public, anon, authenticated;
revoke all on function private.two_person_rule(uuid, uuid) from public, anon, authenticated;

revoke all on function public.post_caption(public.content_items) from public, anon;
grant execute on function public.post_caption(public.content_items) to authenticated, service_role;
revoke all on function public.can_self_approve(uuid) from public, anon;
grant execute on function public.can_self_approve(uuid) to authenticated;
revoke all on function public.create_manual_content(uuid, text, text[], text, uuid[]) from public, anon;
grant execute on function public.create_manual_content(uuid, text, text[], text, uuid[]) to authenticated;

alter function public.claim_due_posts(int) owner to postgres;
revoke all on function public.claim_due_posts(int) from public, anon, authenticated;
grant execute on function public.claim_due_posts(int) to service_role;
