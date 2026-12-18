-- ==============================================================================
-- Trend scan: five more sources, and their prices.
-- Changes:  start_content_job accepts TikTok, X, LinkedIn, Google News and Hacker News as trend sources
--           (the function body is unchanged apart from that list; owner and grants are kept by `create or replace`).
--           ai_cost_table gets the prices of the three paid ones. Google News and Hacker News are free.
-- packages/shared/src/scraping.ts holds the same prices for the estimate shown before a scan; a test keeps them in step.
-- No new table, so no new RLS.
-- ==============================================================================

create or replace function public.start_content_job(
  p_kind text, p_org uuid, p_brand uuid, p_user uuid, p_input jsonb default '{}'::jsonb
) returns table (job_id uuid, row_id uuid)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_status text;
  v_job uuid;
  v_row uuid;
  v_input jsonb := coalesce(p_input, '{}'::jsonb);
  v_sources text[];
  v_scope text;
  v_signal_ids uuid[];
  v_found int;
  v_snapshot jsonb;
  v_strategy uuid;
  v_section text;
  c_sources constant text[] := array['Reddit', 'Instagram', 'YouTube', 'Google Search', 'Google Trends', 'TikTok', 'X', 'LinkedIn', 'Google News', 'Hacker News'];
  c_sections constant text[] := array['campaign_planning', 'weekly_content_strategy', 'content_pillars', 'platform_strategy', 'lead_generation_strategy', 'cta_strategy', 'content_calendar'];
begin
  if p_kind not in ('intelligence.generate', 'trends.scan', 'strategy.generate', 'strategy.regenerate_section', 'competitors.discover') then
    raise exception 'Unknown job kind.' using errcode = 'P0001';
  end if;

  select o.status into v_status from public.organizations o where o.id = p_org;
  if v_status is distinct from 'active' then
    raise exception 'This workspace is not active.' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.brands b where b.id = p_brand and b.org_id = p_org) then
    raise exception 'That brand does not belong to this workspace.' using errcode = 'P0001';
  end if;

  -- validate input first, so a refusal creates nothing
  if p_kind = 'trends.scan' then
    select coalesce(array_agg(x), c_sources) into v_sources from jsonb_array_elements_text(coalesce(v_input->'sources', '[]'::jsonb)) x;
    if cardinality(v_sources) = 0 then v_sources := c_sources; end if;
    if exists (select 1 from unnest(v_sources) s where s <> all (c_sources)) then
      raise exception 'Unknown trend source.' using errcode = 'P0001';
    end if;
  elsif p_kind = 'strategy.generate' then
    v_scope := coalesce(v_input->>'scope', 'week');
    if v_scope not in ('day', 'week', 'month') then
      raise exception 'Scope must be day, week or month.' using errcode = 'P0001';
    end if;
    select coalesce(array_agg(x::uuid), '{}') into v_signal_ids from jsonb_array_elements_text(coalesce(v_input->'signal_ids', '[]'::jsonb)) x;
    if cardinality(v_signal_ids) > 50 then
      raise exception 'Choose at most 50 signals.' using errcode = 'P0001';
    end if;
    select count(*) into v_found from public.trend_signals s where s.id = any (v_signal_ids) and s.org_id = p_org and s.brand_id = p_brand;
    if v_found <> cardinality(v_signal_ids) then
      raise exception 'One of the chosen signals does not belong to this brand.' using errcode = 'P0001';
    end if;
    select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'source', s.source, 'topic', s.topic)), '[]'::jsonb) into v_snapshot
      from public.trend_signals s where s.id = any (v_signal_ids);
  elsif p_kind = 'strategy.regenerate_section' then
    v_strategy := (v_input->>'strategy_id')::uuid;
    v_section := v_input->>'section';
    if v_section is null or v_section <> all (c_sections) then
      raise exception 'Unknown strategy section.' using errcode = 'P0001';
    end if;
    if not exists (select 1 from public.strategies s where s.id = v_strategy and s.org_id = p_org and s.brand_id = p_brand and s.status in ('completed', 'approved')) then
      raise exception 'That strategy was not found or is not ready.' using errcode = 'P0001';
    end if;
  end if;

  insert into public.jobs (org_id, brand_id, kind, status, input_ref, created_by)
  values (p_org, p_brand, p_kind, 'queued', v_input, p_user)
  returning id into v_job;

  if p_kind = 'intelligence.generate' then
    insert into public.intelligence_reports (org_id, brand_id, job_id, status, created_by)
    values (p_org, p_brand, v_job, 'processing', p_user) returning id into v_row;
  elsif p_kind = 'trends.scan' then
    insert into public.trend_runs (org_id, brand_id, job_id, status, sources_requested, created_by)
    values (p_org, p_brand, v_job, 'pending', v_sources, p_user) returning id into v_row;
  elsif p_kind = 'strategy.generate' then
    insert into public.strategies (org_id, brand_id, job_id, status, scope, platform, content_type, source_signal_ids, source_signals_snapshot, created_by)
    values (p_org, p_brand, v_job, 'processing', v_scope, left(coalesce(v_input->>'platform', ''), 40), left(coalesce(v_input->>'content_type', ''), 40), v_signal_ids, v_snapshot, p_user)
    returning id into v_row;
    insert into public.strategy_signals (org_id, strategy_id, signal_id)
      select p_org, v_row, x from unnest(v_signal_ids) x;
  elsif p_kind = 'strategy.regenerate_section' then
    v_row := v_strategy;
  else
    -- competitors.discover has no placeholder row: candidates are inserted as they are found
    v_row := v_job;
  end if;

  return query select v_job, v_row;
end;
$$;

insert into public.ai_cost_table (model, provider, capability, unit, usd_per_unit) values
  ('apify/tiktok-run', 'apify', 'data', 'per_run',  0.001),
  ('apify/tiktok',     'apify', 'data', 'per_item', 0.0037),
  ('apify/twitter',    'apify', 'data', 'per_item', 0.0004),
  ('apify/linkedin',   'apify', 'data', 'per_item', 0.002)
on conflict (model) do nothing;
