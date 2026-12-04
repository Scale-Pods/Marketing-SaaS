-- ==============================================================================
-- Migration: 20261208000025_comment_automations.sql
-- Phase:     P09 sections 4 to 8 (comment-to-DM and leads), database part
-- Adds:      comment_automations, leads, automation_events, the engine functions
--            (server only), retry_lead and request_comment_sync (signed-in users),
--            and a trigger that pauses automations when a channel breaks.
-- Rules
--  * `leads` access covers automations and leads: View to see, Edit to change.
--  * The plan's `automations` number counts the automations switched on.
--  * One message per comment: automation_events is the claim. It holds no personal
--    data, so deleting a lead never causes the person to be messaged again.
--  * A message is sent only for a claimed lead, and marked sent only afterwards.
--    A send that died is failed (never repeated by itself): it may have gone out.
--  * Private replies are only possible within 7 days of the comment.
--  * Leads are personal data and are deleted after 12 months.
-- Not here yet: the follow gate.
-- ==============================================================================

create table public.comment_automations (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  brand_id uuid not null references public.brands(id) on delete cascade,
  social_account_id uuid not null references public.social_accounts(id) on delete cascade,
  scheduled_post_id uuid not null references public.scheduled_posts(id) on delete cascade,
  provider_post_id text not null,
  keywords text[] not null check (cardinality(keywords) between 1 and 20),
  close_matches boolean not null default true,
  message text not null check (length(btrim(message)) between 1 and 900),
  link_url text check (link_url is null or (link_url ~ '^https://[^[:space:]]+$' and length(link_url) <= 500)),
  public_reply text check (public_reply is null or length(btrim(public_reply)) between 1 and 300),
  enabled boolean not null default true,
  -- server owned
  paused_reason text,
  sync_requested_at timestamptz,
  sync_started_at timestamptz,
  synced_at timestamptz,
  sync_error text check (sync_error is null or length(sync_error) <= 1000),
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, scheduled_post_id),
  -- what is actually sent (text, new line, link) must fit in one private message
  constraint comment_automations_dm_length check (length(btrim(message)) + coalesce(length(link_url) + 1, 0) <= 1000)
);
create index idx_comment_automations_org_brand on public.comment_automations (org_id, brand_id);
create index idx_comment_automations_account_post on public.comment_automations (social_account_id, provider_post_id);

create table public.leads (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  brand_id uuid not null references public.brands(id) on delete cascade,
  social_account_id uuid not null references public.social_accounts(id) on delete cascade,
  automation_id uuid references public.comment_automations(id) on delete set null,
  scheduled_post_id uuid references public.scheduled_posts(id) on delete set null,
  provider_post_id text not null,
  provider_comment_id text not null check (length(provider_comment_id) between 1 and 300),
  commenter_id text not null check (length(commenter_id) <= 300),
  commenter_username text not null check (length(commenter_username) <= 200),
  comment_text text not null check (length(comment_text) <= 2000),
  matched_keyword text not null check (length(matched_keyword) <= 100),
  commented_at timestamptz not null,
  dm_status text not null default 'pending' check (dm_status in ('pending', 'sending', 'sent', 'failed', 'expired')),
  dm_error text check (dm_error is null or length(dm_error) <= 1000),
  dm_sent_at timestamptz,
  dm_message_id text,
  public_reply_status text not null default 'none' check (public_reply_status in ('none', 'sent', 'failed')),
  public_reply_id text,
  attempts int not null default 0 check (attempts >= 0),
  next_attempt_at timestamptz not null default now(),
  claimed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, provider_comment_id)
);
create index idx_leads_org_brand_time on public.leads (org_id, brand_id, commented_at desc);
create index idx_leads_due on public.leads (next_attempt_at) where dm_status = 'pending';
create index idx_leads_automation on public.leads (automation_id);

create table public.automation_events (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  brand_id uuid not null references public.brands(id) on delete cascade,
  social_account_id uuid not null references public.social_accounts(id) on delete cascade,
  provider_comment_id text not null check (length(provider_comment_id) between 1 and 300),
  created_at timestamptz not null default now(),
  unique (org_id, provider_comment_id)
);
create index idx_automation_events_account on public.automation_events (social_account_id);

