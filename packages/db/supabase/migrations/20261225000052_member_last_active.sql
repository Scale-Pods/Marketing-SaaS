-- ==============================================================================
-- Migration: 20261225000052_member_last_active.sql
-- Purpose:   "Last active" on the Team screen: when a person last used THIS workspace. Kept on the membership, so one
--            workspace never learns what someone does in another.
-- ==============================================================================
alter table public.memberships add column last_active_at timestamptz;

-- A person marks only themselves, at most once in 15 minutes.
create function public.touch_membership(p_org uuid) returns void
language sql
security definer
set search_path = ''
as $$
  update public.memberships
     set last_active_at = now()
   where org_id = p_org and user_id = (select auth.uid()) and status = 'active'
     and (last_active_at is null or last_active_at < now() - interval '15 minutes');
$$;
alter function public.touch_membership(uuid) owner to postgres;
revoke all on function public.touch_membership(uuid) from public, anon;
grant execute on function public.touch_membership(uuid) to authenticated;
