-- Versions of a task's work (V1, V2, ...), feedback on each, delivery, a task's link to a post in Creative Review,
-- and earlier pictures of a post kept when they are replaced.

-- Videos can be a version too.
alter table public.media_assets drop constraint if exists media_assets_kind_check;
alter table public.media_assets
  add constraint media_assets_kind_check
  check (kind in ('logo', 'post-image', 'post-video', 'pdf', 'reference-image', 'brand-cover', 'brand-asset', 'blog-image', 'ticket-file', 'ticket-video'));

create table public.ticket_versions (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  ticket_id uuid not null,
  number int not null check (number between 1 and 1000),
  note text not null default '' check (char_length(note) <= 1000),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  decision text check (decision in ('accepted', 'sent_back')),
  decision_note text check (char_length(decision_note) <= 1000),
  decided_by uuid references auth.users(id) on delete set null,
  decided_at timestamptz,
  unique (ticket_id, number),
  unique (org_id, ticket_id, id),
  foreign key (org_id, ticket_id) references public.tickets (org_id, id) on delete cascade
);
create index idx_ticket_versions_org_ticket on public.ticket_versions (org_id, ticket_id, number);
create trigger trg_ticket_versions_immutable_org before update on public.ticket_versions
  for each row execute function private.prevent_org_id_change();

-- A version's files are task files that belong to it.
alter table public.ticket_attachments add column version_id uuid;
alter table public.ticket_attachments add constraint ticket_attachments_version
  foreign key (org_id, ticket_id, version_id) references public.ticket_versions (org_id, ticket_id, id) on delete cascade;
create index idx_ticket_attachments_version on public.ticket_attachments (org_id, version_id);
alter table public.ticket_attachments drop constraint ticket_attachments_size_bytes_check;
alter table public.ticket_attachments add constraint ticket_attachments_size_bytes_check check (size_bytes between 1 and 209715200);

-- Feedback can be about one version.
alter table public.ticket_comments add column version_id uuid;
alter table public.ticket_comments add constraint ticket_comments_version
  foreign key (org_id, ticket_id, version_id) references public.ticket_versions (org_id, ticket_id, id) on delete set null (version_id);

alter table public.content_items add constraint content_items_org_id_id unique (org_id, id);
alter table public.tickets
  add column delivered_at timestamptz,
  add column delivered_by uuid references auth.users(id) on delete set null,
  add column content_item_id uuid;
alter table public.tickets add constraint tickets_content_item
  foreign key (org_id, content_item_id) references public.content_items (org_id, id) on delete set null (content_item_id);

alter table public.ticket_activity drop constraint ticket_activity_action_check;
alter table public.ticket_activity add constraint ticket_activity_action_check
  check (action in ('created', 'assigned', 'moved', 'submitted', 'accepted', 'sent_back', 'edited', 'version', 'delivered', 'undelivered'));

-- What the checker decides is written on the newest version; a reopened task is no longer delivered.
create function private.tickets_decide_version()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_decision text;
begin
  if old.status = 'done' and new.status <> 'done' then
    new.delivered_at := null;
    new.delivered_by := null;
    return new;
  end if;
  if new.status = 'done' and old.status <> 'done' then
    v_decision := 'accepted';
  elsif old.status = 'in_review' and new.status not in ('in_review', 'done') and new.rejection_note is not null then
    v_decision := 'sent_back';
  else
    return new;
  end if;
  update public.ticket_versions v
  set decision = v_decision, decided_by = (select auth.uid()), decided_at = now(),
      decision_note = case when v_decision = 'sent_back' then left(new.rejection_note, 1000) end
  where v.org_id = new.org_id and v.ticket_id = new.id
    and v.number = (select max(x.number) from public.ticket_versions x where x.org_id = new.org_id and x.ticket_id = new.id);
  return new;
end;
$$;
create trigger trg_tickets_decide_version before update of status on public.tickets
  for each row execute function private.tickets_decide_version();

create function public.board_add_version(p_ticket uuid, p_note text, p_paths text[], p_names text[], p_send boolean default false)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.tickets := private.board_ticket_to_change(p_ticket);
  v_actor uuid := (select auth.uid());
  v_count int := coalesce(cardinality(p_paths), 0);
  v_found int;
  v_number int;
  v_id uuid;