-- ------------------------------------------------------------------------------
-- Rules on automations
-- ------------------------------------------------------------------------------
-- The post decides the brand, channel and platform post id; the browser cannot.
create or replace function private.prepare_comment_automation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_post record;
  v_limit int;
  v_count int;
begin
  if tg_op = 'INSERT' then
    select p.brand_id, p.social_account_id, p.provider_post_id, p.status, a.platform into v_post
      from public.scheduled_posts p
      join public.social_accounts a on a.id = p.social_account_id and a.org_id = p.org_id
     where p.id = new.scheduled_post_id and p.org_id = new.org_id;
    if not found or v_post.status <> 'published' or v_post.provider_post_id is null then
      raise exception 'Pick a post that has been published.' using errcode = 'P0001';
    end if;
    if v_post.platform <> 'instagram' then
      raise exception 'Comment automations work on Instagram posts only.' using errcode = 'P0001';
    end if;
    new.brand_id := v_post.brand_id;
    new.social_account_id := v_post.social_account_id;
    new.provider_post_id := v_post.provider_post_id;
  end if;

  if exists (select 1 from unnest(new.keywords) k where k is null or length(btrim(k)) not between 1 and 50) then
    raise exception 'Each keyword needs 1 to 50 characters.' using errcode = 'P0001';
  end if;

  if new.enabled and (tg_op = 'INSERT' or not old.enabled) then
    perform 1 from public.organizations o where o.id = new.org_id for update;
    v_limit := private.limit_for(new.org_id, 'automations');
    if v_limit is not null and v_limit <> -1 then
      select count(*) into v_count from public.comment_automations c
       where c.org_id = new.org_id and c.enabled and c.id <> new.id;
      if v_count >= v_limit then
        raise exception 'Plan limit reached: your plan allows % comment automation(s) switched on. Switch one off or upgrade.', v_limit
          using errcode = 'P0001';
      end if;
    end if;
  end if;
  return new;
end;
$$;

create trigger trg_comment_automations_prepare before insert or update of keywords, enabled on public.comment_automations
  for each row execute function private.prepare_comment_automation();
create trigger trg_comment_automations_immutable_org before update on public.comment_automations
  for each row execute function private.prevent_org_id_change();
create trigger trg_comment_automations_immutable_brand before update on public.comment_automations
  for each row execute function private.prevent_brand_id_change();
create trigger trg_comment_automations_updated_at before update on public.comment_automations
  for each row execute function private.set_updated_at();
create trigger trg_leads_immutable_org before update on public.leads
  for each row execute function private.prevent_org_id_change();
create trigger trg_leads_updated_at before update on public.leads
  for each row execute function private.set_updated_at();
create trigger trg_automation_events_immutable_org before update on public.automation_events
  for each row execute function private.prevent_org_id_change();

-- A broken channel pauses its automations and tells owners and admins; reconnecting resumes them.
create or replace function private.pause_automations_for_account()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid;
  v_on int;
begin
  if new.status = 'active' then
    update public.comment_automations set paused_reason = null where social_account_id = new.id and org_id = new.org_id;
    return null;
  end if;
  if old.status <> 'active' then
    return null;
  end if;
  update public.comment_automations
     set paused_reason = 'Reconnect this channel to start sending again.'
   where social_account_id = new.id and org_id = new.org_id;
  select count(*) into v_on from public.comment_automations where social_account_id = new.id and org_id = new.org_id and enabled;
  if v_on > 0 then
    for v_user in select m.user_id from public.memberships m where m.org_id = new.org_id and m.status = 'active' and m.role in ('owner', 'admin') loop
      perform private.notify_user(new.org_id, v_user, 'channel_needs_reconnect',
        'Comment automations paused: ' || new.display_name,
        'Reconnect the channel and they start sending again.', '/automations');
    end loop;
  end if;
  return null;
end;
$$;

