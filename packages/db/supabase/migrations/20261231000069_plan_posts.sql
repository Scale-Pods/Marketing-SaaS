-- ==============================================================================
-- Migration: 20261231000069_plan_posts.sql
-- Adds: plan_posts, one row for each planned post, and the link from what is made back to it.
--
--   * strategies.content_calendar was the only copy of a plan's posts, found by their place in the list. Regenerating the
--     calendar could point a finished post at the wrong entry, and videos had no link at all.
--   * Every write of content_calendar now goes through sync_plan_posts (a trigger, so no writer can forget it): posts that
--     were begun stay, the rest are replaced. The list is then written back in the same order with each post's id, so
--     content_calendar stays a faithful copy for whatever still reads it.
--   * studio_jobs, carousel_jobs, video_jobs and content_items carry plan_post_id. Triggers set it, from the id the app
--     sent or from the place in the list, and check the workspace, brand and plan.
--   * How far a planned post is (in review, scheduled, published ...) is NOT stored: it is read from the real post, so the
--     two can never disagree.
--   * approve_strategy: where a second person must approve posts, the maker of a plan does not approve it alone, as long
--     as another owner or admin is there to do it.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. The table
-- ------------------------------------------------------------------------------
create table public.plan_posts (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  brand_id uuid not null references public.brands(id) on delete cascade,
  strategy_id uuid not null references public.strategies(id) on delete cascade,
  -- its place in the plan, from 0
  position int not null check (position between 0 and 199),
  title text not null check (length(title) between 1 and 500),
  platform text not null default '' check (length(platform) <= 40),
  content_type text not null default '' check (length(content_type) <= 40),
  scheduled_date date,
  hook text check (hook is null or length(hook) <= 1000),
  pillar text check (pillar is null or length(pillar) <= 200),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index idx_plan_posts_org_strategy on public.plan_posts (org_id, strategy_id, position);
create index idx_plan_posts_strategy on public.plan_posts (strategy_id);
create index idx_plan_posts_brand on public.plan_posts (brand_id);

create trigger trg_plan_posts_updated_at before update on public.plan_posts
  for each row execute function private.set_updated_at();
create trigger trg_plan_posts_immutable_org before update on public.plan_posts
  for each row execute function private.prevent_org_id_change();
create trigger trg_plan_posts_immutable_brand before update on public.plan_posts
  for each row execute function private.prevent_brand_id_change();

-- Members read; only the server writes, like the strategy it belongs to.
alter table public.plan_posts enable row level security;
create policy plan_posts_select on public.plan_posts for select to authenticated using (private.is_member(org_id));
create policy plan_posts_insert on public.plan_posts for insert to authenticated with check (false);
create policy plan_posts_update on public.plan_posts for update to authenticated using (false);
create policy plan_posts_delete on public.plan_posts for delete to authenticated using (false);
revoke all on public.plan_posts from public, anon, authenticated;
grant select on public.plan_posts to authenticated;

-- ------------------------------------------------------------------------------
-- 2. The links
-- ------------------------------------------------------------------------------
alter table public.studio_jobs add column plan_post_id uuid references public.plan_posts(id) on delete set null;
alter table public.carousel_jobs add column plan_post_id uuid references public.plan_posts(id) on delete set null;
alter table public.video_jobs add column plan_post_id uuid references public.plan_posts(id) on delete set null;
alter table public.content_items add column plan_post_id uuid references public.plan_posts(id) on delete set null;
create index idx_studio_jobs_plan_post on public.studio_jobs (plan_post_id) where plan_post_id is not null;
create index idx_carousel_jobs_plan_post on public.carousel_jobs (plan_post_id) where plan_post_id is not null;
create index idx_video_jobs_plan_post on public.video_jobs (plan_post_id) where plan_post_id is not null;
create index idx_content_items_plan_post on public.content_items (plan_post_id) where plan_post_id is not null;

-- ------------------------------------------------------------------------------
-- 3. Keeping the posts in step with the calendar
-- ------------------------------------------------------------------------------

-- Someone has started on it: there is a post, or one is being made. A failed attempt that left nothing does not count.
create function private.plan_post_begun(p_post uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.content_items c where c.plan_post_id = p_post and c.status <> 'archived')
      or exists (select 1 from public.studio_jobs j where j.plan_post_id = p_post and j.status <> 'failed')
      or exists (select 1 from public.carousel_jobs j where j.plan_post_id = p_post and j.status <> 'failed')
      or exists (select 1 from public.video_jobs j where j.plan_post_id = p_post and j.status <> 'failed');
$$;

-- A calendar as rows, cleaned to fit the table.
create function private.calendar_rows(p_calendar jsonb)
returns table (ord bigint, title text, platform text, content_type text, scheduled_date date, hook text, pillar text)
language sql
stable
set search_path = ''
as $$
  select t.ord,
         left(coalesce(nullif(btrim(t.x->>'title'), ''), 'Untitled post'), 500),
         left(btrim(coalesce(t.x->>'platform', '')), 40),
         left(btrim(coalesce(t.x->>'content_type', '')), 40),
         case when pg_catalog.pg_input_is_valid(coalesce(t.x->>'scheduled_date', ''), 'date') then (t.x->>'scheduled_date')::date end,
         left(nullif(btrim(t.x->>'hook'), ''), 1000),
         left(nullif(btrim(t.x->>'pillar'), ''), 200)
  from jsonb_array_elements(p_calendar) with ordinality as t(x, ord)
  where jsonb_typeof(t.x) = 'object';
$$;

-- The other way round: a plan's rows as its calendar.
create function private.plan_calendar(p_strategy uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(
    jsonb_build_object('id', p.id, 'scheduled_date', p.scheduled_date, 'platform', p.platform, 'content_type', p.content_type, 'title', p.title)
      || jsonb_strip_nulls(jsonb_build_object('hook', p.hook, 'pillar', p.pillar))
    order by p.position), '[]'::jsonb)
  from public.plan_posts p where p.strategy_id = p_strategy;
$$;

create function private.sync_plan_posts()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- our own write at the end of this function
  if pg_trigger_depth() > 1 then return null; end if;

  -- Wait for anyone starting on one of these posts at this moment, so that it is seen as begun below.
  perform 1 from public.plan_posts p where p.strategy_id = new.id for update;
  delete from public.plan_posts p where p.strategy_id = new.id and not private.plan_post_begun(p.id);

  -- A post that stays takes the place of one new post for the same day and platform, so a plan does not grow each time.
  insert into public.plan_posts (org_id, brand_id, strategy_id, position, title, platform, content_type, scheduled_date, hook, pillar)
  select new.org_id, new.brand_id, new.id, 0, r.title, r.platform, r.content_type, r.scheduled_date, r.hook, r.pillar
  from (
    select c.*, row_number() over (partition by c.scheduled_date, lower(c.platform) order by c.ord) as nth
    from private.calendar_rows(new.content_calendar) c
  ) r
  where r.nth > (select count(*) from public.plan_posts k
                  where k.strategy_id = new.id and k.scheduled_date is not distinct from r.scheduled_date and lower(k.platform) = lower(r.platform))
  order by r.ord
  limit greatest(0, 200 - (select count(*) from public.plan_posts k where k.strategy_id = new.id));

  -- By day; posts for any day last. Within a day: the order they were written in.
  update public.plan_posts p set position = o.n
  from (
    select k.id, row_number() over (order by k.scheduled_date nulls last, c.ord nulls first, k.created_at, k.id) - 1 as n
    from public.plan_posts k
    left join lateral (
      select min(r.ord) as ord from private.calendar_rows(new.content_calendar) r
      where r.title = k.title and r.scheduled_date is not distinct from k.scheduled_date and r.platform = k.platform
    ) c on true
    where k.strategy_id = new.id
  ) o
  where p.id = o.id and p.position is distinct from o.n;

  update public.strategies set content_calendar = private.plan_calendar(new.id) where id = new.id;
  return null;
end;
$$;

-- ------------------------------------------------------------------------------
-- 4. Setting the links
-- ------------------------------------------------------------------------------

-- A studio job started from a plan. The app sends the planned post's id, which start_*_job keeps in jobs.input_ref. Older
-- callers and weekly batches send the plan and the place in it.
create function private.link_job_to_plan()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_new jsonb := to_jsonb(new);
  v_ref jsonb := coalesce(v_new->'source_ref', '{}'::jsonb);
  v_post uuid;
begin
  if new.plan_post_id is null then
    select nullif(j.input_ref->>'plan_post_id', '')::uuid into new.plan_post_id from public.jobs j where j.id = new.job_id and j.org_id = new.org_id;
  end if;

  if new.plan_post_id is not null then
    select p.id into v_post
    from public.plan_posts p join public.strategies s on s.id = p.strategy_id
    where p.id = new.plan_post_id and p.org_id = new.org_id and p.brand_id = new.brand_id and s.status in ('completed', 'approved')
    for key share of p;
    if v_post is null then
      raise exception 'That planned post is no longer in the plan. Open the plan and choose it again.' using errcode = 'P0001';
    end if;
    return new;
  end if;

  if v_ref ? 'strategy_id' then
    select p.id into new.plan_post_id from public.plan_posts p
    where p.strategy_id = (v_ref->>'strategy_id')::uuid and p.org_id = new.org_id and p.brand_id = new.brand_id
      and p.position = coalesce((v_ref->>'calendar_index')::int, 0);
  elsif v_new->>'carousel_job_id' is not null then
    -- a video made from a planned carousel is for the same planned post
    select c.plan_post_id into new.plan_post_id from public.carousel_jobs c
    where c.id = (v_new->>'carousel_job_id')::uuid and c.org_id = new.org_id and c.brand_id = new.brand_id;
  end if;
  return new;
end;
$$;

-- The finished post belongs to the planned post its job was started for.
create function private.link_item_to_plan()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.plan_post_id := coalesce(
    (select j.plan_post_id from public.studio_jobs j where j.id = new.studio_job_id and j.org_id = new.org_id and j.brand_id = new.brand_id),
    (select j.plan_post_id from public.carousel_jobs j where j.id = new.carousel_job_id and j.org_id = new.org_id and j.brand_id = new.brand_id),
    (select j.plan_post_id from public.video_jobs j where j.id = new.video_job_id and j.org_id = new.org_id and j.brand_id = new.brand_id));
  return new;
end;
$$;

revoke all on function private.plan_post_begun(uuid), private.calendar_rows(jsonb), private.plan_calendar(uuid),
  private.sync_plan_posts(), private.link_job_to_plan(), private.link_item_to_plan() from public, anon, authenticated;

-- ------------------------------------------------------------------------------
-- 5. Plans and posts made before this. Places in the list are kept exactly, because the old links point at them.
--    "Last changed" times are left alone: nothing about these rows changed for the people who made them.
-- ------------------------------------------------------------------------------
alter table public.strategies disable trigger trg_strategies_updated_at;
alter table public.studio_jobs disable trigger trg_studio_jobs_updated_at;
alter table public.carousel_jobs disable trigger trg_carousel_jobs_updated_at;
alter table public.video_jobs disable trigger trg_video_jobs_updated_at;
alter table public.content_items disable trigger trg_content_items_updated_at;

insert into public.plan_posts (org_id, brand_id, strategy_id, position, title, platform, content_type, scheduled_date, hook, pillar)
select s.org_id, s.brand_id, s.id, r.ord - 1, r.title, r.platform, r.content_type, r.scheduled_date, r.hook, r.pillar
from public.strategies s cross join lateral private.calendar_rows(s.content_calendar) r;
update public.strategies s set content_calendar = private.plan_calendar(s.id) where jsonb_array_length(s.content_calendar) > 0;

-- The title is the better clue where a calendar was regenerated after the post was made.
update public.studio_jobs j set plan_post_id = (
  select p.id from public.plan_posts p
  where p.strategy_id = (j.source_ref->>'strategy_id')::uuid and p.org_id = j.org_id and p.brand_id = j.brand_id
    and (p.title = j.topic or p.position = coalesce((j.source_ref->>'calendar_index')::int, 0))
  order by (p.title = j.topic) desc, p.position limit 1)
where j.source_ref ? 'strategy_id';
update public.carousel_jobs j set plan_post_id = (
  select p.id from public.plan_posts p
  where p.strategy_id = (j.source_ref->>'strategy_id')::uuid and p.org_id = j.org_id and p.brand_id = j.brand_id
    and (p.title = j.topic or p.position = coalesce((j.source_ref->>'calendar_index')::int, 0))
  order by (p.title = j.topic) desc, p.position limit 1)
where j.source_ref ? 'strategy_id';
-- A video kept only the title: the newest plan of its brand that had it.
update public.video_jobs j set plan_post_id = (
  select p.id from public.plan_posts p join public.strategies s on s.id = p.strategy_id
  where p.org_id = j.org_id and p.brand_id = j.brand_id and p.title = j.topic and s.created_at <= j.created_at
  order by s.created_at desc, p.position limit 1);
update public.content_items c set plan_post_id = coalesce(
  (select j.plan_post_id from public.studio_jobs j where j.id = c.studio_job_id and j.org_id = c.org_id),
  (select j.plan_post_id from public.carousel_jobs j where j.id = c.carousel_job_id and j.org_id = c.org_id),
  (select j.plan_post_id from public.video_jobs j where j.id = c.video_job_id and j.org_id = c.org_id))
where c.studio_job_id is not null or c.carousel_job_id is not null or c.video_job_id is not null;

alter table public.strategies enable trigger trg_strategies_updated_at;
alter table public.studio_jobs enable trigger trg_studio_jobs_updated_at;
alter table public.carousel_jobs enable trigger trg_carousel_jobs_updated_at;
alter table public.video_jobs enable trigger trg_video_jobs_updated_at;
alter table public.content_items enable trigger trg_content_items_updated_at;

create trigger trg_strategies_sync_posts after insert or update of content_calendar on public.strategies
  for each row execute function private.sync_plan_posts();
create trigger trg_studio_jobs_link_plan before insert on public.studio_jobs
  for each row execute function private.link_job_to_plan();
create trigger trg_carousel_jobs_link_plan before insert on public.carousel_jobs
  for each row execute function private.link_job_to_plan();
create trigger trg_video_jobs_link_plan before insert on public.video_jobs
  for each row execute function private.link_job_to_plan();
create trigger trg_content_items_link_plan before insert on public.content_items
  for each row execute function private.link_item_to_plan();

-- ------------------------------------------------------------------------------
-- 6. Who may approve a plan
-- ------------------------------------------------------------------------------

-- True when this plan has to be approved by someone other than p_user: the workspace asks for a second person, p_user
-- made the plan, and another owner or admin can do it. A person alone is never stuck.
create function private.plan_needs_other(p_strategy uuid, p_user uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.strategies s
    where s.id = p_strategy and s.created_by = p_user and private.maker_checker_on(s.org_id)
      and exists (select 1 from public.memberships m
                   where m.org_id = s.org_id and m.status = 'active' and m.role in ('owner', 'admin') and m.user_id <> p_user));
$$;
revoke all on function private.plan_needs_other(uuid, uuid) from public, anon, authenticated;

-- For the screens: may the caller approve this plan?
create function public.can_approve_strategy(p_strategy uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.strategies s
                  where s.id = p_strategy and private.is_member(s.org_id) and private.feature_level(s.org_id, 'strategy') >= 2)
     and not private.plan_needs_other(p_strategy, (select auth.uid()));
$$;
revoke all on function public.can_approve_strategy(uuid) from public, anon;
grant execute on function public.can_approve_strategy(uuid) to authenticated;

create or replace function public.approve_strategy(p_strategy uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_org uuid;
  v_brand uuid;
  v_status text;
begin
  select s.org_id, s.brand_id, s.status into v_org, v_brand, v_status from public.strategies s where s.id = p_strategy;
  if v_org is null or not private.is_member(v_org) or private.feature_level(v_org, 'strategy') < 2 then
    raise exception 'You do not have access to approve this strategy.' using errcode = '42501';
  end if;
  if v_status not in ('completed', 'approved') then
    raise exception 'Only a finished strategy can be approved.' using errcode = 'P0001';
  end if;
  if v_status = 'completed' and private.plan_needs_other(p_strategy, (select auth.uid())) then
    raise exception 'You made this plan, so someone else has to approve it. Ask another owner or admin.' using errcode = '42501';
  end if;

  -- serialize approvals for this brand
  perform 1 from public.strategies s where s.brand_id = v_brand for update;
  update public.strategies set status = 'completed', approved_at = null where brand_id = v_brand and status = 'approved' and id <> p_strategy;
  update public.strategies set status = 'approved', approved_at = coalesce(approved_at, now()) where id = p_strategy;
end;
$$;
