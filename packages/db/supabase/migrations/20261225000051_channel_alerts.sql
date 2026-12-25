-- ==============================================================================
-- Migration: 20261225000051_channel_alerts.sql
-- Purpose:   Owners and admins are told when a channel's login stops working, whether or not it has comment
--            automations. Before, only a channel with a switched-on automation told anyone, so a broken login showed
--            up first as a post that failed. Disconnecting on purpose tells nobody.
-- ==============================================================================
create or replace function private.pause_automations_for_account()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid;
  v_on int;
  v_waiting int;
  v_brand text;
  v_body text;
begin
  if new.status = 'active' then
    update public.comment_automations set paused_reason = null where social_account_id = new.id and org_id = new.org_id;
    return null;
  end if;

  if old.status = 'active' then
    update public.comment_automations
       set paused_reason = 'Reconnect this channel to start sending again.'
     where social_account_id = new.id and org_id = new.org_id;
  end if;

  -- told once, when the login stops working; a person who pressed Disconnect already knows
  if new.status <> 'needs_reconnect' or old.status <> 'active' then
    return null;
  end if;

  select count(*) into v_on from public.comment_automations where social_account_id = new.id and org_id = new.org_id and enabled;
  select count(*) into v_waiting from public.scheduled_posts where social_account_id = new.id and org_id = new.org_id and status = 'scheduled';
  select b.name into v_brand from public.brands b where b.id = new.brand_id and b.org_id = new.org_id;
  v_body := 'Nothing can be posted to it until you reconnect it.'
    || case when v_waiting > 0 then ' Scheduled posts waiting: ' || v_waiting || '.' else '' end
    || case when v_on > 0 then ' Comment automations paused: ' || v_on || '.' else '' end;

  for v_user in select m.user_id from public.memberships m where m.org_id = new.org_id and m.status = 'active' and m.role in ('owner', 'admin') loop
    perform private.notify_user(new.org_id, v_user, 'channel_needs_reconnect',
      left('Reconnect ' || new.display_name || coalesce(' (' || v_brand || ')', ''), 200), v_body, '/settings/channels');
  end loop;
  return null;
end;
$$;
alter function private.pause_automations_for_account() owner to postgres;
revoke all on function private.pause_automations_for_account() from public, anon, authenticated;
