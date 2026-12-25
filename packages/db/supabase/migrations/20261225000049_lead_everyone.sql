-- ==============================================================================
-- Migration: 20261225000049_lead_everyone.sql
-- Purpose:   Leads lists everyone who comments, and comments are read without anyone asking.
--
--   * A comment on a post published from here is kept even when it matches no keyword, as status 'none'. Nothing is
--     ever sent for it. Ported from the internal tool, where the comment list is the lead list.
--   * One message per comment stays as it was (automation_events). A listed comment that a later automation matches
--     becomes pending then, once.
--   * Switched-on automations on posts of the last 30 days are read every 15 minutes, failures included.
-- ==============================================================================
alter table public.leads alter column matched_keyword drop not null;
alter table public.leads drop constraint leads_dm_status_check;
alter table public.leads add constraint leads_dm_status_check check (dm_status in ('none', 'pending', 'sending', 'sent', 'failed', 'expired'));
alter table public.leads add constraint leads_keyword_or_none check ((dm_status = 'none') = (matched_keyword is null));
alter table public.comment_automations add column sync_tried_at timestamptz;

create function public.record_seen_comment(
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
  if not found then return false; end if;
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

-- As before, and a comment already listed without a keyword now gets its message.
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

  insert into public.leads as l (org_id, brand_id, social_account_id, automation_id, scheduled_post_id, provider_post_id,
                                 provider_comment_id, commenter_id, commenter_username, comment_text, matched_keyword, commented_at, dm_status)
  values (v_auto.org_id, v_auto.brand_id, v_auto.social_account_id, v_auto.id, v_auto.scheduled_post_id, v_auto.provider_post_id,
          p_comment_id, left(coalesce(p_commenter_id, ''), 300), left(coalesce(p_username, ''), 200), left(coalesce(p_text, ''), 2000),
          left(p_keyword, 100), v_at, case when v_at < now() - interval '7 days' then 'expired' else 'pending' end)
  on conflict (org_id, provider_comment_id) do update
     set automation_id = excluded.automation_id, matched_keyword = excluded.matched_keyword, dm_status = excluded.dm_status, next_attempt_at = now()
   where l.dm_status = 'none'
  returning l.id into v_lead;
  return v_lead;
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
              and exists (select 1 from public.scheduled_posts p where p.id = c.scheduled_post_id and p.published_at > now() - interval '30 days'))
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
    'public.record_seen_comment(uuid, text, text, text, text, text, timestamptz)',
    'public.record_comment(uuid, text, text, text, text, text, timestamptz)',
    'public.claim_comment_syncs(int)'
  ] loop
    execute format('alter function %s owner to postgres', f);
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end;
$$;
