-- Saved views on the Board: a person's own layout, filters, grouping and sorting under a name. Private to them.
create table public.board_views (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (name = btrim(name) and char_length(name) between 1 and 40),
  settings jsonb not null check (jsonb_typeof(settings) = 'object' and pg_column_size(settings) <= 8000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index idx_board_views_name on public.board_views (org_id, user_id, lower(name));
create trigger trg_board_views_immutable_org before update on public.board_views
  for each row execute function private.prevent_org_id_change();

alter table public.board_views enable row level security;
create policy board_views_select on public.board_views for select to authenticated
  using (user_id = (select auth.uid()) and private.feature_level(org_id, 'board') >= 1);
create policy board_views_insert on public.board_views for insert to authenticated with check (false);
create policy board_views_update on public.board_views for update to authenticated using (false) with check (false);
create policy board_views_delete on public.board_views for delete to authenticated using (false);
revoke all on public.board_views from public, anon, authenticated;
grant select on public.board_views to authenticated;
grant all on public.board_views to service_role;

-- A name already used by this person is written over, which is how a view is changed.
create function public.board_view_save(p_org uuid, p_name text, p_settings jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := (select auth.uid());
  v_name text := btrim(coalesce(p_name, ''));
  v_id uuid;
begin
  if private.board_level(p_org, v_actor) < 1 then
    raise exception 'You are not allowed to use the board here.' using errcode = '42501';
  end if;
  if char_length(v_name) not between 1 and 40 then
    raise exception 'Give the view a name of up to 40 characters.' using errcode = '22023';
  end if;
  -- one save at a time for this person, so the limit holds
  perform pg_advisory_xact_lock(hashtextextended('board_view:' || p_org::text || v_actor::text, 0));
  if not exists (select 1 from public.board_views v where v.org_id = p_org and v.user_id = v_actor and lower(v.name) = lower(v_name))
     and (select count(*) from public.board_views v where v.org_id = p_org and v.user_id = v_actor) >= 30 then
    raise exception 'You have 30 saved views already. Delete one first.' using errcode = '22023';
  end if;
  insert into public.board_views as v (org_id, user_id, name, settings)
  values (p_org, v_actor, v_name, p_settings)
  on conflict (org_id, user_id, lower(name)) do update set name = excluded.name, settings = excluded.settings, updated_at = now()
  returning v.id into v_id;
  return v_id;
end;
$$;

create function public.board_view_delete(p_view uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.board_views v
  where v.id = p_view and v.user_id = (select auth.uid()) and private.board_level(v.org_id, (select auth.uid())) >= 1;
  return found;
end;
$$;

revoke all on function public.board_view_save(uuid, text, jsonb) from public, anon;
revoke all on function public.board_view_delete(uuid) from public, anon;
grant execute on function public.board_view_save(uuid, text, jsonb) to authenticated, service_role;
grant execute on function public.board_view_delete(uuid) to authenticated, service_role;
