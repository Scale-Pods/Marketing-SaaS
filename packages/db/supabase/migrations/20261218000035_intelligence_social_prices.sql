-- ==============================================================================
-- Prices for reading a brand's own public profiles in the intelligence report (Apify, what the provider charges us).
-- Instagram, YouTube and LinkedIn posts already have rows. Public pay-per-event prices checked 2026-12-18 (free tier).
-- The copies in packages/shared/src/scraping.ts are for the estimate; a test keeps both the same.
-- ==============================================================================
insert into public.ai_cost_table (model, provider, capability, unit, usd_per_unit) values
  ('apify/linkedin-company', 'apify', 'data', 'per_item', 0.004),
  ('apify/facebook-page',    'apify', 'data', 'per_item', 0.012),
  ('apify/facebook-post',    'apify', 'data', 'per_item', 0.005),
  ('apify/x-profile',        'apify', 'data', 'per_run',  0.016)
on conflict (model) do nothing;
