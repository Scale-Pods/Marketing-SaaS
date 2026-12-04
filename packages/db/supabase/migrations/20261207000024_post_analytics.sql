-- ==============================================================================
-- Migration: 20261207000024_post_analytics.sql
-- Phase:     P09 sections 1 and 2 (analytics sync), database part
-- Adds:      post_analytics, analytics_sync_state, the history_days plan limit,
--            claim_due_analytics / finish_analytics_sync (server only) and
--            request_analytics_refresh (the "Refresh now" button).
-- Rules
--  * Numbers are written by the server only. Browsers read.
--  * A member needs View on `analytics` to see them, and sees only as far back as
--    the workspace's plan allows (Starter 90 days, Pro 1 year, Agency 2 years).
--  * A channel is synced by one worker at a time, every 12 hours; a failed run
--    retries in an hour and a run that died is taken up again after 10 minutes.
--  * "Refresh now" needs Edit on `analytics` and works once per 15 minutes per channel.
-- ==============================================================================

insert into public.plan_limits (plan_id, key, value) values
  ('trial', 'history_days', 365), ('starter', 'history_days', 90), ('pro', 'history_days', 365),
  ('agency', 'history_days', 730), ('enterprise', 'history_days', -1);

create table public.post_analytics (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  brand_id uuid not null references public.brands(id) on delete cascade,
  social_account_id uuid not null references public.social_accounts(id) on delete cascade,
  scheduled_post_id uuid not null references public.scheduled_posts(id) on delete cascade,
  provider_post_id text not null check (length(provider_post_id) between 1 and 300),
  platform text not null check (length(platform) between 1 and 40),
  published_at timestamptz not null,
  -- null = the platform did not report it (never shown as zero in exports)
  impressions bigint check (impressions >= 0),
  reach bigint check (reach >= 0),
  likes bigint check (likes >= 0),
  comments bigint check (comments >= 0),
  shares bigint check (shares >= 0),
  saves bigint check (saves >= 0),
  video_views bigint check (video_views >= 0),
  clicks bigint check (clicks >= 0),
  engagement bigint not null default 0 check (engagement >= 0),
  engagement_rate numeric(12, 4) check (engagement_rate >= 0),
  fetched_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, provider_post_id)
);
create index idx_post_analytics_org_brand_time on public.post_analytics (org_id, brand_id, published_at desc);
create index idx_post_analytics_account on public.post_analytics (social_account_id);
create index idx_post_analytics_post on public.post_analytics (scheduled_post_id);

create table public.analytics_sync_state (
  social_account_id uuid primary key references public.social_accounts(id) on delete cascade,
  org_id uuid not null references public.organizations(id) on delete cascade,
  brand_id uuid not null references public.brands(id) on delete cascade,
  status text not null default 'idle' check (status in ('idle', 'running', 'ok', 'failed')),
  last_started_at timestamptz,
  last_synced_at timestamptz,
  next_sync_at timestamptz not null default now(),
  requested_at timestamptz,
  posts_synced int not null default 0 check (posts_synced >= 0),
  last_error text check (last_error is null or length(last_error) <= 1000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index idx_analytics_sync_state_org on public.analytics_sync_state (org_id, brand_id);
create index idx_analytics_sync_state_due on public.analytics_sync_state (next_sync_at) where status <> 'running';

-- Numbers belong to a post that really went out, in the same workspace, brand and channel.
create or replace function private.check_analytics_post()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.scheduled_posts p
    where p.id = new.scheduled_post_id and p.org_id = new.org_id and p.brand_id = new.brand_id
      and p.social_account_id = new.social_account_id and p.status = 'published'
  ) then
    raise exception 'Numbers can only be saved for a published post of the same channel.' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

create or replace function private.check_analytics_account()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.social_accounts a
    where a.id = new.social_account_id and a.org_id = new.org_id and a.brand_id = new.brand_id
  ) then
    raise exception 'That account does not belong to this brand.' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

create trigger trg_post_analytics_post before insert or update of scheduled_post_id, social_account_id, brand_id on public.post_analytics
  for each row execute function private.check_analytics_post();
create trigger trg_post_analytics_immutable_org before update on public.post_analytics
  for each row execute function private.prevent_org_id_change();
create trigger trg_post_analytics_immutable_brand before update on public.post_analytics
  for each row execute function private.prevent_brand_id_change();
create trigger trg_post_analytics_updated_at before update on public.post_analytics
  for each row execute function private.set_updated_at();
create trigger trg_analytics_sync_state_account before insert or update of social_account_id, brand_id on public.analytics_sync_state
  for each row execute function private.check_analytics_account();
create trigger trg_analytics_sync_state_immutable_org before update on public.analytics_sync_state
  for each row execute function private.prevent_org_id_change();
create trigger trg_analytics_sync_state_updated_at before update on public.analytics_sync_state
  for each row execute function private.set_updated_at();

revoke all on function private.check_analytics_post() from public, anon, authenticated;
revoke all on function private.check_analytics_account() from public, anon, authenticated;

-- ------------------------------------------------------------------------------
-- RLS
-- ------------------------------------------------------------------------------
alter table public.post_analytics enable row level security;
alter table public.analytics_sync_state enable row level security;

create policy post_analytics_select on public.post_analytics for select to authenticated
  using (
    private.is_member(org_id)
    and private.feature_level(org_id, 'analytics') >= 1
    and (
      private.limit_for(org_id, 'history_days') = -1
      or published_at >= now() - make_interval(days => greatest(coalesce(private.limit_for(org_id, 'history_days'), 90), 0))
    )
  );
create policy post_analytics_insert on public.post_analytics for insert to authenticated with check (false);
create policy post_analytics_update on public.post_analytics for update to authenticated using (false);
create policy post_analytics_delete on public.post_analytics for delete to authenticated using (false);

