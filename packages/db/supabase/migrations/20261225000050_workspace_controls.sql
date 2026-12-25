-- ==============================================================================
-- Migration: 20261225000050_workspace_controls.sql
-- Purpose:   What the Settings screen needs.
--
--   * Two switches an owner or admin can turn off and on for their workspace:
--       ai_paused          nothing new spends credits (checked where credits are reserved).
--       publishing_paused  nothing leaves the workspace: a post that falls due is marked failed with the reason (never
--                          sent late without anyone asking), private messages to commenters wait, and nothing new is
--                          sent to a website.
--   * A renamed workspace is written to the audit log.
--   * Comment automations can watch a post that is already on Instagram and was not published from here.
-- ==============================================================================
alter table public.organizations
  add column ai_paused boolean not null default false,
  add column publishing_paused boolean not null default false;
-- no update grant for these two: only set_workspace_pause changes them

-- The column grant made in the first migration never narrowed anything: the table-wide grant every new table gets was
-- still there. Narrow it now, so an owner or admin writes only what a screen lets them change, and the two switches
-- above only through set_workspace_pause.
revoke insert, update, delete, truncate, references, trigger on public.organizations from anon, authenticated;
grant update (name, status, onboarding_state, updated_at) on public.organizations to authenticated;

alter table public.organizations
  add constraint organizations_name_length check (char_length(name) <= 200) not valid;

create function public.set_workspace_pause(p_org uuid, p_what text, p_paused boolean) returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_slug text;
begin
  if (select auth.uid()) is null or not private.has_role(p_org, array['owner', 'admin']::public.org_role[]) then
    raise exception 'Only an owner or admin can pause or resume this workspace.' using errcode = '42501';
  end if;
  if p_paused is null or (p_what is distinct from 'ai' and p_what is distinct from 'publishing') then
    raise exception 'Unknown switch.' using errcode = '22023';
  end if;

  if p_what = 'ai' then
    update public.organizations o set ai_paused = p_paused where o.id = p_org and o.ai_paused <> p_paused returning o.slug into v_slug;
  else
    update public.organizations o set publishing_paused = p_paused where o.id = p_org and o.publishing_paused <> p_paused returning o.slug into v_slug;
  end if;
  if v_slug is null then
    return;
  end if;

  insert into public.audit_log (org_id, org_slug, actor_id, action, target_type, target_id, metadata)
  values (p_org, v_slug, (select auth.uid()),
          'workspace.' || p_what || case when p_paused then '_paused' else '_resumed' end, 'organization', p_org::text, '{}'::jsonb);
end;
$$;
alter function public.set_workspace_pause(uuid, text, boolean) owner to postgres;
revoke all on function public.set_workspace_pause(uuid, text, boolean) from public, anon;
grant execute on function public.set_workspace_pause(uuid, text, boolean) to authenticated;

create function private.audit_workspace_rename() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.audit_log (org_id, org_slug, actor_id, action, target_type, target_id, metadata)
  values (new.id, new.slug, (select auth.uid()), 'workspace.renamed', 'organization', new.id::text,
          jsonb_build_object('from', old.name, 'to', new.name));
  return null;
end;
$$;
alter function private.audit_workspace_rename() owner to postgres;
revoke all on function private.audit_workspace_rename() from public, anon, authenticated;
create trigger trg_audit_workspace_rename after update of name on public.organizations
  for each row when (old.name is distinct from new.name)
  execute function private.audit_workspace_rename();

-- ------------------------------------------------------------------------------
-- AI spending paused. Same function as P10, with the switch added after the billing hold, so a job that already holds
-- its reservation still finishes and settles.
-- ------------------------------------------------------------------------------
create or replace function public.credits_reserve(
  p_org uuid, p_user uuid, p_job uuid, p_amount int, p_ref text default 'reserve'
) returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_status text;
  v_paused boolean;
  v_balance int;
  v_existing uuid;
  v_cap int;
  v_spent int;
  v_id uuid;
  v_hold text;