create trigger trg_social_accounts_zz_pause_automations after update of status on public.social_accounts
  for each row when (old.status is distinct from new.status)
  execute function private.pause_automations_for_account();

revoke all on function private.prepare_comment_automation() from public, anon, authenticated;
revoke all on function private.pause_automations_for_account() from public, anon, authenticated;

-- ------------------------------------------------------------------------------
-- RLS and column access
-- ------------------------------------------------------------------------------
alter table public.comment_automations enable row level security;
alter table public.leads enable row level security;
alter table public.automation_events enable row level security;

create policy comment_automations_select on public.comment_automations for select to authenticated
  using (private.is_member(org_id) and private.feature_level(org_id, 'leads') >= 1);
create policy comment_automations_insert on public.comment_automations for insert to authenticated
  with check (private.is_member(org_id) and private.feature_level(org_id, 'leads') >= 2);
create policy comment_automations_update on public.comment_automations for update to authenticated
  using (private.is_member(org_id) and private.feature_level(org_id, 'leads') >= 2)
  with check (private.is_member(org_id) and private.feature_level(org_id, 'leads') >= 2);
create policy comment_automations_delete on public.comment_automations for delete to authenticated
  using (private.is_member(org_id) and private.feature_level(org_id, 'leads') >= 2);

create policy leads_select on public.leads for select to authenticated
  using (private.is_member(org_id) and private.feature_level(org_id, 'leads') >= 1);
create policy leads_insert on public.leads for insert to authenticated with check (false);
create policy leads_update on public.leads for update to authenticated using (false);
create policy leads_delete on public.leads for delete to authenticated using (false);

create policy automation_events_select on public.automation_events for select to authenticated
  using (private.is_member(org_id) and private.feature_level(org_id, 'leads') >= 1);
create policy automation_events_insert on public.automation_events for insert to authenticated with check (false);
create policy automation_events_update on public.automation_events for update to authenticated using (false);
create policy automation_events_delete on public.automation_events for delete to authenticated using (false);

revoke all on public.comment_automations, public.leads, public.automation_events from public, anon, authenticated;
grant select on public.comment_automations, public.leads, public.automation_events to authenticated;
grant delete on public.comment_automations to authenticated;
grant insert (org_id, scheduled_post_id, keywords, close_matches, message, link_url, public_reply, enabled) on public.comment_automations to authenticated;
grant update (keywords, close_matches, message, link_url, public_reply, enabled) on public.comment_automations to authenticated;

-- ------------------------------------------------------------------------------
-- Engine (service role only)
-- ------------------------------------------------------------------------------
-- A matching comment becomes one lead, once. Returns null when it was seen before or the automation is off.
create or replace function public.record_comment(
  p_automation uuid, p_comment_id text, p_commenter_id text, p_username text, p_text text, p_keyword text, p_commented_at timestamptz)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_auto record;
  v_event uuid;
  v_lead uuid;
  v_at timestamptz := least(coalesce(p_commented_at, now()), now());
begin
  select c.* into v_auto from public.comment_automations c
    join public.organizations o on o.id = c.org_id and o.status = 'active'
   where c.id = p_automation and c.enabled;
  if not found then return null; end if;

  insert into public.automation_events (org_id, brand_id, social_account_id, provider_comment_id)
  values (v_auto.org_id, v_auto.brand_id, v_auto.social_account_id, p_comment_id)
  on conflict (org_id, provider_comment_id) do nothing
  returning id into v_event;
  if v_event is null then return null; end if;

  insert into public.leads (org_id, brand_id, social_account_id, automation_id, scheduled_post_id, provider_post_id,
                            provider_comment_id, commenter_id, commenter_username, comment_text, matched_keyword, commented_at, dm_status)
  values (v_auto.org_id, v_auto.brand_id, v_auto.social_account_id, v_auto.id, v_auto.scheduled_post_id, v_auto.provider_post_id,
          p_comment_id, left(coalesce(p_commenter_id, ''), 300), left(coalesce(p_username, ''), 200), left(coalesce(p_text, ''), 2000),
          left(p_keyword, 100), v_at, case when v_at < now() - interval '7 days' then 'expired' else 'pending' end)
  returning id into v_lead;
  return v_lead;