create policy analytics_sync_state_select on public.analytics_sync_state for select to authenticated
  using (private.is_member(org_id) and private.feature_level(org_id, 'analytics') >= 1);
create policy analytics_sync_state_insert on public.analytics_sync_state for insert to authenticated with check (false);
create policy analytics_sync_state_update on public.analytics_sync_state for update to authenticated using (false);
create policy analytics_sync_state_delete on public.analytics_sync_state for delete to authenticated using (false);

revoke all on public.post_analytics, public.analytics_sync_state from public, anon, authenticated;
grant select on public.post_analytics, public.analytics_sync_state to authenticated;

-- ------------------------------------------------------------------------------
-- Engine (service role only)
-- ------------------------------------------------------------------------------
create or replace function public.claim_due_analytics(p_limit int default 20)
returns table (social_account_id uuid, org_id uuid, brand_id uuid)
language sql
security definer
set search_path = ''
as $$
  -- a run that died: say so, and make it due again
  update public.analytics_sync_state s
     set status = 'failed', last_error = 'The last update stopped before it finished.', next_sync_at = now()
   where s.status = 'running' and s.last_started_at < now() - interval '10 minutes';

  -- channels that have just had their first post
  insert into public.analytics_sync_state (social_account_id, org_id, brand_id)
  select a.id, a.org_id, a.brand_id
    from public.social_accounts a
    join public.organizations o on o.id = a.org_id and o.status = 'active'
   where a.status = 'active'
     and exists (select 1 from public.scheduled_posts p where p.social_account_id = a.id and p.org_id = a.org_id and p.status = 'published')
  on conflict do nothing;

  update public.analytics_sync_state t
     set status = 'running', last_started_at = now()
   where t.social_account_id in (
     select s.social_account_id
       from public.analytics_sync_state s
       join public.social_accounts a on a.id = s.social_account_id and a.status = 'active'
       join public.organizations o on o.id = s.org_id and o.status = 'active'
      where s.status <> 'running' and s.next_sync_at <= now()
      order by s.next_sync_at
      for update of s skip locked
      limit least(greatest(coalesce(p_limit, 20), 1), 100)
   )
  returning t.social_account_id, t.org_id, t.brand_id;
$$;

create or replace function public.finish_analytics_sync(p_account uuid, p_ok boolean, p_posts int, p_error text)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.analytics_sync_state s
     set status = case when p_ok then 'ok' else 'failed' end,
         last_synced_at = case when p_ok then now() else s.last_synced_at end,
         next_sync_at = now() + case when p_ok then interval '12 hours' else interval '1 hour' end,
         posts_synced = greatest(coalesce(p_posts, 0), 0),
         last_error = case when p_ok then null else left(coalesce(nullif(btrim(p_error), ''), 'The update did not finish.'), 1000) end
   where s.social_account_id = p_account and s.status = 'running';
$$;

-- ------------------------------------------------------------------------------
-- "Refresh now" (signed-in users)
-- ------------------------------------------------------------------------------
create or replace function public.request_analytics_refresh(p_brand uuid)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_org uuid;
  v_accounts uuid[];
  v_count int;
  v_wait int;
begin
  select b.org_id into v_org from public.brands b where b.id = p_brand;
  if v_org is null or not private.is_member(v_org) then
    raise exception 'That brand was not found.' using errcode = '42501';
  end if;
  if private.feature_level(v_org, 'analytics') < 2 then
    raise exception 'You need edit access to analytics to refresh the numbers.' using errcode = '42501';
  end if;

  select array_agg(a.id) into v_accounts
    from public.social_accounts a
   where a.org_id = v_org and a.brand_id = p_brand and a.status = 'active'
     and exists (select 1 from public.scheduled_posts p where p.social_account_id = a.id and p.org_id = v_org and p.status = 'published');
  if v_accounts is null then
    raise exception 'There is nothing to refresh yet. Numbers appear after a post is published on a connected channel.' using errcode = 'P0001';
  end if;

  insert into public.analytics_sync_state (social_account_id, org_id, brand_id)
  select u, v_org, p_brand from unnest(v_accounts) u
  on conflict do nothing;

  update public.analytics_sync_state s
     set next_sync_at = now(), requested_at = now()
   where s.social_account_id = any (v_accounts) and s.org_id = v_org and s.status <> 'running'
     and (s.requested_at is null or s.requested_at <= now() - interval '15 minutes');
  get diagnostics v_count = row_count;

  if v_count = 0 and not exists (select 1 from public.analytics_sync_state s where s.social_account_id = any (v_accounts) and s.status = 'running') then
    select greatest(1, ceil(extract(epoch from (min(s.requested_at) + interval '15 minutes' - now())) / 60))::int into v_wait
      from public.analytics_sync_state s where s.social_account_id = any (v_accounts);
    raise exception 'These numbers were refreshed recently. Try again in % minute(s).', coalesce(v_wait, 15) using errcode = 'P0001';
  end if;
  return v_count;
end;
$$;

alter function public.claim_due_analytics(int) owner to postgres;
alter function public.finish_analytics_sync(uuid, boolean, int, text) owner to postgres;
alter function public.request_analytics_refresh(uuid) owner to postgres;
revoke all on function public.claim_due_analytics(int) from public, anon, authenticated;
revoke all on function public.finish_analytics_sync(uuid, boolean, int, text) from public, anon, authenticated;
revoke all on function public.request_analytics_refresh(uuid) from public, anon;
grant execute on function public.claim_due_analytics(int) to service_role;
grant execute on function public.finish_analytics_sync(uuid, boolean, int, text) to service_role;
grant execute on function public.request_analytics_refresh(uuid) to authenticated;