begin
  if v.status = 'done' then
    raise exception 'This task is finished. Reopen it to add another version.' using errcode = '22023';
  end if;
  if v_count < 1 or v_count > 10 or coalesce(cardinality(p_names), 0) <> v_count then
    raise exception 'Add between 1 and 10 files.' using errcode = '22023';
  end if;
  select count(*) into v_found from public.media_assets m
    where m.path = any (p_paths) and m.org_id = v.org_id and m.kind in ('ticket-file', 'ticket-video');
  if v_found <> v_count then
    raise exception 'One of the files was not found. Upload it again.' using errcode = '22023';
  end if;
  select coalesce(max(x.number), 0) + 1 into v_number from public.ticket_versions x where x.org_id = v.org_id and x.ticket_id = v.id;
  if v_number > 50 then
    raise exception 'A task can have 50 versions at most.' using errcode = '22023';
  end if;
  insert into public.ticket_versions (org_id, ticket_id, number, note, created_by)
  values (v.org_id, v.id, v_number, btrim(coalesce(p_note, '')), v_actor)
  returning id into v_id;
  insert into public.ticket_attachments (org_id, ticket_id, version_id, path, name, content_type, size_bytes, uploaded_by, created_at)
  select v.org_id, v.id, v_id, m.path, coalesce(nullif(left(btrim(f.name), 200), ''), 'File'), m.content_type, m.size_bytes, v_actor,
         now() + f.ord * interval '1 microsecond'
  from unnest(p_paths, p_names) with ordinality f(path, name, ord)
  join public.media_assets m on m.path = f.path and m.org_id = v.org_id;
  perform private.board_log(v, 'version', jsonb_build_object('number', v_number));
  if v.status = 'in_review' then
    perform private.board_notify(v, v.reviewer_id, 'ticket_review', 'A new version to check', null);
  elsif p_send then
    perform public.board_move_ticket(v.id, 'in_review');
  end if;
  return v_id;
end;
$$;

