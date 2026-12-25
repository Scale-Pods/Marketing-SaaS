-- ==============================================================================
-- Migration: 20261225000041_review_queue.sql
-- Purpose:   Two things the review queue needs.
--   1. An approver may decide a post that is Ready, without the writer having to
--      "send" it first. Who may approve does not change: the same level, and the
--      writer still cannot approve their own post on a two-person plan. A review
--      record is written for it, so the history and approval rules stay the same.
--      Drafts and sent-back posts still have to be sent for review.
--   2. replace_content_media: swap the picture or video of a post for another
--      confirmed upload of the same workspace.
-- ==============================================================================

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

  select ci.id, ci.org_id, ci.title, ci.type, ci.status, ci.created_by into v_item from public.content_items ci where ci.id = p_item for update;
  if not found or private.review_level(v_item.org_id, p_actor) < 3 then
    raise exception 'You are not allowed to review this item' using errcode = '42501';
  end if;

  select * into v_req from public.review_requests r where r.content_item_id = p_item and r.status = 'pending' for update;
  if not found then
    if v_item.status <> 'ready' then
      raise exception 'This item is not waiting for review';
    end if;
    -- decided straight from the queue: record it as the writer's request, so they hear the outcome
    insert into public.review_requests (org_id, content_item_id, submitted_by)
    values (v_item.org_id, p_item, v_item.created_by)
    returning * into v_req;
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
revoke all on function private.decide_one(uuid, text, text, uuid) from public, anon, authenticated;

create or replace function public.replace_content_media(p_item uuid, p_assets uuid[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := (select auth.uid());
  v_item record;
  v_assets uuid[] := coalesce(p_assets, '{}');
  v_files int;
  v_found int;
  v_type text;
begin
  if v_actor is null then
    raise exception 'Sign in to change a post' using errcode = '42501';
  end if;
  select ci.id, ci.org_id, ci.brand_id, ci.status into v_item from public.content_items ci where ci.id = p_item for update;
  if not found or private.review_level(v_item.org_id, v_actor) < 2 then
    raise exception 'You are not allowed to change this post' using errcode = '42501';
  end if;
  if v_item.status in ('published', 'archived') then
    raise exception 'This post is already published or archived, so it cannot be changed. Make a new post instead.' using errcode = 'P0001';
  end if;
  v_files := cardinality(v_assets);
  if v_files < 1 or v_files > 10 then
    raise exception 'Attach between 1 and 10 files' using errcode = '22023';
  end if;

  -- every file must be a confirmed upload of this workspace (and of this brand, if it has one)
  select count(*),
         case when bool_or(m.kind = 'post-video') then 'video'
              when v_files > 1 or bool_or(m.kind = 'pdf') then 'carousel'
              else 'image' end
    into v_found, v_type
  from public.media_assets m
  where m.id = any (v_assets) and m.org_id = v_item.org_id and (m.brand_id is null or m.brand_id = v_item.brand_id)
    and m.kind in ('post-image', 'post-video', 'pdf');
  if v_found <> v_files then
    raise exception 'One of the files was not found. Attach it again.' using errcode = '22023';
  end if;

  delete from public.content_item_media where content_item_id = p_item;
  insert into public.content_item_media (org_id, content_item_id, position, kind, path, width, height)
  select v_item.org_id, p_item, (a.ord - 1)::int,
         case m.kind when 'post-video' then 'video' when 'pdf' then 'pdf' else 'image' end,
         m.path, m.width, m.height
  from unnest(v_assets) with ordinality a(id, ord)
  join public.media_assets m on m.id = a.id;

  -- a sent-back post with a new creative is ready to be looked at again
  update public.content_items
  set type = v_type, edited_by = v_actor, status = case when status = 'rejected' then 'ready' else status end
  where id = p_item;

  -- for an approved, waiting or scheduled post the media guard has already written this
  if v_item.status in ('draft', 'ready', 'rejected') then
    insert into public.content_activity (org_id, content_item_id, actor_id, kind, note)
    values (v_item.org_id, p_item, v_actor, 'reopened', 'The creative was replaced.');
  end if;
end;
$$;
revoke all on function public.replace_content_media(uuid, uuid[]) from public, anon;
grant execute on function public.replace_content_media(uuid, uuid[]) to authenticated;
