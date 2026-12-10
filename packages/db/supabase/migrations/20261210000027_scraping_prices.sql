-- ==============================================================================
-- P06 — Prices for paid public-data collection (Apify): Trends and Trend Alerts.
-- Changes:  ai_cost_table accepts capability 'data' and gets one price row per source.
-- The worker bills credits from these rows. packages/shared/src/scraping.ts holds the same numbers for the estimate
-- shown before a spend; a test keeps the two in step. Change a price with a new migration.
-- No new table, so no new RLS: ai_cost_table stays server only.
-- ==============================================================================

alter table public.ai_cost_table drop constraint ai_cost_table_capability_check;
alter table public.ai_cost_table add constraint ai_cost_table_capability_check
  check (capability in ('text', 'image', 'video', 'speech', 'music', 'moderation', 'data'));

insert into public.ai_cost_table (model, provider, capability, unit, usd_per_unit) values
  ('apify/reddit-run',     'apify', 'data', 'per_run',  0.003),
  ('apify/reddit',         'apify', 'data', 'per_item', 0.00115),
  ('apify/instagram',      'apify', 'data', 'per_item', 0.0027),
  ('apify/youtube',        'apify', 'data', 'per_item', 0.004),
  ('apify/google-search',  'apify', 'data', 'per_page', 0.0045),
  ('apify/google-trends',  'apify', 'data', 'per_run',  0.005)
on conflict (model) do nothing;
