-- ==============================================================================
-- Migration: 20261225000053_worker_heartbeat.sql
-- Purpose:   So the Platform screen can say whether background processing is alive: the worker records the time once a
--            minute. It is about our service, not about any customer, so the table has no org_id and nobody can read or
--            write it directly; signed-in people get only the time, through worker_last_seen().
-- ==============================================================================
create table public.system_heartbeats (
  name text primary key check (name in ('worker')),
  beat_at timestamptz not null
);
alter table public.system_heartbeats enable row level security;
create policy system_heartbeats_select on public.system_heartbeats for select to authenticated using (false);
create policy system_heartbeats_insert on public.system_heartbeats for insert to authenticated with check (false);
create policy system_heartbeats_update on public.system_heartbeats for update to authenticated using (false) with check (false);
create policy system_heartbeats_delete on public.system_heartbeats for delete to authenticated using (false);
revoke all on public.system_heartbeats from public, anon, authenticated;

create function public.worker_heartbeat() returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.system_heartbeats (name, beat_at) values ('worker', now())
  on conflict (name) do update set beat_at = now();
$$;

create function public.worker_last_seen() returns timestamptz
language sql
stable
security definer
set search_path = ''
as $$
  select beat_at from public.system_heartbeats where name = 'worker';
$$;

alter function public.worker_heartbeat() owner to postgres;
alter function public.worker_last_seen() owner to postgres;
revoke all on function public.worker_heartbeat() from public, anon, authenticated;
revoke all on function public.worker_last_seen() from public, anon;
grant execute on function public.worker_heartbeat() to service_role;
grant execute on function public.worker_last_seen() to authenticated;
