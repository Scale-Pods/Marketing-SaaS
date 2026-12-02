-- ==============================================================================
-- Migration: 20261203000020_team_and_attachments.sql
-- Phase:     P08 (Review and team), second part
-- Adds:      attachments can be a file OR a link; add_attachment / remove_attachment (browser-callable);
--            transfer_ownership (owner only); notify_many (server only, so trend alerts honour
--            notification preferences like every other notification).
--
-- Rules
--  * Files are attached only after the upload was confirmed by our server (a media_assets row exists in the
--    same workspace). The type and size come from that row, never from the caller.
--  * Links must be https and are shown as links, never fetched by our server.
--  * Ownership moves in one transaction: the new owner is promoted first, then the old owner becomes an admin,
--    so the workspace never has zero owners. Only the current owner can do it; it is audited.
--  * Suspend and restore are plain membership status changes. The existing policies already limit them to
--    owners and admins, the existing audit trigger records them, and a suspended member loses access on the
--    next request (every access check requires status = 'active').
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- Attachments: a file or a link
-- ------------------------------------------------------------------------------
alter table public.content_attachments
  alter column path drop not null,
  alter column content_type drop not null,
  alter column size_bytes drop not null,
  add column link_url text check (link_url is null or (link_url ~* '^https://[^[:space:]]+$' and length(link_url) <= 500));

alter table public.content_attachments
  add constraint content_attachments_file_or_link check (
    (path is not null and link_url is null and content_type is not null and size_bytes is not null)
    or (path is null and link_url is not null)
  );

