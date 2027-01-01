-- ==============================================================================
-- Migration: 20270104000078_claim_limits.sql
-- Purpose:   "Take at most N" means N.
-- Changes:   claim_due_posts, claim_due_analytics, claim_pending_leads, claim_comment_syncs
-- With "where id in (select ... for update skip locked limit N)" Postgres may run the select again for every row, and
-- then takes more than N. Nothing was ever taken twice. As an array the select runs once. Nothing else changes.
-- ==============================================================================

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
   where p.id = any (array(
     select sp.id from public.scheduled_posts sp
      where sp.status = 'scheduled'
        and sp.scheduled_for <= now()
        and exists (select 1 from public.organizations o where o.id = sp.org_id and o.status = 'active' and not o.publishing_paused)
        and private.publish_block_reason(sp.org_id, sp.content_item_id, sp.brand_id) is null
      order by sp.scheduled_for
      for update skip locked
      limit least(greatest(coalesce(p_limit, 10), 1), 100)
   ))
  returning p.id, p.org_id, p.brand_id;
end;
$$;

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
   where t.social_account_id = any (array(
     select s.social_account_id
       from public.analytics_sync_state s
       join public.social_accounts a on a.id = s.social_account_id and a.status = 'active'
       join public.organizations o on o.id = s.org_id and o.status = 'active'
      where s.status <> 'running' and s.next_sync_at <= now()
      order by s.next_sync_at
      for update of s skip locked
      limit least(greatest(coalesce(p_limit, 20), 1), 100)
   ))
  returning t.social_account_id, t.org_id, t.brand_id;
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
   where t.id = any (array(
     select l.id
       from public.leads l
       join public.comment_automations c on c.id = l.automation_id and c.enabled and c.paused_reason is null
       join public.social_accounts a on a.id = l.social_account_id and a.status = 'active'
       join public.organizations o on o.id = l.org_id and o.status = 'active' and not o.publishing_paused
      where l.dm_status = 'pending' and l.next_attempt_at <= now()
      order by l.next_attempt_at
      for update of l skip locked
      limit least(greatest(coalesce(p_limit, 20), 1), 100)
   ))
  returning t.id, t.org_id;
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
   where t.id = any (array(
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
   ))
  returning t.id, t.org_id;
$$;