begin
  if p_amount is null or p_amount <= 0 then
    raise exception 'INVALID_AMOUNT: reservation must be positive' using errcode = 'P0001';
  end if;
  if p_job is null then
    raise exception 'INVALID_JOB: a reservation needs a job id' using errcode = 'P0001';
  end if;

  -- serialize all credit movements of this org
  select status, ai_paused into v_status, v_paused from public.organizations where id = p_org for update;
  if v_status is null then
    raise exception 'ORG_NOT_FOUND' using errcode = 'P0001';
  end if;
  if v_status <> 'active' then
    raise exception 'ORG_NOT_ACTIVE: this workspace cannot spend credits' using errcode = 'P0001';
  end if;

  -- idempotent: the same job is reserved once
  select id into v_existing from public.credit_ledger
    where org_id = p_org and job_id = p_job and kind = 'reserve';
  if v_existing is not null then
    return v_existing;
  end if;

  v_hold := private.billing_hold(p_org);
  if v_hold is not null then
    raise exception 'BILLING_HOLD: %', v_hold using errcode = 'P0001';
  end if;
  if v_paused then
    raise exception 'AI_PAUSED: AI spending is paused for this workspace' using errcode = 'P0001';
  end if;

  select coalesce(sum(amount), 0) into v_balance from public.credit_ledger where org_id = p_org;
  if v_balance < p_amount then
    raise exception 'INSUFFICIENT_CREDITS: balance % is below the % needed', v_balance, p_amount using errcode = 'P0001';
  end if;

  -- per-member monthly cap
  if p_user is not null then
    select monthly_credit_cap into v_cap from public.memberships
      where org_id = p_org and user_id = p_user and status = 'active';
    if v_cap is not null then
      select coalesce(-sum(amount), 0) into v_spent from public.credit_ledger
        where org_id = p_org and user_id = p_user
          and kind in ('reserve', 'adjust', 'release')
          and created_at >= date_trunc('month', now());
      if v_spent + p_amount > v_cap then
        raise exception 'MEMBER_CAP_REACHED: monthly cap of % credits', v_cap using errcode = 'P0001';
      end if;
    end if;
  end if;

  insert into public.credit_ledger (org_id, user_id, job_id, kind, amount, ref)
  values (p_org, p_user, p_job, 'reserve', -p_amount, p_ref)
  returning id into v_id;
  return v_id;
end;
$$;

-- Scheduled trend checks are not started while AI is paused (they would only fail).
create or replace function public.claim_due_watches(p_limit int default 20)
returns table (job_id uuid, run_id uuid, watch_id uuid, org_id uuid)
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
  s record;
begin
  for r in
    select t.id from public.trend_watches t
     where t.status in ('active', 'budget_paused') and t.next_run_at <= now()
       and not exists (select 1 from public.organizations o where o.id = t.org_id and o.ai_paused)
     order by t.next_run_at
     for update of t skip locked
     limit least(greatest(coalesce(p_limit, 20), 1), 100)
  loop
    select * into s from public.start_watch_run(r.id, 'schedule', null);
    if s.job_id is not null then
      return query select s.job_id, s.run_id, r.id, s.org_id;
    end if;
  end loop;
end;
$$;

-- ------------------------------------------------------------------------------
-- Publishing paused
-- ------------------------------------------------------------------------------
create or replace function public.claim_due_posts(p_limit int default 10)
returns table (id uuid, org_id uuid, brand_id uuid)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  -- due while paused: say so, so nothing goes out later without someone asking for it
  update public.scheduled_posts p
     set status = 'failed', locked_at = null, last_error_code = 'PUBLISHING_PAUSED',
         last_error_message = 'Publishing was paused for this workspace when this post was due, so it was not sent. Turn publishing back on in Settings, then retry or reschedule it.'
   where p.id in (
     select sp.id from public.scheduled_posts sp
       join public.organizations o on o.id = sp.org_id and o.publishing_paused
      where sp.status = 'scheduled' and sp.scheduled_for <= now()
      for update of sp skip locked
   );

  -- say why, instead of leaving a post that may not go out sitting on the schedule
  update public.scheduled_posts p
     set status = 'failed', locked_at = null, last_error_code = 'NOT_APPROVED',
         last_error_message = left(private.publish_block_reason(p.org_id, p.content_item_id, p.brand_id), 1000)
   where p.id in (
     select sp.id from public.scheduled_posts sp
      where sp.status = 'scheduled' and sp.scheduled_for <= now()
        and private.publish_block_reason(sp.org_id, sp.content_item_id, sp.brand_id) is not null
      for update skip locked
   );

  return query
  update public.scheduled_posts p
     set status = 'publishing', locked_at = now(), attempts = p.attempts + 1
   where p.id in (
     select sp.id from public.scheduled_posts sp
      where sp.status = 'scheduled'
        and sp.scheduled_for <= now()
        and exists (select 1 from public.organizations o where o.id = sp.org_id and o.status = 'active' and not o.publishing_paused)
        and private.publish_block_reason(sp.org_id, sp.content_item_id, sp.brand_id) is null
      order by sp.scheduled_for
      for update skip locked
      limit least(greatest(coalesce(p_limit, 10), 1), 100)
   )
  returning p.id, p.org_id, p.brand_id;