-- For a wrong upload: only the newest version, and only before anyone has decided on it.
create function public.board_delete_version(p_version uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.ticket_versions;
  v_actor uuid := (select auth.uid());
  v_level int;
begin
  select * into v from public.ticket_versions x where x.id = p_version for update;
  v_level := case when v.id is null then 0 else private.board_level(v.org_id, v_actor) end;
  if v_actor is null or not (v_level >= 3 or (v_level = 2 and v.created_by = v_actor) is true) then
    raise exception 'Only the person who added it, or someone with full board access, can remove a version.' using errcode = '42501';
  end if;
  if v.decision is not null or exists (select 1 from public.ticket_versions x where x.ticket_id = v.ticket_id and x.number > v.number) then
    raise exception 'This version is part of the history now, so it is kept.' using errcode = '22023';
  end if;
  delete from public.ticket_versions where id = v.id;
end;
$$;

-- Task files that belong to a version are removed with the version only.
create or replace function public.board_remove_attachment(p_attachment uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v record;
  v_level int;
begin
  select a.id, a.org_id, a.uploaded_by, a.version_id into v from public.ticket_attachments a where a.id = p_attachment;
  v_level := case when v.id is null then 0 else private.board_level(v.org_id, (select auth.uid())) end;
  if not (v_level >= 3 or (v_level = 2 and v.uploaded_by = (select auth.uid())) is true) then
    raise exception 'Only the person who added it, or someone with full board access, can remove it.' using errcode = '42501';
  end if;
  if v.version_id is not null then
    raise exception 'This file is part of a version, so it is kept with it.' using errcode = '22023';
  end if;
  delete from public.ticket_attachments where id = p_attachment;
end;
$$;

-- The limit of 25 is for files and links added by themselves; versions have their own.
create or replace function public.board_add_attachment(p_ticket uuid, p_name text, p_path text default null, p_link text default null)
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
  if (select count(*) from public.ticket_attachments a where a.ticket_id = v.id and a.version_id is null) >= 25 then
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

drop function public.board_add_comment(uuid, text, uuid[]);
create function public.board_add_comment(p_ticket uuid, p_body text, p_mentions uuid[] default '{}', p_version uuid default null)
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
  if p_version is not null and not exists (select 1 from public.ticket_versions x where x.id = p_version and x.ticket_id = v.id) then
    raise exception 'That version is not part of this task.' using errcode = '22023';
  end if;
  foreach v_user in array v_mentions loop
    if private.board_level(v.org_id, v_user) < 1 then
      raise exception 'You can only mention people who can see this board.' using errcode = '22023';
    end if;
  end loop;

  insert into public.ticket_comments (org_id, ticket_id, author_id, body, mentions, version_id) values (v.org_id, v.id, v_actor, v_body, v_mentions, p_version)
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

-- Handing the finished work over. The checker or someone with full access says so, and can take it back.
create function public.board_deliver_ticket(p_ticket uuid, p_delivered boolean)
returns void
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
  if v_actor is null or not (v_level >= 3 or (v_level = 2 and v.reviewer_id = v_actor) is true) then
    raise exception 'Only the checker, or someone with full board access, can mark work as delivered.' using errcode = '42501';
  end if;
  if v.status <> 'done' then
    raise exception 'Only finished work can be delivered. Accept it first.' using errcode = '22023';
  end if;
  if (v.delivered_at is not null) = p_delivered then
    return;
  end if;
  update public.tickets set delivered_at = case when p_delivered then now() end, delivered_by = case when p_delivered then v_actor end
  where id = v.id;
  perform private.board_log(v, case when p_delivered then 'delivered' else 'undelivered' end);
  if p_delivered then
    perform private.board_notify(v, v.reporter_id, 'ticket_decision', 'Delivered', null);
  end if;
end;
$$;

create function public.board_link_creative(p_ticket uuid, p_item uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.tickets := private.board_ticket_to_change(p_ticket);
begin
  if p_item is not null and not exists (select 1 from public.content_items c where c.id = p_item and c.org_id = v.org_id) then
    raise exception 'That post is not in this workspace.' using errcode = '22023';
  end if;
  if v.content_item_id is not distinct from p_item then
    return;
  end if;
  update public.tickets set content_item_id = p_item where id = v.id;
  perform private.board_log(v, 'edited');
end;
$$;

-- The pictures a post had before they were replaced. V1 is the first set; the post itself holds the newest.
create table public.content_media_history (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  content_item_id uuid not null references public.content_items(id) on delete cascade,
  number int not null check (number >= 1),
  position int not null check (position between 0 and 19),
  kind text not null check (kind in ('image', 'video', 'pdf')),
  path text not null check (path like 'org/' || org_id::text || '/%' and length(path) <= 500),
  replaced_at timestamptz not null default now()
);
create index idx_content_media_history_org_item on public.content_media_history (org_id, content_item_id, number, position);
create trigger trg_content_media_history_immutable_org before update on public.content_media_history
  for each row execute function private.prevent_org_id_change();

-- Every way of replacing a post's files removes the old rows, so they are kept from there.
create function private.keep_replaced_media()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.content_media_history (org_id, content_item_id, number, position, kind, path)
  select g.org_id, g.content_item_id,
         coalesce((select max(h.number) from public.content_media_history h where h.content_item_id = g.content_item_id), 0) + 1,
         g.position, g.kind, g.path
  from gone g
  -- not when the post itself is being deleted
  where exists (select 1 from public.content_items c where c.id = g.content_item_id);
  return null;
end;
$$;
create trigger trg_content_item_media_history after delete on public.content_item_media
  referencing old table as gone for each statement execute function private.keep_replaced_media();

alter table public.ticket_versions enable row level security;
create policy ticket_versions_select on public.ticket_versions for select to authenticated using (private.feature_level(org_id, 'board') >= 1);
create policy ticket_versions_insert on public.ticket_versions for insert to authenticated with check (false);
create policy ticket_versions_update on public.ticket_versions for update to authenticated using (false) with check (false);
create policy ticket_versions_delete on public.ticket_versions for delete to authenticated using (false);
revoke all on public.ticket_versions from public, anon, authenticated;
grant select on public.ticket_versions to authenticated;
grant all on public.ticket_versions to service_role;

alter table public.content_media_history enable row level security;
create policy content_media_history_select on public.content_media_history for select to authenticated using (private.is_member(org_id));
create policy content_media_history_insert on public.content_media_history for insert to authenticated with check (false);
create policy content_media_history_update on public.content_media_history for update to authenticated using (false) with check (false);
create policy content_media_history_delete on public.content_media_history for delete to authenticated using (false);
revoke all on public.content_media_history from public, anon, authenticated;
grant select on public.content_media_history to authenticated;
grant all on public.content_media_history to service_role;

revoke all on function private.tickets_decide_version() from public, anon, authenticated;
revoke all on function private.keep_replaced_media() from public, anon, authenticated;
do $$
declare f text;
begin
  foreach f in array array[
    'public.board_add_version(uuid,text,text[],text[],boolean)', 'public.board_delete_version(uuid)', 'public.board_add_comment(uuid,text,uuid[],uuid)',
    'public.board_deliver_ticket(uuid,boolean)', 'public.board_link_creative(uuid,uuid)'
  ] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated, service_role', f);
  end loop;
end;
$$;
