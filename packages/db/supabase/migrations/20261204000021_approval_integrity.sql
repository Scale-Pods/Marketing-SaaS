-- ==============================================================================
-- Migration: 20261204000021_approval_integrity.sql
-- Phase:     P08 (acceptance fixes)
-- Purpose:   Close two ways around approval, and let the bell update live.
--   1. Maker-checker covered only the person who SUBMITTED. Whoever wrote or last
--      changed a post could still approve it.
--   2. Saving from a studio over an approved post changed it and kept it approved.
-- Changes:   content_items.edited_by; a content change sends an approved, waiting or
--            scheduled post back to Ready; published posts are frozen; writers cannot
--            approve (decide_one, guard_review_request, submit_for_review);
--            apply_content_revision records who asked; activity kind 'reopened';
--            notifications joins the realtime publication.
-- ==============================================================================

-- the last person to change the post (created_by stays the first writer)
alter table public.content_items
  add column edited_by uuid references auth.users(id) on delete set null;

alter table public.content_activity drop constraint content_activity_kind_check;
alter table public.content_activity add constraint content_activity_kind_check
  check (kind in ('submitted', 'approved', 'sent_back', 'cancelled', 'comment', 'revised', 'attached', 'reopened'));

-- ------------------------------------------------------------------------------
-- A changed post needs a new review. Enforced here, so it holds for every writer
-- (studio saves, AI revision, server code), not only the ones we remembered.
-- ------------------------------------------------------------------------------
-- Named to run before trg_content_items_status_guard, which then withdraws the
-- open request of a post that left review.
create or replace function private.guard_content_item_content()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := (select auth.uid());
begin
  if new.type is not distinct from old.type and new.platform is not distinct from old.platform
     and new.title is not distinct from old.title and new.body is not distinct from old.body
     and new.hashtags is not distinct from old.hashtags and new.cta is not distinct from old.cta
     and new.metadata is not distinct from old.metadata then
    return new;
  end if;
  if old.status = 'published' then
    raise exception 'This post is already published, so it cannot be changed. Make a new post instead.' using errcode = 'P0001';
  end if;
  new.edited_by := coalesce(v_actor, new.edited_by);
  if old.status in ('approved', 'in_review', 'scheduled') then
    new.status := 'ready';
    insert into public.content_activity (org_id, content_item_id, actor_id, kind, note)
    values (old.org_id, old.id, v_actor, 'reopened', 'It needs a new review.');
  end if;
  return new;
end;
$$;
create trigger trg_content_items_content_guard before update on public.content_items
  for each row execute function private.guard_content_item_content();

-- The same rule for pictures and video, which live in their own table.
create or replace function private.guard_content_item_media()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := (select auth.uid());
  v_org uuid;
  v_ids uuid[];
  v_id uuid;
  v_status text;
begin
  if tg_op = 'INSERT' then
    v_org := new.org_id; v_ids := array[new.content_item_id];
  elsif tg_op = 'DELETE' then
    v_org := old.org_id; v_ids := array[old.content_item_id];
  else
    v_org := new.org_id; v_ids := array[old.content_item_id, new.content_item_id];
  end if;
  -- closing an account removes everything; there is nothing left to protect
  if not exists (select 1 from public.organizations o where o.id = v_org) then
    return null;
  end if;

  for v_id in select distinct x from unnest(v_ids) x loop
    select ci.status into v_status from public.content_items ci where ci.id = v_id for update;
    -- not found: the post itself is being deleted and its media goes with it
    continue when not found;
    if v_status = 'published' then
      raise exception 'This post is already published, so it cannot be changed. Make a new post instead.' using errcode = 'P0001';
    end if;
    if v_status in ('approved', 'in_review', 'scheduled') then
      update public.content_items set status = 'ready', edited_by = coalesce(v_actor, edited_by) where id = v_id;
      insert into public.content_activity (org_id, content_item_id, actor_id, kind, note)
      values (v_org, v_id, v_actor, 'reopened', 'It needs a new review.');
    elsif v_actor is not null then
      update public.content_items set edited_by = v_actor where id = v_id and edited_by is distinct from v_actor;
    end if;
  end loop;
  return null;
end;
$$;
create trigger trg_content_item_media_guard after insert or update or delete on public.content_item_media
  for each row execute function private.guard_content_item_media();

-- The AI revision has no signed-in user, so it records who asked.
create or replace function public.apply_content_revision(
  p_item uuid, p_actor uuid, p_title text, p_body text, p_hashtags text[], p_cta text, p_note text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_item record;
begin
  select ci.id, ci.org_id, ci.status into v_item from public.content_items ci where ci.id = p_item for update;
  if not found then
    raise exception 'Item not found' using errcode = 'P0002';
  end if;
  if v_item.status not in ('draft', 'ready', 'rejected') then
    raise exception 'Only drafts, ready items and sent-back items can be revised' using errcode = '22023';
  end if;

  update public.content_items
  set title = coalesce(p_title, title), body = coalesce(p_body, body),
      hashtags = coalesce(p_hashtags, hashtags), cta = coalesce(p_cta, cta),
      revision_count = revision_count + 1, status = 'ready', edited_by = coalesce(p_actor, edited_by)
  where id = p_item;

  insert into public.content_activity (org_id, content_item_id, actor_id, kind, note)
  values (v_item.org_id, p_item, p_actor, 'revised', left(p_note, 1000));
end;
$$;

-- ------------------------------------------------------------------------------
-- Maker-checker: the writer is a maker too
-- ------------------------------------------------------------------------------
create or replace function private.wrote_item(p_item uuid, p_user uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.content_items ci
    where ci.id = p_item and (ci.created_by = p_user or ci.edited_by = p_user)
  );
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
  if p_decision = 'approve' and private.maker_checker_on(v_item.org_id) then
    if v_req.submitted_by = p_actor then
      raise exception 'You submitted this item, so someone else has to approve it (maker-checker)' using errcode = '42501';
    end if;
    if private.wrote_item(p_item, p_actor) then
      raise exception 'You wrote or last changed this post, so someone else has to approve it (maker-checker)' using errcode = '42501';
    end if;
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
  values (v_item.org_id, p_item, p_actor, case when p_decision = 'approve' then 'approved' else 'sent_back' end, v_note);

  select o.slug into v_slug from public.organizations o where o.id = v_item.org_id;
  insert into public.audit_log (org_id, org_slug, actor_id, action, target_type, target_id, metadata)
  values (v_item.org_id, coalesce(v_slug, 'unknown'), p_actor,
          case when p_decision = 'approve' then 'review.approved' else 'review.sent_back' end,
          'content_item', p_item::text,
          jsonb_build_object('request_id', v_req.id, 'note', v_note));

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
    if new.status = 'approved' and private.maker_checker_on(new.org_id) then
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
    if private.maker_checker_on(v_item.org_id) then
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

revoke all on function private.guard_content_item_content() from public, anon, authenticated;
revoke all on function private.guard_content_item_media() from public, anon, authenticated;
revoke all on function private.wrote_item(uuid, uuid) from public, anon, authenticated;

-- ------------------------------------------------------------------------------
-- The bell updates live. Realtime only sends rows the subscriber may read under RLS
-- (notifications_select = their own, in-app, still a member).
-- ------------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1 from pg_publication_tables
       where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'notifications'
     ) then
    alter publication supabase_realtime add table public.notifications;
  end if;
end;
$$;
