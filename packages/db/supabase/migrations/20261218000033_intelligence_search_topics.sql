-- ==============================================================================
-- Intelligence report -> Trends: the search topics.
-- A finished intelligence report now carries the topics a trend scan should search for (written once, by the same
-- job that writes the report). A trend scan records which topics and which report it used, so the screen can say
-- "based on your report of <date>". Both tables already have row-level security; these are plain columns on them.
-- ==============================================================================

alter table public.intelligence_reports
  add column if not exists search_topics text[] not null default '{}'::text[]
    check (cardinality(search_topics) <= 10);

alter table public.trend_runs
  add column if not exists search_topics text[] not null default '{}'::text[]
    check (cardinality(search_topics) <= 10),
  add column if not exists intelligence_report_id uuid references public.intelligence_reports(id) on delete set null;
