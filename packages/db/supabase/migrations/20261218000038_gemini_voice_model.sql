-- =====================================================================================================
-- Migration: 20261218000038_gemini_voice_model.sql
-- Purpose:   gemini-2.5-flash-preview-tts shuts down on 2027-01-30. Price its replacement.
-- Changes:   one new row in ai_cost_table. No new table, so no new RLS. The old row stays active so the worker
--            that is still running keeps working until the new one has started.
-- Price:     USD 12 per million audio tokens, Google's rate from 2027-01-01 (6 until then).
-- =====================================================================================================

insert into public.ai_cost_table (model, provider, capability, unit, usd_per_unit) values
  ('gemini-3.8-flash-lite-tts', 'google', 'speech', 'per_1k_tokens', 0.012)
on conflict (model) do update
  set usd_per_unit = excluded.usd_per_unit, active = true, updated_at = now();
