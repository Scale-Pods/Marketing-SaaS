-- ==============================================================================
-- Migration: 20261231000070_ai_choice.sql
-- Adds: which AI wrote a report or a strategy, and which AI companies the worker has a key for.
--
--   * intelligence_reports.ai_model and strategies.ai_model: set by the worker when it starts writing. Null: made before
--     this existed, or not started. A part of a strategy that is written again uses the same AI.
--   * The worker writes reports and strategies, and it runs apart from the website, with its own keys. It says once a
--     minute which AI companies it can reach, so the screens never offer one that would fail. Names only, never a key.
-- ==============================================================================
alter table public.intelligence_reports add column ai_model text check (length(ai_model) between 1 and 60);
alter table public.strategies add column ai_model text check (length(ai_model) between 1 and 60);

alter table public.system_heartbeats add column ai_makers text[] not null default '{}'
  check (ai_makers <@ array['anthropic', 'openai', 'google']::text[]);

-- The old one took nothing. The default keeps a worker that has not been updated yet working.
drop function public.worker_heartbeat();
create function public.worker_heartbeat(p_ai_makers text[] default null) returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.system_heartbeats (name, beat_at, ai_makers) values ('worker', now(), coalesce(p_ai_makers, '{}'))
  on conflict (name) do update set beat_at = now(), ai_makers = excluded.ai_makers;
$$;

create function public.worker_ai_makers() returns text[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select ai_makers from public.system_heartbeats where name = 'worker'), '{}');
$$;

alter function public.worker_heartbeat(text[]) owner to postgres;
alter function public.worker_ai_makers() owner to postgres;
revoke all on function public.worker_heartbeat(text[]) from public, anon, authenticated;
revoke all on function public.worker_ai_makers() from public, anon;
grant execute on function public.worker_heartbeat(text[]) to service_role;
grant execute on function public.worker_ai_makers() to authenticated;
