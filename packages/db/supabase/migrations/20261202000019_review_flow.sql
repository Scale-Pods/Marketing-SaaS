-- ==============================================================================
-- Migration: 20261202000019_review_flow.sql
-- Phase:     P08 (Review and team), database part
-- Adds:      review_requests, content_comments, content_activity, content_attachments,
--            notification_prefs; email progress on notifications; plan flag maker_checker;
--            submit_for_review, decide_review, decide_reviews, cancel_review, add_comment,
--            reviewer_options (browser-callable); notify helper; apply_content_revision (server only).
--
-- Rules
--  * Who may approve is decided HERE, from the review feature level (owner, admin and reviewer
--    by default; a member's explicit level always wins). Submitting needs Edit.
--  * Maker-checker: when the plan has the flag on, the person who submitted an item can never
--    approve it. Enforced by triggers on review_requests and content_items, so it holds for
--    server code too, not only for the browser. Starter has the flag off (simple approval).
--  * Items become "approved" only through an approved review request made in the same
--    transaction. Nothing else can set that status.
--  * Browsers read. Every write goes through the functions below (security definer, caller is
--    auth.uid()). Decisions are audited. Bulk decisions report each failure with its reason.
--  * A notification row is created only if the person has not switched that type off; the email
--    is queued (email_state = pending) only if they also want email. A worker sends it.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- Plan flag (data, not code)
-- ------------------------------------------------------------------------------
insert into public.plan_limits (plan_id, key, value) values
  ('trial', 'maker_checker', 1),
  ('starter', 'maker_checker', 0),
  ('pro', 'maker_checker', 1),
  ('agency', 'maker_checker', 1),
  ('enterprise', 'maker_checker', 1);

-- ------------------------------------------------------------------------------
-- Tables
-- ------------------------------------------------------------------------------
create table public.review_requests (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  content_item_id uuid not null references public.content_items(id) on delete cascade,
  submitted_by uuid references auth.users(id) on delete set null,
  reviewer_id uuid references auth.users(id) on delete set null,
  status text not null default 'pending' check (status in ('pending', 'approved', 'sent_back', 'cancelled')),
  note text check (note is null or length(note) <= 1000),
  decision_note text check (decision_note is null or length(decision_note) <= 1000),
  decided_by uuid references auth.users(id) on delete set null,
  decided_at timestamptz,
  created_at timestamptz not null default now()
);
create index idx_review_requests_org_item on public.review_requests (org_id, content_item_id, created_at desc);
create unique index idx_review_requests_one_pending on public.review_requests (content_item_id) where status = 'pending';

create table public.content_comments (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  content_item_id uuid not null references public.content_items(id) on delete cascade,
  parent_id uuid references public.content_comments(id) on delete cascade,
  author_id uuid references auth.users(id) on delete set null,
  body text not null check (length(body) between 1 and 2000),
  mentions uuid[] not null default '{}' check (cardinality(mentions) <= 10),
  created_at timestamptz not null default now()
);
create index idx_content_comments_org_item on public.content_comments (org_id, content_item_id, created_at);

create table public.content_activity (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  content_item_id uuid not null references public.content_items(id) on delete cascade,
  actor_id uuid references auth.users(id) on delete set null,
  kind text not null check (kind in ('submitted', 'approved', 'sent_back', 'cancelled', 'comment', 'revised', 'attached')),
  note text check (note is null or length(note) <= 1000),
  created_at timestamptz not null default now()
);
create index idx_content_activity_org_item on public.content_activity (org_id, content_item_id, created_at desc);

create table public.content_attachments (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  content_item_id uuid not null references public.content_items(id) on delete cascade,
  path text not null check (path like 'org/' || org_id::text || '/%' and length(path) <= 500),
  name text not null check (length(name) between 1 and 200),
  content_type text not null check (length(content_type) between 1 and 100),
  size_bytes bigint not null check (size_bytes between 1 and 26214400),
  uploaded_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index idx_content_attachments_org_item on public.content_attachments (org_id, content_item_id);

create table public.notification_prefs (
  org_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  type text not null check (type ~ '^[a-z][a-z_]{0,59}$'),
  in_app boolean not null default true,
  email boolean not null default true,
  updated_at timestamptz not null default now(),
  primary key (org_id, user_id, type)
);

-- Notifications gain: a switch for "show in the app" and the progress of the email
alter table public.notifications
  add column in_app boolean not null default true,
  add column email_state text not null default 'none' check (email_state in ('none', 'pending', 'sending', 'sent', 'failed', 'skipped')),
  add column email_detail text check (email_detail is null or length(email_detail) <= 500),
  add column emailed_at timestamptz;
create index idx_notifications_email_pending on public.notifications (org_id, created_at) where email_state = 'pending';

-- ------------------------------------------------------------------------------
-- Triggers
-- ------------------------------------------------------------------------------
create trigger trg_review_requests_immutable_org before update on public.review_requests
  for each row execute function private.prevent_org_id_change();
create trigger trg_content_comments_immutable_org before update on public.content_comments
  for each row execute function private.prevent_org_id_change();
create trigger trg_content_activity_immutable_org before update on public.content_activity
  for each row execute function private.prevent_org_id_change();
create trigger trg_content_attachments_immutable_org before update on public.content_attachments
  for each row execute function private.prevent_org_id_change();
create trigger trg_notification_prefs_immutable_org before update on public.notification_prefs
  for each row execute function private.prevent_org_id_change();
create trigger trg_notification_prefs_updated_at before update on public.notification_prefs
  for each row execute function private.set_updated_at();

-- ------------------------------------------------------------------------------
-- Helpers (server side only)
-- ------------------------------------------------------------------------------
-- The user's level (0 none, 1 view, 2 edit, 3 full) for the review feature. Explicit access wins;
-- otherwise owner, admin and reviewer may approve, editors may submit, viewers read.
create or replace function private.review_level(p_org uuid, p_user uuid)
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

  select fa.level into v_level
  from public.feature_access fa
  where fa.org_id = p_org and fa.user_id = p_user and fa.feature = 'review';
  if v_level is not null then
    return case v_level when 'full' then 3 when 'edit' then 2 when 'view' then 1 else 0 end;
  end if;

  return case v_role
    when 'owner' then 3 when 'admin' then 3 when 'reviewer' then 3
    when 'editor' then 2 when 'viewer' then 1 else 0 end;
end;
$$;

create or replace function private.maker_checker_on(p_org uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(private.limit_for(p_org, 'maker_checker'), 0) = 1;
$$;

-- Creates the in-app row and queues the email, honouring the person's choices. Returns null when
-- they switched this type off (or are not an active member).
create or replace function private.notify_user(p_org uuid, p_user uuid, p_type text, p_title text, p_body text, p_link text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_in boolean;
  v_mail boolean;
  v_profile_mail boolean;
  v_id uuid;
begin
  if p_user is null then return null; end if;
  if not exists (select 1 from public.memberships m where m.org_id = p_org and m.user_id = p_user and m.status = 'active') then
    return null;
  end if;

  select np.in_app, np.email into v_in, v_mail
  from public.notification_prefs np
  where np.org_id = p_org and np.user_id = p_user and np.type = p_type;
  if not found then v_in := true; v_mail := true; end if;

  select coalesce(p.email_notifications, true) into v_profile_mail from public.profiles p where p.id = p_user;
  v_mail := v_mail and coalesce(v_profile_mail, false);

  if not v_in and not v_mail then return null; end if;

  insert into public.notifications (org_id, user_id, type, title, body, link, in_app, email_state)
  values (p_org, p_user, p_type, left(p_title, 200), left(p_body, 1000), left(p_link, 500), v_in,
          case when v_mail then 'pending' else 'none' end)
  returning id into v_id;
  return v_id;
end;
$$;

-- One audited decision. Used by decide_review and decide_reviews.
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
  if p_decision = 'approve' and private.maker_checker_on(v_item.org_id) and v_req.submitted_by = p_actor then
    raise exception 'You submitted this item, so someone else has to approve it (maker-checker)' using errcode = '42501';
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

-- ------------------------------------------------------------------------------
-- Guard triggers (hold for server code too)
-- ------------------------------------------------------------------------------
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
    if new.status = 'approved' and private.maker_checker_on(new.org_id)
       and new.submitted_by is not null and new.decided_by = new.submitted_by then
      raise exception 'The person who submitted an item cannot approve it (maker-checker)' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;
create trigger trg_review_requests_guard before insert or update on public.review_requests
  for each row execute function private.guard_review_request();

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
    if not exists (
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
create trigger trg_content_items_status_guard before update on public.content_items
  for each row execute function private.guard_content_item_status();

-- ------------------------------------------------------------------------------
-- Browser-callable functions (caller = auth.uid())
-- ------------------------------------------------------------------------------
create or replace function public.reviewer_options(p_org uuid)
returns table (user_id uuid, full_name text, role text)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if private.review_level(p_org, (select auth.uid())) < 1 then
    return;
  end if;
  return query
    select m.user_id, p.full_name, m.role::text
    from public.memberships m
    join public.profiles p on p.id = m.user_id
    where m.org_id = p_org and m.status = 'active' and private.review_level(p_org, m.user_id) >= 3
    order by p.full_name nulls last, m.user_id;
end;
$$;

create or replace function public.my_review_access(p_org uuid)
returns table (level integer, maker_checker boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select private.review_level(p_org, (select auth.uid())), private.maker_checker_on(p_org);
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
    if p_reviewer = v_actor and private.maker_checker_on(v_item.org_id) then
      raise exception 'You cannot choose yourself as the reviewer (maker-checker)' using errcode = '22023';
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
  loop
    perform private.notify_user(v_item.org_id, v_user, 'assigned_for_review', 'Review requested: ' || v_label, v_note, '/review?item=' || p_item::text);
  end loop;
  return v_id;
end;
$$;

create or replace function public.decide_review(p_item uuid, p_decision text, p_note text default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
begin
  return private.decide_one(p_item, p_decision, p_note, (select auth.uid()));
end;
$$;

create or replace function public.decide_reviews(p_items uuid[], p_decision text, p_note text default null)
returns table (item_id uuid, ok boolean, error text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := (select auth.uid());
  v_id uuid;
begin
  if v_actor is null then
    raise exception 'Sign in to review' using errcode = '42501';
  end if;
  if p_items is null or cardinality(p_items) = 0 then
    raise exception 'Choose at least one item' using errcode = '22023';
  end if;
  if cardinality(p_items) > 50 then
    raise exception 'Choose at most 50 items at a time' using errcode = '22023';
  end if;
  if p_decision not in ('approve', 'send_back') then
    raise exception 'Unknown decision' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.content_items ci where ci.id = any (p_items) and private.review_level(ci.org_id, v_actor) >= 3
  ) then
    raise exception 'You are not allowed to review these items' using errcode = '42501';
  end if;

  for v_id in select distinct x from unnest(p_items) x loop
    begin
      perform private.decide_one(v_id, p_decision, p_note, v_actor);
      item_id := v_id; ok := true; error := null;
      return next;
    exception when others then
      item_id := v_id; ok := false; error := sqlerrm;
      return next;
    end;
  end loop;
end;
$$;

create or replace function public.cancel_review(p_item uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := (select auth.uid());
  v_item record;
  v_req record;
begin
  if v_actor is null then
    raise exception 'Sign in first' using errcode = '42501';
  end if;
  select ci.id, ci.org_id into v_item from public.content_items ci where ci.id = p_item for update;
  if not found or private.review_level(v_item.org_id, v_actor) < 1 then
    raise exception 'You are not allowed to change this item' using errcode = '42501';
  end if;
  select * into v_req from public.review_requests r where r.content_item_id = p_item and r.status = 'pending' for update;
  if not found then
    raise exception 'This item is not waiting for review';
  end if;
  if v_req.submitted_by is distinct from v_actor and private.review_level(v_item.org_id, v_actor) < 3 then
    raise exception 'Only the person who sent it, or a reviewer, can withdraw this request' using errcode = '42501';
  end if;

  update public.review_requests set status = 'cancelled' where id = v_req.id;
  update public.content_items set status = 'ready' where id = p_item;
  insert into public.content_activity (org_id, content_item_id, actor_id, kind)
  values (v_item.org_id, p_item, v_actor, 'cancelled');
end;
$$;

create or replace function public.add_comment(p_item uuid, p_body text, p_parent uuid default null, p_mentions uuid[] default '{}')
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := (select auth.uid());
  v_item record;
  v_body text := btrim(coalesce(p_body, ''));
  v_mentions uuid[];
  v_id uuid;
  v_user uuid;
  v_label text;
  v_notified uuid[] := '{}';
begin
  if v_actor is null then
    raise exception 'Sign in to comment' using errcode = '42501';
  end if;
  select ci.id, ci.org_id, ci.title, ci.type, ci.submitted_by into v_item from public.content_items ci where ci.id = p_item;
  if not found or private.review_level(v_item.org_id, v_actor) < 1 then
    raise exception 'You are not allowed to comment on this item' using errcode = '42501';
  end if;
  if length(v_body) < 1 or length(v_body) > 2000 then
    raise exception 'A comment is 1 to 2000 characters' using errcode = '22023';
  end if;
  if p_parent is not null and not exists (
    select 1 from public.content_comments c where c.id = p_parent and c.content_item_id = p_item
  ) then
    raise exception 'That reply belongs to a different item' using errcode = '22023';
  end if;

  select coalesce(array_agg(distinct x), '{}') into v_mentions from unnest(coalesce(p_mentions, '{}')) x where x <> v_actor;
  if cardinality(v_mentions) > 10 then
    raise exception 'Mention at most 10 people' using errcode = '22023';
  end if;
  foreach v_user in array v_mentions loop
    if private.review_level(v_item.org_id, v_user) < 1 then
      raise exception 'You can only mention people in this workspace' using errcode = '22023';
    end if;
  end loop;

  insert into public.content_comments (org_id, content_item_id, parent_id, author_id, body, mentions)
  values (v_item.org_id, p_item, p_parent, v_actor, v_body, v_mentions)
  returning id into v_id;

  insert into public.content_activity (org_id, content_item_id, actor_id, kind, note)
  values (v_item.org_id, p_item, v_actor, 'comment', left(v_body, 300));

  v_label := coalesce(nullif(v_item.title, ''), v_item.type);
  foreach v_user in array v_mentions loop
    perform private.notify_user(v_item.org_id, v_user, 'mentioned', 'You were mentioned on: ' || v_label, left(v_body, 300), '/review?item=' || p_item::text);
    v_notified := v_notified || v_user;
  end loop;
  if v_item.submitted_by is not null and v_item.submitted_by <> v_actor and not (v_item.submitted_by = any (v_notified)) then
    perform private.notify_user(v_item.org_id, v_item.submitted_by, 'comment', 'New comment on: ' || v_label, left(v_body, 300), '/review?item=' || p_item::text);
  end if;
  return v_id;
end;
$$;

-- Server only: the AI revision writes the new text, counts the revision and puts the item back to Ready.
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
      revision_count = revision_count + 1, status = 'ready'
  where id = p_item;

  insert into public.content_activity (org_id, content_item_id, actor_id, kind, note)
  values (v_item.org_id, p_item, p_actor, 'revised', left(p_note, 1000));
end;
$$;

-- ------------------------------------------------------------------------------
-- RLS
-- ------------------------------------------------------------------------------
alter table public.review_requests enable row level security;
alter table public.content_comments enable row level security;
alter table public.content_activity enable row level security;
alter table public.content_attachments enable row level security;
alter table public.notification_prefs enable row level security;

-- review data: members read; every write goes through the functions above
create policy review_requests_select on public.review_requests for select to authenticated using (private.is_member(org_id));
create policy review_requests_insert on public.review_requests for insert to authenticated with check (false);
create policy review_requests_update on public.review_requests for update to authenticated using (false);
create policy review_requests_delete on public.review_requests for delete to authenticated using (false);

create policy content_comments_select on public.content_comments for select to authenticated using (private.is_member(org_id));
create policy content_comments_insert on public.content_comments for insert to authenticated with check (false);
create policy content_comments_update on public.content_comments for update to authenticated using (false);
create policy content_comments_delete on public.content_comments for delete to authenticated using (false);

create policy content_activity_select on public.content_activity for select to authenticated using (private.is_member(org_id));
create policy content_activity_insert on public.content_activity for insert to authenticated with check (false);
create policy content_activity_update on public.content_activity for update to authenticated using (false);
create policy content_activity_delete on public.content_activity for delete to authenticated using (false);

create policy content_attachments_select on public.content_attachments for select to authenticated using (private.is_member(org_id));
create policy content_attachments_insert on public.content_attachments for insert to authenticated with check (false);
create policy content_attachments_update on public.content_attachments for update to authenticated using (false);
create policy content_attachments_delete on public.content_attachments for delete to authenticated using (false);

-- notification_prefs: private to the person, who manages their own
create policy notification_prefs_select on public.notification_prefs for select to authenticated
  using (user_id = (select auth.uid()) and private.is_member(org_id));
create policy notification_prefs_insert on public.notification_prefs for insert to authenticated
  with check (user_id = (select auth.uid()) and private.is_member(org_id));
create policy notification_prefs_update on public.notification_prefs for update to authenticated
  using (user_id = (select auth.uid()) and private.is_member(org_id))
  with check (user_id = (select auth.uid()) and private.is_member(org_id));
create policy notification_prefs_delete on public.notification_prefs for delete to authenticated
  using (user_id = (select auth.uid()) and private.is_member(org_id));

-- notifications that a person switched off in the app stay hidden (their email may still go out)
drop policy notifications_select on public.notifications;
create policy notifications_select on public.notifications for select to authenticated
  using (user_id = (select auth.uid()) and in_app and private.is_member(org_id));

revoke all on public.review_requests, public.content_comments, public.content_activity,
  public.content_attachments, public.notification_prefs from public, anon, authenticated;
grant select on public.review_requests, public.content_comments, public.content_activity, public.content_attachments to authenticated;
grant select, insert, update, delete on public.notification_prefs to authenticated;

-- ------------------------------------------------------------------------------
-- Function privileges
-- ------------------------------------------------------------------------------
revoke all on function private.review_level(uuid, uuid) from public, anon, authenticated;
revoke all on function private.maker_checker_on(uuid) from public, anon, authenticated;
revoke all on function private.notify_user(uuid, uuid, text, text, text, text) from public, anon, authenticated;
revoke all on function private.decide_one(uuid, text, text, uuid) from public, anon, authenticated;
revoke all on function private.guard_review_request() from public, anon, authenticated;
revoke all on function private.guard_content_item_status() from public, anon, authenticated;

revoke all on function public.reviewer_options(uuid) from public, anon;
revoke all on function public.my_review_access(uuid) from public, anon;
grant execute on function public.my_review_access(uuid) to authenticated;
revoke all on function public.submit_for_review(uuid, uuid, text) from public, anon;
revoke all on function public.decide_review(uuid, text, text) from public, anon;
revoke all on function public.decide_reviews(uuid[], text, text) from public, anon;
revoke all on function public.cancel_review(uuid) from public, anon;
revoke all on function public.add_comment(uuid, text, uuid, uuid[]) from public, anon;
grant execute on function public.reviewer_options(uuid) to authenticated;
grant execute on function public.submit_for_review(uuid, uuid, text) to authenticated;
grant execute on function public.decide_review(uuid, text, text) to authenticated;
grant execute on function public.decide_reviews(uuid[], text, text) to authenticated;
grant execute on function public.cancel_review(uuid) to authenticated;
grant execute on function public.add_comment(uuid, text, uuid, uuid[]) to authenticated;

revoke all on function public.apply_content_revision(uuid, uuid, text, text, text[], text, text) from public, anon, authenticated;
grant execute on function public.apply_content_revision(uuid, uuid, text, text, text[], text, text) to service_role;

-- ------------------------------------------------------------------------------
-- Email queue (server only): the worker claims pending emails, sends them, and records the outcome.
-- A row stays "sending" only while a worker holds it; one that has been "sending" for 10 minutes
-- (a worker died) goes back to pending. Nothing here can be reached from a browser.
-- ------------------------------------------------------------------------------
create or replace function public.claim_notification_emails(p_limit integer default 25)
returns table (id uuid, org_id uuid, user_id uuid, type text, title text, body text, link text, email text, org_name text)
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.notifications n
  set email_state = 'pending'
  where n.email_state = 'sending' and n.emailed_at < now() - interval '10 minutes';

  return query
  with picked as (
    select x.id
    from public.notifications x
    where x.email_state = 'pending'
    order by x.created_at
    limit greatest(1, least(coalesce(p_limit, 25), 100))
    for update skip locked
  ), claimed as (
    update public.notifications n
    set email_state = 'sending', emailed_at = now()
    from picked
    where n.id = picked.id
    returning n.id, n.org_id, n.user_id, n.type, n.title, n.body, n.link
  )
  select c.id, c.org_id, c.user_id, c.type, c.title, c.body, c.link, p.email, o.name
  from claimed c
  join public.organizations o on o.id = c.org_id
  left join public.profiles p on p.id = c.user_id;
end;
$$;
revoke all on function public.claim_notification_emails(integer) from public, anon, authenticated;
grant execute on function public.claim_notification_emails(integer) to service_role;

-- ------------------------------------------------------------------------------
-- Reviewers can approve: the access matrix says so too.
-- An invited reviewer used to get View on every feature. For Creative Review the default is now Full
-- (approve and send back), so what the matrix shows is what the person can do. Existing reviewers are updated.
-- ------------------------------------------------------------------------------
create or replace function public.accept_invitation(p_token text)
returns uuid
language plpgsql
security definer
set search_path = extensions, pg_temp
as $$
declare
  v_user_id uuid;
  v_user_email text;
  v_email_confirmed_at timestamptz;
  v_invitation record;
  v_token_hash text;
  v_feature text;
  v_features text[] := array[
    'brand', 'intelligence', 'competitors', 'trends', 'trend_alerts',
    'strategy', 'content_factory', 'studio', 'carousel_studio',
    'video_studio', 'review', 'board', 'calendar', 'publishing',
    'analytics', 'leads', 'team'
  ];
begin
  v_user_id := (select auth.uid());
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;

  -- 1. Query auth.users directly to ensure email is verified
  select email, email_confirmed_at
  into v_user_email, v_email_confirmed_at
  from auth.users
  where id = v_user_id;

  if v_user_email is null or v_email_confirmed_at is null then
    raise exception 'A verified email address is required to accept invitations.'
      using errcode = '42501';
  end if;

  -- 2. Compute token hash using pgcrypto digest
  v_token_hash := encode(digest(p_token::bytea, 'sha256'), 'hex');

  -- 3. Atomic claim with row lock, joining organizations to check status
  select i.*, o.status as org_status, o.slug as org_slug
  into v_invitation
  from public.invitations i
  join public.organizations o on o.id = i.org_id
  where i.token_hash = v_token_hash
    and i.accepted_at is null
    and i.expires_at > now()
  for update of i;

  if v_invitation is null then
    raise exception 'Invalid or expired invitation token.' using errcode = '22023';
  end if;

  -- 4. Reject invitations for inactive, suspended, or deleted organizations
  if v_invitation.org_status != 'active' then
    raise exception 'Cannot accept invitation for an inactive or suspended organization.'
      using errcode = '42501';
  end if;

  -- 5. Enforce strict email matching
  if lower(v_invitation.email) != lower(v_user_email) then
    raise exception 'This invitation was issued to a different email address.'
      using errcode = '42501';
  end if;

  -- 6. Prevent overwriting / corrupting an existing active membership
  if exists (
    select 1 from public.memberships
    where org_id = v_invitation.org_id
      and user_id = v_user_id
  ) then
    raise exception 'You are already a member of this organization.'
      using errcode = '23505';
  end if;

  -- Suppress individual feature audit events during batch initialization
  perform set_config('app.skip_feature_audit', 'true', true);

  -- 7. Insert new membership (fails safely on conflict)
  insert into public.memberships (org_id, user_id, role, status)
  values (v_invitation.org_id, v_user_id, v_invitation.role, 'active');

  -- 8. Initialize Feature Access defaults for the assigned role
  foreach v_feature in array v_features loop
    insert into public.feature_access (org_id, user_id, feature, level)
    values (
      v_invitation.org_id,
      v_user_id,
      v_feature,
      case v_invitation.role
        when 'owner' then 'full'
        when 'admin' then 'full'
        when 'editor' then 'edit'
        when 'reviewer' then case when v_feature = 'review' then 'full' else 'view' end
        else 'view'
      end
    );
  end loop;

  -- 9. Mark token accepted
  update public.invitations
  set accepted_at = now()
  where id = v_invitation.id;

  -- 10. Audit Log Entry
  insert into public.audit_log (org_id, org_slug, actor_id, action, target_type, target_id)
  values (
    v_invitation.org_id,
    v_invitation.org_slug,
    v_user_id,
    'invitation.accepted',
    'invitation',
    v_invitation.id::text
  );

  return v_invitation.org_id;
end;
$$;
revoke all on function public.accept_invitation(text) from public, anon;
grant execute on function public.accept_invitation(text) to authenticated;

select set_config('app.skip_feature_audit', 'true', true);
update public.feature_access fa
set level = 'full'
from public.memberships m
where fa.org_id = m.org_id and fa.user_id = m.user_id
  and m.role = 'reviewer' and fa.feature = 'review' and fa.level = 'view';
