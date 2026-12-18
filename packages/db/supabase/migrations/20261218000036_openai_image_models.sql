-- =====================================================================================================
-- Migration: 20261218000036_openai_image_models.sql
-- Purpose:   OpenAI shut down gpt-image-1 (2026-10-23) and gpt-image-1-mini (2026-12-01). Price their
--            replacements and switch the old rows off.
-- Changes:   two new rows in ai_cost_table, two rows set inactive. No new table, so no new RLS.
-- Prices:    OpenAI bills these by the token and publishes no price per picture. The figures below are a
--            deliberately generous estimate per square picture: the customer is charged what OpenAI reports,
--            never more than this.
-- =====================================================================================================

insert into public.ai_cost_table (model, provider, capability, unit, usd_per_unit) values
  ('gpt-image-2.6-flare', 'openai', 'image', 'per_image', 0.06),
  ('gpt-image-2.6-sunburst', 'openai', 'image', 'per_image', 0.08)
on conflict (model) do update
  set usd_per_unit = excluded.usd_per_unit, active = true, updated_at = now();

update public.ai_cost_table set active = false, updated_at = now() where model in ('gpt-image-1', 'gpt-image-1-mini');