create or replace function public.add_attachment(p_item uuid, p_name text, p_path text default null, p_link text default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := (select auth.uid());
  v_item record;
  v_name text := btrim(coalesce(p_name, ''));
  v_link text := nullif(btrim(coalesce(p_link, '')), '');
  v_media record;
  v_id uuid;
begin
  if v_actor is null then
    raise exception 'Sign in to attach files' using errcode = '42501';
  end if;
  select ci.id, ci.org_id, ci.status into v_item from public.content_items ci where ci.id = p_item;
  if not found or private.review_level(v_item.org_id, v_actor) < 2 then
    raise exception 'You are not allowed to attach to this item' using errcode = '42501';
  end if;
  if v_item.status not in ('draft', 'ready', 'in_review', 'rejected') then
    raise exception 'Attachments can be added until an item is approved' using errcode = '22023';
  end if;
  if length(v_name) < 1 or length(v_name) > 200 then
    raise exception 'Give the attachment a name (200 characters at most)' using errcode = '22023';
  end if;
  if (p_path is null) = (v_link is null) then
    raise exception 'Attach a file or a link, not both' using errcode = '22023';
  end if;
  if (select count(*) from public.content_attachments a where a.content_item_id = p_item) >= 25 then
    raise exception 'An item can have 25 attachments at most' using errcode = '22023';
  end if;

  if p_path is not null then
    select m.path, m.content_type, m.size_bytes into v_media
    from public.media_assets m
    where m.org_id = v_item.org_id and m.path = p_path;
    if not found then
      raise exception 'That file was not uploaded to this workspace' using errcode = '22023';
    end if;
    if v_media.size_bytes < 1 or v_media.size_bytes > 26214400 then
      raise exception 'Attachments can be 25 MB at most' using errcode = '22023';
    end if;
    insert into public.content_attachments (org_id, content_item_id, path, name, content_type, size_bytes, uploaded_by)
    values (v_item.org_id, p_item, v_media.path, v_name, v_media.content_type, v_media.size_bytes, v_actor)
    returning id into v_id;
  else
    if v_link !~* '^https://[^[:space:]]+$' or length(v_link) > 500 then
      raise exception 'A link must start with https:// and be 500 characters at most' using errcode = '22023';
    end if;
    insert into public.content_attachments (org_id, content_item_id, link_url, name, uploaded_by)
    values (v_item.org_id, p_item, v_link, v_name, v_actor)
    returning id into v_id;
  end if;

  insert into public.content_activity (org_id, content_item_id, actor_id, kind, note)
  values (v_item.org_id, p_item, v_actor, 'attached', left(v_name, 300));
  return v_id;
end;
$$;

create or replace function public.remove_attachment(p_attachment uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := (select auth.uid());
  v_att record;
begin
  if v_actor is null then
    raise exception 'Sign in first' using errcode = '42501';
  end if;
  select a.id, a.org_id, a.uploaded_by into v_att from public.content_attachments a where a.id = p_attachment;
  if not found then
    raise exception 'Attachment not found' using errcode = 'P0002';
  end if;
  if private.review_level(v_att.org_id, v_actor) < 2 then
    raise exception 'You are not allowed to remove this attachment' using errcode = '42501';
  end if;
  if v_att.uploaded_by is distinct from v_actor and private.review_level(v_att.org_id, v_actor) < 3 then
    raise exception 'Only the person who added it, or a reviewer, can remove an attachment' using errcode = '42501';
  end if;
  delete from public.content_attachments where id = p_attachment;
end;
$$;

-- ------------------------------------------------------------------------------
-- Transfer ownership
-- ------------------------------------------------------------------------------
create or replace function public.transfer_ownership(p_org uuid, p_new_owner uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := (select auth.uid());
  v_slug text;
  v_org_status text;
  v_feature text;
  v_features text[] := array[
    'brand', 'intelligence', 'competitors', 'trends', 'trend_alerts', 'strategy', 'content_factory', 'studio',
    'carousel_studio', 'video_studio', 'review', 'board', 'calendar', 'publishing', 'analytics', 'leads', 'team'
  ];
begin
  if v_actor is null then
    raise exception 'Sign in first' using errcode = '42501';
  end if;
  select o.slug, o.status into v_slug, v_org_status from public.organizations o where o.id = p_org;
  if v_slug is null or v_org_status <> 'active' then
    raise exception 'Workspace not found' using errcode = '42501';
  end if;
  if not exists (select 1 from public.memberships m where m.org_id = p_org and m.user_id = v_actor and m.role = 'owner' and m.status = 'active') then
    raise exception 'Only the owner can transfer ownership' using errcode = '42501';
  end if;
  if p_new_owner is null or p_new_owner = v_actor then
    raise exception 'Choose someone else to become the owner' using errcode = '22023';
  end if;
  if not exists (select 1 from public.memberships m where m.org_id = p_org and m.user_id = p_new_owner and m.status = 'active') then
    raise exception 'The new owner must be an active member of this workspace' using errcode = '22023';
  end if;

  -- promote first so the workspace always has an owner
  update public.memberships set role = 'owner' where org_id = p_org and user_id = p_new_owner;
  update public.memberships set role = 'admin' where org_id = p_org and user_id = v_actor;

  -- the new owner gets Full on everything (one audit entry below instead of 17)
  perform set_config('app.skip_feature_audit', 'true', true);
  foreach v_feature in array v_features loop
    insert into public.feature_access (org_id, user_id, feature, level)
    values (p_org, p_new_owner, v_feature, 'full')
    on conflict (org_id, user_id, feature) do update set level = 'full';
  end loop;

  insert into public.audit_log (org_id, org_slug, actor_id, action, target_type, target_id, metadata)
  values (p_org, v_slug, v_actor, 'ownership.transferred', 'membership', p_new_owner::text,
          jsonb_build_object('from', v_actor, 'to', p_new_owner));
end;
$$;

-- ------------------------------------------------------------------------------
-- Notifications from server code that must honour preferences (trend alerts)
-- ------------------------------------------------------------------------------
-- Takes [{org_id, user_id, type, title, body, link}, ...]. Creates the in-app rows through notify_user, so a
-- person who switched a type off gets nothing. These notifications never queue an email: trend alerts already
-- have their own email channel on the rule, and a second email would be a duplicate.
create or replace function public.notify_many(p_rows jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  r jsonb;
  v_id uuid;
  v_count integer := 0;
begin
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    raise exception 'p_rows must be a list' using errcode = '22023';
  end if;
  if jsonb_array_length(p_rows) > 500 then
    raise exception 'At most 500 notifications at a time' using errcode = '22023';
  end if;
  for r in select * from jsonb_array_elements(p_rows) loop
    v_id := private.notify_user(
      (r->>'org_id')::uuid, (r->>'user_id')::uuid, r->>'type', coalesce(r->>'title', ''), r->>'body', r->>'link');
    if v_id is not null then
      update public.notifications set email_state = 'none' where id = v_id;
      v_count := v_count + 1;
    end if;
  end loop;
  return v_count;
end;
$$;

-- ------------------------------------------------------------------------------
-- Privileges
-- ------------------------------------------------------------------------------
revoke all on function public.add_attachment(uuid, text, text, text) from public, anon;
revoke all on function public.remove_attachment(uuid) from public, anon;
revoke all on function public.transfer_ownership(uuid, uuid) from public, anon;
grant execute on function public.add_attachment(uuid, text, text, text) to authenticated;
grant execute on function public.remove_attachment(uuid) to authenticated;
grant execute on function public.transfer_ownership(uuid, uuid) to authenticated;

revoke all on function public.notify_many(jsonb) from public, anon, authenticated;
grant execute on function public.notify_many(jsonb) to service_role;