end;
$$;

create or replace function public.claim_pending_leads(p_limit int default 20)
returns table (lead_id uuid, org_id uuid)
language sql
security definer
set search_path = ''
as $$
  -- a send that died: it may have gone out, so a person decides
  update public.leads l
     set dm_status = 'failed', dm_error = 'We could not confirm this message was sent. Check the inbox before you retry.'
   where l.dm_status = 'sending' and l.claimed_at < now() - interval '10 minutes';

  update public.leads l set dm_status = 'expired'
   where l.dm_status = 'pending' and l.commented_at < now() - interval '7 days';

  delete from public.leads l where l.created_at < now() - interval '12 months';

  update public.leads t
     set dm_status = 'sending', claimed_at = now()
   where t.id in (
     select l.id
       from public.leads l
       join public.comment_automations c on c.id = l.automation_id and c.enabled and c.paused_reason is null
       join public.social_accounts a on a.id = l.social_account_id and a.status = 'active'
       join public.organizations o on o.id = l.org_id and o.status = 'active'
      where l.dm_status = 'pending' and l.next_attempt_at <= now()
      order by l.next_attempt_at
      for update of l skip locked
      limit least(greatest(coalesce(p_limit, 20), 1), 100)
   )
  returning t.id, t.org_id;
$$;

-- 'sent' | 'failed' | 'retry'. Only a claimed (sending) lead can be finished. The third failed try is final.
create or replace function public.finish_lead(p_lead uuid, p_outcome text, p_message_id text, p_error text, p_retry_seconds int)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_error text := left(coalesce(nullif(btrim(p_error), ''), 'The message could not be sent.'), 1000);
begin
  if p_outcome = 'sent' then
    update public.leads set dm_status = 'sent', dm_sent_at = now(), dm_message_id = p_message_id, dm_error = null
     where id = p_lead and dm_status = 'sending';
  elsif p_outcome = 'failed' then
    update public.leads set dm_status = 'failed', attempts = attempts + 1, dm_error = v_error
     where id = p_lead and dm_status = 'sending';
  elsif p_outcome = 'retry' then
    update public.leads
       set dm_status = case when attempts + 1 >= 3 then 'failed' else 'pending' end,
           attempts = attempts + 1,
           dm_error = v_error,
           next_attempt_at = now() + make_interval(secs => greatest(coalesce(p_retry_seconds, 300), 0))
     where id = p_lead and dm_status = 'sending';
  else
    raise exception 'Unknown outcome %', p_outcome using errcode = '22023';
  end if;
end;
$$;

create or replace function public.claim_comment_syncs(p_limit int default 10)
returns table (automation_id uuid, org_id uuid)
language sql
security definer
set search_path = ''
as $$
  update public.comment_automations c
     set sync_error = 'The last sync stopped before it finished.', sync_started_at = null, sync_requested_at = null
   where c.sync_started_at < now() - interval '10 minutes';

  update public.comment_automations t
     set sync_started_at = now()
   where t.id in (
     select c.id
       from public.comment_automations c
       join public.social_accounts a on a.id = c.social_account_id and a.status = 'active'
       join public.organizations o on o.id = c.org_id and o.status = 'active'
      where c.enabled and c.paused_reason is null and c.sync_started_at is null
        and c.sync_requested_at is not null and (c.synced_at is null or c.sync_requested_at > c.synced_at)
      order by c.sync_requested_at
      for update of c skip locked
      limit least(greatest(coalesce(p_limit, 10), 1), 100)
   )
  returning t.id, t.org_id;
$$;

create or replace function public.finish_comment_sync(p_automation uuid, p_error text)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.comment_automations
     set synced_at = case when p_error is null then now() else synced_at end,
         sync_error = left(p_error, 1000),
         sync_started_at = null,
         sync_requested_at = case when p_error is null then sync_requested_at else null end
   where id = p_automation and sync_started_at is not null;
$$;

