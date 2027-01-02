-- ==============================================================================
-- Migration: 20270107000081_brand_lessons.sql
-- Purpose:   What Growth OS remembers about how a brand likes its posts, learned from the changes people ask for.
-- Adds:      brand_lessons (seen by members, written by the server only); remember_lesson
-- ==============================================================================

create table public.brand_lessons (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  brand_id uuid not null references public.brands(id) on delete cascade,
  -- a standing preference in a few words, such as "Keep captions short"
  lesson text not null check (length(lesson) between 4 and 160),
  -- change: asked of a finished post. idea: said about ideas. review: a reviewer's note. added: typed by a person.
  source text not null check (source in ('change', 'idea', 'review', 'added')),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index idx_brand_lessons_org on public.brand_lessons (org_id, brand_id, updated_at desc);
create unique index idx_brand_lessons_once on public.brand_lessons (brand_id, lower(lesson));

create trigger trg_brand_lessons_updated_at before update on public.brand_lessons
  for each row execute function private.set_updated_at();
create trigger trg_brand_lessons_immutable_org before update on public.brand_lessons
  for each row execute function private.prevent_org_id_change();
create trigger trg_brand_lessons_immutable_brand before update on public.brand_lessons
  for each row execute function private.prevent_brand_id_change();

-- Members read; only the server writes.
alter table public.brand_lessons enable row level security;
create policy brand_lessons_select on public.brand_lessons for select to authenticated using (private.is_member(org_id));
create policy brand_lessons_insert on public.brand_lessons for insert to authenticated with check (false);
create policy brand_lessons_update on public.brand_lessons for update to authenticated using (false);
create policy brand_lessons_delete on public.brand_lessons for delete to authenticated using (false);
revoke all on public.brand_lessons from anon, authenticated;
grant select on public.brand_lessons to authenticated;
grant all on public.brand_lessons to service_role;

-- ------------------------------------------------------------------------------
-- Remembers one preference. The same one again moves it to the front. What the AI noticed is kept only when it holds no
-- figure, price, link or handle (those are facts of one post, not a taste), and only the newest fifteen. What a person
-- typed is kept as it is, up to ten.
-- ------------------------------------------------------------------------------
create function public.remember_lesson(p_org uuid, p_brand uuid, p_lesson text, p_source text, p_user uuid default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_text text := rtrim(left(regexp_replace(btrim(coalesce(p_lesson, '')), '\s+', ' ', 'g'), 160), ' .।');
  v_id uuid;
begin
  if p_source not in ('change', 'idea', 'review', 'added') then
    raise exception 'Unknown source.' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.brands b where b.id = p_brand and b.org_id = p_org) then
    raise exception 'That brand does not belong to this workspace.' using errcode = 'P0001';
  end if;
  if length(v_text) < 4 then
    return null;
  end if;
  if p_source <> 'added' and v_text ~ '[0-9०-९₹$€£@#]|https?://|www\.' then
    return null;
  end if;
  -- one at a time for a brand, so the limits hold
  perform 1 from public.brands b where b.id = p_brand for update;
  if p_source = 'added'
     and not exists (select 1 from public.brand_lessons l where l.brand_id = p_brand and lower(l.lesson) = lower(v_text) and l.source = 'added')
     and (select count(*) from public.brand_lessons l where l.brand_id = p_brand and l.source = 'added') >= 10 then
    raise exception 'You can keep 10 of your own. Forget one first.' using errcode = 'P0001';
  end if;

  insert into public.brand_lessons (org_id, brand_id, lesson, source, created_by)
  values (p_org, p_brand, v_text, p_source, p_user)
  on conflict (brand_id, lower(lesson)) do update
    set updated_at = now(), source = case when excluded.source = 'added' then 'added' else public.brand_lessons.source end
  returning id into v_id;

  delete from public.brand_lessons l
  where l.brand_id = p_brand and l.source <> 'added'
    and l.id not in (select k.id from public.brand_lessons k where k.brand_id = p_brand and k.source <> 'added' order by k.updated_at desc, k.created_at desc, k.id limit 15);
  return v_id;
end;
$$;
revoke all on function public.remember_lesson(uuid, uuid, text, text, uuid) from public, anon, authenticated;
grant execute on function public.remember_lesson(uuid, uuid, text, text, uuid) to service_role;