end;
$$;

-- Messages wait while publishing is paused, and go out afterwards if still inside the 7 days.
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
       join public.organizations o on o.id = l.org_id and o.status = 'active' and not o.publishing_paused
      where l.dm_status = 'pending' and l.next_attempt_at <= now()
      order by l.next_attempt_at
      for update of l skip locked
      limit least(greatest(coalesce(p_limit, 20), 1), 100)
   )
  returning t.id, t.org_id;
$$;

-- Nothing new goes to a website while paused. Taking a post off still works.
create function private.refuse_blog_send_while_paused() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if ((new.sending_job is not null and (tg_op = 'INSERT' or new.sending_job is distinct from old.sending_job))
      or (new.live is not null and (tg_op = 'INSERT' or new.live is distinct from old.live)))
     and exists (select 1 from public.organizations o where o.id = new.org_id and o.publishing_paused) then
    raise exception 'Publishing is paused for this workspace. An owner or admin can turn it back on in Settings.' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
alter function private.refuse_blog_send_while_paused() owner to postgres;
revoke all on function private.refuse_blog_send_while_paused() from public, anon, authenticated;
create trigger trg_blog_publications_paused before insert or update on public.blog_publications
  for each row execute function private.refuse_blog_send_while_paused();

-- ------------------------------------------------------------------------------
-- Automations on a post that is already on Instagram
-- ------------------------------------------------------------------------------
alter table public.comment_automations
  alter column scheduled_post_id drop not null,
  add column post_url text check (post_url is null or (post_url ~ '^https://www\.instagram\.com/' and length(post_url) <= 500)),
  add column post_caption text check (post_caption is null or length(post_caption) <= 300),
  add constraint comment_automations_post_known check (scheduled_post_id is not null or post_url is not null);
create unique index idx_comment_automations_one_per_post on public.comment_automations (org_id, social_account_id, provider_post_id);

-- The post decides the brand, channel and platform post id; the browser cannot. A post from elsewhere is added by the
-- server only (users have no insert grant on the account or post id columns).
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
  if tg_op = 'INSERT' and new.scheduled_post_id is not null then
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
  elsif tg_op = 'INSERT' then
    select a.brand_id into v_post from public.social_accounts a
     where a.id = new.social_account_id and a.org_id = new.org_id and a.platform = 'instagram' and a.status = 'active';
    if not found then
      raise exception 'Pick a published post first.' using errcode = 'P0001';
    end if;
    if coalesce(btrim(new.provider_post_id), '') = '' or new.post_url is null then
      raise exception 'That post was not found on Instagram.' using errcode = 'P0001';
    end if;
    new.brand_id := v_post.brand_id;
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

-- The server found the post on the connected account: create its automation, or change the one it already has. A post
-- that was published from here is linked to it as usual.
create function public.track_instagram_post(
  p_org uuid, p_user uuid, p_account uuid, p_post_id text, p_url text, p_caption text,
  p_keywords text[], p_close boolean, p_message text, p_link text, p_reply text
) returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_brand uuid;
  v_scheduled uuid;
  v_id uuid;