-- ------------------------------------------------------------------------------
-- Signed-in users
-- ------------------------------------------------------------------------------
create or replace function public.retry_lead(p_lead uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_lead record;
begin
  select l.org_id, l.dm_status, l.commented_at into v_lead from public.leads l where l.id = p_lead for update;
  if not found or not private.is_member(v_lead.org_id) then
    raise exception 'That lead was not found.' using errcode = '42501';
  end if;
  if private.feature_level(v_lead.org_id, 'leads') < 2 then
    raise exception 'You need edit access to leads to retry a message.' using errcode = '42501';
  end if;
  if v_lead.dm_status <> 'failed' then
    raise exception 'Only a failed message can be retried.' using errcode = 'P0001';
  end if;
  if v_lead.commented_at < now() - interval '7 days' then
    raise exception 'It is more than 7 days since the comment, so a private message is no longer allowed.' using errcode = 'P0001';
  end if;
  update public.leads set dm_status = 'pending', attempts = 0, dm_error = null, next_attempt_at = now() where id = p_lead;
end;
$$;

create or replace function public.request_comment_sync(p_brand uuid)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_org uuid;
  v_total int;
  v_count int;
begin
  select b.org_id into v_org from public.brands b where b.id = p_brand;
  if v_org is null or not private.is_member(v_org) then
    raise exception 'That brand was not found.' using errcode = '42501';
  end if;
  if private.feature_level(v_org, 'leads') < 2 then
    raise exception 'You need edit access to leads to sync comments.' using errcode = '42501';
  end if;

  select count(*) into v_total
    from public.comment_automations c
    join public.social_accounts a on a.id = c.social_account_id and a.status = 'active'
   where c.org_id = v_org and c.brand_id = p_brand and c.enabled and c.paused_reason is null;
  if v_total = 0 then
    raise exception 'Switch on an automation first. Comments are only read for posts that have one.' using errcode = 'P0001';
  end if;

  update public.comment_automations c
     set sync_requested_at = now()
   where c.org_id = v_org and c.brand_id = p_brand and c.enabled and c.paused_reason is null and c.sync_started_at is null
     and (c.sync_requested_at is null or c.sync_requested_at <= now() - interval '5 minutes')
     and exists (select 1 from public.social_accounts a where a.id = c.social_account_id and a.status = 'active');
  get diagnostics v_count = row_count;
  if v_count = 0 then
    raise exception 'Comments were synced recently. Try again in a few minutes.' using errcode = 'P0001';
  end if;
  return v_count;
end;
$$;

alter function public.record_comment(uuid, text, text, text, text, text, timestamptz) owner to postgres;
alter function public.claim_pending_leads(int) owner to postgres;
alter function public.finish_lead(uuid, text, text, text, int) owner to postgres;
alter function public.claim_comment_syncs(int) owner to postgres;
alter function public.finish_comment_sync(uuid, text) owner to postgres;
alter function public.retry_lead(uuid) owner to postgres;
alter function public.request_comment_sync(uuid) owner to postgres;
revoke all on function public.record_comment(uuid, text, text, text, text, text, timestamptz) from public, anon, authenticated;
revoke all on function public.claim_pending_leads(int) from public, anon, authenticated;
revoke all on function public.finish_lead(uuid, text, text, text, int) from public, anon, authenticated;
revoke all on function public.claim_comment_syncs(int) from public, anon, authenticated;
revoke all on function public.finish_comment_sync(uuid, text) from public, anon, authenticated;
revoke all on function public.retry_lead(uuid) from public, anon;
revoke all on function public.request_comment_sync(uuid) from public, anon;
grant execute on function public.record_comment(uuid, text, text, text, text, text, timestamptz) to service_role;
grant execute on function public.claim_pending_leads(int) to service_role;
grant execute on function public.finish_lead(uuid, text, text, text, int) to service_role;
grant execute on function public.claim_comment_syncs(int) to service_role;
grant execute on function public.finish_comment_sync(uuid, text) to service_role;
grant execute on function public.retry_lead(uuid) to authenticated;
grant execute on function public.request_comment_sync(uuid) to authenticated;
