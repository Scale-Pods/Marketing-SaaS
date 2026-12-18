-- =====================================================================================================
-- Migration: 20261218000037_gpt_6_luna.sql
-- Purpose:   OpenAI shuts down gpt-4o-mini on 2027-01-14. Price its replacement, which writes all of the
--            app's text.
-- Changes:   one new row in ai_cost_table. No new table, so no new RLS. The gpt-4o-mini row stays active so
--            the worker that is still running keeps working until the new one has started.
-- Price:     the output rate (USD 0.50 per million tokens) is used for every token, so the estimate is
--            never below the real cost.
-- =====================================================================================================

insert into public.ai_cost_table (model, provider, capability, unit, usd_per_unit) values
  ('gpt-6-luna', 'openai', 'text', 'per_1k_tokens', 0.0005)
on conflict (model) do update
  set usd_per_unit = excluded.usd_per_unit, active = true, updated_at = now();