begin
  select a.brand_id into v_brand from public.social_accounts a
   where a.id = p_account and a.org_id = p_org and a.platform = 'instagram' and a.status = 'active';
  if not found then
    raise exception 'That Instagram account is not connected to this workspace.' using errcode = 'P0001';
  end if;

  update public.comment_automations c
     set keywords = p_keywords, close_matches = p_close, message = p_message, link_url = p_link, public_reply = p_reply, enabled = true
   where c.org_id = p_org and c.social_account_id = p_account and c.provider_post_id = p_post_id
  returning c.id into v_id;
  if v_id is not null then
    return v_id;
  end if;

  select p.id into v_scheduled from public.scheduled_posts p
   where p.org_id = p_org and p.social_account_id = p_account and p.provider_post_id = p_post_id and p.status = 'published'
   limit 1;

  insert into public.comment_automations (org_id, brand_id, social_account_id, scheduled_post_id, provider_post_id, post_url, post_caption,
                                          keywords, close_matches, message, link_url, public_reply, enabled, created_by)
  values (p_org, v_brand, p_account, v_scheduled, p_post_id,
          case when v_scheduled is null then p_url end, case when v_scheduled is null then left(p_caption, 300) end,
          p_keywords, p_close, p_message, p_link, p_reply, true, p_user)
  returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.record_seen_comment(
  p_account uuid, p_provider_post_id text, p_comment_id text, p_commenter_id text, p_username text, p_text text, p_commented_at timestamptz)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_post record;
  v_count int;
begin
  select p.id, p.org_id, p.brand_id, p.social_account_id into v_post
    from public.scheduled_posts p
    join public.organizations o on o.id = p.org_id and o.status = 'active'
   where p.social_account_id = p_account and p.provider_post_id = p_provider_post_id and p.status = 'published'
   limit 1;
  if not found then
    -- a post from elsewhere that someone asked to watch
    select null::uuid as id, c.org_id, c.brand_id, c.social_account_id into v_post
      from public.comment_automations c
      join public.organizations o on o.id = c.org_id and o.status = 'active'
     where c.social_account_id = p_account and c.provider_post_id = p_provider_post_id and c.scheduled_post_id is null
     limit 1;
    if not found then return false; end if;
  end if;
  -- already messaged once: if someone removed that lead, it stays removed
  if exists (select 1 from public.automation_events e where e.org_id = v_post.org_id and e.provider_comment_id = p_comment_id) then
    return false;
  end if;
  insert into public.leads (org_id, brand_id, social_account_id, scheduled_post_id, provider_post_id, provider_comment_id,
                            commenter_id, commenter_username, comment_text, commented_at, dm_status)
  values (v_post.org_id, v_post.brand_id, v_post.social_account_id, v_post.id, p_provider_post_id, p_comment_id,
          left(coalesce(p_commenter_id, ''), 300), left(coalesce(p_username, ''), 200), left(coalesce(p_text, ''), 2000),
          least(coalesce(p_commented_at, now()), now()), 'none')
  on conflict (org_id, provider_comment_id) do nothing;
  get diagnostics v_count = row_count;
  return v_count = 1;
end;
$$;

-- A post from elsewhere was added on purpose, so it is read for as long as its automation is on.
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
     set sync_started_at = now(), sync_tried_at = now()
   where t.id in (
     select c.id
       from public.comment_automations c
       join public.social_accounts a on a.id = c.social_account_id and a.status = 'active'
       join public.organizations o on o.id = c.org_id and o.status = 'active'
      where c.enabled and c.paused_reason is null and c.sync_started_at is null
        and (
          (c.sync_requested_at is not null and (c.synced_at is null or c.sync_requested_at > c.synced_at))
          or ((c.sync_tried_at is null or c.sync_tried_at < now() - interval '15 minutes')
              and (c.scheduled_post_id is null
                   or exists (select 1 from public.scheduled_posts p where p.id = c.scheduled_post_id and p.published_at > now() - interval '30 days')))
        )
      order by c.sync_requested_at nulls last, c.sync_tried_at nulls first
      for update of c skip locked
      limit least(greatest(coalesce(p_limit, 10), 1), 100)
   )
  returning t.id, t.org_id;
$$;

do $$
declare
  f text;
begin
  foreach f in array array[
    'public.credits_reserve(uuid, uuid, uuid, int, text)',
    'public.claim_due_watches(int)',
    'public.claim_due_posts(int)',
    'public.claim_pending_leads(int)',
    'public.claim_comment_syncs(int)',
    'public.record_seen_comment(uuid, text, text, text, text, text, timestamptz)',
    'public.track_instagram_post(uuid, uuid, uuid, text, text, text, text[], boolean, text, text, text)'
  ] loop
    execute format('alter function %s owner to postgres', f);
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end;
$$;
